package com.ssafy.airdrum.domain.chart.storage.worker;

import java.nio.file.Path;
import java.time.Instant;

/** 서버가 생성한 키만 전달한다. 메서드는 데이터베이스 트랜잭션 밖에서 호출한다. */
public interface WorkerStore {
    enum Bucket { AUDIO, ACCOMPANIMENT, SHEET }
    /** 워커가 올릴 수 있는 음원 형식. Opus는 Ogg 컨테이너만 받는다. */
    enum Format {
        FLAC("audio/flac",".flac"), OPUS("audio/ogg",".ogg");
        private final String contentType, extension;
        Format(String contentType,String extension) { this.contentType=contentType; this.extension=extension; }
        public String contentType() { return contentType; }
        public String extension() { return extension; }
        public static java.util.Optional<Format> of(String contentType) {
            return java.util.Arrays.stream(values()).filter(f->f.contentType.equals(contentType)).findFirst();
        }
    }
    record Signed(String url, Instant expiresAt) {}
    record Verified(Path path, Format format, long sizeBytes, String sha256, int durationMs) implements AutoCloseable {
        public void close() {
            try { java.nio.file.Files.deleteIfExists(path); }
            catch (java.io.IOException ignored) { }
        }
    }
    Signed signGet(Bucket bucket, String key);
    Signed signPut(String stagingKey, Format format, long sizeBytes);
    /**
     * 부재·불일치·잘못된 음원은 RESULT_INVALID, 일시 저장소·프로브 장애는 UNAVAILABLE.
     * 길이는 FLAC이면 ms까지 같아야 하고 Opus는 프레임 단위와 pre-skip 때문에 ±100ms를 허용한다.
     */
    Verified inspect(String stagingKey, Format format, long sizeBytes, String sha256, int durationMs);
    /** 검증한 로컬 바이트를 조건부 생성하고 기존 객체가 있으면 동일한 바이트만 수용한다. */
    void promote(Verified file, Bucket bucket, String key);
    boolean exists(Bucket bucket, String key);
    void delete(Bucket bucket, String key);
}
