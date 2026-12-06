package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.service.CatalogReceiptValidator;
import com.scrapmetalrecycling.service.PriceReceiptService;
import com.scrapmetalrecycling.util.CatalogContractBundle;
import com.scrapmetalrecycling.util.Sha256;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.IOException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 回執の受理と対帳（契約 PPS-DEC-009 / canonicalization.md §6 / semantic-validation.md §3）。
 *
 * <h2>一番間違えやすいところ</h2>
 * <p>初回の HTTP 応答が失われると、<b>こちらに回執はまだ無い</b>。同じバイトで再送すると
 * 官网は {@code idempotent_replay=true} を返す。契約はこれを<b>受理せよ</b>と定める ——
 * 「本地已有 receipt」を条件にしてはいけない。条件は
 * 「その凍結 request の attempt が既に持続化されている」こと。</p>
 *
 * <p>逆に attempt が 1 つも無いのに replay 回執が来たら、送っていないものへの応答なので
 * 異常 200 として対帳へ回す。この 2 つを取り違えると、
 * 「正当な再送を拒む」か「送っていない発布を成功扱いにする」のどちらかになる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 回執の厳格検証と対帳（実 DB）")
class PriceReceiptIntegrationTest {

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
    @Autowired PriceReceiptService receipts;
    @Autowired CatalogReceiptValidator validator;

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private final CatalogContractBundle bundle = CatalogContractBundle.load();

    private String outboxId;
    private String publicationId;
    private String eventId;

    @BeforeEach
    void seed() throws IOException {
        jdbc.update("DELETE FROM price_publish_receipts");
        jdbc.update("DELETE FROM price_publish_error_receipts");
        jdbc.update("DELETE FROM price_publish_delivery_attempts");
        jdbc.update("DELETE FROM price_publish_outbox");
        jdbc.update("DELETE FROM public_price_publications");
        jdbc.update("DELETE FROM publication_revision_reservations");
        jdbc.update("UPDATE publication_head SET current_event_id = NULL, current_status = NULL WHERE id = 1");

        byte[] raw = bundle.file("fixtures/catalog-publication-v2.json");
        JsonNode g = MAPPER.readTree(raw);
        eventId = g.path("eventId").asText();
        String candidateId = g.path("candidateId").asText();
        long revision = g.path("revision").asLong();
        long base = g.path("baseRevision").asLong();
        String suffix = UUID.randomUUID().toString();

        String reservationId = UUID.randomUUID().toString();
        String previewId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO publication_revision_reservations "
                        + "(id, revision, status, command_id, preview_id, candidate_id, base_revision, "
                        + " base_checksum, publisher_epoch, actor_operator_id, actor_login_code, actor_role) "
                        + "VALUES (?::uuid, ?, 'CONSUMED', ?, ?::uuid, ?::uuid, ?, ?, ?, 3, 'makoto', 'ADMIN')",
                reservationId, revision, "cmd-" + suffix, previewId, candidateId, base,
                g.path("baseChecksum").asText(), g.path("publisherEpoch").asLong());

