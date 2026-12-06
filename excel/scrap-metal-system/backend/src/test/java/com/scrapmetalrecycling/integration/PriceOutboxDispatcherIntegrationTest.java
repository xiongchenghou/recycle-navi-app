package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.CatalogErrorValidator;
import com.scrapmetalrecycling.service.CatalogPublisher;
import com.scrapmetalrecycling.service.PriceOutboxDispatcher;
import com.scrapmetalrecycling.service.PriceReceiptService;
import com.scrapmetalrecycling.util.CatalogContractBundle;
import com.scrapmetalrecycling.util.CatalogSigner;
import com.scrapmetalrecycling.util.Sha256;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Outbox の投遞。<b>既定では 1 通も出ない</b>ことを最初に固定する。
 *
 * <h2>この試験の相手はローカルの使い捨てスタブ</h2>
 * <p>{@code localhost} に立てた {@link HttpServer} に、契約 fixture の生バイトを送る。
 * これは<b>C4a（官网 consumer との双仓 E2E）ではない</b> —— producer 側の
 * 「送る前に attempt を書く」「同じバイトで再送する」「409/422 は対帳へ」を
 * 確かめるための偽物。真の官网にも staging にも一切繋がない。</p>
 *
 * <p>アプリの既定設定は<b>触らない</b>。注入された本物の publisher が無効であることを
 * まず断言し、有効な publisher は<b>このテストの中だけで手組みする</b>。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
        // 背景の Outbox worker がテストの行（特に故意に古くした INFLIGHT）へ
        // 触らないよう、テスト中は初回撃発を事実上無効にする
        "app.public-price.dispatcher.initial-delay-ms=999999999",
})
@DisplayName("統合: Outbox の投遞（既定は無効・生バイト再送・対帳・死信）")
class PriceOutboxDispatcherIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager txManager;
    /** アプリが実際に組んだ publisher。既定で無効であることをここで断言する */
    @Autowired CatalogPublisher injectedPublisher;
    @Autowired PriceOutboxDispatcher injectedDispatcher;
    @Autowired PriceReceiptService receiptService;
    @Autowired com.scrapmetalrecycling.service.WebsiteActiveStateService activeStateService;
    @Autowired com.scrapmetalrecycling.service.ShadowCandidateService shadowService;

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private final CatalogContractBundle bundle = CatalogContractBundle.load();

    private HttpServer stub;
    private final AtomicInteger stubStatus = new AtomicInteger(200);
    private final AtomicInteger stubCalls = new AtomicInteger(0);
    private final AtomicReference<byte[]> lastBody = new AtomicReference<>();
    private final AtomicReference<Map<String, String>> lastHeaders = new AtomicReference<>();
    /** 既定は契約の金様回執（金様 publication と event/candidate/revision/checksum が揃っている） */
    private final AtomicReference<byte[]> stubBody = new AtomicReference<>();
    private final AtomicReference<Runnable> stubHook = new AtomicReference<>();

    @BeforeEach
    void setUp() throws IOException {
        jdbc.update("DELETE FROM price_shadow_receipts");
        jdbc.update("DELETE FROM price_publish_receipts");
        jdbc.update("DELETE FROM price_publish_error_receipts");
        jdbc.update("DELETE FROM price_publish_delivery_attempts");
        jdbc.update("DELETE FROM price_publish_outbox");
        jdbc.update("DELETE FROM public_price_publications");
        jdbc.update("DELETE FROM publication_revision_reservations");
        jdbc.update("DELETE FROM public_price_candidate_items");
        jdbc.update("DELETE FROM public_price_candidates");
        jdbc.update("DELETE FROM public_price_mappings");
        jdbc.update("DELETE FROM public_price_mapping_versions");
        jdbc.update("UPDATE website_active_state_current SET snapshot_id = NULL WHERE id = 1");
        jdbc.update("DELETE FROM website_active_state_snapshots");
        jdbc.update("UPDATE price_shadow_state SET next_source_version = 1, "
                + "observed_shadow_epoch = NULL, observed_last_accepted_version = NULL, "
                + "observed_at = NULL WHERE id = 1");
        jdbc.update("UPDATE price_dispatcher_state SET paused = FALSE WHERE id = 1");

        stub = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        // 既定の逐次 executor だと、hook の中から本物の二次 HTTP を同じ stub に打つ
        // テスト（復審003 P2-05）が自分自身をブロックして固まる。全既存テストは
        // 1 呼び出しにつき 1 リクエストしか送らないので、並行対応にしても挙動は変わらない。
        stub.setExecutor(java.util.concurrent.Executors.newFixedThreadPool(4));
        stub.createContext("/", exchange -> {
            stubCalls.incrementAndGet();
            lastBody.set(exchange.getRequestBody().readAllBytes());
            lastHeaders.set(Map.of(
                    "event", String.valueOf(exchange.getRequestHeaders().getFirst("X-Jinwa-Event-Id")),
                    "timestamp", String.valueOf(exchange.getRequestHeaders().getFirst("X-Jinwa-Timestamp")),
                    "keyId", String.valueOf(exchange.getRequestHeaders().getFirst("X-Jinwa-Key-Id")),
                    "signature", String.valueOf(exchange.getRequestHeaders().getFirst("X-Jinwa-Signature"))));
            // 「送信中に別のことが起きた」を決定的に作るための hook（裁定 2026-08-15 ③）。
            // A の HTTP が in-flight の間に lease 回収と B の完遂を DB に注入する
            Runnable hook = stubHook.getAndSet(null);
            if (hook != null) hook.run();
            byte[] body = stubBody.get();
            exchange.sendResponseHeaders(stubStatus.get(), body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        stub.start();
        stubCalls.set(0);
        stubStatus.set(200);
        stubBody.set(bundle.file("fixtures/catalog-publication-receipt-v2.json"));
    }

    @AfterEach
    void tearDown() {
        if (stub != null) stub.stop(0);
    }

    // ---------------------------------------------------------------- 補助

    /**
     * 契約 {@code error-v2} に適合するエラー本文を返すようスタブを設定する。
     *
     * <p>【Codex 復審 P1-09】以前はステータスだけ差し替えて本文は成功回執のままだった。
     * dispatcher が本文を読まなかったので、それでも試験は通っていた。
     * いまは本文を契約として読むので、<b>スタブも契約どおりに答える</b>必要がある
     * —— 相手が契約を守った場合の挙動を試験しているのだから、これが正しい形。</p>
     */
    private void stubContractError(int status, String errorCode, boolean retryable,
                                   boolean reconciliationRequired, String eventId) {
        String currentState = reconciliationRequired
                ? """
                  {"sourceMode":"web_order_active","publisherEpoch":2,"publicationReady":false,\
"currentActiveRevision":null,"currentActiveChecksum":null,"shadowAccepted":true,\
"currentShadowEpoch":"99999999-9999-4999-8999-999999999999","lastAcceptedSourceVersion":0}"""
                : "null";
        String body = """
                {"schemaVersion":2,"receiptType":"catalog_error","accepted":false,\
"errorId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","requestId":"website-req-0001",\
"eventId":"%s","candidateId":null,"errorCode":"%s","httpStatus":%d,"retryable":%s,\
"reconciliationRequired":%s,"currentState":%s,"respondedAt":"2030-01-02T08:00:00.125+09:00"}"""
                .formatted(eventId, errorCode, status, retryable, reconciliationRequired, currentState);
        stubStatus.set(status);
        stubBody.set(body.getBytes(StandardCharsets.UTF_8));
    }

    /** その Outbox 行の eventId */
    private String eventIdOf(String outboxId) {
        return String.valueOf(jdbc.queryForObject(
                "SELECT event_id::text FROM price_publish_outbox WHERE id = ?::uuid",
                String.class, outboxId));
    }

    /**
     * 契約 fixture の生バイトで「凍結済み publication + Outbox」を 1 件作る。
     *
     * <p>回執は publication に属する（{@code price_publish_receipts.publication_id} は
     * NOT NULL + FK）ので、Outbox だけ置く種子は現実に存在しない形になる。
     * 予約 → publication → Outbox の鎖をそのまま作る。データは全部偽物。</p>
     */
    private String seedOutbox(OffsetDateTime availableAt) throws IOException {
        byte[] raw = bundle.file("fixtures/catalog-publication-v2.json");
        JsonNode g = MAPPER.readTree(raw);
        String eventId = g.path("eventId").asText();
        String candidateId = g.path("candidateId").asText();
        long revision = g.path("revision").asLong();
        long baseRevision = g.path("baseRevision").asLong();
        String suffix = UUID.randomUUID().toString();

        String reservationId = UUID.randomUUID().toString();
        String previewId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO publication_revision_reservations "
                        + "(id, revision, status, command_id, preview_id, candidate_id, base_revision, "
                        + " base_checksum, publisher_epoch, actor_operator_id, actor_login_code, actor_role) "
                        + "VALUES (?::uuid, ?, 'CONSUMED', ?, ?::uuid, ?::uuid, ?, ?, ?, 3, 'makoto', 'ADMIN')",
                reservationId, revision, "cmd-" + suffix, previewId, candidateId,
                baseRevision, g.path("baseChecksum").asText(), g.path("publisherEpoch").asLong());

        String publicationId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO public_price_publications "
                        + "(id, event_id, candidate_id, revision, base_revision, base_checksum, publisher_epoch, "
                        + " origin, rollback_of_revision, mapping_version, effective_at, published_at, checksum, "
                        + " status, reason, command_id, preview_id, reservation_id, "
                        + " actor_operator_id, actor_login_code, actor_role, actor_capabilities) "
                        + "VALUES (?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, "
                        + "        'APPROVED', 'テスト', ?, ?::uuid, ?::uuid, 3, 'makoto', 'ADMIN', 'PRICE_PUBLISH')",
                publicationId, eventId, candidateId, revision, baseRevision,
                g.path("baseChecksum").asText(), g.path("publisherEpoch").asLong(),
                g.path("origin").asText(), g.path("mappingVersion").asText(),
                OffsetDateTime.parse(g.path("effectiveAt").asText()),
                OffsetDateTime.parse(g.path("publishedAt").asText()),
                g.path("checksum").asText(), "cmd-" + suffix, previewId, reservationId);

        String outboxId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO price_publish_outbox "
                        + "(id, publication_id, event_id, candidate_id, endpoint, raw_body, raw_body_sha256, "
                        + " checksum, revision, available_at, status) "
                        + "VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 'PUBLICATION', ?, ?, ?, ?, ?, 'PENDING')",
                outboxId, publicationId, eventId, candidateId,
                raw, Sha256.hex(raw), g.path("checksum").asText(),
                revision, availableAt);
        return outboxId;
    }

    /** テスト専用の「有効な」publisher。宛先はローカルのスタブだけ */
    private PriceOutboxDispatcher enabledDispatcher() {
        String secret = "test-internal-catalog-secret-at-least-32-characters";
        CatalogPublisher enabled = new CatalogPublisher(
                true, "http://127.0.0.1:" + stub.getAddress().getPort(),
                "web-order-primary", secret, "127.0.0.1,localhost", 5);
        return new PriceOutboxDispatcher(jdbc, enabled, receiptService,
                new CatalogErrorValidator(), txManager, 3, 1, 4, 300);
    }

    private Map<String, Object> outbox(String id) {
        return jdbc.queryForMap("SELECT * FROM price_publish_outbox WHERE id = ?::uuid", id);
    }

    private List<Map<String, Object>> attempts(String outboxId) {
        return jdbc.queryForList("SELECT * FROM price_publish_delivery_attempts "
                + "WHERE outbox_id = ?::uuid ORDER BY attempt_no", outboxId);
    }

    // ================================================================

    @Nested
    @DisplayName("既定は無効（外発しない）")
    class DisabledByDefault {

        @Test
        @DisplayName("アプリが組んだ publisher は既定で無効")
        void injectedPublisherIsDisabled() {
            assertThat(injectedPublisher.isEnabled()).isFalse();
            assertThat(injectedPublisher.readiness()).startsWith("DISABLED");
        }

        @Test
        @DisplayName("無効な publisher に送らせようとすると例外（設定だけでは送れない）")
        void disabledPublisherRefuses() {
            assertThatThrownBy(() -> injectedPublisher.post("/x", new byte[]{'{', '}'}, "e", 1L))
                    .isInstanceOf(CatalogPublisher.PublisherDisabledException.class);
        }

        @Test
        @DisplayName("既定の dispatcher は行を掴まない —— PENDING のまま、attempt も 0 件")
        void defaultDispatcherSendsNothing() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));

            var outcome = injectedDispatcher.dispatchOnce().orElseThrow();

            assertThat(outcome.isSkipped()).isTrue();
            assertThat(outcome.note()).startsWith("DISABLED");
            assertThat(outbox(id).get("status")).isEqualTo("PENDING");
            assertThat(attempts(id)).isEmpty();
            assertThat(stubCalls.get()).isZero();
        }

        @Test
        @DisplayName("有効フラグだけでは足りない —— allowlist 外の宛先は拒否")
        void allowlistIsIndependentOfTheEnabledFlag() {
            CatalogPublisher outside = new CatalogPublisher(
                    true, "https://www.example.com", "k", "s".repeat(32), "127.0.0.1,localhost", 5);
            assertThat(outside.isEnabled()).isTrue();
            assertThat(outside.readiness()).startsWith("DISABLED");
            assertThatThrownBy(() -> outside.post("/x", new byte[]{'{', '}'}, "e", 1L))
                    .isInstanceOf(CatalogPublisher.PublisherDisabledException.class)
                    .hasMessageContaining("allowlist");
        }

        @Test
        @DisplayName("allowlist は完全一致（evil-localhost.example.com は通さない）")
        void allowlistIsExactHostMatch() {
            CatalogPublisher p = new CatalogPublisher(
                    true, "http://evil-localhost.example.com", "k", "s".repeat(32), "localhost", 5);
            assertThat(p.readiness()).startsWith("DISABLED");
        }

        @Test
        @DisplayName("鍵が無ければ署名できない（fail closed）")
        void withoutSecretNothingCanBeSigned() {
            CatalogPublisher noSecret = new CatalogPublisher(
                    true, "http://127.0.0.1:1", "k", "", "127.0.0.1", 5);
            assertThat(noSecret.readiness()).contains("署名鍵が未設定");
        }
    }

    @Nested
    @DisplayName("effectiveAt の門と停止")
    class Gates {

        @Test
        @DisplayName("available_at が未来の行は掴まない（effectiveAt 到達前は送らない）")
        void futureAvailableAtIsNotClaimed() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().plusHours(2));

            assertThat(enabledDispatcher().dispatchOnce()).isEmpty();
            assertThat(outbox(id).get("status")).isEqualTo("PENDING");
            assertThat(attempts(id)).isEmpty();
            assertThat(stubCalls.get()).isZero();
        }

        @Test
        @DisplayName("dispatcher を停止すると 1 通も出ない（リセットの前提条件）")
        void pausedDispatcherSendsNothing() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            PriceOutboxDispatcher d = enabledDispatcher();
            d.pause("test", "リセット前の停止");

            assertThat(d.dispatchOnce().orElseThrow().note()).contains("停止中");
            assertThat(stubCalls.get()).isZero();
            assertThat(d.pendingOrInflightCount()).isEqualTo(1);

            d.resume("test");
            assertThat(d.isPaused()).isFalse();
            assertThat(id).isNotBlank();
        }
    }

    @Nested
    @DisplayName("送信と再送")
    class Sending {

        @Test
        @DisplayName("送る<b>前に</b> attempt が書かれ、届いたバイトは Outbox の生バイトと同一")
        void attemptIsPersistedBeforeSendingAndBytesAreIdentical() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            byte[] expected = (byte[]) outbox(id).get("raw_body");

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome())
                    .as("金様回執は projection=pending なので RECEIPT_ACCEPTED（DELIVERED ではない）")
                    .isEqualTo("RECEIPT_ACCEPTED");
            assertThat(stubCalls.get()).isEqualTo(1);
            assertThat(lastBody.get()).as("送ったバイトは Outbox の正本と 1 バイトも違わない").isEqualTo(expected);

            List<Map<String, Object>> a = attempts(id);
            assertThat(a).hasSize(1);
            assertThat(a.get(0).get("attempt_no")).isEqualTo(1);
            assertThat(a.get(0).get("raw_body_sha256")).isEqualTo(outbox(id).get("raw_body_sha256"));
            assertThat(a.get(0).get("request_id")).asString().contains(String.valueOf(outbox(id).get("event_id")));
            assertThat(a.get(0).get("outcome"))
                    .as("回執が通ったので attempt も RECEIPT_ACCEPTED").isEqualTo("RECEIPT_ACCEPTED");
        }

        @Test
        @DisplayName("届いた署名は「そのバイト + そのヘッダ」で検証できる（本物の官网が検証できる形）")
        void signatureVerifiesAgainstTheDeliveredBytes() throws IOException {
            seedOutbox(OffsetDateTime.now().minusMinutes(1));
            enabledDispatcher().dispatchOnce().orElseThrow();

            Map<String, String> h = lastHeaders.get();
            String recomputed = CatalogSigner.sign(
                    "test-internal-catalog-secret-at-least-32-characters",
                    h.get("event"), Long.parseLong(h.get("timestamp")), h.get("keyId"), lastBody.get());
            assertThat(recomputed).isEqualTo(h.get("signature"));
        }

        @Test
        @DisplayName("再送は<b>同じバイト</b>。変わるのは署名 timestamp だけ")
        void retryReusesTheExactSameBytes() throws IOException, InterruptedException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            PriceOutboxDispatcher d = enabledDispatcher();

            stubStatus.set(503);
            d.dispatchOnce().orElseThrow();
            byte[] first = lastBody.get();
            String firstTs = lastHeaders.get().get("timestamp");

            // バックオフを待たずに次を撃てるようにする
            jdbc.update("UPDATE price_publish_outbox SET next_attempt_at = now() - interval '1 second' "
                    + "WHERE id = ?::uuid", id);
            Thread.sleep(1100);
            stubStatus.set(503);
            d.dispatchOnce().orElseThrow();

            assertThat(lastBody.get()).as("本文は作り直さない").isEqualTo(first);
            assertThat(lastHeaders.get().get("timestamp")).as("timestamp だけ更新される").isNotEqualTo(firstTs);
            assertThat(attempts(id)).hasSize(2);
        }

        @Test
        @DisplayName("生バイトと保存 sha256 が食い違ったら送らない（壊れた本文を官网に投げない）")
        void corruptedBodyIsNeverSent() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            jdbc.update("UPDATE price_publish_outbox SET raw_body_sha256 = ? WHERE id = ?::uuid",
                    "0".repeat(64), id);

            assertThatThrownBy(() -> enabledDispatcher().dispatchOnce())
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("食い違って");
            assertThat(stubCalls.get()).isZero();
        }
    }

    @Nested
    @DisplayName("失敗の扱い")
    class Failures {

        @Test
        @DisplayName("409 と 422 は対帳へ（自動で次の版を出して覆い隠さない）")
        void conflictAndUnprocessableGoToReconciliation() throws IOException {
            for (int status : new int[]{409, 422}) {
                jdbc.update("DELETE FROM price_publish_receipts");
                jdbc.update("DELETE FROM price_publish_error_receipts");
                jdbc.update("DELETE FROM price_publish_delivery_attempts");
                jdbc.update("DELETE FROM price_publish_outbox");
                jdbc.update("DELETE FROM public_price_publications");
                jdbc.update("DELETE FROM publication_revision_reservations");
                String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
                stubContractError(status,
                        status == 409 ? "catalog_bootstrap_required" : "catalog_invalid_payload",
                        false, true, eventIdOf(id));

                var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

                assertThat(outcome.outcome()).as("HTTP " + status).isEqualTo("RECONCILIATION_REQUIRED");
                assertThat(outbox(id).get("status")).isEqualTo("RECONCILIATION_REQUIRED");
                assertThat(outbox(id).get("next_attempt_at")).as("自動再送しない").isNull();
            }
        }

        @Test
        @DisplayName("401/403 は速い再送を止める（待っても直らない）")
        void authRejectionStopsAutomaticRetry() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            stubContractError(403, "forbidden", false, false, eventIdOf(id));

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("AUTH_REJECTED");
            assertThat(outbox(id).get("status")).isEqualTo("FAILED");
            assertThat(outbox(id).get("next_attempt_at")).isNull();
        }

        @Test
        @DisplayName("一時故障は指数バックオフで再送予定が入る")
        void retryableFailureSchedulesBackoff() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            stubStatus.set(503);

            enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outbox(id).get("status")).isEqualTo("FAILED");
            assertThat(outbox(id).get("next_attempt_at")).isNotNull();
        }

        @Test
        @DisplayName("上限まで失敗したら死信になり、それ以上は自動で触らない")
        void deadLetterAfterMaxAttempts() throws IOException, InterruptedException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            PriceOutboxDispatcher d = enabledDispatcher();   // maxAttempts = 3
            stubStatus.set(503);

            for (int i = 0; i < 3; i++) {
                jdbc.update("UPDATE price_publish_outbox SET next_attempt_at = now() - interval '1 second' "
                        + "WHERE id = ?::uuid", id);
                d.dispatchOnce();
                Thread.sleep(50);
            }

            assertThat(outbox(id).get("status")).isEqualTo("DEAD_LETTER");
            assertThat(attempts(id)).hasSize(3);
            // 死信になった後は掴まない
            int before = stubCalls.get();
            jdbc.update("UPDATE price_publish_outbox SET next_attempt_at = now() - interval '1 second' "
                    + "WHERE id = ?::uuid", id);
            assertThat(d.dispatchOnce()).isEmpty();
            assertThat(stubCalls.get()).isEqualTo(before);
        }

        @Test
        @DisplayName("網が落ちていても attempt は残る（応答喪失後の replay 受理の土台）")
        void transportFailureStillLeavesAnAttempt() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            stub.stop(0);   // 送信先を消す

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isIn("RETRYABLE", "TRANSPORT");
            assertThat(attempts(id))
                    .as("送った証拠が残っていないと、正当な idempotent replay を拒むしかなくなる")
                    .hasSize(1);
            stub = null;
        }

        @Test
        @DisplayName("バックオフは上限で頭打ち（無限に伸びて事実上止まるのを防ぐ）")
        void backoffIsCapped() {
            PriceOutboxDispatcher d = enabledDispatcher();   // base 1s / cap 4s
            assertThat(d.backoffFor(1).getSeconds()).isEqualTo(1);
            assertThat(d.backoffFor(2).getSeconds()).isEqualTo(2);
            assertThat(d.backoffFor(3).getSeconds()).isEqualTo(4);
            assertThat(d.backoffFor(20).getSeconds()).as("上限で止まる").isEqualTo(4);
        }
    }

    @Nested
    @DisplayName("worker の性質（Codex 審査 #3 — 租約回収・401/403 の恒久停止・投影後続）")
    class WorkerSemantics {

        @Test
        @DisplayName("【本丸】401/403 で停まった行は、worker が回り続けても二度と自動で掴まれない")
        void authRejectedRowIsNeverReclaimedAutomatically() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            PriceOutboxDispatcher d = enabledDispatcher();
            stubContractError(401, "invalid_catalog_signature", false, false, eventIdOf(id));
            d.dispatchOnce().orElseThrow();
            assertThat(outbox(id).get("status")).isEqualTo("FAILED");
            assertThat(outbox(id).get("next_attempt_at")).isNull();

            // 修正前: claim が「next_attempt_at IS NULL = 即時再送可」と読んで無限再送していた
            int callsAfterFirst = stubCalls.get();
            stubStatus.set(200);
            stubBody.set(bundle.file("fixtures/catalog-publication-receipt-v2.json"));
            assertThat(d.dispatchOnce()).as("停まった行は掴まない").isEmpty();
            assertThat(d.dispatchOnce()).isEmpty();
            assertThat(stubCalls.get()).isEqualTo(callsAfterFirst);
        }

        @Test
        @DisplayName("停まった行は retryNow（人手）で再送列へ戻せる")
        void parkedRowCanBeRequeuedByHand() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            PriceOutboxDispatcher d = enabledDispatcher();
            stubContractError(403, "forbidden", false, false, eventIdOf(id));
            d.dispatchOnce().orElseThrow();
            assertThat(outbox(id).get("next_attempt_at")).isNull();

            d.retryNow(id, "makoto");
            stubStatus.set(200);
            stubBody.set(bundle.file("fixtures/catalog-publication-receipt-v2.json"));
            var outcome = d.dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("RECEIPT_ACCEPTED");
            assertThat(stubCalls.get()).isEqualTo(2);
        }

        @Test
        @DisplayName("租約超過の INFLIGHT は FAILED に戻り、attempt に LEASE_EXPIRED が残る")
        void staleInflightIsRecovered() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            // 送信中にプロセスが死んだ形: INFLIGHT + 未完了 attempt + 古い locked_at
            jdbc.update("INSERT INTO price_publish_delivery_attempts "
                            + "(id, outbox_id, event_id, attempt_no, request_id, raw_body_sha256, "
                            + " signature_timestamp, key_id) "
                            + "VALUES (?::uuid, ?::uuid, ?::uuid, 1, 'req-crashed', ?, 0, 'k')",
                    UUID.randomUUID().toString(), id, outbox(id).get("event_id"),
                    outbox(id).get("raw_body_sha256"));
            jdbc.update("UPDATE price_publish_outbox SET status = 'INFLIGHT', attempt_count = 1, "
                    + "locked_at = now() - interval '10 minutes' WHERE id = ?::uuid", id);

            int recovered = enabledDispatcher().recoverStaleInflight();

            assertThat(recovered).isEqualTo(1);
            assertThat(outbox(id).get("status")).isEqualTo("FAILED");
            assertThat(outbox(id).get("next_attempt_at")).as("同じバイトで再送される").isNotNull();
            assertThat(attempts(id).get(0).get("outcome")).isEqualTo("LEASE_EXPIRED");
        }

        /**
         * 回収した行の「再送してよい時刻」は<b>DB の時計</b>で書く。claim は {@code next_attempt_at <= now()} を
         * DB の時計で比べるので、ここを JVM の {@code OffsetDateTime.now()} で書くと、DB（Docker の VM）の時計が
         * 1 ms 遅れているだけで「まだ先」と読まれ、回収した直後の claim が空振りする
         * （takeoverIsARealSecondClaimNotSqlInjection が負荷下で 3 回落ちた原因・2026-10-17 実測で再現）。
         * {@code updated_at = now()} と同じ文で同じ値になることで、時計が 1 つであることを固定する。
         */
        @Test
        @DisplayName("回収の next_attempt_at は DB の時計で書く（JVM の時計と混ぜると回収直後の claim が空振りする）")
        void recoveredRowIsRetryableOnTheDatabaseClock() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            jdbc.update("UPDATE price_publish_outbox SET status = 'INFLIGHT', attempt_count = 1, "
                    + "locked_at = now() - interval '10 minutes' WHERE id = ?::uuid", id);

            assertThat(enabledDispatcher().recoverStaleInflight()).isEqualTo(1);

            assertThat(jdbc.queryForObject(
                    "SELECT next_attempt_at = updated_at FROM price_publish_outbox WHERE id = ?::uuid",
                    Boolean.class, id)).as("next_attempt_at は回収した事務の now()（updated_at と同じ時計・同じ値）").isTrue();
        }

        @Test
        @DisplayName("租約内の INFLIGHT（送信中かもしれない）には触らない")
        void freshInflightIsLeftAlone() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            jdbc.update("UPDATE price_publish_outbox SET status = 'INFLIGHT', attempt_count = 1, "
                    + "locked_at = now() WHERE id = ?::uuid", id);

            assertThat(enabledDispatcher().recoverStaleInflight()).isZero();
            assertThat(outbox(id).get("status")).isEqualTo("INFLIGHT");
        }

        @Test
        @DisplayName("租約回収の時点で試行上限に達していたら死信へ（crash ループで上限を素通りさせない）")
        void staleInflightAtMaxAttemptsBecomesDeadLetter() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            jdbc.update("UPDATE price_publish_outbox SET status = 'INFLIGHT', attempt_count = 3, "
                    + "locked_at = now() - interval '10 minutes' WHERE id = ?::uuid", id);

            assertThat(enabledDispatcher().recoverStaleInflight()).isEqualTo(1);   // maxAttempts = 3
            assertThat(outbox(id).get("status")).isEqualTo("DEAD_LETTER");
        }

        @Test
        @DisplayName("RECEIPT_ACCEPTED の後続照会 = 同じ生バイトの意図的再送で DELIVERED へ進める")
        void projectionFollowUpRedeliversTheSameBytes() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            PriceOutboxDispatcher d = enabledDispatcher();
            d.dispatchOnce().orElseThrow();   // 金様回執 = projection pending → RECEIPT_ACCEPTED
            assertThat(outbox(id).get("status")).isEqualTo("RECEIPT_ACCEPTED");
            byte[] firstBody = lastBody.get();

            // 自動では再送されない（auto-claim の対象外）
            assertThat(d.dispatchOnce()).isEmpty();

            // 人が意図して後続照会 → 同じバイトが再送される
            d.requestProjectionFollowUp(id, "makoto");
            var outcome = d.dispatchOnce().orElseThrow();

            assertThat(stubCalls.get()).isEqualTo(2);
            assertThat(lastBody.get()).as("再直列化せず、正本の生バイトそのもの").isEqualTo(firstBody);
            assertThat(outcome.outcome()).isEqualTo("RECEIPT_ACCEPTED");
        }

        @Test
        @DisplayName("投影後続照会は RECEIPT_ACCEPTED 以外から撃てない")
        void projectionFollowUpRequiresReceiptAccepted() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            assertThatThrownBy(() -> enabledDispatcher().requestProjectionFollowUp(id, "makoto"))
                    .hasMessageContaining("RECEIPT_ACCEPTED ではない");
        }
    }

    @Nested
    @DisplayName("予約の crash reconciler（Codex 審査 #9）")
    class ReservationCrashReconciler {

        @Autowired com.scrapmetalrecycling.service.PublicationRevisionService revisions;

        private String seedReservation(String status, String ageInterval, long revision) {
            String id = UUID.randomUUID().toString();
            jdbc.update("INSERT INTO publication_revision_reservations "
                            + "(id, revision, status, command_id, preview_id, candidate_id, base_revision, "
                            + " base_checksum, publisher_epoch, actor_operator_id, actor_login_code, actor_role, "
                            + " reserved_at) "
                            + "VALUES (?::uuid, ?, ?, ?, ?::uuid, ?::uuid, 1, ?, 2, 3, 'makoto', 'ADMIN', "
                            + "        now() - ?::interval)",
                    id, revision, status, "cmd-" + id, UUID.randomUUID().toString(),
                    UUID.randomUUID().toString(), "sha256:" + "d".repeat(64), ageInterval);
            return id;
        }

        @Test
        @DisplayName("取り残された RESERVED は理由つきで ABANDONED になり、塞がったヘッドが解放される")
        void staleReservedIsAbandonedAndTheHeadIsFreed() {
            String stale = seedReservation("RESERVED", "1 hour", 55);
            String fresh = seedReservation("RESERVED", "1 minute", 56);
            String consumed = seedReservation("CONSUMED", "2 hours", 54);
            jdbc.update("UPDATE publication_head SET current_status = 'RESERVED', "
                    + "current_revision = 55, updated_at = now() WHERE id = 1");

            int n = revisions.reconcileStaleReservations(java.time.Duration.ofMinutes(15));

            assertThat(n).isEqualTo(1);
            Map<String, Object> abandoned = jdbc.queryForMap(
                    "SELECT status, abandon_reason FROM publication_revision_reservations "
                            + "WHERE id = ?::uuid", stale);
            assertThat(abandoned.get("status")).isEqualTo("ABANDONED");
            assertThat(String.valueOf(abandoned.get("abandon_reason")))
                    .as("説明できない欠番を残さない").contains("crash reconciler");
            // まだ走っているかもしれない新しい予約と、完結済みの予約には触らない
            assertThat(jdbc.queryForObject("SELECT status FROM publication_revision_reservations "
                    + "WHERE id = ?::uuid", String.class, fresh)).isEqualTo("RESERVED");
            assertThat(jdbc.queryForObject("SELECT status FROM publication_revision_reservations "
                    + "WHERE id = ?::uuid", String.class, consumed)).isEqualTo("CONSUMED");
            // ヘッドが解放されている（放置すると以後の preview/confirm が永遠に busy）
            assertThat(jdbc.queryForObject(
                    "SELECT current_status FROM publication_head WHERE id = 1", String.class))
                    .isEqualTo("ABANDONED");

            // 監査可能な欠番として並ぶ
            assertThat(revisions.findAuditGaps())
                    .anySatisfy(r -> assertThat(r.revision()).isEqualTo(55L));
        }
    }

    @Nested
    @DisplayName("STATE と SHADOW（Codex 審査 #4 — 観測の持久化・差異証拠）")
    class StateAndShadow {

        private static final String OBSERVED_SHADOW_EPOCH = "99999999-9999-4999-8999-999999999999";

        /** テスト専用 mapping。本番の対応関係ではない（quote 2 項は NO_INTERNAL_SOURCE 宣言） */
        private void seedConfirmedMapping() {
            String version = "outbox-map-1";
            jdbc.update("INSERT INTO public_price_mapping_versions (mapping_version, status, confirmed_at) "
                    + "VALUES (?, 'CONFIRMED', now())", version);
            Long versionId = jdbc.queryForObject(
                    "SELECT id FROM public_price_mapping_versions WHERE mapping_version = ?",
                    Long.class, version);
            List<Map<String, Object>> items = jdbc.queryForList(
                    "SELECT public_item_id, display_mode FROM public_price_items ORDER BY sort_order");
            List<Long> productIds = jdbc.queryForList(
                    "SELECT id FROM products WHERE unit_price > 0 ORDER BY id LIMIT 20", Long.class);
            int p = 0;
            for (Map<String, Object> it : items) {
                if ("quote".equals(it.get("display_mode"))) {
                    jdbc.update("INSERT INTO public_price_mappings "
                                    + "(mapping_version_id, public_item_id, product_id, selection_rule, note) "
                                    + "VALUES (?, ?::uuid, NULL, 'NO_INTERNAL_SOURCE', 'テスト')",
                            versionId, it.get("public_item_id"));
                } else {
                    jdbc.update("INSERT INTO public_price_mappings "
                                    + "(mapping_version_id, public_item_id, product_id, selection_rule, note) "
                                    + "VALUES (?, ?::uuid, ?, 'SINGLE', 'テスト')",
                            versionId, it.get("public_item_id"), productIds.get(p++));
                }
            }
        }

        private void seedShadowWindow() {
            jdbc.update("INSERT INTO website_active_state_snapshots "
                            + "(event_id, source_mode, publisher_epoch, publication_ready, "
                            + " current_active_revision, current_active_checksum, shadow_accepted, "
                            + " current_shadow_epoch, last_accepted_source_version, observed_at) "
                            + "VALUES (?::uuid, 'web_order_shadow', 2, FALSE, NULL, NULL, TRUE, ?::uuid, 0, now())",
                    UUID.randomUUID().toString(), OBSERVED_SHADOW_EPOCH);
        }

        private com.fasterxml.jackson.databind.node.ObjectNode fixtureAsObject(String name)
                throws IOException {
            return (com.fasterxml.jackson.databind.node.ObjectNode)
                    MAPPER.readTree(bundle.file("fixtures/" + name));
        }

        @Test
        @DisplayName("state 往復: 問い合わせを積む → 応答を検証して観測を持久化 → DELIVERED")
        void stateQueryRoundTripPersistsTheObservation() throws IOException {
            String outboxId = activeStateService.enqueueStateQuery("makoto");
            String eventId = String.valueOf(outbox(outboxId).get("event_id"));

            var response = fixtureAsObject("catalog-state-response-v2.json");
            response.put("eventId", eventId);   // 応答は query の eventId を返す約束
            stubBody.set((response + "\n").getBytes(StandardCharsets.UTF_8));

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("DELIVERED");
            assertThat(outbox(outboxId).get("status")).isEqualTo("DELIVERED");
            Map<String, Object> snap = jdbc.queryForMap(
                    "SELECT * FROM website_active_state_snapshots ORDER BY id DESC LIMIT 1");
            assertThat(snap.get("source_mode")).isEqualTo("web_order_active");
            assertThat(((Number) snap.get("publisher_epoch")).longValue()).isEqualTo(2L);
            assertThat(((Number) snap.get("current_active_revision")).longValue()).isEqualTo(130L);
            assertThat(snap.get("publication_ready")).isEqualTo(Boolean.TRUE);
            // 影子の観測も控えられる（epoch は写すだけ）
            assertThat(jdbc.queryForObject(
                    "SELECT observed_shadow_epoch::text FROM price_shadow_state WHERE id = 1", String.class))
                    .isEqualTo(OBSERVED_SHADOW_EPOCH);
        }

        @Test
        @DisplayName("対の規則を破る state 応答は 200 でも受理せず対帳へ（半端な基線を保存しない）")
        void brokenPairInStateResponseGoesToReconciliation() throws IOException {
            String outboxId = activeStateService.enqueueStateQuery("makoto");
            String eventId = String.valueOf(outbox(outboxId).get("event_id"));

            var response = fixtureAsObject("catalog-state-response-v2.json");
            response.put("eventId", eventId);
            response.put("publicationReady", false);   // ready=false なのに revision/checksum が残る
            stubBody.set((response + "\n").getBytes(StandardCharsets.UTF_8));

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("RECONCILIATION_REQUIRED");
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM website_active_state_snapshots", Integer.class))
                    .as("壊れた観測は保存しない").isZero();
        }

        @Test
        @DisplayName("shadow 往復: 候補を積む → 回執を検証 → 差異証拠が持久化され DELIVERED")
        void shadowRoundTripPersistsDifferenceEvidence() throws IOException {
            seedConfirmedMapping();
            seedShadowWindow();

            var enqueued = shadowService.enqueueShadowCandidate("makoto");
            assertThat(enqueued.sourceVersion()).as("連番は 1 から").isEqualTo(1L);

            var receipt = fixtureAsObject("catalog-shadow-receipt-v2.json");
            receipt.put("eventId", enqueued.eventId());
            receipt.put("candidateId", enqueued.candidateId());
            receipt.put("shadowEpoch", OBSERVED_SHADOW_EPOCH);
            receipt.put("sourceVersion", enqueued.sourceVersion());
            receipt.put("receivedChecksum", enqueued.checksum());
            receipt.put("currentShadowEpoch", OBSERVED_SHADOW_EPOCH);
            receipt.put("lastAcceptedSourceVersion", enqueued.sourceVersion());
            stubBody.set((receipt + "\n").getBytes(StandardCharsets.UTF_8));

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("DELIVERED");
            Map<String, Object> evidence = jdbc.queryForMap(
                    "SELECT * FROM price_shadow_receipts");
            assertThat(((Number) evidence.get("difference_count")).intValue()).isEqualTo(2);
            assertThat(((Number) evidence.get("unexplained_count")).intValue()).isEqualTo(1);
            assertThat((byte[]) evidence.get("raw_receipt"))
                    .as("差異の逐項の正本 = 回執の生バイト").isNotEmpty();
            assertThat(jdbc.queryForObject(
                    "SELECT observed_last_accepted_version FROM price_shadow_state WHERE id = 1",
                    Long.class)).isEqualTo(1L);
            assertThat(jdbc.queryForObject(
                    "SELECT next_source_version FROM price_shadow_state WHERE id = 1",
                    Long.class)).as("連番は跨リセット持続の単調増加").isEqualTo(2L);
        }

        @Test
        @DisplayName("差異件数が合わない shadow 回執は 200 でも対帳へ（証拠の集計を信用しない）")
        void inconsistentDifferenceCountGoesToReconciliation() throws IOException {
            seedConfirmedMapping();
            seedShadowWindow();
            var enqueued = shadowService.enqueueShadowCandidate("makoto");

            var receipt = fixtureAsObject("catalog-shadow-receipt-v2.json");
            receipt.put("eventId", enqueued.eventId());
            receipt.put("candidateId", enqueued.candidateId());
            receipt.put("receivedChecksum", enqueued.checksum());
            receipt.put("sourceVersion", enqueued.sourceVersion());
            receipt.put("differenceCount", 99);   // differences の実数 2 と食い違う
            stubBody.set((receipt + "\n").getBytes(StandardCharsets.UTF_8));

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("RECONCILIATION_REQUIRED");
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM price_shadow_receipts", Integer.class)).isZero();
        }

        @Test
        @DisplayName("官网の shadow epoch を観測できていなければ、生産 shadow は始められない")
        void shadowRequiresAnObservedEpoch() {
            seedConfirmedMapping();
            // 観測を置かない
            assertThatThrownBy(() -> shadowService.enqueueShadowCandidate("makoto"))
                    .hasMessageContaining("観測");
            assertThat(jdbc.queryForObject(
                    "SELECT next_source_version FROM price_shadow_state WHERE id = 1", Long.class))
                    .as("連番も消費しない").isEqualTo(1L);
        }

        @Test
        @DisplayName("shadow の連番は送るたびに増える（跨リセット持続の前提）")
        void shadowSourceVersionIncrements() {
            seedConfirmedMapping();
            seedShadowWindow();
            assertThat(shadowService.enqueueShadowCandidate("makoto").sourceVersion()).isEqualTo(1L);
            assertThat(shadowService.enqueueShadowCandidate("makoto").sourceVersion()).isEqualTo(2L);
        }

        // ══════════ 復審 003 P1-02: 迟到した首份 shadow 回執が current を書き戻さない ══════════

        /** その attempt を Outbox の所有者として立てる（P1-04 の所有権柵に合わせる） */
        private String seedShadowAttempt(String outboxId, String eventId) {
            String attemptId = UUID.randomUUID().toString();
            byte[] rawBody = (byte[]) jdbc.queryForObject(
                    "SELECT raw_body FROM price_publish_outbox WHERE id = ?::uuid", byte[].class, outboxId);
            jdbc.update("INSERT INTO price_publish_delivery_attempts "
                            + "(id, outbox_id, event_id, attempt_no, request_id, raw_body_sha256, "
                            + " signature_timestamp, key_id) "
                            + "VALUES (?::uuid, ?::uuid, ?::uuid, 1, ?, ?, ?, 'web-order-primary')",
                    attemptId, outboxId, eventId, "req-" + eventId,
                    com.scrapmetalrecycling.util.Sha256.hex(rawBody),
                    OffsetDateTime.now().toEpochSecond());
            jdbc.update("UPDATE price_publish_outbox SET current_attempt_id = ?::uuid WHERE id = ?::uuid",
                    attemptId, outboxId);
            return attemptId;
        }

        private void setActiveShadowEpoch(String epoch) {
            jdbc.update("INSERT INTO website_active_state_snapshots "
                            + "(event_id, source_mode, publisher_epoch, publication_ready, "
                            + " current_active_revision, current_active_checksum, shadow_accepted, "
                            + " current_shadow_epoch, last_accepted_source_version, observed_at) "
                            + "VALUES (?::uuid, 'web_order_shadow', 2, FALSE, NULL, NULL, TRUE, ?::uuid, 0, now())",
                    UUID.randomUUID().toString(), epoch);
        }

        @Test
        @DisplayName("【本丸】A(旧epoch)が遅延・B(新epoch)が先に current になった後、"
                + "A の首份回執が迟到しても current は B のまま")
        void lateFirstReceiptFromOldEpochDoesNotRollBackCurrent() throws IOException {
            seedConfirmedMapping();
            String epochA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
            String epochB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

            // ① epoch A の下で候補 A を作る（官网が A を受理した時点の状態を模す）
            setActiveShadowEpoch(epochA);
            var a = shadowService.enqueueShadowCandidate("makoto");

            // ② 官网が epoch B へ輪替。こちらの観測もそれに追従（次の候補作成に使われる）
            setActiveShadowEpoch(epochB);
            var b = shadowService.enqueueShadowCandidate("makoto");

            OffsetDateTime tEarlyOnWebsite = OffsetDateTime.parse("2030-01-01T00:00:00+09:00");   // A の応答時刻（サーバ側で先に作られた）
            OffsetDateTime tLaterOnWebsite = OffsetDateTime.parse("2030-01-01T00:05:00+09:00");   // B の応答時刻（あとから作られた）

            // ③ B を先に処理する（B の回執が先に届く、という順序を再現）
            var receiptB = fixtureAsObject("catalog-shadow-receipt-v2.json");
            receiptB.put("eventId", b.eventId());
            receiptB.put("candidateId", b.candidateId());
            receiptB.put("shadowEpoch", epochB);
            receiptB.put("sourceVersion", b.sourceVersion());
            receiptB.put("receivedChecksum", b.checksum());
            receiptB.put("currentShadowEpoch", epochB);
            receiptB.put("lastAcceptedSourceVersion", b.sourceVersion());
            receiptB.put("firstReceivedAt", tLaterOnWebsite.toString());
            receiptB.put("respondedAt", tLaterOnWebsite.toString());
            String attemptB = seedShadowAttempt(b.outboxId(), b.eventId());
            var outcomeB = receiptService.acceptShadow(b.outboxId(), attemptB,
                    receiptB.toString().getBytes(StandardCharsets.UTF_8));
            assertThat(outcomeB.publicationStatus()).as("B は正常に受理される").isEqualTo("DELIVERED");

            assertThat(jdbc.queryForObject(
                    "SELECT observed_shadow_epoch::text FROM price_shadow_state WHERE id = 1", String.class))
                    .as("前提: current は B").isEqualTo(epochB);

            // ④ A の首份回執が迟到して届く（A にとってはこれが初めての応答＝replay ではない）
            var receiptA = fixtureAsObject("catalog-shadow-receipt-v2.json");
            receiptA.put("eventId", a.eventId());
            receiptA.put("candidateId", a.candidateId());
            receiptA.put("shadowEpoch", epochA);
            receiptA.put("sourceVersion", a.sourceVersion());
            receiptA.put("receivedChecksum", a.checksum());
            receiptA.put("currentShadowEpoch", epochA);          // 官网がこれを作った時点では A が current だった
            receiptA.put("lastAcceptedSourceVersion", a.sourceVersion());
            receiptA.put("firstReceivedAt", tEarlyOnWebsite.toString());
            receiptA.put("respondedAt", tEarlyOnWebsite.toString());   // ただし作られた時刻は B より前
            String attemptA = seedShadowAttempt(a.outboxId(), a.eventId());
            var outcomeA = receiptService.acceptShadow(a.outboxId(), attemptA,
                    receiptA.toString().getBytes(StandardCharsets.UTF_8));

            // A 自体は正当な回執として受理してよい（対帳に落とす必要はない）—— 動いてはいけないのは基線
            assertThat(outcomeA.publicationStatus()).as("A 自体は受理される（対帳ではない）")
                    .isEqualTo("DELIVERED");

            assertThat(jdbc.queryForObject(
                            "SELECT observed_shadow_epoch::text FROM price_shadow_state WHERE id = 1", String.class))
                    .as("【本丸】迟到した A が current を書き戻していない").isEqualTo(epochB);
            assertThat(jdbc.queryForObject(
                    "SELECT observed_last_accepted_version FROM price_shadow_state WHERE id = 1", Long.class))
                    .isEqualTo(b.sourceVersion());
        }

        @Test
        @DisplayName("同じ respondedAt が先着していれば、後から来た同 respondedAt の回執では上書きしない")
        void equalRespondedAtDoesNotAdvance() throws IOException {
            seedConfirmedMapping();
            String epoch = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
            setActiveShadowEpoch(epoch);
            var first = shadowService.enqueueShadowCandidate("makoto");
            setActiveShadowEpoch(epoch);
            var second = shadowService.enqueueShadowCandidate("makoto");

            OffsetDateTime sameTime = OffsetDateTime.parse("2030-01-01T00:00:00+09:00");

            var r1 = fixtureAsObject("catalog-shadow-receipt-v2.json");
            r1.put("eventId", first.eventId());
            r1.put("candidateId", first.candidateId());
            r1.put("shadowEpoch", epoch);
            r1.put("sourceVersion", first.sourceVersion());
            r1.put("receivedChecksum", first.checksum());
            r1.put("currentShadowEpoch", epoch);
            r1.put("lastAcceptedSourceVersion", second.sourceVersion());   // 官网はすでに 2 件目まで見ている
            r1.put("firstReceivedAt", sameTime.toString());
            r1.put("respondedAt", sameTime.toString());
            receiptService.acceptShadow(first.outboxId(), seedShadowAttempt(first.outboxId(), first.eventId()),
                    r1.toString().getBytes(StandardCharsets.UTF_8));

            var r2 = fixtureAsObject("catalog-shadow-receipt-v2.json");
            r2.put("eventId", second.eventId());
            r2.put("candidateId", second.candidateId());
            r2.put("shadowEpoch", epoch);
            r2.put("sourceVersion", second.sourceVersion());
            r2.put("receivedChecksum", second.checksum());
            r2.put("currentShadowEpoch", epoch);
            r2.put("lastAcceptedSourceVersion", first.sourceVersion());   // わざと古い版を報告する壊れた応答
            r2.put("firstReceivedAt", sameTime.toString());
            r2.put("respondedAt", sameTime.toString());   // ちょうど同じ respondedAt（境界値）
            receiptService.acceptShadow(second.outboxId(), seedShadowAttempt(second.outboxId(), second.eventId()),
                    r2.toString().getBytes(StandardCharsets.UTF_8));

            // 厳密な "<" 判定なので、完全に同じ respondedAt の 2 通目は「進める」条件に入らない
            // ——「新しいと証明できないものは進めない」という安全側の選択。
            // 結果は 1 通目（first、lastAcceptedSourceVersion=2）で確定したまま。
            assertThat(jdbc.queryForObject(
                    "SELECT observed_last_accepted_version FROM price_shadow_state WHERE id = 1", Long.class))
                    .as("完全同着の respondedAt では 2 通目が古い値を報告しても上書きしない")
                    .isEqualTo(second.sourceVersion());
        }
    }

    // ══════════ 裁定 2026-08-15 ③（P1）: 乱序の順列（実 PostgreSQL・決定的） ══════════

    @Nested
    @DisplayName("attempt 乱序の順列（裁定③ — 旧 attempt は新 attempt の何も変えない）")
    class OutOfOrderPermutations {

        /** A の HTTP が in-flight の間に「lease 回収 → B が引き継いで完遂」を注入する */
        private void takeoverWhileInFlight(String outboxId, String newStatus,
                                           OffsetDateTime nextAttemptAt, int attemptCount) {
            stubHook.set(() -> {
                String attemptB = UUID.randomUUID().toString();
                jdbc.update("INSERT INTO price_publish_delivery_attempts "
                                + "(id, outbox_id, event_id, attempt_no, request_id, raw_body_sha256, "
                                + " signature_timestamp, key_id, completed_at, outcome) "
                                + "SELECT ?::uuid, id, event_id, ?, 'req-takeover', raw_body_sha256, "
                                + "       0, 'web-order-primary', now(), 'RECEIPT_ACCEPTED' "
                                + "  FROM price_publish_outbox WHERE id = ?::uuid",
                        attemptB, attemptCount, outboxId);
                jdbc.update("UPDATE price_publish_outbox SET status = ?, current_attempt_id = ?::uuid, "
                                + "next_attempt_at = ?, attempt_count = ?, updated_at = now() "
                                + "WHERE id = ?::uuid",
                        newStatus, attemptB, nextAttemptAt, attemptCount, outboxId);
            });
        }

        private Map<String, Object> outboxRow(String id) {
            return jdbc.queryForMap("SELECT * FROM price_publish_outbox WHERE id = ?::uuid", id);
        }

        @Test
        @DisplayName("【双成功】B が DELIVERED にした後、A の 200 が遅れて届く → 何も動かない")
        void doubleSuccessOutOfOrder() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            takeoverWhileInFlight(id, "DELIVERED", null, 2);
            stubStatus.set(200);   // A には正当な回執が返る

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("LATE_IGNORED");
            Map<String, Object> row = outboxRow(id);
            assertThat(row.get("status")).as("B の終態").isEqualTo("DELIVERED");
            assertThat(row.get("next_attempt_at")).as("再送は予定されない").isNull();
            assertThat(((Number) row.get("attempt_count")).intValue())
                    .as("attempt_count は B のまま").isEqualTo(2);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_receipts",
                    Integer.class)).as("A の回執で receipt を作らない").isZero();
        }

        @Test
        @DisplayName("【成功後の遅延失敗】B が DELIVERED にした後、A の 503 が遅れて届く → 降格しない")
        void lateFailureAfterSuccess() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            takeoverWhileInFlight(id, "DELIVERED", null, 2);
            stubContractError(503, "catalog_publication_failed", true, false, eventIdOf(id));

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("LATE_IGNORED");
            Map<String, Object> row = outboxRow(id);
            assertThat(row.get("status")).isEqualTo("DELIVERED");
            assertThat(row.get("next_attempt_at")).as("退避も積まれない").isNull();
        }

        @Test
        @DisplayName("【双失敗】B が FAILED + 再送予定にした後、A の 503 が遅れて届く → B の予定を動かさない")
        void doubleFailureOutOfOrder() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            OffsetDateTime plannedByB = OffsetDateTime.now().plusMinutes(30)
                    .truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
            takeoverWhileInFlight(id, "FAILED", plannedByB, 3);
            stubContractError(503, "catalog_publication_failed", true, false, eventIdOf(id));

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("LATE_IGNORED");
            Map<String, Object> row = outboxRow(id);
            assertThat(row.get("status")).isEqualTo("FAILED");
            assertThat(((Number) row.get("attempt_count")).intValue())
                    .as("死信への歩み（attempt_count）を進めない").isEqualTo(3);
            assertThat(com.scrapmetalrecycling.util.SqlValues.ts(row.get("next_attempt_at")))
                    .as("B が積んだ再送時刻のまま").isEqualTo(plannedByB);
        }

        @Test
        @DisplayName("【失敗後の遅延成功】B が FAILED にした後、A の 200 が遅れて届く → 成功として扱わない")
        void lateSuccessAfterFailure() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            OffsetDateTime plannedByB = OffsetDateTime.now().plusMinutes(10)
                    .truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
            takeoverWhileInFlight(id, "FAILED", plannedByB, 2);
            stubStatus.set(200);

            var outcome = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(outcome.outcome()).isEqualTo("LATE_IGNORED");
            Map<String, Object> row = outboxRow(id);
            assertThat(row.get("status")).as("B の判断（再送待ち）が生きる").isEqualTo("FAILED");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_receipts",
                    Integer.class)).isZero();
        }

        @Test
        @DisplayName("遅れた attempt には LATE_IGNORED と superseded_at が残る（監査は消えない）")
        void lateAttemptLeavesAuditTrail() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));
            takeoverWhileInFlight(id, "DELIVERED", null, 2);
            stubStatus.set(200);

            enabledDispatcher().dispatchOnce().orElseThrow();

            Map<String, Object> late = jdbc.queryForMap(
                    "SELECT outcome, superseded_at FROM price_publish_delivery_attempts "
                            + "WHERE outbox_id = ?::uuid AND attempt_no = 1", id);
            assertThat(late.get("outcome")).isEqualTo("LATE_IGNORED");
            assertThat(late.get("superseded_at")).isNotNull();
        }

        /**
         * 【復審003 P2-05】上の 5 本は B の引き継ぎを直接 SQL の INSERT/UPDATE で作っていた
         * ——「A が古い ownership token を無視される」ことは示すが、「B 自身の lease 回収・
         * 第二次 claim・HTTP・receipt が本物」であることは示さない。ここでは A の HTTP が
         * in-flight の間に、hook の中で<b>本物の</b> {@code recoverStaleInflight()} と
         * {@code dispatchOnce()} を呼ぶ —— B の attempt 行も receipt も、SQL 注入ではなく
         * B 自身の実行によって作られる。
         */
        @Test
        @DisplayName("【復審003 P2-05】B の引き継ぎは本物の第二次 claim・HTTP・receipt を経由する（SQL 注入ではない）")
        void takeoverIsARealSecondClaimNotSqlInjection() throws IOException {
            String id = seedOutbox(OffsetDateTime.now().minusMinutes(1));

            // lease=0 の別インスタンス。A 自身の claim（enabledDispatcher() の lease=300s）は
            // 変えない —— A の HTTP が in-flight の間、A の locked_at はまだ「今」なので、
            // takeover 役だけ「即座に租約切れ扱いにする」設定でないと拾えない。
            String secret = "test-internal-catalog-secret-at-least-32-characters";
            CatalogPublisher takeoverPublisher = new CatalogPublisher(
                    true, "http://127.0.0.1:" + stub.getAddress().getPort(),
                    "web-order-primary", secret, "127.0.0.1,localhost", 5);
            PriceOutboxDispatcher takeoverDispatcher = new PriceOutboxDispatcher(jdbc, takeoverPublisher,
                    receiptService, new CatalogErrorValidator(), txManager, 3, 1, 4, 0);

            AtomicReference<String> attemptA = new AtomicReference<>();
            AtomicReference<String> attemptB = new AtomicReference<>();
            AtomicReference<String> outcomeB = new AtomicReference<>();
            AtomicReference<Integer> recoveredCount = new AtomicReference<>();
            stubHook.set(() -> {
                attemptA.set(jdbc.queryForObject(
                        "SELECT current_attempt_id::text FROM price_publish_outbox WHERE id = ?::uuid",
                        String.class, id));
                recoveredCount.set(takeoverDispatcher.recoverStaleInflight());
                takeoverDispatcher.dispatchOnce().ifPresent(o -> outcomeB.set(o.outcome()));
                attemptB.set(jdbc.queryForObject(
                        "SELECT current_attempt_id::text FROM price_publish_outbox WHERE id = ?::uuid",
                        String.class, id));
            });
            stubStatus.set(200);

            var outcomeA = enabledDispatcher().dispatchOnce().orElseThrow();

            assertThat(recoveredCount.get()).as("A の lease を本物の recoverStaleInflight() が回収した").isEqualTo(1);
            assertThat(outcomeB.get()).as("B 自身の本物の dispatchOnce() が成功した").isEqualTo("RECEIPT_ACCEPTED");
            assertThat(attemptB.get()).as("B は本物の第二次 claim で新しい attemptId を得た")
                    .isNotNull().isNotEqualTo(attemptA.get());
            assertThat(jdbc.queryForObject(
                    "SELECT current_attempt_id::text FROM price_publish_outbox WHERE id = ?::uuid",
                    String.class, id)).as("最終的な所有者は B").isEqualTo(attemptB.get());
            assertThat(outcomeA.outcome()).as("A は所有権を失ったので LATE_IGNORED").isEqualTo("LATE_IGNORED");
            assertThat(jdbc.queryForObject(
                    "SELECT outcome FROM price_publish_delivery_attempts WHERE id = ?::uuid",
                    String.class, attemptA.get())).isEqualTo("LATE_IGNORED");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_receipts", Integer.class))
                    .as("receipt は B の本物の第二次 claim が作った 1 件だけ").isEqualTo(1);
            assertThat(jdbc.queryForObject(
                    "SELECT outcome FROM price_publish_delivery_attempts WHERE id = ?::uuid",
                    String.class, attemptB.get())).isEqualTo("RECEIPT_ACCEPTED");
        }
    }
}
