package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.util.CatalogCanonicalJson;
import com.scrapmetalrecycling.util.JstBusinessDate;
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

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 草稿 → プレビュー → 確認 → 凍結 publication + Outbox を<b>実 PostgreSQL</b>で通す。
 *
 * <p>ここで確かめているのは契約 admin-and-excel-workflows.md §2 の二段確認。
 * 前端の確認ダイアログは二段確認ではない —— 二段目は服务端の持続状態が強制する、
 * というのが要点なので、事務とロックが本物でないと何も証明できない。</p>
 *
 * <p><b>mapping は業務確認の対象</b>（PPS-DEC-014）。ここで入れているのは
 * <b>テスト専用の作り物</b>で、本番の対応関係ではない。品名からの推測でもない
 * （どの商品を選ぶかはテストの都合であって、業務上の意味を持たせていない）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 公開価格の草稿→プレビュー→確認→凍結（実 DB）")
class PublicPricePublicationIntegrationTest {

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
    @Autowired ProductService products;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);

    private final CurrentActor publisher = new CurrentActor(
            3L, "makoto", "四本松 誠", "ADMIN", Set.of("PRICE_PUBLISH"));
    private final CurrentActor otherPublisher = new CurrentActor(
            9L, "admin2", "もう一人の管理者", "ADMIN", Set.of("PRICE_PUBLISH"));
    private final CurrentActor adminWithoutCapability = new CurrentActor(
            4L, "admin3", "capability 無しの管理者", "ADMIN", Set.of());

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
        jdbc.update("UPDATE publication_revision_counter SET last_revision = 0 WHERE id = 1");
        jdbc.update("UPDATE publication_head SET current_event_id = NULL, current_status = NULL, "
                + "current_revision = NULL WHERE id = 1");
        jdbc.update("UPDATE controlled_price_state SET global_price_version = 7 WHERE id = 1");
        // 小数・钳零の整批拒否テストは products を「公開できない価格」のまま残す。
        // 実行順に依存しないよう、毎回正常値へ戻す（このクラスは products を共有している）
        jdbc.update("UPDATE products SET unit_price = 100 WHERE unit_price <= 0");
        jdbc.update("UPDATE products SET unit_price = round(unit_price) "
                + "WHERE unit_price <> round(unit_price)");
    }

    // ---------------------------------------------------------------- 補助

    /**
     * テスト専用の mapping を作る。<b>本番の対応関係ではない</b>。
     * quote の 2 項は「内部に対応商品が無い」と明示宣言する。
     */
    private String seedConfirmedMapping() {
        String version = "test-map-" + SEQ.incrementAndGet();
        jdbc.update("INSERT INTO public_price_mapping_versions (mapping_version, status, confirmed_at) "
                + "VALUES (?, 'CONFIRMED', now())", version);
        Long versionId = jdbc.queryForObject(
                "SELECT id FROM public_price_mapping_versions WHERE mapping_version = ?", Long.class, version);

        List<Map<String, Object>> items = jdbc.queryForList(
                "SELECT public_item_id, display_mode FROM public_price_items ORDER BY sort_order");
        List<Long> productIds = jdbc.queryForList(
                "SELECT id FROM products WHERE unit_price > 0 ORDER BY id LIMIT 20", Long.class);

        int p = 0;
        for (Map<String, Object> it : items) {
            if ("quote".equals(it.get("display_mode"))) {
                jdbc.update("INSERT INTO public_price_mappings "
                                + "(mapping_version_id, public_item_id, product_id, selection_rule, note) "
                                + "VALUES (?, ?::uuid, NULL, 'NO_INTERNAL_SOURCE', 'テスト: 内部に対応商品なしと宣言')",
                        versionId, it.get("public_item_id"));
            } else {
                jdbc.update("INSERT INTO public_price_mappings "
                                + "(mapping_version_id, public_item_id, product_id, selection_rule, note) "
                                + "VALUES (?, ?::uuid, ?, 'SINGLE', 'テスト用')",
                        versionId, it.get("public_item_id"), productIds.get(p++));
            }
        }
        return version;
    }

    /** 官网 active-state の観測を置く（publisher は無効なので実際には問い合わせない） */
    private void seedActiveState(boolean ready, Long revision, String checksum) {
        jdbc.update("INSERT INTO website_active_state_snapshots "
                        + "(event_id, source_mode, publisher_epoch, publication_ready, "
                        + " current_active_revision, current_active_checksum, shadow_accepted, "
                        + " current_shadow_epoch, last_accepted_source_version, observed_at) "
                        + "VALUES (?::uuid, 'web_order_active', 2, ?, ?, ?, TRUE, ?::uuid, 0, now())",
                UUID.randomUUID().toString(), ready, revision, checksum,
                "99999999-9999-4999-8999-999999999999");
    }

    private void seedReadyBase() {
        seedActiveState(true, 128L, "sha256:" + "b".repeat(64));
    }

    private PublicPriceCandidateView draft() {
        return drafts.generateDraft("order_ui", OffsetDateTime.now());
    }

    // ================================================================

    @Nested
    @DisplayName("MAPPING_REVIEW の門")
    class MappingReviewGate {

        @Test
        @DisplayName("対応が未確認なら草稿を作らない（推測でも占位でも埋めない）")
        void noDraftWhileMappingIsUnderReview() {
            assertThat(drafts.mappingStatus().confirmed()).isFalse();
            assertThat(drafts.mappingStatus().state()).isEqualTo("MAPPING_REVIEW");

            assertThatThrownBy(PublicPricePublicationIntegrationTest.this::draft)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("MAPPING_REVIEW");

            assertThat(jdbc.queryForObject("SELECT count(*) FROM public_price_candidates", Integer.class))
                    .as("拒否したのに候補が残ってはいけない").isZero();
        }

        @Test
        @DisplayName("18 項を覆っていない対応でも草稿を作らない（部分公開の禁止）")
        void partialMappingIsRejected() {
            String version = seedConfirmedMapping();
            // 1 項だけ対応を消す = 17 項しか覆えない
            jdbc.update("DELETE FROM public_price_mappings WHERE id = "
                    + "(SELECT min(id) FROM public_price_mappings)");

            assertThat(drafts.mappingStatus().coversAllPublicItems()).isFalse();
            assertThatThrownBy(PublicPricePublicationIntegrationTest.this::draft)
                    .hasMessageContaining("18 項に足りません");
            assertThat(version).isNotBlank();
        }
    }

    @Nested
    @DisplayName("草稿の生成")
    class DraftGeneration {

        @Test
        @DisplayName("完全 18 項ができ、quote の 2 項は両価 null、他は税込整数円")
        void producesExactlyEighteenItems() {
            seedConfirmedMapping();
            PublicPriceCandidateView c = draft();

            assertThat(c.items()).hasSize(18);
            assertThat(c.items().stream().filter(i -> "quote".equals(i.displayMode())))
                    .hasSize(2)
                    .allSatisfy(i -> {
                        assertThat(i.priceLow()).isNull();
                        assertThat(i.priceHigh()).isNull();
                    });
            assertThat(c.items().stream().filter(i -> !"quote".equals(i.displayMode())))
                    .allSatisfy(i -> {
                        assertThat(i.priceLow()).isPositive();
                        assertThat(i.taxIncluded()).isTrue();
                    });
            assertThat(c.sourceVersion()).as("由来した受控 60 の版が刻まれる").isEqualTo(7L);
        }

        @Test
        @DisplayName("18 項の生効日は生成時点の JST 業務日と全等")
        void datesFollowTheJstBusinessDay() {
            seedConfirmedMapping();
            OffsetDateTime at = OffsetDateTime.now();
            PublicPriceCandidateView c = drafts.generateDraft("order_ui", at);

            assertThat(c.items()).allSatisfy(i ->
                    assertThat(i.effectiveDate()).isEqualTo(JstBusinessDate.of(at)));
            assertThat(c.items()).allSatisfy(i ->
                    assertThat(i.validUntil()).isAfterOrEqualTo(JstBusinessDate.of(at)));
        }

        @Test
        @DisplayName("元単価に小数があれば<b>丸めずに</b>整批で止める")
        void fractionalPriceStopsTheWholeBatch() {
            seedConfirmedMapping();
            Long anyMapped = jdbc.queryForObject(
                    "SELECT product_id FROM public_price_mappings WHERE product_id IS NOT NULL LIMIT 1", Long.class);
            jdbc.update("UPDATE products SET unit_price = 123.45 WHERE id = ?", anyMapped);

            assertThatThrownBy(PublicPricePublicationIntegrationTest.this::draft)
                    .hasMessageContaining("小数")
                    .hasMessageContaining("丸めずに");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM public_price_candidates", Integer.class))
                    .isZero();
        }

        @Test
        @DisplayName("元単価が 0 以下なら<b>钳零せずに</b>整批で止める")
        void zeroOrNegativePriceStopsTheWholeBatch() {
            seedConfirmedMapping();
            Long anyMapped = jdbc.queryForObject(
                    "SELECT product_id FROM public_price_mappings WHERE product_id IS NOT NULL LIMIT 1", Long.class);
            jdbc.update("UPDATE products SET unit_price = 0 WHERE id = ?", anyMapped);

            assertThatThrownBy(PublicPricePublicationIntegrationTest.this::draft)
                    .hasMessageContaining("钳零せずに");
        }

        @Test
        @DisplayName("草稿を作っても<b>自動では発布しない</b>（publication は 1 件も増えない）")
        void draftNeverPublishesByItself() {
            seedConfirmedMapping();
            draft();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM public_price_publications", Integer.class))
                    .isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_outbox", Integer.class))
                    .isZero();
        }
    }

    @Nested
    @DisplayName("プレビューの発行")
    class PreviewIssuing {

        @Test
        @DisplayName("官网が bootstrap 未了（publicationReady=false）なら発行しない。bootstrap は実装しない")
        void blockedWhenWebsiteIsNotBootstrapped() {
            seedConfirmedMapping();
            seedActiveState(false, null, null);
            PublicPriceCandidateView c = draft();

            assertThatThrownBy(() -> previews.issue(c.candidateId(), publisher))
                    .hasMessageContaining("publicationReady")
                    .hasMessageContaining("bootstrap を実装も実行もしません");
        }

        @Test
        @DisplayName("官网 state の観測がまったく無ければ発行しない（baseRevision=0 で代用しない）")
        void blockedWithoutAnyObservation() {
            seedConfirmedMapping();
            PublicPriceCandidateView c = draft();

            assertThatThrownBy(() -> previews.issue(c.candidateId(), publisher))
                    .hasMessageContaining("baseRevision=0 や null checksum での代用");
        }

        @Test
        @DisplayName("ADMIN でも PRICE_PUBLISH が無ければ発行できない")
        void adminWithoutCapabilityCannotPreview() {
            seedConfirmedMapping();
            seedReadyBase();
            PublicPriceCandidateView c = draft();

            assertThatThrownBy(() -> previews.issue(c.candidateId(), adminWithoutCapability))
                    .hasMessageContaining("PRICE_PUBLISH");
        }

        @Test
        @DisplayName("差異は<b>完全 18 項ぶん</b>返る（変化した項目だけではない）")
        void diffCoversAllEighteenItems() {
            seedConfirmedMapping();
            seedReadyBase();
            PublicPriceCandidateView c = draft();

            List<PublicPriceDiffRow> diff = previews.diffAgainstActive(c.candidateId());
            assertThat(diff).hasSize(18 * PublicPriceDiffRow.FIELD_ORDER.size());
            assertThat(diff.stream().map(PublicPriceDiffRow::slug).distinct().count()).isEqualTo(18);
        }

        @Test
        @DisplayName("未終結の事象がある間は発行しない（候補と差異は読めるが提出はできない）")
        void busyHeadBlocksIssuingButNotReading() {
            seedConfirmedMapping();
            seedReadyBase();
            PublicPriceCandidateView c = draft();
            revisions.updateHead(UUID.randomUUID().toString(), "DELIVERY_PENDING", 5L);

            // 読むのは通る
            assertThat(previews.diffAgainstActive(c.candidateId())).isNotEmpty();
            // 提出可能な preview は出さない
            assertThatThrownBy(() -> previews.issue(c.candidateId(), publisher))
                    .isInstanceOf(PublicationRevisionService.PublicationBusyException.class);
        }

        @Test
        @DisplayName("発行された preview は官网の基線と候補の指紋を束縛している")
        void previewBindsBaseAndCandidate() {
            seedConfirmedMapping();
            seedReadyBase();
            PublicPriceCandidateView c = draft();

            PublicationPreview p = previews.issue(c.candidateId(), publisher);

            assertThat(p.baseRevision()).isEqualTo(128L);
            assertThat(p.publisherEpoch()).isEqualTo(2L);
            assertThat(p.candidateChecksum()).isEqualTo(c.checksum());
            assertThat(p.actorLoginCode()).isEqualTo("makoto");
            assertThat(p.expiresAt()).isAfter(p.issuedAt());
            assertThat(java.time.Duration.between(p.issuedAt(), p.expiresAt()).toMinutes())
                    .isEqualTo(PublicationPreviewService.PREVIEW_TTL_MINUTES);
        }
    }

    @Nested
    @DisplayName("確認と凍結")
    class ConfirmAndFreeze {

        private PublicationPreview readyPreview() {
            seedConfirmedMapping();
            seedReadyBase();
            return previews.issue(draft().candidateId(), publisher);
        }

        @Test
        @DisplayName("正常系: publication・凍結 18 項・Outbox の生バイトが 1 事務で揃う")
        void happyPath() {
            PublicationPreview p = readyPreview();

            var result = confirms.confirm(p.previewId(), "月次改定", "cmd-" + UUID.randomUUID(), publisher);

            assertThat(result.revision()).isGreaterThan(128L);
            assertThat(result.status()).isEqualTo("APPROVED");

            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM public_price_publication_items WHERE publication_id = ?::uuid",
                    Integer.class, result.publicationId())).isEqualTo(18);

            Map<String, Object> outbox = jdbc.queryForMap(
                    "SELECT * FROM price_publish_outbox WHERE publication_id = ?::uuid", result.publicationId());
            byte[] raw = (byte[]) outbox.get("raw_body");

            assertThat(raw).as("Outbox の正本は生バイト").isNotEmpty();
            assertThat(Sha256.hex(raw))
                    .as("保存した sha256 と実バイトが一致").isEqualTo(outbox.get("raw_body_sha256"));
            assertThat(CatalogCanonicalJson.checksumOf(raw))
                    .as("本文と checksum が自己一致（官网に 422 で弾かれる前にここで落ちる形）")
                    .isEqualTo(result.checksum());
            assertThat(new String(raw, java.nio.charset.StandardCharsets.UTF_8))
                    .contains("\"schemaVersion\":2")
                    .contains("\"sourceId\":\"web_order_system\"")
                    .doesNotContain("\"featured\"")     // wire v2 は内容フィールドを持たない
                    .doesNotContain("\"active\"")
                    .doesNotContain("\"sortOrder\"");

            assertThat(outbox.get("status")).isEqualTo("PENDING");
            assertThat(revisions.peekHead().currentStatus()).isEqualTo("APPROVED");
        }

        @Test
        @DisplayName("確認は previewId + reason + commandId だけ —— 理由が空なら拒否")
        void reasonIsRequired() {
            PublicationPreview p = readyPreview();
            assertThatThrownBy(() -> confirms.confirm(p.previewId(), "  ", "cmd-x", publisher))
                    .hasMessageContaining("理由は必須");
        }

        @Test
        @DisplayName("発行者と違う管理者は確認できない")
        void confirmerMustBeTheIssuer() {
            PublicationPreview p = readyPreview();
            assertThatThrownBy(() -> confirms.confirm(
                    p.previewId(), "月次改定", "cmd-" + UUID.randomUUID(), otherPublisher))
                    .hasMessageContaining("発行した本人");
        }

        @Test
        @DisplayName("期限切れの preview は確認できない")
        void expiredPreviewIsRejected() {
            PublicationPreview p = readyPreview();
            jdbc.update("UPDATE public_price_previews SET expires_at = now() - interval '1 minute' "
                    + "WHERE id = ?::uuid", p.previewId());

            assertThatThrownBy(() -> confirms.confirm(
                    p.previewId(), "月次改定", "cmd-" + UUID.randomUUID(), publisher))
                    .hasMessageContaining("有効期限");
        }

        @Test
        @DisplayName("同じ preview に 2 つ目の command は通らない（1 回しか消費できない）")
        void previewCanOnlyBeConsumedOnce() {
            PublicationPreview p = readyPreview();
            confirms.confirm(p.previewId(), "1 回目", "cmd-" + UUID.randomUUID(), publisher);

            assertThatThrownBy(() -> confirms.confirm(
                    p.previewId(), "2 回目", "cmd-" + UUID.randomUUID(), publisher))
                    .hasMessageContaining("消費済み");

            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM public_price_publications", Integer.class)).isEqualTo(1);
        }

        @Test
        @DisplayName("同じ commandId の再送は元の publication を返す（2 本目の revision を出さない）")
        void sameCommandIdReplayReturnsTheOriginal() {
            PublicationPreview p = readyPreview();
            String commandId = "cmd-" + UUID.randomUUID();

            var first = confirms.confirm(p.previewId(), "月次改定", commandId, publisher);
            var replay = confirms.confirm(p.previewId(), "月次改定", commandId, publisher);

            assertThat(replay.revision()).isEqualTo(first.revision());
            assertThat(replay.eventId()).isEqualTo(first.eventId());
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM public_price_publications", Integer.class)).isEqualTo(1);
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM publication_revision_reservations", Integer.class)).isEqualTo(1);
        }

        @Test
        @DisplayName("候補がプレビュー後に変わっていたら確認できない")
        void changedCandidateIsRejected() {
            PublicationPreview p = readyPreview();
            jdbc.update("UPDATE public_price_candidates SET candidate_version = candidate_version + 1 "
                    + "WHERE id = ?::uuid", p.candidateId());

            assertThatThrownBy(() -> confirms.confirm(
                    p.previewId(), "月次改定", "cmd-" + UUID.randomUUID(), publisher))
                    .hasMessageContaining("候補がプレビュー発行時から変わって");
        }

        @Test
        @DisplayName("官网の基線（epoch / revision / checksum）が変わっていたら確認できない")
        void changedWebsiteBaseIsRejected() {
            PublicationPreview p = readyPreview();
            seedActiveState(true, 130L, "sha256:" + "c".repeat(64));   // 官网が先に進んだ

            assertThatThrownBy(() -> confirms.confirm(
                    p.previewId(), "月次改定", "cmd-" + UUID.randomUUID(), publisher))
                    .hasMessageContaining("active revision が変わりました");
        }

        @Test
        @DisplayName("mapping がプレビュー後に変わっていたら確認できない")
        void changedMappingIsRejected() {
            PublicationPreview p = readyPreview();
            jdbc.update("UPDATE public_price_mapping_versions SET status = 'SUPERSEDED'");

            assertThatThrownBy(() -> confirms.confirm(
                    p.previewId(), "月次改定", "cmd-" + UUID.randomUUID(), publisher))
                    .hasMessageContaining("mapping");
        }

        @Test
        @DisplayName("凍結した本文は preview で見せた 18 項と同じ値（見せた物と送る物がずれない）")
        void frozenItemsMatchWhatWasPreviewed() {
            seedConfirmedMapping();
            seedReadyBase();
            PublicPriceCandidateView c = draft();
            PublicationPreview p = previews.issue(c.candidateId(), publisher);

            var result = confirms.confirm(p.previewId(), "月次改定", "cmd-" + UUID.randomUUID(), publisher);

            List<Map<String, Object>> frozen = jdbc.queryForList(
                    "SELECT slug, price_low, price_high, display_mode FROM public_price_publication_items "
                            + "WHERE publication_id = ?::uuid ORDER BY item_order", result.publicationId());
            for (int i = 0; i < 18; i++) {
                assertThat(frozen.get(i).get("slug")).isEqualTo(c.items().get(i).slug());
                assertThat(frozen.get(i).get("price_low")).isEqualTo(c.items().get(i).priceLow());
                assertThat(frozen.get(i).get("display_mode")).isEqualTo(c.items().get(i).displayMode());
            }
        }
    }

    @Nested
    @DisplayName("陳腐 sourceVersion の事務内拒否と草稿の自動刷新（Codex 審査 #2）")
    class StaleSourceVersionGate {

        /** 受控 60 の版本だけを進める（価格変更が起きたことの最小の模擬） */
        private void bumpVersionTo(long v) {
            jdbc.update("UPDATE controlled_price_state SET global_price_version = ? WHERE id = 1", v);
        }

        @Test
        @DisplayName("preview: 草稿の後に価格が動いていたら発行しない")
        void previewRejectsStaleDraft() {
            seedConfirmedMapping();
            seedReadyBase();
            PublicPriceCandidateView c = draft();      // sourceVersion = 7
            bumpVersionTo(8L);

            assertThatThrownBy(() -> previews.issue(c.candidateId(), publisher))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("STALE_SOURCE_VERSION");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM public_price_previews", Integer.class))
                    .as("拒否したのに preview が残ってはいけない").isZero();
        }

        @Test
        @DisplayName("confirm: preview の後に価格が動いていたら主事務の中で拒否する")
        void confirmRejectsStaleDraft() {
            seedConfirmedMapping();
            seedReadyBase();
            PublicPriceCandidateView c = draft();
            PublicationPreview p = previews.issue(c.candidateId(), publisher);
            bumpVersionTo(8L);

            assertThatThrownBy(() -> confirms.confirm(
                    p.previewId(), "月次改定", "cmd-" + UUID.randomUUID(), publisher))
                    .hasMessageContaining("STALE_SOURCE_VERSION");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM public_price_publications", Integer.class))
                    .as("publication は凍結されない").isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM price_publish_outbox", Integer.class))
                    .isZero();
        }

        @Test
        @DisplayName("正常な Web 改価が COMMIT すると完全 18 草稿が自動で作り直される")
        void normalWebPriceChangeAutoRefreshesDraft() {
            seedConfirmedMapping();
            Long mapped = jdbc.queryForObject(
                    "SELECT product_id FROM public_price_mappings WHERE product_id IS NOT NULL LIMIT 1",
                    Long.class);

            ProductDTO dto = new ProductDTO();
            dto.setUnitPrice(new java.math.BigDecimal("777"));
            products.update(mapped, dto, "統合テスト");

            // 版本は 7 → 8 に上がり、afterCommit の自動刷新が同じ版から草稿を作っている
            assertThat(jdbc.queryForObject(
                    "SELECT global_price_version FROM controlled_price_state WHERE id = 1", Long.class))
                    .isEqualTo(8L);
            List<Map<String, Object>> candidates = jdbc.queryForList(
                    "SELECT source_version, origin, "
                            + "  (SELECT count(*) FROM public_price_candidate_items ci "
                            + "     WHERE ci.candidate_id = c.id) AS item_count "
                            + "FROM public_price_candidates c ORDER BY created_at DESC");
            assertThat(candidates).isNotEmpty();
            assertThat(candidates.get(0).get("source_version")).isEqualTo(8L);
            assertThat(candidates.get(0).get("origin")).isEqualTo("order_ui");
            assertThat(((Number) candidates.get(0).get("item_count")).intValue()).isEqualTo(18);
        }

        @Test
        @DisplayName("自動刷新が失敗しても価格変更は成立し、旧草稿は陳腐検査が塞ぐ（穴は開かない）")
        void refreshFailureDoesNotBlockThePriceChangeButStaleGateHolds() {
            seedConfirmedMapping();
            seedReadyBase();
            PublicPriceCandidateView old = draft();    // sourceVersion = 7

            // mapping 対象の別商品に小数価格を入れておく → 自動刷新は草稿を作れない
            Long another = jdbc.queryForObject(
                    "SELECT product_id FROM public_price_mappings WHERE product_id IS NOT NULL "
                            + "ORDER BY product_id DESC LIMIT 1", Long.class);
            jdbc.update("UPDATE products SET unit_price = 123.45 WHERE id = ?", another);

            Long target = jdbc.queryForObject(
                    "SELECT product_id FROM public_price_mappings WHERE product_id IS NOT NULL "
                            + "ORDER BY product_id LIMIT 1", Long.class);
            ProductDTO dto = new ProductDTO();
            dto.setUnitPrice(new java.math.BigDecimal("888"));
            products.update(target, dto, "統合テスト");   // 価格変更自体は失敗しない

            assertThat(jdbc.queryForObject(
                    "SELECT unit_price FROM products WHERE id = ?", java.math.BigDecimal.class, target))
                    .isEqualByComparingTo("888");
            // 新しい草稿は作れていない（唯一の候補は旧草稿のまま）
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM public_price_candidates WHERE source_version = 8", Integer.class))
                    .isZero();
            // だが旧草稿での preview は陳腐検査で必ず止まる —— 古い価格が公開される穴は無い
            assertThatThrownBy(() -> previews.issue(old.candidateId(), publisher))
                    .hasMessageContaining("STALE_SOURCE_VERSION");
        }

        @Test
        @DisplayName("回滚候補は陳腐検査の対象外（内部価格が動いても「戻す」道は塞がない）")
        void rollbackCandidatesAreExemptFromStaleness() {
            seedConfirmedMapping();
            seedReadyBase();

            // 官网で実際に生きた publication と成功回執を作る（回滚目標の要件）
            PublicPriceCandidateView c = draft();
            PublicationPreview p = previews.issue(c.candidateId(), publisher);
            var result = confirms.confirm(p.previewId(), "初回発布", "cmd-" + UUID.randomUUID(), publisher);
            jdbc.update("UPDATE public_price_publications SET status = 'DELIVERED' WHERE id = ?::uuid",
                    result.publicationId());
            jdbc.update("UPDATE publication_head SET current_event_id = NULL, current_status = NULL, "
                    + "current_revision = NULL WHERE id = 1");
            seedFakeReceipt(result.publicationId(), result.eventId(), result.revision());

            PublicPriceCandidateView rollback =
                    drafts.generateRollbackCandidate(result.revision(), OffsetDateTime.now());
            bumpVersionTo(99L);   // 内部価格が大きく動いたことにする

            // 官网の基線をこの publication に合わせる
            jdbc.update("UPDATE website_active_state_current SET snapshot_id = NULL WHERE id = 1");
            jdbc.update("DELETE FROM website_active_state_snapshots");
            seedActiveState(true, result.revision(), result.checksum());

            // 陳腐検査では止まらない（回滚は凍結スナップショットの複製だから）
            PublicationPreview rp = previews.issue(rollback.candidateId(), publisher);
            assertThat(rp.candidateId()).isEqualTo(rollback.candidateId());
        }

        private void seedFakeReceipt(String publicationId, String eventId, long revision) {
            String attemptId = UUID.randomUUID().toString();
            String outboxId = jdbc.queryForObject(
                    "SELECT id FROM price_publish_outbox WHERE publication_id = ?::uuid", String.class,
                    publicationId);
            jdbc.update("INSERT INTO price_publish_delivery_attempts "
                            + "(id, outbox_id, event_id, attempt_no, request_id, raw_body_sha256, "
                            + " signature_timestamp, key_id) VALUES (?::uuid, ?::uuid, ?::uuid, 1, ?, ?, 0, 'k')",
                    attemptId, outboxId, eventId, "req-test", "a".repeat(64));
            jdbc.update("INSERT INTO price_publish_receipts "
                            + "(id, publication_id, attempt_id, receipt_id, event_id, candidate_id, "
                            + " publisher_epoch, received_revision, applied_revision, applied_checksum, "
                            + " current_active_revision, current_active_checksum, activation, idempotent_replay, "
                            + " data_commit_status, projection_status, projection_job_id, first_received_at, "
                            + " responded_at, raw_receipt) "
                            + "VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, 2, ?, ?, "
                            + " 'sha256:" + "c".repeat(64) + "', ?, 'sha256:" + "c".repeat(64) + "', "
                            + " 'applied', FALSE, 'committed', 'ready', ?::uuid, now(), now(), ?)",
                    UUID.randomUUID().toString(), publicationId, attemptId, UUID.randomUUID().toString(),
                    eventId, UUID.randomUUID().toString(), revision, revision, revision,
                    UUID.randomUUID().toString(), new byte[] {123, 125});
        }
    }
}