        publicationId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO public_price_publications "
                        + "(id, event_id, candidate_id, revision, base_revision, base_checksum, publisher_epoch, "
                        + " origin, mapping_version, effective_at, published_at, checksum, status, reason, "
                        + " command_id, preview_id, reservation_id, actor_operator_id, actor_login_code, "
                        + " actor_role, actor_capabilities) "
                        + "VALUES (?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, "
                        + "        'DELIVERY_PENDING', 'テスト', ?, ?::uuid, ?::uuid, 3, 'makoto', "
                        + "        'ADMIN', 'PRICE_PUBLISH')",
                publicationId, eventId, candidateId, revision, base, g.path("baseChecksum").asText(),
                g.path("publisherEpoch").asLong(), g.path("origin").asText(),
                g.path("mappingVersion").asText(),
                OffsetDateTime.parse(g.path("effectiveAt").asText()),
                OffsetDateTime.parse(g.path("publishedAt").asText()),
                g.path("checksum").asText(), "cmd-" + suffix, previewId, reservationId);

        outboxId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO price_publish_outbox "
                        + "(id, publication_id, event_id, candidate_id, endpoint, raw_body, raw_body_sha256, "
                        + " checksum, revision, available_at, status, attempt_count) "
                        + "VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 'PUBLICATION', ?, ?, ?, ?, now(), "
                        + "        'INFLIGHT', 1)",
                outboxId, publicationId, eventId, candidateId, raw,
                Sha256.hex(raw), g.path("checksum").asText(), revision);

        jdbc.update("UPDATE publication_head SET current_event_id = ?::uuid, "
                + "current_status = 'DELIVERY_PENDING', current_revision = ? WHERE id = 1", eventId, revision);
    }

    // ---------------------------------------------------------------- 補助

    /** 送信前の attempt を 1 件書く（dispatcher がやることの再現） */
    private String seedAttempt(int attemptNo) {
        String attemptId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO price_publish_delivery_attempts "
                        + "(id, outbox_id, event_id, attempt_no, request_id, raw_body_sha256, "
                        + " signature_timestamp, key_id) "
                        + "VALUES (?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, 'web-order-primary')",
                attemptId, outboxId, eventId, attemptNo, "req-" + eventId + "-" + attemptNo,
                jdbc.queryForObject("SELECT raw_body_sha256 FROM price_publish_outbox WHERE id = ?::uuid",
                        String.class, outboxId),
                OffsetDateTime.now().toEpochSecond());
        // dispatcher は claim と同時に所有権を立てる。テストでも同じ形にする（復審 002 P1-04）
        jdbc.update("UPDATE price_publish_outbox SET current_attempt_id = ?::uuid WHERE id = ?::uuid",
                attemptId, outboxId);
        return attemptId;
    }

    private ObjectNode goldenReceipt() throws IOException {
        return (ObjectNode) MAPPER.readTree(bundle.file("fixtures/catalog-publication-receipt-v2.json"));
    }

    private byte[] bytes(JsonNode node) {
        try {
            return MAPPER.writeValueAsBytes(node);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private String publicationStatus() {
        return jdbc.queryForObject("SELECT status FROM public_price_publications WHERE id = ?::uuid",
                String.class, publicationId);
    }

    private String headStatus() {
        return jdbc.queryForObject("SELECT current_status FROM publication_head WHERE id = 1", String.class);
    }

    // ================================================================

    @Nested
    @DisplayName("schema と回執内部の意味論")
    class ShapeAndSemantics {

        @Test
        @DisplayName("必須項目の写しが vendor した schema の required と一致している（schema が事実源）")
        void requiredFieldsMatchTheVendoredSchema() {
            assertThat(CatalogReceiptValidator.REQUIRED_FIELDS)
                    .containsExactlyInAnyOrderElementsOf(validator.requiredFieldsFromVendoredSchema());
        }

        @Test
        @DisplayName("契約の金様回執はそのまま通る")
        void goldenReceiptPasses() throws IOException {
            var parsed = validator.parseAndValidate(bundle.file("fixtures/catalog-publication-receipt-v2.json"));
            assertThat(parsed.eventId()).isEqualTo(eventId);
            assertThat(parsed.activation()).isEqualTo("activated");
            assertThat(parsed.idempotentReplay()).isFalse();
            assertThat(parsed.projectionStatus()).isEqualTo("pending");
        }

        @Test
        @DisplayName("必須項目が 1 つ欠けたら通さない")
        void missingRequiredFieldIsRejected() throws IOException {
            for (String field : List.of("receiptId", "appliedChecksum", "publicProjection", "firstReceivedAt")) {
                ObjectNode r = goldenReceipt();
                r.remove(field);
                assertThatThrownBy(() -> validator.parseAndValidate(bytes(r)))
                        .as("欠落: " + field)
                        .isInstanceOf(CatalogReceiptValidator.ReceiptInvalidException.class)
                        .hasMessageContaining(field);
            }
        }

        @Test
        @DisplayName("activation と idempotentReplay の食い違いは通さない")
        void activationAndReplayFlagMustAgree() throws IOException {
            ObjectNode a = goldenReceipt();
            a.put("idempotentReplay", true);           // activation は activated のまま
            assertThatThrownBy(() -> validator.parseAndValidate(bytes(a)))
                    .hasMessageContaining("activated なのに idempotentReplay=true");

            ObjectNode b = goldenReceipt();
            b.put("activation", "idempotent_replay");  // フラグは false のまま
            assertThatThrownBy(() -> validator.parseAndValidate(bytes(b)))
                    .hasMessageContaining("idempotent_replay なのに idempotentReplay=false");
        }

        @Test
        @DisplayName("receivedRevision != appliedRevision は通さない")
        void receivedAndAppliedRevisionMustMatch() throws IOException {
            ObjectNode r = goldenReceipt();
            r.put("appliedRevision", 131);
            assertThatThrownBy(() -> validator.parseAndValidate(bytes(r)))
                    .hasMessageContaining("appliedRevision");
        }

        @Test
        @DisplayName("currentActiveRevision が appliedRevision より小さいのは通さない")
        void currentActiveCannotBeBehindApplied() throws IOException {
            ObjectNode r = goldenReceipt();
            r.put("currentActiveRevision", 129);
            assertThatThrownBy(() -> validator.parseAndValidate(bytes(r)))
                    .hasMessageContaining("より小さい");
        }

        @Test
        @DisplayName("firstReceivedAt が respondedAt より後なのは通さない")
        void firstReceivedAtCannotBeAfterRespondedAt() throws IOException {
            ObjectNode r = goldenReceipt();
            r.put("firstReceivedAt", "2030-01-03T08:00:00+09:00");
            assertThatThrownBy(() -> validator.parseAndValidate(bytes(r)))
                    .hasMessageContaining("firstReceivedAt");
        }

        @Test
        @DisplayName("dataCommitStatus が committed 以外、accepted が false は通さない")
        void constantsAreEnforced() throws IOException {
            ObjectNode a = goldenReceipt();
            a.put("dataCommitStatus", "pending");
            assertThatThrownBy(() -> validator.parseAndValidate(bytes(a)))
                    .hasMessageContaining("dataCommitStatus");

            ObjectNode b = goldenReceipt();
            b.put("accepted", false);
            assertThatThrownBy(() -> validator.parseAndValidate(bytes(b)))
                    .hasMessageContaining("accepted");
        }

        @Test
        @DisplayName("【復審 003 P1-03】root に契約外の鍵が混ざっていたら通さない")
        void extraRootFieldIsRejected() throws IOException {
            ObjectNode r = goldenReceipt();
            r.put("debugNote", "extra");
            assertThatThrownBy(() -> validator.parseAndValidate(bytes(r)))
                    .hasMessageContaining("契約外の項目");
        }

        @Test
        @DisplayName("【復審 003 P1-03】publicProjection に契約外の鍵が混ざっていたら通さない")
        void extraProjectionFieldIsRejected() throws IOException {
            ObjectNode r = goldenReceipt();
            ((ObjectNode) r.get("publicProjection")).put("extra", "x");
            assertThatThrownBy(() -> validator.parseAndValidate(bytes(r)))
                    .hasMessageContaining("publicProjection")
                    .hasMessageContaining("契約外の項目");
        }
    }

    @Nested
    @DisplayName("凍結 request との関連づけ")
    class Association {

        @Test
        @DisplayName("projection が ready なら DELIVERED（ヘッドが解放される）")
        void readyProjectionMeansDelivered() throws IOException {
            String attemptId = seedAttempt(1);
            ObjectNode r = goldenReceipt();
            ((ObjectNode) r.get("publicProjection")).put("status", "ready");

            var outcome = receipts.accept(outboxId, attemptId, bytes(r));

            assertThat(outcome.isDelivered()).isTrue();
            assertThat(publicationStatus()).isEqualTo("DELIVERED");
            assertThat(headStatus()).as("DELIVERED でヘッドが解放される").isEqualTo("DELIVERED");
        }

        @Test
        @DisplayName("projection が pending なら RECEIPT_ACCEPTED のまま（ヘッドは塞がったまま）")
        void pendingProjectionStaysAccepted() throws IOException {
            String attemptId = seedAttempt(1);

            var outcome = receipts.accept(outboxId, attemptId,
                    bundle.file("fixtures/catalog-publication-receipt-v2.json"));

            assertThat(outcome.publicationStatus()).isEqualTo("RECEIPT_ACCEPTED");
            assertThat(headStatus()).as("まだ次へ進ませない").isEqualTo("RECEIPT_ACCEPTED");
        }

        @Test
        @DisplayName("projection が dead_letter なら人手回復（ヘッドは解放しない）")
        void deadLetterProjectionNeedsManualRecovery() throws IOException {
            String attemptId = seedAttempt(1);
            ObjectNode r = goldenReceipt();
            ((ObjectNode) r.get("publicProjection")).put("status", "dead_letter");

            var outcome = receipts.accept(outboxId, attemptId, bytes(r));

            assertThat(outcome.publicationStatus()).isEqualTo("RECEIPT_ACCEPTED");
            assertThat(outcome.note()).contains("dead_letter");
            assertThat(headStatus()).isNotEqualTo("DELIVERED");
        }

        @Test
        @DisplayName("event / checksum / revision が凍結 request と違えば対帳へ")
        void mismatchedAssociationGoesToReconciliation() throws IOException {
            String attemptId = seedAttempt(1);
            ObjectNode r = goldenReceipt();
            r.put("appliedChecksum", "sha256:" + "9".repeat(64));

            var outcome = receipts.accept(outboxId, attemptId, bytes(r));

            assertThat(outcome.needsReconciliation()).isTrue();
            assertThat(outcome.note()).contains("appliedChecksum");
            assertThat(publicationStatus()).isEqualTo("RECONCILIATION_REQUIRED");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_receipts", Integer.class))
                    .as("受理していないのに回執行を作らない").isZero();
        }
    }

    @Nested
    @DisplayName("応答喪失後の replay（契約が名指しで要求している挙動）")
    class LostResponseReplay {

        @Test
        @DisplayName("本地に回執が無くても、attempt が在れば replay 回執を初回として受理する")
        void replayIsAcceptedWhenAPriorAttemptExists() throws IOException {
            // 1 回目: 送ったが応答が失われた（attempt だけ在る）
            seedAttempt(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_receipts", Integer.class))
                    .as("この時点では回執が無い").isZero();

            // 2 回目: 同じバイトで再送 → 官网は replay を返す
            String secondAttempt = seedAttempt(2);
            ObjectNode r = goldenReceipt();
            r.put("activation", "idempotent_replay");
            r.put("idempotentReplay", true);

            var outcome = receipts.accept(outboxId, secondAttempt, bytes(r));

            assertThat(outcome.needsReconciliation())
                    .as("「本地に receipt が無い」を理由に拒んではいけない").isFalse();
            assertThat(outcome.publicationStatus()).isEqualTo("RECEIPT_ACCEPTED");
            assertThat(jdbc.queryForObject(
                    "SELECT idempotent_replay FROM price_publish_receipts WHERE event_id = ?::uuid",
                    Boolean.class, eventId)).isTrue();
        }

        @Test
        @DisplayName("attempt が 1 件も無いのに replay 回執が来たら異常 200 → 対帳")
        void replayWithoutAnyAttemptIsRejected() throws IOException {
            // attempt を作らない = この凍結 request を送った証拠が無い
            ObjectNode r = goldenReceipt();
            r.put("activation", "idempotent_replay");
            r.put("idempotentReplay", true);

            var outcome = receipts.accept(outboxId, null, bytes(r));

            assertThat(outcome.needsReconciliation()).isTrue();
            assertThat(outcome.note()).contains("束縛されていない");
            assertThat(publicationStatus()).isEqualTo("RECONCILIATION_REQUIRED");
        }

        @Test
        @DisplayName("再送で変わってよいのは respondedAt / current active / projection 状態だけ")
        void replayOnlyUpdatesTheVolatileFields() throws IOException {
            String first = seedAttempt(1);
            receipts.accept(outboxId, first, bundle.file("fixtures/catalog-publication-receipt-v2.json"));
            Map<String, Object> before = jdbc.queryForMap(
                    "SELECT * FROM price_publish_receipts WHERE event_id = ?::uuid", eventId);

            String second = seedAttempt(2);
            ObjectNode r = goldenReceipt();
            r.put("activation", "idempotent_replay");
            r.put("idempotentReplay", true);
            r.put("respondedAt", "2030-01-02T09:00:00+09:00");
            r.put("currentActiveRevision", 131);
            r.put("currentActiveChecksum", "sha256:" + "d".repeat(64));
            ((ObjectNode) r.get("publicProjection")).put("status", "ready");

            var outcome = receipts.accept(outboxId, second, bytes(r));

            Map<String, Object> after = jdbc.queryForMap(
                    "SELECT * FROM price_publish_receipts WHERE event_id = ?::uuid", eventId);
            assertThat(outcome.isDelivered()).isTrue();
            assertThat(after.get("receipt_id")).as("receiptId は不変").isEqualTo(before.get("receipt_id"));
            assertThat(after.get("first_received_at")).as("firstReceivedAt は不変")
                    .isEqualTo(before.get("first_received_at"));
            assertThat(after.get("projection_job_id")).as("projection jobId は不変")
                    .isEqualTo(before.get("projection_job_id"));
            assertThat(after.get("projection_status")).as("投影状態は前進してよい").isEqualTo("ready");
            assertThat(after.get("current_active_revision")).isEqualTo(131L);
        }

        @Test
        @DisplayName("【復審 003 P1-03】再送で firstReceivedAt が変わったら異常 200 → 対帳"
                + "（初めて受け取った時刻は書き換えられない）")
        void replayChangingFirstReceivedAtIsAnomalous() throws IOException {
            String first = seedAttempt(1);
            receipts.accept(outboxId, first, bundle.file("fixtures/catalog-publication-receipt-v2.json"));

            String second = seedAttempt(2);
            ObjectNode r = goldenReceipt();
            r.put("activation", "idempotent_replay");
            r.put("idempotentReplay", true);
            r.put("firstReceivedAt", "2030-01-02T07:00:00+09:00");   // 1 回目と違う時刻

            var outcome = receipts.accept(outboxId, second, bytes(r));

            assertThat(outcome.needsReconciliation()).isTrue();
            assertThat(outcome.note()).contains("firstReceivedAt");
            assertThat(publicationStatus()).isEqualTo("RECONCILIATION_REQUIRED");
        }

        @Test
        @DisplayName("再送で安定すべき項目（receiptId / projection jobId）が変わったら異常 200 → 対帳")
        void replayChangingStableFieldsIsAnomalous() throws IOException {
            String first = seedAttempt(1);
            receipts.accept(outboxId, first, bundle.file("fixtures/catalog-publication-receipt-v2.json"));

            String second = seedAttempt(2);
            ObjectNode r = goldenReceipt();
            r.put("activation", "idempotent_replay");
            r.put("idempotentReplay", true);
            r.put("receiptId", UUID.randomUUID().toString());   // 変わってはいけない

            var outcome = receipts.accept(outboxId, second, bytes(r));

            assertThat(outcome.needsReconciliation()).isTrue();
            assertThat(outcome.note()).contains("receiptId");
            assertThat(publicationStatus()).isEqualTo("RECONCILIATION_REQUIRED");
        }
    }

    // ══════════ Codex 復審 P1-03: 回執を<b>この凍結 request</b>に束縛する ══════════

    @Nested
    @DisplayName("回執の束縛（復審 P1-03 — 「その event に何か送った」では足りない）")
    class AttemptBinding {

        /** 別の outbox（別 event・別バイト）とその attempt を 1 組作る */
        private String seedForeignAttempt() throws IOException {
            String foreignOutbox = UUID.randomUUID().toString();
            String foreignEvent = UUID.randomUUID().toString();
            byte[] other = ("{\"unrelated\":\"" + foreignEvent + "\"}").getBytes(java.nio.charset.StandardCharsets.UTF_8);
            jdbc.update("INSERT INTO price_publish_outbox "
                            + "(id, event_id, endpoint, raw_body, raw_body_sha256, available_at, status) "
                            + "VALUES (?::uuid, ?::uuid, 'PUBLICATION', ?, ?, now(), 'INFLIGHT')",
                    foreignOutbox, foreignEvent, other, Sha256.hex(other));
            String attemptId = UUID.randomUUID().toString();
            jdbc.update("INSERT INTO price_publish_delivery_attempts "
                            + "(id, outbox_id, event_id, attempt_no, request_id, raw_body_sha256, "
                            + " signature_timestamp, key_id) "
                            + "VALUES (?::uuid, ?::uuid, ?::uuid, 1, ?, ?, ?, 'web-order-primary')",
                    attemptId, foreignOutbox, foreignEvent, "req-foreign",
                    Sha256.hex(other), OffsetDateTime.now().toEpochSecond());
            return attemptId;
        }

        @Test
        @DisplayName("【本丸】別の outbox の attempt を使った replay は受理しない")
        void attemptFromAnotherOutboxIsRejected() throws IOException {
            String foreign = seedForeignAttempt();

            var outcome = receipts.accept(outboxId, foreign, bytes(goldenReceipt()));

            assertThat(outcome.publicationStatus()).isEqualTo("RECONCILIATION_REQUIRED");
            assertThat(outcome.note()).contains("束縛されていない").contains("別の outbox");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_receipts",
                    Integer.class)).isZero();
        }

        @Test
        @DisplayName("存在しない attemptId（偽造）は受理しない")
        void forgedAttemptIdIsRejected() throws IOException {
            var outcome = receipts.accept(outboxId, UUID.randomUUID().toString(), bytes(goldenReceipt()));

            assertThat(outcome.publicationStatus()).isEqualTo("RECONCILIATION_REQUIRED");
            assertThat(outcome.note()).contains("この attempt が存在しない");
        }

        @Test
        @DisplayName("【本丸】attempt の raw hash が凍結 outbox と違えば受理しない（別バイトへの回執）")
        void differentRawHashIsRejected() throws IOException {
            String attemptId = seedAttempt(1);
            // 送ったバイトが違うことにする（同じ event・同じ outbox でも中身が別）
            jdbc.update("UPDATE price_publish_delivery_attempts SET raw_body_sha256 = ? "
                    + "WHERE id = ?::uuid", "b".repeat(64), attemptId);

            var outcome = receipts.accept(outboxId, attemptId, bytes(goldenReceipt()));

            assertThat(outcome.publicationStatus()).isEqualTo("RECONCILIATION_REQUIRED");
            assertThat(outcome.note()).contains("送ったバイトの sha256 が凍結 outbox と違う");
        }

        @Test
        @DisplayName("attempt の event が回執の event と違えば受理しない")
        void eventMismatchIsRejected() throws IOException {
            String attemptId = seedAttempt(1);
            jdbc.update("UPDATE price_publish_delivery_attempts SET event_id = ?::uuid "
                    + "WHERE id = ?::uuid", UUID.randomUUID().toString(), attemptId);

            var outcome = receipts.accept(outboxId, attemptId, bytes(goldenReceipt()));

            assertThat(outcome.publicationStatus()).isEqualTo("RECONCILIATION_REQUIRED");
            assertThat(outcome.note()).contains("束縛されていない");
        }

        @Test
        @DisplayName("正しい束縛の replay は<b>受理する</b>（応答喪失の救済は殺さない）")
        void properlyBoundReplayIsAccepted() throws IOException {
            String attemptId = seedAttempt(1);
            ObjectNode receipt = goldenReceipt();
            receipt.put("idempotentReplay", true);
            receipt.put("activation", "idempotent_replay");   // 対の規則（形の検証で先に落ちないように）

            var outcome = receipts.accept(outboxId, attemptId, bytes(receipt));

            assertThat(outcome.publicationStatus())
                    .as("厳しくしすぎて正当な再送まで殺していないこと").isNotEqualTo("RECONCILIATION_REQUIRED");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_receipts",
                    Integer.class)).isEqualTo(1);
        }
    }

    // ══════════ Codex 復審 002 P1-04: attempt の所有権（終態を降格させない） ══════════

    @Nested
    @DisplayName("attempt の所有権（復審 002 P1-04 — 迟到した attempt は状態を動かせない）")
    class AttemptOwnership {

        /** A が lease 超過で回収され、B が引き継いだ状態を作る */
        private String[] handOver() {
            String attemptA = seedAttempt(1);          // seedAttempt が所有権を A にする
            String attemptB = seedAttempt(2);          // B が引き継ぐ（所有権は B へ）
            return new String[]{attemptA, attemptB};
        }

        @Test
        @DisplayName("【本丸】B が成功した後に A の 200 が遅れて届いても、状態を巻き戻さない")
        void lateSuccessFromSupersededAttemptIsIgnored() throws IOException {
            String[] ids = handOver();
            String attemptA = ids[0];
            String attemptB = ids[1];

            // B が正当に成功する
            var ok = receipts.accept(outboxId, attemptB, bytes(goldenReceipt()));
            assertThat(ok.publicationStatus()).isNotEqualTo("RECONCILIATION_REQUIRED");
            String statusAfterB = jdbc.queryForObject(
                    "SELECT status FROM price_publish_outbox WHERE id = ?::uuid", String.class, outboxId);

            // A（既に持ち主でない）の 200 が遅れて届く
            var late = receipts.accept(outboxId, attemptA, bytes(goldenReceipt()));

            assertThat(late.publicationStatus()).as("現状をそのまま返す").isEqualTo(statusAfterB);
            assertThat(late.note()).contains("持ち主ではない");
            assertThat(jdbc.queryForObject(
                    "SELECT status FROM price_publish_outbox WHERE id = ?::uuid", String.class, outboxId))
                    .as("B が到達させた終態は動かない").isEqualTo(statusAfterB);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_receipts",
                    Integer.class)).as("回執が二重に入らない").isEqualTo(1);
        }

        @Test
        @DisplayName("持ち主でない attempt は、正しい回執でも受理しない（束縛の一部）")
        void supersededAttemptCannotAcceptEvenValidReceipt() throws IOException {
            String[] ids = handOver();
            var outcome = receipts.accept(outboxId, ids[0], bytes(goldenReceipt()));

            assertThat(outcome.note()).contains("持ち主ではない");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_receipts",
                    Integer.class)).as("回執も作らない").isZero();
            assertThat(jdbc.queryForObject(
                    "SELECT outcome FROM price_publish_delivery_attempts WHERE id = ?::uuid",
                    String.class, ids[0])).isEqualTo("LATE_IGNORED");
        }

        @Test
        @DisplayName("今の持ち主なら通る（厳しくしすぎて正当な経路を殺していない）")
        void currentOwnerStillWorks() throws IOException {
            String attemptB = handOver()[1];
            var outcome = receipts.accept(outboxId, attemptB, bytes(goldenReceipt()));
            assertThat(outcome.publicationStatus()).isNotEqualTo("RECONCILIATION_REQUIRED");
        }
    }
}
