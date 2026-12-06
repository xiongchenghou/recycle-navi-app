package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.ControlledProductMapper;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 商品の統合（並入）と元に戻す（大王 2026-11-16）を本物の PostgreSQL＋Flyway で確かめる。
 * 伝票の明細・在庫の行が付け替わり、誤った商品が消え、元に戻すと同じ id・同じ価格履歴で帰ってくること。
 */
@Testcontainers(disabledWithoutDocker = true)
class ProductMergeServiceIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("product_merge_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private static final AtomicInteger SEQ = new AtomicInteger(910_000);

    private SlipLegalLedgerService ledger;
    private SlipAuditService audit;
    private ProductMergeService service;
    private ProductReferenceScanner scanner;

    @BeforeAll
    static void migrate() {
        DriverManagerDataSource ds = new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        ledger = mock(SlipLegalLedgerService.class);
        audit = mock(SlipAuditService.class);
        service = new ProductMergeService(jdbc, mock(SlipMapper.class), mock(ControlledProductMapper.class), ledger, audit);
        scanner = new ProductReferenceScanner(jdbc);
    }

    // ---------- fixtures ----------

    private long product(String name, String category, int price) {
        return jdbc.queryForObject("INSERT INTO products (name, unit_price, category, dust_rate, is_active, auto_created) "
                + "VALUES (?, ?, ?, 0, TRUE, FALSE) RETURNING id", Long.class, name, price, category);
    }

    private long slip() {
        int no = SEQ.incrementAndGet();
        return jdbc.queryForObject("INSERT INTO slips (slip_no, transaction_date, total_amount, status, slip_type, created_at) "
                + "VALUES (?, now(), 1000, 'PRINTED', 'PURCHASE', now()) RETURNING id", Long.class, no);
    }

    private long slipNo(long slipId) {
        return jdbc.queryForObject("SELECT slip_no FROM slips WHERE id = ?", Long.class, slipId);
    }

    private long item(long slipId, Long productId, String name, String category) {
        return jdbc.queryForObject("INSERT INTO slip_items (slip_id, line_no, product_id, product_name, category, net_weight, unit_price, amount) "
                + "VALUES (?, 1, ?, ?, ?, 12.5, 800, 10000) RETURNING id", Long.class, slipId, productId, name, category);
    }

    private Map<String, Object> row(String sql, Object... args) {
        return jdbc.queryForMap(sql, args);
    }

    private String uniq(String base) {
        return base + SEQ.incrementAndGet();
    }

    // ---------- tests ----------

    @Test
    @DisplayName("統合: 明細（id 一致・品名一致の両方）と在庫の行が統合先へ移り、誤った商品は消え、統合先に MERGE の変更記録が残る")
    void mergeMovesRowsDeletesSourceAndWritesHistory() {
        String wrong = uniq("真鍮(誤");
        String right = uniq("真鍮");
        long src = product(wrong, "誤分類", 700);
        long dst = product(right, "真鍮類", 820);
        jdbc.update("INSERT INTO price_history (product_id, product_name, old_price, new_price, change_type, created_at) "
                + "VALUES (?, ?, 600, 700, 'MANUAL', now())", src, wrong);
        jdbc.update("INSERT INTO favorite_products (operator_id, product_id, use_count) VALUES (77, ?, 3)", src);

        long s1 = slip();
        long s2 = slip();
        long byId = item(s1, src, wrong, "誤分類");
        // VBA 由来は product_id が当てにならない。全角括弧の品名だけで一致する行も移す
        long byName = item(s2, 999_999L, wrong.replace("(", "（"), "誤分類");
        long other = item(s2, dst, right, "真鍮類");
        jdbc.update("INSERT INTO inventory_transactions (product_id, product_name, transaction_type, weight, slip_id) "
                + "VALUES (?, ?, 'IN', 12.5, ?)", src, wrong, s1);
        jdbc.update("INSERT INTO slip_legal_ledger (slip_id, slip_no, origin, transacted_on, total_amount, created_at, updated_at) VALUES (?, ?, 'WEB', current_date, 1000, now(), now())",
                s1, slipNo(s1));

        ProductMergeService.Preview preview = service.preview(src, dst);
        assertThat(preview.slipCount()).isEqualTo(2);
        assertThat(preview.itemCount()).isEqualTo(2);
        assertThat(preview.inventoryCount()).isEqualTo(1);
        assertThat(preview.blockers()).isEmpty();

        ProductMergeService.MergeResult result = service.merge(src, dst, "kuma");

        assertThat(result.slipCount()).isEqualTo(2);
        assertThat(result.itemCount()).isEqualTo(2);
        for (long id : List.of(byId, byName)) {
            Map<String, Object> r = row("SELECT product_id, product_name, category, net_weight, unit_price, amount FROM slip_items WHERE id = ?", id);
            assertThat(((Number) r.get("product_id")).longValue()).isEqualTo(dst);
            assertThat(r.get("product_name")).isEqualTo(right);
            assertThat(r.get("category")).isEqualTo("真鍮類");
            // 重量・単価・金額は動かさない
            assertThat(((Number) r.get("amount")).longValue()).isEqualTo(10000);
            assertThat(r.get("unit_price").toString()).isEqualTo("800.00");
        }
        assertThat(row("SELECT product_name FROM slip_items WHERE id = ?", other).get("product_name")).isEqualTo(right);
        assertThat(jdbc.queryForObject("SELECT product_id FROM inventory_transactions WHERE slip_id = ?", Long.class, s1)).isEqualTo(dst);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM products WHERE id = ?", Integer.class, src)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM favorite_products WHERE product_id = ?", Integer.class, src)).isZero();

        Map<String, Object> h = row("SELECT product_id, change_type, change_reason, operator_name, old_price, new_price FROM price_history WHERE id = ?", result.historyId());
        assertThat(((Number) h.get("product_id")).longValue()).isEqualTo(dst);
        assertThat(h.get("change_type")).isEqualTo("MERGE");
        assertThat((String) h.get("change_reason")).contains(wrong).contains("伝票 2 枚");
        assertThat(h.get("operator_name")).isEqualTo("kuma");
        assertThat(h.get("old_price").toString()).isEqualTo(h.get("new_price").toString());

        // 台帳は行の在る伝票だけ組み直す
        verify(ledger).upsertFor(eq(s1), eq(SlipLegalLedgerService.Origin.WEB), eq("kuma"));
        verify(ledger, never()).upsertFor(eq(s2), any(), anyString());

        // 統合先は記録が在る間は削除の門に掛かる（名前つき）
        assertThat(scanner.find(dst)).extracting(ProductReferenceScanner.Reference::label).contains("商品の統合記録");
    }

    @Test
    @DisplayName("元に戻す: 同じ id・同じ価格履歴・お気に入りで商品が帰り、明細と在庫は元の品名・分類・id へ戻る。2 回目は断る")
    void restoreBringsEverythingBack() {
        String wrong = uniq("アルミ誤");
        String right = uniq("アルミ");
        long src = product(wrong, "誤分類", 150);
        long dst = product(right, "アルミ類", 180);
        long ph = jdbc.queryForObject("INSERT INTO price_history (product_id, product_name, old_price, new_price, change_type, created_at) "
                + "VALUES (?, ?, 100, 150, 'MANUAL', now()) RETURNING id", Long.class, src, wrong);
        jdbc.update("INSERT INTO favorite_products (operator_id, product_id, use_count) VALUES (78, ?, 5)", src);
        long s = slip();
        long it = item(s, 123_456L, wrong, "誤分類");
        jdbc.update("INSERT INTO inventory_transactions (product_id, product_name, transaction_type, weight, slip_id) "
                + "VALUES (?, ?, 'IN', 3, ?)", src, wrong, s);

        ProductMergeService.MergeResult merged = service.merge(src, dst, "kuma");
        ProductMergeService.RestoreResult restored = service.restore(merged.mergeId(), "kuma");

        assertThat(restored.productId()).isEqualTo(src);
        Map<String, Object> p = row("SELECT name, category, unit_price FROM products WHERE id = ?", src);
        assertThat(p.get("name")).isEqualTo(wrong);
        assertThat(p.get("category")).isEqualTo("誤分類");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM price_history WHERE id = ? AND product_id = ?", Integer.class, ph, src)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT use_count FROM favorite_products WHERE operator_id = 78 AND product_id = ?", Integer.class, src)).isEqualTo(5);
        Map<String, Object> r = row("SELECT product_id, product_name, category FROM slip_items WHERE id = ?", it);
        assertThat(((Number) r.get("product_id")).longValue()).isEqualTo(123_456L);
        assertThat(r.get("product_name")).isEqualTo(wrong);
        assertThat(r.get("category")).isEqualTo("誤分類");
        assertThat(jdbc.queryForObject("SELECT product_id FROM inventory_transactions WHERE slip_id = ?", Long.class, s)).isEqualTo(src);
        assertThat(jdbc.queryForObject("SELECT restored_by FROM product_merges WHERE id = ?", String.class, merged.mergeId())).isEqualTo("kuma");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM price_history WHERE product_id = ? AND change_type = 'UNMERGE'", Integer.class, dst)).isEqualTo(1);
        // 戻した商品は改めて削除の門で「伝票」に掛かる（使用中に戻った）
        assertThat(scanner.find(src)).extracting(ProductReferenceScanner.Reference::table).contains("inventory_transactions");

        assertThatThrownBy(() -> service.restore(merged.mergeId(), "kuma"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("既に元に戻しています");
    }

    @Test
    @DisplayName("元に戻す: 統合の後に明細を直した伝票があれば、伝票番号を挙げて断り、何も変えない")
    void restoreRefusesWhenRowsChangedAfterMerge() {
        String wrong = uniq("銅誤");
        String right = uniq("銅");
        long src = product(wrong, "誤分類", 1000);
        long dst = product(right, "銅類", 1200);
        long s = slip();
        long it = item(s, src, wrong, "誤分類");
        ProductMergeService.MergeResult merged = service.merge(src, dst, "kuma");
        jdbc.update("UPDATE slip_items SET product_name = '後から直した' WHERE id = ?", it);

        assertThatThrownBy(() -> service.restore(merged.mergeId(), "kuma"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("No. " + slipNo(s));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM products WHERE id = ?", Integer.class, src)).isZero();
        assertThat(jdbc.queryForObject("SELECT restored_at FROM product_merges WHERE id = ?", Object.class, merged.mergeId())).isNull();
    }

    @Test
    @DisplayName("統合と元に戻すは、書き換えた伝票の version を進める（開いたままの旧い画面の保存を版の照合で止める）・関係ない伝票は進めない")
    void mergeAndRestoreBumpSlipVersion() {
        String wrong = uniq("真鍮誤");
        String right = uniq("真鍮");
        long src = product(wrong, "誤分類", 500);
        long dst = product(right, "真鍮類", 600);
        long s = slip();
        item(s, src, wrong, "誤分類");
        long other = slip();
        item(other, dst, right, "真鍮類");
        String v = "SELECT version FROM slips WHERE id = ?";

        ProductMergeService.MergeResult merged = service.merge(src, dst, "kuma");
        assertThat(jdbc.queryForObject(v, Integer.class, s)).isEqualTo(1);
        assertThat(jdbc.queryForObject(v, Integer.class, other)).isZero();

        service.restore(merged.mergeId(), "kuma");
        assertThat(jdbc.queryForObject(v, Integer.class, s)).isEqualTo(2);
        assertThat(jdbc.queryForObject(v, Integer.class, other)).isZero();
    }

    @Test
    @DisplayName("元に戻す: 伝票は残っているのに統合した明細が編集で消えていたら、直されたとして断る（伝票ごと消えたときだけ飛ばす）")
    void restoreRefusesWhenItemDeletedButSlipRemains() {
        String wrong = uniq("鉛誤");
        String right = uniq("鉛");
        long src = product(wrong, "誤分類", 100);
        long dst = product(right, "鉛類", 120);
        long kept = slip();
        long it = item(kept, src, wrong, "誤分類");
        long gone = slip();
        long goneItem = item(gone, src, wrong, "誤分類");
        ProductMergeService.MergeResult merged = service.merge(src, dst, "kuma");

        // 伝票ごと消えた方は飛ばしてよい
        jdbc.update("DELETE FROM slip_items WHERE id = ?", goneItem);
        jdbc.update("DELETE FROM slips WHERE id = ?", gone);
        // 残っている伝票の明細を編集で消して別の行に差し替えた
        jdbc.update("DELETE FROM slip_items WHERE id = ?", it);
        item(kept, dst, right, "鉛類");

        assertThatThrownBy(() -> service.restore(merged.mergeId(), "kuma"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("No. " + slipNo(kept));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM products WHERE id = ?", Integer.class, src)).isZero();
        assertThat(jdbc.queryForObject("SELECT restored_at FROM product_merges WHERE id = ?", Object.class, merged.mergeId())).isNull();
    }

    @Test
    @DisplayName("元に戻す: 伝票ごと消えた行は飛ばして戻せる")
    void restoreSkipsRowsOfDeletedSlips() {
        String wrong = uniq("亜鉛誤");
        String right = uniq("亜鉛");
        long src = product(wrong, "誤分類", 100);
        long dst = product(right, "亜鉛類", 120);
        long gone = slip();
        long goneItem = item(gone, src, wrong, "誤分類");
        ProductMergeService.MergeResult merged = service.merge(src, dst, "kuma");
        jdbc.update("DELETE FROM slip_items WHERE id = ?", goneItem);
        jdbc.update("DELETE FROM slips WHERE id = ?", gone);

        service.restore(merged.mergeId(), "kuma");
        assertThat(jdbc.queryForObject("SELECT name FROM products WHERE id = ?", String.class, src)).isEqualTo(wrong);
    }

    @Test
    @DisplayName("統合と元に戻すは、明細を書き換えた伝票ごとに監査（PRODUCT_MERGE／PRODUCT_UNMERGE）と再印刷用の快照の版を残す・関係ない伝票には残さない")
    void mergeAndRestoreWriteAuditAndSnapshot() {
        SlipMapper slipMapper = mock(SlipMapper.class);
        SlipPrintService print = mock(SlipPrintService.class);
        service = new ProductMergeService(jdbc, slipMapper, mock(ControlledProductMapper.class), ledger, audit);
        service.wire(print);
        String wrong = uniq("錫誤");
        String right = uniq("錫");
        long src = product(wrong, "誤分類", 300);
        long dst = product(right, "錫類", 320);
        long s = slip();
        item(s, src, wrong, "誤分類");
        long other = slip();
        item(other, dst, right, "錫類");
        Slip slip = new Slip();
        slip.setId(s);
        when(slipMapper.selectById(s)).thenReturn(slip);

        ProductMergeService.MergeResult merged = service.merge(src, dst, "kuma");
        verify(audit).logActionData(eq(slip), eq("PRODUCT_MERGE"), anyMap(), eq("kuma"));
        verify(print).snapshotAfterCustomerReassign(s, "kuma");

        service.restore(merged.mergeId(), "kuma");
        verify(audit).logActionData(eq(slip), eq("PRODUCT_UNMERGE"), anyMap(), eq("kuma"));
        verify(print, times(2)).snapshotAfterCustomerReassign(s, "kuma");

        verify(print, never()).snapshotAfterCustomerReassign(eq(other), anyString());
        verify(slipMapper, never()).selectById(other);
    }

    @Test
    @DisplayName("元に戻す: 同じ名前の商品が後から作られていたら断る")
    void restoreRefusesWhenNameTaken() {
        String wrong = uniq("真鍮x");
        long src = product(wrong, "誤分類", 1);
        long dst = product(uniq("真鍮y"), "真鍮類", 2);
        item(slip(), src, wrong, "誤分類");
        ProductMergeService.MergeResult merged = service.merge(src, dst, "kuma");
        product(wrong, "誤分類", 1);

        assertThatThrownBy(() -> service.restore(merged.mergeId(), "kuma"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("同じ名前の商品");
    }

    @Test
    @DisplayName("伝票と在庫以外から使われている商品・停止中の統合先・同じ商品へは統合しない（理由を並べ、何も変えない）")
    void blockedMergesChangeNothing() {
        String wrong = uniq("鉄誤");
        long src = product(wrong, "誤分類", 30);
        long dst = product(uniq("鉄"), "鉄類", 40);
        long it = item(slip(), src, wrong, "誤分類");
        jdbc.update("INSERT INTO product_tax_material_audit (product_id, old_classification, new_classification, reason, actor_name) "
                + "VALUES (?, 'UNCLASSIFIED', 'OTHER_METAL', 'test', 'kuma')", src);
        jdbc.update("UPDATE products SET is_active = FALSE WHERE id = ?", dst);

        assertThat(service.preview(src, dst).blockers())
                .anySatisfy(b -> assertThat(b).contains("停止中"))
                .contains("税務材質の修正記録");
        assertThatThrownBy(() -> service.merge(src, dst, "kuma"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("税務材質の修正記録").hasMessageContaining("停止中");
        assertThat(jdbc.queryForObject("SELECT product_id FROM slip_items WHERE id = ?", Long.class, it)).isEqualTo(src);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM products WHERE id = ?", Integer.class, src)).isEqualTo(1);
        verify(ledger, never()).upsertFor(anyLong(), any(), anyString());

        assertThatThrownBy(() -> service.merge(src, src, "kuma")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("統合の記録: 伝票の枚数（明細数ではない）と変更記録の id が一覧に残り、元に戻すの件数は明細だけ（在庫の行を数えない）")
    void mergeRecordKeepsSlipCountHistoryIdAndRestoreCountsItemsOnly() {
        String wrong = uniq("銅誤");
        long src = product(wrong, "誤分類", 900);
        long dst = product(uniq("銅"), "銅類", 950);
        long s = slip();
        item(s, src, wrong, "誤分類");
        item(s, src, wrong, "誤分類");
        jdbc.update("INSERT INTO inventory_transactions (product_id, product_name, transaction_type, weight, slip_id) "
                + "VALUES (?, ?, 'IN', 25, ?)", src, wrong, s);

        ProductMergeService.MergeResult merged = service.merge(src, dst, "kuma");
        assertThat(merged.historyId()).isNotNull();

        ProductMergeService.MergeRecord rec = service.recent(30).stream()
                .filter(r -> r.id() == merged.mergeId()).findFirst().orElseThrow();
        assertThat(rec.slipCount()).isEqualTo(1);
        assertThat(rec.itemCount()).isEqualTo(2);
        // 変更記録の「元に戻す」釦はこの id で統合を引く
        assertThat(rec.historyId()).isEqualTo(merged.historyId());

        ProductMergeService.RestoreResult restored = service.restore(merged.mergeId(), "kuma");
        assertThat(restored.itemCount()).isEqualTo(2);
    }

    @Test
    @DisplayName("官網の写真・官網公開価格・外場の記録がある商品は統合しない（理由を名前で並べる）")
    void websitePhotoPublicPriceAndFieldRecordBlockMerge() {
        long dst = product(uniq("ステン"), "ステン類", 100);

        long photo = product(uniq("ステン写"), "誤分類", 90);
        jdbc.update("INSERT INTO product_website_images (product_id, slot, mime, byte_size, sha256, image_bytes, created_at) "
                + "VALUES (?, 1, 'image/png', 1, ?, '\\x00'::bytea, now())", photo, "a".repeat(64));
        assertThat(service.preview(photo, dst).blockers()).contains("官網の写真");
        assertThatThrownBy(() -> service.merge(photo, dst, "kuma"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("官網の写真");

        long priced = product(uniq("ステン価"), "誤分類", 90);
        ControlledProductMapper controlled = mock(ControlledProductMapper.class);
        when(controlled.countPublicPriceReferences(priced)).thenReturn(1);
        ProductMergeService withPrice = new ProductMergeService(jdbc, mock(SlipMapper.class), controlled, ledger, audit);
        assertThat(withPrice.preview(priced, dst).blockers()).contains("官網公開価格");
        assertThatThrownBy(() -> withPrice.merge(priced, dst, "kuma"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("官網公開価格");

        long field = product(uniq("ステン外"), "誤分類", 90);
        // 外場の記録は端末・受付・行の外部キーが連なる。ここで見たいのは「行が在れば断る」だけなので外部キーを外して 1 行置く
        jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) c -> {
            try (var st = c.createStatement()) { st.execute("SET session_replication_role = replica"); }
            try (var ps = c.prepareStatement("INSERT INTO shared_work_recorded_sources (work_id, reading_id, source_version, "
                    + "line_id_snapshot, epoch, line_version_snapshot, product_id_snapshot, product_live_id, unit_code, master_revision, "
                    + "source, raw_inputs_json_text, gross, deduction, original_actor_kind, original_actor_id_text, original_device_key, "
                    + "committed_actor_kind, committed_actor_id_text, committed_device_key, committed_request_id, committed_at_ms) "
                    + "VALUES (gen_random_uuid(), 'r1', 1, 'l1', 1, 1, ?, ?, 'kg', ?, 'small', '{}', 10, 0, 'k', 'a', 'd', 'k', 'a', 'd', 'q', 1)")) {
                ps.setLong(1, field);
                ps.setLong(2, field);
                ps.setString(3, "b".repeat(64));
                ps.executeUpdate();
            } finally {
                try (var st = c.createStatement()) { st.execute("SET session_replication_role = DEFAULT"); }
            }
            return null;
        });
        assertThat(service.preview(field, dst).blockers()).contains("外場の記録");
        assertThatThrownBy(() -> service.merge(field, dst, "kuma"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("外場の記録");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM products WHERE id IN (?, ?, ?)", Integer.class, photo, priced, field))
                .isEqualTo(3);
    }
}
