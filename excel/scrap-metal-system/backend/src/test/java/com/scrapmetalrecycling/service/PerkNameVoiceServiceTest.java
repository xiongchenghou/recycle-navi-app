package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;

import java.io.ByteArrayInputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 特典の名前の声（大王 2026-10-25）: 名前が変わったときだけ作る・鍵が無ければ NONE・失敗は FAILED と短い理由 */
class PerkNameVoiceServiceTest {

    private HttpServer server;

    @AfterEach
    void stop() {
        if (server != null) server.stop(0);
        detach.forEach(Runnable::run);
    }

    /** 偽の BytePlus。返す行を差し替えられる */
    private String startServer(AtomicReference<String> responseLines, AtomicInteger calls, AtomicReference<String> lastBody,
                               Map<String, String> lastHeaders) throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/tts", ex -> {
            calls.incrementAndGet();
            lastBody.set(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            for (String h : List.of("X-Api-Key", "X-Api-App-Key", "X-Api-Resource-Id")) {
                lastHeaders.put(h, ex.getRequestHeaders().getFirst(h));
            }
            byte[] out = responseLines.get().getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, out.length);
            try (OutputStream os = ex.getResponseBody()) {
                os.write(out);
            }
        });
        server.start();
        return "http://127.0.0.1:" + server.getAddress().getPort() + "/tts";
    }

    /** 声の工程のログを拾う（鍵・応答の本文がログへ出ないことを見る） */
    private final List<Runnable> detach = new ArrayList<>();

    private List<ILoggingEvent> captureLogs() {
        Logger logger = (Logger) LoggerFactory.getLogger(PerkNameVoiceService.class);
        ListAppender<ILoggingEvent> app = new ListAppender<>();
        app.start();
        logger.addAppender(app);
        detach.add(() -> logger.detachAppender(app));
        return app.list;
    }

    private static String chunk(byte[] audio) {
        return "{\"code\":0,\"data\":\"" + Base64.getEncoder().encodeToString(audio) + "\"}\n";
    }

    /** 表の代わり */
    static class FakeStore implements PerkNameVoiceStore {
        final Map<Long, String> names = new HashMap<>();
        final Map<Long, String> texts = new HashMap<>();
        final List<String> writes = new ArrayList<>();
        final Map<Long, byte[]> mp3s = new HashMap<>();
        final Map<Long, String> errors = new HashMap<>();

        @Override public Optional<String> findJaName(long perkId) { return Optional.ofNullable(names.get(perkId)); }
        @Override public Optional<String> findNameVoiceText(long perkId) { return Optional.ofNullable(texts.get(perkId)); }
        @Override public void saveNameVoice(long perkId, byte[] mp3, String text, Status status, String error) {
            writes.add(perkId + ":" + status);
            if (text == null) texts.remove(perkId); else texts.put(perkId, text);
            if (mp3 == null) mp3s.remove(perkId); else mp3s.put(perkId, mp3);
            if (error == null) errors.remove(perkId); else errors.put(perkId, error);
        }
    }

    @SuppressWarnings("unchecked")
    private static ObjectProvider<PerkNameVoiceStore> provider(PerkNameVoiceStore s) {
        ObjectProvider<PerkNameVoiceStore> p = mock(ObjectProvider.class);
        when(p.getIfAvailable()).thenReturn(s);
        return p;
    }

    private static BytePlusTtsClient client(String url, String key, String app) {
        return new BytePlusTtsClient(key, app, url, "seed-tts-2.0", 5);
    }

    @Test
    void 名前から文を作り_Bonnieでmp3を頼み_READYで保存する() throws Exception {
        AtomicReference<String> lines = new AtomicReference<>(chunk(new byte[]{1, 2}) + chunk(new byte[]{3}) + "{\"code\":20000000}\n");
        AtomicInteger calls = new AtomicInteger();
        AtomicReference<String> body = new AtomicReference<>();
        Map<String, String> headers = new HashMap<>();
        String url = startServer(lines, calls, body, headers);
        FakeStore store = new FakeStore();
        store.names.put(7L, " 缶コーヒー ");

        new PerkNameVoiceService(client(url, "k-test", "a-test"), provider(store)).refreshNow(7L);

        assertThat(store.writes).containsExactly("7:PENDING", "7:READY");
        assertThat(store.mp3s.get(7L)).containsExactly(1, 2, 3);
        assertThat(store.texts.get(7L)).isEqualTo("お客様が、缶コーヒーをお選びです。");
        JsonNode req = new ObjectMapper().readTree(body.get());
        assertThat(req.at("/req_params/text").asText()).isEqualTo("お客様が、缶コーヒーをお選びです。");
        assertThat(req.at("/req_params/speaker").asText()).isEqualTo("ja_female_bv024_uranus_bigtts");
        assertThat(req.at("/req_params/audio_params/format").asText()).isEqualTo("mp3");
        assertThat(req.at("/req_params/additions").asText()).contains("\"explicit_language\":\"ja\"");
        assertThat(headers).containsEntry("X-Api-Key", "k-test").containsEntry("X-Api-App-Key", "a-test")
                .containsEntry("X-Api-Resource-Id", "seed-tts-2.0");
    }

    @Test
    void 同じ文で作ってあれば作り直さない_名前が変われば作り直す() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        String url = startServer(new AtomicReference<>(chunk(new byte[]{9})), calls, new AtomicReference<>(), new HashMap<>());
        FakeStore store = new FakeStore();
        store.names.put(1L, "お茶");
        PerkNameVoiceService svc = new PerkNameVoiceService(client(url, "k", "a"), provider(store));

        svc.refreshNow(1L);
        svc.refreshNow(1L);
        assertThat(calls.get()).isEqualTo(1);

        store.names.put(1L, "緑茶");
        svc.refreshNow(1L);
        assertThat(calls.get()).isEqualTo(2);
        assertThat(store.texts.get(1L)).isEqualTo("お客様が、緑茶をお選びです。");
    }

    @Test
    void 鍵が無ければ通信せずNONE() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        String url = startServer(new AtomicReference<>(chunk(new byte[]{9})), calls, new AtomicReference<>(), new HashMap<>());
        for (String[] keys : new String[][]{{"", "a"}, {"k", ""}, {null, null}}) {
            FakeStore store = new FakeStore();
            store.names.put(1L, "お茶");
            new PerkNameVoiceService(client(url, keys[0], keys[1]), provider(store)).refreshNow(1L);
            assertThat(store.writes).containsExactly("1:NONE");
        }
        assertThat(calls.get()).isZero();
    }

    @Test
    void 失敗はFAILEDと短い理由_古い声は残さない_鍵を理由に書かない() throws Exception {
        AtomicReference<String> lines = new AtomicReference<>("{\"code\":45000000,\"message\":\"quota k-secret\"}\n");
        String url = startServer(lines, new AtomicInteger(), new AtomicReference<>(), new HashMap<>());
        FakeStore store = new FakeStore();
        store.names.put(3L, "飴");
        store.texts.put(3L, "お客様が、古い名前をお選びです。");
        store.mp3s.put(3L, new byte[]{5});

        List<ILoggingEvent> logs = captureLogs();
        new PerkNameVoiceService(client(url, "k-secret", "a"), provider(store)).refreshNow(3L);

        assertThat(logs).isNotEmpty();
        assertThat(logs).allSatisfy(e -> assertThat(e.getFormattedMessage()).doesNotContain("k-secret").doesNotContain("quota"));
        assertThat(store.writes).containsExactly("3:PENDING", "3:FAILED");
        assertThat(store.mp3s).doesNotContainKey(3L);
        assertThat(store.errors.get(3L)).contains("45000000").doesNotContain("k-secret").doesNotContain("quota");
    }

    @Test
    void 名前が空はNONE_特典が無い_置き場が無いは何もしない() {
        BytePlusTtsClient tts = client("http://127.0.0.1:1/never", "k", "a");
        FakeStore store = new FakeStore();
        store.names.put(1L, "  ");
        PerkNameVoiceService svc = new PerkNameVoiceService(tts, provider(store));
        svc.refreshNow(1L);
        svc.refreshNow(2L);
        assertThat(store.writes).containsExactly("1:NONE");

        new PerkNameVoiceService(tts, provider(null)).refreshNow(1L);
    }

    @Test
    // 締め切りが外れると本文を永久に待つ。JUnit 側でも打ち切って「固まる」を「赤」にする
    @Timeout(value = 8, threadMode = Timeout.ThreadMode.SEPARATE_THREAD)
    void 頭だけ返して本文が止まる応答は締め切りで失敗_後ろの特典を塞がない() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        server.createContext("/tts", ex -> {
            ex.sendResponseHeaders(200, 0);
            OutputStream os = ex.getResponseBody();
            os.write(chunk(new byte[]{1}).getBytes(StandardCharsets.UTF_8));
            os.flush();
            try {
                Thread.sleep(10_000);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        });
        server.start();
        String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/tts";
        FakeStore store = new FakeStore();
        store.names.put(4L, "水");
        long t0 = System.nanoTime();
        new PerkNameVoiceService(new BytePlusTtsClient("k", "a", url, "seed-tts-2.0", 1), provider(store)).refreshNow(4L);
        assertThat((System.nanoTime() - t0) / 1_000_000).isLessThan(5_000);
        assertThat(store.writes).containsExactly("4:PENDING", "4:FAILED");
        assertThat(store.errors.get(4L)).contains("1 秒");
    }

    @Test
    void HTTPの失敗は番号だけを理由に_本文も鍵もログと理由へ出さない() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/tts", ex -> {
            byte[] out = "quota exceeded for k-secret".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(503, out.length);
            try (OutputStream os = ex.getResponseBody()) {
                os.write(out);
            }
        });
        server.start();
        String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/tts";
        FakeStore store = new FakeStore();
        store.names.put(5L, "茶");
        List<ILoggingEvent> logs = captureLogs();

        new PerkNameVoiceService(client(url, "k-secret", "a"), provider(store)).refreshNow(5L);

        assertThat(store.writes).containsExactly("5:PENDING", "5:FAILED");
        assertThat(store.errors.get(5L)).contains("HTTP 503").doesNotContain("k-secret").doesNotContain("quota");
        assertThat(logs).isNotEmpty();
        assertThat(logs).allSatisfy(e -> assertThat(e.getFormattedMessage())
                .contains("HTTP 503").doesNotContain("k-secret").doesNotContain("quota"));
    }

    @Test
    // 頭さえ返さない応答。締め切りが外れると永久に待つので JUnit 側でも打ち切る
    @Timeout(value = 8, threadMode = Timeout.ThreadMode.SEPARATE_THREAD)
    void 頭も返さない応答も締め切りで失敗() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        server.createContext("/tts", ex -> {
            try {
                Thread.sleep(10_000);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        });
        server.start();
        String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/tts";
        FakeStore store = new FakeStore();
        store.names.put(6L, "水");
        long t0 = System.nanoTime();
        new PerkNameVoiceService(new BytePlusTtsClient("k", "a", url, "seed-tts-2.0", 1), provider(store)).refreshNow(6L);
        assertThat((System.nanoTime() - t0) / 1_000_000).isLessThan(5_000);
        assertThat(store.writes).containsExactly("6:PENDING", "6:FAILED");
    }

    @Test
    void 音が1バイトも無い応答は失敗() {
        assertThatThrownBy(() -> BytePlusTtsClient.readStream(
                new ByteArrayInputStream("{\"code\":20000000}\n".getBytes(StandardCharsets.UTF_8))))
                .isInstanceOf(BytePlusTtsClient.TtsException.class);
    }
}
