package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 商品統合の SQL の規律（裁定 284〔仮番〕・顧客統合の {@code MergeSqlScopeTest} と同じ考え方）。
 *
 * <p>統合で書き換えてよいのは明細と在庫の行の <b>product_id・品名・分類だけ</b>（大王「能并，纸不重印」）。
 * 重量・単価・金額・印刷快照・伝票そのものは「その時そう記録した」事実なので触らない。
 * 法定台帳は SQL で直接書かず {@code SlipLegalLedgerService.upsertFor} で組み直す（前の内容は V119 のトリガーが残す・
 * 顧客の付け替え {@code SlipCustomerReassignService} と同じ）。この規律はレビューでは守り切れないので文字列で固定する。</p>
 */
@DisplayName("商品統合SQL 規律ガード")
class ProductMergeSqlScopeTest {

    private static final Path SOURCE = Path.of("src/main/java/com/scrapmetalrecycling/service/ProductMergeService.java");

    /** UPDATE してよい表 → SET してよい列 */
    private static final java.util.Map<String, Set<String>> ALLOWED = java.util.Map.of(
            "slip_items", Set.of("product_id", "product_name", "category"),
            "inventory_transactions", Set.of("product_id", "product_name"),
            "product_merges", Set.of("history_id", "restored_by", "restored_at"),
            // 伝票そのものは version だけ（開いたままの旧い画面が統合を巻き戻さないように）
            "slips", Set.of("version"));

    /** DELETE してよい表（統合元の商品とそのお気に入りだけ。戻しは product_merges の快照から入れ直す） */
    private static final Set<String> DELETABLE = Set.of("products", "favorite_products");

    private static final Pattern UPDATE = Pattern.compile("UPDATE\\s+(\\w+)\\s+SET\\s+(.+?)\\s+WHERE", Pattern.DOTALL);
    private static final Pattern DELETE = Pattern.compile("DELETE\\s+FROM\\s+(\\w+)");

    private String source() throws Exception {
        String s = Files.readString(SOURCE);
        assertThat(s.length()).as("ProductMergeService を読めたこと").isGreaterThan(5_000);
        return s;
    }

    @Test
    @DisplayName("UPDATE は明細・在庫の product_id/品名/分類・統合記録の列・伝票の version だけ（重量・単価・金額・快照に触れない）")
    void updatesOnlyNameAndCategory() throws Exception {
        Matcher m = UPDATE.matcher(source());
        List<String> seen = new ArrayList<>();
        while (m.find()) {
            String table = m.group(1);
            seen.add(table);
            assertThat(ALLOWED).as("UPDATE してよい表か: " + table).containsKey(table);
            for (String assign : m.group(2).split(",")) {
                String column = assign.split("=")[0].trim();
                assertThat(ALLOWED.get(table)).as(table + " の SET してよい列か: " + column).contains(column);
            }
        }
        // 母数: 統合の 2 本＋戻しの 2 本＋統合記録の 2 本＋伝票の version 1 本。0 件で空転して緑にならないように
        assertThat(seen).as("UPDATE を数えた数").hasSize(7)
                .contains("slip_items", "inventory_transactions", "product_merges", "slips");
    }

    @Test
    @DisplayName("DELETE は統合元の商品とお気に入りだけ・台帳と快照は SQL で書かない（伝票は version だけ）")
    void deletesOnlySourceProduct() throws Exception {
        String s = source();
        Matcher m = DELETE.matcher(s);
        int n = 0;
        while (m.find()) {
            n++;
            assertThat(DELETABLE).as("DELETE してよい表か: " + m.group(1)).contains(m.group(1));
        }
        assertThat(n).as("DELETE を数えた数").isEqualTo(2);
        for (String forbidden : List.of("slip_legal_ledger SET", "UPDATE slip_print", "INSERT INTO slip_legal_ledger",
                "net_weight =", "unit_price =", "amount =", "snapshot_json")) {
            assertThat(s).as("書いてはいけない: " + forbidden).doesNotContain(forbidden);
        }
        // 台帳は組み直しの入口だけを通る
        assertThat(s).contains("legalLedger.upsertFor(");
    }
}
