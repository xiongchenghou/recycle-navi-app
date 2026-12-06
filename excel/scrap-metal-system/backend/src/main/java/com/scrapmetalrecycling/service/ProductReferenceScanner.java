package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 商品（products）を<b>参照している記録</b>を、手書きの一覧ではなく DB のカタログから集める（Q-20261006-03）。
 *
 * <p>以前は官網公開価格の参照だけを先に見て {@code deleteById} へ進み、ほかの {@code ON DELETE RESTRICT}
 * 外部キー（官網価格センター・価格連動・競合マッピング・税務材質の修正記録）に当たると、画面に理由の分からない
 * 500 が出た。手書きの一覧だと、表が増えるたびにまた漏れる。そこで次の 2 つを毎回カタログから引く:</p>
 * <ol>
 *   <li>{@code products(id)} を参照する外部キーのうち、削除時に<b>連れて消えない</b>もの（RESTRICT / NO ACTION）。
 *       CASCADE（価格履歴・官網画像）は商品と一緒に消える規則なので数えない。</li>
 *   <li>外部キーは無いが {@code product_id} 列で商品を指している<b>履歴の表</b>（伝票明細・出荷・在庫・官網の操作記録 …）。
 *       これらを残したまま商品だけ消すと、過去の記録が行き先の無い id を持つ。
 *       価格履歴・官網画像（CASCADE）と、削除の前に掃除するお気に入りだけは対象外。</li>
 * </ol>
 * 判定は「その商品の id を持つ行が 1 行でもあるか」だけ。参照を<b>消すことも書き換えることもしない</b>。
 */
public class ProductReferenceScanner {

    /** 参照した側の表と、画面に出す言葉 */
    public record Reference(String table, String label) {}

    private static final Pattern IDENTIFIER = Pattern.compile("[a-z_][a-z0-9_]*");

    /** 商品と一緒に消える（CASCADE）／削除前に掃除する表 — 引用として数えない */
    private static final Set<String> DELETED_ALONG = Set.of("price_history", "product_website_images", "favorite_products");

    private static final Map<String, String> LABELS = Map.ofEntries(
            Map.entry("website_price_center_product_status", "官網価格センター"),
            Map.entry("website_price_center_audit", "官網価格センター"),
            Map.entry("product_price_relations", "価格連動"),
            Map.entry("product_price_relation_audit", "価格連動の履歴"),
            Map.entry("competitor_product_mappings", "競合マッピング"),
            Map.entry("product_tax_material_audit", "税務材質の修正記録"),
            Map.entry("controlled_products", "官網公開価格"),
            Map.entry("public_price_mappings", "官網公開価格"),
            Map.entry("slip_items", "伝票"),
            Map.entry("shipment_items", "出荷"),
            Map.entry("outbound_shipment_items", "出荷"),
            Map.entry("inventory_transactions", "在庫"),
            Map.entry("inventory_snapshot_items", "在庫"),
            Map.entry("excel_import_batch_items", "Excel 取込"),
            Map.entry("product_merges", "商品の統合記録"),
            Map.entry("competitor_quote_reports", "他店の店頭価格の記録"));

    private final JdbcTemplate jdbc;

    public ProductReferenceScanner(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 同じ商品の行を他の接続が参照し始めるのを待たせる（FK の検査が行の共有ロックを取るため）。削除か停用が終わるまで有効。 */
    public void lock(long productId) {
        jdbc.queryForList("SELECT id FROM products WHERE id = ? FOR UPDATE", productId);
    }

    public List<Reference> find(long productId) {
        Set<List<String>> columns = new LinkedHashSet<>();   // (表, 列) の組。1 つの表が 2 本の外部キーを持つ（価格連動の基準側・連動側）
        // 1. 削除で連れて消えない外部キー（RESTRICT='r' / NO ACTION='a'）。単一列のものだけが products(id) を指す
        jdbc.query("""
                SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
                FROM pg_constraint c
                JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
                WHERE c.contype = 'f' AND c.confrelid = 'public.products'::regclass
                  AND c.confdeltype IN ('r', 'a') AND array_length(c.conkey, 1) = 1
                """, rs -> {
            columns.add(List.of(bare(rs.getString("tbl")), rs.getString("col")));
        });
        // 2. 外部キーは無いが product_id 列で商品を指す履歴の表（整数型の列だけ。ビューは対象外）
        jdbc.query("""
                SELECT c.table_name, c.column_name
                FROM information_schema.columns c
                JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
                WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.column_name = 'product_id'
                  AND c.data_type IN ('bigint', 'integer', 'smallint')
                """, rs -> {
            columns.add(List.of(rs.getString("table_name"), rs.getString("column_name")));
        });

        List<Reference> found = new ArrayList<>();
        Set<String> seenTables = new LinkedHashSet<>();
        for (List<String> pair : columns) {
            String table = pair.get(0);
            String column = pair.get(1);
            if (DELETED_ALONG.contains(table) || "products".equals(table)) continue;
            // 識別子はカタログ由来だが、SQL に連結するので形も確かめる（引用符で囲むだけに頼らない）
            if (!IDENTIFIER.matcher(table).matches() || !IDENTIFIER.matcher(column).matches()) continue;
            Boolean used = jdbc.queryForObject(
                    "SELECT EXISTS (SELECT 1 FROM public.\"" + table + "\" WHERE \"" + column + "\" = ?)", Boolean.class, productId);
            if (Boolean.TRUE.equals(used) && seenTables.add(table)) found.add(new Reference(table, LABELS.getOrDefault(table, table)));
        }
        return found;
    }

    /** "public.foo" や "\"Foo\"" ではなく素の表名で比べる */
    private static String bare(String regclass) {
        String name = regclass.contains(".") ? regclass.substring(regclass.indexOf('.') + 1) : regclass;
        return name.replace("\"", "");
    }
}
