package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

/** 手动、单品文案、PATCH 后、五分钟任务共同使用的唯一完整快照路径。 */
@Service
@Slf4j
public class PriceCenterSyncService {
    static final String PRODUCT_FEED_PATH = "/api/site/v1/integrations/order/product-feed";
    static final String STATUS_PATH = "/api/site/v1/integrations/order/public-catalog-status";
    static final String SELECT_ALL_PRODUCTS =
            "SELECT id, canonical_code, name, unit_price, unit, category, sort_order, "
                    + "is_active, auto_created, row_version, updated_at FROM products ORDER BY id";
    static final String SELECT_PUBLIC_PRODUCTS =
            "SELECT canonical_code, COALESCE(website_sort_order, sort_order) AS website_sort_order, "
                    + "COALESCE(NULLIF(BTRIM(website_display_name_ja), ''), name) AS website_display_name_ja, "
                    + "COALESCE(NULLIF(BTRIM(website_category), ''), category) AS website_category, "
                    + "website_display_mode, website_price_low, website_price_high "
                    + "FROM products WHERE website_public_active=true "
                    + "ORDER BY COALESCE(website_sort_order, sort_order),id";

    static final RowMapper<ProductFeedWireBuilder.ProductRow> PRODUCT_ROW = (rs, rowNum) ->
            new ProductFeedWireBuilder.ProductRow(rs.getLong("id"), rs.getString("canonical_code"),
                    rs.getString("name"), rs.getBigDecimal("unit_price"), rs.getString("unit"),
                    rs.getString("category"), rs.getInt("sort_order"),
                    rs.getObject("is_active", Boolean.class), rs.getBoolean("auto_created"),
                    rs.getLong("row_version"), rs.getObject("updated_at", LocalDateTime.class));

    static final RowMapper<ProductFeedWireBuilder.PublicProductControl> PUBLIC_PRODUCT_ROW =
            (rs, rowNum) -> new ProductFeedWireBuilder.PublicProductControl(
                    rs.getString("canonical_code"), true, rs.getInt("website_sort_order"),
                    rs.getString("website_display_name_ja"), rs.getString("website_category"),
                    rs.getString("website_display_mode"),
                    rs.getObject("website_price_low", Long.class),
                    rs.getObject("website_price_high", Long.class));

    private final JdbcTemplate jdbc;
    private final PriceCenterMappingService mappings;
    private final CatalogPublisher publisher;
    private final PriceCenterStateRepository state;
    private final boolean productPublicControlEnabled;

    @Autowired
    public PriceCenterSyncService(JdbcTemplate jdbc, PriceCenterMappingService mappings,
                                  CatalogPublisher publisher, PriceCenterStateRepository state,
                                  @Value("${app.price-center.product-public-control.enabled:false}")
                                  boolean productPublicControlEnabled) {
        this.jdbc = jdbc;
        this.mappings = mappings;
        this.publisher = publisher;
        this.state = state;
        this.productPublicControlEnabled = productPublicControlEnabled;
    }

    public PriceCenterSyncService(JdbcTemplate jdbc, PriceCenterMappingService mappings,
                                  CatalogPublisher publisher, PriceCenterStateRepository state) {
        this(jdbc, mappings, publisher, state, false);
    }

