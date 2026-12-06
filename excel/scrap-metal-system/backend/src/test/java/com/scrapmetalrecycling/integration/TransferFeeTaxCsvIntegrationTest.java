package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.TransferFeeExpenseRow;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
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
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 税理士の第 5 本「振込手数料一覧」（#1648・裁定 275）が読む行を実 DB で:
 * {@code PaymentAllocationMapper.findTransferFeesByPaymentDate} の<b>どの行を・どの順で・誰の名前で</b>拾うか。
 *
 * <p>既存の統合試験（SaleInspectionIntegrationTest の 275）は「前の日には出ない」「テスト伝票は出ない」「取り消せば消える」を
 * 見ていたが、次の 4 つを壊しても通っていた（変異検査 2026-11-18）:</p>
 * <ul>
 *   <li>月の<b>前</b>の入金日も拾う（範囲の下端を外す）—— 前の月の手数料が今月の一覧に重なる</li>
 *   <li>取消の印の付いた入金の手数料も拾う —— 今の取消は FEE の行ごと消すので普段は届かないが、印だけ付いた旧い行を守る条件</li>
 *   <li>買主の名前を、主档より伝票に打った名前を先に出す</li>
 *   <li>入金日の順に並べない</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 振込手数料一覧が拾う行（範囲・取消・買主名・並び）")
class TransferFeeTaxCsvIntegrationTest {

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
    @Autowired PaymentAllocationMapper paymentAllocationMapper;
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

    /** 総重量 5200 / 空車 3000 / 引き 20 / 単価 50 の 1 行の売り（外税 10%）を印刷済みで */
    private SlipDTO printedSale(Customer c) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("手数料一覧テスト新断");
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

    private BigDecimal totalOf(long slipId) {
        return jdbc.queryForObject("SELECT total_amount FROM slips WHERE id=?", BigDecimal.class, slipId);
    }

    /** 1 枚の売りに、手数料 fee を引いた額を入金日 date で入れる。入金の id を返す */
    private long payWithFee(Customer c, SlipDTO s, LocalDate date, String fee) {
        BigDecimal f = new BigDecimal(fee);
        Map<String, Object> res = inspection.recordPayment(new SalesInspectionService.PaymentBody(
                c.getId(), List.of(s.getId()), totalOf(s.getId()).subtract(f), date, null, "通帳", null, f), "admin1");
        return ((Number) res.get("paymentId")).longValue();
    }

    private List<TransferFeeExpenseRow> rowsOf(LocalDate from, LocalDate to, Long... paymentIds) {
        Set<Long> mine = Set.of(paymentIds);
        return paymentAllocationMapper.findTransferFeesByPaymentDate(from, to).stream()
                .filter(r -> mine.contains(r.getPaymentId())).toList();
    }

    @Test
    @DisplayName("範囲: 入金日が月より前・後の手数料は拾わない（その日だけを引けば当たる）")
    void onlyPaymentsInsideTheRange() {
        Customer c = buyer("手数料一覧 買主R");
        long p = payWithFee(c, printedSale(c), TODAY, "660");
        assertThat(rowsOf(TODAY, TODAY, p)).as("陽性対照: その日を引けば当たる").hasSize(1);
        assertThat(rowsOf(TODAY.plusDays(1), TODAY.plusDays(30), p)).as("後の月を引いたら、前の入金の手数料は出ない").isEmpty();
        assertThat(rowsOf(TODAY.minusDays(30), TODAY.minusDays(1), p)).as("前の月を引いたら、後の入金の手数料は出ない").isEmpty();
    }

    @Test
    @DisplayName("取消: FEE の行が残っていても、取消の印の付いた入金の手数料は拾わない")
    void voidedPaymentFeeIsNotListed() {
        Customer c = buyer("手数料一覧 買主V");
        long p = payWithFee(c, printedSale(c), TODAY, "440");
        assertThat(rowsOf(TODAY, TODAY, p)).as("陽性対照").hasSize(1);
        jdbc.update("UPDATE payments SET status='VOIDED', voided_at=now(), voided_by='old-path' WHERE id=?", p);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM payment_allocations WHERE payment_id=? AND kind='FEE'", Integer.class, p))
                .as("FEE の行は残っている（この形を作れていなければ試験の意味が無い）").isPositive();
        assertThat(rowsOf(TODAY, TODAY, p)).isEmpty();
    }

    @Test
    @DisplayName("買主名: 主档の今の名前（伝票に打った旧い名前ではない）")
    void buyerNameComesFromTheMasterFirst() {
        Customer c = buyer("手数料一覧 旧い名前");
        long p = payWithFee(c, printedSale(c), TODAY, "330");
        jdbc.update("UPDATE customers SET name=? WHERE id=?", "手数料一覧 主档の名前", c.getId());
        assertThat(rowsOf(TODAY, TODAY, p)).extracting(TransferFeeExpenseRow::getBuyerName).containsExactly("手数料一覧 主档の名前");
    }

    @Test
    @DisplayName("並び: 入金日の古い順（入れた順ではない）")
    void orderedByPaymentDate() {
        Customer c = buyer("手数料一覧 買主O");
        LocalDate earlier = TODAY.minusDays(3);
        long first = payWithFee(c, printedSale(c), earlier, "220");
        long later = payWithFee(c, printedSale(c), TODAY, "110");
        assertThat(rowsOf(earlier, TODAY, first, later)).extracting(TransferFeeExpenseRow::getPaymentDate)
                .containsExactly(earlier, TODAY);
        // 入れた順と日付の順を逆にしても、日付の順に並ぶ
        Customer d = buyer("手数料一覧 買主O2");
        long newerFirst = payWithFee(d, printedSale(d), TODAY, "120");
        long olderSecond = payWithFee(d, printedSale(d), earlier, "230");
        assertThat(rowsOf(earlier, TODAY, newerFirst, olderSecond)).extracting(TransferFeeExpenseRow::getPaymentDate)
                .containsExactly(earlier, TODAY);
    }
}
