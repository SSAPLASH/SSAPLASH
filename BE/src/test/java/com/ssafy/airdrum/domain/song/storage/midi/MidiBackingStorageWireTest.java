package com.ssafy.airdrum.domain.song.storage.midi;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.ssafy.airdrum.domain.chart.storage.worker.WorkerStore.Format;

class MidiBackingStorageWireTest {
    @TempDir Path temp;
    HttpServer server; MidiBackingStorageConfiguration.MidiBackingS3 store;
    final AtomicReference<byte[]> body=new AtomicReference<>();
    final AtomicReference<String> type=new AtomicReference<>(), sha=new AtomicReference<>(), reported=new AtomicReference<>();
    @BeforeEach void start() throws Exception {
        server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/",exchange -> {
            String query=exchange.getRequestURI().getRawQuery();
            var headers=exchange.getResponseHeaders();
            if (query!=null && query.startsWith("versioning")) {
                byte[] xml="<VersioningConfiguration xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"/>".getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200,xml.length); exchange.getResponseBody().write(xml);
            } else if (exchange.getRequestMethod().equals("PUT")) {
                body.set(exchange.getRequestBody().readAllBytes());
                type.set(exchange.getRequestHeaders().getFirst("Content-Type"));
                sha.set(exchange.getRequestHeaders().getFirst("x-amz-meta-sha256"));
                exchange.sendResponseHeaders(200,-1);
            } else {
                headers.set("Content-Type",reported.get()==null?type.get():reported.get());
                if (sha.get()!=null) headers.set("x-amz-meta-sha256",sha.get());
                if (exchange.getRequestMethod().equals("HEAD")) {
                    headers.set("Content-Length",Integer.toString(body.get().length)); exchange.sendResponseHeaders(200,-1);
                } else { exchange.sendResponseHeaders(200,body.get().length); exchange.getResponseBody().write(body.get()); }
            }
            exchange.close();
        });
        server.start();
        store=new MidiBackingStorageConfiguration().midiBackingStore(true,"http://127.0.0.1:"+server.getAddress().getPort(),
                "us-east-1","backing","access","secret");
    }
    @AfterEach void stop() { store.close(); server.stop(0); }
    long deadline() { return System.nanoTime()+TimeUnit.SECONDS.toNanos(20); }
    @Test void uploadsDeclaredTypeAndReadsBackWithinLimit() throws Exception {
        Path file=temp.resolve("a.ogg"), copy=temp.resolve("b.ogg"); Files.write(file,new byte[]{1,2,3,4,5});
        store.put("accompaniment/1/a.ogg",file,Format.OPUS,5,"a".repeat(64),deadline());
        assertThat(type.get()).isEqualTo("audio/ogg");
        store.get("accompaniment/1/a.ogg",copy,5,deadline());
        assertThat(Files.readAllBytes(copy)).containsExactly(1,2,3,4,5);
        assertThatThrownBy(()->store.get("accompaniment/1/a.ogg",copy,4,deadline())).isInstanceOf(java.io.IOException.class);
        reported.set("audio/flac");
        assertThatThrownBy(()->store.put("accompaniment/1/a.ogg",file,Format.OPUS,5,"a".repeat(64),deadline())).isInstanceOf(IllegalStateException.class);
    }
}
