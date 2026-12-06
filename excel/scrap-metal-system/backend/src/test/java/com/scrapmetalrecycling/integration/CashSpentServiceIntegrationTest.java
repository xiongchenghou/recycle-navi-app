package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CashSpentService;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「今日の仕入で払った現金」＝実付額（大王 2026-10-08 裁定 A）を実 DB で固定する。
 * 5 万円以上の現金仕入は、客へ渡す現金が「伝票合計 − 印紙代 ¥200」。印紙は束合計で判定し、束に 1 回、1 枚目の行へ載せる。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 実付額（印紙は束合計・束に 1 回・1 枚目の行）（実 DB）")
class CashSpentServiceIntegrationTest {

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
    @Autowired CashSpentService spent;
    @Autowired CustomerMapper customerMapper;
    @Autowired com.scrapmetalrecycling.mapper.CashReconcileMapper reconcileMapper;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final LocalDate TODAY = LocalDate.now();

    private Customer customer() {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("実付額" + n);
        c.setPlateNo(String.format("%04d", 4000 + n));
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 合計が amount 円になる仕入伝票（正味 amount kg × 単価 1 円）を保存・印刷する。記入はしない */
    private SlipDTO printedSlip(Customer c, int amount, String method) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("実付額鉄");
        // 総重量の上限は 99999.9 kg。それを超える額は単価 ¥2 の半分の重量で作る
        boolean big = amount > 90_000;
        item.setGrossWeight(new BigDecimal(big ? amount / 2 : amount));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(big ? new BigDecimal(2) : BigDecimal.ONE);
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(TODAY.toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("実付額テスト");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod(method);
        req.setItems(List.of(item));
        SlipDTO created = slipService.create(req);
        slipService.markAsPrinted(created.getId(), method);
        return created;
    }

    private SlipDTO ledgerSlip(Customer c, int amount, String method) {
        SlipDTO s = printedSlip(c, amount, method);
        slipService.confirmLedgerEntry(s.getSlipNo());
        return s;
    }

    private CashSpentService.Row rowOn(LocalDate day, SlipDTO slip) {
        return spent.rows(day, day).stream().filter(r -> r.slipId().equals(slip.getId())).findFirst().orElse(null);
    }

    private CashSpentService.Row row(SlipDTO slip) {
        return spent.rows(TODAY, TODAY).stream().filter(r -> r.slipId().equals(slip.getId())).findFirst().orElse(null);
    }

    @Test
    @DisplayName("単独の現金仕入: 5 万円以上は ¥200 を引く（ちょうど 5 万円も）／未満は引かない")
    void singleSlipThreshold() {
        Customer c = customer();
        CashSpentService.Row big = row(ledgerSlip(c, 60_000, "CASH"));
        CashSpentService.Row exactly = row(ledgerSlip(c, 50_000, "CASH"));
        CashSpentService.Row small = row(ledgerSlip(c, 49_995, "CASH"));
        assertThat(big.stampDeduction()).isEqualByComparingTo("200");
        assertThat(big.ledgerAmount()).isEqualByComparingTo("60000");
        assertThat(big.amount()).isEqualByComparingTo("59800");
        assertThat(exactly.stampDeduction()).isEqualByComparingTo("200");
        assertThat(exactly.amount()).isEqualByComparingTo("49800");
        assertThat(small.stampDeduction()).isEqualByComparingTo("0");
        assertThat(small.amount()).isEqualByComparingTo("49995");
    }

    private void split(SlipDTO... slips) {
        java.util.UUID key = java.util.UUID.randomUUID();
        for (SlipDTO s : slips) jdbc.update("UPDATE slips SET split_group_key = ? WHERE id = ?", key, s.getId());
    }

    @Test
    @DisplayName("🔴 拆单（大王 10-07「拆单仍按一次交易，印纸只收一次」）: 3 万＋2.5 万＝5.5 万は最初に保存した 1 枚に ¥200 を 1 回だけ")
    void splitBundleDeductsOnceOnFirstSaved() {
        Customer c = customer();
        SlipDTO first = ledgerSlip(c, 30_000, "CASH");
        SlipDTO second = ledgerSlip(c, 25_000, "CASH");
        split(first, second);
        CashSpentService.Row f = row(first);
        CashSpentService.Row s2 = row(second);
        assertThat(f.bundleTotal()).isEqualByComparingTo("55000");
        assertThat(f.bundleSize()).isEqualTo(2);
        assertThat(f.stampDeduction()).isEqualByComparingTo("200");
        assertThat(f.amount()).isEqualByComparingTo("29800");
        assertThat(s2.stampDeduction()).as("2 枚目には載せない").isEqualByComparingTo("0");
        assertThat(s2.headSlipId()).isEqualTo(first.getId());
        assertThat(spent.totals(TODAY, TODAY).stampDeduction()).as("日の合計でも 1 回").isGreaterThanOrEqualTo(new java.math.BigDecimal("200"));
    }

    @Test
    @DisplayName("出納帳 CSV の取引列（全支払方法）: 拆单は同じ頭・頭の行だけ ¥200、月結は束でも印紙 0")
    void ledgerBundlesCoverEveryPaymentMethod() {
        Customer c = customer();
        Customer monthly = customer();
        monthly.setDefaultPaymentMethod("MONTHLY");
        customerMapper.updateById(monthly);
        SlipDTO first = ledgerSlip(c, 30_000, "CASH");
        SlipDTO second = ledgerSlip(c, 25_000, "CASH");
        split(first, second);
        SlipDTO m = ledgerSlip(monthly, 90_000, "MONTHLY");
        var bundles = spent.ledgerBundles(TODAY, TODAY);
        var f = bundles.stream().filter(b -> b.slipId().equals(first.getId())).findFirst().orElseThrow();
        var s2 = bundles.stream().filter(b -> b.slipId().equals(second.getId())).findFirst().orElseThrow();
        var mm = bundles.stream().filter(b -> b.slipId().equals(m.getId())).findFirst().orElseThrow();
        assertThat(f.headSlipId()).isEqualTo(first.getId());
        assertThat(s2.headSlipId()).as("同じ取引").isEqualTo(first.getId());
        assertThat(f.bundleSize()).isEqualTo(2);
        assertThat(f.bundleTotal()).isEqualByComparingTo("55000");
        assertThat(f.stampDeduction()).isEqualByComparingTo("200");
        assertThat(s2.stampDeduction()).isEqualByComparingTo("0");
        assertThat(mm.paymentMethod()).isEqualTo("MONTHLY");
        assertThat(mm.stampDeduction()).as("現金で払っていないので引かない").isEqualByComparingTo("0");
        assertThat(mm.headSlipId()).isEqualTo(m.getId());
        // 陽性対照: 日結（現金の行だけ）と同じ印紙
        assertThat(row(first).stampDeduction()).isEqualByComparingTo(f.stampDeduction());
    }

    @Test
    @DisplayName("🔴 対账（伝票側 SLIP_ROOT）も拆单を 1 回の取引に数える: 頭は continuationOfSlipId=null・非頭は頭の id・合計は 5.5 万（A #792 P2）")
    void reconcileQueriesSeeTheSplitBundle() {
        Customer c = customer();
        SlipDTO first = ledgerSlip(c, 30_000, "CASH");
        SlipDTO second = ledgerSlip(c, 25_000, "CASH");
        split(first, second);
        for (var rows : List.of(reconcileMapper.slipRows(TODAY), reconcileMapper.ledgerRows(TODAY))) {
            var head = rows.stream().filter(r -> first.getId().equals(((Number) r.get("slipId")).longValue())).findFirst().orElseThrow();
            var tail = rows.stream().filter(r -> second.getId().equals(((Number) r.get("slipId")).longValue())).findFirst().orElseThrow();
            assertThat(head.get("continuationOfSlipId")).as("頭は null").isNull();
            assertThat(((Number) tail.get("continuationOfSlipId")).longValue()).as("非頭は頭の id").isEqualTo(first.getId());
            assertThat(new BigDecimal(head.get("bundleTotal").toString())).isEqualByComparingTo("55000");
            assertThat(new BigDecimal(tail.get("bundleTotal").toString())).isEqualByComparingTo("55000");
        }
    }

    @Test
    @DisplayName("拆单でも合計が 5 万未満なら引かない（2 万＋2 万）")
    void splitBundleUnderThresholdDeductsNothing() {
        Customer c = customer();
        SlipDTO a = ledgerSlip(c, 20_000, "CASH");
        SlipDTO b = ledgerSlip(c, 20_000, "CASH");
        split(a, b);
        assertThat(row(a).stampDeduction()).isEqualByComparingTo("0");
        assertThat(row(b).stampDeduction()).isEqualByComparingTo("0");
        assertThat(row(a).bundleTotal()).isEqualByComparingTo("40000");
    }

    @Test
    @DisplayName("拆单の最初の 1 枚が作廃なら、次に保存した 1 枚が頭（開単頁の stampCarrierSlipId と同じ）")
    void splitBundleCarrierMovesWhenFirstIsVoided() {
        Customer c = customer();
        SlipDTO voided = printedSlip(c, 10_000, "CASH");
        SlipDTO a = ledgerSlip(c, 30_000, "CASH");
        SlipDTO b = ledgerSlip(c, 30_000, "CASH");
        split(voided, a, b);
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided.getId());
        assertThat(row(a).stampDeduction()).isEqualByComparingTo("200");
        assertThat(row(b).stampDeduction()).isEqualByComparingTo("0");
        assertThat(row(a).bundleTotal()).as("作廃は合計に入れない").isEqualByComparingTo("60000");
    }

