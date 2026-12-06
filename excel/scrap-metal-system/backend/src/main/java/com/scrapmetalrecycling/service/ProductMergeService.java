package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.ControlledProductMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * 商品の「統合（並入）」と「元に戻す」（大王 2026-11-16・草稿 NB7L2YDeM9utF8ShHiA9ve・問答卡 4 問とも推荐）。
 *
 * <p>伝票入力の打ち間違いで自動作成された商品は、伝票 1 枚にでも使われると削除できない（裁定 113）。
 * その出口として、使った伝票明細と在庫の行を<b>正しい商品へ付け替えてから</b>、空になった誤った商品を消す。
 * 裁定 113 は変えない —— 使っている商品を消すのではなく、使っている行を先に移す。</p>
 *
 * <ul>
 *   <li>動かすのは品目（id・品名・分類の写し）だけ。重量・単価・金額・税務材質の写しは動かさない</li>
 *   <li>印刷済みでも付け替える（「能并，纸不重印」）。紙は刷り直さず、再印刷用の快照に新しい版を足す</li>
 *   <li>法定台帳は「お客様の付け替え」と同じく組み直す。前の内容は V119 のトリガーが追記で残す</li>
 *   <li>誤った商品の行・価格履歴・お気に入りは {@code product_merges.source_snapshot} に丸ごと持ち、
 *       明細と在庫の元の値は {@code product_merge_items} に 1 行ずつ持つ（変更記録の「元に戻す」用）</li>
 *   <li>伝票と在庫の行以外に使われている商品（出荷・官網・価格連動・外場など）は統合しない。理由を並べて断る</li>
 * </ul>
 */
@Slf4j
@Service
public class ProductMergeService {

    /** 統合先の変更記録（price_history）。値動きではないので価格変動の集計からは外す（PriceHistoryMapper の NOT IN） */
    public static final String CHANGE_TYPE_MERGE = "MERGE";
    public static final String CHANGE_TYPE_UNMERGE = "UNMERGE";

    /** 伝票の監査（slip_audit_log.action は VARCHAR(40)） */

    /** 統合で付け替える表。これ以外の表から使われていたら断る */
    private static final Set<String> MOVABLE = Set.of("slip_items", "inventory_transactions");

    private final JdbcTemplate jdbc;
    private final SlipMapper slipMapper;
    private final ControlledProductMapper controlledProductMapper;
    private final SlipLegalLedgerService legalLedger;
    private final SlipAuditService audit;

    /** 単体テストでは null ＝ 控えの版を足さない */
    @Autowired(required = false)
    private SlipPrintService printService;

    public ProductMergeService(JdbcTemplate jdbc, SlipMapper slipMapper, ControlledProductMapper controlledProductMapper,
                               SlipLegalLedgerService legalLedger, SlipAuditService audit) {
        this.jdbc = jdbc;
        this.slipMapper = slipMapper;
        this.controlledProductMapper = controlledProductMapper;
        this.legalLedger = legalLedger;
        this.audit = audit;
    }

    void wire(SlipPrintService printService) {
        this.printService = printService;
    }

    // ========== 型 ==========

    public record AffectedSlip(long slipId, long slipNo, LocalDateTime transactionDate, String status,
                               int lines, BigDecimal netWeight, BigDecimal unitPrice, BigDecimal amount) {}

    public record Preview(long sourceId, String sourceName, String sourceCategory,
                          long targetId, String targetName, String targetCategory,
                          int slipCount, int itemCount, int inventoryCount,
                          List<AffectedSlip> slips, List<String> blockers) {}

    public record MergeResult(long mergeId, Long historyId, String sourceName, String targetName,
                              int slipCount, int itemCount) {}

    public record RestoreResult(long mergeId, long productId, String productName, int itemCount) {}

    public record MergeRecord(long id, long sourceProductId, String sourceName, long targetProductId, String targetName,
                              int slipCount, int itemCount, Long historyId,
                              String mergedBy, LocalDateTime mergedAt, String restoredBy, LocalDateTime restoredAt) {}

