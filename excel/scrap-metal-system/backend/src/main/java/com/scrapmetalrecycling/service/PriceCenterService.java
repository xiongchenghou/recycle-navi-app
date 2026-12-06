package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 官网价格中心的固定 18 项 read/save/sync 应用服务。 */
@Service
public class PriceCenterService {
    private final JdbcTemplate jdbc;
    private final ProductService products;
    private final PriceCenterMappingService mappings;
    private final PriceCenterStateRepository state;
    private final PriceCenterSyncDispatcher dispatcher;

    public PriceCenterService(JdbcTemplate jdbc, ProductService products,
                              PriceCenterMappingService mappings, PriceCenterStateRepository state,
                              PriceCenterSyncDispatcher dispatcher) {
        this.jdbc = jdbc;
        this.products = products;
        this.mappings = mappings;
        this.state = state;
        this.dispatcher = dispatcher;
    }

    @Transactional(readOnly = true)
    public CenterView items() {
        PriceCenterMappingService.MappingSnapshot mapping = mappings.loadLatestConfirmed();
        PriceCenterStateRepository.State sync = state.current();
        Map<String, PriceCenterStateRepository.RemoteItem> remote = state.remoteItems();
        List<ItemView> items = mapping.items().stream().map(item -> {
            PriceCenterStateRepository.RemoteItem website = remote.get(item.publicItemId());
            InternalView internal = item.productId() == null ? null : new InternalView(
                    item.productId(), item.canonicalCode(), item.productName(), item.unitPrice(),
                    Boolean.TRUE.equals(item.productActive()), Boolean.TRUE.equals(item.websitePublicActive()));
            WebsiteView websiteView = website == null ? null : new WebsiteView(
                    website.websiteItemId(), website.priceLow(), website.priceHigh(), website.active(),
                    website.orderRequestedActive(), website.reasonCode(), website.image(),
                    website.imageStatus(), website.adminUrl(), website.syncedAt());
            return new ItemView(item.publicItemId(), item.slug(), item.nameJa(), item.displayMode(),
                    item.unit(), item.sortOrder(), internal,
                    new MappingView(mapping.mappingVersion(), item.reasonCode()), websiteView);
        }).toList();
        return new CenterView(sync.status(), sync.lastErrorCode(), sync.lastErrorSummary(),
                mapping.ready(), mapping.mappingVersion(), mapping.globalReason(), items);
    }

    /** 商品级日常操作面。旧 {@link #items()} 仅保留给迁移核对，不再是日常入口。 */
    @Transactional(readOnly = true)
    public ProductCenterView productItems() {
        PriceCenterStateRepository.State sync = state.current();
        List<ProductItemView> items = jdbc.query(
                "SELECT p.id,p.canonical_code,p.name,p.unit_price,p.unit,p.category,p.is_active,p.row_version, "
                        + "p.website_public_active,p.website_display_name_ja,p.website_category, "
                        + "COALESCE(p.website_sort_order,p.sort_order) AS website_sort_order, "
                        + "p.website_display_mode,p.website_price_low,p.website_price_high, "
                        + "s.website_item_id,s.price_low,s.price_high,s.active AS website_active, "
                        + "s.order_requested_active,s.reason_code, "
                        + "s.display_mode AS website_display_mode_echo,s.projection_state,s.mismatch_code, "
                        + "s.image_url,s.image_status,s.admin_url,s.synced_at "
                        + "FROM products p LEFT JOIN website_price_center_product_status s ON s.product_id=p.id "
                        + "ORDER BY COALESCE(p.website_sort_order,p.sort_order),p.id",
                (rs, rowNum) -> new ProductItemView(
                        rs.getLong("id"), rs.getString("canonical_code"), rs.getString("name"),
                        rs.getBigDecimal("unit_price"), rs.getString("unit"), rs.getString("category"),
                        Boolean.TRUE.equals(rs.getObject("is_active", Boolean.class)), rs.getLong("row_version"),
                        Boolean.TRUE.equals(rs.getObject("website_public_active", Boolean.class)),
                        rs.getString("website_display_name_ja"), rs.getString("website_category"),
                        rs.getInt("website_sort_order"),
                        rs.getString("website_display_mode"),
                        rs.getObject("website_price_low", Long.class),
                        rs.getObject("website_price_high", Long.class),
                        rs.getString("website_item_id"),
                        rs.getBigDecimal("price_low"), rs.getBigDecimal("price_high"),
                        rs.getObject("website_active", Boolean.class),
                        rs.getObject("order_requested_active", Boolean.class), rs.getString("reason_code"),
                        rs.getString("website_display_mode_echo"), rs.getString("projection_state"),
                        rs.getString("mismatch_code"),
                        rs.getString("image_url"), rs.getString("image_status"), rs.getString("admin_url"),
                        rs.getObject("synced_at", LocalDateTime.class)));
        CutoverComparison cutover = compareCutover(mappings.loadLatestConfirmed(), items);
        return new ProductCenterView(sync.status(), sync.lastErrorCode(), sync.lastErrorSummary(), cutover, items);
    }

