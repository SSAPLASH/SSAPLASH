package com.ssafy.airdrum.domain.song.worker.midi;

import static org.assertj.core.api.Assertions.assertThat;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerAudioProbe;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerStore.Format;
import tools.jackson.databind.json.JsonMapper;

/** 실제 ffmpeg로 바꾼 Opus가 형식 검사를 통과하고 소리의 시작 위치가 그대로인지 확인한다. */
@EnabledIfEnvironmentVariable(named="MIDI_TEST_FFMPEG",matches=".+")
class AccompanimentConversionIntegrationTest {
    @TempDir Path temp;
    @Test void encodedOpusKeepsFormatDurationAndOnset() throws Exception {
        String ffmpeg=System.getenv("MIDI_TEST_FFMPEG"), ffprobe=System.getenv("MIDI_TEST_FFPROBE");
        var probe=new WorkerAudioProbe(ffprobe,JsonMapper.builder().build());
        Path flac=temp.resolve("source.flac"), ogg=temp.resolve("output.ogg"), raw=temp.resolve("decoded.raw");
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(60);
        try (var runner=new MidiRenderer("","",ffmpeg,ffprobe)) {
            // 0.5초까지 무음, 그 뒤 사인파인 2초 음원.
            runner.run(List.of(ffmpeg,"-v","error","-y","-f","lavfi","-i",
                    "aevalsrc=exprs='if(gte(t,0.5),0.5*sin(2*PI*1000*t),0)|if(gte(t,0.5),0.5*sin(2*PI*1000*t),0)':s=44100:d=2",
                    "-sample_fmt","s16","-c:a","flac",flac.toString()),temp,deadline,()->true);
            int duration=probe.durationMs(flac,Format.FLAC);
            assertThat(duration).isEqualTo(2000);
            runner.encodeOpus(flac,ogg,deadline);
            probe.verify(ogg,Format.OPUS,duration);
            runner.run(List.of(ffmpeg,"-v","error","-y","-i",ogg.toString(),"-f","s16le","-acodec","pcm_s16le",raw.toString()),temp,deadline,()->true);
        }
        byte[] pcm=Files.readAllBytes(raw);
        int onset=0; while (Math.abs((short)((pcm[onset*4]&255)|(pcm[onset*4+1]<<8)))<8000) onset++;
        assertThat(onset/48.0).isBetween(495.0,505.0);
    }
    /** 합성 결과는 곡보다 짧거나 길 수 있다. 시작은 그대로 두고 끝만 곡 길이에 맞춘다. */
    @Test void renderedWaveIsPaddedOrTrimmedToSongLength() throws Exception {
        String ffmpeg=System.getenv("MIDI_TEST_FFMPEG"), ffprobe=System.getenv("MIDI_TEST_FFPROBE");
        var probe=new WorkerAudioProbe(ffprobe,JsonMapper.builder().build());
        Path wave=temp.resolve("render.wav"), ogg=temp.resolve("output.ogg"), raw=temp.resolve("decoded.raw");
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(60);
        try (var runner=new MidiRenderer("","",ffmpeg,ffprobe)) {
            runner.run(List.of(ffmpeg,"-v","error","-y","-f","lavfi","-i",
                    "aevalsrc=exprs='0.5*sin(2*PI*1000*t)|0.5*sin(2*PI*1000*t)':s=44100:d=2",wave.toString()),temp,deadline,()->true);
            for (int duration:new int[] {1,1501,3333}) {
                runner.encodeOpus(wave,ogg,duration,deadline,()->true);
                probe.verify(ogg,Format.OPUS,duration);
                runner.run(List.of(ffmpeg,"-v","error","-y","-i",ogg.toString(),"-f","s16le","-acodec","pcm_s16le",raw.toString()),temp,deadline,()->true);
                assertThat(Files.size(raw)).isEqualTo(duration*48L*4);
            }
        }
    }
}