    @Test
    @DisplayName("束（続き伝票）: 4 万＋4 万＝8 万は束に 1 回だけ、1 枚目の行に ¥200。2 枚目は 0")
    void bundleDeductsOnceOnHeadRow() {
        Customer c = customer();
        SlipDTO head = ledgerSlip(c, 40_000, "CASH");
        SlipDTO tail = ledgerSlip(c, 40_000, "CASH");
        jdbc.update("UPDATE slips SET continuation_of_slip_id = ? WHERE id = ?", head.getId(), tail.getId());
        CashSpentService.Row h = row(head);
        CashSpentService.Row t = row(tail);
        assertThat(h.bundleTotal()).isEqualByComparingTo("80000");
        assertThat(h.bundleSize()).isEqualTo(2);
        assertThat(h.stampDeduction()).isEqualByComparingTo("200");
        assertThat(h.amount()).isEqualByComparingTo("39800");
        assertThat(t.stampDeduction()).as("2 枚目には載せない").isEqualByComparingTo("0");
        assertThat(t.amount()).isEqualByComparingTo("40000");
        assertThat(t.headSlipId()).isEqualTo(head.getId());
    }

    @Test
    @DisplayName("7 行の続き（2 万×3 枚＝6 万）: 束に ¥200 を 1 回だけ。各枚に掛けない")
    void threeSlipBundleDeductsExactlyOnce() {
        Customer c = customer();
        SlipDTO head = ledgerSlip(c, 20_000, "CASH");
        SlipDTO t1 = ledgerSlip(c, 20_000, "CASH");
        SlipDTO t2 = ledgerSlip(c, 20_000, "CASH");
        jdbc.update("UPDATE slips SET continuation_of_slip_id = ? WHERE id IN (?, ?)", head.getId(), t1.getId(), t2.getId());
        assertThat(row(head).stampDeduction()).isEqualByComparingTo("200");
        assertThat(row(t1).stampDeduction()).isEqualByComparingTo("0");
        assertThat(row(t2).stampDeduction()).isEqualByComparingTo("0");
        BigDecimal sum = BigDecimal.ZERO;
        for (SlipDTO s : java.util.List.of(head, t1, t2)) sum = sum.add(row(s).stampDeduction());
        assertThat(sum).isEqualByComparingTo("200");
    }

