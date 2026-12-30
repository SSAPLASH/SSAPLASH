package com.ssafy.airdrum.domain.chart.storage.worker;

import com.ssafy.airdrum.global.worker.WorkerError;
import com.ssafy.airdrum.global.storage.s3.S3StorageResources;

import com.ssafy.airdrum.global.error.BusinessException;
import java.io.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.*;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.*;
import tools.jackson.databind.json.JsonMapper;

/** 저장소 요청은 트랜잭션 밖에서 실행하고 실제 바이트를 검증한다. */
public final class S3WorkerStore implements WorkerStore, AutoCloseable {
    static final long MAX_BYTES = 128L * 1024 * 1024;
    private final S3StorageResources resources;
    private final S3Client audio, accompaniment, sheet;
    private final S3Presigner audioSigner, accompanimentSigner;
    private final String audioBucket, accompanimentBucket, sheetBucket;
    private final Duration ttl;
    private final WorkerAudioProbe probe;

    S3WorkerStore(S3Client audio, S3Presigner audioSigner, String audioBucket,
                  S3Client accompaniment, S3Presigner accompanimentSigner, String accompanimentBucket,
                  Duration ttl, String ffprobe, JsonMapper json) {
        this(audio, audioSigner, audioBucket, accompaniment, accompanimentSigner, accompanimentBucket, null, "", ttl, ffprobe, json);
    }
    S3WorkerStore(S3Client audio, S3Presigner audioSigner, String audioBucket,
                  S3Client accompaniment, S3Presigner accompanimentSigner, String accompanimentBucket,
                  S3Client sheet, String sheetBucket, Duration ttl, String ffprobe, JsonMapper json) {
        this(new S3StorageResources(audio,audioSigner,audioBucket,accompaniment,accompanimentSigner,accompanimentBucket,
                sheet,sheetBucket,ttl),ffprobe,json);
    }
    S3WorkerStore(S3StorageResources resources, String ffprobe, JsonMapper json) {
        this.resources=resources;
        this.sheet=resources.sheet(); this.sheetBucket=resources.sheetBucket();
        this.audio=resources.audio(); this.audioSigner=resources.audioSigner(); this.audioBucket=resources.audioBucket();
        this.accompaniment=resources.accompaniment(); this.accompanimentSigner=resources.accompanimentSigner();
        this.accompanimentBucket=resources.accompanimentBucket(); this.ttl=resources.ttl(); this.probe=new WorkerAudioProbe(ffprobe,json);
    }
    S3StorageResources resources() { return resources; }

