package com.ssafy.airdrum.domain.chart.storage.worker;

import com.ssafy.airdrum.domain.chart.storage.worker.WorkerStore.Format;
import com.ssafy.airdrum.global.error.BusinessException;
import com.ssafy.airdrum.global.media.AudioDuration;
import com.ssafy.airdrum.global.worker.WorkerError;
import java.io.*;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.file.Path;
import java.util.concurrent.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 로컬 파일이 선언한 형식의 음원인지 ffprobe로 확인한다. 잘못된 음원은 RESULT_INVALID, 프로브 장애는 UNAVAILABLE. */
public final class WorkerAudioProbe {
    private static final BigDecimal OPUS_TOLERANCE_MS = BigDecimal.valueOf(100);
    private final String ffprobe;
    private final JsonMapper json;
    public WorkerAudioProbe(String ffprobe, JsonMapper json) { this.ffprobe=ffprobe; this.json=json; }

    /** 길이는 FLAC이면 ms까지 같아야 하고 Opus는 ±100ms를 허용한다. */
    public void verify(Path file, Format format, int durationMs) {
        if (!sameDuration(format, probe(file, format), durationMs)) throw invalid();
    }
    /** 형식을 확인하고 파일 길이를 밀리초로 올려 돌려준다. MIDI 반주는 10분을 넘을 수 있어 상한을 두지 않는다. */
    public int durationMs(Path file, Format format) {
        try {
            int value = new BigDecimal(probe(file, format)).movePointRight(3).setScale(0, RoundingMode.CEILING).intValueExact();
            if (value <= 0) throw invalid();
            return value;
        } catch (NumberFormatException | ArithmeticException e) { throw invalid(); }
    }
    private String probe(Path file, Format format) {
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
            if (!container(format).equals(info.path("format_name").asText())) throw invalid();
            int count = 0;
            for (var s : root.path("streams")) {
                if (!"audio".equals(s.path("codec_type").asText()) || s.path("channels").asInt() != 2 || !sameCodec(format, s)) throw invalid();
                count++;
            }
            if (count != 1) throw invalid();
            return info.path("duration").asText();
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
    private static BusinessException invalid() { return new BusinessException(WorkerError.RESULT_INVALID); }
    private static BusinessException unavailable() { return new BusinessException(WorkerError.UNAVAILABLE); }
}
