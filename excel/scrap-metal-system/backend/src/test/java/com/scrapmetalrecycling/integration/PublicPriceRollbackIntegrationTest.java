package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.util.JstBusinessDate;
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

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 回滚（契約 §6.1 / PPS-DEC-007 / canonicalization.md §5）。
 *
 * <h2>回滚も「新しい publication」である</h2>
 * <p>データベースの行を複製して激活するのではない。新しい revision を予約し、
 * 同じ preview / reason / confirm / single-flight / Outbox を通る。
 * 目標の 18 項の<b>身元と価格核心</b>は逐項そのまま、<b>日付だけ</b>新しい JST 生効日で作り直す。</p>
 *
 * <h2>MAPPING_REVIEW でも回滚できる（意図的）</h2>
 * <p>回滚は過去に承認され実際に公開された凍結スナップショットの複製で、
 * 受控 60 と mapping から計算し直すものではない。ここを塞ぐと
 * 「間違った価格を出したのに、対応が未確認だから戻せない」という一番困る状態になる。
 * 代わりに<b>目標が本当に官网で生きた版か</b>を厳しく見る。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 回滚（目標は官网で生きた版だけ・核心は完全複製・日付だけ作り直す）")
class PublicPriceRollbackIntegrationTest {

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

    @Autowired PublicPriceDraftService drafts;
    @Autowired PublicationPreviewService previews;
    @Autowired PublicationConfirmService confirms;
    @Autowired PublicationRevisionService revisions;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private final CurrentActor publisher = new CurrentActor(
            3L, "makoto", "四本松 誠", "ADMIN", Set.of("PRICE_PUBLISH"));

    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM price_publish_receipts");
        jdbc.update("DELETE FROM price_publish_error_receipts");
        jdbc.update("DELETE FROM price_publish_delivery_attempts");
        jdbc.update("DELETE FROM price_publish_outbox");
        jdbc.update("DELETE FROM public_price_publication_items");
        jdbc.update("DELETE FROM public_price_publications");
        jdbc.update("DELETE FROM publication_revision_reservations");
        jdbc.update("DELETE FROM public_price_previews");
        jdbc.update("DELETE FROM public_price_candidate_items");
        jdbc.update("DELETE FROM public_price_candidates");
        jdbc.update("DELETE FROM public_price_mappings");
        jdbc.update("DELETE FROM public_price_mapping_versions");
        jdbc.update("UPDATE website_active_state_current SET snapshot_id = NULL WHERE id = 1");
        jdbc.update("DELETE FROM website_active_state_snapshots");
        jdbc.update("UPDATE publication_revision_counter SET last_revision = 200 WHERE id = 1");
        jdbc.update("UPDATE publication_head SET current_event_id = NULL, current_status = NULL, "
                + "current_revision = NULL WHERE id = 1");
        jdbc.update("UPDATE controlled_price_state SET global_price_version = 9 WHERE id = 1");
    }

    // ---------------------------------------------------------------- 補助

    /**
     * 「官网で実際に生きた版」を 1 つ作る（DELIVERED + 成功回執つき）。
     * 価格は連番で振って、目標ごとに中身が違うことを判別できるようにする。
     */
    private long seedDeliveredPublication(long revision, int priceBase, boolean withReceipt) {
        String suffix = UUID.randomUUID().toString();
        String reservationId = UUID.randomUUID().toString();
        String previewId = UUID.randomUUID().toString();
        String candidateId = UUID.randomUUID().toString();
        String publicationId = UUID.randomUUID().toString();
        String eventId = UUID.randomUUID().toString();
        String checksum = "sha256:" + String.format("%064x", revision);

        jdbc.update("INSERT INTO publication_revision_reservations "
                        + "(id, revision, status, command_id, preview_id, candidate_id, base_revision, "
                        + " base_checksum, publisher_epoch, actor_operator_id, actor_login_code, actor_role) "
                        + "VALUES (?::uuid, ?, 'CONSUMED', ?, ?::uuid, ?::uuid, ?, ?, 2, 3, 'makoto', 'ADMIN')",
                reservationId, revision, "cmd-" + suffix, previewId, candidateId,
                revision - 1, "sha256:" + "0".repeat(64));

        jdbc.update("INSERT INTO public_price_publications "
                        + "(id, event_id, candidate_id, revision, base_revision, base_checksum, publisher_epoch, "
                        + " origin, mapping_version, effective_at, published_at, checksum, status, reason, "
                        + " command_id, preview_id, reservation_id, actor_operator_id, actor_login_code, "
                        + " actor_role, actor_capabilities) "
                        + "VALUES (?::uuid, ?::uuid, ?::uuid, ?, ?, ?, 2, 'order_ui', 'old-map.1', "
                        + "        ?, ?, ?, ?, ?, ?, ?::uuid, ?::uuid, 3, 'makoto', 'ADMIN', 'PRICE_PUBLISH')",
                publicationId, eventId, candidateId, revision, revision - 1, "sha256:" + "0".repeat(64),
                OffsetDateTime.now().minusDays(10), OffsetDateTime.now().minusDays(10), checksum,
                withReceipt ? "DELIVERED" : "DELIVERY_FAILED",
                "過去の発布 rev" + revision, "cmd-" + suffix, previewId, reservationId);

        List<Map<String, Object>> items = jdbc.queryForList(
                "SELECT public_item_id, slug, display_mode, unit, sort_order FROM public_price_items "
                        + "ORDER BY sort_order");
        int n = 0;
        for (Map<String, Object> it : items) {
            n++;
            boolean quote = "quote".equals(it.get("display_mode"));
            Integer price = quote ? null : priceBase + n;
            jdbc.update("INSERT INTO public_price_publication_items "
                            + "(publication_id, public_item_id, slug, display_mode, price_low, price_high, unit, "
                            + " tax_included, effective_date, valid_until, item_order) "
                            + "VALUES (?::uuid, ?::uuid, ?, ?, ?, ?, ?, TRUE, ?, ?, ?)",
                    publicationId, it.get("public_item_id"), it.get("slug"), it.get("display_mode"),
                    price, price, it.get("unit"),
                    java.time.LocalDate.now().minusDays(10), java.time.LocalDate.now().minusDays(5), n);
        }

        if (withReceipt) {
            String outboxId = UUID.randomUUID().toString();
            jdbc.update("INSERT INTO price_publish_outbox "
                            + "(id, publication_id, event_id, candidate_id, endpoint, raw_body, raw_body_sha256, "
                            + " checksum, revision, available_at, status) "
                            + "VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 'PUBLICATION', ?, ?, ?, ?, now(), "
                            + "        'DELIVERED')",
                    outboxId, publicationId, eventId, candidateId,
                    "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8), "0".repeat(64), checksum, revision);
            String attemptId = UUID.randomUUID().toString();
            jdbc.update("INSERT INTO price_publish_delivery_attempts "
                            + "(id, outbox_id, event_id, attempt_no, request_id, raw_body_sha256, "
                            + " signature_timestamp, key_id) "
                            + "VALUES (?::uuid, ?::uuid, ?::uuid, 1, ?, ?, 1, 'k')",
                    attemptId, outboxId, eventId, "req-" + suffix, "0".repeat(64));
            jdbc.update("INSERT INTO price_publish_receipts "
                            + "(id, publication_id, attempt_id, receipt_id, event_id, candidate_id, "
                            + " publisher_epoch, received_revision, applied_revision, applied_checksum, "
                            + " current_active_revision, current_active_checksum, activation, idempotent_replay, "
                            + " data_commit_status, projection_status, projection_job_id, "
                            + " first_received_at, responded_at, raw_receipt) "
                            + "VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, 2, ?, ?, ?, ?, ?, "
                            + "        'activated', FALSE, 'committed', 'ready', ?::uuid, now(), now(), ?)",
                    UUID.randomUUID().toString(), publicationId, attemptId, UUID.randomUUID().toString(),
                    eventId, candidateId, revision, revision, checksum, revision, checksum,
                    UUID.randomUUID().toString(), "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }
        return revision;
    }

    private void seedActiveState(long revision, String checksum) {
        jdbc.update("INSERT INTO website_active_state_snapshots "
                        + "(event_id, source_mode, publisher_epoch, publication_ready, "
                        + " current_active_revision, current_active_checksum, shadow_accepted, "
                        + " current_shadow_epoch, last_accepted_source_version, observed_at) "
                        + "VALUES (?::uuid, 'web_order_active', 2, TRUE, ?, ?, TRUE, ?::uuid, 0, now())",
                UUID.randomUUID().toString(), revision, checksum,
                "99999999-9999-4999-8999-999999999999");
    }

    // ================================================================

    @Nested
    @DisplayName("目標の選び方")
    class TargetSelection {

        @Test
        @DisplayName("picker には官网で実際に生きた版だけが出る（届いていない版は出さない）")
        void onlyDeliveredWithReceiptIsListed() {
            seedDeliveredPublication(201, 100, true);
            seedDeliveredPublication(202, 200, false);   // 届いていない

            List<PublicPriceDraftService.RollbackTarget> targets = drafts.listRollbackTargets(10);

            assertThat(targets).extracting(PublicPriceDraftService.RollbackTarget::revision)
                    .containsExactly(201L)
                    .doesNotContain(202L);
        }

        @Test
        @DisplayName("存在しない revision は目標にできない")
        void unknownRevisionIsRejected() {
            assertThatThrownBy(() -> drafts.generateRollbackCandidate(999L, OffsetDateTime.now()))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("回滚の目標にできません");
        }

        @Test
        @DisplayName("一度も届いていない版は目標にできない（成功回執が無い）")
        void publicationWithoutSuccessfulReceiptIsRejected() {
            seedDeliveredPublication(203, 300, false);
            assertThatThrownBy(() -> drafts.generateRollbackCandidate(203L, OffsetDateTime.now()))
                    .hasMessageContaining("成功回執");
        }
    }

    @Nested
    @DisplayName("候補の中身")
    class CandidateContent {

        @Test
        @DisplayName("18 項の身元と価格核心は逐項そのまま複製される")
        void coreIsCopiedItemByItem() {
            seedDeliveredPublication(210, 500, true);

            PublicPriceCandidateView c = drafts.generateRollbackCandidate(210L, OffsetDateTime.now());

            List<Map<String, Object>> target = jdbc.queryForList(
                    "SELECT pi.* FROM public_price_publication_items pi "
                            + "JOIN public_price_publications p ON p.id = pi.publication_id "
                            + "WHERE p.revision = 210 ORDER BY pi.item_order");
            assertThat(c.items()).hasSize(18);
            for (int i = 0; i < 18; i++) {
                assertThat(c.items().get(i).slug()).isEqualTo(target.get(i).get("slug"));
                assertThat(c.items().get(i).priceLow()).isEqualTo(target.get(i).get("price_low"));
                assertThat(c.items().get(i).priceHigh()).isEqualTo(target.get(i).get("price_high"));
                assertThat(c.items().get(i).displayMode()).isEqualTo(target.get(i).get("display_mode"));
                assertThat(c.items().get(i).unit()).isEqualTo(target.get(i).get("unit"));
            }
            assertThat(c.origin()).isEqualTo("rollback");
            assertThat(c.rollbackOfRevision()).isEqualTo(210L);
            assertThat(c.kind()).isEqualTo("ROLLBACK");
        }

        @Test
        @DisplayName("日付は<b>複製しない</b> — 新しい JST 生効日で作り直す")
        void datesAreRegeneratedNotCopied() {
            seedDeliveredPublication(211, 600, true);
            OffsetDateTime now = OffsetDateTime.now();

            PublicPriceCandidateView c = drafts.generateRollbackCandidate(211L, now);

            assertThat(c.items()).allSatisfy(i -> {
                assertThat(i.effectiveDate())
                        .as("歴史の生効日（10 日前）ではなく今日の JST 業務日")
                        .isEqualTo(JstBusinessDate.of(now));
                assertThat(i.validUntil()).isAfterOrEqualTo(JstBusinessDate.of(now));
            });
        }

        @Test
        @DisplayName("MAPPING_REVIEW でも回滚候補は作れる（発錯価を戻す手段を残す）")
        void rollbackWorksWhileMappingIsUnderReview() {
            assertThat(drafts.mappingStatus().confirmed()).as("対応は未確認").isFalse();
            seedDeliveredPublication(212, 700, true);

            PublicPriceCandidateView c = drafts.generateRollbackCandidate(212L, OffsetDateTime.now());
            assertThat(c.items()).hasSize(18);
        }

        @Test
        @DisplayName("核心の一致検査は日付を見ない（見てしまうと合法な回滚が通らない）")
        void coreComparisonIgnoresDates() {
            seedDeliveredPublication(213, 800, true);
            PublicPriceCandidateView c = drafts.generateRollbackCandidate(213L, OffsetDateTime.now());

            // 日付は違う（作り直しているので当然）が、検査は通る
            drafts.assertRollbackCoreMatchesTarget(c.candidateId(), 213L);
        }

        @Test
        @DisplayName("価格を 1 項でも書き換えたら一致検査で落ちる")
        void tamperedPriceIsDetected() {
            seedDeliveredPublication(214, 900, true);
            PublicPriceCandidateView c = drafts.generateRollbackCandidate(214L, OffsetDateTime.now());

            jdbc.update("UPDATE public_price_candidate_items SET price_low = price_low + 1, "
                    + "price_high = price_high + 1 WHERE candidate_id = ?::uuid AND item_order = 1",
                    c.candidateId());

            assertThatThrownBy(() -> drafts.assertRollbackCoreMatchesTarget(c.candidateId(), 214L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("price_low");
        }

        @Test
        @DisplayName("別の目標の候補を渡したら落ちる（順序が合っていても中身が違う）")
        void candidateOfAnotherTargetIsDetected() {
            seedDeliveredPublication(215, 1000, true);
            seedDeliveredPublication(216, 2000, true);
            PublicPriceCandidateView c = drafts.generateRollbackCandidate(215L, OffsetDateTime.now());

            assertThatThrownBy(() -> drafts.assertRollbackCoreMatchesTarget(c.candidateId(), 216L))
                    .isInstanceOf(IllegalStateException.class);
        }
    }

    @Nested
    @DisplayName("回滚も同じ発布の鎖を通る")
    class RollbackGoesThroughTheSameChain {

        @Test
        @DisplayName("preview → confirm を通り、新しい revision が目標より大きい")
        void rollbackFlowsThroughPreviewAndConfirm() {
            long target = seedDeliveredPublication(220, 1500, true);
            seedActiveState(220L, "sha256:" + String.format("%064x", 220));

            PublicPriceCandidateView c = drafts.generateRollbackCandidate(target, OffsetDateTime.now());
            PublicationPreview p = previews.issue(c.candidateId(), publisher);
            var result = confirms.confirm(p.previewId(), "誤った価格を戻す",
                    "cmd-rb-" + SEQ.incrementAndGet(), publisher);

            assertThat(result.revision()).as("新しい revision は目標より大きい").isGreaterThan(target);
            Map<String, Object> pub = jdbc.queryForMap(
                    "SELECT origin, rollback_of_revision FROM public_price_publications WHERE id = ?::uuid",
                    result.publicationId());
            assertThat(pub.get("origin")).isEqualTo("rollback");
            assertThat(pub.get("rollback_of_revision")).isEqualTo(target);

            // 凍結された 18 項が目標と同じ価格になっている
            List<Map<String, Object>> frozen = jdbc.queryForList(
                    "SELECT slug, price_low FROM public_price_publication_items "
                            + "WHERE publication_id = ?::uuid ORDER BY item_order", result.publicationId());
            List<Map<String, Object>> targetItems = jdbc.queryForList(
                    "SELECT pi.slug, pi.price_low FROM public_price_publication_items pi "
                            + "JOIN public_price_publications p ON p.id = pi.publication_id "
                            + "WHERE p.revision = ? ORDER BY pi.item_order", target);
            assertThat(frozen).isEqualTo(targetItems);
        }

        @Test
        @DisplayName("Outbox の本文に origin=rollback と rollbackOfRevision が載る")
        void wireCarriesRollbackMetadata() {
            long target = seedDeliveredPublication(230, 1700, true);
            seedActiveState(230L, "sha256:" + String.format("%064x", 230));

            PublicPriceCandidateView c = drafts.generateRollbackCandidate(target, OffsetDateTime.now());
            PublicationPreview p = previews.issue(c.candidateId(), publisher);
            var result = confirms.confirm(p.previewId(), "戻す", "cmd-rb-" + SEQ.incrementAndGet(), publisher);

            byte[] raw = (byte[]) jdbc.queryForMap(
                    "SELECT raw_body FROM price_publish_outbox WHERE publication_id = ?::uuid",
                    result.publicationId()).get("raw_body");
            String body = new String(raw, java.nio.charset.StandardCharsets.UTF_8);
            assertThat(body).contains("\"origin\":\"rollback\"");
            assertThat(body).contains("\"rollbackOfRevision\":" + target);
        }

        @Test
        @DisplayName("回滚も single-flight に従う（未終結の事象があれば preview を出さない）")
        void rollbackRespectsSingleFlight() {
            long target = seedDeliveredPublication(240, 1900, true);
            seedActiveState(240L, "sha256:" + String.format("%064x", 240));
            PublicPriceCandidateView c = drafts.generateRollbackCandidate(target, OffsetDateTime.now());
            revisions.updateHead(UUID.randomUUID().toString(), "DELIVERY_PENDING", 240L);

            assertThatThrownBy(() -> previews.issue(c.candidateId(), publisher))
                    .isInstanceOf(PublicationRevisionService.PublicationBusyException.class);
        }
    }
}