    /**
     * 首次商品级切换的只读门禁。旧固定 18 项与当前新公开清单必须完全一致，
     * 才能进入后续发布审批；这里只报告事实，不在应用内打开生产开关。
     */
    static CutoverComparison compareCutover(PriceCenterMappingService.MappingSnapshot mapping,
                                             List<ProductItemView> products) {
        Map<Long, ProductItemView> productById = new HashMap<>();
        for (ProductItemView product : products) {
            productById.put(product.productId(), product);
        }
        Set<Long> legacyProductIds = new HashSet<>();
        List<CutoverRow> rows = new ArrayList<>();
        int matched = 0;
        int removed = 0;
        int invalid = 0;

        for (PriceCenterMappingService.MappingItem legacy : mapping.items()) {
            if (legacy.productId() != null) {
                legacyProductIds.add(legacy.productId());
            }
            ProductItemView product = legacy.productId() == null ? null : productById.get(legacy.productId());
            CutoverResult result;
            if (legacy.reasonCode() != PriceCenterMappingService.MappingReason.READY) {
                result = CutoverResult.INVALID;
                invalid++;
            } else if (product != null && product.websitePublicActive()) {
                result = CutoverResult.MATCHED;
                matched++;
            } else {
                result = CutoverResult.REMOVED;
                removed++;
            }
            rows.add(new CutoverRow(legacy.publicItemId(), legacy.nameJa(), legacy.productId(),
                    product == null ? legacy.canonicalCode() : product.canonicalCode(),
                    product == null ? legacy.productName() : product.name(), result,
                    legacy.reasonCode()));
        }

        int added = 0;
        int newPublicCount = 0;
        for (ProductItemView product : products) {
            if (!product.websitePublicActive()) {
                continue;
            }
            newPublicCount++;
            if (!legacyProductIds.contains(product.productId())) {
                added++;
                rows.add(new CutoverRow(null, null, product.productId(), product.canonicalCode(),
                        product.name(), CutoverResult.ADDED, null));
            }
        }

        boolean readyForApproval = mapping.ready()
                && mapping.items().size() == PriceCenterCatalog.items().size()
                && newPublicCount == PriceCenterCatalog.items().size()
                && matched == PriceCenterCatalog.items().size()
                && added == 0 && removed == 0 && invalid == 0;
        return new CutoverComparison(mapping.mappingVersion(), mapping.ready(), readyForApproval,
                mapping.items().size(), newPublicCount, matched, added, removed, invalid, List.copyOf(rows));
    }

    @Transactional(readOnly = true)
    public List<ProductHistoryEntry> productHistory(long productId, CurrentActor actor) {
        requireActor(actor);
        return jdbc.query("SELECT action,old_price,new_price,old_website_public_active,new_website_public_active,"
                        + "actor_name,outcome_code,created_at FROM website_price_center_audit "
                        + "WHERE product_id=? ORDER BY created_at DESC,id DESC LIMIT 10", (rs, rowNum) ->
                new ProductHistoryEntry(rs.getObject("created_at", LocalDateTime.class), rs.getString("action"),
                        rs.getBigDecimal("old_price"), rs.getBigDecimal("new_price"),
                        rs.getObject("old_website_public_active", Boolean.class),
                        rs.getObject("new_website_public_active", Boolean.class), rs.getString("actor_name"),
                        rs.getString("outcome_code")), productId);
    }

