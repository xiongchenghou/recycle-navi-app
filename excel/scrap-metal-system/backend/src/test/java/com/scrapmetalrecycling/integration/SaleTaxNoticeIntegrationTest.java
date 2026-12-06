package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SaleCorrectionRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.MonthlyTaxReportMapper;
import com.scrapmetalrecycling.service.SaleTaxNoticeService;
import com.scrapmetalrecycling.service.SaleTaxNoticeService.SlipNotice;
import com.scrapmetalrecycling.service.SalesInspectionService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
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
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「税理士資料を作った後の月」の注意（第 3 便 B・裁定 261）を実 DB で。
 * 作っていない月は静か・作った版より前の日時の伝票だけ印が付く・「分かった」は 1 度だけ書く・
 * 訂正は「分かった」が無くても通る（止めない）・新しい版を作ると白紙に戻る・預検 19 の番号は売上記録を変える動作だけ。
 *
 * <p>他の統合テストと DB を共有するので、月は誰も使わない遠い過去（2019 年）をテストごとに 1 つずつ使う。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 税理士資料を作った後の売鉄伝票（実 DB）")
class SaleTaxNoticeIntegrationTest {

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
    @Autowired SaleTaxNoticeService notices;
    @Autowired MonthlyTaxReportMapper reportMapper;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer buyer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 印刷済みの伝票を作り、取引日時を at へ置く（create は日時を今にするので後から書く） */
    private long slip(Customer c, String type, LocalDateTime at) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("税注意テスト新断");
        item.setGrossWeight(new BigDecimal("5200"));
        item.setEmptyWeight(new BigDecimal("3000"));
        item.setDustRate(BigDecimal.ZERO);
        item.setWeightDeduction(new BigDecimal("20"));
        item.setUnitPrice(new BigDecimal("50"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(at.toLocalDate().toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType(type);
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO s = slipService.create(req);
        jdbc.update("UPDATE slips SET status='PRINTED', printed_at=now(), transaction_date=?, version=version+1 WHERE id=?",
                at, s.getId());
        return s.getId();
    }

    private int version(long slipId) {
        return jdbc.queryForObject("SELECT version FROM slips WHERE id=?", Integer.class, slipId);
    }

    private int slipNo(long slipId) {
        return jdbc.queryForObject("SELECT slip_no FROM slips WHERE id=?", Integer.class, slipId);
    }

    /** いまの時刻で税理士資料の版を作ったことにする。前後を 5ms 空けて、監査の時刻と同じ刻みに並ばないようにする */
    private LocalDateTime report(String yearMonth, int version) throws InterruptedException {
        Thread.sleep(5);
        // DB は µs までしか持たない（Linux の now() は ns まで出す）。読み戻した値と突き合わせるので、書く前に揃える
        LocalDateTime at = LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
        jdbc.update("INSERT INTO monthly_tax_reports (year_month, version, status, generated_at, operator_name) VALUES (?,?,?,?,?)",
                yearMonth, version, "GENERATED", at, "admin1");
        Thread.sleep(5);
        return at;
    }

    private void correctGross(long slipId, String gross) {
        SaleCorrectionRequest.Line l = new SaleCorrectionRequest.Line();
        l.setItemId(jdbc.queryForObject("SELECT id FROM slip_items WHERE slip_id=? AND line_no=1", Long.class, slipId));
        l.setProductName("税注意テスト新断");
        l.setGrossWeight(new BigDecimal(gross));
        l.setEmptyWeight(new BigDecimal("3000"));
        l.setDustRate(BigDecimal.ZERO);
        l.setOwnDeduction(new BigDecimal("20"));
        l.setUnitPrice(new BigDecimal("50"));
        l.setPriceTaxMode("EXCL");
        SaleCorrectionRequest r = new SaleCorrectionRequest();
        r.setVersion(version(slipId));
        r.setItems(new ArrayList<>(List.of(l)));
        slipService.correctSaleRecord(slipId, r, "admin1");
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> row(Map<String, Object> sheet, long slipId) {
        return ((List<Map<String, Object>>) sheet.get("slips")).stream()
                .filter(r -> ((Number) r.get("slipId")).longValue() == slipId).findFirst().orElseThrow();
    }

    private int acks(long slipId) {
        return jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action='SALE_TAX_ACK'", Integer.class, slipId);
    }

    private List<Integer> changedAfter(LocalDateTime monthStart, LocalDateTime after) {
        return reportMapper.findSaleSlipNosChangedAfter(monthStart, monthStart.plusMonths(1), after);
    }

    @Test
    @DisplayName("作っていない月は静か: 印も版も載らず、「分かった」を送っても何も書かない")
    void quietWithoutReport() {
        LocalDateTime month = LocalDateTime.of(2019, 1, 1, 0, 0);
        long id = slip(buyer("税注意テスト金属A"), "SALE", month.plusDays(9).plusHours(10));

        Map<String, Object> sheet = inspection.sheet(month, month.plusMonths(1));

        assertThat(row(sheet, id)).doesNotContainKey("taxNotice");
        assertThat((Map<?, ?>) sheet.get("taxReports")).isEmpty();
        assertThat(notices.ack(List.of(id), "admin1")).isZero();
        assertThat(acks(id)).isZero();
    }

    @Test
    @DisplayName("作った版より前の日時の伝票だけ印が付く／「分かった」は 1 度だけ書く／訂正は「分かった」が無くても通る")
    void noticeAckAndTouch() throws Exception {
        LocalDateTime month = LocalDateTime.of(2019, 2, 1, 0, 0);
        Customer c = buyer("税注意テスト金属B");
        long a = slip(c, "SALE", month.plusDays(9).plusHours(10));
        long b = slip(c, "SALE", month.plusDays(9).plusHours(11));
        long purchase = slip(buyer("税注意テスト仕入先B"), "PURCHASE", month.plusDays(9).plusHours(12));
        // 旧い仕入型の売り（売り先の客・判定日より前）: 一覧には出るが、ここでは直せないので聞かない
        Customer partner = buyer("税注意テスト旧売り先B");
        jdbc.update("UPDATE customers SET is_sales_partner = TRUE WHERE id=?", partner.getId());
        long legacy = slip(partner, "PURCHASE", month.plusDays(9).plusHours(13));
        LocalDateTime made = report("2019-02", 1);

        Map<String, Object> sheet = inspection.sheet(month, month.plusMonths(1));
        assertThat(row(sheet, legacy)).doesNotContainKey("taxNotice");
        assertThat(row(sheet, a).get("taxNotice")).isEqualTo(new SlipNotice(false, false));
        assertThat(row(sheet, b).get("taxNotice")).isEqualTo(new SlipNotice(false, false));
        assertThat(((Map<String, SaleTaxNoticeService.Report>) sheet.get("taxReports")).get("2019-02"))
                .isEqualTo(new SaleTaxNoticeService.Report("2019-02", 1, made));
        // 作った直後は、預検 19 に 1 枚も出ない（作る前の作成・印刷は「直した」ではない）
        assertThat(changedAfter(month, made)).isEmpty();

        // 止めない: 「分かった」を押していなくても訂正は通る
        correctGross(a, "5300");
        assertThat(row(inspection.sheet(month, month.plusMonths(1)), a).get("taxNotice")).isEqualTo(new SlipNotice(false, true));
        assertThat(changedAfter(month, made)).containsExactly(slipNo(a));

        // 仕入伝票と存在しない id は黙って飛ばし、売りの 2 枚にだけ書く。2 度目は 0
        assertThat(notices.ack(List.of(a, b, purchase, 999_999_999L, a), "admin1")).isEqualTo(2);
        assertThat(acks(a)).isEqualTo(1);
        assertThat(acks(b)).isEqualTo(1);
        assertThat(acks(purchase)).isZero();
        assertThat(jdbc.queryForObject("SELECT operator_name FROM slip_audit_log WHERE slip_id=? AND action='SALE_TAX_ACK'",
                String.class, a)).isEqualTo("admin1");
        assertThat(notices.ack(List.of(a, b), "admin1")).isZero();
        assertThat(acks(a)).isEqualTo(1);
        sheet = inspection.sheet(month, month.plusMonths(1));
        assertThat(row(sheet, a).get("taxNotice")).isEqualTo(new SlipNotice(true, true));
        assertThat(row(sheet, b).get("taxNotice")).isEqualTo(new SlipNotice(true, false));
        // 「分かった」を押しただけの伝票は、直した伝票に数えない
        assertThat(changedAfter(month, made)).containsExactly(slipNo(a));

        // 新しい版を作ると白紙へ戻る（次に直すとき、もう一度聞く）
        LocalDateTime made2 = report("2019-02", 2);
        sheet = inspection.sheet(month, month.plusMonths(1));
        assertThat(row(sheet, a).get("taxNotice")).isEqualTo(new SlipNotice(false, false));
        assertThat(((Map<String, SaleTaxNoticeService.Report>) sheet.get("taxReports")).get("2019-02").version()).isEqualTo(2);
        assertThat(changedAfter(month, made2)).isEmpty();
        assertThat(notices.ack(List.of(a), "admin1")).isEqualTo(1);
        assertThat(acks(a)).isEqualTo(2);
    }

    @Test
    @DisplayName("2 つの月をまたいで読んでも、印はその伝票の月の版で決まる（先に作った月の版の時刻で数えない）")
    void eachSlipIsJudgedByItsOwnMonthsReport() throws Exception {
        LocalDateTime april = LocalDateTime.of(2019, 4, 1, 0, 0);
        LocalDateTime may = april.plusMonths(1);
        Customer c = buyer("税注意テスト金属E");
        long inApril = slip(c, "SALE", april.plusDays(9).plusHours(10));
        long inMay = slip(c, "SALE", may.plusDays(9).plusHours(10));
        report("2019-05", 1);
        report("2019-04", 1);
        // 4 月の版より後・5 月の第 2 版より前に、5 月の伝票を「分かった」で直す
        assertThat(notices.ack(List.of(inMay), "admin1")).isEqualTo(1);
        correctGross(inMay, "5300");
        report("2019-05", 2);

        Map<String, Object> sheet = inspection.sheet(april, april.plusMonths(2));
        assertThat(row(sheet, inApril).get("taxNotice")).isEqualTo(new SlipNotice(false, false));
        // 5 月の第 2 版には、その前の「分かった」も訂正ももう入っている → 白紙（もう一度聞く）
        assertThat(row(sheet, inMay).get("taxNotice")).isEqualTo(new SlipNotice(false, false));
        assertThat(notices.ack(List.of(inApril, inMay), "admin1")).isEqualTo(2);
    }

    @Test
    @DisplayName("版を作った後の日時の伝票は対象外（月の途中で作っても、その後の伝票は静かなまま）")
    void slipsDatedAfterTheReportAreQuiet() throws Exception {
        // 「今月」を使う: 版の時刻（いま）より後の日時の伝票が要る。他のテストが今月の版を作っていても、時刻の前後だけで決まる
        LocalDateTime made = report(SaleTaxNoticeService.monthOf(LocalDateTime.now()), 9000);
        LocalDateTime monthStart = made.toLocalDate().withDayOfMonth(1).atStartOfDay();
        long later = slip(buyer("税注意テスト金属C"), "SALE", made.plusMinutes(1));
        try {
            correctGross(later, "5300");

            Map<String, Object> sheet = inspection.sheet(monthStart, monthStart.plusMonths(1).plusDays(1));
            assertThat(row(sheet, later)).doesNotContainKey("taxNotice");
            assertThat(notices.ack(List.of(later), "admin1")).isZero();
            assertThat(changedAfter(monthStart, made)).doesNotContain(slipNo(later));
        } finally {
            // 今月の版を残すと、同じ DB を使う他のテスト（税理士資料の版数）を汚す
            jdbc.update("DELETE FROM monthly_tax_reports WHERE version = 9000");
        }
    }

    @Test
    @DisplayName("預検 19 は売上記録を変える動作だけ: 印刷・仕入の訂正・テスト伝票は数えず、区分を仕入へ直した伝票は数える")
    void preflightCountsOnlyTaxRelevantChanges() throws Exception {
        LocalDateTime month = LocalDateTime.of(2019, 3, 1, 0, 0);
        Customer c = buyer("税注意テスト金属D");
        long printedOnly = slip(c, "SALE", month.plusDays(4).plusHours(9));
        long corrected = slip(c, "SALE", month.plusDays(4).plusHours(10));
        long flipped = slip(c, "SALE", month.plusDays(4).plusHours(11));
        long purchase = slip(buyer("税注意テスト仕入先D"), "PURCHASE", month.plusDays(4).plusHours(12));
        long test = slip(c, "SALE", month.plusDays(4).plusHours(13));
        long voided = slip(c, "SALE", month.plusDays(4).plusHours(14));
        LocalDateTime made = report("2019-03", 1);

        jdbc.update("INSERT INTO slip_audit_log (slip_id, slip_no, action, operator_name, created_at) VALUES (?,?,?,?,?)",
                printedOnly, slipNo(printedOnly), "PRINT", "admin1", LocalDateTime.now());
        correctGross(corrected, "5300");
        slipService.correctSlipType(flipped, "PURCHASE", null, "admin1");
        jdbc.update("INSERT INTO slip_audit_log (slip_id, slip_no, action, operator_name, created_at) VALUES (?,?,?,?,?)",
                purchase, slipNo(purchase), "UPDATE", "admin1", LocalDateTime.now());
        correctGross(test, "5300");
        jdbc.update("UPDATE slips SET is_test = TRUE WHERE id=?", test);
        jdbc.update("INSERT INTO slip_audit_log (slip_id, slip_no, action, operator_name, created_at) VALUES (?,?,?,?,?)",
                voided, slipNo(voided), "VOID", "admin1", LocalDateTime.now());

        assertThat(changedAfter(month, made))
                .containsExactlyInAnyOrder(slipNo(corrected), slipNo(flipped), slipNo(voided))
                .isSorted();
        // 別の月の窓には出ない
        assertThat(changedAfter(month.plusMonths(1), made)).isEmpty();
    }
}
