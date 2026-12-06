package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 販売の整単税別（2026-10-05）を<b>実 PostgreSQL</b>で通す: 保存 → 読み戻し → 更新。
 * 単体テスト（SaleOrderPriceTaxModeTest）は判断だけ、ここは「DB に何が書かれ、DTO で何が返るか」。
 * 金額の式は変えていないので、期待値は従来の外税／内税と同じ数字。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"app.auth.jwt-secret=sale-whole-tax-test-only-secret-do-not-use-in-production",
        "app.product-feed.scheduler.enabled=false", "app.public-price.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"})
@DisplayName("販売の整単税別（実 PG）")
class SaleWholeSlipTaxModeIntegrationTest {
    @Container static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("sale_whole_tax").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource static void datasource(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
        r.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slips;
    @Autowired ProductMapper products;
    @Autowired CustomerMapper customers;
    @Autowired JdbcTemplate jdbc;
    @Autowired SlipMapper slipMapper;
    @Autowired ShipmentService shipments;
    @Autowired SlipPrintService prints;
    @Autowired TaxReportService reports;

    private Customer customer(String suffix) {
        Customer c = Customer.builder().name("整単税別" + suffix).plateNo("9942").defaultPaymentMethod("TRANSFER").build();
        customers.insert(c);
        return c;
    }

    private Product product(String name) {
        Product p = Product.builder().name(name).category("鉄").unit("kg").unitPrice(new BigDecimal("44"))
                .dustRate(BigDecimal.ZERO).build();
        products.insert(p);
        return p;
    }

    private static CreateSlipRequest.CreateSlipItemRequest line(Product p, String kg, String price, String mode) {
        return CreateSlipRequest.CreateSlipItemRequest.builder().productId(p.getId()).productName(p.getName())
                .grossWeight(new BigDecimal(kg)).unitPrice(new BigDecimal(price)).priceTaxMode(mode).build();
    }

    private static CreateSlipRequest request(Customer c, String header, List<CreateSlipRequest.CreateSlipItemRequest> lines) {
        return CreateSlipRequest.builder().customerId(c.getId()).customerName(c.getName()).plateNo(c.getPlateNo())
                .transactionDateTime("2026-06-15 10:00:00").operatorName("整単税別テスト").slipType("SALE")
                .salePriceTaxMode(header).taxRate(BigDecimal.TEN).paymentMethod("TRANSFER").skipNotification(true)
                .items(lines).build();
    }

    private List<String> storedModes(Long slipId) {
        return jdbc.queryForList("SELECT price_tax_mode FROM slip_items WHERE slip_id=? ORDER BY line_no", String.class, slipId);
    }

    private int slipCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM slips", Integer.class);
    }

    @Test @DisplayName("整単 税抜: 全行 EXCL で保存され、合計は外税（44,000 → 48,400・税 4,400）。読み戻しも EXCL")
    void exclusiveWholeSlip() {
        Customer c = customer("抜"); Product a = product("整単税別鉄抜"), b = product("整単税別銅抜");
        SlipDTO saved = slips.create(request(c, "EXCL", List.of(line(a, "1000", "40", null), line(b, "100", "40", null))));
        assertThat(saved.getTotalAmount()).isEqualByComparingTo("48400");
        assertThat(saved.getTaxAmount()).isEqualByComparingTo("4400");
        assertThat(storedModes(saved.getId())).containsExactly("EXCL", "EXCL");
        SlipDTO read = slips.getById(saved.getId());
        assertThat(read.getSalePriceTaxMode()).isEqualTo("EXCL");
        assertThat(read.getLegacyMixedSalePriceTaxMode()).isFalse();
    }

    @Test @DisplayName("整単 税込: 全行 INCL で保存され、合計は単価どおり（44,000・内税 4,000）。読み戻しも INCL")
    void inclusiveWholeSlip() {
        Customer c = customer("込"); Product a = product("整単税別鉄込"), b = product("整単税別銅込");
        SlipDTO saved = slips.create(request(c, "INCL", List.of(line(a, "1000", "40", null), line(b, "100", "40", null))));
        assertThat(saved.getTotalAmount()).isEqualByComparingTo("44000");
        assertThat(saved.getTaxAmount()).isEqualByComparingTo("4000");
        assertThat(storedModes(saved.getId())).containsExactly("INCL", "INCL");
        assertThat(slips.getById(saved.getId()).getSalePriceTaxMode()).isEqualTo("INCL");
    }