    private record ProductRow(long id, String name, String category, BigDecimal unitPrice, BigDecimal dustRate,
                              boolean active) {}

    private record ItemRow(String table, long rowId, Long slipId, Long oldProductId, String oldName, String oldCategory) {}

    // ========== 確認画面の材料 ==========

    /** 統合する前に「何が動くか」と「なぜ統合できないか」を返す。何も書かない */
    @Transactional(readOnly = true)
    public Preview preview(long sourceId, long targetId) {
        ProductRow source = product(sourceId);
        ProductRow target = product(targetId);
        requireDifferent(source, target);

        List<AffectedSlip> slips = jdbc.query("""
                SELECT s.id, s.slip_no, s.transaction_date, s.status, COUNT(*) AS lines,
                       SUM(COALESCE(si.net_weight, 0)) AS net_weight, MAX(si.unit_price) AS unit_price,
                       SUM(COALESCE(si.amount, 0)) AS amount
                  FROM slip_items si JOIN slips s ON s.id = si.slip_id
                 WHERE """ + ITEM_MATCH + """
                 GROUP BY s.id, s.slip_no, s.transaction_date, s.status
                 ORDER BY s.transaction_date DESC, s.id DESC
                """,
                (rs, i) -> new AffectedSlip(rs.getLong("id"), rs.getLong("slip_no"),
                        toLocal(rs.getTimestamp("transaction_date")), rs.getString("status"), rs.getInt("lines"),
                        rs.getBigDecimal("net_weight"), rs.getBigDecimal("unit_price"), rs.getBigDecimal("amount")),
                sourceId, source.name());
        int items = slips.stream().mapToInt(AffectedSlip::lines).sum();
        Integer inventory = jdbc.queryForObject(
                "SELECT COUNT(*) FROM inventory_transactions WHERE product_id = ?", Integer.class, sourceId);

        return new Preview(source.id(), source.name(), source.category(), target.id(), target.name(), target.category(),
                slips.size(), items, inventory == null ? 0 : inventory, slips, blockers(source, target));
    }

    // ========== 統合 ==========

