package com.ssafy.airdrum.domain.song.worker.midi;

import static org.assertj.core.api.Assertions.assertThat;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerAudioProbe;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerStore.Format;
import com.ssafy.airdrum.domain.song.service.management.SongAssetCleanup;
import com.ssafy.airdrum.domain.song.storage.midi.MidiBackingStore;
import tools.jackson.databind.json.JsonMapper;

/** 저장소와 인코더만 대역이고 DB와 ffprobe는 실제로 쓴다. */
@SpringBootTest(properties={"midi.test.isolated=true","spring.datasource.hikari.schema=public"})
@Transactional
class AccompanimentConversionTest {
    @Autowired JdbcTemplate db;
    @Autowired PlatformTransactionManager manager;
    @Autowired SongAssetCleanup assets;
    @TempDir Path temp;
    final Map<String,byte[]> objects=new HashMap<>();
    final Map<String,Format> formats=new HashMap<>();
    byte[] encoded; Runnable afterUpload=()->{};
    long user,song; String old;

    final MidiBackingStore store=new MidiBackingStore() {
        public void get(String key,Path target,long max,long deadline) throws IOException {
            if (!objects.containsKey(key)) throw new IOException("없음");
            Files.write(target,objects.get(key));
        }
        public void put(String key,Path path,Format format,long size,String sha,long deadline) {
            assertThat(db.queryForObject("SELECT count(*) FROM file_cleanup_tasks WHERE object_key=?",Integer.class,key)).isEqualTo(1);
            try { objects.put(key,Files.readAllBytes(path)); } catch (IOException e) { throw new IllegalStateException(e); }
            formats.put(key,format); afterUpload.run();
        }
        public boolean exists(String key) { return objects.containsKey(key); }
        public void delete(String key) { objects.remove(key); }
    };
    byte[] resource(String name) throws IOException { try (var in=getClass().getResourceAsStream("/worker/"+name)) { return in.readAllBytes(); } }
    @BeforeEach void setup() throws Exception {
        encoded=resource("one-second-opus.ogg");
        user=db.queryForObject("INSERT INTO users(nickname) VALUES('convert') RETURNING id",Long.class);
        song=song("AUDIO","READY",user);
        old=key(song); attach(song,old);
    }
    long song(String source,String status,Long owner) {
        return db.queryForObject("INSERT INTO songs(owner_id,title,source,status,duration_ms,license) VALUES(?,'convert',?,?,1000,'test') RETURNING id",Long.class,owner,source,status);
    }
    String key(long id) { return "accompaniment/"+id+"/"+UUID.randomUUID()+"/"+UUID.randomUUID()+".flac"; }
    void attach(long id,String key) throws IOException {
        db.update("UPDATE songs SET accompaniment_key=? WHERE id=?",key,id); objects.put(key,resource("one-second.flac"));
    }
    String current(long id) { return db.queryForObject("SELECT accompaniment_key FROM songs WHERE id=?",String.class,id); }
    double days(String key) {
        return db.queryForObject("SELECT extract(epoch from next_attempt_at-clock_timestamp())/86400 FROM file_cleanup_tasks WHERE object_key=? AND status='PENDING'",Double.class,key);
    }
    String output; int code;
    void run(String... args) {
        var bytes=new ByteArrayOutputStream();
        var probe=new WorkerAudioProbe(System.getenv().getOrDefault("AUDIO_FFPROBE_PATH","ffprobe"),JsonMapper.builder().build());
        code=new AccompanimentConversion(db,manager,store,(in,out,deadline)->Files.write(out,encoded),probe,temp)
                .run(args,new PrintStream(bytes,true,StandardCharsets.UTF_8));
        output=bytes.toString(StandardCharsets.UTF_8);
    }
    void run(long id) { run("--apply","--song-id",Long.toString(id)); }

