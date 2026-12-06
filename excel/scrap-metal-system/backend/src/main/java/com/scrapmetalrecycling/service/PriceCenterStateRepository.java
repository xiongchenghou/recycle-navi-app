package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

/** 同期 ledger と必要最小限の官网 status cache。遠端本文や秘密は保存しない。 */
@Repository
public class PriceCenterStateRepository {
    private final JdbcTemplate jdbc;

    public PriceCenterStateRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public long requestSync(CurrentActor actor) {
        Long generation = jdbc.queryForObject(
                "UPDATE website_price_center_sync_state SET "
                        + "requested_generation=requested_generation+1, status='SYNCING', "
                        + "last_attempt_at=now(), last_error_code=NULL, last_error_summary=NULL, "
                        + "actor_operator_id=COALESCE(?, actor_operator_id), "
                        + "actor_login_code=COALESCE(?, actor_login_code), "
                        + "actor_name=COALESCE(?, actor_name), updated_at=now() WHERE id=1 "
                        + "RETURNING requested_generation",
                Long.class, actor == null ? null : actor.operatorId(),
                actor == null ? null : actor.loginCode(), actor == null ? null : actor.name());
        if (generation == null) throw new IllegalStateException("官网价格中心同步状态行不存在");
        return generation;
    }

    @Transactional
    public boolean markRetrying(CurrentActor actor, long generation,
                                String errorCode, String safeSummary) {
        return updateState("RETRYING", generation, errorCode, safeSummary, actor, false,
                null, null);
    }

    /** 旧署名（逐品判定なし）。legacy 18 項パスが使い続ける。 */
    @Transactional
    public boolean recordRemoteStatus(WebsiteCatalogStatusParser.Status status, long generation) {
        return recordRemoteStatus(status, generation, Map.of());
    }

