package com.scrapmetalrecycling.service;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationHit;
import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationSearchResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationLookupResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationStatus;
import com.scrapmetalrecycling.dto.NtaLookupDTO.SearchMode;
import com.scrapmetalrecycling.exception.NtaLookupException;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;
import org.springframework.http.HttpStatus;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 国税庁 Web-API プロキシのテスト。
 *
 * <p>解析はサーバ不要の純関数、通信はループバックの {@link HttpServer} で見る
 * （手本: {@code CatalogPublisherSignedGetTest}）。<b>本物の国税庁は絶対に叩かない</b> ——
 * 規約が短時間の大量アクセスを禁じており、テストは何度も走るため。</p>
 *
 * <p>このテストが守っている一番重要な性質は 2 つ:
 * <b>アプリケーションIDがどのログ行・応答・例外文にも出ない</b>ことと、
 * <b>未設定の環境が 1 バイトも外へ出さずに 503 を返す</b>こと。</p>
 */
@DisplayName("NtaLookupService: 法人番号検索と登録番号照会")
class NtaLookupServiceTest {

    /** テスト専用の偽ID。<b>どのログにもこの文字列が出てはいけない</b> */
    private static final String FAKE_APP_ID = "TESTAPPID0001";

    /** 既存の用例が流量で落ちないように、テストでは上限を高く取る（関所そのものは別の用例で見る）。 */
    private static final int RATE_PER_OP = 1000;
    private static final int RATE_GLOBAL = 1000;

    private HttpServer server;

    @AfterEach
    void stopServer() {
        if (server != null) {
            server.stop(0);
            server = null;
        }
    }

    // ────────────────────────────────────────────────────────────
    // フィクスチャ（外部ファイルにしない — 仕様の実物をテストの中に置く）
    // ────────────────────────────────────────────────────────────

    /** 正常な301・検索対象除外(hihyoji=1)・閉鎖済み の3件 */
    private static final String CORPORATIONS_XML = """
            <?xml version="1.0" encoding="UTF-8"?>
            <corporations>
              <lastUpdateDate>2026-09-01</lastUpdateDate>
              <count>3</count>
              <divideNumber>1</divideNumber>
              <divideSize>1</divideSize>
              <corporation>
                <sequenceNumber>1</sequenceNumber>
                <corporateNumber>1234567890123</corporateNumber>
                <process>01</process>
                <correct>0</correct>
                <updateDate>2026-08-01</updateDate>
                <changeDate>2020-04-01</changeDate>
                <name>仁和商事株式会社</name>
                <kind>301</kind>
                <prefectureName>神奈川県</prefectureName>
                <cityName>横浜市中区</cityName>
                <streetNumber>本町１−１</streetNumber>
                <postCode>2310005</postCode>
                <closeDate></closeDate>
                <closeCause></closeCause>
                <latest>1</latest>
                <furigana>ニンワショウジ</furigana>
                <hihyoji>0</hihyoji>
              </corporation>
              <corporation>
                <sequenceNumber>2</sequenceNumber>
                <corporateNumber>9999999999999</corporateNumber>
                <process>01</process>
                <name>非表示にすべき法人</name>
                <kind>301</kind>
                <prefectureName>東京都</prefectureName>
                <cityName>千代田区</cityName>
                <streetNumber>丸の内１−１</streetNumber>
                <postCode>1000005</postCode>
                <latest>1</latest>
                <hihyoji>1</hihyoji>
              </corporation>
              <corporation>
                <sequenceNumber>3</sequenceNumber>
                <corporateNumber>5000012345678</corporateNumber>
                <process>01</process>
                <name>閉鎖合同会社</name>
                <kind>305</kind>
                <prefectureName>北海道</prefectureName>
                <cityName>札幌市中央区</cityName>
                <streetNumber>大通西１０丁目</streetNumber>
                <postCode>0600042</postCode>
                <closeDate>2024-03-31</closeDate>
                <closeCause>01</closeCause>
                <latest>1</latest>
                <furigana>ヘイサゴウドウガイシャ</furigana>
                <hihyoji>0</hihyoji>
              </corporation>
            </corporations>
            """;

    /** 国税庁の綴りどおり registratedNumber。数値項目もすべて文字列 */
    private static final String REGISTRATIONS_JSON = """
            {"lastUpdateDate":"2026-09-01","count":"3","divideNumber":"1","divideSize":"1",
             "announcement":[
              {"sequenceNumber":"1","registratedNumber":"T8040001999011","process":"01","correct":"0",
               "kind":"2","country":"1","latest":"1","registrationDate":"2023-10-01","updateDate":"2021-11-01",
               "disposalDate":"","expireDate":"","address":"北海道札幌市中央区大通西１０丁目","addressPrefectureCode":"01",
               "addressCityCode":"101","addressRequest":"","addressRequestPrefectureCode":"","addressRequestCityCode":"",
               "kana":"","name":"株式会社インボイス公表","addressInside":"","addressInsidePrefectureCode":"",
               "addressInsideCityCode":"","tradeName":"","popularName_previousName":""},
              {"sequenceNumber":"2","registratedNumber":"T1234567890123","process":"03","correct":"0",
               "kind":"2","country":"1","latest":"1","registrationDate":"2023-10-01","updateDate":"2025-04-01",
               "disposalDate":"2025-03-31","expireDate":"","address":"神奈川県横浜市中区本町",
               "kana":"","name":"失効商事株式会社"},
              {"sequenceNumber":"3","registratedNumber":"T7000000000007","process":"04","correct":"0",
               "kind":"1","country":"1","latest":"1","registrationDate":"2023-10-01","updateDate":"2025-06-01",
               "disposalDate":"","expireDate":"2025-05-31","address":"東京都千代田区",
               "kana":"","name":"取消太郎"}
             ]}
            """;

    // ────────────────────────────────────────────────────────────
    // 1〜4: 純粋な解析（サーバ不要）
    // ────────────────────────────────────────────────────────────

    @Nested
    @DisplayName("XML/JSON の解析（通信しない）")
    class Parsing {

        @Test
        @DisplayName("1. 3件のうち hihyoji=1 を落とし、T+法人番号・分類名・住所3項目・閉鎖を組み立てる")
        void parsesCorporationsAndDropsHidden() {
            CorporationSearchResult result = NtaLookupService.parseCorporationsXml(
                    CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));

            assertThat(result.lastUpdateDate()).isEqualTo("2026-09-01");
            assertThat(result.totalCount()).isEqualTo(3);
            assertThat(result.hits()).as("hihyoji=1 は画面に出さない").hasSize(2);

