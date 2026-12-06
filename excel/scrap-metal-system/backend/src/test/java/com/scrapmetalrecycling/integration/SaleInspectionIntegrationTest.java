package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SaleCorrectionRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.exception.ReceivableLockedException;
import com.scrapmetalrecycling.exception.SlipConflictException;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SalesInspectionService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 売鉄記録の検収訂正（裁定 258〔仮番〕）を実 DB で。印刷済みの売りを番号も状態も変えずに直せる・金額と外税は開単と同じ式・
 * 売掛金が追随・当社の計量は一度だけ写る・「うち」は元の行の重量引へ入る・確認済み／請求書済みは直せない。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 売鉄記録の検収訂正（実 DB）")
class SaleInspectionIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired SalesInspectionService inspection;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired com.scrapmetalrecycling.service.PaymentService paymentService;
    @Autowired com.scrapmetalrecycling.service.SaleRecordHistoryService history;

    private Customer buyer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 総重量 5200 / 空車 3000 / 単価 50 の 1 行の売り（外税 10%）を作って印刷済みにする */
    private SlipDTO printedSale(Customer c) {
        SlipDTO s = savedSale(c);
        jdbc.update("UPDATE slips SET status='PRINTED', printed_at=now(), version=version+1 WHERE id=?", s.getId());
        return s;
    }

    /** 同じ 1 行の売りを、印刷しないまま（SAVED）で作る */
    private SlipDTO savedSale(Customer c) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("検収テスト新断");
        item.setGrossWeight(new BigDecimal("5200"));
        item.setEmptyWeight(new BigDecimal("3000"));
        item.setDustRate(BigDecimal.ZERO);
        item.setWeightDeduction(new BigDecimal("20"));
        item.setUnitPrice(new BigDecimal("50"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType("SALE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return slipService.create(req);
    }

    private int version(long slipId) {
        return jdbc.queryForObject("SELECT version FROM slips WHERE id=?", Integer.class, slipId);
    }

    private long firstItemId(long slipId) {
        return jdbc.queryForObject("SELECT id FROM slip_items WHERE slip_id=? AND line_no=1", Long.class, slipId);
    }

    private static SaleCorrectionRequest.Line line(Long itemId, String name, String gross, String empty, String own, String price, Integer splitOf) {
        SaleCorrectionRequest.Line l = new SaleCorrectionRequest.Line();
        l.setItemId(itemId);
        l.setProductName(name);
        l.setGrossWeight(new BigDecimal(gross));
        l.setEmptyWeight(new BigDecimal(empty));
        l.setDustRate(BigDecimal.ZERO);
        l.setOwnDeduction(new BigDecimal(own));
        l.setUnitPrice(new BigDecimal(price));
        l.setPriceTaxMode("EXCL");
        l.setSplitOf(splitOf);
        return l;
    }

    private SaleCorrectionRequest req(long slipId, SaleCorrectionRequest.Line... lines) {
        SaleCorrectionRequest r = new SaleCorrectionRequest();
        r.setVersion(version(slipId));
        r.setItems(new ArrayList<>(List.of(lines)));
        return r;
    }

    @Test
    @DisplayName("印刷済みの売りを番号・状態そのままで直せる。金額は floor(正味×単価)・外税は 1 回だけ丸め・売掛金が追随・当社の計量は一度だけ写る")
    void correctsPrintedSaleAndKeepsBaselineOnce() {
        Customer c = buyer("検収 買主A");
        SlipDTO s = printedSale(c);
        Map<String, Object> before = jdbc.queryForMap("SELECT slip_no, status, total_amount FROM slips WHERE id=?", s.getId());

        // 買主の量り直し: 5210 / 2980、引き 20、単価 50.5
        SlipDTO after = slipService.correctSaleRecord(s.getId(),
                req(s.getId(), line(firstItemId(s.getId()), "検収テスト新断", "5210", "2980", "20", "50.5", null)), "admin1");

        // 正味 = 5210 − 2980 − 20 = 2210、金額 = floor(2210 × 50.5) = 111605、外税 = round(111605 × 10%) = 11161
        Map<String, Object> row = jdbc.queryForMap("SELECT slip_no, status, total_amount, tax_amount FROM slips WHERE id=?", s.getId());
        assertThat(row.get("slip_no")).isEqualTo(before.get("slip_no"));
        assertThat(row.get("status")).isEqualTo("PRINTED");
        assertThat((BigDecimal) row.get("tax_amount")).isEqualByComparingTo("11161");
        assertThat((BigDecimal) row.get("total_amount")).isEqualByComparingTo("122766");
        assertThat(jdbc.queryForObject("SELECT amount FROM slip_items WHERE slip_id=?", BigDecimal.class, s.getId()))
                .isEqualByComparingTo("111605");
        assertThat(jdbc.queryForObject("SELECT total_incl_tax FROM shipments WHERE slip_id=? AND source='SLIP'", BigDecimal.class, s.getId()))
                .isEqualByComparingTo(after.getTotalAmount());

        String baseline = jdbc.queryForObject("SELECT items_json FROM sale_record_baselines WHERE slip_id=?", String.class, s.getId());
        assertThat(baseline).contains("\"grossWeight\":5200").contains("\"emptyWeight\":3000");
        assertThat(jdbc.queryForObject("SELECT total_amount FROM sale_record_baselines WHERE slip_id=?", BigDecimal.class, s.getId()))
                .isEqualByComparingTo((BigDecimal) before.get("total_amount"));

        // 2 回目の訂正でも当社の計量は書き換わらない
        slipService.correctSaleRecord(s.getId(),
                req(s.getId(), line(firstItemId(s.getId()), "検収テスト新断", "5300", "2980", "20", "50.5", null)), "admin1");
        assertThat(jdbc.queryForObject("SELECT items_json FROM sale_record_baselines WHERE slip_id=?", String.class, s.getId()))
                .isEqualTo(baseline);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_audit_log WHERE slip_id=? AND action='SALE_CORRECT'", Integer.class, s.getId()))
                .isEqualTo(2);
    }

    @Test
    @DisplayName("「うち」の行: 抜いた公斤（総重量−空車）が元の行の重量引へ足され、元の行の重量は動かない")
    void splitLineMovesKgIntoParentDeduction() {
        Customer c = buyer("検収 買主B");
        SlipDTO s = printedSale(c);
        slipService.correctSaleRecord(s.getId(), req(s.getId(),
                line(firstItemId(s.getId()), "検収テスト新断", "5200", "3000", "20", "50", null),
                line(null, "検収テストダライ粉", "300", "0", "3", "30", 1)), "admin1");

        List<Map<String, Object>> items = jdbc.queryForList(
                "SELECT line_no, gross_weight, weight_deduction, net_weight, split_of_line_no FROM slip_items WHERE slip_id=? ORDER BY line_no", s.getId());
        assertThat((BigDecimal) items.get(0).get("gross_weight")).isEqualByComparingTo("5200");
        assertThat((BigDecimal) items.get(0).get("weight_deduction")).isEqualByComparingTo("320");
        assertThat((BigDecimal) items.get(0).get("net_weight")).isEqualByComparingTo("1880");
        assertThat(items.get(0).get("split_of_line_no")).isNull();
        assertThat((BigDecimal) items.get(1).get("net_weight")).isEqualByComparingTo("297");
        assertThat(items.get(1).get("split_of_line_no")).isEqualTo(1);
    }

    @Test
    @DisplayName("確認済みは直せない（409）。「修正する」で外せば直せる")
    void checkedSlipIsLockedUntilUnchecked() {
        Customer c = buyer("検収 買主C");
        SlipDTO s = printedSale(c);
        assertThatThrownBy(() -> inspection.check(List.of(new SalesInspectionService.SlipRef(s.getId(), version(s.getId()))), "admin1"))
                .as("売上に入っていない伝票は確認できない").isInstanceOf(IllegalArgumentException.class);
        slipService.confirmSaleRecord(s.getId());
        assertThatThrownBy(() -> inspection.check(List.of(new SalesInspectionService.SlipRef(s.getId(), version(s.getId()) - 1)), "admin1"))
                .as("古い版数では確認できない").isInstanceOf(SlipConflictException.class);
        assertThat(inspection.check(List.of(new SalesInspectionService.SlipRef(s.getId(), version(s.getId()))), "admin1")).isEqualTo(1);

        int v = version(s.getId());
        assertThatThrownBy(() -> slipService.correctSaleRecord(s.getId(),
                req(s.getId(), line(firstItemId(s.getId()), "検収テスト新断", "5100", "3000", "20", "50", null)), "admin1"))
                .isInstanceOf(SlipConflictException.class);
        assertThat(version(s.getId())).isEqualTo(v);

        assertThat(inspection.uncheck(s.getId(), "admin1")).isTrue();
        slipService.correctSaleRecord(s.getId(),
                req(s.getId(), line(firstItemId(s.getId()), "検収テスト新断", "5100", "3000", "20", "50", null)), "admin1");
        assertThat(jdbc.queryForObject("SELECT net_weight FROM slip_items WHERE slip_id=?", BigDecimal.class, s.getId()))
                .isEqualByComparingTo("2080");
    }

    @Test
    @DisplayName("請求書に載った売りは直せず、伝票・明細・版数のどれも動かない")
    void invoicedSaleIsRefusedAndNothingMoves() {
        Customer c = buyer("検収 買主D");
        SlipDTO s = printedSale(c);
        long invoiceId = jdbc.queryForObject(
                "INSERT INTO invoices(invoice_no, customer_id, issue_date, total_amount, status, created_at) VALUES ('TST-INV-1', ?, CURRENT_DATE, 0, 'issued', now()) RETURNING id",
                Long.class, c.getId());
        jdbc.update("UPDATE shipments SET invoice_id=? WHERE slip_id=? AND source='SLIP'", invoiceId, s.getId());
        Map<String, Object> before = jdbc.queryForMap("SELECT version, total_amount FROM slips WHERE id=?", s.getId());

        assertThatThrownBy(() -> slipService.correctSaleRecord(s.getId(),
                req(s.getId(), line(firstItemId(s.getId()), "検収テスト新断", "6000", "3000", "20", "50", null)), "admin1"))
                .isInstanceOf(ReceivableLockedException.class);
        assertThat(jdbc.queryForMap("SELECT version, total_amount FROM slips WHERE id=?", s.getId())).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT gross_weight FROM slip_items WHERE slip_id=?", BigDecimal.class, s.getId()))
                .isEqualByComparingTo("5200");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sale_record_baselines WHERE slip_id=?", Integer.class, s.getId()))
                .as("断った訂正は当社の計量も写さない（巻き戻る）").isZero();
    }

    @Test
    @DisplayName("8 行・2 段の「うち」・古い版数は断る")
    void refusesTooManyLinesChainedSplitAndStaleVersion() {
        Customer c = buyer("検収 買主E");
        SlipDTO s = printedSale(c);
        long id = firstItemId(s.getId());
        SaleCorrectionRequest.Line[] eight = new SaleCorrectionRequest.Line[8];
        eight[0] = line(id, "検収テスト新断", "5200", "3000", "0", "50", null);
        for (int i = 1; i < 8; i++) eight[i] = line(null, "検収テスト新断", "10", "0", "0", "50", null);
        assertThatThrownBy(() -> slipService.correctSaleRecord(s.getId(), req(s.getId(), eight), "admin1"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> slipService.correctSaleRecord(s.getId(), req(s.getId(),
                line(id, "検収テスト新断", "5200", "3000", "0", "50", null),
                line(null, "検収テスト甲", "10", "0", "0", "50", 1),
                line(null, "検収テスト乙", "5", "0", "0", "50", 2)), "admin1"))
                .isInstanceOf(IllegalArgumentException.class);
        SaleCorrectionRequest stale = req(s.getId(), line(id, "検収テスト新断", "5200", "3000", "0", "50", null));
        stale.setVersion(stale.getVersion() - 1);
        assertThatThrownBy(() -> slipService.correctSaleRecord(s.getId(), stale, "admin1"))
                .isInstanceOf(SlipConflictException.class);
    }

    @Test
    @DisplayName("一覧は売上に入っていない売りも返し（inSales=false）、仕切書の合計を往復できる")
    @SuppressWarnings("unchecked")
    void sheetIncludesUnconfirmedAndStatements() {
        Customer c = buyer("検収 買主F");
        SlipDTO s = printedSale(c);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        inspection.putStatement(today, c.getId(), new BigDecimal("120000"), "admin1");
        Map<String, Object> sheet = inspection.sheet(today.atStartOfDay(), today.plusDays(1).atStartOfDay());
        Map<String, Object> mine = ((List<Map<String, Object>>) sheet.get("slips")).stream()
                .filter(r -> r.get("slipId").equals(s.getId())).findFirst().orElseThrow();
        assertThat(mine.get("inSales")).isEqualTo(false);
        assertThat(mine.get("lock")).isNull();
        assertThat((List<?>) mine.get("items")).hasSize(1);
        assertThat(sheet.get("statements").toString()).contains("120000");

        inspection.putStatement(today, c.getId(), null, "admin1");
        Map<String, Object> again = inspection.sheet(today.atStartOfDay(), today.plusDays(1).atStartOfDay());
        assertThat(again.get("statements").toString()).doesNotContain("120000");
        assertThatThrownBy(() -> inspection.putStatement(today, c.getId(), new BigDecimal("1.5"), "admin1"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("記帳済みの売りは直せず、伝票・明細・版数・当社の計量のどれも動かない")
    void ledgerConfirmedSaleIsRefusedAndNothingMoves() {
        Customer c = buyer("検収 買主G");
        SlipDTO s = printedSale(c);
        jdbc.update("UPDATE slips SET status='LEDGER_CONFIRMED' WHERE id=?", s.getId());
        Map<String, Object> before = jdbc.queryForMap("SELECT version, total_amount, status FROM slips WHERE id=?", s.getId());

        assertThatThrownBy(() -> slipService.correctSaleRecord(s.getId(),
                req(s.getId(), line(firstItemId(s.getId()), "検収テスト新断", "6000", "3000", "20", "50", null)), "admin1"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("記帳済み");
        assertThat(jdbc.queryForMap("SELECT version, total_amount, status FROM slips WHERE id=?", s.getId())).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT gross_weight FROM slip_items WHERE slip_id=?", BigDecimal.class, s.getId()))
                .isEqualByComparingTo("5200");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sale_record_baselines WHERE slip_id=?", Integer.class, s.getId()))
                .isZero();
    }

    @Test
    @DisplayName("検収で直した・確認の印が付いた売り（未印刷）を作廃して完全削除すると、当社の計量と確認の印も一緒に消える（FK で 500 にならない）")
    void permanentDeleteClearsBaselineAndCheck() {
        Customer c = buyer("検収 買主H");
        SlipDTO s = savedSale(c);
        slipService.correctSaleRecord(s.getId(),
                req(s.getId(), line(firstItemId(s.getId()), "検収テスト新断", "5210", "2980", "20", "50", null)), "admin1");
        jdbc.update("INSERT INTO sale_record_checks (slip_id, checked_at, checked_by) VALUES (?, now(), 'admin1')", s.getId());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sale_record_baselines WHERE slip_id=?", Integer.class, s.getId())).isEqualTo(1);

        slipService.delete(s.getId(), "検収テストの後始末", "admin1");
        slipService.permanentDelete(s.getId(), "admin1");

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slips WHERE id=?", Integer.class, s.getId())).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sale_record_baselines WHERE slip_id=?", Integer.class, s.getId())).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sale_record_checks WHERE slip_id=?", Integer.class, s.getId())).isZero();
    }

    // ========== 入金（売鉄記録 v7 第 2 便） ==========

    private long shipmentOf(long slipId) {
        return jdbc.queryForObject("SELECT id FROM shipments WHERE slip_id=? AND source='SLIP'", Long.class, slipId);
    }

    private BigDecimal paidOf(long slipId) {
        return jdbc.queryForObject("SELECT COALESCE(SUM(allocated_amount),0) FROM payment_allocations WHERE shipment_id=?",
                BigDecimal.class, shipmentOf(slipId));
    }

    private BigDecimal totalOf(long slipId) {
        return jdbc.queryForObject("SELECT total_amount FROM slips WHERE id=?", BigDecimal.class, slipId);
    }

    @Test
    @DisplayName("入金は選んだ伝票だけへ並べた順に充て、同じ買主の古い未収（FIFO の先頭）には吸わせない")
    void paymentGoesOnlyToChosenSlips() {
        Customer c = buyer("検収 買主P");
        SlipDTO older = printedSale(c);
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        // 古い方を FIFO の先頭にする（期日を一番前へ）
        jdbc.update("UPDATE shipments SET payment_due_date = CURRENT_DATE - 60 WHERE id=?", shipmentOf(older.getId()));
        BigDecimal ta = totalOf(a.getId());
        BigDecimal partOfB = new BigDecimal("1000");

        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), b.getId()), ta.add(partOfB), LocalDate.now(JstBusinessDate.ZONE), null, "通帳 11/11", null), "admin1");

        assertThat(res.get("paymentId")).isNotNull();
        assertThat(paidOf(older.getId())).as("選んでいない古い未収には入らない").isEqualByComparingTo("0");
        assertThat(paidOf(a.getId())).isEqualByComparingTo(ta);
        assertThat(paidOf(b.getId())).isEqualByComparingTo(partOfB);
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, shipmentOf(a.getId()))).isEqualTo("settled");
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, shipmentOf(b.getId()))).isEqualTo("partial_paid");
        assertThat(jdbc.queryForObject("SELECT payment_method FROM payments WHERE id=?", String.class, res.get("paymentId")))
                .isEqualTo("BANK_TRANSFER");
    }

    @Test
    @DisplayName("選んだ伝票の残りを超える額・ほかの買主の伝票・0 円・先の日付は断り、入金も消込も残さない")
    void paymentRefusesOverAndForeignAndLeavesNothing() {
        Customer c = buyer("検収 買主Q");
        Customer other = buyer("検収 買主Q2");
        SlipDTO a = printedSale(c);
        SlipDTO foreign = printedSale(other);
        int before = jdbc.queryForObject("SELECT COUNT(*) FROM payments", Integer.class);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);

        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), totalOf(a.getId()).add(BigDecimal.ONE), today, null, null, null), "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("超えています");
        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), foreign.getId()), BigDecimal.TEN, today, null, null, null), "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("ほかの買主");
        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), BigDecimal.ZERO, today, null, null, null), "admin1"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), BigDecimal.TEN, today.plusDays(1), null, null, null), "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("先の日付");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM payments", Integer.class)).isEqualTo(before);
        assertThat(paidOf(a.getId())).isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("一覧は伝票ごとの売掛金（額・入った額・入金の内訳）と買主の条件・帳簿の始まりを返し、入金があれば直せない印（RECEIVED）")
    @SuppressWarnings("unchecked")
    void sheetCarriesReceivableAndTerms() {
        Customer c = buyer("検収 買主R");
        SlipDTO a = printedSale(c);
        inspection.putTerms(c.getId(), 31, 25, "admin1");
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), new BigDecimal("5000"), LocalDate.now(JstBusinessDate.ZONE), "CASH", null, null), "admin1");
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        Map<String, Object> sheet = inspection.sheet(today.atStartOfDay(), today.plusDays(1).atStartOfDay());
        Map<String, Object> mine = ((List<Map<String, Object>>) sheet.get("slips")).stream()
                .filter(r -> r.get("slipId").equals(a.getId())).findFirst().orElseThrow();
        Map<String, Object> rec = (Map<String, Object>) mine.get("receivable");
        assertThat((BigDecimal) rec.get("total")).isEqualByComparingTo(totalOf(a.getId()));
        assertThat((BigDecimal) rec.get("paid")).isEqualByComparingTo("5000");
        assertThat((List<Map<String, Object>>) rec.get("payments")).singleElement()
                .satisfies(p -> assertThat(p.get("method")).isEqualTo("CASH"));
        assertThat(mine.get("lock")).isEqualTo("RECEIVED");
        assertThat(sheet.get("ledgerStart")).isEqualTo("2026-11-01");
        assertThat((List<Map<String, Object>>) sheet.get("buyers")).anySatisfy(b -> {
            assertThat(b.get("customerId")).isEqualTo(c.getId());
            assertThat(b.get("closingDay")).isEqualTo(31);
            assertThat(b.get("paymentDay")).isEqualTo(25);
        });

        // 取り消すと入った額は 0 に戻り、直せる
        long paymentId = ((Number) ((List<Map<String, Object>>) rec.get("payments")).get(0).get("paymentId")).longValue();
        paymentService.voidPayment(paymentId, "admin1");
        Map<String, Object> again = ((List<Map<String, Object>>) inspection.sheet(today.atStartOfDay(), today.plusDays(1).atStartOfDay())
                .get("slips")).stream().filter(r -> r.get("slipId").equals(a.getId())).findFirst().orElseThrow();
        assertThat((BigDecimal) ((Map<String, Object>) again.get("receivable")).get("paid")).isEqualByComparingTo("0");
        assertThat(again.get("lock")).isNull();
    }

    @SuppressWarnings("unchecked")
    private static List<Long> slipIdsOf(Map<String, Object> sheet) {
        return ((List<Map<String, Object>>) sheet.get("slips")).stream().map(r -> (Long) r.get("slipId")).toList();
    }

    private static SalesInspectionService.SearchQuery q(String lo, String hi, Integer slipNo, String plate, String text) {
        return new SalesInspectionService.SearchQuery(lo == null ? null : new BigDecimal(lo), hi == null ? null : new BigDecimal(hi), slipNo, plate, text, null, null);
    }

    /** 同じ検索を、画面で選んでいる買主・品目の範囲の中で */
    private static SalesInspectionService.SearchQuery within(SalesInspectionService.SearchQuery q, Long customerId, String productName) {
        return new SalesInspectionService.SearchQuery(q.amountLo(), q.amountHi(), q.slipNo(), q.plate(), q.text(), customerId, productName);
    }

    @Test
    @DisplayName("検索（第 3 便 F）: 伝票番号・金額（1 枚／組の合計／入金 1 回）・車番・品名のどれでも、当たった組（日 × 買主）を期間に関わらず丸ごと返す")
    @SuppressWarnings("unchecked")
    void searchFindsWholeGroupsAcrossPeriods() {
        Customer c1 = buyer("検収 買主S1");
        SlipDTO a = printedSale(c1);
        SlipDTO b = printedSale(c1);
        Customer c2 = buyer("検収 買主S2");
        SlipDTO old = printedSale(c2);
        // 1 年以上前の日・車番 0012・品名は半角カナ＋全角英数（探す側は「アルミ缶h2」）
        jdbc.update("UPDATE slips SET transaction_date = TIMESTAMP '2025-03-05 10:00:00', plate_no = '0012' WHERE id=?", old.getId());
        jdbc.update("UPDATE slip_items SET product_name = '検索ｱﾙﾐ缶Ｈ２' WHERE slip_id=?", old.getId());
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        inspection.putStatement(today, c1.getId(), new BigDecimal("123456"), "admin1");
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c1.getId(), List.of(a.getId()), new BigDecimal("4321"), today, "BANK_TRANSFER", null, null), "admin1");
        BigDecimal one = totalOf(a.getId());
        BigDecimal pair = one.add(totalOf(b.getId()));

        // 伝票番号: a だけが当たるが、同じ組の b も返る（組の合計が欠けない）。別の買主・別の日は返らない
        Map<String, Object> byNo = inspection.search(q(null, null, a.getSlipNo(), null, null));
        assertThat(slipIdsOf(byNo)).containsExactlyInAnyOrder(a.getId(), b.getId());
        assertThat(byNo.get("hitGroups")).isEqualTo(1L);
        assertThat(byNo.get("truncated")).isEqualTo(false);
        assertThat(byNo.get("ledgerStart")).isEqualTo("2026-11-01");
        // 形は一覧と同じ（明細・売掛金つき）。仕切書の合計は返す組の分だけ
        Map<String, Object> rowA = ((List<Map<String, Object>>) byNo.get("slips")).stream().filter(r -> r.get("slipId").equals(a.getId())).findFirst().orElseThrow();
        assertThat((List<?>) rowA.get("items")).hasSize(1);
        assertThat((BigDecimal) ((Map<String, Object>) rowA.get("receivable")).get("paid")).isEqualByComparingTo("4321");
        assertThat((List<com.scrapmetalrecycling.service.SaleInspectionStore.Statement>) byNo.get("statements")).singleElement()
                .satisfies(st -> { assertThat(st.customerId()).isEqualTo(c1.getId()); assertThat(st.total()).isEqualByComparingTo("123456"); });
        assertThat((List<Map<String, Object>>) byNo.get("buyers")).singleElement().satisfies(x -> assertThat(x.get("customerId")).isEqualTo(c1.getId()));

        // 金額: 組の合計（2 枚ぶん）
        assertThat(slipIdsOf(inspection.search(q(pair.toPlainString(), pair.toPlainString(), null, null, null))))
                .contains(a.getId(), b.getId()).doesNotContain(old.getId());
        // 金額: 1 枚の合計（古い日の 1 枚も、今日の組も当たる）
        assertThat(slipIdsOf(inspection.search(q(one.toPlainString(), one.toPlainString(), null, null, null))))
                .contains(a.getId(), b.getId(), old.getId());
        // 金額: 入金 1 回の額（範囲でも）
        assertThat(slipIdsOf(inspection.search(q("4321", "4321", null, null, null)))).containsExactlyInAnyOrder(a.getId(), b.getId());
        assertThat(slipIdsOf(inspection.search(q("4000", "4999", null, null, null)))).contains(a.getId(), b.getId()).doesNotContain(old.getId());
        // 金額: 仕切書の合計（紙の数字。伝票の合計とは違う額）。その日・その買主の組だけが返る
        SlipDTO sameDayOtherBuyer = printedSale(buyer("検収 買主S3"));
        assertThat(slipIdsOf(inspection.search(q("123456", "123456", null, null, null))))
                .containsExactlyInAnyOrder(a.getId(), b.getId()).doesNotContain(sameDayOtherBuyer.getId());
        assertThat(slipIdsOf(inspection.search(q("120000", "129999", null, null, null)))).contains(a.getId(), b.getId()).doesNotContain(old.getId());
        assertThat(slipIdsOf(inspection.search(q("123457", "123457", null, null, null)))).doesNotContain(a.getId(), b.getId());
        // 取り消した入金の額では当たらない
        long paymentId = jdbc.queryForObject("SELECT id FROM payments WHERE amount = 4321 ORDER BY id DESC LIMIT 1", Long.class);
        paymentService.voidPayment(paymentId, "admin1");
        assertThat(slipIdsOf(inspection.search(q("4321", "4321", null, null, null)))).doesNotContain(a.getId(), b.getId());

        // 車番: 頭の 0 を落として比べる（0012 ＝ 12）
        assertThat(slipIdsOf(inspection.search(q(null, null, null, "12", null)))).contains(old.getId()).doesNotContain(a.getId());
        // 品名: 半角カナ・全角英数・大文字小文字を寄せて「含むか」
        assertThat(slipIdsOf(inspection.search(q(null, null, null, null, "アルミ缶H2")))).containsExactly(old.getId());
        // % や _ は字として探す（何でも当たる型にしない）
        assertThat(slipIdsOf(inspection.search(q(null, null, null, null, "%")))).doesNotContain(a.getId(), old.getId());
        assertThat(slipIdsOf(inspection.search(q(null, null, null, null, "検索_")))).doesNotContain(old.getId());

        // 作廃した伝票は当たらない
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=?", old.getId());
        assertThat(slipIdsOf(inspection.search(q(null, null, old.getSlipNo(), null, null)))).isEmpty();
    }

    @Test
    @DisplayName("検索の上限: 当たった組が上限を超えたら新しい日の組から返し、当たった組の数はそのまま言う（組を途中で切らない）")
    void searchLimitKeepsWholeNewestGroups() {
        Customer c1 = buyer("検収 買主L1");
        SlipDTO a = printedSale(c1);
        SlipDTO b = printedSale(c1);
        Customer c2 = buyer("検収 買主L2");
        SlipDTO old = printedSale(c2);
        jdbc.update("UPDATE slips SET transaction_date = TIMESTAMP '2024-01-10 09:00:00' WHERE id=?", old.getId());
        jdbc.update("UPDATE slip_items SET product_name = '上限テスト鉄' WHERE slip_id IN (?, ?, ?)", a.getId(), b.getId(), old.getId());
        org.springframework.test.util.ReflectionTestUtils.setField(inspection, "searchGroupLimit", 1);
        try {
            Map<String, Object> cut = inspection.search(q(null, null, null, null, "上限テスト鉄"));
            assertThat(slipIdsOf(cut)).containsExactlyInAnyOrder(a.getId(), b.getId());
            assertThat(cut.get("hitGroups")).isEqualTo(2L);
            assertThat(cut.get("truncated")).isEqualTo(true);
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(inspection, "searchGroupLimit", 200);
        }
        Map<String, Object> all = inspection.search(q(null, null, null, null, "上限テスト鉄"));
        assertThat(slipIdsOf(all)).containsExactlyInAnyOrder(a.getId(), b.getId(), old.getId());
        assertThat(all.get("truncated")).isEqualTo(false);
    }

    @Test
    @DisplayName("検索の範囲: 選んでいる買主・品目は上限で切る前に当てる（古い日の組でも、その買主を選べば出る・数もその範囲で数える）")
    void searchAppliesBuyerAndProductBeforeTheLimit() {
        Customer newer = buyer("検収 買主R1");
        SlipDTO a = printedSale(newer);
        Customer older = buyer("検収 買主R2");
        SlipDTO old = printedSale(older);
        SlipDTO oldSameGroup = printedSale(older);
        jdbc.update("UPDATE slips SET transaction_date = TIMESTAMP '2024-02-10 09:00:00' WHERE id IN (?, ?)", old.getId(), oldSameGroup.getId());
        jdbc.update("UPDATE slip_items SET product_name = '範囲テスト鉄' WHERE slip_id IN (?, ?)", a.getId(), old.getId());
        jdbc.update("UPDATE slip_items SET product_name = '範囲テスト銅' WHERE slip_id = ?", oldSameGroup.getId());
        SalesInspectionService.SearchQuery iron = q(null, null, null, null, "範囲テスト");
        org.springframework.test.util.ReflectionTestUtils.setField(inspection, "searchGroupLimit", 1);
        try {
            // 範囲なし: 新しい組 1 つで切れる（古い買主の組は出ない）
            Map<String, Object> cut = inspection.search(iron);
            assertThat(slipIdsOf(cut)).containsExactly(a.getId());
            assertThat(cut.get("hitGroups")).isEqualTo(2L);
            assertThat(cut.get("truncated")).isEqualTo(true);
            // 古い買主を選ぶ: その買主の組が丸ごと出る。数はその範囲の中（1 組・切っていない）
            Map<String, Object> byBuyer = inspection.search(within(iron, older.getId(), null));
            assertThat(slipIdsOf(byBuyer)).containsExactlyInAnyOrder(old.getId(), oldSameGroup.getId());
            assertThat(byBuyer.get("hitGroups")).isEqualTo(1L);
            assertThat(byBuyer.get("truncated")).isEqualTo(false);
            // 品目を選ぶ（完全一致）: 組のどれか 1 枚にその品名が在れば、その組を丸ごと
            Map<String, Object> byProduct = inspection.search(within(iron, null, "範囲テスト銅"));
            assertThat(slipIdsOf(byProduct)).containsExactlyInAnyOrder(old.getId(), oldSameGroup.getId());
            assertThat(byProduct.get("hitGroups")).isEqualTo(1L);
            assertThat(byProduct.get("truncated")).isEqualTo(false);
            // 品目は組で見る（前端の絞り込みと同じ）: 当たった 1 枚（鉄）にその品名が無くても、同じ組の別の 1 枚（銅）に在ればその組
            assertThat(slipIdsOf(inspection.search(within(q(null, null, null, null, "範囲テスト鉄"), null, "範囲テスト銅"))))
                    .containsExactlyInAnyOrder(old.getId(), oldSameGroup.getId());
            // 品目は「含む」ではない（探す字のほうは「含む」のまま）
            assertThat(slipIdsOf(inspection.search(within(iron, null, "範囲テスト")))).isEmpty();
            // 買主と品目の両方: 両方に合う組だけ
            assertThat(slipIdsOf(inspection.search(within(iron, newer.getId(), "範囲テスト銅")))).isEmpty();
            assertThat(slipIdsOf(inspection.search(within(iron, newer.getId(), "範囲テスト鉄")))).containsExactly(a.getId());
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(inspection, "searchGroupLimit", 200);
        }
        // 範囲だけでは検索にならない（探す字が無ければ断る）
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new SalesInspectionService.SearchQuery(null, null, null, null, null, older.getId(), "範囲テスト鉄"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("検索の縁: ちょうど上限は「切った」と言わない・仕切書の合計は返す組の分だけ・買主なしの組も返る・作廃した伝票の番号では同じ組の生きた伝票を返さない")
    @SuppressWarnings("unchecked")
    void searchEdges() {
        Customer c1 = buyer("検収 買主E1");
        SlipDTO a = printedSale(c1);
        Customer c2 = buyer("検収 買主E2");
        SlipDTO b = printedSale(c2);
        jdbc.update("UPDATE slip_items SET product_name = '縁テスト鉄' WHERE slip_id IN (?, ?)", a.getId(), b.getId());
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        inspection.putStatement(today, c1.getId(), new BigDecimal("111111"), "admin1");
        inspection.putStatement(today, c2.getId(), new BigDecimal("222222"), "admin1");

        // 当たった組がちょうど上限の数（2 組・上限 2）: 全部返していて、切ってはいない
        org.springframework.test.util.ReflectionTestUtils.setField(inspection, "searchGroupLimit", 2);
        try {
            Map<String, Object> exact = inspection.search(q(null, null, null, null, "縁テスト鉄"));
            assertThat(slipIdsOf(exact)).containsExactlyInAnyOrder(a.getId(), b.getId());
            assertThat(exact.get("hitGroups")).isEqualTo(2L);
            assertThat(exact.get("truncated")).isEqualTo(false);
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(inspection, "searchGroupLimit", 200);
        }

        // 仕切書の合計は返す組の分だけ: 同じ日に別の買主の仕切書が在っても、返していない組の分は運ばない
        Map<String, Object> onlyA = inspection.search(q(null, null, a.getSlipNo(), null, null));
        assertThat(slipIdsOf(onlyA)).containsExactly(a.getId());
        // 税理士資料の印（main 第 3 便 B）の月の表は、検索の結果にも一覧と同じく載る（無いと検索中だけ印の窓が出ない）
        assertThat(onlyA).containsKey("taxReports");
        assertThat((List<com.scrapmetalrecycling.service.SaleInspectionStore.Statement>) onlyA.get("statements")).singleElement()
                .satisfies(st -> { assertThat(st.customerId()).isEqualTo(c1.getId()); assertThat(st.total()).isEqualByComparingTo("111111"); });

        // 買主なしの伝票（customer_id が NULL）も、組の鍵 0 で丸ごと返る
        SlipDTO anon = printedSale(buyer("検収 買主E3"));
        jdbc.update("UPDATE slips SET customer_id = NULL WHERE id = ?", anon.getId());
        assertThat(slipIdsOf(inspection.search(q(null, null, anon.getSlipNo(), null, null)))).containsExactly(anon.getId());

        // 作廃した伝票の番号では、同じ組（同じ日・同じ買主）の生きた伝票も返さない（作廃は探す母数に入れない）
        Customer c4 = buyer("検収 買主E4");
        SlipDTO dead = printedSale(c4);
        SlipDTO live = printedSale(c4);
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=?", dead.getId());
        assertThat(slipIdsOf(inspection.search(q(null, null, dead.getSlipNo(), null, null)))).isEmpty();
        assertThat(slipIdsOf(inspection.search(q(null, null, live.getSlipNo(), null, null)))).containsExactly(live.getId());
    }

    @Test
    @DisplayName("検索の縁 2（A2 #1580）: 入金は 1 回の額で当てる（組の中で割れた充当の額では当てない）・品目の範囲は同じ日の別の買主の明細を見ない")
    void searchPaymentAmountAndProductScopeEdges() {
        Customer c1 = buyer("検収 買主P1");
        SlipDTO a = printedSale(c1);
        SlipDTO b = printedSale(c1);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        // 1 回の入金を a の全額＋b の 1,000 円に割って充てる（充当の行は 2 つ・どちらも入金の額とは違う）
        BigDecimal paid = totalOf(a.getId()).add(new BigDecimal("1000"));
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c1.getId(), List.of(a.getId(), b.getId()), paid, today, "BANK_TRANSFER", null, null), "admin1");
        assertThat(paidOf(b.getId())).isEqualByComparingTo("1000");
        // 入金 1 回の額で当たる
        // （共用の試験 DB に同じ額の別の組が在り得るので「含む」で見る。割れた額で当たらないことは次の行が見る）
        assertThat(slipIdsOf(inspection.search(q(paid.toPlainString(), paid.toPlainString(), null, null, null))))
                .contains(a.getId(), b.getId());
        // 割れた充当の額（1,000 円）は入金の額ではないので当てない
        assertThat(slipIdsOf(inspection.search(q("1000", "1000", null, null, null)))).doesNotContain(a.getId(), b.getId());

        // 品目の範囲は組（日 × 買主）の中で見る: 同じ日の別の買主にその品名が在っても、この買主の組は出さない
        Customer x = buyer("検収 買主P2");
        SlipDTO xs = printedSale(x);
        Customer y = buyer("検収 買主P3");
        SlipDTO ys = printedSale(y);
        jdbc.update("UPDATE slip_items SET product_name = '縁2テスト真鍮' WHERE slip_id = ?", xs.getId());
        jdbc.update("UPDATE slip_items SET product_name = '縁2テスト砲金' WHERE slip_id = ?", ys.getId());
        assertThat(slipIdsOf(inspection.search(within(q(null, null, null, null, "縁2テスト"), null, "縁2テスト真鍮"))))
                .containsExactly(xs.getId());
    }

    @Test
    @DisplayName("検索の条件: 何も無い・金額の片端だけ・逆の範囲・車番 0 は断る")
    void searchQueryRejectsEmptyAndBrokenInput() {
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> q(null, null, null, " ", "　")).isInstanceOf(IllegalArgumentException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> q("100", null, null, null, null)).isInstanceOf(IllegalArgumentException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> q("200", "100", null, null, null)).isInstanceOf(IllegalArgumentException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> q(null, null, null, "0", null)).isInstanceOf(IllegalArgumentException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> q(null, null, null, null, "あ".repeat(51))).isInstanceOf(IllegalArgumentException.class);
        assertThat(q(null, null, null, null, "50%_!").like()).isEqualTo("%50!%!_!!%");
    }

    @Test
    @DisplayName("一覧は入金予定日の出どころ（仮の翌月末・人が変えた・買主の条件）と、入金のうちどこにも充てていない分を返す")
    @SuppressWarnings("unchecked")
    void sheetTellsDueBasisAndUnapplied() {
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        Customer plain = buyer("検収 買主P1");
        SlipDTO a = printedSale(plain);
        Customer agreed = buyer("検収 買主P2");
        inspection.putTerms(agreed.getId(), 20, 10, "admin1");
        SlipDTO b = printedSale(agreed);
        Customer hand = buyer("検収 買主P3");
        SlipDTO c = printedSale(hand);
        jdbc.update("UPDATE shipments SET payment_due_date = ?, notes = '[期日変更] テスト' WHERE id=?", today.plusDays(77), shipmentOf(c.getId()));

        java.util.function.Function<Long, Map<String, Object>> recOf = slipId ->
                (Map<String, Object>) ((List<Map<String, Object>>) inspection.sheet(today.atStartOfDay(), today.plusDays(1).atStartOfDay())
                        .get("slips")).stream().filter(r -> r.get("slipId").equals(slipId)).findFirst().orElseThrow().get("receivable");
        LocalDate next = today.plusMonths(1);
        assertThat(recOf.apply(a.getId()).get("dueDate")).isEqualTo(next.withDayOfMonth(next.lengthOfMonth()).toString());
        assertThat(recOf.apply(a.getId()).get("dueBasis")).as("条件の無い買主は翌月末＝仮").isEqualTo("NEXT_MONTH_END");
        assertThat(recOf.apply(b.getId()).get("dueBasis")).as("買主の条件から").isEqualTo("TERMS");
        assertThat(recOf.apply(c.getId()).get("dueBasis")).as("人が変えた").isEqualTo("MANUAL");

        // 入金 5,000 を充てた後で、入金の額だけ 7,000 にする（＝2,000 はどこにも充てていない）
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                plain.getId(), List.of(a.getId()), new BigDecimal("5000"), today, "CASH", null, null), "admin1");
        Map<String, Object> pay = ((List<Map<String, Object>>) recOf.apply(a.getId()).get("payments")).get(0);
        assertThat((BigDecimal) pay.get("unapplied")).as("全部充てた入金").isEqualByComparingTo("0");
        jdbc.update("UPDATE payments SET amount = 7000 WHERE id=?", ((Number) pay.get("paymentId")).longValue());
        pay = ((List<Map<String, Object>>) recOf.apply(a.getId()).get("payments")).get(0);
        assertThat((BigDecimal) pay.get("allocated")).isEqualByComparingTo("5000");
        assertThat((BigDecimal) pay.get("unapplied")).as("どこにも充てていない分").isEqualByComparingTo("2000");
    }

    @Test
    @DisplayName("入金の取消は 1 本まるごと外し、充てていた伝票ごとに経過へ 1 行残す（ほかの伝票には書かない）")
    @SuppressWarnings("unchecked")
    void voidPaymentUndoesWholePaymentAndLogsEachSlip() {
        Customer c = buyer("検収 買主V");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        SlipDTO other = printedSale(c);
        BigDecimal ta = totalOf(a.getId());
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), b.getId()), ta.add(new BigDecimal("1000")), LocalDate.now(JstBusinessDate.ZONE), null, null, null), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();

        Map<String, Object> out = inspection.voidPayment(paymentId, "admin1");

        assertThat((List<Long>) out.get("slipIds")).containsExactlyInAnyOrder(a.getId(), b.getId());
        assertThat(paidOf(a.getId())).isEqualByComparingTo("0");
        assertThat(paidOf(b.getId())).isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject("SELECT status FROM payments WHERE id=?", String.class, paymentId)).isEqualTo("VOIDED");
        String countSql = "SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action='SALE_PAYMENT_VOID'";
        assertThat(jdbc.queryForObject(countSql, Integer.class, a.getId())).isEqualTo(1);
        assertThat(jdbc.queryForObject(countSql, Integer.class, b.getId())).isEqualTo(1);
        assertThat(jdbc.queryForObject(countSql, Integer.class, other.getId())).isZero();
        assertThatThrownBy(() -> inspection.voidPayment(paymentId, "admin1")).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject(countSql, Integer.class, a.getId())).as("2 回目は断り、経過も増やさない").isEqualTo(1);
    }

    @Test
    @DisplayName("売掛金だけ読み直す口は、選んだ伝票の売掛金（入った額込み）と買主の条件を返し、派生出荷の無い id は null")
    @SuppressWarnings("unchecked")
    void receivablesOfReturnsOnlyChosenSlips() {
        Customer c = buyer("検収 買主Q");
        SlipDTO a = printedSale(c);
        SlipDTO other = printedSale(c);
        inspection.putTerms(c.getId(), 20, 10, "admin1");
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), new BigDecimal("3000"), LocalDate.now(JstBusinessDate.ZONE), "CASH", null, null), "admin1");

        Map<String, Object> res = inspection.receivablesOf(List.of(a.getId(), 999_999_999L));
        Map<String, Object> rec = (Map<String, Object>) res.get("receivables");
        assertThat(rec).containsOnlyKeys(String.valueOf(a.getId()), "999999999").doesNotContainKey(String.valueOf(other.getId()));
        assertThat((BigDecimal) ((Map<String, Object>) rec.get(String.valueOf(a.getId()))).get("paid")).isEqualByComparingTo("3000");
        assertThat(rec.get("999999999")).isNull();
        assertThat((Map<String, Object>) res.get("locks")).containsEntry(String.valueOf(a.getId()), "RECEIVED");
        assertThat((List<Map<String, Object>>) res.get("buyers")).singleElement().satisfies(b -> {
            assertThat(b.get("customerId")).isEqualTo(c.getId());
            assertThat(b.get("closingDay")).isEqualTo(20);
        });
        assertThat((Map<String, Object>) inspection.receivablesOf(List.of()).get("receivables")).isEmpty();
    }

    @Test
    @DisplayName("支払条件の一表: 売った買主・売り先の印だけの買主・条件だけの買主を出し、買ったことしかない客と統合済みは出さない。引き直す件数は putTerms と同じ述語")
    @SuppressWarnings("unchecked")
    void buyerTermsListsBuyersWithRedrawCount() {
        Customer sold = buyer("一表 売った買主");
        SlipDTO plain = printedSale(sold);
        SlipDTO manual = printedSale(sold);
        SlipDTO paid = printedSale(sold);
        jdbc.update("UPDATE shipments SET notes = '[期日変更] テスト' WHERE id=?", shipmentOf(manual.getId()));
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                sold.getId(), List.of(paid.getId()), new BigDecimal("1000"), LocalDate.now(JstBusinessDate.ZONE), "CASH", null, null), "admin1");
        Customer partner = buyer("一表 印だけの買主");
        jdbc.update("UPDATE customers SET is_sales_partner = TRUE WHERE id=?", partner.getId());
        Customer termsOnly = buyer("一表 条件だけの買主");
        inspection.putTerms(termsOnly.getId(), 31, 31, "admin1");
        Customer seller = buyer("一表 売りに来る客");
        Customer merged = buyer("一表 統合済み");
        jdbc.update("UPDATE customers SET is_sales_partner = TRUE, merged_into_customer_id = ? WHERE id=?", partner.getId(), merged.getId());

        List<Map<String, Object>> list = (List<Map<String, Object>>) inspection.buyerTerms().get("buyers");
        Map<Long, Map<String, Object>> byId = new HashMap<>();
        for (Map<String, Object> b : list) byId.put((Long) b.get("customerId"), b);

        assertThat(byId).containsKeys(sold.getId(), partner.getId(), termsOnly.getId())
                .doesNotContainKeys(seller.getId(), merged.getId());
        Map<String, Object> s = byId.get(sold.getId());
        assertThat(s.get("customerName")).isEqualTo("一表 売った買主");
        assertThat(s.get("closingDay")).isNull();
        assertThat(s.get("saleSlips")).isEqualTo(3);
        assertThat(s.get("lastSaleDate")).isEqualTo(LocalDate.now(JstBusinessDate.ZONE).toString());
        boolean inLedger = !LocalDate.now(JstBusinessDate.ZONE).isBefore(LocalDate.of(2026, 11, 1));
        // 入金のある組・人が期日を変えた組は数えない（putTerms が書かない行）
        assertThat(s.get("redrawCount")).isEqualTo(inLedger ? 1 : 0);
        assertThat(byId.get(partner.getId())).containsEntry("salesPartner", true).containsEntry("saleSlips", 0).containsEntry("lastSaleDate", null);
        assertThat(byId.get(termsOnly.getId())).containsEntry("closingDay", 31).containsEntry("paymentDay", 31);
        // 最近売った順（売りの無い買主は後ろ）
        assertThat(list.indexOf(s)).isLessThan(list.indexOf(byId.get(partner.getId())));

        // 一表の件数どおりに putTerms が引き直す（同じ述語を読んでいる証拠）
        Map<String, Object> res = inspection.putTerms(sold.getId(), 20, 10, "admin1");
        assertThat(res.get("redrawn")).isEqualTo(s.get("redrawCount"));
        assertThat(jdbc.queryForObject("SELECT payment_due_date IS NOT NULL FROM shipments WHERE id=?", Boolean.class, shipmentOf(plain.getId()))).isTrue();
    }

    @Test
    @DisplayName("支払条件の一表: 1 年より前にしか売っていない買主（印も条件も無い）は出さない。1 年内に売った買主は出す")
    @SuppressWarnings("unchecked")
    void buyerTermsSkipsBuyersWhoLastSoldOverAYearAgo() {
        Customer old = buyer("一表 1 年より前だけの買主");
        SlipDTO oldSale = printedSale(old);
        jdbc.update("UPDATE slips SET transaction_date = ? WHERE id=?",
                LocalDate.now(JstBusinessDate.ZONE).minusYears(1).minusDays(3).atStartOfDay(), oldSale.getId());
        Customer recent = buyer("一表 1 年内の買主");
        SlipDTO recentSale = printedSale(recent);
        jdbc.update("UPDATE slips SET transaction_date = ? WHERE id=?",
                LocalDate.now(JstBusinessDate.ZONE).minusYears(1).plusDays(3).atStartOfDay(), recentSale.getId());

        List<Map<String, Object>> list = (List<Map<String, Object>>) inspection.buyerTerms().get("buyers");
        List<Object> ids = list.stream().map(b -> b.get("customerId")).toList();

        assertThat(ids).as("1 年内に売った").contains(recent.getId());
        assertThat(ids).as("1 年より前にしか売っていない・印も条件も無い").doesNotContain(old.getId());
    }

    @Test
    @DisplayName("入金の充当がある売掛金は、状態が入金待ちのままでも一表で数えず、putTerms も期日を書き換えない")
    @SuppressWarnings("unchecked")
    void termsNeverRedrawShipmentsWithAllocations() {
        Customer c = buyer("一表 充当ありの買主");
        SlipDTO allocated = printedSale(c);
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(allocated.getId()), new BigDecimal("1000"), LocalDate.now(JstBusinessDate.ZONE), "CASH", null, null), "admin1");
        long sh = shipmentOf(allocated.getId());
        // 状態の条件だけでは外れないように、入金待ちへ戻して「充当の有無」だけが効く形にする
        jdbc.update("UPDATE shipments SET status = 'awaiting_payment' WHERE id=?", sh);
        LocalDate before = jdbc.queryForObject("SELECT payment_due_date FROM shipments WHERE id=?", LocalDate.class, sh);

        Map<String, Object> row = ((List<Map<String, Object>>) inspection.buyerTerms().get("buyers")).stream()
                .filter(b -> b.get("customerId").equals(c.getId())).findFirst().orElseThrow();
        assertThat(row.get("redrawCount")).as("充当のある組は数えない").isEqualTo(0);

        Map<String, Object> res = inspection.putTerms(c.getId(), 20, 10, "admin1");
        assertThat(res.get("redrawn")).isEqualTo(0);
        assertThat(jdbc.queryForObject("SELECT payment_due_date FROM shipments WHERE id=?", LocalDate.class, sh))
                .as("充当のある組の期日は書き換えない").isEqualTo(before);
    }

    @Test
    @DisplayName("買主の条件を入れると、まだ入金も請求書も無く人が変えていない売掛金の入金予定日を引き直す。片方だけ・範囲外は断る")
    void termsRedrawUntouchedDueDates() {
        Customer c = buyer("検収 買主S");
        SlipDTO plain = printedSale(c);
        SlipDTO manual = printedSale(c);
        jdbc.update("UPDATE shipments SET payment_due_date = CURRENT_DATE + 99, notes = '[期日変更] テスト' WHERE id=?", shipmentOf(manual.getId()));
        LocalDate manualDue = jdbc.queryForObject("SELECT payment_due_date FROM shipments WHERE id=?", LocalDate.class, shipmentOf(manual.getId()));

        Map<String, Object> res = inspection.putTerms(c.getId(), 20, 10, "admin1");

        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        LocalDate expected = com.scrapmetalrecycling.util.PaymentDueDateCalculator.computeDueDate(today, "MONTHLY", 20, 10);
        assertThat(jdbc.queryForObject("SELECT payment_due_date FROM shipments WHERE id=?", LocalDate.class, shipmentOf(plain.getId())))
                .isEqualTo(expected);
        assertThat(jdbc.queryForObject("SELECT payment_due_date FROM shipments WHERE id=?", LocalDate.class, shipmentOf(manual.getId())))
                .as("人が変えた期日は残す").isEqualTo(manualDue);
        assertThat(res.get("redrawn")).isEqualTo(today.isBefore(LocalDate.of(2026, 11, 1)) ? 0 : 1);
        assertThat(jdbc.queryForObject("SELECT sales_closing_day FROM customers WHERE id=?", Integer.class, c.getId())).isEqualTo(20);

        assertThatThrownBy(() -> inspection.putTerms(c.getId(), 20, null, "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> inspection.putTerms(c.getId(), 0, 10, "admin1")).isInstanceOf(IllegalArgumentException.class);
        inspection.putTerms(c.getId(), null, null, "admin1");
        assertThat(jdbc.queryForObject("SELECT sales_closing_day FROM customers WHERE id=?", Integer.class, c.getId())).isNull();
    }

    @Test
    @DisplayName("検収で直したら入金予定日を買主の条件から引き直す（作った時の +30 日のまま残さない）")
    void correctionRedrawsDueDate() {
        Customer c = buyer("検収 買主T");
        SlipDTO s = printedSale(c);
        jdbc.update("UPDATE customers SET sales_closing_day=20, sales_payment_day=10 WHERE id=?", c.getId());
        slipService.correctSaleRecord(s.getId(),
                req(s.getId(), line(firstItemId(s.getId()), "検収テスト新断", "5210", "2980", "20", "50", null)), "admin1");
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        assertThat(jdbc.queryForObject("SELECT payment_due_date FROM shipments WHERE id=?", LocalDate.class, shipmentOf(s.getId())))
                .isEqualTo(com.scrapmetalrecycling.util.PaymentDueDateCalculator.computeDueDate(today, "MONTHLY", 20, 10));
    }

    private int paymentsOf(Customer c) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM payments WHERE customer_id=?", Integer.class, c.getId());
    }

    @Test
    @DisplayName("同じ請求の鍵で 2 回送っても入金は 1 本だけ・2 回目は 1 回目の結果を返す。同じ鍵で中身が違えば断る")
    void samePaymentKeyRecordsOnce() {
        Customer c = buyer("検収 買主K");
        SlipDTO a = printedSale(c);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        String key = "test-key-" + System.nanoTime();
        SalesInspectionService.PaymentBody body = new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), new BigDecimal("1000"), today, null, null, key);

        Map<String, Object> first = inspection.recordPayment(body, "admin1");
        Map<String, Object> second = inspection.recordPayment(body, "admin1");

        assertThat(((Number) second.get("paymentId")).longValue()).isEqualTo(((Number) first.get("paymentId")).longValue());
        assertThat((List<?>) second.get("allocations")).hasSize(1);
        assertThat(paymentsOf(c)).as("入金は 1 本").isEqualTo(1);
        assertThat(paidOf(a.getId())).isEqualByComparingTo("1000");

        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), new BigDecimal("2000"), today, null, null, key), "admin1"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("中身が違います");
        assertThat(paymentsOf(c)).isEqualTo(1);

        // 鍵なし（古い画面）は従来どおり毎回入金する
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), new BigDecimal("500"), today, null, null, null), "admin1");
        assertThat(paymentsOf(c)).isEqualTo(2);
    }

    @Test
    @DisplayName("同じ請求の鍵が同時に 2 本来ても（標签 2 枚・通信の再送）入金は 1 本だけで、両方に同じ入金を返す")
    void samePaymentKeyConcurrentRecordsOnce() throws Exception {
        Customer c = buyer("検収 買主L");
        SlipDTO a = printedSale(c);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        SalesInspectionService.PaymentBody body = new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), new BigDecimal("1000"), today, null, null, "test-key-c-" + System.nanoTime());

        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        java.util.concurrent.CountDownLatch go = new java.util.concurrent.CountDownLatch(1);
        try {
            List<java.util.concurrent.Future<Map<String, Object>>> fs = new ArrayList<>();
            for (int i = 0; i < 2; i++) {
                fs.add(pool.submit(() -> { go.await(); return inspection.recordPayment(body, "admin1"); }));
            }
            go.countDown();
            long p1 = ((Number) fs.get(0).get(30, java.util.concurrent.TimeUnit.SECONDS).get("paymentId")).longValue();
            long p2 = ((Number) fs.get(1).get(30, java.util.concurrent.TimeUnit.SECONDS).get("paymentId")).longValue();
            assertThat(p2).isEqualTo(p1);
        } finally {
            pool.shutdownNow();
        }
        assertThat(paymentsOf(c)).as("入金は 1 本").isEqualTo(1);
        assertThat(paidOf(a.getId())).isEqualByComparingTo("1000");
    }

    @Test
    @DisplayName("返事の届かなかった請求を確かめる: 立っていれば recorded・届いていなければ席を閉じ、遅れて着いた元の請求は断る（Codex P1 #1552）")
    void settlePaymentRequestTellsAndClosesTheSeat() {
        Customer c = buyer("検収 買主M");
        SlipDTO a = printedSale(c);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        String arrived = "test-key-s-" + System.nanoTime();
        Map<String, Object> first = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), new BigDecimal("1000"), today, null, null, arrived), "admin1");
        Map<String, Object> yes = inspection.settlePaymentRequest(arrived, "admin1");
        assertThat(yes.get("recorded")).isEqualTo(true);
        assertThat(((Number) yes.get("paymentId")).longValue()).isEqualTo(((Number) first.get("paymentId")).longValue());

        String lost = "test-key-l-" + System.nanoTime();
        assertThat(inspection.settlePaymentRequest(lost, "admin1").get("recorded")).isEqualTo(false);
        assertThat(inspection.settlePaymentRequest(lost, "admin1").get("recorded")).as("2 回目も届いていない").isEqualTo(false);
        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), new BigDecimal("1000"), today, null, null, lost), "admin1"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("記録していません");
        assertThat(paymentsOf(c)).as("遅れて着いた元の請求は入金しない").isEqualTo(1);

        // 同じ額・同じ日の 2 本目は新しい鍵なら別の入金として立つ
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), new BigDecimal("1000"), today, null, null, "test-key-n-" + System.nanoTime()), "admin1");
        assertThat(paymentsOf(c)).isEqualTo(2);
        assertThatThrownBy(() -> inspection.settlePaymentRequest("x", "admin1")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("条件の引き直しは、読んだ後に人が期日を変えた売掛金を上書きしない（Codex P2 #1552）")
    void termsRedrawDoesNotOverwriteConcurrentManualDueDate() throws Exception {
        org.junit.jupiter.api.Assumptions.assumeFalse(LocalDate.now(JstBusinessDate.ZONE).isBefore(LocalDate.of(2026, 11, 1)),
                "帳簿の始まり（11-01）より前の日は引き直しが起きない");
        Customer c = buyer("検収 買主N");
        SlipDTO a = printedSale(c);
        long shipmentId = shipmentOf(a.getId());
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newSingleThreadExecutor();
        try (java.sql.Connection manual = jdbc.getDataSource().getConnection()) {
            manual.setAutoCommit(false);
            try (java.sql.PreparedStatement ps = manual.prepareStatement(
                    "UPDATE shipments SET payment_due_date = ?, notes = '[期日変更] 別の窓' WHERE id = ?")) {
                ps.setObject(1, LocalDate.now(JstBusinessDate.ZONE).plusDays(77));
                ps.setLong(2, shipmentId);
                ps.executeUpdate();
            }
            // 人の変更が commit 前の間に条件を保存する: 読みは古い行を見るが、UPDATE は行の錠で待つ
            java.util.concurrent.Future<Map<String, Object>> terms = pool.submit(() -> inspection.putTerms(c.getId(), 20, 10, "admin1"));
            long until = System.currentTimeMillis() + 10_000;
            while (System.currentTimeMillis() < until && !terms.isDone()
                    && jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'", Integer.class) == 0) {
                Thread.onSpinWait();
            }
            assertThat(terms.isDone()).as("条件の保存は人の変更の錠で待っている").isFalse();
            manual.commit();
            assertThat(terms.get(30, java.util.concurrent.TimeUnit.SECONDS).get("redrawn")).isEqualTo(0);
        } finally {
            pool.shutdownNow();
        }
        assertThat(jdbc.queryForObject("SELECT payment_due_date FROM shipments WHERE id=?", LocalDate.class, shipmentId))
                .as("人の期日が残る").isEqualTo(LocalDate.now(JstBusinessDate.ZONE).plusDays(77));
    }

    @Test
    @DisplayName("条件の引き直しは、読んだ後に期日だけが変わった（印なしで書く経路）売掛金も上書きしない（A #1554 ①）")
    void termsRedrawDoesNotOverwriteConcurrentDueDateOnlyChange() throws Exception {
        org.junit.jupiter.api.Assumptions.assumeFalse(LocalDate.now(JstBusinessDate.ZONE).isBefore(LocalDate.of(2026, 11, 1)),
                "帳簿の始まり（11-01）より前の日は引き直しが起きない");
        Customer c = buyer("検収 買主O");
        SlipDTO a = printedSale(c);
        long shipmentId = shipmentOf(a.getId());
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newSingleThreadExecutor();
        try (java.sql.Connection manual = jdbc.getDataSource().getConnection()) {
            manual.setAutoCommit(false);
            try (java.sql.PreparedStatement ps = manual.prepareStatement(
                    "UPDATE shipments SET payment_due_date = ? WHERE id = ?")) {
                ps.setObject(1, LocalDate.now(JstBusinessDate.ZONE).plusDays(77));
                ps.setLong(2, shipmentId);
                ps.executeUpdate();
            }
            // 人の変更が commit 前の間に条件を保存する: 読みは古い行を見るが、UPDATE は行の錠で待つ
            java.util.concurrent.Future<Map<String, Object>> terms = pool.submit(() -> inspection.putTerms(c.getId(), 20, 10, "admin1"));
            long until = System.currentTimeMillis() + 10_000;
            while (System.currentTimeMillis() < until && !terms.isDone()
                    && jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'", Integer.class) == 0) {
                Thread.onSpinWait();
            }
            assertThat(terms.isDone()).as("条件の保存は人の変更の錠で待っている").isFalse();
            manual.commit();
            assertThat(terms.get(30, java.util.concurrent.TimeUnit.SECONDS).get("redrawn")).isEqualTo(0);
        } finally {
            pool.shutdownNow();
        }
        assertThat(jdbc.queryForObject("SELECT payment_due_date FROM shipments WHERE id=?", LocalDate.class, shipmentId))
                .as("人の期日が残る").isEqualTo(LocalDate.now(JstBusinessDate.ZONE).plusDays(77));
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> auditEvents(long slipId) {
        List<Map<String, Object>> events = (List<Map<String, Object>>) history.history(List.of(slipId)).get("events");
        return events.stream().filter(e -> "audit".equals(e.get("kind")) || "correct".equals(e.get("kind"))).toList();
    }

    @Test
    @DisplayName("経緯の口径は一覧と同じ: epoch 前の救済行（買い手名義の仕入）の監査も読む。売鉄記録に載らない仕入は読まない")
    void historyFollowsTheSheetScope() {
        Customer partner = buyer("経緯口径 買主");
        long sale = savedSale(partner).getId();
        long rescued = savedSale(partner).getId();
        long laterPurchase = savedSale(partner).getId();
        Customer supplier = buyer("経緯口径 仕入先");
        long supplierOld = savedSale(supplier).getId();
        assertThat(auditEvents(rescued)).as("陽性対照: 売りのままなら監査が読める").isNotEmpty();
        int made = auditEvents(rescued).size();

        jdbc.update("UPDATE customers SET is_sales_partner = TRUE WHERE id=?", partner.getId());
        jdbc.update("UPDATE slips SET slip_type='PURCHASE', transaction_date='2026-08-20 10:00:00' WHERE id=?", rescued);
        jdbc.update("UPDATE slips SET slip_type='PURCHASE' WHERE id=?", laterPurchase);
        jdbc.update("UPDATE slips SET slip_type='PURCHASE', transaction_date='2026-08-20 10:00:00' WHERE id=?", supplierOld);

        Map<String, Object> sheet = inspection.sheet(java.time.LocalDateTime.of(2026, 8, 20, 0, 0), java.time.LocalDateTime.of(2026, 8, 21, 0, 0));
        assertThat(sheet.toString()).as("一覧に載っている（開ける）").contains("経緯口径 買主");
        assertThat(auditEvents(rescued)).as("一覧で開ける救済行は、作成などの経緯が読める").hasSize(made);
        assertThat(auditEvents(sale)).isNotEmpty();
        assertThat(auditEvents(laterPurchase)).as("epoch 後の仕入は売鉄記録に載らない").isEmpty();
        assertThat(auditEvents(supplierOld)).as("買主でない客の旧い仕入も載らない").isEmpty();
    }

    @SuppressWarnings("unchecked")
    private List<String> eventKinds(long slipId) {
        List<Map<String, Object>> events = (List<Map<String, Object>>) history.history(List.of(slipId)).get("events");
        return events.stream().map(e -> (String) e.get("kind")).toList();
    }

    @Test
    @DisplayName("救済行の経緯にも、その月の税理士資料の版と、その日 × 買主の仕切書の合計が載る（区分 SALE だけで絞ると落ちる）")
    void rescuedRowHistoryShowsTaxReportAndStatement() {
        Customer partner = buyer("経緯口径2 買主");
        long rescued = savedSale(partner).getId();
        Customer supplier = buyer("経緯口径2 仕入先");
        long supplierOld = savedSale(supplier).getId();
        jdbc.update("UPDATE customers SET is_sales_partner = TRUE WHERE id=?", partner.getId());
        jdbc.update("UPDATE slips SET slip_type='PURCHASE', transaction_date='2025-03-10 10:00:00' WHERE id IN (?,?)", rescued, supplierOld);
        // 他の試験と月・版が重ならないように、遠い月と大きい版で置く（共有の器で動くため）
        java.time.LocalDateTime at = java.time.LocalDateTime.of(2025, 4, 2, 9, 0);
        jdbc.update("INSERT INTO monthly_tax_reports (year_month, version, status, generated_at, operator_name) VALUES (?,?,?,?,?)",
                "2025-03", 91, "GENERATED", at, "admin1");
        jdbc.update("INSERT INTO sale_statements (transaction_date, customer_id, statement_total, updated_at, updated_by) VALUES (?,?,?,?,?)",
                LocalDate.of(2025, 3, 10), partner.getId(), 12345, at.plusMinutes(5), "admin1");
        jdbc.update("INSERT INTO sale_statements (transaction_date, customer_id, statement_total, updated_at, updated_by) VALUES (?,?,?,?,?)",
                LocalDate.of(2025, 3, 10), supplier.getId(), 999, at.plusMinutes(5), "admin1");

        assertThat(eventKinds(rescued)).as("救済行: 税理士資料の版").contains("taxReport");
        assertThat(eventKinds(rescued)).as("救済行: 仕切書の合計").contains("statement");
        assertThat(eventKinds(supplierOld)).as("売鉄記録に載らない仕入には、どちらも出さない")
                .doesNotContain("taxReport", "statement");
    }

    // ===== 裁定 261③: 少なく入った時「振込手数料として締める」（人が選ぶ・1 組ずつ・額は後端が確かめる） =====

    private BigDecimal feeOf(long slipId) {
        return jdbc.queryForObject("SELECT COALESCE(SUM(allocated_amount),0) FROM payment_allocations WHERE shipment_id=? AND kind='FEE'",
                BigDecimal.class, shipmentOf(slipId));
    }

    @Autowired com.scrapmetalrecycling.mapper.PaymentAllocationMapper paymentAllocationMapper;

    @Test
    @DisplayName("275 現金外の支払手数料: 実 DB で FEE の行だけを入金日で読む・テスト伝票は出さない・請求書の内訳の手数料も FEE だけ・取り消すと消える")
    void transferFeeExpenseReadsOnlyFeeRowsOnTheRealDatabase() {
        Customer c = buyer("検収 買主275");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        BigDecimal fee = new BigDecimal("660");
        BigDecimal amount = totalOf(a.getId()).add(totalOf(b.getId())).subtract(fee);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), b.getId()), amount, today, null, "通帳", null, fee), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();
        Integer noA = jdbc.queryForObject("SELECT slip_no FROM slips WHERE id=?", Integer.class, a.getId());
        Integer noB = jdbc.queryForObject("SELECT slip_no FROM slips WHERE id=?", Integer.class, b.getId());

        java.util.function.Supplier<List<com.scrapmetalrecycling.dto.TransferFeeExpenseRow>> mine = () ->
                paymentAllocationMapper.findTransferFeesByPaymentDate(today, today).stream()
                        .filter(r -> r.getPaymentId() == paymentId).toList();
        assertThat(mine.get()).as("FEE の行だけ（PAYMENT の行は読まない）・どの伝票に載ったかは充当の順で決まる").isNotEmpty()
                .extracting(com.scrapmetalrecycling.dto.TransferFeeExpenseRow::getSlipNo).isSubsetOf(noA, noB);
        assertThat(mine.get().stream().map(com.scrapmetalrecycling.dto.TransferFeeExpenseRow::getAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add)).isEqualByComparingTo(fee);
        assertThat(mine.get()).allSatisfy(r -> {
            assertThat(r.getPaymentDate()).isEqualTo(today);
            assertThat(r.getBuyerName()).isEqualTo("検収 買主275");
        });
        assertThat(paymentAllocationMapper.findTransferFeesByPaymentDate(today.minusDays(1), today.minusDays(1)))
                .as("入金日の外は出ない").noneMatch(r -> r.getPaymentId() == paymentId);
        assertThat(paymentAllocationMapper.sumFeeByShipmentId(shipmentOf(a.getId())).add(
                paymentAllocationMapper.sumFeeByShipmentId(shipmentOf(b.getId())))).isEqualByComparingTo(fee);

        jdbc.update("UPDATE slips SET is_test = TRUE WHERE id IN (?, ?)", a.getId(), b.getId());
        assertThat(mine.get()).as("テスト伝票の手数料は税理士・小口へ出さない").isEmpty();
        jdbc.update("UPDATE slips SET is_test = FALSE WHERE id IN (?, ?)", a.getId(), b.getId());
        assertThat(mine.get()).as("戻せば出る（陽性対照）").isNotEmpty();

        paymentService.voidPayment(paymentId, "admin1");
        assertThat(mine.get()).as("入金を取り消せば消える").isEmpty();
    }

    @Test
    @DisplayName("261③ 手数料で締める: 組の残は 0（settled・錠）・入金の額と充当は通帳のまま・差額は FEE の行・備考に一言・取り消すと全部戻る")
    @SuppressWarnings("unchecked")
    void shortPaymentClosedAsFeeSettlesGroupButKeepsTheBankbook() {
        Customer c = buyer("検収 買主F");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        BigDecimal open = totalOf(a.getId()).add(totalOf(b.getId()));
        BigDecimal fee = new BigDecimal("1320");
        BigDecimal amount = open.subtract(fee);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);

        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), b.getId()), amount, today, null, "通帳 11/13", null, fee), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();

        assertThat(paidOf(a.getId())).as("出荷の側は手数料まで含めて消し込む").isEqualByComparingTo(totalOf(a.getId()));
        assertThat(paidOf(b.getId())).isEqualByComparingTo(totalOf(b.getId()));
        assertThat(feeOf(a.getId()).add(feeOf(b.getId()))).as("FEE の行の合計＝残−入金額").isEqualByComparingTo(fee);
        for (SlipDTO s : List.of(a, b)) {
            assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, shipmentOf(s.getId()))).isEqualTo("settled");
        }
        assertThat(jdbc.queryForObject("SELECT amount FROM payments WHERE id=?", BigDecimal.class, paymentId))
                .as("入金の額は通帳の額のまま").isEqualByComparingTo(amount);
        assertThat(jdbc.queryForObject("SELECT notes FROM payments WHERE id=?", String.class, paymentId))
                .isEqualTo("通帳 11/13 / 振込手数料 ¥1,320");
        assertThat(paymentService.getCustomerPayments(c.getId())).singleElement().satisfies(p -> {
            assertThat(p.getAllocatedTotal()).as("入金の側の充当に手数料を数えない").isEqualByComparingTo(amount);
            assertThat(p.getUnallocatedAmount()).isEqualByComparingTo("0");
            assertThat(p.getAllocations().stream().map(x -> x.getAllocatedAmount()).reduce(BigDecimal.ZERO, BigDecimal::add))
                    .as("入金の内訳に手数料の行を混ぜない").isEqualByComparingTo(amount);
        });
        assertThat(res.get("fee")).isEqualTo(fee);

        // 一覧: 伝票ごとの入った額は手数料込み・入金 1 本に「この伝票に充てた額」と「手数料で締めた額」を分けて
        Map<String, Object> sheet = inspection.sheet(today.atStartOfDay(), today.plusDays(1).atStartOfDay());
        BigDecimal allocatedSum = BigDecimal.ZERO;
        BigDecimal feeSum = BigDecimal.ZERO;
        for (SlipDTO s : List.of(a, b)) {
            Map<String, Object> mine = ((List<Map<String, Object>>) sheet.get("slips")).stream()
                    .filter(r -> r.get("slipId").equals(s.getId())).findFirst().orElseThrow();
            Map<String, Object> rec = (Map<String, Object>) mine.get("receivable");
            assertThat((BigDecimal) rec.get("paid")).isEqualByComparingTo(totalOf(s.getId()));
            assertThat(mine.get("lock")).isEqualTo("RECEIVED");
            List<Map<String, Object>> pays = (List<Map<String, Object>>) rec.get("payments");
            assertThat(pays).as("同じ入金は 1 本にまとめる").singleElement();
            allocatedSum = allocatedSum.add((BigDecimal) pays.get(0).get("allocated"));
            feeSum = feeSum.add((BigDecimal) pays.get(0).get("fee"));
            assertThat((BigDecimal) pays.get(0).get("unapplied")).isEqualByComparingTo("0");
        }
        assertThat(allocatedSum).isEqualByComparingTo(amount);
        assertThat(feeSum).isEqualByComparingTo(fee);

        // 監査と経緯: 手数料で埋めた伝票（入金は a から順に充たるので b）へ「誰・いつ」の 1 行（線主 11-13）
        String feeAudit = "SELECT operator_name FROM slip_audit_log WHERE slip_id=? AND action='SALE_PAYMENT_FEE'";
        assertThat(jdbc.queryForList(feeAudit, String.class, b.getId())).as("手数料で締めた伝票の監査").containsExactly("admin1");
        assertThat(jdbc.queryForList(feeAudit, String.class, a.getId())).as("入金だけで埋まった伝票には書かない").isEmpty();
        List<Map<String, Object>> feeEvents = ((List<Map<String, Object>>) history.history(List.of(a.getId(), b.getId())).get("events"))
                .stream().filter(e -> "SALE_PAYMENT_FEE".equals(e.get("action"))).toList();
        assertThat(feeEvents).singleElement().satisfies(e -> {
            assertThat(e.get("by")).isEqualTo("admin1");
            assertThat(e.get("at")).isNotNull();
            assertThat(e.get("slipNo")).isEqualTo(b.getSlipNo());
            assertThat((BigDecimal) e.get("fee")).as("経緯に額を出す").isEqualByComparingTo(fee);
        });
        // 監査の new_data にこの回の数字（額・入金・締める前の残り）を残す —— 取り消した後も税務で復元できるように（線主 11-13 追記）
        String feeData = jdbc.queryForObject(
                "SELECT new_data FROM slip_audit_log WHERE slip_id=? AND action='SALE_PAYMENT_FEE'", String.class, b.getId());
        Map<String, Object> data = readJson(feeData);
        assertThat(new BigDecimal(String.valueOf(data.get("fee")))).isEqualByComparingTo(fee);
        assertThat(((Number) data.get("paymentId")).longValue()).isEqualTo(paymentId);
        assertThat(new BigDecimal(String.valueOf(data.get("remainingBefore")))).as("この入金の前の b の残り").isEqualByComparingTo(totalOf(b.getId()));

        inspection.voidPayment(paymentId, "admin1");
        assertThat(paidOf(a.getId())).as("取り消すと手数料の行も消える").isEqualByComparingTo("0");
        assertThat(paidOf(b.getId())).isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, shipmentOf(a.getId()))).isEqualTo("awaiting_payment");
        assertThat(jdbc.queryForList(feeAudit, String.class, b.getId())).as("取り消しても締めた事実は消さない").containsExactly("admin1");
        assertThat(((List<Map<String, Object>>) history.history(List.of(b.getId())).get("events")).stream()
                .filter(e -> "SALE_PAYMENT_FEE".equals(e.get("action"))).toList())
                .singleElement().satisfies(e -> assertThat((BigDecimal) e.get("fee"))
                        .as("取り消した後も締めた額は経緯に残る（監査の new_data から・線主 11-13 追記）").isEqualByComparingTo(fee));
        assertThat(((List<Map<String, Object>>) history.history(List.of(b.getId())).get("events")).stream()
                .map(e -> e.get("action")).filter(x -> x != null && x.toString().startsWith("SALE_PAYMENT_")).toList())
                .as("締めた後に取り消しが続く").containsSubsequence("SALE_PAYMENT_FEE", "SALE_PAYMENT_VOID");

        // 取り消した後に別の額で締め直しても、それぞれの回はその回の額と人を言う（今の FEE を昔の回へ貼らない・Codex #1619）
        BigDecimal fee2 = new BigDecimal("880");
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(b.getId()), totalOf(b.getId()).subtract(fee2), today, null, "通帳 11/14", null, fee2), "admin2");
        List<Map<String, Object>> both = ((List<Map<String, Object>>) history.history(List.of(b.getId())).get("events")).stream()
                .filter(e -> "SALE_PAYMENT_FEE".equals(e.get("action"))).toList();
        assertThat(both).extracting(e -> ((BigDecimal) e.get("fee")).longValueExact(), e -> e.get("by"))
                .containsExactly(org.assertj.core.groups.Tuple.tuple(1320L, "admin1"), org.assertj.core.groups.Tuple.tuple(880L, "admin2"));
    }

    @Test
    @DisplayName("261③ 手数料が 2 枚に分かれるとき、監査と経緯はそれぞれの伝票の分だけを言う（合計を書かない・A #1619 N4）")
    @SuppressWarnings("unchecked")
    void feeSplitOverTwoSlipsRecordsEachSlipsOwnShare() {
        Customer c = buyer("検収 買主G");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        BigDecimal ta = totalOf(a.getId());
        BigDecimal tb = totalOf(b.getId());
        // 入金は a から順に充たる。a を全部埋めない額にすると、手数料が a の残りと b の全部の 2 つに分かれる
        BigDecimal amount = ta.subtract(new BigDecimal("1000"));
        BigDecimal fee = ta.add(tb).subtract(amount);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), b.getId()), amount, today, null, "通帳", null, fee), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();

        assertThat(feeOf(a.getId())).isEqualByComparingTo("1000");
        assertThat(feeOf(b.getId())).isEqualByComparingTo(tb);
        String q = "SELECT new_data FROM slip_audit_log WHERE slip_id=? AND action='SALE_PAYMENT_FEE'";
        Map<String, Object> da = readJson(jdbc.queryForObject(q, String.class, a.getId()));
        Map<String, Object> db = readJson(jdbc.queryForObject(q, String.class, b.getId()));
        assertThat(new BigDecimal(String.valueOf(da.get("fee")))).as("a の分だけ（合計 " + fee + " ではない）").isEqualByComparingTo("1000");
        assertThat(new BigDecimal(String.valueOf(db.get("fee")))).as("b の分だけ").isEqualByComparingTo(tb);
        assertThat(new BigDecimal(String.valueOf(da.get("remainingBefore")))).isEqualByComparingTo(ta);
        assertThat(new BigDecimal(String.valueOf(db.get("remainingBefore")))).isEqualByComparingTo(tb);
        assertThat(((Number) da.get("paymentId")).longValue()).isEqualTo(paymentId);
        assertThat(((Number) db.get("shipmentId")).longValue()).isEqualTo(shipmentOf(b.getId()));
        List<Map<String, Object>> fees = ((List<Map<String, Object>>) history.history(List.of(a.getId(), b.getId())).get("events"))
                .stream().filter(e -> "SALE_PAYMENT_FEE".equals(e.get("action"))).toList();
        assertThat(fees).extracting(e -> e.get("slipNo"), e -> ((BigDecimal) e.get("fee")).toBigInteger().longValue())
                .containsExactlyInAnyOrder(org.assertj.core.groups.Tuple.tuple(a.getSlipNo(), 1000L),
                        org.assertj.core.groups.Tuple.tuple(b.getSlipNo(), tb.longValue()));
    }

    @Test
    @DisplayName("261③ 同じ請求の鍵で fee だけ変えた 2 回目は 1 回目の結果を返さずに断る（hash に fee を含める・A #1619 B8）")
    void sameRequestKeyWithDifferentFeeIsRefused() {
        Customer c = buyer("検収 買主H");
        SlipDTO a = printedSale(c);
        BigDecimal fee = new BigDecimal("1320");
        BigDecimal amount = totalOf(a.getId()).subtract(fee);
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        String key = "req-fee-" + System.nanoTime();
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), amount, today, null, "通帳", key, null), "admin1");
        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), amount, today, null, "通帳", key, fee), "admin1"))
                .hasMessageContaining("同じ請求の鍵で中身が違います");
        assertThat(feeOf(a.getId())).as("2 回目は手数料を足していない").isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM payments WHERE customer_id=? AND status <> 'VOIDED'", Long.class, c.getId()))
                .isEqualTo(1L);
    }

    @Test
    @DisplayName("261③ closeShortAsFee の守り: 残りを超える額は断る・取り消した入金には付けない（A #1619 B5/B11）")
    void closeShortAsFeeRefusesOverTheRestAndVoidedPayments() {
        Customer c = buyer("検収 買主I");
        SlipDTO a = printedSale(c);
        BigDecimal total = totalOf(a.getId());
        BigDecimal amount = total.subtract(new BigDecimal("500"));
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), amount, today, null, "通帳", null, null), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();
        long sid = shipmentOf(a.getId());
        // 残りは 500。501 は断り、行を足さない
        assertThatThrownBy(() -> paymentService.closeShortAsFee(paymentId, List.of(
                com.scrapmetalrecycling.dto.PaymentDTO.AllocationRequest.builder().shipmentId(sid).amount(new BigDecimal("501")).build())))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("残り");
        assertThat(feeOf(a.getId())).isEqualByComparingTo("0");

        inspection.voidPayment(paymentId, "admin1");
        assertThatThrownBy(() -> paymentService.closeShortAsFee(paymentId, List.of(
                com.scrapmetalrecycling.dto.PaymentDTO.AllocationRequest.builder().shipmentId(sid).amount(new BigDecimal("500")).build())))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("取消済み");
        assertThat(feeOf(a.getId())).isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("261③ 手数料は 残−入金額 と 1 円も違えば断る・2 組にまたがれば断る・負は断る・0／無しは「未収で残す」（今までの一部入金）")
    void feeMustEqualTheRestAndStayInOneGroup() {
        Customer c = buyer("検収 買主G");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        SlipDTO yesterday = printedSale(c);
        jdbc.update("UPDATE slips SET transaction_date = transaction_date - INTERVAL '1 day' WHERE id=?", yesterday.getId());
        BigDecimal open = totalOf(a.getId()).add(totalOf(b.getId()));
        BigDecimal amount = open.subtract(new BigDecimal("880"));
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        int before = jdbc.queryForObject("SELECT COUNT(*) FROM payments", Integer.class);

        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), b.getId()), amount, today, null, null, null, new BigDecimal("879")), "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("合いません");
        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), b.getId()), amount, today, null, null, null, new BigDecimal("881")), "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("合いません");
        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), b.getId()), amount, today, null, null, null, new BigDecimal("-880")), "admin1"))
                .isInstanceOf(IllegalArgumentException.class);
        BigDecimal threeOpen = open.add(totalOf(yesterday.getId()));
        assertThatThrownBy(() -> inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), yesterday.getId()), totalOf(a.getId()).add(totalOf(yesterday.getId())).subtract(BigDecimal.TEN),
                today, null, null, null, BigDecimal.TEN), "admin1"))
                .as("一括で消し込まない（261 ❌）: 手数料で締めるのは 1 組ずつ")
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("1 組ずつ");
        assertThat(threeOpen).isPositive();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM payments", Integer.class)).as("断った時は入金を残さない").isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM payment_allocations WHERE kind='FEE'", Integer.class)).isZero();

        // 0 は「未収で残す」と同じ（今までの一部入金）
        inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), b.getId()), amount, today, null, null, null, BigDecimal.ZERO), "admin1");
        assertThat(feeOf(a.getId()).add(feeOf(b.getId()))).isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, shipmentOf(b.getId()))).isEqualTo("partial_paid");
        assertThat(paidOf(a.getId()).add(paidOf(b.getId()))).isEqualByComparingTo(amount);
    }

    // ===== 配分を直す（同じ買主の別の組へ入金の充て先を移す・線主 11-16） =====

    private void dayBefore(long slipId, int days) {
        jdbc.update("UPDATE slips SET transaction_date = transaction_date - (? * interval '1 day') WHERE id=?", days, slipId);
    }

    private String token(long paymentId) {
        return (String) inspection.reallocationOf(paymentId).get("token");
    }

    @Test
    @DisplayName("配分を直す: 入金の日・額・方法はそのまま、充て先だけ別の組へ移る・錠（状態）は新しい充て方で決め直す・関わった伝票ごとに監査（前→後・額）")
    @SuppressWarnings("unchecked")
    void reallocMovesPaymentToAnotherGroupKeepingTheBankbook() {
        Customer c = buyer("配分 買主A");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        dayBefore(b.getId(), 1);
        LocalDate day = LocalDate.now(JstBusinessDate.ZONE).minusDays(2);
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), totalOf(a.getId()), day, "CHECK", "通帳 11/14", null), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();
        Map<String, Object> pay0 = jdbc.queryForMap("SELECT amount, payment_date, payment_method, status FROM payments WHERE id=?", paymentId);

        Map<String, Object> view = inspection.reallocationOf(paymentId);
        assertThat(view.get("blocked")).isNull();
        assertThat((List<Map<String, Object>>) view.get("current")).singleElement()
                .satisfies(r -> assertThat(((Number) r.get("slipId")).longValue()).isEqualTo(a.getId()));

        Map<String, Object> out = inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(b.getId()), null, (String) view.get("token")), "admin1");

        assertThat(out.get("changed")).isEqualTo(true);
        assertThat(paidOf(a.getId())).isEqualByComparingTo("0");
        assertThat(paidOf(b.getId())).isEqualByComparingTo(totalOf(b.getId()));
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, shipmentOf(a.getId()))).isEqualTo("awaiting_payment");
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, shipmentOf(b.getId()))).isEqualTo("settled");
        assertThat(jdbc.queryForMap("SELECT amount, payment_date, payment_method, status FROM payments WHERE id=?", paymentId))
                .as("入金そのもの（通帳の 1 行）は動かさない").isEqualTo(pay0);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM payments WHERE customer_id=?", Integer.class, c.getId()))
                .as("取り消して入れ直さない（入金は 1 本のまま）").isEqualTo(1);

        String q = "SELECT new_data FROM slip_audit_log WHERE slip_id=? AND action='SALE_PAYMENT_REALLOC'";
        for (SlipDTO s : List.of(a, b)) {
            List<String> rows = jdbc.queryForList(q, String.class, s.getId());
            assertThat(rows).as("関わった伝票ごとに 1 行").hasSize(1);
            Map<String, Object> d = readJson(rows.get(0));
            assertThat(((Number) d.get("paymentId")).longValue()).isEqualTo(paymentId);
            assertThat(new BigDecimal(String.valueOf(d.get("amount")))).isEqualByComparingTo(totalOf(a.getId()));
            assertThat(String.valueOf(d.get("paymentDate"))).isEqualTo(day.toString());
            assertThat((List<Map<String, Object>>) d.get("before")).singleElement().satisfies(x -> {
                assertThat(((Number) x.get("slipId")).longValue()).isEqualTo(a.getId());
                assertThat(new BigDecimal(String.valueOf(x.get("amount")))).isEqualByComparingTo(totalOf(a.getId()));
            });
            assertThat((List<Map<String, Object>>) d.get("after")).singleElement()
                    .satisfies(x -> assertThat(((Number) x.get("slipId")).longValue()).isEqualTo(b.getId()));
        }

        // 経緯: 組（a・b を一緒に読んでも）に 1 件だけ、前→後の額つき
        List<Map<String, Object>> ev = ((List<Map<String, Object>>) history.history(List.of(a.getId(), b.getId())).get("events"))
                .stream().filter(e -> "SALE_PAYMENT_REALLOC".equals(e.get("action"))).toList();
        assertThat(ev).singleElement().satisfies(e -> {
            Map<String, Object> r = (Map<String, Object>) e.get("realloc");
            assertThat(r).isNotNull();
            assertThat((List<?>) r.get("before")).hasSize(1);
            assertThat((List<?>) r.get("after")).hasSize(1);
        });

        // 取り消しても経緯は残る（#1619 と同じ）
        inspection.voidPayment(paymentId, "admin1");
        assertThat(jdbc.queryForList(q, String.class, b.getId())).hasSize(1);
        assertThat(paidOf(b.getId())).isEqualByComparingTo("0");
    }

    @Autowired org.springframework.transaction.PlatformTransactionManager txManager;

    @Test
    @DisplayName("配分を直す と 取消 が同じ入金へ同時に来ても、取消は入金の行錠を待ってから充て先を読む（新しい充て先を残して VOIDED にしない・Codex P1 #1683）")
    void voidWaitsForReallocAndUndoesTheNewAllocation() throws Exception {
        Customer c = buyer("配分 買主同時");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        dayBefore(b.getId(), 1);
        long paymentId = ((Number) inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), totalOf(a.getId()), LocalDate.now(JstBusinessDate.ZONE), null, null, null), "admin1")
                .get("paymentId")).longValue();
        String tk = token(paymentId);

        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        java.util.concurrent.CountDownLatch moved = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch release = new java.util.concurrent.CountDownLatch(1);
        try {
            // 配分を直す: 入金の行錠を取り a → b へ付け替えたところで、commit せずに待つ
            java.util.concurrent.Future<?> realloc = pool.submit(() -> new org.springframework.transaction.support.TransactionTemplate(txManager).executeWithoutResult(st -> {
                inspection.reallocatePayment(paymentId, new SalesInspectionService.ReallocBody(List.of(b.getId()), null, tk), "admin1");
                moved.countDown();
                try { release.await(30, java.util.concurrent.TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            }));
            assertThat(moved.await(30, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            java.util.concurrent.Future<?> voided = pool.submit(() -> paymentService.voidPayment(paymentId, "admin1"));
            Thread.sleep(800);   // 錠を取らない取消なら、この間に古い充て先（a）を読んでしまう
            release.countDown();
            realloc.get(30, java.util.concurrent.TimeUnit.SECONDS);
            voided.get(30, java.util.concurrent.TimeUnit.SECONDS);
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
        assertThat(jdbc.queryForObject("SELECT status FROM payments WHERE id=?", String.class, paymentId)).isEqualTo("VOIDED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM payment_allocations WHERE payment_id=?", Integer.class, paymentId))
                .as("取り消した入金に充て先が残らない").isZero();
        assertThat(paidOf(b.getId())).as("付け替え先 b も入金待ちへ戻る").isEqualByComparingTo("0");
        assertThat(paidOf(a.getId())).isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("配分を直す: 多すぎる（選んだ組に入りきらない）・ほかの買主の伝票・請求書に載った組・古い画面は断り、何も動かさない")
    void reallocRefusesAndLeavesEverythingAsIs() {
        Customer c = buyer("配分 買主B");
        Customer other = buyer("配分 買主B2");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        dayBefore(b.getId(), 1);
        SlipDTO foreign = printedSale(other);
        BigDecimal amount = totalOf(a.getId()).add(new BigDecimal("1000"));
        SlipDTO a2 = printedSale(c);
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId(), a2.getId()), amount, LocalDate.now(JstBusinessDate.ZONE), null, null, null), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();
        String tk = token(paymentId);
        String snapshot = "SELECT shipment_id, allocated_amount, kind FROM payment_allocations WHERE payment_id=? ORDER BY shipment_id";
        List<Map<String, Object>> before = jdbc.queryForList(snapshot, paymentId);

        assertThatThrownBy(() -> inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(b.getId()), null, tk), "admin1"))
                .as("多付は確定させない・組を足させる").isInstanceOf(IllegalArgumentException.class).hasMessageContaining("組を足して");
        assertThatThrownBy(() -> inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(b.getId(), foreign.getId()), null, tk), "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("ほかの買主");
        assertThatThrownBy(() -> inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(b.getId(), a.getId()), null, "stale"), "admin1"))
                .as("開いた後にほかの人が直した").isInstanceOf(IllegalStateException.class).hasMessageContaining("読み直して");

        long invoiceId = jdbc.queryForObject(
                "INSERT INTO invoices(invoice_no, customer_id, issue_date, total_amount, status, created_at) VALUES ('TST-REALLOC-1', ?, CURRENT_DATE, 0, 'issued', now()) RETURNING id",
                Long.class, c.getId());
        jdbc.update("UPDATE shipments SET invoice_id=? WHERE id=?", invoiceId, shipmentOf(a.getId()));
        assertThat(String.valueOf(inspection.reallocationOf(paymentId).get("blocked"))).contains("請求書", "TST-REALLOC-1");
        assertThatThrownBy(() -> inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(b.getId(), a2.getId()), null, tk), "admin1"))
                .as("今の充て先が請求書に載っている").isInstanceOf(IllegalStateException.class).hasMessageContaining("請求書");
        jdbc.update("UPDATE shipments SET invoice_id=NULL WHERE id=?", shipmentOf(a.getId()));
        jdbc.update("UPDATE shipments SET invoice_id=? WHERE id=?", invoiceId, shipmentOf(b.getId()));
        assertThatThrownBy(() -> inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(b.getId(), a2.getId()), null, tk), "admin1"))
                .as("移す先が請求書に載っている").isInstanceOf(IllegalStateException.class).hasMessageContaining("請求書");
        jdbc.update("UPDATE shipments SET invoice_id=NULL WHERE id=?", shipmentOf(b.getId()));

        assertThat(jdbc.queryForList(snapshot, paymentId)).as("断った時は充当を 1 行も動かさない").isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE action='SALE_PAYMENT_REALLOC' AND slip_id IN (?,?,?)",
                Integer.class, a.getId(), a2.getId(), b.getId())).isZero();

        // 同じ充て方をもう一度送る（返事が届かず押し直した）＝何もしないで成功（2 回目の監査は書かない）
        Map<String, Object> same = inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(a.getId(), a2.getId()), null, "stale"), "admin1");
        assertThat(same.get("changed")).isEqualTo(false);
        assertThat(jdbc.queryForList(snapshot, paymentId)).isEqualTo(before);
    }

    @Test
    @DisplayName("配分を直す: 手数料の行は入金と一緒に外し、新しい組で残が出たら人が選び直す（手数料で締める／未収で残す）・備考の手数料も書き直す")
    void reallocMovesFeeOnlyWhenChosenAgain() {
        Customer c = buyer("配分 買主C");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        dayBefore(b.getId(), 1);
        BigDecimal fee = new BigDecimal("660");
        BigDecimal amount = totalOf(a.getId()).subtract(fee);
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), amount, LocalDate.now(JstBusinessDate.ZONE), null, "通帳", null, fee), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();
        assertThat(feeOf(a.getId())).isEqualByComparingTo(fee);

        // 手数料を選ばずに移す → b は一部入金、a の FEE も消える
        inspection.reallocatePayment(paymentId, new SalesInspectionService.ReallocBody(List.of(b.getId()), null, token(paymentId)), "admin1");
        assertThat(feeOf(a.getId())).isEqualByComparingTo("0");
        assertThat(paidOf(a.getId())).isEqualByComparingTo("0");
        assertThat(feeOf(b.getId())).isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, shipmentOf(b.getId()))).isEqualTo("partial_paid");
        assertThat(jdbc.queryForObject("SELECT notes FROM payments WHERE id=?", String.class, paymentId)).isEqualTo("通帳");

        // 手数料の額が残りの差と合わなければ断る
        assertThatThrownBy(() -> inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(a.getId()), BigDecimal.ONE, token(paymentId)), "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("合いません");

        // a へ戻して手数料で締め直す → FEE は a・監査も a に・備考に一言
        inspection.reallocatePayment(paymentId, new SalesInspectionService.ReallocBody(List.of(a.getId()), fee, token(paymentId)), "admin1");
        assertThat(feeOf(a.getId())).isEqualByComparingTo(fee);
        assertThat(paidOf(b.getId())).isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, shipmentOf(a.getId()))).isEqualTo("settled");
        assertThat(jdbc.queryForObject("SELECT notes FROM payments WHERE id=?", String.class, paymentId)).isEqualTo("通帳 / 振込手数料 ¥660");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action='SALE_PAYMENT_FEE'", Integer.class, a.getId()))
                .as("最初の締めと、締め直しの 2 回").isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM payment_allocations WHERE payment_id=? AND kind='PAYMENT'", Integer.class, paymentId))
                .isEqualTo(1);
        Map<String, Object> d = readJson(jdbc.queryForObject(
                "SELECT new_data FROM slip_audit_log WHERE slip_id=? AND action='SALE_PAYMENT_REALLOC' ORDER BY id DESC LIMIT 1", String.class, a.getId()));
        assertThat(String.valueOf(d.get("after"))).contains("fee=660");
        inspection.voidPayment(paymentId, "admin1");  // FEE の行を残さない（ほかの試験が DB 全体の FEE を 0 と数える）
    }

    @Test
    @DisplayName("配分を直す: 手数料で締めるのは 1 組ずつ —— 日の違う 2 組を選んで手数料を付けたら、額が差と合っていても断り、何も動かさない（A 意見 #1683）")
    void reallocRefusesFeeAcrossTwoGroups() {
        Customer c = buyer("配分 買主F");
        SlipDTO a = printedSale(c);
        SlipDTO b = printedSale(c);
        dayBefore(b.getId(), 1);   // b は別の日＝別の組
        long paymentId = ((Number) inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), totalOf(a.getId()), LocalDate.now(JstBusinessDate.ZONE), null, "通帳", null), "admin1")
                .get("paymentId")).longValue();
        BigDecimal fee = totalOf(b.getId());   // 2 組の残り − 入金 ＝ b の額。額だけなら通る＝止めるのは「1 組ずつ」だけ

        assertThatThrownBy(() -> inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(a.getId(), b.getId()), fee, token(paymentId)), "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("1 組ずつ");

        assertThat(paidOf(a.getId())).as("充て先は a のまま").isEqualByComparingTo(totalOf(a.getId()));
        assertThat(paidOf(b.getId())).isEqualByComparingTo("0");
        assertThat(feeOf(a.getId())).isEqualByComparingTo("0");
        assertThat(feeOf(b.getId())).as("b を手数料で締めない").isEqualByComparingTo("0");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id IN (?, ?) AND action IN ('SALE_PAYMENT_REALLOC','SALE_PAYMENT_FEE')",
                Integer.class, a.getId(), b.getId())).as("監査も書かない").isZero();
        inspection.voidPayment(paymentId, "admin1");
    }

    @Test
    @DisplayName("配分を直す: 入金の画面で売鉄記録の外にも充てた入金・取り消した入金は直さない（取り消して入れ直す）")
    void reallocRefusesPaymentsOutsideTheSheet() {
        Customer c = buyer("配分 買主D");
        SlipDTO a = printedSale(c);
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(a.getId()), BigDecimal.TEN, LocalDate.now(JstBusinessDate.ZONE), null, null, null), "admin1");
        long paymentId = ((Number) res.get("paymentId")).longValue();
        // 入金の画面で、ほかの買主の売りにも充てていた（売鉄記録の 1 組の話ではない）
        SlipDTO foreign = printedSale(buyer("配分 買主D2"));
        jdbc.update("INSERT INTO payment_allocations(payment_id, shipment_id, allocated_amount, created_at) VALUES (?, ?, 5, now())",
                paymentId, shipmentOf(foreign.getId()));
        assertThat(String.valueOf(inspection.reallocationOf(paymentId).get("blocked"))).contains("入金の画面");
        jdbc.update("DELETE FROM payment_allocations WHERE shipment_id=?", shipmentOf(foreign.getId()));
        assertThat(inspection.reallocationOf(paymentId).get("blocked")).isNull();
        long manual = jdbc.queryForObject(
                "INSERT INTO shipments(shipment_no, shipment_date, customer_id, customer_name, status, total_incl_tax, created_at, updated_at) "
                        + "VALUES ('TST-REALLOC-SH', now(), ?, ?, 'awaiting_payment', 5000, now(), now()) RETURNING id", Long.class, c.getId(), c.getName());
        jdbc.update("INSERT INTO payment_allocations(payment_id, shipment_id, allocated_amount, created_at) VALUES (?, ?, 5, now())", paymentId, manual);
        assertThat(String.valueOf(inspection.reallocationOf(paymentId).get("blocked"))).contains("入金の画面");
        assertThatThrownBy(() -> inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(a.getId()), null, token(paymentId)), "admin1"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("入金の画面");

        jdbc.update("DELETE FROM payment_allocations WHERE shipment_id=?", manual);
        inspection.voidPayment(paymentId, "admin1");
        assertThatThrownBy(() -> inspection.reallocatePayment(paymentId,
                new SalesInspectionService.ReallocBody(List.of(a.getId()), null, token(paymentId)), "admin1"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("取り消し");
    }

    private static Map<String, Object> readJson(String json) {
        try {
            return new com.fasterxml.jackson.databind.ObjectMapper().readValue(json,
                    new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
        } catch (Exception e) {
            throw new AssertionError("監査の new_data が JSON でない: " + json, e);
        }
    }
}
