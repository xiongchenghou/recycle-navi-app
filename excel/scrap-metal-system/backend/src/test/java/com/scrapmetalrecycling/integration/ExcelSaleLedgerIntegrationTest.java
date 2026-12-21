package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SaleCorrectionRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService.GroupView;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService.RowIn;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService.RowRef;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService.SyncRequest;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService.SyncResult;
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
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Excel 売鉄記録の受け取りと照合（裁定 307〔仮番〕・契約 v1）を実 DB で。
 * 買主・品名・数はすべて架空。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: Excel 売鉄記録の受け取りと照合（実 DB）")
class ExcelSaleLedgerIntegrationTest {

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

    @Autowired ExcelSaleLedgerService excel;
    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private static final LocalDate TODAY = LocalDate.now(JstBusinessDate.ZONE);

    private Customer buyer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 当社の計量 5200/3000/引20 → 正味 2180・単価 50 の 1 行の売り（外税 10%）。印刷済み */
    private SlipDTO sale(Customer c, String product) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName(product);
        item.setGrossWeight(new BigDecimal("5200"));
        item.setEmptyWeight(new BigDecimal("3000"));
        item.setDustRate(BigDecimal.ZERO);
        item.setWeightDeduction(new BigDecimal("20"));
        item.setUnitPrice(new BigDecimal("50"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(TODAY.toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType("SALE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO s = slipService.create(req);
        jdbc.update("UPDATE slips SET status='PRINTED', printed_at=now(), version=version+1 WHERE id=?", s.getId());
        return s;
    }

    private static RowIn row(String clientId, int excelRow, String company, String product, String net, String exTax) {
        BigDecimal n = new BigDecimal(net);
        BigDecimal ex = new BigDecimal(exTax);
        BigDecimal in = ex.multiply(new BigDecimal("1.1"));
        BigDecimal amount = n.multiply(in).setScale(0, java.math.RoundingMode.FLOOR);
        return new RowIn(clientId, excelRow, TODAY.toString(), product, null, null, n, null, n, ex, in, amount,
                company, null, null, Map.of());
    }

    private static SyncRequest send(String workbookId, String path, List<RowIn> rows) {
        return new SyncRequest(UUID.randomUUID().toString(), "PC-TEST", workbookId, "売鉄台帳（試験）.xlsm", path,
                null, "売鉄", new ExcelSaleLedgerService.Scope(TODAY, TODAY), rows);
    }

    private Map<String, Object> item(long slipId) {
        return jdbc.queryForMap("SELECT net_weight, unit_price, price_tax_mode FROM slip_items WHERE slip_id=? AND line_no=1", slipId);
    }

    private GroupView group(String company) {
        String key = com.scrapmetalrecycling.util.ExcelSaleLedgerJudge.key(company);
        return excel.views(TODAY, TODAY.plusDays(1)).stream()
                .filter(v -> key.equals(v.companyKey)).findFirst().orElseThrow();
    }

    private int version(long slipId) {
        return jdbc.queryForObject("SELECT version FROM slips WHERE id=?", Integer.class, slipId);
    }

    @Test
    @DisplayName("買主が未対応なら何も設定しない → 対応を付けると Excel の正味と税抜単価が伝票へ入る・同じ送信は同じ結果・仕切書の合計も埋まる")
    void pairingAppliesAndResendIsIdempotent() {
        Customer c = buyer("試験 鉄鋼甲");
        SlipDTO s = sale(c, "試験H2");
        String wb = "wb-" + UUID.randomUUID();
        SyncRequest req = send(wb, "C:\\売鉄\\台帳.xlsm", List.of(row("r1", 5, "試験鉄鋼（甲）", "試験H2", "2150", "51")));

        SyncResult first = excel.sync(req, "事務員");
        assertThat(first.counts().get("added")).isEqualTo(1);
        assertThat(group("試験鉄鋼（甲）").status).isEqualTo("BUYER_UNKNOWN");
        assertThat(((BigDecimal) item(s.getId()).get("net_weight")).compareTo(new BigDecimal("2180"))).isZero();

        excel.pairBuyer("試験鉄鋼（甲）", c.getId(), "admin1");
        Map<String, Object> it = item(s.getId());
        assertThat(((BigDecimal) it.get("net_weight")).compareTo(new BigDecimal("2150"))).isZero();
        assertThat(((BigDecimal) it.get("unit_price")).compareTo(new BigDecimal("51"))).isZero();
        assertThat(it.get("price_tax_mode")).isEqualTo("EXCL");
        GroupView g = group("試験鉄鋼（甲）");
        assertThat(g.status).isEqualTo("MATCHED");
        assertThat(g.appliedKind).isEqualTo("APPLIED");
        // 外税: 2150×51 = 109650、税 10965 → 120615
        BigDecimal total = jdbc.queryForObject("SELECT statement_total FROM sale_statements WHERE transaction_date=? AND customer_id=?",
                BigDecimal.class, java.sql.Date.valueOf(TODAY), c.getId());
        assertThat(total.compareTo(new BigDecimal("120615"))).isZero();

        int v = version(s.getId());
        SyncResult again = excel.sync(req, "事務員");
        assertThat(again).isEqualTo(first);
        assertThat(version(s.getId())).isEqualTo(v);

        // 中身が同じ別送信: UNCHANGED・伝票は動かない
        SyncResult same = excel.sync(send(wb, "C:\\売鉄\\台帳.xlsm", List.of(row("r1", 5, "試験鉄鋼（甲）", "試験H2", "2150", "51"))), "事務員");
        assertThat(same.counts().get("unchanged")).isEqualTo(1);
        assertThat(version(s.getId())).isEqualTo(v);
    }

    @Test
    @DisplayName("2 行の中身がそっくり入れ替わった（並べ替えずれ）ら要確認・伝票は動かない・人が受け入れると要確認が消える")
    void swapNeedsReview() {
        Customer c = buyer("試験 鉄鋼乙");
        SlipDTO a = sale(c, "試験新断");
        SlipDTO b = sale(c, "試験シュレッダー");
        String wb = "wb-" + UUID.randomUUID();
        excel.sync(send(wb, null, List.of(
                row("x1", 3, "試験鉄鋼乙", "試験新断", "2180", "50"),
                row("x2", 4, "試験鉄鋼乙", "試験シュレッダー", "2100", "48"))), "事務員");
        excel.pairBuyer("試験鉄鋼乙", c.getId(), "admin1");
        assertThat(((BigDecimal) item(b.getId()).get("net_weight")).compareTo(new BigDecimal("2100"))).isZero();
        int va = version(a.getId());
        int vb = version(b.getId());

        // x1 と x2 の中身がそっくり入れ替わった（clientId だけ取り違えた）
        SyncResult r = excel.sync(send(wb, null, List.of(
                row("x1", 3, "試験鉄鋼乙", "試験シュレッダー", "2100", "48"),
                row("x2", 4, "試験鉄鋼乙", "試験新断", "2180", "50"))), "事務員");
        assertThat(r.review()).extracting(ExcelSaleLedgerService.Review::reason).containsOnly("CONTENT_MISMATCH");
        assertThat(version(a.getId())).isEqualTo(va);
        assertThat(version(b.getId())).isEqualTo(vb);
        GroupView g = group("試験鉄鋼乙");
        assertThat(g.blockedReason).isEqualTo("REVIEW");
        assertThat(g.needs).contains("REVIEW");

        excel.acceptReview(List.of(new RowRef(wb, "x1"), new RowRef(wb, "x2")), "admin1");
        GroupView after = group("試験鉄鋼乙");
        assertThat(after.needs).isEmpty();
        assertThat(after.status).isEqualTo("MATCHED");
        assertThat(version(a.getId())).isEqualTo(va);
    }

    @Test
    @DisplayName("同じ clientId の品名が変わった（行の中身が別物）ら要確認・伝票は動かない")
    void identityChangeNeedsReview() {
        Customer c = buyer("試験 鉄鋼庚");
        SlipDTO a = sale(c, "試験丁山");
        String wb = "wb-" + UUID.randomUUID();
        excel.sync(send(wb, null, List.of(row("i1", 3, "試験鉄鋼庚", "試験丁山", "2180", "50"))), "事務員");
        excel.pairBuyer("試験鉄鋼庚", c.getId(), "admin1");
        int va = version(a.getId());
        SyncResult r = excel.sync(send(wb, null, List.of(row("i1", 3, "試験鉄鋼庚", "試験戊山", "2000", "50"))), "事務員");
        assertThat(r.review()).extracting(ExcelSaleLedgerService.Review::reason).containsOnly("IDENTITY_CHANGED");
        assertThat(version(a.getId())).isEqualTo(va);
        assertThat(group("試験鉄鋼庚").needs).contains("REVIEW");
    }

    @Test
    @DisplayName("人が伝票を直した後の Excel 変更は上書きしない（HAND_DIFF）・「Excel の数にする」を選ぶと設定・「手入力のまま」は覚える")
    void handEditIsNotOverwritten() {
        Customer c = buyer("試験 鉄鋼丙");
        SlipDTO s = sale(c, "試験HS");
        String wb = "wb-" + UUID.randomUUID();
        excel.sync(send(wb, null, List.of(row("h1", 2, "試験鉄鋼丙", "試験HS", "2150", "51"))), "事務員");
        excel.pairBuyer("試験鉄鋼丙", c.getId(), "admin1");

        // 人が画面で正味を 2160 に直す
        long itemId = jdbc.queryForObject("SELECT id FROM slip_items WHERE slip_id=? AND line_no=1", Long.class, s.getId());
        SaleCorrectionRequest.Line l = new SaleCorrectionRequest.Line();
        l.setItemId(itemId);
        l.setProductName("試験HS");
        l.setGrossWeight(new BigDecimal("2160"));
        l.setEmptyWeight(BigDecimal.ZERO);
        l.setDustRate(BigDecimal.ZERO);
        l.setOwnDeduction(BigDecimal.ZERO);
        l.setUnitPrice(new BigDecimal("51"));
        l.setPriceTaxMode("EXCL");
        SaleCorrectionRequest cr = new SaleCorrectionRequest();
        cr.setVersion(version(s.getId()));
        cr.setItems(new ArrayList<>(List.of(l)));
        slipService.correctSaleRecord(s.getId(), cr, "admin1");

        excel.sync(send(wb, null, List.of(row("h1", 2, "試験鉄鋼丙", "試験HS", "2140", "51"))), "事務員");
        assertThat(((BigDecimal) item(s.getId()).get("net_weight")).compareTo(new BigDecimal("2160"))).isZero();
        assertThat(group("試験鉄鋼丙").blockedReason).isEqualTo("HAND_DIFF");

        excel.choose(TODAY, c.getId(), "MANUAL", "admin1");
        assertThat(group("試験鉄鋼丙").blockedReason).isEqualTo("KEPT_MANUAL");
        assertThat(group("試験鉄鋼丙").needs).isEmpty();

        excel.choose(TODAY, c.getId(), "EXCEL", "admin1");
        assertThat(((BigDecimal) item(s.getId()).get("net_weight")).compareTo(new BigDecimal("2140"))).isZero();
    }

    private void correctNet(long slipId, String product, String net) {
        long itemId = jdbc.queryForObject("SELECT id FROM slip_items WHERE slip_id=? AND line_no=1", Long.class, slipId);
        SaleCorrectionRequest.Line l = new SaleCorrectionRequest.Line();
        l.setItemId(itemId);
        l.setProductName(product);
        l.setGrossWeight(new BigDecimal(net));
        l.setEmptyWeight(BigDecimal.ZERO);
        l.setDustRate(BigDecimal.ZERO);
        l.setOwnDeduction(BigDecimal.ZERO);
        l.setUnitPrice(new BigDecimal("50"));
        l.setPriceTaxMode("EXCL");
        SaleCorrectionRequest cr = new SaleCorrectionRequest();
        cr.setVersion(version(slipId));
        cr.setItems(new ArrayList<>(List.of(l)));
        slipService.correctSaleRecord(slipId, cr, "admin1");
    }

    @Test
    @DisplayName("判断の後に人が伝票を直していたら、Excel の数で上書きしない（判断に使った版で訂正し、版違いで止まる）")
    void handEditBetweenJudgementAndApplyIsNotOverwritten() {
        Customer c = buyer("試験 鉄鋼辛");
        SlipDTO s = sale(c, "試験HR");
        excel.sync(send("wb-" + UUID.randomUUID(), null, List.of(row("k1", 2, "試験鉄鋼辛", "試験HR", "2150", "51"))), "事務員");
        // 対応だけ付け（設定はまだ）、その時点の判断を取っておく
        jdbc.update("INSERT INTO excel_buyer_aliases (match_key, raw_name, customer_id, created_at, created_by) VALUES (?, ?, ?, now(), 't')",
                com.scrapmetalrecycling.util.ExcelSaleLedgerJudge.key("試験鉄鋼辛"), "試験鉄鋼辛", c.getId());
        GroupView judged = group("試験鉄鋼辛");
        assertThat(judged.blockedReason).isNull();

        correctNet(s.getId(), "試験HR", "2160");

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> excel.applyView(judged, "Excel", false))
                .isInstanceOf(com.scrapmetalrecycling.exception.SlipConflictException.class);
        assertThat(((BigDecimal) item(s.getId()).get("net_weight")).compareTo(new BigDecimal("2160"))).isZero();
    }

    @Test
    @DisplayName("2 つの Excel 名が同じ買主に結ばれた組: 後から結んだ名前の行も伝票へ入る")
    void secondAliasOfMergedGroupApplies() {
        Customer c = buyer("試験 鉄鋼壬");
        SlipDTO s1 = sale(c, "試験A1");
        SlipDTO s2 = sale(c, "試験B1");
        excel.sync(send("wb-" + UUID.randomUUID(), null, List.of(
                row("m1", 2, "試験鉄鋼壬", "試験A1", "2150", "51"),
                row("m2", 3, "壬鉄鋼試験", "試験B1", "2140", "52"))), "事務員");
        excel.pairBuyer("試験鉄鋼壬", c.getId(), "admin1");
        excel.pairBuyer("壬鉄鋼試験", c.getId(), "admin1");
        assertThat(((BigDecimal) item(s1.getId()).get("net_weight")).compareTo(new BigDecimal("2150"))).isZero();
        assertThat(((BigDecimal) item(s2.getId()).get("net_weight")).compareTo(new BigDecimal("2140"))).isZero();
        assertThat(((BigDecimal) item(s2.getId()).get("unit_price")).compareTo(new BigDecimal("52"))).isZero();
    }

    @Test
    @DisplayName("2 つの本に同じ行: 要確認に出て伝票は動かない → 片方を「数えない」と組が設定される・同じ中身の再送でも戻らない")
    void duplicateAcrossWorkbooksCanBeIgnored() {
        Customer c = buyer("試験 鉄鋼癸");
        SlipDTO s = sale(c, "試験D1");
        String wbA = "wb-" + UUID.randomUUID();
        String wbB = "wb-" + UUID.randomUUID();
        excel.sync(send(wbA, null, List.of(row("d1", 2, "試験鉄鋼癸", "試験D1", "2150", "51"))), "事務員");
        RowIn copy = row("d9", 7, "試験鉄鋼癸", "試験D1", "2150", "51");
        excel.sync(send(wbB, null, List.of(copy)), "事務員");
        excel.pairBuyer("試験鉄鋼癸", c.getId(), "admin1");
        assertThat(group("試験鉄鋼癸").needs).contains("DUPLICATE");
        assertThat(((BigDecimal) item(s.getId()).get("net_weight")).compareTo(new BigDecimal("2180"))).isZero();

        excel.ignoreCopy(new RowRef(wbB, "d9"), "admin1");
        assertThat(group("試験鉄鋼癸").needs).doesNotContain("DUPLICATE");
        assertThat(((BigDecimal) item(s.getId()).get("net_weight")).compareTo(new BigDecimal("2150"))).isZero();

        excel.sync(send(wbB, null, List.of(copy)), "事務員");
        assertThat(group("試験鉄鋼癸").needs).doesNotContain("DUPLICATE");
    }

    /** 伝票に錠を掛けてから Excel の別の数を送り、伝票が動かず理由が出ることを見る */
    private void assertLockedBy(String company, String product, java.util.function.Consumer<Long> lock, String reason) {
        Customer c = buyer("試験 " + company);
        SlipDTO s = sale(c, product);
        excel.sync(send("wb-" + UUID.randomUUID(), null, List.of(row("L1", 2, company, product, "2150", "51"))), "事務員");
        lock.accept(s.getId());
        int v = version(s.getId());
        excel.pairBuyer(company, c.getId(), "admin1");
        assertThat(group(company).blockedReason).isEqualTo(reason);
        assertThat(((BigDecimal) item(s.getId()).get("net_weight")).compareTo(new BigDecimal("2180"))).isZero();
        assertThat(version(s.getId())).isEqualTo(v);
    }

    @Test
    @DisplayName("入金・請求済み／検収済み／記帳済み／分割行の伝票には Excel の数を当てない（理由をそれぞれ出す）")
    void lockedSlipsAreNotApplied() {
        assertLockedBy("試験鉄鋼子", "試験L1", id -> {
            int n = jdbc.update("UPDATE shipments SET invoice_id = 999999 WHERE slip_id = ? AND source = 'SLIP'", id);
            assertThat(n).as("売りの伝票には派生出荷がある").isPositive();
        }, "PAID_LOCKED");
        assertLockedBy("試験鉄鋼丑", "試験L2",
                id -> jdbc.update("INSERT INTO sale_record_checks (slip_id, checked_at, checked_by) VALUES (?, now(), 't')", id),
                "CHECKED_LOCKED");
        assertLockedBy("試験鉄鋼寅", "試験L3",
                id -> jdbc.update("UPDATE slips SET status = 'LEDGER_CONFIRMED' WHERE id = ?", id), "OTHER_LOCKED");
        assertLockedBy("試験鉄鋼卯", "試験L4", id -> {
            jdbc.update("UPDATE slip_items SET split_of_line_no = 2 WHERE slip_id = ? AND line_no = 1", id);
        }, "SPLIT_LINES");
    }

    @Test
    @DisplayName("前回あった行が届かない → 消えたかもしれない（伝票は動かない）・「消えたままにする」で外れる")
    void suspectDeleted() {
        Customer c = buyer("試験 鉄鋼丁");
        sale(c, "試験甲山");
        String wb = "wb-" + UUID.randomUUID();
        excel.sync(send(wb, null, List.of(
                row("d1", 2, "試験鉄鋼丁", "試験甲山", "2180", "50"),
                row("d2", 3, "試験鉄鋼丁", "試験乙山", "300", "40"))), "事務員");
        excel.pairBuyer("試験鉄鋼丁", c.getId(), "admin1");

        SyncResult r = excel.sync(send(wb, null, List.of(row("d1", 2, "試験鉄鋼丁", "試験甲山", "2180", "50"))), "事務員");
        assertThat(r.counts().get("suspectDeleted")).isEqualTo(1);
        assertThat(group("試験鉄鋼丁").status).isEqualTo("SUSPECT");
        assertThat(group("試験鉄鋼丁").needs).contains("SUSPECT_DELETED");

        excel.dismissDeleted(new RowRef(wb, "d2"), "admin1");
        GroupView g = group("試験鉄鋼丁");
        assertThat(g.status).isEqualTo("MATCHED");
        assertThat(g.rows).extracting(ExcelSaleLedgerService.RowView::clientId).containsExactly("d1");
    }

    @Test
    @DisplayName("同じ台帳 ID が別の場所から来たら副本かもしれない: 何も処理せず保留 → 受け入れで処理・場所が更新される")
    void workbookCopyIsHeld() {
        Customer c = buyer("試験 鉄鋼戊");
        SlipDTO s = sale(c, "試験丙山");
        String wb = "wb-" + UUID.randomUUID();
        excel.sync(send(wb, "C:\\売鉄\\台帳.xlsm", List.of(row("c1", 2, "試験鉄鋼戊", "試験丙山", "2180", "50"))), "事務員");
        excel.pairBuyer("試験鉄鋼戊", c.getId(), "admin1");
        int v = version(s.getId());

        SyncRequest copy = send(wb, "C:\\Users\\x\\Desktop\\台帳 - コピー.xlsm",
                List.of(row("c1", 2, "試験鉄鋼戊", "試験丙山", "2000", "50")));
        SyncResult held = excel.sync(copy, "事務員");
        assertThat(held.review()).extracting(ExcelSaleLedgerService.Review::reason).containsExactly("WORKBOOK_COPY");
        assertThat(version(s.getId())).isEqualTo(v);
        assertThat(jdbc.queryForObject("SELECT status FROM excel_sale_snapshots WHERE snapshot_id=?", String.class,
                copy.snapshotId())).isEqualTo("PENDING_COPY");

        excel.resolveCopy(copy.snapshotId(), true, "admin1");
        assertThat(((BigDecimal) item(s.getId()).get("net_weight")).compareTo(new BigDecimal("2000"))).isZero();
        assertThat(jdbc.queryForObject("SELECT workbook_path FROM excel_sale_workbooks WHERE workbook_id=?", String.class, wb))
                .isEqualTo("C:\\Users\\x\\Desktop\\台帳 - コピー.xlsm");
    }

    @Test
    @DisplayName("帳簿の始まりより前の日・日付が読めない・clientId 重複は拒否として返す")
    void rejects() {
        String wb = "wb-" + UUID.randomUUID();
        RowIn old = new RowIn("o1", 2, "2026-10-31", "試験", null, null, null, null, BigDecimal.ONE, BigDecimal.ONE,
                BigDecimal.ONE, BigDecimal.ONE, "試験鉄鋼己", null, null, Map.of());
        RowIn bad = new RowIn("o2", 3, "令和?", "試験", null, null, null, null, BigDecimal.ONE, BigDecimal.ONE,
                BigDecimal.ONE, BigDecimal.ONE, "試験鉄鋼己", null, null, Map.of());
        RowIn ok = row("o3", 4, "試験鉄鋼己", "試験", "1", "1");
        RowIn dup = row("o3", 5, "試験鉄鋼己", "試験", "2", "1");
        SyncResult r = excel.sync(send(wb, null, List.of(old, bad, ok, dup)), "事務員");
        assertThat(r.rejected()).extracting(ExcelSaleLedgerService.Rejected::reason)
                .contains("OUT_OF_RANGE", "DATE_UNREADABLE", "DUPLICATE_CLIENT_ID");
    }

    // ========== DB の列より細かい小数（Excel の式は 重さ×単価 のまま小数で届く） ==========

    /** 数の列だけ差し替えた 1 行。{@code col} は RowIn の欄の名前、{@code v} はその値 */
    private static RowIn rowWith(String product, String col, String v) {
        Map<String, BigDecimal> m = new java.util.HashMap<>(Map.of("emptyWeight", new BigDecimal("50"), "grossWeight", new BigDecimal("150"),
                "weight", new BigDecimal("100"), "dustDeduction", new BigDecimal("1"), "netWeight", new BigDecimal("99"),
                "unitPriceExTax", new BigDecimal("50"), "unitPriceInTax", new BigDecimal("55"), "amount", new BigDecimal("5445")));
        assertThat(m).containsKey(col);
        m.put(col, new BigDecimal(v));
        return new RowIn("r1", 5, TODAY.toString(), product, m.get("emptyWeight"), m.get("grossWeight"), m.get("weight"),
                m.get("dustDeduction"), m.get("netWeight"), m.get("unitPriceExTax"), m.get("unitPriceInTax"), m.get("amount"),
                "試験小数商会", null, null, Map.of());
    }

    private int versions(String wb) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM excel_sale_rows WHERE workbook_id=?", Integer.class, wb);
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "{0} = {2} → DB は {3}")
    @org.junit.jupiter.params.provider.CsvSource({
            // 欄, 列, 届いた値, PostgreSQL がしまう値（ちょうど半分は 0 から遠い方へ）, 本当に直した値
            "emptyWeight,    empty_weight,      50.125,     50.13,   50.14",
            "grossWeight,    gross_weight,      150.125,    150.13,  150.14",
            "weight,         weight,            100.004,    100.00,  100.01",
            "dustDeduction,  dust_deduction,    1.005,      1.01,    1.02",
            "netWeight,      net_weight,        98.995,     99.00,   99.01",
            "unitPriceExTax, unit_price_ex_tax, 49.00005,   49.0001, 49.0002",
            "unitPriceInTax, unit_price_in_tax, 53.900000000000006, 53.9000, 53.9001",
            "amount,         amount,            5444.5,     5445,    5446",
            "amount,         amount,            -5444.5,    -5445,   -5446",
            "amount,         amount,            5444.4,     5444,    5445",
    })
    @DisplayName("同じ中身を 2 回送ったら全部そのまま・しまう値は今までと同じ・本当に直したら変更")
    void resendWithFinerDecimalsIsUnchanged(String field, String column, String sent, String stored, String edited) {
        String wb = "wb-" + UUID.randomUUID();
        assertThat(excel.sync(send(wb, null, List.of(rowWith("試験小数", field, sent))), "事務員").counts()).containsEntry("added", 1);
        // しまう値は PostgreSQL 自身の丸めと同じ（アプリの丸めを通しても変わらない）
        String type = jdbc.queryForObject("SELECT format_type(atttypid, atttypmod) FROM pg_attribute "
                + "WHERE attrelid='excel_sale_rows'::regclass AND attname=?", String.class, column);
        BigDecimal byDb = jdbc.queryForObject("SELECT CAST(CAST(? AS text) AS " + type + ")", BigDecimal.class, sent);
        BigDecimal got = jdbc.queryForObject("SELECT " + column + " FROM excel_sale_rows WHERE workbook_id=?", BigDecimal.class, wb);
        assertThat(got).isEqualByComparingTo(byDb).isEqualByComparingTo(stored);

        SyncResult again = excel.sync(send(wb, null, List.of(rowWith("試験小数", field, sent))), "事務員");
        assertThat(again.counts()).containsEntry("unchanged", 1).containsEntry("changed", 0);
        assertThat(again.review()).isEmpty();
        assertThat(versions(wb)).isEqualTo(1);

        SyncResult fixed = excel.sync(send(wb, null, List.of(rowWith("試験小数", field, edited))), "事務員");
        assertThat(fixed.counts()).containsEntry("changed", 1);
        assertThat(versions(wb)).isEqualTo(2);
    }

    @Test
    @DisplayName("確認待ちの行も同じ口径: 小数のまま同じ中身を送り直しても、版は増えない")
    void pendingResendWithFinerDecimalsAddsNoVersion() {
        String wb = "wb-" + UUID.randomUUID();
        excel.sync(send(wb, null, List.of(rowWith("試験小数", "amount", "5444.4"))), "事務員");
        for (int i = 0; i < 3; i++) {
            SyncResult r = excel.sync(send(wb, null, List.of(rowWith("試験別品", "amount", "5444.4"))), "事務員");
            assertThat(r.review()).extracting(ExcelSaleLedgerService.Review::reason).containsExactly("IDENTITY_CHANGED");
        }
        assertThat(versions(wb)).isEqualTo(2);
    }
}
