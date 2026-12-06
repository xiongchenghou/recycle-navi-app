package com.scrapmetalrecycling.service;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.NtaLookupDTO.SearchMode;
import com.scrapmetalrecycling.exception.NtaLookupException;
import com.scrapmetalrecycling.service.NtaLookupService.Caller;
import com.scrapmetalrecycling.service.NtaLookupService.Lane;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 流量の関所に「車道」を足す（会社しらべ 2026-09-16）。
 *
 * <h2>なぜ車道が要るか</h2>
 * <p>老板娘の独立アプリ（LOOKUP 車道）は Excel から数十社を一括で投げる。国税庁の App ID は
 * 会社で 1 つなので、その一括が全社の枠（30/分）を食い切ると<b>店の業務員が伝票入力の途中で
 * 登録番号を確かめられなくなる</b>。だから LOOKUP には独自の天井（分・日）を置き、
 * 業務（BUSINESS）には <b>全社 − LOOKUP 天井</b> の余地を必ず残す。「業務が優先、一括は待つ」。</p>
 *
 * <h2>守るべき不変式</h2>
 * <ul>
 *   <li>LOOKUP が自分の天井に当たっても BUSINESS はそのまま通る</li>
 *   <li>全社の枠が尽きたら両方とも止まる（App ID を守るほうが優先）</li>
 *   <li><b>止めた照会はどの枠も消費しない</b>（既存の「先に見てから、両方まとめて数える」を車道にも延長）</li>
 *   <li>LOOKUP 車道の <b>0 は「閉じる」</b> —— 既存の per-operator/global のように既定値へ倒さない。
 *       国税庁が App ID を止めると脅した日に、再デプロイなしで一括だけを止める止血弁がこれ</li>
 * </ul>
 */
@DisplayName("NtaLookupService 車道: 一括（LOOKUP）が業務（BUSINESS）の枠を食わない")
class NtaLookupRateLaneTest {

    private static final String FAKE_APP_ID = "TESTAPPID0001";

    private static final String ONE_CORPORATION_XML = """
            <?xml version="1.0" encoding="UTF-8"?>
            <corporations>
              <lastUpdateDate>2026-09-01</lastUpdateDate>
              <count>1</count>
              <divideNumber>1</divideNumber>
              <divideSize>1</divideSize>
              <corporation>
                <sequenceNumber>1</sequenceNumber>
                <corporateNumber>1234567890123</corporateNumber>
                <process>01</process>
                <name>仁和商事株式会社</name>
                <kind>301</kind>
                <prefectureName>神奈川県</prefectureName>
                <cityName>平塚市</cityName>
                <streetNumber>田村１−１</streetNumber>
                <latest>1</latest>
                <hihyoji>0</hihyoji>
              </corporation>
            </corporations>
            """;

    private HttpServer server;
    private final AtomicInteger hits = new AtomicInteger();