    @Test
    @DisplayName("束が別の日に記入された: 控除は 1 枚目の記入日に 1 回だけ。続きの日には出ない")
    void bundleAcrossDaysDeductsOnceOnTheHeadsDay() {
        Customer c = customer();
        SlipDTO head = ledgerSlip(c, 40_000, "CASH");
        SlipDTO tail = ledgerSlip(c, 40_000, "CASH");
        jdbc.update("UPDATE slips SET continuation_of_slip_id = ? WHERE id = ?", head.getId(), tail.getId());
        LocalDate yesterday = TODAY.minusDays(40 + SEQ.incrementAndGet());
        jdbc.update("UPDATE cash_ledger_entries SET entry_date = ? WHERE slip_id = ?", yesterday, tail.getId());
        CashSpentService.Row h = rowOn(TODAY, head);
        CashSpentService.Row t = rowOn(yesterday, tail);
        assertThat(h.stampDeduction()).isEqualByComparingTo("200");
        assertThat(t.stampDeduction()).as("続きの記入日には引かない").isEqualByComparingTo("0");
        assertThat(t.bundleTotal()).isEqualByComparingTo("80000");
    }

    @Test
    @DisplayName("束の 1 枚目がまだ出納帳に無い日は、2 枚目の行から印紙を引かない（1 枚目の記入日に出る）")
    void nothingDeductedWhileHeadIsNotInTheLedger() {
        Customer c = customer();
        SlipDTO head = printedSlip(c, 40_000, "CASH"); // 印刷済み・未記入
        SlipDTO tail = ledgerSlip(c, 40_000, "CASH");
        jdbc.update("UPDATE slips SET continuation_of_slip_id = ? WHERE id = ?", head.getId(), tail.getId());
        CashSpentService.Row t = row(tail);
        assertThat(row(head)).isNull();
        assertThat(t.stampDeduction()).isEqualByComparingTo("0");
        assertThat(t.amount()).isEqualByComparingTo("40000");
    }