    @Test @DisplayName("ヘッダ無しの旧クライアント: 行の値が全部 INCL なら INCL、何も無ければ EXCL")
    void oldClientWithoutHeader() {
        Customer c = customer("旧客"); Product a = product("整単税別鉄旧");
        SlipDTO incl = slips.create(request(c, null, List.of(line(a, "1000", "40", "INCL"))));
        assertThat(storedModes(incl.getId())).containsExactly("INCL");
        SlipDTO none = slips.create(request(c, null, List.of(line(a, "1000", "40", null))));
        assertThat(storedModes(none.getId())).containsExactly("EXCL");
    }

    @Test @DisplayName("新しい混在は 400 で、伝票も明細も 1 件も作られない（行間の食い違い・ヘッダとの食い違い）")
    void newMixedIsRefusedAndNothingIsWritten() {
        Customer c = customer("混在拒否"); Product a = product("整単税別鉄拒"), b = product("整単税別銅拒");
        int slipsBefore = slipCount();
        int itemsBefore = jdbc.queryForObject("SELECT COUNT(*) FROM slip_items", Integer.class);
        assertThatThrownBy(() -> slips.create(request(c, null, List.of(line(a, "1000", "40", "EXCL"), line(b, "1", "550", "INCL")))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> slips.create(request(c, "INCL", List.of(line(a, "1000", "40", "EXCL")))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(slipCount()).isEqualTo(slipsBefore);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_items", Integer.class)).isEqualTo(itemsBefore);
    }

    @Test @DisplayName("混在の新規は、新しい品名の自動登録（products）にも伝票番号にも触れずに 400")
    void mixedCreateDoesNotAutoRegisterProducts() {
        Customer c = customer("自動登録"); Product known = product("整単税別既存");
        int productsBefore = jdbc.queryForObject("SELECT COUNT(*) FROM products", Integer.class);
        CreateSlipRequest.CreateSlipItemRequest brandNew = CreateSlipRequest.CreateSlipItemRequest.builder()
                .productName("整単税別・新しい品名").grossWeight(new BigDecimal("1")).unitPrice(new BigDecimal("550")).priceTaxMode("INCL").build();
        assertThatThrownBy(() -> slips.create(request(c, null, List.of(line(known, "1000", "44", "EXCL"), brandNew))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM products", Integer.class)).isEqualTo(productsBefore);
    }

    @Test @DisplayName("保存済みの整単伝票を混在へ更新しようとすると 400。旧い明細は消えず、金額も税別も元のまま")
    void updateToMixedIsRefusedBeforeTheOldLinesAreDeleted() {
        Customer c = customer("混在更新拒否"); Product a = product("整単税別鉄更"), b = product("整単税別銅更");
        SlipDTO first = slips.create(request(c, "INCL", List.of(line(a, "1000", "40", null), line(b, "100", "40", null))));
        List<Long> ids = jdbc.queryForList("SELECT id FROM slip_items WHERE slip_id=? ORDER BY line_no", Long.class, first.getId());
        CreateSlipRequest mixed = request(c, null, List.of(line(a, "1000", "40", "INCL"), line(b, "100", "40", "EXCL")));
        mixed.setVersion(first.getVersion());
        assertThatThrownBy(() -> slips.update(first.getId(), mixed)).isInstanceOf(IllegalArgumentException.class);
        assertThat(jdbc.queryForList("SELECT id FROM slip_items WHERE slip_id=? ORDER BY line_no", Long.class, first.getId())).isEqualTo(ids);
        assertThat(storedModes(first.getId())).containsExactly("INCL", "INCL");
        assertThat(slips.getById(first.getId()).getTotalAmount()).isEqualByComparingTo("44000");
    }

    @Test @DisplayName("更新: 保存済みが INCL なら、ヘッダ無しの再保存でも INCL のまま（EXCL に戻らない）")
    void updateKeepsInclusive() {
        Customer c = customer("更新維持"); Product a = product("整単税別鉄維");
        SlipDTO first = slips.create(request(c, "INCL", List.of(line(a, "1000", "40", null))));
        CreateSlipRequest again = request(c, null, List.of(line(a, "1000", "40", null)));
        again.setVersion(first.getVersion());
        SlipDTO saved = slips.update(first.getId(), again);
        assertThat(saved.getTotalAmount()).isEqualByComparingTo("40000");
        assertThat(storedModes(saved.getId())).containsExactly("INCL");
    }

    @Test @DisplayName("更新: ヘッダで税別を替えると全行が替わり、合計も新しい意味で再計算される（税込→税抜）")
    void updateSwitchesWholeSlip() {
        Customer c = customer("更新切替"); Product a = product("整単税別鉄切"), b = product("整単税別銅切");
        SlipDTO first = slips.create(request(c, "INCL", List.of(line(a, "1000", "40", null), line(b, "100", "40", null))));
        assertThat(first.getTotalAmount()).isEqualByComparingTo("44000");
        CreateSlipRequest sw = request(c, "EXCL", List.of(line(a, "1000", "40", null), line(b, "100", "40", null)));
        sw.setVersion(first.getVersion());
        SlipDTO saved = slips.update(first.getId(), sw);
        assertThat(saved.getTotalAmount()).isEqualByComparingTo("48400");
        assertThat(storedModes(saved.getId())).containsExactly("EXCL", "EXCL");
    }

    private SlipDTO legacyMixedSlip(Customer c, Product a, Product b) {
        SlipDTO first = slips.create(request(c, "EXCL", List.of(line(a, "1000", "44", null), line(b, "1", "550", null))));
        jdbc.update("UPDATE slip_items SET price_tax_mode='INCL' WHERE slip_id=? AND line_no=2", first.getId());
        jdbc.update("UPDATE slips SET total_amount=48950, tax_amount=4450 WHERE id=?", first.getId());
        return slips.getById(first.getId());
    }

    @Test @DisplayName("旧混在単: 読み戻しは null＋legacyMixed=true。備考だけの再保存は明細・金額が 1 円も動かない")
    void legacyMixedResaveWithoutTouchingLinesIsUnchanged() {
        Customer c = customer("旧混在"); Product a = product("整単税別鉄混"), b = product("整単税別銅混");
        SlipDTO legacy = legacyMixedSlip(c, a, b);
        assertThat(legacy.getSalePriceTaxMode()).isNull();
        assertThat(legacy.getLegacyMixedSalePriceTaxMode()).isTrue();
        CreateSlipRequest remark = request(c, null, List.of(line(a, "1000", "44", null), line(b, "1", "550", null)));
        remark.setRemarks("備考だけ変更");
        remark.setVersion(legacy.getVersion());
        SlipDTO saved = slips.update(legacy.getId(), remark);
        assertThat(saved.getTotalAmount()).isEqualByComparingTo("48950");
        assertThat(saved.getTaxAmount()).isEqualByComparingTo("4450");
        assertThat(storedModes(saved.getId())).containsExactly("EXCL", "INCL");
        assertThat(saved.getLegacyMixedSalePriceTaxMode()).isTrue();
    }

    @Test @DisplayName("旧混在単: 単価を直す再保存はヘッダ無しなら 400、DB は元のまま")
    void legacyMixedPriceChangeWithoutHeaderIsRefused() {
        Customer c = customer("旧混在直"); Product a = product("整単税別鉄直"), b = product("整単税別銅直");
        SlipDTO legacy = legacyMixedSlip(c, a, b);
        CreateSlipRequest edit = request(c, null, List.of(line(a, "1000", "45", null), line(b, "1", "550", null)));
        edit.setVersion(legacy.getVersion());
        assertThatThrownBy(() -> slips.update(legacy.getId(), edit)).isInstanceOf(IllegalArgumentException.class);
        assertThat(storedModes(legacy.getId())).containsExactly("EXCL", "INCL");
        assertThat(slips.getById(legacy.getId()).getTotalAmount()).isEqualByComparingTo("48950");
    }

    @Test @DisplayName("旧混在単: 整単の税別を明示すれば全行がそろい、その意味で再計算される（税込を選ぶと 44,550）")
    void legacyMixedWithExplicitModeUnifies() {
        Customer c = customer("旧混在統一"); Product a = product("整単税別鉄統"), b = product("整単税別銅統");
        SlipDTO legacy = legacyMixedSlip(c, a, b);
        CreateSlipRequest unify = request(c, "INCL", List.of(line(a, "1000", "44", null), line(b, "1", "550", null)));
        unify.setVersion(legacy.getVersion());
        SlipDTO saved = slips.update(legacy.getId(), unify);
        assertThat(storedModes(saved.getId())).containsExactly("INCL", "INCL");
        assertThat(saved.getTotalAmount()).isEqualByComparingTo("44550");
        assertThat(saved.getLegacyMixedSalePriceTaxMode()).isFalse();
        assertThat(saved.getSalePriceTaxMode()).isEqualTo("INCL");
    }

    private String pdfText(byte[] bytes) throws Exception {
        try (PdfDocument pdf = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            StringBuilder text = new StringBuilder();
            for (int n = 1; n <= pdf.getNumberOfPages(); n++) text.append(PdfTextExtractor.getTextFromPage(pdf.getPage(n)));
            return Normalizer.normalize(text.toString(), Normalizer.Form.NFKC);
        }
    }

    /**
     * 整単の新規伝票が、保存 → 読み戻し → 更新 → 印刷 PDF（冷再印刷）→ 出荷派生 → 税理士 CSV まで、
     * 同じ原単価・同じ税別・同じ合計で通る（Codex 1.7 の 4 PG 用例に相当する経路を自分の式で確認）。
     */
    @ParameterizedTest(name = "整単 {0}: 単価 {1} → 合計 {2}・税 {3}")
    @CsvSource({"EXCL,500,550,50,単価(税抜)", "INCL,550,550,50,550(込)"})
    void wholeSlipSaveReadUpdatePrintShipmentAndCsvKeepTheSameRawPriceAndMode(String mode, String price, String total,
                                                                             String tax, String label) throws Exception {
        Customer c = customer("経路" + mode); Product p = product("整単経路品" + mode);
        CreateSlipRequest req = request(c, mode, List.of(line(p, "1", price, null)));
        SlipDTO first = slips.create(req);
        assertThat(first.getSalePriceTaxMode()).isEqualTo(mode);
        assertThat(first.getTotalAmount()).isEqualByComparingTo(total);
        assertThat(first.getTaxAmount()).isEqualByComparingTo(tax);
        assertThat(slips.getById(first.getId()).getItems().get(0).getUnitPrice()).isEqualByComparingTo(price);
        CreateSlipRequest again = request(c, mode, List.of(line(p, "1", price, null)));
        again.setVersion(first.getVersion());
        SlipDTO saved = slips.update(first.getId(), again);
        assertThat(saved.getSalePriceTaxMode()).isEqualTo(mode);
        assertThat(saved.getTotalAmount()).isEqualByComparingTo(total);
        assertThat(pdfText(prints.renderPrintPdf(first.getId(), false, "検証"))).contains(label, "¥" + price, "¥" + total);
        assertThat(pdfText(prints.renderPrintPdf(first.getId(), true, "検証"))).contains(label);
        Slip raw = slipMapper.selectById(first.getId());
        shipments.createFromSaleSlip(raw);
        assertThat(jdbc.queryForObject("SELECT si.price_tax_mode FROM shipment_items si JOIN shipments sh ON sh.id=si.shipment_id WHERE sh.slip_id=?",
                String.class, first.getId())).isEqualTo(mode);
        jdbc.update("UPDATE slips SET sale_confirmed_at=CURRENT_TIMESTAMP WHERE id=?", first.getId());
        var rows = reports.buildSalesRows(reports.loadMonthData(raw.getTransactionDate().getYear(), raw.getTransactionDate().getMonthValue()))
                .stream().filter(row -> c.getName().equals(row.customerName())).toList();
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).totalAmount()).isEqualTo(new BigDecimal(total).longValueExact());
        assertThat(rows.get(0).unitPriceIncl()).isEqualByComparingTo(total);
    }

    @Test @DisplayName("旧混在単: 画面が行 ID を送る再保存では、明細の ID が保たれる（凍結済みの参照が切れない）")
    void legacyMixedResaveWithItemIdsKeepsTheSameLineIds() {
        Customer c = customer("旧混在ID"); Product a = product("整単税別鉄ID"), b = product("整単税別銅ID");
        SlipDTO legacy = legacyMixedSlip(c, a, b);
        List<Long> ids = jdbc.queryForList("SELECT id FROM slip_items WHERE slip_id=? ORDER BY line_no", Long.class, legacy.getId());
        var first = line(a, "1000", "44", null); first.setItemId(ids.get(0));
        var second = line(b, "1", "550", null); second.setItemId(ids.get(1));
        CreateSlipRequest remark = request(c, null, List.of(first, second));
        remark.setRemarks("ID 付きの再保存"); remark.setVersion(legacy.getVersion());
        SlipDTO saved = slips.update(legacy.getId(), remark);
        assertThat(jdbc.queryForList("SELECT id FROM slip_items WHERE slip_id=? ORDER BY line_no", Long.class, saved.getId())).isEqualTo(ids);
        assertThat(saved.getTotalAmount()).isEqualByComparingTo("48950");
        assertThat(storedModes(saved.getId())).containsExactly("EXCL", "INCL");
    }
}