    @BeforeEach
    void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/4/name", exchange -> {
            hits.incrementAndGet();
            respond(exchange, ONE_CORPORATION_XML.getBytes(StandardCharsets.UTF_8));
        });
        server.start();
    }

    @AfterEach
    void stopServer() {
        server.stop(0);
    }

    // ────────────────────────────────────────────────────────────

    @Test
    @DisplayName("LOOKUP 車道が天井に当たっても BUSINESS はそのまま通る")
    void lookupLaneCapDoesNotBlockBusiness() {
        NtaLookupService service = service(1000, 1000, 2, 1000, 1000);

        search(service, "あ", lookup("okami-pc"));
        search(service, "い", lookup("okami-pc"));
        assertRateLimited(() -> search(service, "う", lookup("okami-pc")));
        search(service, "え", business("makoto"));

        assertThat(hits.get()).as("LOOKUP 2 + BUSINESS 1。止めた 1 件は出網していない").isEqualTo(3);
    }

    @Test
    @DisplayName("全社の枠が尽きたら LOOKUP も BUSINESS も止まる（App ID を守るほうが優先）")
    void globalCapStopsBothLanes() {
        NtaLookupService service = service(1000, 2, 1000, 1000, 1000);

        search(service, "あ", lookup("okami-pc"));
        search(service, "い", business("makoto"));
        assertRateLimited(() -> search(service, "う", lookup("okami-pc")));
        assertRateLimited(() -> search(service, "え", business("makoto")));

        assertThat(hits.get()).isEqualTo(2);
    }

    @Test
    @DisplayName("LOOKUP が自分の天井で弾かれ続けても、全社の枠は 1 つも減らない")
    void rejectedLookupDoesNotEatTheGlobalBudget() {
        // LOOKUP は 1 回だけ。全社は 3 回まで
        NtaLookupService service = service(1000, 3, 1, 1000, 1000);

        search(service, "あ", lookup("okami-pc"));
        for (int i = 0; i < 5; i++) {
            final int n = i;
            assertRateLimited(() -> search(service, "弾かれる" + n, lookup("okami-pc")));
        }
        // 業務は残り 2 回ぶん通れるはず（全社 3 − LOOKUP の成功 1）
        search(service, "い", business("makoto"));
        search(service, "う", business("hanako"));

        assertThat(hits.get()).as("LOOKUP 1 + BUSINESS 2").isEqualTo(3);
    }

    @Test
    @DisplayName("端末ごとの枠: 2 台目の端末が車道の天井を倍にすることはできないが、1 台目の枠は食わない")
    void perDeviceCap() {
        NtaLookupService service = service(1000, 1000, 1000, 1000, 1);

        search(service, "あ", lookup("okami-pc"));
        assertRateLimited(() -> search(service, "い", lookup("okami-pc")));
        search(service, "う", lookup("okami-ipad"));

        assertThat(hits.get()).as("端末 A 1 回 + 端末 B 1 回").isEqualTo(2);
    }

    @Test
    @DisplayName("LOOKUP 車道には日の天井もある（分の窓に余裕があっても日で止まる）")
    void lookupDailyCap() {
        NtaLookupService service = service(1000, 1000, 1000, 2, 1000);

        search(service, "あ", lookup("okami-pc"));
        search(service, "い", lookup("okami-pc"));
        assertRateLimited(() -> search(service, "う", lookup("okami-pc")));
        // 日の天井は LOOKUP 車道のもの。業務は関係なく通る
        search(service, "え", business("makoto"));

        assertThat(hits.get()).isEqualTo(3);
    }

    @Test
    @DisplayName("🔴 LOOKUP 車道の 0 は「閉じる」—— 既定値へ倒れて緩む形にしない（止血弁）")
    void zeroMeansClosedNotDefault() {
        NtaLookupService service = service(1000, 1000, 0, 1000, 1000);

        assertRateLimited(() -> search(service, "あ", lookup("okami-pc")));
        search(service, "い", business("makoto"));

        assertThat(hits.get()).as("LOOKUP は 1 バイトも出ない。BUSINESS は通る").isEqualTo(1);
    }

    @Test
    @DisplayName("負の値は既定へ倒す（設定の書き忘れ・壊れた値は「閉じる」ではなく既定の 8/分）")
    void negativeFallsBackToDefault() {
        NtaLookupService service = service(1000, 1000, -1, -1, -1);

        for (int i = 0; i < 8; i++) {
            search(service, "社" + i, lookup("okami-pc"));
        }
        assertRateLimited(() -> search(service, "9社目", lookup("okami-pc")));

        assertThat(hits.get()).isEqualTo(8);
    }

    @Test
    @DisplayName("旧来の 8 引数コンストラクタ（既存テスト・既存の呼び出し）は車道の既定値 8/分 を持つ")
    void legacyConstructorKeepsLaneDefaults() {
        int port = server.getAddress().getPort();
        NtaLookupService service = new NtaLookupService(FAKE_APP_ID,
                "http://127.0.0.1:" + port + "/4", "http://127.0.0.1:" + port + "/1",
                2, "127.0.0.1,localhost", 1000, 1000, new ObjectMapper());

        for (int i = 0; i < 8; i++) {
            search(service, "社" + i, lookup("okami-pc"));
        }
        assertRateLimited(() -> search(service, "9社目", lookup("okami-pc")));
        assertThat(hits.get()).isEqualTo(8);
    }

    @Test
    @DisplayName("String operator の旧シグネチャは BUSINESS 車道として数える（既存の呼び出しの意味を変えない）")
    void legacyStringOperatorIsBusinessLane() {
        NtaLookupService service = service(1000, 1000, 0, 1000, 1000);

        // LOOKUP は閉じているが、旧シグネチャ = 業務なので通る
        service.searchCorporations("あ", null, SearchMode.PARTIAL, "makoto");
        assertThat(hits.get()).isEqualTo(1);
    }

    @Test
    @DisplayName("監査ログに車道と端末が残る（申請書の「利用者を把握できる」を LOOKUP 車道でも成り立たせる）。App ID は出ない")
    void logsCarryLaneAndDevice() {
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        ch.qos.logback.classic.Logger logger =
                (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(NtaLookupService.class);
        logger.addAppender(appender);
        try {
            NtaLookupService service = service(1000, 1000, 1000, 1000, 1000);
            search(service, "仁和商事", lookup("okami-pc"));
            search(service, "仁和商事", business("makoto"));

            String all = appender.list.stream().map(ILoggingEvent::getFormattedMessage)
                    .reduce("", (a, b) -> a + "\n" + b);
            assertThat(all).contains("lane=LOOKUP").contains("operator=device:okami-pc");
            assertThat(all).contains("lane=BUSINESS").contains("operator=makoto");
            assertThat(all).doesNotContain(FAKE_APP_ID);
        } finally {
            logger.detachAppender(appender);
        }
    }

    // ────────────────────────────────────────────────────────────
    // 補助
    // ────────────────────────────────────────────────────────────

    private NtaLookupService batchService(int laneBatchPerMinute, int laneBatchPerDay) {
        int port = server.getAddress().getPort();
        return new NtaLookupService(FAKE_APP_ID,
                "http://127.0.0.1:" + port + "/4",
                "http://127.0.0.1:" + port + "/1",
                2, "127.0.0.1,localhost",
                1000, 1000, 1000, 1000, 1000, laneBatchPerMinute, laneBatchPerDay,
                new ObjectMapper());
    }

    private static NtaLookupService.Caller batch() {
        return new NtaLookupService.Caller("batch:company-review", NtaLookupService.Lane.BATCH);
    }

    @Test
    @DisplayName("BATCH（一覧の点検）が日の天井に当たっても BUSINESS・LOOKUP は止まらない・残り回数は出網を数えない")
    void batchDayCapIsolated() {
        NtaLookupService service = batchService(1000, 2);
        assertThat(service.batchRemainingToday()).isEqualTo(2);
        search(service, "あ", batch());
        search(service, "い", batch());
        assertThat(service.batchRemainingToday()).isZero();
        assertRateLimited(() -> search(service, "う", batch()));
        search(service, "え", business("makoto"));
        search(service, "お", lookup("okami-pc"));
        assertThat(hits.get()).as("BATCH 2 + BUSINESS 1 + LOOKUP 1。止めた 1 件は出網していない").isEqualTo(4);
        assertThat(service.batchDailyLimit()).isEqualTo(2);
    }

    @Test
    @DisplayName("BATCH の分の天井は車道ぜんぶに効く —— 呼び手（actor）を替えても 8/分 を超えない（A の査読 #373）")
    void batchMinuteCapAppliesAcrossActors() {
        NtaLookupService service = batchService(2, 1000);
        search(service, "あ", new NtaLookupService.Caller("batch:a", NtaLookupService.Lane.BATCH));
        search(service, "い", new NtaLookupService.Caller("batch:b", NtaLookupService.Lane.BATCH));
        assertRateLimited(() -> search(service, "う", new NtaLookupService.Caller("batch:c", NtaLookupService.Lane.BATCH)));
        search(service, "え", business("makoto"));
        assertThat(hits.get()).as("BATCH 2 + BUSINESS 1").isEqualTo(3);
    }

    @Test
    @DisplayName("BATCH の分の天井・0 は「閉じる」（1 バイトも出さない）")
    void batchMinuteCapAndZeroCloses() {
        NtaLookupService perMinute = batchService(1, 1000);
        search(perMinute, "あ", batch());
        assertRateLimited(() -> search(perMinute, "い", batch()));
        NtaLookupService closed = batchService(1000, 0);
        assertRateLimited(() -> search(closed, "う", batch()));
        assertThat(hits.get()).isEqualTo(1);
    }

    private NtaLookupService service(int perOperator, int global, int laneLookupPerMinute,
                                     int laneLookupPerDay, int perDevicePerMinute) {
        int port = server.getAddress().getPort();
        return new NtaLookupService(FAKE_APP_ID,
                "http://127.0.0.1:" + port + "/4",
                "http://127.0.0.1:" + port + "/1",
                2, "127.0.0.1,localhost",
                perOperator, global, laneLookupPerMinute, laneLookupPerDay, perDevicePerMinute,
                new ObjectMapper());
    }

    private static Caller lookup(String device) {
        return new Caller("device:" + device, Lane.LOOKUP);
    }

    private static Caller business(String loginCode) {
        return new Caller(loginCode, Lane.BUSINESS);
    }

    /** 社名を変える = キャッシュに当たらない = 毎回出網する */
    private static void search(NtaLookupService service, String name, Caller caller) {
        service.searchCorporationsAs(caller, name + "株式会社", null, SearchMode.PARTIAL);
    }

    private static void assertRateLimited(Runnable call) {
        assertThatThrownBy(call::run)
                .isInstanceOfSatisfying(NtaLookupException.class, e -> {
                    assertThat(e.status()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    assertThat(e.code()).isEqualTo("NTA_LOCAL_RATE_LIMITED");
                });
    }

    private static void respond(HttpExchange exchange, byte[] body) throws IOException {
        exchange.sendResponseHeaders(200, body.length);
        exchange.getResponseBody().write(body);
        exchange.close();
    }
}