    @Test
    @DisplayName("束の母数は「非作廃・印刷済以上」: 保存だけの続きは束合計に入らず、印紙は 4 万の束では出ない")
    void unprintedContinuationDoesNotCountTowardsBundle() {
        Customer c = customer();
        SlipDTO head = ledgerSlip(c, 40_000, "CASH");
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("実付額鉄"); item.setGrossWeight(new BigDecimal(40_000)); item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO); item.setUnitPrice(BigDecimal.ONE);
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(TODAY.toString()); req.setCustomerId(c.getId()); req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo()); req.setOperatorName("実付額テスト"); req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH"); req.setItems(List.of(item));
        SlipDTO savedOnly = slipService.create(req); // SAVED のまま
        jdbc.update("UPDATE slips SET continuation_of_slip_id = ? WHERE id = ?", head.getId(), savedOnly.getId());
        CashSpentService.Row h = row(head);
        assertThat(h.bundleTotal()).isEqualByComparingTo("40000");
        assertThat(h.stampDeduction()).isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("月結は現金の行に入らない／合計は 総額−印紙＝実付額 で、行の合計と一致する")
    void nonCashIsExcludedAndTotalsMatchRows() {
        Customer cash = customer();
        Customer monthly = customer();
        monthly.setDefaultPaymentMethod("MONTHLY");
        customerMapper.updateById(monthly);
        CashSpentService.Totals before = spent.totals(TODAY, TODAY);
        SlipDTO a = ledgerSlip(cash, 70_000, "CASH");
        SlipDTO m = ledgerSlip(monthly, 90_000, "MONTHLY");
        assertThat(row(m)).as("月結は現金の行に出ない").isNull();
        CashSpentService.Totals after = spent.totals(TODAY, TODAY);
        assertThat(after.gross().subtract(before.gross())).isEqualByComparingTo("70000");
        assertThat(after.stampDeduction().subtract(before.stampDeduction())).isEqualByComparingTo("200");
        assertThat(after.net().subtract(before.net())).isEqualByComparingTo("69800");
        BigDecimal rowsNet = spent.rows(TODAY, TODAY).stream().map(CashSpentService.Row::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(after.net()).as("合計は行の実付額の和").isEqualByComparingTo(rowsNet);
        assertThat(row(a).amount()).isEqualByComparingTo("69800");
    }

    /** amounts の順に現金仕入を記入し、2 枚目以降を 1 枚目の続きにして返す（1 枚目が束の先頭） */
    private List<SlipDTO> cashBundle(Customer c, int... amounts) {
        List<SlipDTO> out = new java.util.ArrayList<>();
        for (int a : amounts) out.add(ledgerSlip(c, a, "CASH"));
        for (int k = 1; k < out.size(); k++) {
            jdbc.update("UPDATE slips SET continuation_of_slip_id = ? WHERE id = ?", out.get(0).getId(), out.get(k).getId());
        }
        return out;
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "[{index}] {0} → 束に印紙 {1} 回（先頭の行に ¥200×{1}、続きは 0）")
    @org.junit.jupiter.params.provider.CsvSource(delimiter = ';', value = {
            "30000,30000 ; 1",           // 3 万＋3 万＝6 万
            "100000,100000 ; 1",         // 10 万＋10 万。各枚に掛けない
            "60000,20000 ; 1",           // 先頭が超過・続きが未満
            "20000,60000 ; 1",           // 先頭が未満・続きが超過（先頭の行に付く）
            "20000,20000 ; 0",           // 合計 4 万は不要
            "49995,5 ; 1",               // ちょうど 5 万は課税（金額は 5 円単位に切り捨てられる）
            "25000,24995 ; 0"            // 合計 49,995 は課税されない
    })
    @DisplayName("日結の印紙: 同一客の一束は合計で判定し、先頭の行にだけ ¥200 を 1 回（大王 10-11 の 4 例＋境界）")
    void bundleStampByTotal(String amountsCsv, int times) {
        int[] amounts = java.util.Arrays.stream(amountsCsv.split(",")).mapToInt(x -> Integer.parseInt(x.trim())).toArray();
        List<SlipDTO> slips = cashBundle(customer(), amounts);
        BigDecimal sumDeduction = BigDecimal.ZERO;
        for (int k = 0; k < slips.size(); k++) {
            CashSpentService.Row r = row(slips.get(k));
            assertThat(r.stampDeduction()).as("slip %d の印紙", k)
                    .isEqualByComparingTo(k == 0 && times > 0 ? "200" : "0");
            assertThat(r.amount()).isEqualByComparingTo(
                    new BigDecimal(amounts[k]).subtract(r.stampDeduction()));
            sumDeduction = sumDeduction.add(r.stampDeduction());
        }
        assertThat(sumDeduction).isEqualByComparingTo(String.valueOf(200 * times));
    }

    @Test
    @DisplayName("作廃した続き伝票は束の合計に入らない（3 万＋作廃の 3 万＝3 万 → 印紙なし）")
    void voidedContinuationDoesNotCountTowardsBundle() {
        Customer c = customer();
        List<SlipDTO> slips = cashBundle(c, 30_000, 30_000);
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", slips.get(1).getId());
        CashSpentService.Row head = row(slips.get(0));
        assertThat(head.bundleTotal()).isEqualByComparingTo("30000");
        assertThat(head.stampDeduction()).isEqualByComparingTo("0");
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "[{index}] 別伝票 {0} → 疑似同一取引の印 {1}")
    @org.junit.jupiter.params.provider.CsvSource(delimiter = ';', value = {
            "30000,30000 ; true",        // 3 万＋3 万を別々に開いた: 印紙 0 回だが 1 回取引なら 1 回
            "100000,100000 ; true",      // 10 万＋10 万を別々: 印紙 2 回だが 1 回取引なら 1 回
            "60000,20000 ; false",       // 印紙はどちらにせよ 1 回 → 確認不要
            "20000,20000 ; false"        // 合計 4 万は印紙なし
    })
    @DisplayName("同じ客の同じ日に、続きで連ねていない現金伝票が複数: 取引が 1 回なら印紙の回数が変わるときだけ「疑似同一取引」の印（金額は動かさない）")
    void separateSlipsSameCustomerSameDay(String amountsCsv, boolean suspected) {
        int[] amounts = java.util.Arrays.stream(amountsCsv.split(",")).mapToInt(x -> Integer.parseInt(x.trim())).toArray();
        Customer c = customer();
        List<SlipDTO> slips = new java.util.ArrayList<>();
        for (int a : amounts) slips.add(ledgerSlip(c, a, "CASH")); // 続きにしない
        BigDecimal deductionBefore = BigDecimal.ZERO;
        for (SlipDTO sl : slips) {
            CashSpentService.Row r = row(sl);
            assertThat(r.suspectedSameTransaction()).as("slip %s", sl.getSlipNo()).isEqualTo(suspected);
            if (suspected) {
                assertThat(r.sameCustomerDayBundles()).isEqualTo(amounts.length);
                assertThat(r.sameCustomerDayTotal()).isEqualByComparingTo(String.valueOf(java.util.Arrays.stream(amounts).sum()));
            }
            deductionBefore = deductionBefore.add(r.stampDeduction());
        }
        // 印は表示だけ: 印紙の額は束ごとの判定のまま
        long expectedDeductions = java.util.Arrays.stream(amounts).filter(a -> a >= 50_000).count();
        assertThat(deductionBefore).isEqualByComparingTo(String.valueOf(200 * expectedDeductions));
    }

    @Test
    @DisplayName("疑似同一取引の印を付けない場合: 続きで連ねた束（1 束）／別の客／月結")
    void noSuspectForBundleDifferentCustomerOrNonCash() {
        Customer c = customer();
        List<SlipDTO> bundle = cashBundle(c, 30_000, 30_000); // 1 束＝正式な 1 回取引
        assertThat(row(bundle.get(0)).suspectedSameTransaction()).isFalse();
        assertThat(row(bundle.get(1)).suspectedSameTransaction()).isFalse();
        SlipDTO a = ledgerSlip(customer(), 30_000, "CASH");
        SlipDTO b = ledgerSlip(customer(), 30_000, "CASH"); // 別の客
        assertThat(row(a).suspectedSameTransaction()).isFalse();
        assertThat(row(b).suspectedSameTransaction()).isFalse();
        Customer m = customer();
        m.setDefaultPaymentMethod("MONTHLY");
        customerMapper.updateById(m);
        ledgerSlip(m, 30_000, "MONTHLY");
        SlipDTO cash = ledgerSlip(m, 30_000, "CASH"); // 同じ客でも片方は月結 → 現金は 1 件だけ
        assertThat(row(cash).suspectedSameTransaction()).isFalse();
    }
}