    @Transactional
    public MergeResult merge(long sourceId, long targetId, String operator) {
        // 2 行とも排他ロック（id 順＝別の統合と逆順で取り合って詰まらないように）。参照の検査と付け替えの間に
        // 別の接続が誤った商品を指す行を足す競合も、FK の共有ロックがこれを待つので止まる（hardDelete と同じ）
        jdbc.queryForList("SELECT id FROM products WHERE id IN (?, ?) ORDER BY id FOR UPDATE", Long.class,
                Math.min(sourceId, targetId), Math.max(sourceId, targetId));
        ProductRow source = product(sourceId);
        ProductRow target = product(targetId);
        requireDifferent(source, target);

        List<String> blockers = blockers(source, target);
        if (!blockers.isEmpty()) {
            throw new IllegalStateException("「" + source.name() + "」は「" + target.name() + "」へ統合できません（"
                    + String.join("・", blockers) + "）。");
        }

        String snapshot = jdbc.queryForObject("""
                SELECT jsonb_build_object(
                         'product', to_jsonb(p),
                         'priceHistory', COALESCE((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM price_history h WHERE h.product_id = p.id), '[]'::jsonb),
                         'favorites', COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM favorite_products f WHERE f.product_id = p.id), '[]'::jsonb)
                       )::text
                  FROM products p WHERE p.id = ?
                """, String.class, sourceId);

        List<ItemRow> rows = new ArrayList<>(jdbc.query(
                "SELECT si.id, si.slip_id, si.product_id, si.product_name, si.category FROM slip_items si WHERE "
                        + ITEM_MATCH + " ORDER BY si.slip_id, si.id FOR UPDATE",
                (rs, i) -> new ItemRow("slip_items", rs.getLong("id"), rs.getLong("slip_id"),
                        (Long) rs.getObject("product_id", Long.class), rs.getString("product_name"), rs.getString("category")),
                sourceId, source.name()));
        int itemCount = rows.size();
        rows.addAll(jdbc.query(
                "SELECT id, slip_id, product_id, product_name FROM inventory_transactions WHERE product_id = ? ORDER BY id FOR UPDATE",
                (rs, i) -> new ItemRow("inventory_transactions", rs.getLong("id"), (Long) rs.getObject("slip_id", Long.class),
                        rs.getLong("product_id"), rs.getString("product_name"), null),
                sourceId));
        Set<Long> slipIds = slipIdsOf(rows, true);

        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        Long mergeId = jdbc.queryForObject("""
                INSERT INTO product_merges (source_product_id, source_name, source_snapshot, target_product_id, target_name,
                                            slip_count, item_count, merged_by, merged_at)
                VALUES (?, ?, ?::jsonb, ?, ?, ?, ?, ?, ?) RETURNING id
                """, Long.class, sourceId, source.name(), snapshot, targetId, target.name(),
                slipIds.size(), itemCount, operator, Timestamp.valueOf(now));

        jdbc.batchUpdate("""
                INSERT INTO product_merge_items (merge_id, row_table, row_id, slip_id, old_product_id, old_product_name, old_category)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, rows, 200, (ps, r) -> {
            ps.setLong(1, mergeId);
            ps.setString(2, r.table());
            ps.setLong(3, r.rowId());
            ps.setObject(4, r.slipId());
            ps.setObject(5, r.oldProductId());
            ps.setString(6, r.oldName());
            ps.setString(7, r.oldCategory());
        });

        bumpSlipVersions(slipIdsOf(rows, false));
        for (ItemRow r : rows) {
            if ("slip_items".equals(r.table())) {
                jdbc.update("UPDATE slip_items SET product_id = ?, product_name = ?, category = ? WHERE id = ?",
                        targetId, target.name(), target.category(), r.rowId());
            } else {
                jdbc.update("UPDATE inventory_transactions SET product_id = ?, product_name = ? WHERE id = ?",
                        targetId, target.name(), r.rowId());
            }
        }

        refreshSlips(slipIds, true, Map.of(
                "mergeId", mergeId, "from", source.name(), "fromProductId", sourceId,
                "to", target.name(), "toProductId", targetId), operator);

        // 空になった誤った商品を消す（price_history は ON DELETE CASCADE。お気に入りは FK が無いので先に掃除）
        jdbc.update("DELETE FROM favorite_products WHERE product_id = ?", sourceId);
        jdbc.update("DELETE FROM products WHERE id = ?", sourceId);

        Long historyId = writeHistory(target, CHANGE_TYPE_MERGE,
                "統合: 「" + source.name() + "」をこの品目へ（伝票 " + slipIds.size() + " 枚・明細 " + itemCount + " 行）",
                operator, now);
        jdbc.update("UPDATE product_merges SET history_id = ? WHERE id = ?", historyId, mergeId);

        log.info("商品を統合: 「{}」(id={}) → 「{}」(id={}) 伝票 {} 枚・明細 {} 行・在庫 {} 行 mergeId={} operator={}",
                source.name(), sourceId, target.name(), targetId, slipIds.size(), itemCount, rows.size() - itemCount,
                mergeId, operator);
        return new MergeResult(mergeId, historyId, source.name(), target.name(), slipIds.size(), itemCount);
    }

    // ========== 元に戻す ==========

    @Transactional
    public RestoreResult restore(long mergeId, String operator) {
        Map<String, Object> m = jdbc.queryForList("SELECT * FROM product_merges WHERE id = ? FOR UPDATE", mergeId)
                .stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("統合の記録が見つかりません: " + mergeId));
        if (m.get("restored_at") != null) {
            throw new IllegalStateException("この統合は既に元に戻しています（" + m.get("restored_by") + "）。");
        }
        long sourceId = ((Number) m.get("source_product_id")).longValue();
        long targetId = ((Number) m.get("target_product_id")).longValue();
        String sourceName = (String) m.get("source_name");
        jdbc.queryForList("SELECT id FROM products WHERE id = ? FOR UPDATE", Long.class, targetId);
        ProductRow target = product(targetId);

        Integer sameId = jdbc.queryForObject("SELECT COUNT(*) FROM products WHERE id = ?", Integer.class, sourceId);
        if (sameId != null && sameId > 0) {
            throw new IllegalStateException("「" + sourceName + "」の番号が既に使われているため元に戻せません。");
        }
        List<String> sameName = jdbc.queryForList(
                "SELECT name FROM products WHERE translate(name, '():', '（）：') = translate(?, '():', '（）：')",
                String.class, sourceName);
        if (!sameName.isEmpty()) {
            throw new IllegalStateException("同じ名前の商品「" + sameName.get(0) + "」が既にあるため元に戻せません。"
                    + "その商品の名前を変えるか、そちらを使い続けてください。");
        }

        List<ItemRow> rows = jdbc.query(
                "SELECT row_table, row_id, slip_id, old_product_id, old_product_name, old_category "
                        + "FROM product_merge_items WHERE merge_id = ? ORDER BY id",
                (rs, i) -> new ItemRow(rs.getString("row_table"), rs.getLong("row_id"),
                        (Long) rs.getObject("slip_id", Long.class), (Long) rs.getObject("old_product_id", Long.class),
                        rs.getString("old_product_name"), rs.getString("old_category")),
                mergeId);

        // 統合した後に誰かが直した行は黙って上書きしない。行が無いとき、伝票ごと消えたなら戻す先が無いので飛ばすが、
        // 伝票が残っているなら編集で行が消された（＝直された）ので断る
        String mergedTargetName = (String) m.get("target_name");
        List<ItemRow> live = new ArrayList<>();
        Set<Long> changedSlips = new LinkedHashSet<>();
        for (ItemRow r : rows) {
            String table = "slip_items".equals(r.table()) ? "slip_items" : "inventory_transactions";
            List<Map<String, Object>> now = jdbc.queryForList(
                    "SELECT product_id, product_name FROM " + table + " WHERE id = ? FOR UPDATE", r.rowId());
            if (now.isEmpty()) {
                if (r.slipId() != null && slipExists(r.slipId())) changedSlips.add(r.slipId());
                continue;
            }
            Object pid = now.get(0).get("product_id");
            boolean unchanged = pid != null && ((Number) pid).longValue() == targetId
                    && Objects.equals(now.get(0).get("product_name"), mergedTargetName);
            if (!unchanged) {
                if (r.slipId() != null) changedSlips.add(r.slipId());
                continue;
            }
            live.add(r);
        }
        if (!changedSlips.isEmpty()) {
            List<Long> nos = jdbc.queryForList(
                    "SELECT slip_no FROM slips WHERE id = ANY (?) ORDER BY slip_no", Long.class,
                    (Object) changedSlips.toArray(new Long[0]));
            throw new IllegalStateException("統合の後に明細が直されている伝票があるため元に戻せません（No. "
                    + nos.stream().map(String::valueOf).reduce((a, b) -> a + "・" + b).orElse("?") + "）。");
        }

        String snapshot = (String) jdbc.queryForObject(
                "SELECT source_snapshot::text FROM product_merges WHERE id = ?", String.class, mergeId);
        jdbc.update("INSERT INTO products SELECT * FROM jsonb_populate_record(NULL::products, (?::jsonb) -> 'product')",
                snapshot);
        jdbc.update("INSERT INTO price_history SELECT * FROM jsonb_populate_recordset(NULL::price_history, (?::jsonb) -> 'priceHistory')",
                snapshot);
        jdbc.update("INSERT INTO favorite_products SELECT * FROM jsonb_populate_recordset(NULL::favorite_products, (?::jsonb) -> 'favorites')",
                snapshot);

        bumpSlipVersions(slipIdsOf(live, false));
        int itemCount = 0;
        for (ItemRow r : live) {
            if ("slip_items".equals(r.table())) {
                jdbc.update("UPDATE slip_items SET product_id = ?, product_name = ?, category = ? WHERE id = ?",
                        r.oldProductId(), r.oldName(), r.oldCategory(), r.rowId());
                itemCount++;
            } else {
                jdbc.update("UPDATE inventory_transactions SET product_id = ?, product_name = ? WHERE id = ?",
                        r.oldProductId(), r.oldName(), r.rowId());
            }
        }

        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        refreshSlips(slipIdsOf(live, true), false, Map.of(
                "mergeId", mergeId, "from", target.name(), "fromProductId", targetId,
                "to", sourceName, "toProductId", sourceId), operator);
        jdbc.update("UPDATE product_merges SET restored_by = ?, restored_at = ? WHERE id = ?",
                operator, Timestamp.valueOf(now), mergeId);
        writeHistory(target, CHANGE_TYPE_UNMERGE,
                "統合の取り消し: 「" + sourceName + "」を元に戻した（明細 " + itemCount + " 行）", operator, now);

        log.info("商品の統合を元に戻した: mergeId={} 「{}」(id={}) ← 「{}」 明細 {} 行 operator={}",
                mergeId, sourceName, sourceId, target.name(), itemCount, operator);
        return new RestoreResult(mergeId, sourceId, sourceName, itemCount);
    }

    // ========== 一覧（変更記録の「元に戻す」釦が history_id で引く） ==========

    @Transactional(readOnly = true)
    public List<MergeRecord> recent(int days) {
        int d = Math.max(1, Math.min(days, 3650));
        return jdbc.query("""
                SELECT id, source_product_id, source_name, target_product_id, target_name, slip_count, item_count,
                       history_id, merged_by, merged_at, restored_by, restored_at
                  FROM product_merges
                 WHERE merged_at >= ?
                 ORDER BY merged_at DESC, id DESC
                 LIMIT 500
                """,
                (rs, i) -> new MergeRecord(rs.getLong("id"), rs.getLong("source_product_id"), rs.getString("source_name"),
                        rs.getLong("target_product_id"), rs.getString("target_name"), rs.getInt("slip_count"),
                        rs.getInt("item_count"), (Long) rs.getObject("history_id", Long.class), rs.getString("merged_by"),
                        toLocal(rs.getTimestamp("merged_at")), rs.getString("restored_by"),
                        toLocal(rs.getTimestamp("restored_at"))),
                Timestamp.valueOf(LocalDateTime.now(JstBusinessDate.ZONE).minusDays(d)));
    }

    // ========== 内部 ==========

    /** 誤った商品を使った明細。条件は ProductMapper.countSlipUsageOf と同じ形（id の一致 ∪ 正規化した品名の一致） */
    private static final String ITEM_MATCH =
            "(si.product_id = ? OR translate(si.product_name, '():', '（）：') = translate(?, '():', '（）：'))";

    private ProductRow product(long id) {
        return jdbc.query(
                "SELECT id, name, category, unit_price, dust_rate, COALESCE(is_active, TRUE) AS active FROM products WHERE id = ?",
                (rs, i) -> new ProductRow(rs.getLong("id"), rs.getString("name"), rs.getString("category"),
                        rs.getBigDecimal("unit_price"), rs.getBigDecimal("dust_rate"), rs.getBoolean("active")),
                id).stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("商品未找到: " + id));
    }

    private static void requireDifferent(ProductRow source, ProductRow target) {
        if (source.id() == target.id()) {
            throw new IllegalArgumentException("同じ商品へは統合できません");
        }
    }

    /** 統合できない理由（空なら統合できる）。画面にそのまま出す言葉 */
    private List<String> blockers(ProductRow source, ProductRow target) {
        List<String> why = new ArrayList<>();
        if (!target.active()) why.add("統合先「" + target.name() + "」は停止中です");
        if (controlledProductMapper.countPublicPriceReferences(source.id()) > 0) why.add("官網公開価格");
        for (ProductReferenceScanner.Reference r : new ProductReferenceScanner(jdbc).find(source.id())) {
            if (MOVABLE.contains(r.table())) continue;
            if (!why.contains(r.label())) why.add(r.label());
        }
        if (exists("SELECT EXISTS (SELECT 1 FROM product_website_images WHERE product_id = ?)", source.id())) {
            why.add("官網の写真");
        }
        // ON DELETE SET NULL なので消すと黙って外れ、元に戻しても繋がらない。外場の記録を持つ商品は統合しない
        if (exists("SELECT EXISTS (SELECT 1 FROM shared_work_recorded_sources WHERE product_live_id = ?)", source.id())) {
            why.add("外場の記録");
        }
        return why;
    }

    private boolean exists(String sql, long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(sql, Boolean.class, id));
    }

    private static Set<Long> slipIdsOf(List<ItemRow> rows, boolean slipItemsOnly) {
        Set<Long> ids = new LinkedHashSet<>();
        for (ItemRow r : rows) {
            if (slipItemsOnly && !"slip_items".equals(r.table())) continue;
            if (r.slipId() != null) ids.add(r.slipId());
        }
        return ids;
    }

    /**
     * 明細を書き換える伝票の version を進める（行の錠も兼ねる）。統合の前から開いていた伝票の画面が古い version のまま
     * 保存すると {@code SlipService.update} の版の照合で止まる —— 進めないと、旧い品名・商品 id で黙って上書きして統合を巻き戻す。
     */
    private void bumpSlipVersions(Set<Long> slipIds) {
        if (slipIds.isEmpty()) return;
        jdbc.update("UPDATE slips SET version = version + 1 WHERE id = ANY (?)", (Object) slipIds.toArray(new Long[0]));
    }

    private boolean slipExists(long slipId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM slips WHERE id = ?)", Boolean.class, slipId));
    }

    /**
     * 明細を付け替えた伝票ごとに: 法定台帳を組み直す（台帳の行が在る伝票だけ。🔴 失敗したら統合ごと戻す）・
     * 監査を残す・再印刷用の快照に新しい版を足す（紙は刷り直さない）。
     */
    private void refreshSlips(Set<Long> slipIds, boolean merge, Map<String, Object> data, String operator) {
        for (Long slipId : slipIds) {
            List<String> origin = jdbc.queryForList("SELECT origin FROM slip_legal_ledger WHERE slip_id = ?", String.class, slipId);
            if (!origin.isEmpty()) {
                legalLedger.upsertFor(slipId, SlipLegalLedgerService.Origin.valueOf(origin.get(0)), operator);
            }
            Slip slip = slipMapper.selectById(slipId);
            // action は字面で書く（SlipAuditActionLabelParityTest が書く側を拾って取引履歴の訳と突き合わせる）
            if (slip != null && merge) audit.logActionData(slip, "PRODUCT_MERGE", new LinkedHashMap<>(data), operator);
            if (slip != null && !merge) audit.logActionData(slip, "PRODUCT_UNMERGE", new LinkedHashMap<>(data), operator);
            if (printService != null) printService.snapshotAfterCustomerReassign(slipId, operator);
        }
    }

    private Long writeHistory(ProductRow target, String type, String reason, String operator, LocalDateTime at) {
        return jdbc.queryForObject("""
                INSERT INTO price_history (product_id, product_name, old_price, new_price, old_dust_rate, new_dust_rate,
                                           change_type, change_reason, operator_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
                """, Long.class, target.id(), target.name(), target.unitPrice(), target.unitPrice(),
                target.dustRate(), target.dustRate(), type, reason, operator, Timestamp.valueOf(at));
    }

    private static LocalDateTime toLocal(Timestamp ts) {
        return ts == null ? null : ts.toLocalDateTime();
    }
}