    /**
     * 官网回执 + 逐品投影判定を商品級キャッシュへ書く。
     *
     * <p>generation CAS（FOR UPDATE + 一致確認）が旧世代の同期を弾くので、
     * 逐品状態が新しい世代の判定を旧快照の結果で上書きされることはない —
     * 全局 CONFIRMED と同じ鍵で守られており、新しい競合面は無い。</p>
     *
     * <p>outcomes に無い商品（本輪の公開希望に居ない＝下架済み等）は MATCHED として
     * 書く: 名册検査が「官网が下架を適用した」ことを既に確認している。</p>
     */
    @Transactional
    public boolean recordRemoteStatus(WebsiteCatalogStatusParser.Status status, long generation,
                                      Map<String, ProductProjectionOutcome> outcomes) {
        Long currentGeneration = jdbc.queryForObject(
                "SELECT requested_generation FROM website_price_center_sync_state WHERE id=1 FOR UPDATE",
                Long.class);
        if (currentGeneration == null || currentGeneration != generation) return false;
        for (WebsiteCatalogStatusParser.Item item : status.items()) {
            jdbc.update("INSERT INTO website_price_center_item_status "
                            + "(public_item_id, website_item_id, price_low, price_high, active, "
                            + " order_requested_active, reason_code, image_url, image_status, admin_url, synced_at) "
                            + "VALUES (?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, now()) "
                            + "ON CONFLICT (public_item_id) DO UPDATE SET "
                            + "website_item_id=EXCLUDED.website_item_id, price_low=EXCLUDED.price_low, "
                            + "price_high=EXCLUDED.price_high, active=EXCLUDED.active, "
                            + "order_requested_active=EXCLUDED.order_requested_active, "
                            + "reason_code=EXCLUDED.reason_code, image_url=EXCLUDED.image_url, "
                            + "image_status=EXCLUDED.image_status, admin_url=EXCLUDED.admin_url, "
                            + "synced_at=EXCLUDED.synced_at",
                    item.orderPublicItemId(), item.websiteItemId(), item.priceLow(), item.priceHigh(),
                    item.active(), item.orderRequestedActive(), wire(item.reasonCode()), item.image(),
                    wire(item.imageStatus()), item.adminUrl());
        }
        if (!status.productItems().isEmpty()) {
            Map<String, Long> productIdsByCode = jdbc.query(
                            "SELECT id, canonical_code FROM products WHERE canonical_code = ANY (?)",
                            (rs, rowNum) -> Map.entry(rs.getString("canonical_code"), rs.getLong("id")),
                            (Object) status.productItems().stream()
                                    .map(WebsiteCatalogStatusParser.ProductItem::sourceProductId)
                                    .toArray(String[]::new))
                    .stream().collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
            for (WebsiteCatalogStatusParser.ProductItem item : status.productItems()) {
                Long productId = productIdsByCode.get(item.sourceProductId());
                if (productId == null) continue;
                ProductProjectionOutcome outcome = outcomes.getOrDefault(item.sourceProductId(),
                        ProductProjectionOutcome.ok());
                jdbc.update("INSERT INTO website_price_center_product_status "
                                + "(product_id, website_item_id, source_product_id, price_low, price_high, active, "
                                + "order_requested_active, reason_code, image_url, image_status, admin_url, "
                                + "display_mode, projection_state, mismatch_code, mismatch_summary, synced_at) "
                                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now()) "
                                + "ON CONFLICT (product_id) DO UPDATE SET "
                                + "website_item_id=EXCLUDED.website_item_id, source_product_id=EXCLUDED.source_product_id, "
                                + "price_low=EXCLUDED.price_low, price_high=EXCLUDED.price_high, active=EXCLUDED.active, "
                                + "order_requested_active=EXCLUDED.order_requested_active, reason_code=EXCLUDED.reason_code, "
                                + "image_url=EXCLUDED.image_url, image_status=EXCLUDED.image_status, "
                                + "admin_url=EXCLUDED.admin_url, display_mode=EXCLUDED.display_mode, "
                                + "projection_state=EXCLUDED.projection_state, mismatch_code=EXCLUDED.mismatch_code, "
                                + "mismatch_summary=EXCLUDED.mismatch_summary, synced_at=EXCLUDED.synced_at",
                        productId, item.websiteItemId(), item.sourceProductId(), item.priceLow(), item.priceHigh(),
                        item.active(), item.orderRequestedActive(), wire(item.reasonCode()), item.image(),
                        wire(item.imageStatus()), item.adminUrl(), item.displayModeOrDefault(),
                        outcome.matched() ? "MATCHED" : "MISMATCH", outcome.mismatchCode(), outcome.safeSummary());
            }
        }
        return true;
    }

    /**
     * 逐品失配があっても名册は適用済み・価格版本は安定 — 全局は CONFIRMED のまま、
     * 件数だけを last_error_* に残す。RETRYING にしない理由: あれは「快照が届いて
     * いない/検証できていない」伝送障害の値で、同じ快照の再送で回復し得る。逐品の
     * 失配は官网側の状態が原因で、5 分 tick の再走査が自然に拾い直す。
     */
    @Transactional
    public boolean markProductConfirmedWithMismatch(CurrentActor actor, long generation,
                                                    long globalPriceVersion, int mismatchCount) {
        int updated = jdbc.update("UPDATE website_price_center_sync_state SET "
                        + "status='CONFIRMED', last_attempt_at=now(), last_confirmed_at=now(), "
                        + "last_error_code=?, last_error_summary=?, "
                        + "actor_operator_id=COALESCE(?, actor_operator_id), "
                        + "actor_login_code=COALESCE(?, actor_login_code), "
                        + "actor_name=COALESCE(?, actor_name), updated_at=now() "
                        + "WHERE id=1 AND requested_generation=? "
                        + "AND EXISTS (SELECT 1 FROM controlled_price_state cps WHERE cps.id=1 "
                        + "AND cps.global_price_version=?)",
                PriceCenterService.ErrorCode.PRODUCT_PROJECTION_MISMATCH.name(),
                mismatchCount + " 件の商品が官网投影と不一致（各行の詳細を参照）",
                actor == null ? null : actor.operatorId(),
                actor == null ? null : actor.loginCode(),
                actor == null ? null : actor.name(), generation, globalPriceVersion);
        return updated == 1;
    }

    /** 逐品投影の判定結果。summary は安全文言のみ（官网原文を持ち込まない）。 */
    public record ProductProjectionOutcome(boolean matched, String mismatchCode, String safeSummary) {
        public static ProductProjectionOutcome ok() {
            return new ProductProjectionOutcome(true, null, null);
        }

        public static ProductProjectionOutcome mismatch(String code, String safeSummary) {
            return new ProductProjectionOutcome(false, code, safeSummary);
        }
    }

    @Transactional
    public boolean markConfirmed(CurrentActor actor, long generation, long globalPriceVersion,
                                 String mappingVersion) {
        return updateState("CONFIRMED", generation, null, null, actor, true,
                globalPriceVersion, mappingVersion);
    }

    /**
     * 商品级公开不再依赖旧的 60→18 mapping_version。仍以全局价格版本和
     * requested_generation 做 CAS，防止同步中的任何改价或公开开关被错误地标成
     * 已确认。
     */
    @Transactional
    public boolean markProductConfirmed(CurrentActor actor, long generation, long globalPriceVersion) {
        int updated = jdbc.update("UPDATE website_price_center_sync_state SET "
                        + "status='CONFIRMED', last_attempt_at=now(), last_confirmed_at=now(), "
                        + "last_error_code=NULL, last_error_summary=NULL, "
                        + "actor_operator_id=COALESCE(?, actor_operator_id), "
                        + "actor_login_code=COALESCE(?, actor_login_code), "
                        + "actor_name=COALESCE(?, actor_name), updated_at=now() "
                        + "WHERE id=1 AND requested_generation=? "
                        + "AND EXISTS (SELECT 1 FROM controlled_price_state cps WHERE cps.id=1 "
                        + "AND cps.global_price_version=?)",
                actor == null ? null : actor.operatorId(),
                actor == null ? null : actor.loginCode(),
                actor == null ? null : actor.name(), generation, globalPriceVersion);
        return updated == 1;
    }

    private boolean updateState(String status, long generation, String code, String summary,
                                CurrentActor actor, boolean confirmed,
                                Long globalPriceVersion, String mappingVersion) {
        String confirmationGuard = confirmed
                ? " AND EXISTS (SELECT 1 FROM controlled_price_state cps WHERE cps.id=1 "
                    + "AND cps.global_price_version=?) "
                    + "AND ?=(SELECT mapping_version FROM public_price_mapping_versions "
                    + "WHERE status='CONFIRMED' ORDER BY confirmed_at DESC NULLS LAST, id DESC LIMIT 1)"
                : "";
        List<Object> args = new java.util.ArrayList<>();
        args.add(status);
        args.add(confirmed);
        args.add(code);
        args.add(summary);
        args.add(actor == null ? null : actor.operatorId());
        args.add(actor == null ? null : actor.loginCode());
        args.add(actor == null ? null : actor.name());
        args.add(generation);
        if (confirmed) {
            args.add(globalPriceVersion);
            args.add(mappingVersion);
        }
        int updated = jdbc.update("UPDATE website_price_center_sync_state SET status=?, last_attempt_at=now(), "
                        + "last_confirmed_at=CASE WHEN ? THEN now() ELSE last_confirmed_at END, "
                        + "last_error_code=?, last_error_summary=?, "
                        + "actor_operator_id=COALESCE(?, actor_operator_id), "
                        + "actor_login_code=COALESCE(?, actor_login_code), "
                        + "actor_name=COALESCE(?, actor_name), updated_at=now() "
                        + "WHERE id=1 AND requested_generation=?" + confirmationGuard,
                args.toArray());
        return updated == 1;
    }

    @Transactional(readOnly = true)
    public State current() {
        return jdbc.queryForObject("SELECT status, requested_generation, last_attempt_at, last_confirmed_at, "
                        + "last_error_code, last_error_summary FROM website_price_center_sync_state WHERE id=1",
                (rs, rowNum) -> new State(PriceCenterService.SyncStatus.valueOf(rs.getString("status")),
                        rs.getLong("requested_generation"),
                        rs.getObject("last_attempt_at", LocalDateTime.class),
                        rs.getObject("last_confirmed_at", LocalDateTime.class),
                        rs.getString("last_error_code"), rs.getString("last_error_summary")));
    }

    @Transactional(readOnly = true)
    public Map<String, RemoteItem> remoteItems() {
        return jdbc.query("SELECT public_item_id::text, website_item_id, price_low, price_high, "
                        + "active, order_requested_active, reason_code, image_url, image_status, admin_url, synced_at "
                        + "FROM website_price_center_item_status",
                (rs, rowNum) -> new RemoteItem(rs.getString("public_item_id"),
                        rs.getString("website_item_id"), rs.getBigDecimal("price_low"),
                        rs.getBigDecimal("price_high"), rs.getBoolean("active"),
                        rs.getBoolean("order_requested_active"), rs.getString("reason_code"),
                        rs.getString("image_url"), rs.getString("image_status"),
                        rs.getString("admin_url"), rs.getObject("synced_at", LocalDateTime.class)))
                .stream().collect(Collectors.toMap(RemoteItem::publicItemId, Function.identity()));
    }

    @Transactional
    public void audit(String action, String publicItemId, Long productId, BigDecimal oldPrice,
                      BigDecimal newPrice, Boolean oldFlag, Boolean newFlag,
                      boolean flagApplied, String outcomeCode, CurrentActor actor) {
        jdbc.update("INSERT INTO website_price_center_audit "
                        + "(action, public_item_id, product_id, old_price, new_price, "
                        + "old_website_public_active, new_website_public_active, website_flag_applied, "
                        + "outcome_code, actor_operator_id, actor_login_code, actor_name) "
                        + "VALUES (?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                action, publicItemId, productId, oldPrice, newPrice, oldFlag, newFlag,
                flagApplied, outcomeCode, actor.operatorId(), actor.loginCode(), actor.name());
    }

    private static String wire(Enum<?> value) {
        return value.name().toLowerCase(java.util.Locale.ROOT);
    }

    public record State(PriceCenterService.SyncStatus status, long requestedGeneration,
                        LocalDateTime lastAttemptAt,
                        LocalDateTime lastConfirmedAt, String lastErrorCode, String lastErrorSummary) {
        public State(PriceCenterService.SyncStatus status, LocalDateTime lastAttemptAt,
                     LocalDateTime lastConfirmedAt, String lastErrorCode, String lastErrorSummary) {
            this(status, 0L, lastAttemptAt, lastConfirmedAt, lastErrorCode, lastErrorSummary);
        }
    }

    public record RemoteItem(String publicItemId, String websiteItemId, BigDecimal priceLow,
                             BigDecimal priceHigh, boolean active, boolean orderRequestedActive,
                             String reasonCode, String image, String imageStatus, String adminUrl,
                             LocalDateTime syncedAt) {
    }
}