    private S3Client client(Bucket b) { return switch (b) { case AUDIO -> audio; case ACCOMPANIMENT -> accompaniment; case SHEET -> sheet; }; }
    private S3Presigner signer(Bucket b) { return b == Bucket.AUDIO ? audioSigner : accompanimentSigner; }
    private String bucket(Bucket b) { return switch (b) { case AUDIO -> audioBucket; case ACCOMPANIMENT -> accompanimentBucket; case SHEET -> sheetBucket; }; }
    private void available(Bucket b) { if (client(b) == null || (b != Bucket.SHEET && signer(b) == null)) throw unavailable(); }
    private void nonVersionedAccompaniment(Bucket b) {
        if (b != Bucket.ACCOMPANIMENT) return;
        try {
            var state = accompaniment.getBucketVersioning(GetBucketVersioningRequest.builder().bucket(accompanimentBucket).build()).statusAsString();
            if (state != null && !state.isBlank()) throw unavailable();
        } catch (RuntimeException e) { throw unavailable(); }
    }
    public Signed signGet(Bucket b, String key) {
        if (b == Bucket.SHEET) throw unavailable();
        available(b);
        try {
            var req = GetObjectRequest.builder().bucket(bucket(b)).key(key).build();
            var signed = signer(b).presignGetObject(GetObjectPresignRequest.builder().signatureDuration(ttl).getObjectRequest(req).build());
            return new Signed(signed.url().toExternalForm(), signed.expiration());
        } catch (RuntimeException e) { throw unavailable(); }
    }
    public Signed signPut(String key, Format format, long sizeBytes) {
        if (sizeBytes <= 0 || sizeBytes > MAX_BYTES) throw invalid();
        available(Bucket.AUDIO);
        try {
            var req = PutObjectRequest.builder().bucket(audioBucket).key(key).contentType(format.contentType()).contentLength(sizeBytes).build();
            var signed = audioSigner.presignPutObject(PutObjectPresignRequest.builder().signatureDuration(ttl).putObjectRequest(req).build());
            return new Signed(signed.url().toExternalForm(), signed.expiration());
        } catch (RuntimeException e) { throw unavailable(); }
    }
    public Verified inspect(String key, Format format, long size, String sha, int duration) {
        available(Bucket.AUDIO);
        if (size <= 0 || size > MAX_BYTES || sha == null || !sha.matches("[0-9a-f]{64}") || duration <= 0 || duration > 600000) throw invalid();
        Path tmp = null;
        try {
            tmp = Files.createTempFile("airdrum-worker-", format.extension());
            try (var in = audio.getObject(GetObjectRequest.builder().bucket(audioBucket).key(key).build());
                 var out = Files.newOutputStream(tmp)) {
                if (!format.contentType().equals(in.response().contentType()) || in.response().contentLength() == null || in.response().contentLength() != size) throw invalid();
                String actual = copyAndDigest(in, out, size);
                if (!sha.equals(actual)) throw invalid();
            }
            probe.verify(tmp, format, duration);
            return new Verified(tmp, format, size, sha, duration);
        } catch (BusinessException e) { remove(tmp); throw e; }
        catch (S3Exception e) { remove(tmp); if (e.statusCode() == 404) throw invalid(); throw unavailable(); }
        catch (Exception e) { remove(tmp); throw unavailable(); }
    }
    public void promote(Verified file, Bucket b, String key) {
        available(b);
        nonVersionedAccompaniment(b);
        boolean existed = false;
        try {
            client(b).putObject(PutObjectRequest.builder().bucket(bucket(b)).key(key).contentType(file.format().contentType()).ifNoneMatch("*").build(), RequestBody.fromFile(file.path()));
        } catch (S3Exception e) {
            if (e.statusCode() != 412) throw unavailable();
            existed = true;
        } catch (RuntimeException e) { throw unavailable(); }
        try (var in = client(b).getObject(GetObjectRequest.builder().bucket(bucket(b)).key(key).build())) {
            if (in.response().contentLength() == null || in.response().contentLength() != file.sizeBytes() || !file.format().contentType().equals(in.response().contentType()) || !file.sha256().equals(copyAndDigest(in, OutputStream.nullOutputStream(), file.sizeBytes()))) {
                if (existed) throw invalid();
                throw unavailable();
            }
        } catch (BusinessException e) { if (!existed) throw unavailable(); throw e; }
        catch (Exception e) { throw unavailable(); }
    }
    public boolean exists(Bucket b, String key) {
        available(b);
        nonVersionedAccompaniment(b);
        try { client(b).headObject(r -> r.bucket(bucket(b)).key(key)); return true; }
        catch (S3Exception e) { if (e.statusCode() == 404) return false; throw unavailable(); }
        catch (RuntimeException e) { throw unavailable(); }
    }
    public void delete(Bucket b, String key) {
        available(b);
        nonVersionedAccompaniment(b);
        try { client(b).deleteObject(r -> r.bucket(bucket(b)).key(key)); }
        catch (RuntimeException e) { throw unavailable(); }
    }
    private static String copyAndDigest(InputStream in, OutputStream out, long expected) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[65536]; long total = 0; int n;
        long deadline = System.nanoTime() + Duration.ofMinutes(2).toNanos();
        while ((n = in.read(buf)) != -1) {
            if (System.nanoTime() - deadline >= 0) throw new IOException("저장소 읽기 시간 초과");
            total += n; if (total > expected || total > MAX_BYTES) throw invalid();
            digest.update(buf, 0, n); out.write(buf, 0, n);
        }
        if (total != expected) throw invalid();
        return HexFormat.of().formatHex(digest.digest());
    }
    public void close() { resources.close(); }
    private static void remove(Path p) { if (p != null) try { Files.deleteIfExists(p); } catch (IOException ignored) {} }
    private static BusinessException invalid() { return new BusinessException(WorkerError.RESULT_INVALID); }
    private static BusinessException unavailable() { return new BusinessException(WorkerError.UNAVAILABLE); }
}
