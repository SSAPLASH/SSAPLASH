package com.ssafy.airdrum.domain.song.worker.midi;

import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.ssafy.airdrum.domain.chart.storage.ChartAssetKeyPolicy;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerAudioProbe;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerStore.Format;
import com.ssafy.airdrum.domain.song.storage.midi.MidiBackingStore;

/** 운영자가 실행하는 일회성 명령. 기존 FLAC 반주를 한 곡씩 Ogg Opus로 바꾸고 옛 파일은 14일 동안 남긴다. */
final class AccompanimentConversion {
    interface Encoder { void encode(Path source,Path target,long deadlineNanos) throws Exception; }
    private record Song(long id,Long owner,String key) {}
    private static final String USAGE="사용법: --convert-accompaniment [--apply] [--limit N] [--song-id ID ...]";
    private static final Duration PER_SONG=Duration.ofMinutes(10);
    private final JdbcTemplate db; private final TransactionTemplate tx; private final MidiBackingStore store;
    private final Encoder encoder; private final WorkerAudioProbe probe; private final Path base;
    private final ChartAssetKeyPolicy keys=new ChartAssetKeyPolicy();
    AccompanimentConversion(JdbcTemplate db,PlatformTransactionManager manager,MidiBackingStore store,
            Encoder encoder,WorkerAudioProbe probe,Path base) {
        this.db=db; this.tx=new TransactionTemplate(manager); this.tx.setTimeout(10); this.store=store;
        this.encoder=encoder; this.probe=probe; this.base=base;
    }
    int run(String[] args,PrintStream output) {
        boolean apply=false; Integer limit=null; var ids=new LinkedHashSet<Long>();
        try {
            for (int i=0;i<args.length;i++) switch (args[i]) {
                case "--apply" -> apply=true;
                case "--limit" -> { limit=Integer.parseInt(args[++i]); if (limit<=0) throw new NumberFormatException(); }
                case "--song-id" -> { long id=Long.parseLong(args[++i]); if (id<=0) throw new NumberFormatException(); ids.add(id); }
                default -> throw new IllegalArgumentException();
            }
        } catch (IllegalArgumentException | ArrayIndexOutOfBoundsException e) { output.println(USAGE); return 2; }
        var songs=targets(ids,limit);
        int converted=0,skipped=0,failed=0;
        for (var song:songs) {
            if (!apply) { output.println(song.id()+" DRY_RUN "+song.key()); continue; }
            if (Thread.currentThread().isInterrupted()) break;
            try {
                String key=convert(song,output);
                if (key==null) { skipped++; output.println(song.id()+" SKIPPED (처리 중 곡 또는 반주가 바뀜)"); }
                else converted++;
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            catch (Exception e) { failed++; output.println(song.id()+" ERROR "+e.getClass().getSimpleName()+" (기존 반주 유지)"); }
        }
        output.println(apply ? "변환 "+converted+", 건너뜀 "+skipped+", 실패 "+failed+", 대상 "+songs.size()
                : "대상 "+songs.size()+"곡. 실제로 바꾸려면 --apply를 붙이세요.");
        return failed==0 && !Thread.currentThread().isInterrupted()?0:1;
    }
    private List<Song> targets(java.util.Set<Long> ids,Integer limit) {
        // 채보 중인 곡은 실패하면 반주가 지워지므로 완료된 곡만 고른다. 이미 바꾼 곡은 .ogg라 다시 잡히지 않는다.
        var sql=new StringBuilder("""
                SELECT s.id,s.owner_id,s.accompaniment_key FROM songs s LEFT JOIN users u ON u.id=s.owner_id
                WHERE s.accompaniment_key LIKE '%.flac' AND s.deleted_at IS NULL AND s.status='READY'
                  AND (s.source='BUILTIN' OR u.status='ACTIVE')
                """);
        var params=new ArrayList<Object>(ids);
        if (!ids.isEmpty()) sql.append(" AND s.id IN (").append(String.join(",",java.util.Collections.nCopies(ids.size(),"?"))).append(")");
        sql.append(" ORDER BY s.id");
        if (limit!=null) { sql.append(" LIMIT ?"); params.add(limit); }
        return db.query(sql.toString(),(r,n)->new Song(r.getLong(1),r.getObject(2,Long.class),r.getString(3)),params.toArray());
    }
    private String convert(Song song,PrintStream output) throws Exception {
        keys.accompaniment(song.id(),song.key());
        long deadline=System.nanoTime()+PER_SONG.toNanos();
        Path dir=Files.createTempDirectory(base,"convert-");
        try {
            Path source=dir.resolve("source.flac"), target=dir.resolve("output.ogg");
            store.get(song.key(),source,MidiRenderer.MAX_OUTPUT,deadline);
            int duration=probe.durationMs(source,Format.FLAC);
            encoder.encode(source,target,deadline);
            probe.verify(target,Format.OPUS,duration);
            long before=Files.size(source), after=Files.size(target);
            var digest=MessageDigest.getInstance("SHA-256");
            try (var in=Files.newInputStream(target)) { byte[] b=new byte[65536]; int n; while ((n=in.read(b))!=-1) digest.update(b,0,n); }
            String key="accompaniment/"+song.id()+"/"+UUID.randomUUID()+"/"+UUID.randomUUID()+Format.OPUS.extension();
            keys.accompaniment(song.id(),key);
            // 업로드보다 먼저 정리 대상을 기록해 중간에 멈춰도 참조 없는 파일이 남지 않게 한다.
            db.update("""
                    INSERT INTO file_cleanup_tasks(object_key,file_role,user_id,next_attempt_at)
                    VALUES(?,'ACCOMPANIMENT',?,clock_timestamp()+interval '1 hour')
                    """,key,song.owner());
            store.put(key,target,Format.OPUS,after,HexFormat.of().formatHex(digest.digest()),deadline);
            if (!replace(song,key)) return null;
            // 옛 키는 14일 안에 되돌릴 때 필요하다.
            output.println(song.id()+" CONVERTED "+song.key()+" -> "+key+" ("+before+" -> "+after+" bytes)");
            return key;
        } finally {
            try (var files=Files.walk(dir)) { for (var path:files.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path); }
        }
    }
    /** 잠금 순서는 다른 곡 작업과 같이 회원 → 곡 → 정리 기록이다. */
    private boolean replace(Song song,String key) {
        return Boolean.TRUE.equals(tx.execute(s -> {
            db.execute("SET LOCAL lock_timeout='3s'");
            boolean active=song.owner()==null
                    || List.of("ACTIVE").equals(db.queryForList("SELECT status FROM users WHERE id=? FOR SHARE",String.class,song.owner()));
            db.queryForList("SELECT id FROM songs WHERE id=? FOR UPDATE",Long.class,song.id());
            boolean reserved=!db.queryForList("SELECT id FROM file_cleanup_tasks WHERE object_key=? AND status='PENDING' FOR UPDATE",Long.class,key).isEmpty();
            boolean updated=active && reserved && db.update("""
                    UPDATE songs SET accompaniment_key=?,updated_at=clock_timestamp()
                    WHERE id=? AND accompaniment_key=? AND deleted_at IS NULL
                    """,key,song.id(),song.key())==1;
            if (!updated) {
                db.update("""
                        UPDATE file_cleanup_tasks SET status='PENDING',deleted_at=NULL,next_attempt_at=clock_timestamp(),
                          updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') WHERE object_key=?
                        """,key);
                return false;
            }
            // 옛 반주는 만들 때 이미 정리 기록이 생긴다. 새로 넣는 것만으로는 바로 지워지므로 기존 기록도 14일 뒤로 미룬다.
            db.update("""
                    INSERT INTO file_cleanup_tasks(object_key,file_role,user_id,next_attempt_at)
                    VALUES(?,'ACCOMPANIMENT',?,clock_timestamp()+interval '14 days')
                    ON CONFLICT(object_key) DO UPDATE SET status='PENDING',deleted_at=NULL,
                      next_attempt_at=clock_timestamp()+interval '14 days',
                      midi_recheck_until=CASE WHEN file_cleanup_tasks.midi_job_id IS NULL THEN file_cleanup_tasks.midi_recheck_until
                        ELSE clock_timestamp()+interval '15 days' END,
                      updated_at=greatest(clock_timestamp(),file_cleanup_tasks.updated_at+interval '1 microsecond')
                    """,song.key(),song.owner());
            return true;
        }));
    }
}