    @Test void dryRunListsTargetsWithoutChangingAnything() {
        run("--song-id",Long.toString(song));
        assertThat(code).isZero();
        assertThat(output).contains(song+" DRY_RUN "+old,"대상 1곡");
        assertThat(current(song)).isEqualTo(old);
        assertThat(objects).hasSize(1);
    }
    @Test void convertsOnceAndKeepsOldFileForFourteenDays() throws Exception {
        // 워커가 만든 반주에는 이미 시각이 지난 정리 기록이 있다.
        db.update("INSERT INTO file_cleanup_tasks(object_key,file_role,user_id,next_attempt_at) VALUES(?,'ACCOMPANIMENT',?,clock_timestamp()-interval '1 day')",old,user);
        run(song);
        assertThat(code).isZero();
        String key=current(song);
        assertThat(key).startsWith("accompaniment/"+song+"/").endsWith(".ogg");
        assertThat(formats.get(key)).isEqualTo(Format.OPUS);
        assertThat(output).contains(old+" -> "+key,"변환 1, 건너뜀 0, 실패 0");
        assertThat(objects).containsKeys(old,key);
        assertThat(days(old)).isBetween(13.9,14.1);
        run(song);
        assertThat(output).contains("변환 0, 건너뜀 0, 실패 0, 대상 0");
        assertThat(current(song)).isEqualTo(key);
        try (var left=Files.list(temp)) { assertThat(left).isEmpty(); }
    }
    @Test void backingChangedDuringConversionIsNotOverwritten() {
        String other=key(song);
        afterUpload=()->db.update("UPDATE songs SET accompaniment_key=? WHERE id=?",other,song);
        run(song);
        assertThat(code).isZero();
        assertThat(output).contains(song+" SKIPPED");
        assertThat(current(song)).isEqualTo(other);
        String orphan=formats.keySet().iterator().next();
        assertThat(days(orphan)).isLessThanOrEqualTo(0);
        assertThat(db.queryForObject("SELECT count(*) FROM file_cleanup_tasks WHERE object_key=?",Integer.class,old)).isZero();
    }
    @Test void songDeletedOrOwnerWithdrawnDuringConversionIsNotRevived() {
        afterUpload=()->db.update("UPDATE songs SET deleted_at=clock_timestamp() WHERE id=?",song);
        run(song);
        assertThat(output).contains("SKIPPED"); assertThat(current(song)).isEqualTo(old);
        db.update("UPDATE songs SET deleted_at=NULL WHERE id=?",song);
        afterUpload=()->db.update("UPDATE users SET status='WITHDRAWN',withdrawn_at=clock_timestamp() WHERE id=?",user);
        run(song);
        assertThat(output).contains("SKIPPED"); assertThat(current(song)).isEqualTo(old);
    }
    @Test void invalidResultAndMissingSourceKeepExistingBackingAndContinue() throws Exception {
        long missing=song("AUDIO","READY",user); String gone=key(missing); attach(missing,gone); objects.remove(gone);
        encoded=resource("mono-opus.ogg");
        run("--apply","--song-id",Long.toString(song),"--song-id",Long.toString(missing));
        assertThat(code).isEqualTo(1);
        assertThat(output).contains(song+" ERROR",missing+" ERROR","실패 2");
        assertThat(current(song)).isEqualTo(old); assertThat(current(missing)).isEqualTo(gone);
        assertThat(formats).isEmpty();
    }
    @Test void selectsOnlyReadyFlacSongsAndHonorsLimit() throws Exception {
        long processing=song("AUDIO","PROCESSING",user); attach(processing,key(processing));
        long wav=song("AUDIO","READY",user); db.update("UPDATE songs SET accompaniment_key=? WHERE id=?","accompaniment/"+wav+"/"+UUID.randomUUID()+".wav",wav);
        long builtin=song("BUILTIN","READY",null); attach(builtin,"accompaniment/"+builtin+".flac");
        run("--apply","--limit","1","--song-id",Long.toString(processing),"--song-id",Long.toString(wav),
                "--song-id",Long.toString(song),"--song-id",Long.toString(builtin));
        assertThat(output).contains("대상 1"); assertThat(current(song)).endsWith(".ogg");
        assertThat(current(processing)).endsWith(".flac");
        run(builtin);
        assertThat(current(builtin)).endsWith(".ogg");
        assertThat(days("accompaniment/"+builtin+".flac")).isBetween(13.9,14.1);
    }
    @Test void deletingSongAlsoReleasesRetainedOldFile() {
        run(song);
        assertThat(days(old)).isGreaterThan(13);
        assets.registerAll(user,song,current(song),null);
        assertThat(days(old)).isLessThanOrEqualTo(0);
    }
    @Test void rejectsUnknownOrInvalidArguments() {
        for (var args:new String[][] {{"--force"},{"--limit"},{"--limit","0"},{"--song-id","x"},{"--song-id","-1"},{Long.toString(song)}}) {
            run(args);
            assertThat(code).isEqualTo(2); assertThat(output).contains("사용법");
        }
        assertThat(current(song)).isEqualTo(old);
    }
}