    public synchronized SyncResult synchronize(CurrentActor actor, long generation) {
        if (!productPublicControlEnabled) {
            return retry(actor, generation, PriceCenterService.ErrorCode.PRODUCT_PUBLIC_CONTROL_DISABLED,
                    "商品级官网公开控制尚未启用，完整快照未发送");
        }
        try {
            Long globalPriceVersion = jdbc.queryForObject(
                    "SELECT global_price_version FROM controlled_price_state WHERE id=1", Long.class);
            if (globalPriceVersion == null) throw new IllegalStateException("受控价格版本行不存在");
            List<ProductFeedWireBuilder.ProductRow> rows = jdbc.query(SELECT_ALL_PRODUCTS, PRODUCT_ROW);
            List<ProductFeedWireBuilder.PublicProductControl> controls = jdbc.query(
                    SELECT_PUBLIC_PRODUCTS, PUBLIC_PRODUCT_ROW);
            String eventId = UUID.randomUUID().toString();
            long seconds = System.currentTimeMillis() / 1000;
            byte[] body = ProductFeedWireBuilder.buildProductPublicSnapshot(rows, controls, eventId, seconds);
            CatalogPublisher.PublisherResponse sent =
                    publisher.post(PRODUCT_FEED_PATH, body, eventId, seconds);
            if (sent.status() < 200 || sent.status() >= 300) {
                return retry(actor, generation, PriceCenterService.ErrorCode.FEED_HTTP_REJECTED,
                        "官网 product feed 未接受完整快照");
            }

            String statusEventId = UUID.randomUUID().toString();
            CatalogPublisher.PublisherResponse read = publisher.get(
                    STATUS_PATH, statusEventId, System.currentTimeMillis() / 1000);
            if (read.status() < 200 || read.status() >= 300) {
                return retry(actor, generation, PriceCenterService.ErrorCode.STATUS_HTTP_REJECTED,
                        "官网状态端点暂未确认完整快照");
            }
            WebsiteCatalogStatusParser.Status remote = WebsiteCatalogStatusParser.parse(read.body());
            Map<String, ProductFeedWireBuilder.ProductRow> rowsByCode = rows.stream()
                    .collect(Collectors.toMap(ProductFeedWireBuilder.ProductRow::canonicalCode,
                            java.util.function.Function.identity()));
            Map<String, ProductFeedWireBuilder.PublicProductControl> desired = controls.stream()
                    .collect(Collectors.toMap(ProductFeedWireBuilder.PublicProductControl::sourceProductId,
                            java.util.function.Function.identity()));
            Map<String, WebsiteCatalogStatusParser.ProductItem> remoteByCode = remote.productItems().stream()
                    .collect(Collectors.toMap(WebsiteCatalogStatusParser.ProductItem::sourceProductId,
                            java.util.function.Function.identity()));
            boolean applied = remoteByCode.entrySet().stream().allMatch(entry ->
                    desired.containsKey(entry.getKey()) == entry.getValue().orderRequestedActive());
            if (!applied || desired.size() != remoteByCode.values().stream()
                    .filter(WebsiteCatalogStatusParser.ProductItem::orderRequestedActive).count()) {
                return retry(actor, generation, PriceCenterService.ErrorCode.STATUS_NOT_APPLIED,
                        "官网状态尚未应用最新的商品级公开控制");
            }
            // 逐品投影（V67 隔離改造）: allMatch で bool に潰さず、商品ごとの判定と
            // 理由を持ち帰る。1 商品の失配が他の商品の「已同步」を巻き添えにしない。
            Map<String, PriceCenterStateRepository.ProductProjectionOutcome> outcomes =
                    new java.util.LinkedHashMap<>();
            for (ProductFeedWireBuilder.PublicProductControl control : controls) {
                outcomes.put(control.sourceProductId(), projectProduct(control,
                        rowsByCode.get(control.sourceProductId()),
                        remoteByCode.get(control.sourceProductId())));
            }
            long mismatchCount = outcomes.values().stream()
                    .filter(outcome -> !outcome.matched()).count();
            Long currentPriceVersion = jdbc.queryForObject(
                    "SELECT global_price_version FROM controlled_price_state WHERE id=1", Long.class);
            if (currentPriceVersion == null || currentPriceVersion.longValue() != globalPriceVersion) {
                return retry(actor, generation, PriceCenterService.ErrorCode.SNAPSHOT_CHANGED,
                        "同步期间内部映射或价格版本已变化，系统会按最新快照重试");
            }
            // 回执と逐品判定は確認の前に落库する — 旧実装は失配時に retry() で即返し、
            // 回执を丸ごと捨てていた（商品級キャッシュが更新されず、どの商品が原因か
            // 誰にも見えない）。generation CAS は recordRemoteStatus 内で行われる。
            if (!state.recordRemoteStatus(remote, generation, outcomes)) {
                return superseded();
            }
            if (mismatchCount == 0) {
                if (!state.markProductConfirmed(actor, generation, globalPriceVersion)) {
                    return retry(actor, generation, PriceCenterService.ErrorCode.SNAPSHOT_CHANGED,
                            "同步期间内部映射或价格版本已变化，系统会按最新快照重试");
                }
                return new SyncResult(PriceCenterService.SyncStatus.CONFIRMED, null);
            }
            // 名册は適用済み・価格版本は安定 = 快照そのものは届いている。全局は
            // CONFIRMED（+ 件数付き error_code）に留め、失配の詳細は商品級の行が語る。
            // RETRYING にしない: 同じ快照を再送しても逐品失配は変わらず、他の全商品を
            // 「待重试」に巻き込むだけ（2026-08-30 の超硬事故の形そのもの）。
            if (!state.markProductConfirmedWithMismatch(actor, generation, globalPriceVersion,
                    (int) mismatchCount)) {
                return retry(actor, generation, PriceCenterService.ErrorCode.SNAPSHOT_CHANGED,
                        "同步期间内部映射或价格版本已变化，系统会按最新快照重试");
            }
            return new SyncResult(PriceCenterService.SyncStatus.CONFIRMED,
                    PriceCenterService.ErrorCode.PRODUCT_PROJECTION_MISMATCH);
        } catch (CatalogPublisher.PublisherDisabledException e) {
            return retry(actor, generation, PriceCenterService.ErrorCode.PUBLISHER_DISABLED,
                    "官网同步尚未启用，系统会自动重试");
        } catch (CatalogPublisher.PublisherTransportException e) {
            return retry(actor, generation, PriceCenterService.ErrorCode.TRANSPORT_ERROR,
                    "官网连接暂时失败，系统会自动重试");
        } catch (ProductFeedWireBuilder.UnknownUnitException e) {
            return retry(actor, generation, PriceCenterService.ErrorCode.UNKNOWN_UNIT,
                    "内部商品单位无法安全转换，完整快照未发送");
        } catch (WebsiteCatalogStatusParser.InvalidStatusException e) {
            return retry(actor, generation, PriceCenterService.ErrorCode.STATUS_INVALID,
                    "官网状态响应不符合固定 18 项合同");
        } catch (RuntimeException e) {
            log.error("price-center full sync failed with a safe internal error code", e);
            return retry(actor, generation, PriceCenterService.ErrorCode.SYNC_UNEXPECTED,
                    "完整快照同步暂时失败，系统会自动重试");
        }
    }

