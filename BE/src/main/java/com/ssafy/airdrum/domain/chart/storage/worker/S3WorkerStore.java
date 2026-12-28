package com.ssafy.airdrum.domain.chart.storage.worker;

import com.ssafy.airdrum.global.worker.WorkerError;
import com.ssafy.airdrum.global.storage.s3.S3StorageResources;

import com.ssafy.airdrum.global.error.BusinessException;
import com.ssafy.airdrum.global.media.AudioDuration;
import java.io.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.concurrent.*;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.*;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 저장소 요청은 트랜잭션 밖에서 실행하고 실제 바이트를 검증한다. */
public final class S3WorkerStore implements WorkerStore, AutoCloseable {
    static final long MAX_BYTES = 128L * 1024 * 1024;
    private static final BigDecimal OPUS_TOLERANCE_MS = BigDecimal.valueOf(100);
    private final S3StorageResources resources;
    private final S3Client audio, accompaniment, sheet;
    private final S3Presigner audioSigner, accompanimentSigner;
    private final String audioBucket, accompanimentBucket, sheetBucket, ffprobe;
    private final Duration ttl;
    private final JsonMapper json;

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
        this.accompanimentBucket=resources.accompanimentBucket(); this.ttl=resources.ttl(); this.ffprobe=ffprobe; this.json=json;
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
            probe(tmp, format, duration);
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
    private void probe(Path file, Format format, int durationMs) {
        Process process;
        try {
            process = new ProcessBuilder(ffprobe, "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", container(format), "-show_entries", "format=format_name,duration:stream=codec_type,codec_name,sample_rate,channels,bits_per_raw_sample", "-of", "json", file.toAbsolutePath().toString()).redirectErrorStream(true).start();
        } catch (IOException e) { throw unavailable(); }
        var output = new FutureTask<byte[]>(() -> {
            try (var in = process.getInputStream(); var out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[4096]; int n;
                while ((n = in.read(buf)) != -1) { if (out.size() + n > 65536) throw new IOException(); out.write(buf, 0, n); }
                return out.toByteArray();
            }
        });
        Thread.ofVirtual().start(output);
        try {
            if (!process.waitFor(10, TimeUnit.SECONDS)) throw unavailable();
            byte[] bytes = output.get(2, TimeUnit.SECONDS);
            if (process.exitValue() != 0) throw invalid();
            var root = json.readTree(bytes); var info = root.path("format");
            if (!container(format).equals(info.path("format_name").asText()) || !sameDuration(format, info.path("duration").asText(), durationMs)) throw invalid();
            int count = 0;
            for (var s : root.path("streams")) {
                if (!"audio".equals(s.path("codec_type").asText()) || s.path("channels").asInt() != 2 || !sameCodec(format, s)) throw invalid();
                count++;
            }
            if (count != 1) throw invalid();
        } catch (BusinessException e) { throw e; }
        catch (Exception e) { if (e instanceof InterruptedException) Thread.currentThread().interrupt(); throw unavailable(); }
        finally {
            process.descendants().forEach(ProcessHandle::destroyForcibly);
            if (process.isAlive()) process.destroyForcibly();
            output.cancel(true);
            Thread.ofVirtual().start(() -> {
                try { process.getInputStream().close(); } catch (IOException ignored) {}
                try { process.getOutputStream().close(); } catch (IOException ignored) {}
                try { process.getErrorStream().close(); } catch (IOException ignored) {}
            });
        }
    }
    private static String container(Format format) { return format == Format.OPUS ? "ogg" : "flac"; }
    private static boolean sameCodec(Format format, JsonNode stream) {
        String codec = stream.path("codec_name").asText(), rate = stream.path("sample_rate").asText();
        return switch (format) {
            case FLAC -> "flac".equals(codec) && "44100".equals(rate) && "16".equals(stream.path("bits_per_raw_sample").asText());
            case OPUS -> "opus".equals(codec) && "48000".equals(rate);
        };
    }
    private static boolean sameDuration(Format format, String raw, int durationMs) {
        try {
            if (format == Format.FLAC) return AudioDuration.milliseconds(raw) == durationMs;
            // 600초 곡은 pre-skip만큼 상한을 넘을 수 있어 원곡 길이와의 차이만 비교한다.
            if (raw.length() > 128) return false;
            return new BigDecimal(raw.trim()).movePointRight(3).subtract(BigDecimal.valueOf(durationMs)).abs().compareTo(OPUS_TOLERANCE_MS) <= 0;
        } catch (IllegalArgumentException | ArithmeticException e) { return false; }
    }
    public void close() { resources.close(); }
    private static void remove(Path p) { if (p != null) try { Files.deleteIfExists(p); } catch (IOException ignored) {} }
    private static BusinessException invalid() { return new BusinessException(WorkerError.RESULT_INVALID); }
    private static BusinessException unavailable() { return new BusinessException(WorkerError.UNAVAILABLE); }
}