            CorporationHit first = result.hits().get(0);
            assertThat(first.corporateNumber()).isEqualTo("1234567890123");
            assertThat(first.registrationNumber()).isEqualTo("T1234567890123");
            assertThat(first.name()).isEqualTo("仁和商事株式会社");
            assertThat(first.furigana()).isEqualTo("ニンワショウジ");
            assertThat(first.kind()).isEqualTo("301");
            assertThat(first.kindLabel()).isEqualTo("株式会社");
            assertThat(first.prefectureName()).isEqualTo("神奈川県");
            assertThat(first.cityName()).isEqualTo("横浜市中区");
            assertThat(first.streetNumber()).isEqualTo("本町１−１");
            assertThat(first.postCode()).isEqualTo("2310005");
            assertThat(first.closed()).isFalse();
            assertThat(first.updateDate()).isEqualTo("2026-08-01");

            CorporationHit closed = result.hits().get(1);
            assertThat(closed.name()).isEqualTo("閉鎖合同会社");
            assertThat(closed.kindLabel()).isEqualTo("合同会社");
            assertThat(closed.closed()).as("closeDate があれば閉鎖").isTrue();
            assertThat(closed.closeDate()).isEqualTo("2024-03-31");

            assertThat(result.hits()).extracting(CorporationHit::corporateNumber)
                    .doesNotContain("9999999999999");
        }

        @Test
        @DisplayName("1b. 未知の kind コードは生の値をそのまま見せる（勝手に翻訳しない）")
        void unknownKindKeepsRawValue() {
            String xml = CORPORATIONS_XML.replace("<kind>301</kind>", "<kind>777</kind>");
            CorporationSearchResult result = NtaLookupService.parseCorporationsXml(
                    xml.getBytes(StandardCharsets.UTF_8));
            assertThat(result.hits().get(0).kindLabel()).isEqualTo("777");
        }

        @Test
        @DisplayName("2. count=120 に <corporation> 60件 → 50件だけ返し truncated")
        void capsAtFiftyHits() {
            StringBuilder xml = new StringBuilder(
                    "<corporations><lastUpdateDate>2026-09-01</lastUpdateDate><count>120</count>"
                            + "<divideNumber>1</divideNumber><divideSize>1</divideSize>");
            for (int i = 1; i <= 60; i++) {
                xml.append("<corporation><sequenceNumber>").append(i).append("</sequenceNumber>")
                        .append("<corporateNumber>").append(String.format("%013d", i)).append("</corporateNumber>")
                        .append("<name>試験法人").append(i).append("</name><kind>301</kind>")
                        .append("<hihyoji>0</hihyoji></corporation>");
            }
            xml.append("</corporations>");

            CorporationSearchResult result = NtaLookupService.parseCorporationsXml(
                    xml.toString().getBytes(StandardCharsets.UTF_8));

            assertThat(result.hits()).hasSize(50);
            assertThat(result.totalCount()).isEqualTo(120);
            assertThat(result.truncated()).isTrue();
        }

        @Test
        @DisplayName("2b. divideSize>1（分割応答）は続きを取りに行かず truncated で伝えるだけ")
        void dividedResponseIsTruncatedNotFollowed() {
            String xml = CORPORATIONS_XML.replace("<divideSize>1</divideSize>", "<divideSize>3</divideSize>")
                    .replace("<count>3</count>", "<count>2</count>");
            CorporationSearchResult result = NtaLookupService.parseCorporationsXml(
                    xml.getBytes(StandardCharsets.UTF_8));
            assertThat(result.truncated()).isTrue();
        }

        @Test
        @DisplayName("2c. ルート要素が corporations でなければ NTA_BAD_RESPONSE")
        void wrongRootElementRejected() {
            assertThatThrownBy(() -> NtaLookupService.parseCorporationsXml(
                    "<html><body>maintenance</body></html>".getBytes(StandardCharsets.UTF_8)))
                    .isInstanceOf(NtaLookupException.class)
                    .extracting(e -> ((NtaLookupException) e).code())
                    .isEqualTo("NTA_BAD_RESPONSE");
        }

        @Test
        @DisplayName("3. 外部実体を含む XML は NTA_BAD_RESPONSE で落ち、ファイル内容が応答にもログにも出ない")
        void xxeIsRefusedAndLeaksNothing() throws Exception {
            Path secret = Files.createTempFile("nta-xxe-", ".txt");
            String marker = "TOPSECRET-XXE-MARKER-9137";
            Files.writeString(secret, marker, StandardCharsets.UTF_8);
            String xml = "<?xml version=\"1.0\"?>\n"
                    + "<!DOCTYPE corporations [<!ENTITY xxe SYSTEM \"" + secret.toUri() + "\">]>\n"
                    + "<corporations><lastUpdateDate>2026-09-01</lastUpdateDate><count>1</count>"
                    + "<divideNumber>1</divideNumber><divideSize>1</divideSize>"
                    + "<corporation><corporateNumber>1234567890123</corporateNumber>"
                    + "<name>&xxe;</name><kind>301</kind><hihyoji>0</hihyoji></corporation></corporations>";

            ListAppender<ILoggingEvent> appender = attachRootAppender();
            try {
                assertThatThrownBy(() -> NtaLookupService.parseCorporationsXml(
                        xml.getBytes(StandardCharsets.UTF_8)))
                        .isInstanceOf(NtaLookupException.class)
                        .satisfies(e -> {
                            NtaLookupException nta = (NtaLookupException) e;
                            assertThat(nta.code()).isEqualTo("NTA_BAD_RESPONSE");
                            assertThat(nta.getMessage()).doesNotContain(marker);
                            assertThat(nta.hint()).doesNotContain(marker);
                        });
                assertThat(logText(appender)).doesNotContain(marker);
            } finally {
                detachRootAppender(appender);
                Files.deleteIfExists(secret);
            }
        }

        @Test
        @DisplayName("3b. 閉じていない XML は NTA_BAD_RESPONSE で落ち、本文の断片を持ち出さない")
        void malformedXmlLeaksNothing() {
            String leaky = "<corporations><name>SECRET-BODY-FRAGMENT-4412</name>";  // 閉じていない
            assertThatThrownBy(() -> NtaLookupService.parseCorporationsXml(
                    leaky.getBytes(StandardCharsets.UTF_8)))
                    .isInstanceOf(NtaLookupException.class)
                    .satisfies(e -> {
                        NtaLookupException nta = (NtaLookupException) e;
                        assertThat(nta.code()).isEqualTo("NTA_BAD_RESPONSE");
                        // 解析器の例外文には失敗位置と周辺の断片が入る。1 文字も転記しないこと
                        assertThat(nta.getMessage()).doesNotContain("SECRET-BODY-FRAGMENT-4412");
                        assertThat(nta.hint()).doesNotContain("SECRET-BODY-FRAGMENT-4412");
                    });
        }

