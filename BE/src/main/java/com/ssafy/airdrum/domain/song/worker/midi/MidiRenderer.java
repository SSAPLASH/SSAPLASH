package com.ssafy.airdrum.domain.song.worker.midi;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import com.ssafy.airdrum.domain.song.model.midi.MidiAccompanimentTiming;
import com.ssafy.airdrum.domain.chart.dto.ChartResponses.Timing;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerAudioProbe;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerStore.Format;
import com.ssafy.airdrum.global.error.BusinessException;
import com.ssafy.airdrum.global.worker.WorkerError;
import tools.jackson.databind.json.JsonMapper;

/** 외부 프로세스를 셸 없이 실행하고 시간·작업 디스크·출력 바이트를 제한한다. */
public class MidiRenderer implements AutoCloseable {
    static final long MAX_TEMP=1024L*1024*1024, MAX_OUTPUT=384L*1024*1024;
    private static final int MAX_LOG=64*1024;
    private final String fluidsynth, soundfont, ffmpeg, ffprobe;
    private final long maxTemp, maxOutput;
    private final java.util.concurrent.atomic.AtomicReference<Process> active=new java.util.concurrent.atomic.AtomicReference<>();
    public record Result(Path path,long size,String sha256) {}
    public MidiRenderer(String fluidsynth,String soundfont,String ffmpeg,String ffprobe) {
        this(fluidsynth,soundfont,ffmpeg,ffprobe,MAX_TEMP,MAX_OUTPUT);
    }
    MidiRenderer(String fluidsynth,String soundfont,String ffmpeg,String ffprobe,long maxTemp,long maxOutput) {
        this.fluidsynth=fluidsynth; this.soundfont=soundfont; this.ffmpeg=ffmpeg; this.ffprobe=ffprobe;
        this.maxTemp=maxTemp; this.maxOutput=maxOutput;
    }
    public Result render(byte[] midi, Timing timing,int durationMs,Path dir,long deadline,BooleanSupplier live) throws Exception {
        if (durationMs<=0 || durationMs>1_800_000) throw new IllegalArgumentException("반주 길이가 올바르지 않습니다.");
        Path input=dir.resolve("input.mid"), wave=dir.resolve("render.wav"), result=dir.resolve("output.ogg");
        Files.write(input,MidiAccompanimentTiming.retime(midi,timing));
        run(List.of(fluidsynth,"-ni","-r","44100","-R","0","-C","0","-F",wave.toString(),soundfont,input.toString()),dir,deadline,live);
        encodeOpus(wave,result,durationMs,deadline,live);
        long size=Files.size(result);
        if (size<=0 || size>maxOutput) throw new IllegalArgumentException("반주 크기 제한 초과");
        try { new WorkerAudioProbe(ffprobe,new JsonMapper()).verify(result,Format.OPUS,durationMs); }
        catch (BusinessException e) {
            // 형식·길이 불일치는 다시 해도 같으므로 영구 실패, 프로브 장애는 재시도한다.
            if (e.getErrorCode()==WorkerError.RESULT_INVALID) throw new IllegalArgumentException("반주 형식 또는 길이가 올바르지 않습니다.",e);
            throw e;
        }
        var digest=MessageDigest.getInstance("SHA-256");
        try (var in=Files.newInputStream(result)) {
            byte[] buffer=new byte[65536]; int n;
            while ((n=in.read(buffer))!=-1) { check(deadline,live,dir); digest.update(buffer,0,n); }
        }
        return new Result(result,size,HexFormat.of().formatHex(digest.digest()));
    }
    /** 길이를 바꾸지 않고 변환한다. */
    void encodeOpus(Path source,Path target,long deadline) throws Exception { encodeOpus(source,target,null,deadline,()->true); }
    /** 48kHz 스테레오 Ogg Opus 160kbps. AI 워커가 만드는 반주와 같은 설정이다. 길이를 주면 끝부분만 자르거나 무음으로 채운다. */
    void encodeOpus(Path source,Path target,Integer durationMs,long deadline,BooleanSupplier live) throws Exception {
        var command=new java.util.ArrayList<>(List.of(ffmpeg,"-hide_banner","-loglevel","error","-y","-protocol_whitelist","file",
                "-i",source.toString(),"-map","0:a:0","-map_metadata","-1"));
        if (durationMs!=null) command.addAll(List.of("-af","aresample=48000,apad,atrim=end_sample="+(long)durationMs*48));
        command.addAll(List.of("-c:a","libopus","-b:a","160k","-ar","48000","-ac","2","-f","ogg",target.toString()));
        run(command,target.getParent(),deadline,live);
    }
    String run(List<String> command,Path dir,long deadline,BooleanSupplier live) throws Exception {
        check(deadline,live,dir);
        Process process=new ProcessBuilder(command).start();
        active.set(process);
        var out=new LimitedOutput(process.getInputStream());
        var err=new LimitedOutput(process.getErrorStream());
        Thread stdout=Thread.ofVirtual().start(out), stderr=Thread.ofVirtual().start(err);
        try {
            while (!process.waitFor(250,TimeUnit.MILLISECONDS)) check(deadline,live,dir);
            check(deadline,live,dir);
            stdout.join(2000); stderr.join(2000);
            if (process.exitValue()!=0) throw new IllegalArgumentException("합성 프로세스가 입력 또는 설정을 처리하지 못했습니다.");
            return out.text();
        } finally {
            terminate(process);
            active.compareAndSet(process,null);
            try { process.getInputStream().close(); } catch (Exception ignored) {}
            try { process.getErrorStream().close(); } catch (Exception ignored) {}
            try { process.getOutputStream().close(); } catch (Exception ignored) {}
        }
    }
    private static void terminate(Process process) {
        var children=process.descendants().toList();
        children.forEach(ProcessHandle::destroy);
        if (process.isAlive()) process.destroy();
        try { process.waitFor(2,TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        children.stream().filter(ProcessHandle::isAlive).forEach(ProcessHandle::destroyForcibly);
        if (process.isAlive()) process.destroyForcibly();
        for (var child:children) if (child.isAlive()) try { child.onExit().get(2,TimeUnit.SECONDS); } catch (Exception ignored) {}
    }
    public void close() { var process=active.get(); if (process!=null) terminate(process); }
    private void check(long deadline,BooleanSupplier live,Path dir) throws Exception {
        if (Thread.currentThread().isInterrupted() || System.nanoTime()>=deadline || !live.getAsBoolean())
            throw new IllegalStateException("MIDI 작업 임대 또는 실행 시간이 만료되었습니다.");
        long total=0;
        try (var files=Files.walk(dir)) {
            for (Path path:files.filter(Files::isRegularFile).toList()) {
                long size=Files.size(path); total+=size;
                if (path.getFileName().toString().equals("output.ogg") && size>maxOutput) throw new IllegalArgumentException("반주 크기 제한 초과");
                if (total>maxTemp) throw new IllegalArgumentException("임시 공간 제한 초과");
            }
        }
    }
    private static final class LimitedOutput implements Runnable {
        private final InputStream in; private final ByteArrayOutputStream captured=new ByteArrayOutputStream();
        LimitedOutput(InputStream in) { this.in=in; }
        public void run() {
            try (in) {
                byte[] bytes=new byte[4096]; int n;
                while ((n=in.read(bytes))!=-1) { int keep=Math.min(n,MAX_LOG-captured.size()); if (keep>0) captured.write(bytes,0,keep); }
            } catch (Exception ignored) {}
        }
        String text() { return captured.toString(java.nio.charset.StandardCharsets.UTF_8); }
    }
}
