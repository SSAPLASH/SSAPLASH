package com.ssafy.airdrum.domain.song.storage.midi;

import java.nio.file.Path;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerStore.Format;

public interface MidiBackingStore {
    /** 상한을 넘거나 중간에 끊긴 객체는 예외로 거절한다. */
    void get(String key, Path target, long maxBytes, long deadlineNanos) throws java.io.IOException;
    void put(String key, Path path, Format format, long size, String sha256, long deadlineNanos);
    boolean exists(String key);
    void delete(String key);
}