    /**
     * 1 商品の投影判定。失配は最初に見つかった軸のコードで返す（複数軸が同時に
     * 食い違っても 1 コード — 画面は「何かが違う」と「どこを見るか」が分かれば足りる）。
     *
     * <p>価格比較はモードで分岐する。reference/highest は low==high==HALF_UP(unit_price)、
     * range は V67 の専用列、quote は価格を比べない（官网は内部価を列に保持するが
     * 公開はしない — そこは官网の勝手であり、こちらの検証対象は表示契約だけ）。
     * expectedActive は全モード共通で isActive && price&gt;0 — 官网側 desiredActive の
     * 門（source.price &gt; 0）を鏡写しにする。0 円商品は官网が価格列を触らず隠すので、
     * 単価モードでも価格比較は expectedPrice &gt; 0 のときだけ行う。</p>
     */
    private static PriceCenterStateRepository.ProductProjectionOutcome projectProduct(
            ProductFeedWireBuilder.PublicProductControl control,
            ProductFeedWireBuilder.ProductRow row,
            WebsiteCatalogStatusParser.ProductItem website) {
        if (row == null || website == null) {
            return PriceCenterStateRepository.ProductProjectionOutcome.mismatch(
                    "MISSING_RECEIPT", "官网回执缺少该商品（名册检查后理论上不可达）");
        }
        String mode = control.displayMode();
        String remoteMode = website.displayModeOrDefault();
        if (!mode.equals(remoteMode)) {
            return PriceCenterStateRepository.ProductProjectionOutcome.mismatch(
                    "DISPLAY_MODE_MISMATCH", "展示方式未生效（官网当前=" + remoteMode + "）");
        }
        long expectedPrice = ProductFeedWireBuilder.priceFor(row.unitPrice());
        boolean priceMatches = switch (mode) {
            case "range" -> equalsNumber(website.priceLow(), control.priceLow())
                    && equalsNumber(website.priceHigh(), control.priceHigh());
            case "quote" -> true;
            default -> expectedPrice <= 0
                    || (equalsNumber(website.priceLow(), expectedPrice)
                        && equalsNumber(website.priceHigh(), expectedPrice));
        };
        if (!priceMatches) {
            return PriceCenterStateRepository.ProductProjectionOutcome.mismatch(
                    "range".equals(mode) ? "RANGE_MISMATCH" : "PRICE_MISMATCH",
                    "官网价格与本地不一致");
        }
        boolean expectedActive = Boolean.TRUE.equals(row.isActive()) && expectedPrice > 0;
        boolean stateMatches = expectedActive
                ? website.active()
                    && website.reasonCode() == WebsiteCatalogStatusParser.ProductReasonCode.ACTIVE
                : !website.active();
        if (!stateMatches || !website.orderRequestedActive()) {
            return PriceCenterStateRepository.ProductProjectionOutcome.mismatch(
                    "STATE_MISMATCH", "官网公开状态与本地期望不一致");
        }
        if (control.sortOrder() != website.sortOrder()) {
            return PriceCenterStateRepository.ProductProjectionOutcome.mismatch(
                    "SORT_ORDER_MISMATCH", "官网排序未生效");
        }
        if (!ProductFeedWireBuilder.unitFor(row.unit(), row.id()).equals(website.unit())) {
            return PriceCenterStateRepository.ProductProjectionOutcome.mismatch(
                    "UNIT_MISMATCH", "官网单位与本地不一致");
        }
        return PriceCenterStateRepository.ProductProjectionOutcome.ok();
    }

    private SyncResult retry(CurrentActor actor, long generation,
                             PriceCenterService.ErrorCode code, String summary) {
        return state.markRetrying(actor, generation, code.name(), summary)
                ? new SyncResult(PriceCenterService.SyncStatus.RETRYING, code)
                : superseded();
    }

    private static SyncResult superseded() {
        return new SyncResult(PriceCenterService.SyncStatus.SYNCING, null);
    }

    private static boolean equalsNumber(BigDecimal actual, long expected) {
        return actual != null && actual.compareTo(BigDecimal.valueOf(expected)) == 0;
    }

    public record SyncResult(PriceCenterService.SyncStatus status, PriceCenterService.ErrorCode errorCode) {
    }
}