    @Transactional(readOnly = true)
    public List<GlobalHistoryEntry> globalHistory(String source, String actorName, Integer limit, CurrentActor actor) {
        requireActor(actor);
        if (source != null && !source.isBlank() && !"PRICE_CENTER".equals(source) && !"PRICE_RELATION".equals(source)) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.PRODUCT_BATCH_INVALID, "履歴の種別が不正です");
        }
        int boundedLimit = limit == null ? 100 : limit;
        if (boundedLimit < 1 || boundedLimit > 200) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.PRODUCT_BATCH_INVALID, "履歴件数は 1〜200 件で指定してください");
        }
        StringBuilder sql = new StringBuilder("SELECT * FROM ("
                + "SELECT 'PRICE_CENTER' AS source,a.product_id,p.canonical_code,p.name,a.action,a.old_price,a.new_price,"
                + "a.old_website_public_active,a.new_website_public_active,a.actor_name,a.outcome_code,a.created_at "
                + "FROM website_price_center_audit a LEFT JOIN products p ON p.id=a.product_id "
                + "UNION ALL "
                + "SELECT 'PRICE_RELATION' AS source,a.dependent_product_id AS product_id,p.canonical_code,p.name,a.action,"
                + "NULL AS old_price,NULL AS new_price,NULL AS old_website_public_active,NULL AS new_website_public_active,"
                + "a.actor_name,'SAVED' AS outcome_code,a.created_at "
                + "FROM product_price_relation_audit a LEFT JOIN products p ON p.id=a.dependent_product_id"
                + ") h WHERE 1=1");
        List<Object> parameters = new ArrayList<>();
        if (source != null && !source.isBlank()) {
            sql.append(" AND source=?");
            parameters.add(source);
        }
        if (actorName != null && !actorName.isBlank()) {
            sql.append(" AND actor_name ILIKE ?");
            parameters.add("%" + actorName.trim() + "%");
        }
        sql.append(" ORDER BY created_at DESC LIMIT ?");
        parameters.add(boundedLimit);
        return jdbc.query(sql.toString(), (rs, rowNum) -> new GlobalHistoryEntry(
                rs.getObject("created_at", LocalDateTime.class), rs.getString("source"), rs.getLong("product_id"),
                rs.getString("canonical_code"), rs.getString("name"), rs.getString("action"),
                rs.getBigDecimal("old_price"), rs.getBigDecimal("new_price"),
                rs.getObject("old_website_public_active", Boolean.class),
                rs.getObject("new_website_public_active", Boolean.class), rs.getString("actor_name"),
                rs.getString("outcome_code")), parameters.toArray());
    }

    /** 每次从已保存的当前名册生成模板，避免员工在旧模板上误改。 */
    @Transactional(readOnly = true)
    public byte[] productImportTemplate(CurrentActor actor) {
        requireActor(actor);
        List<ProductImportRow> rows = jdbc.query("SELECT canonical_code,name,unit,is_active,unit_price,"
                        + "website_public_active,row_version FROM products ORDER BY id",
                (rs, rowNum) -> new ProductImportRow(rs.getString("canonical_code"), rs.getString("name"),
                        rs.getString("unit"), Boolean.TRUE.equals(rs.getObject("is_active", Boolean.class)),
                        rs.getBigDecimal("unit_price"),
                        Boolean.TRUE.equals(rs.getObject("website_public_active", Boolean.class)),
                        rs.getLong("row_version")));
        return new ProductPriceCenterSpreadsheet().writeTemplate(rows);
    }

    @Transactional
    public PatchResult save(long productId, PatchRequest request, CurrentActor actor) {
        requireActor(actor);
        validatePrice(request == null ? null : request.price());
        if (request.websitePublicActive() == null) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.WEBSITE_FLAG_REQUIRED,
                    "websitePublicActive は必須です");
        }
        PriceCenterMappingService.MappingSnapshot mapping = mappings.loadLatestConfirmed();
        List<PriceCenterMappingService.MappingRow> productRows = mapping.rowsForProduct(productId);
        if (productRows.isEmpty()) {
            throw error(HttpStatus.NOT_FOUND, ErrorCode.PRODUCT_NOT_MAPPED,
                    "固定 18 項に対応する商品ではありません");
        }
        List<Map<String, Object>> dbRows = jdbc.queryForList(
                "SELECT unit_price, is_active, website_public_active FROM products WHERE id=?", productId);
        if (dbRows.isEmpty()) {
            throw error(HttpStatus.NOT_FOUND, ErrorCode.PRODUCT_NOT_FOUND, "商品が見つかりません");
        }
        Map<String, Object> before = dbRows.get(0);
        BigDecimal oldPrice = (BigDecimal) before.get("unit_price");
        Boolean oldFlag = (Boolean) before.get("website_public_active");

        try {
            products.applyPriceCenterPrice(productId, request.price(), actor.name(), "官网価格中心");
        } catch (IllegalArgumentException e) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_PRICE,
                    "価格は正の整数で入力してください");
        }
        // 関連価格の従属商品を追従させる（V55・2026-09-29「自动跟随」）。価格検査の catch の外に置く ——
        // 従属が 0 円以下になる時の理由を「正の整数で」に化けさせない
        products.propagateRelatedPrices(List.of(productId), actor.name());

        List<String> publicIds = productRows.stream().map(PriceCenterMappingService.MappingRow::publicItemId)
                .distinct().sorted().toList();
        String publicItemId = publicIds.size() == 1 ? publicIds.get(0) : null;
        PriceCenterMappingService.MappingItem mapped = publicItemId == null
                ? null : mapping.byPublicItemId(publicItemId);
        boolean flagApplied = mapping.ready() && mapped != null && mapped.productId() != null
                && mapped.productId() == productId
                && mapped.reasonCode() == PriceCenterMappingService.MappingReason.READY;
        String outcome = flagApplied ? "SAVED" : (!mapping.ready() ? mapping.globalReason().name()
                : mapped == null ? PriceCenterMappingService.MappingReason.MAPPING_PRODUCT_DUPLICATE.name()
                : mapped.reasonCode().name());
        Boolean effectiveFlag = oldFlag;
        if (flagApplied) {
            jdbc.update("UPDATE products SET website_public_active=? WHERE id=?",
                    request.websitePublicActive(), productId);
            effectiveFlag = request.websitePublicActive();
        }
        state.audit("PRICE_CENTER_SAVE", publicItemId, productId, oldPrice, request.price(),
                oldFlag, effectiveFlag, flagApplied, outcome, actor);
        long generation = state.requestSync(actor);
        scheduleAfterCommit(actor, generation);
        return new PatchResult(productId, request.price(), true, effectiveFlag,
                request.websitePublicActive(), flagApplied, flagApplied ? null : outcome,
                SyncStatus.SYNCING);
    }

    /**
     * 商品级单项保存。价格和官网公开偏好在同一事务写入，官网发送在 commit 后异步进行；
     * 因此官网暂时不可用绝不回滚内部订单价格。
     */
    @Transactional
    public ProductPatchResult saveProduct(long productId, ProductPatchRequest request, CurrentActor actor) {
        requireActor(actor);
        validatePrice(request == null ? null : request.price());
        if (request.websitePublicActive() == null) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.WEBSITE_FLAG_REQUIRED,
                    "websitePublicActive は必須です");
        }
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT unit_price,website_public_active,row_version FROM products WHERE id=? FOR UPDATE", productId);
        if (rows.isEmpty()) {
            throw error(HttpStatus.NOT_FOUND, ErrorCode.PRODUCT_NOT_FOUND, "商品が見つかりません");
        }
        Map<String, Object> before = rows.getFirst();
        BigDecimal oldPrice = (BigDecimal) before.get("unit_price");
        Boolean oldFlag = (Boolean) before.get("website_public_active");

        validateDisplayModePatch(request);
        try {
            products.applyPriceCenterPrice(productId, request.price(), actor.name(), "官网価格中心");
        } catch (IllegalArgumentException e) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_PRICE,
                    "価格は1以上99,999,999以下の整数で入力してください");
        }
        products.propagateRelatedPrices(List.of(productId), actor.name());
        int updated = applyWebsitePresentation(productId, request);
        if (updated != 1) throw new IllegalStateException("商品级官网设置を保存できませんでした");

        state.audit("PRODUCT_SAVE", null, productId, oldPrice, request.price(), oldFlag,
                request.websitePublicActive(), true, "SAVED", actor);
        long generation = state.requestSync(actor);
        scheduleAfterCommit(actor, generation);
        return new ProductPatchResult(productId, request.price(), request.websitePublicActive(),
                request.displayNameJa(), request.websiteCategory(), request.websiteSortOrder(),
                SyncStatus.SYNCING);
    }

    /**
     * 商品级日常页面的一次确认入口。每一行用页面取得的 rowVersion 做乐观锁：
     * 已被其他员工修改的行只返回冲突，其余行仍在这一个事务中一起保存，并只请求一次完整快照同步。
     */
    @Transactional
    public ProductBatchPatchResult saveProducts(ProductBatchPatchRequest request, CurrentActor actor) {
        requireActor(actor);
        if (request == null || request.items() == null || request.items().isEmpty()) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.PRODUCT_BATCH_REQUIRED, "保存する商品を選択してください");
        }
        Set<Long> ids = new HashSet<>();
        for (ProductPatchCommand command : request.items()) {
            if (command == null || command.patch() == null || command.productId() <= 0
                    || command.expectedRowVersion() < 0 || !ids.add(command.productId())) {
                throw error(HttpStatus.BAD_REQUEST, ErrorCode.PRODUCT_BATCH_INVALID,
                        "商品、行バージョン、保存内容を重複なく指定してください");
            }
            validateProductPatch(command.patch());
        }

        List<ProductPatchCommand> commands = request.items().stream()
                .sorted(java.util.Comparator.comparingLong(ProductPatchCommand::productId)).toList();
        validateFinalPublicSortOrders(commands);
        List<ProductPatchResult> saved = new java.util.ArrayList<>();
        List<ProductConflict> conflicts = new java.util.ArrayList<>();
        for (ProductPatchCommand command : commands) {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT unit_price,website_public_active,is_active,row_version FROM products WHERE id=? FOR UPDATE",
                    command.productId());
            if (rows.isEmpty()) {
                throw error(HttpStatus.NOT_FOUND, ErrorCode.PRODUCT_NOT_FOUND, "商品が見つかりません");
            }
            Map<String, Object> before = rows.getFirst();
            long currentRowVersion = ((Number) before.get("row_version")).longValue();
            if (currentRowVersion != command.expectedRowVersion()) {
                conflicts.add(new ProductConflict(command.productId(), command.expectedRowVersion(), currentRowVersion));
                continue;
            }
            if (command.patch().websitePublicActive() && !Boolean.TRUE.equals(before.get("is_active"))) {
                throw error(HttpStatus.BAD_REQUEST, ErrorCode.WEBSITE_PUBLICATION_NOT_ALLOWED,
                        "内部停止中の商品は官网公開できません");
            }

            BigDecimal oldPrice = (BigDecimal) before.get("unit_price");
            Boolean oldFlag = (Boolean) before.get("website_public_active");
            try {
                products.applyPriceCenterPrice(command.productId(), command.patch().price(), actor.name(), "官网価格中心");
            } catch (IllegalArgumentException e) {
                throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_PRICE,
                        "価格は1以上99,999,999以下の整数で入力してください");
            }
            int updated = applyWebsitePresentation(command.productId(), command.patch());
            if (updated != 1) throw new IllegalStateException("商品级官网设置を保存できませんでした");
            state.audit("PRODUCT_SAVE", null, command.productId(), oldPrice, command.patch().price(), oldFlag,
                    command.patch().websitePublicActive(), true, "SAVED", actor);
            saved.add(new ProductPatchResult(command.productId(), command.patch().price(),
                    command.patch().websitePublicActive(), command.patch().displayNameJa(),
                    command.patch().websiteCategory(), command.patch().websiteSortOrder(), SyncStatus.SYNCING));
        }
        // 関連価格の追従は一括の後でまとめて行う。途中で従属商品を書くと、同じ一括に入っている
        // その商品の行バージョンが上がって「競合」に化けるため
        products.propagateRelatedPrices(saved.stream().map(ProductPatchResult::productId).toList(), actor.name());
        SyncStatus syncStatus = SyncStatus.CONFIRMED;
        if (!saved.isEmpty()) {
            long generation = state.requestSync(actor);
            scheduleAfterCommit(actor, generation);
            syncStatus = SyncStatus.SYNCING;
        }
        return new ProductBatchPatchResult(saved, conflicts, syncStatus);
    }

    /**
     * 全商品を同一事务で锁定し、非冲突行だけを反映した最終状態で公开順の重複を拒否する。
     * これにより二商品の順序交換は許可しつつ、片方が并发冲突した場合も残る側だけで
     * 重複した順序を作らない。
     */
    private void validateFinalPublicSortOrders(List<ProductPatchCommand> commands) {
        Map<Long, ProductSortState> finalState = new java.util.LinkedHashMap<>();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,website_public_active,COALESCE(website_sort_order,sort_order) AS website_sort_order,"
                        + "row_version FROM products ORDER BY id FOR UPDATE");
        for (Map<String, Object> row : rows) {
            finalState.put(((Number) row.get("id")).longValue(), new ProductSortState(
                    Boolean.TRUE.equals(row.get("website_public_active")),
                    ((Number) row.get("website_sort_order")).intValue(),
                    ((Number) row.get("row_version")).longValue()));
        }
        for (ProductPatchCommand command : commands) {
            ProductSortState current = finalState.get(command.productId());
            if (current == null) {
                throw error(HttpStatus.NOT_FOUND, ErrorCode.PRODUCT_NOT_FOUND, "商品が見つかりません");
            }
            if (current.rowVersion() == command.expectedRowVersion()) {
                finalState.put(command.productId(), new ProductSortState(
                        command.patch().websitePublicActive(), command.patch().websiteSortOrder(), current.rowVersion()));
            }
        }
        Map<Integer, Long> owners = new java.util.HashMap<>();
        for (Map.Entry<Long, ProductSortState> entry : finalState.entrySet()) {
            ProductSortState product = entry.getValue();
            if (!product.websitePublicActive()) continue;
            Long existing = owners.putIfAbsent(product.websiteSortOrder(), entry.getKey());
            if (existing != null) {
                throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_WEBSITE_SORT_ORDER,
                        "官网公開商品の順序は重複できません");
            }
        }
    }

    /** 上传前的只读检查。完整名册、身份字段和行版本任一不一致均拒绝，绝不静默下架遗漏商品。 */
    @Transactional(readOnly = true)
    public ProductImportPreview previewProductImport(ProductImportRequest request, CurrentActor actor) {
        requireActor(actor);
        if (request == null || request.items() == null || request.items().isEmpty()) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.PRODUCT_IMPORT_ROSTER_MISMATCH,
                    "完整商品名册をアップロードしてください");
        }
        List<ProductImportSource> current = jdbc.query("SELECT id,canonical_code,name,unit,is_active,unit_price,"
                        + "website_public_active,row_version FROM products ORDER BY id",
                (rs, rowNum) -> new ProductImportSource(rs.getLong("id"), rs.getString("canonical_code"),
                        rs.getString("name"), rs.getString("unit"),
                        Boolean.TRUE.equals(rs.getObject("is_active", Boolean.class)),
                        rs.getBigDecimal("unit_price"),
                        Boolean.TRUE.equals(rs.getObject("website_public_active", Boolean.class)),
                        rs.getLong("row_version")));
        if (current.size() != request.items().size()) {
            throw error(HttpStatus.CONFLICT, ErrorCode.PRODUCT_IMPORT_ROSTER_MISMATCH,
                    "商品行数が現在の完全名册と一致しません");
        }
        Map<String, ProductImportRow> uploaded = new java.util.HashMap<>();
        for (ProductImportRow row : request.items()) {
            if (row == null || row.canonicalCode() == null || row.canonicalCode().isBlank()
                    || uploaded.putIfAbsent(row.canonicalCode(), row) != null) {
                throw error(HttpStatus.BAD_REQUEST, ErrorCode.PRODUCT_IMPORT_ROSTER_MISMATCH,
                        "商品コードは空白・重複なしで指定してください");
            }
        }
        List<ProductImportChange> changes = new java.util.ArrayList<>();
        for (ProductImportSource source : current) {
            ProductImportRow row = uploaded.get(source.canonicalCode());
            if (row == null || !java.util.Objects.equals(row.name(), source.name())
                    || !java.util.Objects.equals(row.unit(), source.unit())
                    || !java.util.Objects.equals(row.internalActive(), source.internalActive())) {
                throw error(HttpStatus.CONFLICT, ErrorCode.PRODUCT_IMPORT_ROSTER_MISMATCH,
                        "商品コード、名称、単位、内部状態はテンプレートから変更できません");
            }
            if (row.rowVersion() == null || row.rowVersion() != source.rowVersion()) {
                throw error(HttpStatus.CONFLICT, ErrorCode.PRODUCT_IMPORT_VERSION_CONFLICT,
                        "他の社員による変更があります。最新テンプレートをダウンロードしてください");
            }
            validatePrice(row.price());
            if (row.websitePublicActive() == null || (row.websitePublicActive() && !source.internalActive())) {
                throw error(HttpStatus.BAD_REQUEST, ErrorCode.WEBSITE_PUBLICATION_NOT_ALLOWED,
                        "内部停止中の商品は官网公開できません");
            }
            if (source.price().compareTo(row.price()) != 0 || source.websitePublicActive() != row.websitePublicActive()) {
                changes.add(new ProductImportChange(source.productId(), source.canonicalCode(), source.name(),
                        source.price(), row.price(), source.websitePublicActive(), row.websitePublicActive()));
            }
        }
        List<ProductImportRow> normalizedRows = request.items().stream()
                .map(row -> new ProductImportRow(row.canonicalCode(), row.name(), row.unit(), row.internalActive(),
                        row.price(), row.websitePublicActive(), row.rowVersion()))
                .toList();
        return new ProductImportPreview(current.size(), changes, normalizedRows);
    }

    /** XLSX 只负责载入固定模板；业务完整性仍统一交给 CSV 与 API 共用的预检。 */
    public ProductImportPreview previewProductImportXlsx(byte[] workbook, CurrentActor actor) {
        try {
            return previewProductImport(new ProductImportRequest(
                    new ProductPriceCenterSpreadsheet().readTemplate(workbook)), actor);
        } catch (IllegalArgumentException e) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.PRODUCT_IMPORT_FILE_INVALID, e.getMessage());
        }
    }

    /** 最终确认时再次从原始 XLSX 解析并走同一事务入口，绝不信任浏览器侧的差异状态。 */
    public ProductImportSaveResult saveProductImportXlsx(byte[] workbook, CurrentActor actor) {
        try {
            return saveProductImport(new ProductImportRequest(
                    new ProductPriceCenterSpreadsheet().readTemplate(workbook)), actor);
        } catch (IllegalArgumentException e) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.PRODUCT_IMPORT_FILE_INVALID, e.getMessage());
        }
    }

    /** 最终确认会重新锁定全部名册；任一行版本变化即抛出异常，使整批事务回滚。 */
    @Transactional
    public ProductImportSaveResult saveProductImport(ProductImportRequest request, CurrentActor actor) {
        ProductImportPreview preview = previewProductImport(request, actor);
        Map<String, ProductImportRow> uploaded = request.items().stream()
                .collect(java.util.stream.Collectors.toMap(ProductImportRow::canonicalCode, row -> row));
        List<ProductImportLockedSource> locked = jdbc.query(
                "SELECT id,canonical_code,name,unit,is_active,unit_price,website_public_active,row_version,website_display_name_ja,"
                        + "website_category,COALESCE(website_sort_order,sort_order) AS website_sort_order "
                        + "FROM products ORDER BY id FOR UPDATE",
                (rs, rowNum) -> new ProductImportLockedSource(rs.getLong("id"), rs.getString("canonical_code"),
                        rs.getString("name"), rs.getString("unit"),
                        Boolean.TRUE.equals(rs.getObject("is_active", Boolean.class)), rs.getBigDecimal("unit_price"),
                        Boolean.TRUE.equals(rs.getObject("website_public_active", Boolean.class)),
                        rs.getLong("row_version"), rs.getString("website_display_name_ja"),
                        rs.getString("website_category"), rs.getInt("website_sort_order")));
        if (locked.size() != uploaded.size()) {
            throw error(HttpStatus.CONFLICT, ErrorCode.PRODUCT_IMPORT_ROSTER_MISMATCH,
                    "商品名册が変わりました。最新テンプレートをダウンロードしてください");
        }
        List<ProductPatchCommand> commands = new java.util.ArrayList<>();
        for (ProductImportLockedSource source : locked) {
            ProductImportRow row = uploaded.get(source.canonicalCode());
            if (row == null || !java.util.Objects.equals(row.name(), source.name())
                    || !java.util.Objects.equals(row.unit(), source.unit())
                    || !java.util.Objects.equals(row.internalActive(), source.internalActive())) {
                throw error(HttpStatus.CONFLICT, ErrorCode.PRODUCT_IMPORT_ROSTER_MISMATCH,
                        "商品コード、名称、単位、内部状態はテンプレートから変更できません");
            }
            if (row.rowVersion() == null || row.rowVersion() != source.rowVersion()) {
                throw error(HttpStatus.CONFLICT, ErrorCode.PRODUCT_IMPORT_VERSION_CONFLICT,
                        "他の社員による変更があります。最新テンプレートをダウンロードしてください");
            }
            if (source.price().compareTo(row.price()) != 0 || source.websitePublicActive() != row.websitePublicActive()) {
                commands.add(new ProductPatchCommand(source.productId(), source.rowVersion(),
                        new ProductPatchRequest(row.price(), row.websitePublicActive(), source.displayNameJa(),
                                source.websiteCategory(), source.websiteSortOrder())));
            }
        }
        if (commands.isEmpty()) {
            return new ProductImportSaveResult(preview,
                    new ProductBatchPatchResult(List.of(), List.of(), SyncStatus.CONFIRMED));
        }
        ProductBatchPatchResult saved = saveProducts(new ProductBatchPatchRequest(commands), actor);
        if (!saved.conflicts().isEmpty()) {
            throw error(HttpStatus.CONFLICT, ErrorCode.PRODUCT_IMPORT_VERSION_CONFLICT,
                    "保存中に他の社員による変更がありました。整批を保存しませんでした");
        }
        return new ProductImportSaveResult(preview, saved);
    }

    @Transactional
    public SyncRequestResult requestFullSync(CurrentActor actor, SyncTrigger trigger) {
        requireActor(actor);
        state.audit("FULL_SYNC", null, null, null, null,
                null, null, false, trigger.name(), actor);
        long generation = state.requestSync(actor);
        scheduleAfterCommit(actor, generation);
        return new SyncRequestResult(SyncStatus.SYNCING, trigger);
    }

    @Transactional
    public void requestScheduledSync() {
        long generation = state.requestSync(null);
        scheduleAfterCommit(null, generation);
    }

    private void scheduleAfterCommit(CurrentActor actor, long generation) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            dispatcher.dispatch(actor, generation);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { dispatcher.dispatch(actor, generation); }
        });
    }

    private static void validatePrice(BigDecimal price) {
        try {
            PriceCenterPriceValidator.requireValid(price);
        } catch (IllegalArgumentException e) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_PRICE,
                    "価格は1以上99,999,999以下の整数で入力してください");
        }
    }

    private static void validateProductPatch(ProductPatchRequest request) {
        validatePrice(request.price());
        if (request.websitePublicActive() == null) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.WEBSITE_FLAG_REQUIRED,
                    "websitePublicActive は必須です");
        }
        if (request.websiteSortOrder() == null || request.websiteSortOrder() < 0
                || request.websiteSortOrder() > 999_999) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_WEBSITE_SORT_ORDER,
                    "官网順は0から999999の整数で入力してください");
        }
        validateDisplayModePatch(request);
    }

    /** V67: 展示方式と区間の三列は一体。null=現値保持、非 null は形まで検査してから書く。 */
    private static void validateDisplayModePatch(ProductPatchRequest request) {
        String mode = request.displayMode();
        if (mode == null) {
            if (request.priceLow() != null || request.priceHigh() != null) {
                throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_PRICE_RANGE,
                        "区間価格は展示方式が「区間」のときだけ指定できます");
            }
            return;
        }
        boolean known = mode.equals("reference") || mode.equals("highest")
                || mode.equals("range") || mode.equals("quote");
        if (!known) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_DISPLAY_MODE,
                    "展示方式は 参考・最高・区間・要相談 から選んでください");
        }
        if (mode.equals("range")) {
            if (request.priceLow() == null || request.priceHigh() == null
                    || request.priceLow() < 1 || request.priceHigh() < request.priceLow()
                    || request.priceHigh() > 99_999_999L) {
                throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_PRICE_RANGE,
                        "区間は1以上99,999,999以下の整数で、下限≦上限で入力してください");
            }
        } else if (request.priceLow() != null || request.priceHigh() != null) {
            throw error(HttpStatus.BAD_REQUEST, ErrorCode.INVALID_PRICE_RANGE,
                    "区間価格は展示方式が「区間」のときだけ指定できます");
        }
    }

    /**
     * 公開表示属性の UPDATE を一本化。displayMode==null は三列（展示方式・区間）を
     * SQL に含めず現値のまま保持する — CASE 式で誤魔化すより SQL を分けるほうが、
     * 「三列は一体で書くか一体で保持するか」が読み手に見える。
     */
    private int applyWebsitePresentation(long productId, ProductPatchRequest request) {
        if (request.displayMode() == null) {
            return jdbc.update("UPDATE products SET website_public_active=?, "
                            + "website_display_name_ja=?, website_category=?, website_sort_order=?, "
                            + "row_version=row_version+1, updated_at=now() WHERE id=?",
                    request.websitePublicActive(), blankToNull(request.displayNameJa()),
                    blankToNull(request.websiteCategory()), request.websiteSortOrder(), productId);
        }
        return jdbc.update("UPDATE products SET website_public_active=?, "
                        + "website_display_name_ja=?, website_category=?, website_sort_order=?, "
                        + "website_display_mode=?, website_price_low=?, website_price_high=?, "
                        + "row_version=row_version+1, updated_at=now() WHERE id=?",
                request.websitePublicActive(), blankToNull(request.displayNameJa()),
                blankToNull(request.websiteCategory()), request.websiteSortOrder(),
                request.displayMode(), request.priceLow(), request.priceHigh(), productId);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    public static CurrentActor requireActor(CurrentActor actor) {
        if (actor == null) {
            throw error(HttpStatus.UNAUTHORIZED, ErrorCode.AUTHENTICATION_REQUIRED, "認証が必要です");
        }
        return actor;
    }

    private static PriceCenterException error(HttpStatus status, ErrorCode code, String message) {
        return new PriceCenterException(status, code, message);
    }

    public enum SyncStatus { SYNCING, CONFIRMED, RETRYING }
    public enum SyncTrigger { MANUAL, SINGLE_ITEM_RETRY }
    public enum ErrorCode {
        AUTHENTICATION_REQUIRED, INVALID_PRICE, WEBSITE_FLAG_REQUIRED, PRODUCT_NOT_MAPPED,
        PRODUCT_NOT_FOUND, FEED_HTTP_REJECTED, STATUS_HTTP_REJECTED, STATUS_NOT_APPLIED,
        STATUS_PROJECTION_MISMATCH, MAPPING_INCOMPLETE, STATUS_INVALID, PUBLISHER_DISABLED,
        PRODUCT_PUBLIC_CONTROL_DISABLED, TRANSPORT_ERROR, UNKNOWN_UNIT,
        ASYNC_DISPATCH_REJECTED, SYNC_UNEXPECTED,
        SNAPSHOT_CHANGED, PRODUCT_BATCH_REQUIRED,
        PRODUCT_BATCH_INVALID, INVALID_WEBSITE_SORT_ORDER, WEBSITE_PUBLICATION_NOT_ALLOWED,
        PRODUCT_IMPORT_ROSTER_MISMATCH, PRODUCT_IMPORT_VERSION_CONFLICT, PRODUCT_IMPORT_FILE_INVALID,
        PRODUCT_RELATION_INVALID, PRODUCT_RELATION_CYCLE,
        // V67 隔離改造: 逐品失配の全局標識（全局は CONFIRMED のまま、詳細は
        // website_price_center_product_status の行が語る）。STATUS_PROJECTION_MISMATCH は
        // legacy 18 項パスが使い続けるので残す。
        PRODUCT_PROJECTION_MISMATCH,
        // V67: 展示方式・区間価格の入力検証
        INVALID_DISPLAY_MODE, INVALID_PRICE_RANGE
    }

    public record PatchRequest(BigDecimal price, Boolean websitePublicActive) { }
    /**
     * displayMode == null は「三列（展示方式・区間下限・区間上限）を現値のまま保持」。
     * 旧クライアント（V67 以前の画面・テンプレ）が displayMode を送らない移行期に、
     * range 設定済みの商品を黙って reference へ戻して区間を消してしまわないための約束。
     * 非 null のときは三列を一体で検証して一体で書く。
     */
    public record ProductPatchRequest(BigDecimal price, Boolean websitePublicActive,
                                      String displayNameJa, String websiteCategory,
                                      Integer websiteSortOrder,
                                      String displayMode, Long priceLow, Long priceHigh) {
        public ProductPatchRequest(BigDecimal price, Boolean websitePublicActive,
                                   String displayNameJa, String websiteCategory,
                                   Integer websiteSortOrder) {
            this(price, websitePublicActive, displayNameJa, websiteCategory, websiteSortOrder,
                    null, null, null);
        }
    }
    public record PatchResult(long productId, BigDecimal price, boolean internalPriceSaved,
                              Boolean websitePublicActive, Boolean requestedWebsitePublicActive,
                              boolean websiteFlagApplied, String blockedReason, SyncStatus syncStatus) { }
    public record SyncRequestResult(SyncStatus syncStatus, SyncTrigger trigger) { }
    public record ProductPatchResult(long productId, BigDecimal price, boolean websitePublicActive,
                                     String displayNameJa, String websiteCategory,
                                     Integer websiteSortOrder, SyncStatus syncStatus) { }
    public record ProductPatchCommand(long productId, long expectedRowVersion, ProductPatchRequest patch) { }
    public record ProductBatchPatchRequest(List<ProductPatchCommand> items) { }
    public record ProductConflict(long productId, long expectedRowVersion, long currentRowVersion) { }
    public record ProductBatchPatchResult(List<ProductPatchResult> saved,
                                          List<ProductConflict> conflicts, SyncStatus syncStatus) { }
    public record ProductImportRow(String canonicalCode, String name, String unit, Boolean internalActive,
                                   BigDecimal price, Boolean websitePublicActive, Long rowVersion) { }
    public record ProductImportRequest(List<ProductImportRow> items) { }
    public record ProductImportChange(long productId, String canonicalCode, String name,
                                      BigDecimal oldPrice, BigDecimal newPrice,
                                      boolean oldWebsitePublicActive, boolean newWebsitePublicActive) { }
    /** 已由服务端严格校验的完整名册；Excel 上传确认也只可使用这一份名册再保存。 */
    public record ProductImportPreview(int expectedItemCount, List<ProductImportChange> changes,
                                       List<ProductImportRow> rows) { }
    public record ProductImportSaveResult(ProductImportPreview preview, ProductBatchPatchResult save) { }
    private record ProductImportSource(long productId, String canonicalCode, String name, String unit,
                                       boolean internalActive, BigDecimal price,
                                       boolean websitePublicActive, long rowVersion) { }
    private record ProductImportLockedSource(long productId, String canonicalCode, String name, String unit,
                                             boolean internalActive, BigDecimal price,
                                             boolean websitePublicActive, long rowVersion,
                                             String displayNameJa, String websiteCategory,
                                             int websiteSortOrder) { }
    private record ProductSortState(boolean websitePublicActive, int websiteSortOrder, long rowVersion) { }
    public record CenterView(SyncStatus syncStatus, String lastErrorCode,
                             String lastErrorSummary, boolean mappingReady, String mappingVersion,
                             PriceCenterMappingService.MappingReason mappingReason,
                             List<ItemView> items) { }
    public record ItemView(String publicItemId, String slug, String nameJa, String displayMode,
                           String unit, int sortOrder, InternalView internal,
                           MappingView mapping, WebsiteView website) { }
    public record InternalView(Long productId, String canonicalCode, String name, BigDecimal price,
                               boolean active, boolean websitePublicActive) { }
    public record MappingView(String mappingVersion, PriceCenterMappingService.MappingReason status) { }
    public record WebsiteView(String websiteItemId, BigDecimal priceLow, BigDecimal priceHigh,
                              boolean active, boolean orderRequestedActive, String reasonCode,
                              String image, String imageStatus, String adminUrl, LocalDateTime syncedAt) { }
    public enum CutoverResult { MATCHED, ADDED, REMOVED, INVALID }
    public record CutoverRow(String publicItemId, String legacyNameJa, Long productId,
                             String canonicalCode, String productName, CutoverResult result,
                             PriceCenterMappingService.MappingReason mappingReason) { }
    public record CutoverComparison(String mappingVersion, boolean mappingReady,
                                    boolean readyForApproval, int legacyCount, int newPublicCount,
                                    int matchedCount, int addedCount, int removedCount, int invalidCount,
                                    List<CutoverRow> rows) { }
    public record ProductCenterView(SyncStatus syncStatus, String lastErrorCode,
                                    String lastErrorSummary, CutoverComparison cutover,
                                    List<ProductItemView> items) { }
    public record ProductHistoryEntry(LocalDateTime changedAt, String action, BigDecimal oldPrice,
                                      BigDecimal newPrice, Boolean oldWebsitePublicActive,
                                      Boolean newWebsitePublicActive, String actorName, String outcome) { }
    public record GlobalHistoryEntry(LocalDateTime changedAt, String source, long productId, String canonicalCode,
                                     String name, String action, BigDecimal oldPrice, BigDecimal newPrice,
                                     Boolean oldWebsitePublicActive, Boolean newWebsitePublicActive,
                                     String actorName, String outcome) { }
    public record ProductItemView(long productId, String canonicalCode, String name, BigDecimal price,
                                  String unit, String category, boolean internalActive, long rowVersion,
                                  boolean websitePublicActive, String displayNameJa,
                                  String websiteCategory, int websiteSortOrder,
                                  String displayMode, Long priceLow, Long priceHigh,
                                  String websiteItemId,
                                  BigDecimal websitePriceLow, BigDecimal websitePriceHigh,
                                  Boolean websiteActive, Boolean websiteOrderRequestedActive,
                                  String websiteReasonCode, String websiteDisplayMode,
                                  String projectionState, String mismatchCode,
                                  String image, String imageStatus,
                                  String adminUrl, LocalDateTime syncedAt) {
        /** V67 以前の形（displayMode=reference・区間なし・投影明細なし）。既存テストの互換用。 */
        public ProductItemView(long productId, String canonicalCode, String name, BigDecimal price,
                               String unit, String category, boolean internalActive, long rowVersion,
                               boolean websitePublicActive, String displayNameJa,
                               String websiteCategory, int websiteSortOrder, String websiteItemId,
                               BigDecimal websitePriceLow, BigDecimal websitePriceHigh,
                               Boolean websiteActive, Boolean websiteOrderRequestedActive,
                               String websiteReasonCode, String image, String imageStatus,
                               String adminUrl, LocalDateTime syncedAt) {
            this(productId, canonicalCode, name, price, unit, category, internalActive, rowVersion,
                    websitePublicActive, displayNameJa, websiteCategory, websiteSortOrder,
                    "reference", null, null, websiteItemId, websitePriceLow, websitePriceHigh,
                    websiteActive, websiteOrderRequestedActive, websiteReasonCode,
                    null, null, null, image, imageStatus, adminUrl, syncedAt);
        }
    }

    public static final class PriceCenterException extends RuntimeException {
        private final HttpStatus status;
        private final ErrorCode code;
        public PriceCenterException(HttpStatus status, ErrorCode code, String message) {
            super(message); this.status = status; this.code = code;
        }
        public HttpStatus status() { return status; }
        public ErrorCode code() { return code; }
    }
}