        @Test
        @DisplayName("4. registratedNumber（国税庁の綴り）を読む／未登録は registered=false／03・04 は失効だが名札は出す")
        void parsesRegistrationsJson() throws Exception {
            List<String> requested = List.of(
                    "T8040001999011", "T1234567890123", "T7000000000007", "T0000000000000");
            RegistrationLookupResult result = NtaLookupService.parseRegistrationsJson(
                    new ObjectMapper().readTree(REGISTRATIONS_JSON), requested);

            assertThat(result.lastUpdateDate()).isEqualTo("2026-09-01");
            assertThat(result.results()).extracting(RegistrationStatus::registrationNumber)
                    .containsExactlyElementsOf(requested);

            Map<String, RegistrationStatus> byNumber = new LinkedHashMap<>();
            result.results().forEach(r -> byNumber.put(r.registrationNumber(), r));

            RegistrationStatus active = byNumber.get("T8040001999011");
            assertThat(active.registered()).isTrue();
            assertThat(active.name()).isEqualTo("株式会社インボイス公表");
            assertThat(active.address()).isEqualTo("北海道札幌市中央区大通西１０丁目");
            assertThat(active.kind()).isEqualTo("2");
            assertThat(active.kindLabel()).isEqualTo("法人");
            assertThat(active.registrationDate()).isEqualTo("2023-10-01");
            assertThat(active.process()).isEqualTo("01");
            assertThat(active.processLabel()).isEqualTo("新規");
            assertThat(active.latest()).isTrue();

            RegistrationStatus revoked = byNumber.get("T1234567890123");
            assertThat(revoked.registered()).as("process=03 は失効").isFalse();
            assertThat(revoked.processLabel()).isEqualTo("登録の失効");
            assertThat(revoked.disposalDate()).isEqualTo("2025-03-31");
            assertThat(revoked.name()).as("失効でも名札は返す").isEqualTo("失効商事株式会社");

            RegistrationStatus cancelled = byNumber.get("T7000000000007");
            assertThat(cancelled.registered()).as("process=04 は取消").isFalse();
            assertThat(cancelled.processLabel()).isEqualTo("登録の取消");
            assertThat(cancelled.kindLabel()).isEqualTo("個人");
            assertThat(cancelled.expireDate()).isEqualTo("2025-05-31");

            RegistrationStatus missing = byNumber.get("T0000000000000");
            assertThat(missing.registered()).as("announcement に居なければ未登録（エラーではない）").isFalse();
            assertThat(missing.name()).isNull();
            assertThat(missing.processLabel()).isNull();
        }
    }

    // ────────────────────────────────────────────────────────────
    // 5〜11: ループバック HttpServer / 設定 / 検証
    // ────────────────────────────────────────────────────────────

    @Test
    @DisplayName("5. 法人名検索は id/type=12/mode=2/target=1/close=0 と UTF-8 の name を送る（address は指定時だけ）")
    void sendsSpecifiedQueryParameters() throws Exception {
        AtomicReference<String> query = new AtomicReference<>();
        startServer("/4/name", exchange -> {
            query.set(exchange.getRequestURI().getRawQuery());
            respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
        });
        NtaLookupService service = loopbackService(FAKE_APP_ID, 2);

        service.searchCorporations("仁和商事", null, SearchMode.PARTIAL, "makoto");
        Map<String, String> params = parseQuery(query.get());
        assertThat(params.get("id")).isEqualTo(FAKE_APP_ID);
        assertThat(params.get("type")).isEqualTo("12");
        assertThat(params.get("mode")).isEqualTo("2");
        assertThat(params.get("target")).isEqualTo("1");
        assertThat(params.get("close")).isEqualTo("0");
        assertThat(params.get("name")).isEqualTo("仁和商事");
        assertThat(params).as("都道府県を指定しなければ address は付けない").doesNotContainKey("address");

        service.searchCorporations("仁和商事", "14", SearchMode.PREFIX, "makoto");
        params = parseQuery(query.get());
        assertThat(params.get("mode")).as("PREFIX は mode=1").isEqualTo("1");
        assertThat(params.get("address")).isEqualTo("14");
    }

    @Test
    @DisplayName("5b. 法人名は全角へ寄せて送る —— 国税庁は全角で登記名を持ち、あいまい検索も半角→全角はしない（Q-20260926-19）")
    void sendsNameInFullWidth() throws Exception {
        AtomicReference<String> query = new AtomicReference<>();
        AtomicInteger hits = new AtomicInteger();
        startServer("/4/name", exchange -> {
            hits.incrementAndGet();
            query.set(exchange.getRequestURI().getRawQuery());
            respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
        });
        NtaLookupService service = loopbackService(FAKE_APP_ID, 2);

        // 仕様書 第二編 4.6.2: 「商号又は名称検索対象」1・2 は全角文字を URL エンコードして送る
        service.searchCorporations("株式会社Cools 3-A", null, SearchMode.PARTIAL, "makoto");
        assertThat(parseQuery(query.get()).get("name"))
                .as("半角英数・記号・空白を全角へ")
                .isEqualTo("株式会社Ｃｏｏｌｓ　３－Ａ");

        service.searchCorporations("ｸｰﾙｽﾞ商会", null, SearchMode.PARTIAL, "makoto");
        assertThat(parseQuery(query.get()).get("name"))
                .as("半角カナも全角カナへ（濁点は 1 文字に合わせる）")
                .isEqualTo("クールズ商会");

        int before = hits.get();
        service.searchCorporations("株式会社Ｃｏｏｌｓ　３－Ａ", null, SearchMode.PARTIAL, "makoto");
        assertThat(hits.get())
                .as("全角で打っても半角で打っても同じ問い合わせ —— 控えを共有し、国税庁を二度叩かない")
                .isEqualTo(before);
    }

    @Test
    @DisplayName("5c. 英語表記の検索は target=3 で、名前を半角のまま送る（仕様書 第二編 4.6.2）・日本語名の控えと混ざらない")
    void englishSearchSendsHalfWidthTarget3() throws Exception {
        AtomicReference<String> query = new AtomicReference<>();
        startServer("/4/name", exchange -> {
            query.set(exchange.getRequestURI().getRawQuery());
            respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
        });
        NtaLookupService service = loopbackService(FAKE_APP_ID, 2);

        service.searchCorporationsEnglishAs(NtaLookupService.Caller.business("makoto"), "Cools Metal", null);
        Map<String, String> params = parseQuery(query.get());
        assertThat(params.get("target")).isEqualTo("3");
        assertThat(params.get("name")).isEqualTo("Cools Metal");

        service.searchCorporations("Cools Metal", null, SearchMode.PARTIAL, "makoto");
        params = parseQuery(query.get());
        assertThat(params.get("target")).as("同じ文字でも日本語名の検索は別の控え・target=1・全角").isEqualTo("1");
        assertThat(params.get("name")).isEqualTo("Ｃｏｏｌｓ　Ｍｅｔａｌ");
    }

    @Test
    @DisplayName("6. 未設定なら 1 バイトも外へ出さずに 503 NTA_NOT_CONFIGURED")
    void unconfiguredNeverOpensASocket() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        startServer("/4/name", exchange -> {
            calls.incrementAndGet();
            respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
        });
        server.createContext("/1/num", exchange -> {
            calls.incrementAndGet();
            respond(exchange, 200, REGISTRATIONS_JSON.getBytes(StandardCharsets.UTF_8));
        });
        NtaLookupService service = loopbackService("", 2);

        assertThat(service.isConfigured()).isFalse();
        assertThat(service.readiness()).contains("NOT_CONFIGURED");

        assertThatThrownBy(() -> service.searchCorporations("仁和商事", null, SearchMode.PARTIAL, "makoto"))
                .isInstanceOf(NtaLookupException.class)
                .satisfies(e -> {
                    NtaLookupException nta = (NtaLookupException) e;
                    assertThat(nta.status().value()).isEqualTo(503);
                    assertThat(nta.code()).isEqualTo("NTA_NOT_CONFIGURED");
                    assertThat(nta.hint()).isNotBlank();
                });
        assertThatThrownBy(() -> service.lookupRegistrations(List.of("T1234567890123"), "makoto"))
                .isInstanceOf(NtaLookupException.class)
                .extracting(e -> ((NtaLookupException) e).code())
                .isEqualTo("NTA_NOT_CONFIGURED");

        assertThat(calls.get()).as("未設定なら外へ 1 バイトも出さない").isZero();
    }

    @Test
    @DisplayName("7c. エラーコードは2つのAPIが実際に返す形にだけ錨を打つ（囮の数字に負けない）")
    void upstreamErrorCodeIsAnchoredToRealShapes() {
        NtaLookupService service = new NtaLookupService(FAKE_APP_ID,
                "https://api.houjin-bangou.nta.go.jp/4", "https://web-api.invoice-kohyo.nta.go.jp/1",
                10, "api.houjin-bangou.nta.go.jp,web-api.invoice-kohyo.nta.go.jp", RATE_PER_OP, RATE_GLOBAL, new ObjectMapper());

        // 法人番号システム: "code,message"
        assertThat(code(service, "180,検索結果件数が多いため結果をお返しできません"))
                .isEqualTo("180");
        assertThat(code(service, "103")).isEqualTo("103");
        // 公表システム: JSON の code 系キーに 0001〜0005
        assertThat(code(service, "{\"errors\":[{\"code\":\"0002\",\"message\":\"10件を超えています\"}]}"))
                .isEqualTo("0002");
        assertThat(code(service, "0004,桁数が違います")).isEqualTo("0004");

        // 囮: proxy の HTML エラーページ。年号 2026 も別ステータス 504 も拾ってはいけない
        String decoy = """
                <html><head><title>504 Gateway Time-out</title></head>
                <body><h1>504 Gateway Time-out</h1>
                <p>Copyright 2026 example proxy. Request id 8931.</p>
                <p>The upstream server did not respond in time.</p></body></html>""";
        assertThat(code(service, decoy))
                .as("見覚えのない本文からは推測しない（＝汎用の 400 に倒す）")
                .isNull();

        // 囮の中に 180 が「本物のコードではない場所」で出てきても拾わない
        assertThat(code(service, "<html><body>error 180 occurred</body></html>")).isNull();
    }

    @Test
    @DisplayName("7d. 囮の本文で 400 が 422 に化けない／本物の 180 は 422 のまま")
    void decoyBodyDoesNotFlipStatus() throws Exception {
        String decoy = "<html><head><title>Gateway Time-out</title></head>"
                + "<body><p>Please retry after 180 seconds.</p>"
                + "<p>Copyright 2026 example proxy.</p></body></html>";
        startServer("/4/name", exchange ->
                respond(exchange, 400, decoy.getBytes(StandardCharsets.UTF_8)));
        NtaLookupService service = loopbackService(FAKE_APP_ID, 2);

        assertThatThrownBy(() -> service.searchCorporations("仁和商事", null, SearchMode.PARTIAL, "makoto"))
                .isInstanceOf(NtaLookupException.class)
                .satisfies(e -> {
                    NtaLookupException nta = (NtaLookupException) e;
                    assertThat(nta.status().value())
                            .as("囮の数字で 422 に化けてはいけない").isEqualTo(400);
                    assertThat(nta.code()).isEqualTo("NTA_BAD_QUERY");
                });
        stopServer();

        startServer("/4/name", exchange -> respond(exchange, 400,
                "180,検索結果件数が多いため結果をお返しできません".getBytes(StandardCharsets.UTF_8)));
        NtaLookupService real = loopbackService(FAKE_APP_ID, 2);
        assertThatThrownBy(() -> real.searchCorporations("商事", null, SearchMode.PARTIAL, "makoto"))
                .isInstanceOf(NtaLookupException.class)
                .satisfies(e -> {
                    NtaLookupException nta = (NtaLookupException) e;
                    assertThat(nta.status().value()).as("本物の 180 は 422").isEqualTo(422);
                    assertThat(nta.code()).isEqualTo("NTA_TOO_MANY_RESULTS");
                });
    }

    private static String code(NtaLookupService service, String body) {
        return service.extractUpstreamErrorCode(body.getBytes(StandardCharsets.UTF_8));
    }

    @ParameterizedTest(name = "7. 上流 {0}（本文 {1}）→ {2} {3}")
    @CsvSource({
            "400, 180, 422, NTA_TOO_MANY_RESULTS",
            "400, 103, 400, NTA_BAD_QUERY",
            "403, '',  429, NTA_RATE_LIMITED",
            "404, '',  503, NTA_APP_ID_REJECTED",
            "500, '',  502, NTA_UPSTREAM_ERROR"
    })
    void mapsUpstreamFailures(int upstreamStatus, String bodyCode, int expectedStatus, String expectedCode)
            throws Exception {
        startServer("/4/name", exchange ->
                respond(exchange, upstreamStatus, bodyCode.getBytes(StandardCharsets.UTF_8)));
        NtaLookupService service = loopbackService(FAKE_APP_ID, 2);

        assertThatThrownBy(() -> service.searchCorporations("仁和商事", null, SearchMode.PARTIAL, "makoto"))
                .isInstanceOf(NtaLookupException.class)
                .satisfies(e -> {
                    NtaLookupException nta = (NtaLookupException) e;
                    assertThat(nta.status().value()).isEqualTo(expectedStatus);
                    assertThat(nta.code()).isEqualTo(expectedCode);
                    assertThat(nta.getMessage()).doesNotContain(FAKE_APP_ID);
                });
    }

    @Test
    @DisplayName("7b. 応答が返ってこなければ 504 NTA_TIMEOUT")
    void slowUpstreamBecomesTimeout() throws Exception {
        startServer("/4/name", exchange -> {
            try {
                Thread.sleep(2500);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
        });
        NtaLookupService service = loopbackService(FAKE_APP_ID, 1);

        assertThatThrownBy(() -> service.searchCorporations("仁和商事", null, SearchMode.PARTIAL, "makoto"))
                .isInstanceOf(NtaLookupException.class)
                .satisfies(e -> {
                    NtaLookupException nta = (NtaLookupException) e;
                    assertThat(nta.status().value()).isEqualTo(504);
                    assertThat(nta.code()).isEqualTo("NTA_TIMEOUT");
                });
    }

    @Test
    @DisplayName("8. 白名単外のホストと許可されない scheme は assertAllowed が弾く")
    void allowlistAndSchemeGate() {
        NtaLookupService service = new NtaLookupService(FAKE_APP_ID,
                "https://api.houjin-bangou.nta.go.jp/4", "https://web-api.invoice-kohyo.nta.go.jp/1",
                10, "api.houjin-bangou.nta.go.jp,web-api.invoice-kohyo.nta.go.jp,127.0.0.1,localhost",
                RATE_PER_OP, RATE_GLOBAL, new ObjectMapper());

        assertThatThrownBy(() -> service.assertAllowed(URI.create("https://evil.example/4/name")))
                .isInstanceOf(NtaLookupException.class)
                .extracting(e -> ((NtaLookupException) e).code())
                .isEqualTo("NTA_NOT_CONFIGURED");
        assertThatThrownBy(() -> service.assertAllowed(URI.create("ftp://localhost/4/name")))
                .isInstanceOf(NtaLookupException.class)
                .extracting(e -> ((NtaLookupException) e).code())
                .isEqualTo("NTA_NOT_CONFIGURED");
        assertThatThrownBy(() -> service.assertAllowed(URI.create("http://api.houjin-bangou.nta.go.jp/4")))
                .as("loopback 以外の平文 HTTP は許さない")
                .isInstanceOf(NtaLookupException.class);
    }

    @Test
    @DisplayName("8b. base-url が白名単外なら通信せず 503。<b>宛先も白名単も利用者へは返さず</b>ログにだけ残す")
    void offAllowlistBaseUrlIsNotConfigured() {
        NtaLookupService service;
        ListAppender<ILoggingEvent> appender = attachRootAppender();
        try {
            service = new NtaLookupService(FAKE_APP_ID,
                    "https://evil.example/4", "https://evil.example/1", 10,
                    "api.houjin-bangou.nta.go.jp,127.0.0.1,localhost", RATE_PER_OP, RATE_GLOBAL, new ObjectMapper());

            String readiness = service.readiness();
            assertThat(readiness).contains("NOT_CONFIGURED");

            assertThatThrownBy(() ->
                    service.searchCorporations("仁和商事", null, SearchMode.PARTIAL, "makoto"))
                    .isInstanceOf(NtaLookupException.class)
                    .satisfies(e -> {
                        NtaLookupException nta = (NtaLookupException) e;
                        assertThat(nta.status().value()).isEqualTo(503);
                        assertThat(nta.code()).isEqualTo("NTA_NOT_CONFIGURED");
                    });

            // 利用者に見える文字列（503 の本文 + /nta/status）はどれも固定文で、
            // 宛先ホストも白名単の中身も名指ししない
            for (String clientVisible : List.of(readiness, message(service), hint(service))) {
                assertThat(clientVisible)
                        .as("利用者に見える文に構成が混ざってはいけない: %s", clientVisible)
                        .doesNotContain("evil.example")
                        .doesNotContain("houjin-bangou")
                        .doesNotContain(FAKE_APP_ID);
            }
            // 「どこが悪いか」は運用者がログで分かること
            String logged = logText(appender);
            assertThat(logged).as("診断はログに残す:\n%s", logged)
                    .contains("evil.example")
                    .contains("白名単にない");
            assertThat(logged).doesNotContain(FAKE_APP_ID);
        } finally {
            detachRootAppender(appender);
        }
    }

    /** 未設定/設定不正のときに利用者へ届く message（固定文であることを見るための取り出し） */
    private static String message(NtaLookupService service) {
        try {
            service.searchCorporations("仁和商事", null, SearchMode.PARTIAL, "makoto");
            throw new AssertionError("例外が出ていない");
        } catch (NtaLookupException e) {
            return e.getMessage();
        }
    }

    private static String hint(NtaLookupService service) {
        try {
            service.searchCorporations("仁和商事", null, SearchMode.PARTIAL, "makoto");
            throw new AssertionError("例外が出ていない");
        } catch (NtaLookupException e) {
            return e.hint();
        }
    }

    @Test
    @DisplayName("8c. ID 未設定と設定不正で、利用者に見える文言は同一（構成を推測させない）")
    void notConfiguredTextIsIdenticalWhateverTheCause() {
        NtaLookupService missingId = new NtaLookupService("",
                "https://api.houjin-bangou.nta.go.jp/4", "https://web-api.invoice-kohyo.nta.go.jp/1",
                10, "api.houjin-bangou.nta.go.jp,web-api.invoice-kohyo.nta.go.jp", RATE_PER_OP, RATE_GLOBAL, new ObjectMapper());
        NtaLookupService badHost = new NtaLookupService(FAKE_APP_ID,
                "https://evil.example/4", "https://evil.example/1", 10, "localhost", RATE_PER_OP, RATE_GLOBAL, new ObjectMapper());

        assertThat(message(missingId)).isEqualTo(message(badHost));
        assertThat(hint(missingId)).isEqualTo(hint(badHost));
        assertThat(message(missingId)).doesNotContain("evil.example").doesNotContain("localhost");
    }

    @Test
    @DisplayName("9. 成功・失敗・タイムアウトのどの経路でもアプリケーションIDがログに出ない")
    void applicationIdNeverReachesLogs() throws Exception {
        // ID の混入は ROOT で広く見る（無関係のロガーが出しても捕まえたい）。
        // 「例外を渡していない」だけはこのサービスのロガーに限定する —— ROOT のままだと
        // 背景スレッドが例外を1本吐いただけで落ちる、他人任せの断言になる。
        ListAppender<ILoggingEvent> appender = attachRootAppender();
        ListAppender<ILoggingEvent> serviceOnly = attachAppender(NtaLookupService.class);
        try {
            // (1) 成功
            startServer("/4/name", exchange ->
                    respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8)));
            server.createContext("/1/num", exchange ->
                    respond(exchange, 200, REGISTRATIONS_JSON.getBytes(StandardCharsets.UTF_8)));
            NtaLookupService ok = loopbackService(FAKE_APP_ID, 2);
            ok.searchCorporations("仁和商事", "14", SearchMode.PARTIAL, "makoto");
            ok.lookupRegistrations(List.of("T8040001999011"), "makoto");
            assertThat(logText(appender)).as("成功時の監査ログは残す").contains("NTA照会");
            assertThat(logText(appender)).contains("operator=makoto");
            stopServer();

            // (2) 上流の失敗
            startServer("/4/name", exchange -> respond(exchange, 403, new byte[0]));
            NtaLookupService rejected = loopbackService(FAKE_APP_ID, 2);
            assertThatThrownBy(() -> rejected.searchCorporations("仁和", null, SearchMode.PARTIAL, "makoto"))
                    .isInstanceOf(NtaLookupException.class);
            stopServer();

            // (3) タイムアウト
            startServer("/4/name", exchange -> {
                try {
                    Thread.sleep(2500);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                respond(exchange, 200, new byte[0]);
            });
            NtaLookupService slow = loopbackService(FAKE_APP_ID, 1);
            assertThatThrownBy(() -> slow.searchCorporations("仁和", null, SearchMode.PARTIAL, "makoto"))
                    .isInstanceOf(NtaLookupException.class);

            String logged = logText(appender);
            assertThat(logged).as("ログ全文（トレース込み）に偽IDが出てはいけない:\n%s", logged)
                    .doesNotContain(FAKE_APP_ID);
            assertThat(logged).as("URI ごとログに出すと id= が混ざる").doesNotContain("id=");
            assertThat(logged).as("失敗の理由は分かる形で残す").contains("upstreamStatus=403");

            // 例外を渡す行が1本も無いこと。トレースが出れば cause 経由で宛先 URL が漏れうるので、
            // 「たまたま今は漏れていない」ではなく「そもそもその形で書かない」を固定する。
            assertThat(eventsWithThrowable(serviceOnly))
                    .as("このサービスのログ行は例外オブジェクトを渡さない（トレースを出さない）")
                    .isEmpty();
            assertThat(serviceOnly.list).as("そもそも検査対象の行が出ていること").isNotEmpty();
        } finally {
            detachAppender(NtaLookupService.class, serviceOnly);
            detachRootAppender(appender);
        }
    }

    @Test
    @DisplayName("9a. ログ検査はスタックトレース側も見る —— 例外に載った偽IDを見逃さない")
    void logGuardAlsoInspectsThrowables() {
        ListAppender<ILoggingEvent> appender = attachRootAppender();
        try {
            // log.warn("…", e) は Java の普通の書き方。message は無害でも、
            // 連鎖した例外の中に id= つきの URL が入る —— 実際に起きる漏れ方を再現する。
            org.slf4j.Logger logger = org.slf4j.LoggerFactory.getLogger(NtaLookupService.class);
            logger.warn("国税庁への接続に失敗", new java.io.IOException(
                    "failed to connect to http://127.0.0.1/4/name?id=" + FAKE_APP_ID + "&name=x"));

            String logged = logText(appender);
            assertThat(logged)
                    .as("トレースを文字列化していれば見つかるはず（見つからなければ検査が盲目）")
                    .contains(FAKE_APP_ID);
            // 🔴 <b>自分が吐いた 1 本だけを数える。</b> appender は root に付いているので、
            //    並行して走る他のクラスが例外つきログを 1 本吐いただけで
            //    「全体で 1 本」は崩れる —— 2026-09-18 に CI で実際に赤くなった
            //    （同じ形の失敗メッセージ）。変異（別クラスが 1 本吐く）で再現・確認済み。
            //    ⚠️ root を class 単位（{@link #attachAppender}）へ替えるのでは<b>足りない</b> ——
            //    この検査の主眼は「どのロガー経由でも漏れは見つかる」ことなので root のまま置く。
            assertThat(eventsWithThrowable(appender).stream()
                    .filter(event -> event.getLoggerName().equals(NtaLookupService.class.getName()))
                    .toList())
                    .as("この行は例外を渡しているので検出されること")
                    .hasSize(1);
        } finally {
            detachRootAppender(appender);
        }
    }

    @Test
    @DisplayName("9b. readiness は接続先の scheme://host だけを見せる（IDは出さない）")
    void readinessHidesApplicationId() {
        NtaLookupService service = new NtaLookupService(FAKE_APP_ID,
                "https://api.houjin-bangou.nta.go.jp/4", "https://web-api.invoice-kohyo.nta.go.jp/1",
                10, "api.houjin-bangou.nta.go.jp,web-api.invoice-kohyo.nta.go.jp", RATE_PER_OP, RATE_GLOBAL, new ObjectMapper());

        String readiness = service.readiness();
        assertThat(readiness).contains("READY");
        assertThat(readiness).contains("https://api.houjin-bangou.nta.go.jp");
        assertThat(readiness).doesNotContain(FAKE_APP_ID);
    }

    @Test
    @DisplayName("10. 入力検証は外へ出る前に IllegalArgumentException（＝400）で止まる")
    void inputValidationStopsBeforeAnyRequest() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        startServer("/4/name", exchange -> {
            calls.incrementAndGet();
            respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
        });
        server.createContext("/1/num", exchange -> {
            calls.incrementAndGet();
            respond(exchange, 200, REGISTRATIONS_JSON.getBytes(StandardCharsets.UTF_8));
        });
        NtaLookupService service = loopbackService(FAKE_APP_ID, 2);

        assertThatThrownBy(() -> service.searchCorporations("  ", null, SearchMode.PARTIAL, "makoto"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.searchCorporations("あ".repeat(151), null, SearchMode.PARTIAL, "makoto"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.searchCorporations("仁和商事", "99", SearchMode.PARTIAL, "makoto"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.searchCorporations("仁和商事", "1499", SearchMode.PARTIAL, "makoto"))
                .as("2桁（都道府県）か5桁（+市区町村3桁）以外の桁数は受けない")
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> NtaLookupService.parseMode("sideways"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.lookupRegistrations(List.of(""), "makoto"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.lookupRegistrations(List.of("Ｔ１２３４５"), "makoto"))
                .as("全角でも正規化後に形式が合わなければ弾く")
                .isInstanceOf(IllegalArgumentException.class);

        StringBuilder eleven = new StringBuilder();
        for (int i = 0; i < 11; i++) {
            eleven.append(String.format("T%013d", i + 1)).append(',');
        }
        assertThatThrownBy(() -> service.lookupRegistrations(List.of(eleven.toString()), "makoto"))
                .as("1回に渡せるのは10件まで")
                .isInstanceOf(IllegalArgumentException.class);

        assertThat(calls.get()).as("検証で落ちたリクエストは外へ出さない").isZero();

        assertThat(NtaLookupService.parseMode(null)).isEqualTo(SearchMode.PARTIAL);
        assertThat(NtaLookupService.parseMode("")).isEqualTo(SearchMode.PARTIAL);
        assertThat(NtaLookupService.parseMode("PREFIX")).isEqualTo(SearchMode.PREFIX);
        assertThat(NtaLookupService.parseMode("partial")).isEqualTo(SearchMode.PARTIAL);
    }

    @Test
    @DisplayName("10b. 全角・空白・区切り混じりの番号は正規化して重複を落としてから1回で送る")
    void normalizesAndDeduplicatesNumbers() throws Exception {
        AtomicReference<String> query = new AtomicReference<>();
        startServer("/1/num", exchange -> {
            query.set(exchange.getRequestURI().getRawQuery());
            respond(exchange, 200, REGISTRATIONS_JSON.getBytes(StandardCharsets.UTF_8));
        });
        NtaLookupService service = loopbackService(FAKE_APP_ID, 2);

        RegistrationLookupResult result = service.lookupRegistrations(
                List.of("Ｔ８０４０００１９９９０１１、 T1234567890123 ,T8040001999011"), "makoto");

        Map<String, String> params = parseQuery(query.get());
        assertThat(params.get("number")).isEqualTo("T8040001999011,T1234567890123");
        assertThat(params.get("type")).isEqualTo("21");
        assertThat(params.get("history")).isEqualTo("0");
        assertThat(params.get("id")).isEqualTo(FAKE_APP_ID);
        assertThat(result.results()).hasSize(2);
    }

    @Test
    @DisplayName("11. 同じ条件を2回引いても上流は1回しか叩かない（規約の大量アクセス回避）")
    void repeatedQueriesAreCached() throws Exception {
        AtomicInteger corporationCalls = new AtomicInteger();
        AtomicInteger registrationCalls = new AtomicInteger();
        startServer("/4/name", exchange -> {
            corporationCalls.incrementAndGet();
            respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
        });
        server.createContext("/1/num", exchange -> {
            registrationCalls.incrementAndGet();
            respond(exchange, 200, REGISTRATIONS_JSON.getBytes(StandardCharsets.UTF_8));
        });
        NtaLookupService service = loopbackService(FAKE_APP_ID, 2);

        service.searchCorporations("仁和商事", "14", SearchMode.PARTIAL, "makoto");
        service.searchCorporations("仁和商事", "14", SearchMode.PARTIAL, "ayaka");
        assertThat(corporationCalls.get()).isEqualTo(1);

        service.searchCorporations("仁和商事", "14", SearchMode.PREFIX, "makoto");
        assertThat(corporationCalls.get()).as("条件が違えば別のキー").isEqualTo(2);

        service.lookupRegistrations(List.of("T8040001999011"), "makoto");
        service.lookupRegistrations(List.of(" t8040001999011 "), "makoto");
        assertThat(registrationCalls.get()).as("正規化後が同じなら同じキー").isEqualTo(1);
    }

    // ────────────────────────────────────────────────────────────
    // 補助
    // ────────────────────────────────────────────────────────────

    private void startServer(String path, HttpHandler handler) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(path, handler);
        server.start();
    }

    private static void respond(HttpExchange exchange, int status, byte[] body) throws IOException {
        exchange.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
        if (body.length > 0) {
            exchange.getResponseBody().write(body);
        }
        exchange.close();
    }

    private NtaLookupService loopbackService(String appId, int timeoutSeconds) {
        int port = server.getAddress().getPort();
        return new NtaLookupService(appId,
                "http://127.0.0.1:" + port + "/4",
                "http://127.0.0.1:" + port + "/1",
                timeoutSeconds, "127.0.0.1,localhost", RATE_PER_OP, RATE_GLOBAL, new ObjectMapper());
    }

    private static Map<String, String> parseQuery(String rawQuery) {
        Map<String, String> params = new LinkedHashMap<>();
        for (String pair : rawQuery.split("&")) {
            int eq = pair.indexOf('=');
            String key = eq < 0 ? pair : pair.substring(0, eq);
            String value = eq < 0 ? "" : pair.substring(eq + 1);
            params.put(URLDecoder.decode(key, StandardCharsets.UTF_8),
                    URLDecoder.decode(value, StandardCharsets.UTF_8));
        }
        return params;
    }

    private static ListAppender<ILoggingEvent> attachRootAppender() {
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        ((ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(
                org.slf4j.Logger.ROOT_LOGGER_NAME)).addAppender(appender);
        return appender;
    }

    /** 1つのクラスのロガーだけを見る（背景スレッドの巻き添えを避けたい断言用） */
    private static ListAppender<ILoggingEvent> attachAppender(Class<?> type) {
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        ((ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(type))
                .addAppender(appender);
        return appender;
    }

    private static void detachAppender(Class<?> type, ListAppender<ILoggingEvent> appender) {
        ((ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(type))
                .detachAppender(appender);
    }

    private static void detachRootAppender(ListAppender<ILoggingEvent> appender) {
        ((ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(
                org.slf4j.Logger.ROOT_LOGGER_NAME)).detachAppender(appender);
    }

    /**
     * 捕まえた行を<b>スタックトレースまで含めて</b>1本の文字列にする。
     *
     * <p>{@code getFormattedMessage()} だけを見ていると、<b>この経路で一番ありがちな漏れ方</b>を
     * 見逃す —— {@code log.warn("…", e)} は Java でごく普通の書き方で、
     * {@code MetalsApiService} も実際にこの形を使っている。例外の連鎖には
     * {@code IOException} の「宛先 URL に接続できない」が入り、そこには
     * {@code id=…} つきの URI がまるごと載る。メッセージ本文だけを検査する守衛は
     * その行を緑のまま通してしまうので、{@code ThrowableProxy} も文字列化して混ぜる。</p>
     */
    private static String logText(ListAppender<ILoggingEvent> appender) {
        return appender.list.stream()
                .map(event -> event.getFormattedMessage()
                        + (event.getThrowableProxy() == null ? ""
                        : "\n" + ch.qos.logback.classic.spi.ThrowableProxyUtil.asString(
                                event.getThrowableProxy())))
                .reduce("", (a, b) -> a + "\n" + b);
    }

    /** 例外オブジェクトを渡しているログ行（＝スタックトレースが出る行） */
    private static List<ILoggingEvent> eventsWithThrowable(ListAppender<ILoggingEvent> appender) {
        return appender.list.stream()
                .filter(event -> event.getThrowableProxy() != null)
                .toList();
    }

    /** 上限を指定してループバック向けに組む。 */
    private NtaLookupService rateLimitedService(int perOperator, int global) {
        int port = server.getAddress().getPort();
        return new NtaLookupService(FAKE_APP_ID,
                "http://127.0.0.1:" + port + "/4",
                "http://127.0.0.1:" + port + "/1",
                2, "127.0.0.1,localhost", perOperator, global, new ObjectMapper());
    }

    /**
     * 流量の関所（大王裁定 2026-09-03）。
     *
     * <p>⚠️ 規約違反の処罰は<b>アプリケーションIDの停止＝会社全体が使えなくなる</b>ので、
     * 上限を超えたときに 429 を返すだけでなく<b>国税庁へ1バイトも送っていない</b>ことまで見る
     * （送ってから捨てるのでは、規約上は同じ違反になる）。</p>
     */
    @Nested
    @DisplayName("流量の関所 — 超えたら出網しない")
    class RateLimit {

        @Test
        @DisplayName("個人の上限を超えると 429。止めた照会は上流へ行かない")
        void perOperatorLimitStopsBeforeGoingOut() throws Exception {
            AtomicInteger hits = new AtomicInteger();
            startServer("/4/name", exchange -> {
                hits.incrementAndGet();
                respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
            });
            NtaLookupService service = rateLimitedService(2, 1000);

            // 社名を変える = キャッシュに当たらない = 毎回出網する
            service.searchCorporations("あ株式会社", null, SearchMode.PARTIAL, "makoto");
            service.searchCorporations("い株式会社", null, SearchMode.PARTIAL, "makoto");
            assertThat(hits.get()).as("上限までは通る").isEqualTo(2);

            assertThatThrownBy(() ->
                    service.searchCorporations("う株式会社", null, SearchMode.PARTIAL, "makoto"))
                    .isInstanceOfSatisfying(NtaLookupException.class, e -> {
                        assertThat(e.status()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                        assertThat(e.code()).isEqualTo("NTA_LOCAL_RATE_LIMITED");
                    });
            assertThat(hits.get()).as("止めた照会は国税庁へ送らない").isEqualTo(2);
        }

        @Test
        @DisplayName("枠は操作者ごと。別の人はまだ通る")
        void limitIsPerOperator() throws Exception {
            AtomicInteger hits = new AtomicInteger();
            startServer("/4/name", exchange -> {
                hits.incrementAndGet();
                respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
            });
            NtaLookupService service = rateLimitedService(1, 1000);

            service.searchCorporations("あ株式会社", null, SearchMode.PARTIAL, "makoto");
            assertThatThrownBy(() ->
                    service.searchCorporations("い株式会社", null, SearchMode.PARTIAL, "makoto"))
                    .isInstanceOf(NtaLookupException.class);
            service.searchCorporations("う株式会社", null, SearchMode.PARTIAL, "hanako");

            assertThat(hits.get()).as("makoto 1回 + hanako 1回").isEqualTo(2);
        }

        @Test
        @DisplayName("全社の上限は操作者をまたいで効く")
        void globalLimitAppliesAcrossOperators() throws Exception {
            AtomicInteger hits = new AtomicInteger();
            startServer("/4/name", exchange -> {
                hits.incrementAndGet();
                respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
            });
            NtaLookupService service = rateLimitedService(1000, 2);

            service.searchCorporations("あ株式会社", null, SearchMode.PARTIAL, "makoto");
            service.searchCorporations("い株式会社", null, SearchMode.PARTIAL, "hanako");
            assertThatThrownBy(() ->
                    service.searchCorporations("う株式会社", null, SearchMode.PARTIAL, "taro"))
                    .isInstanceOf(NtaLookupException.class);
            assertThat(hits.get()).isEqualTo(2);
        }

        /**
         * ⚠️ 自己査読で見つけた不具合の回帰（2026-09-03）。
         *
         * <p>最初の実装は「全社の枠を数える → 個人の枠を数える」の順で、
         * 個人が満杯のときにも<b>全社の枠だけ先に消費していた</b>。
         * つまり1人が自分の上限に当たり続けるだけで全社の枠が空になり、
         * <b>他の全員が巻き添えで止まる</b>。出網していない照会は
         * どちらの枠も消費してはいけないので、「見てから数える」形に直した。</p>
         */
        @Test
        @DisplayName("個人の上限で弾かれた照会は、全社の枠を食わない")
        void rejectedByPerOperatorDoesNotEatTheGlobalBudget() throws Exception {
            AtomicInteger hits = new AtomicInteger();
            startServer("/4/name", exchange -> {
                hits.incrementAndGet();
                respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
            });
            // makoto は1回だけ。全社は3回まで
            NtaLookupService service = rateLimitedService(1, 3);

            service.searchCorporations("あ株式会社", null, SearchMode.PARTIAL, "makoto");
            // makoto が自分の上限に当たり続ける（全社の枠を食ってはいけない）
            for (int i = 0; i < 5; i++) {
                final int n = i;
                assertThatThrownBy(() ->
                        service.searchCorporations("弾かれる" + n + "株式会社", null, SearchMode.PARTIAL, "makoto"))
                        .isInstanceOf(NtaLookupException.class);
            }
            // 他の人はまだ残り2回ぶん通れるはず（全社3 − makoto の成功1）
            service.searchCorporations("い株式会社", null, SearchMode.PARTIAL, "hanako");
            service.searchCorporations("う株式会社", null, SearchMode.PARTIAL, "taro");

            assertThat(hits.get()).as("makoto 1 + hanako 1 + taro 1").isEqualTo(3);
        }

        @Test
        @DisplayName("キャッシュに当たった照会は枠を食わない（国税庁へ飛んでいないので）")
        void cacheHitsDoNotConsumeQuota() throws Exception {
            AtomicInteger hits = new AtomicInteger();
            startServer("/4/name", exchange -> {
                hits.incrementAndGet();
                respond(exchange, 200, CORPORATIONS_XML.getBytes(StandardCharsets.UTF_8));
            });
            NtaLookupService service = rateLimitedService(2, 1000);

            for (int i = 0; i < 5; i++) {
                service.searchCorporations("同じ株式会社", null, SearchMode.PARTIAL, "makoto");
            }
            assertThat(hits.get()).as("出網は最初の1回だけ").isEqualTo(1);
        }
    }
}
