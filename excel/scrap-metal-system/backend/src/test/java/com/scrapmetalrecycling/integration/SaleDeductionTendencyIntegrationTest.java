package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SaleDeductionTendencyService;
import com.scrapmetalrecycling.service.SaleDeductionTendencyService.BuyerTendency;
import com.scrapmetalrecycling.service.SaleDeductionTendencyService.ProductTendency;
import com.scrapmetalrecycling.service.SaleDeductionTendencyService.Result;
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
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 売鉄 G「買主の引き方」（裁定 282〔仮番〕）を実 DB で: Excel 台帳（最後の取り込み・COUNTED・帳簿の始まり前）＋
 * 確認済の売り伝票（帳簿の始まりから）を、買主の名前の鍵と品名の鍵で寄せて数える。
 *
 * <p>他の統合テストと DB を共有するので、買主の名前はテストごとに乱数を付け、他の買主の行と混ざらないようにする。
 * 帳簿の始まりは既定の 2026-11-01（{@code app.sales-record.ledger-start}）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 売鉄 G 買主の引き方（実 DB）")
class SaleDeductionTendencyIntegrationTest {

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

    @Autowired SaleDeductionTendencyService service;
    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private static final LocalDate BEFORE = LocalDate.of(2026, 11, 20);

    private Customer buyer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** Excel の取り込みを 1 回（行は status, 日, 会社, 品名, 総, 空, 引）。これが「最後の取り込み」になる */
    private void excelImport(List<Object[]> rows) {
        Long importId = jdbc.queryForObject(
                "INSERT INTO excel_sale_ledger_imports (file_name, file_sha256, counted_rows, excluded_rows, review_rows, counted_amount, imported_by, imported_at) "
                        + "VALUES ('g-test.xlsm', ?, 0, 0, 0, 0, 'test', now()) RETURNING id",
                Long.class, (UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "")).substring(0, 64));
        int r = 1;
        for (Object[] x : rows) {
            jdbc.update("INSERT INTO excel_sale_ledger_rows (import_id, sheet_name, excel_row, status, transaction_date, company_name, product_name, "
                            + "gross_weight, empty_weight, dust_weight, net_weight, amount, year_corrected) VALUES (?, 'S', ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, false)",
                    importId, r++, x[0], x[1], x[2], x[3], x[4], x[5], x[6]);
        }
    }

    private static Object[] row(String status, String date, String company, String product, int gross, int empty, int ded) {
        return new Object[]{status, LocalDate.parse(date), company, product, gross, empty, ded};
    }

    /** 売り伝票（品名, 総, 空, 重量引）を at の日に作る。checked なら確認済の印を付ける */
    private long saleSlip(Customer c, LocalDateTime at, boolean checked, Object[]... items) {
        List<CreateSlipRequest.CreateSlipItemRequest> list = new ArrayList<>();
        for (Object[] x : items) {
            CreateSlipRequest.CreateSlipItemRequest it = new CreateSlipRequest.CreateSlipItemRequest();
            it.setProductName((String) x[0]);
            it.setGrossWeight(new BigDecimal(x[1].toString()));
            it.setEmptyWeight(new BigDecimal(x[2].toString()));
            it.setDustRate(BigDecimal.ZERO);
            it.setWeightDeduction(new BigDecimal(x[3].toString()));
            it.setUnitPrice(new BigDecimal("50"));
            list.add(it);
        }
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now().toString()); // 未来の日は作れないことがあるので、日は後から書く
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType("SALE");
        req.setPaymentMethod("CASH");
        req.setItems(list);
        SlipDTO s = slipService.create(req);
        jdbc.update("UPDATE slips SET status='PRINTED', printed_at=now(), transaction_date=? WHERE id=?", at, s.getId());
        if (checked) jdbc.update("INSERT INTO sale_record_checks (slip_id, checked_at, checked_by) VALUES (?, now(), 'test')", s.getId());
        return s.getId();
    }

    private static ProductTendency only(Result r) {
        assertThat(r.products()).hasSize(1);
        return r.products().get(0);
    }

    @Test
    @DisplayName("Excel: 法人格の書き方が違っても同じ買主・数えた行だけ・帳簿の始まり以降と before 以降は数えない・20% 超は除いて数を返す")
    void excelRowsAreGroupedByBuyerKey() {
        String core = "G傾向" + UUID.randomUUID().toString().substring(0, 6);
        Customer c = buyer("株式会社" + core);
        excelImport(List.of(
                row("COUNTED", "2025-01-10", "(株)" + core, "鉄くず", 3000, 2000, 10),        // 1.0%
                row("COUNTED", "2025-02-10", core + " 株式会社", "鉄 くず", 3000, 1000, 20),   // 1.0%
                row("COUNTED", "2025-03-10", "㈱" + core, "鉄くず", 2000, 1000, 0),             // 0%
                row("COUNTED", "2025-04-10", core, "鉄くず", 2000, 1000, 20),                   // 2.0%
                row("COUNTED", "2025-05-10", core, "鉄くず", 2000, 1000, 500),                  // 50% → 除く
                row("EXCLUDED", "2025-06-10", core, "鉄くず", 2000, 1000, 100),                 // 数えない行
                row("COUNTED", "2026-11-05", core, "鉄くず", 2000, 1000, 100),                  // 帳簿の始まり以降 → システムの側だけ数える
                row("COUNTED", "2025-07-10", core + "工業", "鉄くず", 2000, 1000, 100)));       // 別の会社
        Result r = service.tendency(c.getId(), null, BEFORE, List.of("鉄くず"));
        ProductTendency p = only(r);
        assertThat(r.buyerKnown()).isTrue();
        assertThat(p.name()).isEqualTo("鉄くず");
        assertThat(p.count()).isEqualTo(4);
        assertThat(p.median()).isEqualTo(1.0);
        assertThat(p.max()).isEqualTo(2.0);
        assertThat(p.excluded()).isEqualTo(1);
        assertThat(r.excelRows()).isEqualTo(5);

        // before が早ければ、その日より前だけ
        ProductTendency early = only(service.tendency(c.getId(), null, LocalDate.of(2025, 3, 10), List.of("鉄くず")));
        assertThat(early.count()).isEqualTo(2);
    }

    @Test
    @DisplayName("古い取り込みは読まない（最後の取り込みだけ）")
    void onlyTheLatestImport() {
        String core = "G旧取込" + UUID.randomUUID().toString().substring(0, 6);
        excelImport(List.<Object[]>of(row("COUNTED", "2025-01-10", core, "鉄くず", 3000, 2000, 10)));
        excelImport(List.of());
        Result r = service.tendency(null, core, BEFORE, List.of("鉄くず"));
        assertThat(r.buyerKnown()).isFalse();
        assertThat(only(r).count()).isZero();
    }

    @Test
    @DisplayName("システム: 確認済の売りだけ・未確認・作廃は数えない・「うち」で抜いた公斤は引きにしない・before の日は数えない")
    void confirmedSaleSlipsSinceLedgerStart() {
        excelImport(List.of());
        Customer c = buyer("G確認" + UUID.randomUUID().toString().substring(0, 6) + "商事");
        LocalDateTime d1 = LocalDateTime.of(2026, 11, 3, 10, 0);
        saleSlip(c, d1, true, new Object[]{"鉄くず", 3000, 2000, 10});                     // 1.0%
        saleSlip(c, d1.plusDays(1), true, new Object[]{"鉄くず", 3000, 1000, 0});          // 0%
        saleSlip(c, d1.plusDays(2), false, new Object[]{"鉄くず", 3000, 2000, 900});       // 未確認 → 数えない
        long voided = saleSlip(c, d1.plusDays(3), true, new Object[]{"鉄くず", 3000, 2000, 900});
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=?", voided);
        // 元の行 総 5200・空 3000・重量引 520（うち 500 をダライ粉へ抜いた＋本当の引き 20 → 1700 に 20 ＝ 1.18%）
        long split = saleSlip(c, d1.plusDays(4), true, new Object[]{"鉄くず", 5200, 3000, 520}, new Object[]{"ダライ粉", 500, 0, 5});
        jdbc.update("UPDATE slip_items SET split_of_line_no = 1 WHERE slip_id=? AND line_no=2", split);
        saleSlip(c, BEFORE.atTime(9, 0), true, new Object[]{"鉄くず", 3000, 2000, 500});  // before の日 → 数えない

        Result r = service.tendency(c.getId(), null, BEFORE, List.of("鉄くず", "ダライ粉", "銅"));
        assertThat(r.buyerKnown()).isTrue();
        assertThat(r.systemRows()).isEqualTo(4);
        ProductTendency iron = r.products().get(0);
        assertThat(iron.count()).isEqualTo(3);
        assertThat(iron.median()).isEqualTo(1.0);
        assertThat(iron.max()).isEqualTo(1.18);
        assertThat(r.products().get(1).count()).isEqualTo(1);
        assertThat(r.products().get(1).max()).isEqualTo(1.0);
        assertThat(r.products().get(2)).isEqualTo(new ProductTendency("銅", 0, null, null, 0));
    }

    @Test
    @DisplayName("区切りの字を含む品名は 1 品のまま数える（「銅線,被覆」を「銅線」と混ぜない・全角カンマは半角と同じ品・読点は別の品）")
    void productNamesWithCommasAreOneProduct() {
        String core = "G区切" + UUID.randomUUID().toString().substring(0, 6);
        excelImport(List.<Object[]>of(
                row("COUNTED", "2025-02-01", core, "架空銅線,被覆", 1100, 100, 10),
                row("COUNTED", "2025-02-02", core, "架空銅線，被覆", 1100, 100, 30),
                row("COUNTED", "2025-02-03", core, "架空銅線", 1100, 100, 100),
                row("COUNTED", "2025-02-04", core, "架空銅線、被覆", 1100, 100, 50)));
        Result r = service.tendency(null, core, BEFORE, List.of("架空銅線,被覆", "架空銅線", "架空銅線、被覆", "被覆"));
        assertThat(r.products()).extracting(ProductTendency::name)
                .containsExactly("架空銅線,被覆", "架空銅線", "架空銅線、被覆", "被覆");
        ProductTendency comma = r.products().get(0);
        assertThat(comma.count()).isEqualTo(2);
        assertThat(comma.median()).isEqualTo(2.0);
        assertThat(comma.max()).isEqualTo(3.0);
        assertThat(r.products().get(1).count()).isEqualTo(1);
        assertThat(r.products().get(1).max()).isEqualTo(10.0);
        assertThat(r.products().get(2).count()).isEqualTo(1);
        assertThat(r.products().get(2).max()).isEqualTo(5.0);
        assertThat(r.products().get(3).count()).isZero();
    }

    @Test
    @DisplayName("記録の無い買主は buyerKnown=false（「0 回」と「読めなかった」を混ぜない材料）・買主の分からない問いは断る")
    void unknownBuyer() {
        excelImport(List.of());
        Customer c = buyer("G新規" + UUID.randomUUID().toString().substring(0, 6));
        Result r = service.tendency(c.getId(), null, BEFORE, List.of("鉄くず"));
        assertThat(r.buyerKnown()).isFalse();
        assertThat(only(r).count()).isZero();
        assertThatThrownBy(() -> service.tendency(null, "  ", BEFORE, List.of("鉄くず"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.tendency(c.getId(), null, null, List.of("鉄くず"))).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("K2: 上限は before の 0:00 ちょうどを含まない・下限は帳簿の始まりの 0:00 ちょうどを含む（`<` と `>=`）")
    void systemBoundsAreHalfOpen() {
        excelImport(List.of());
        Customer c = buyer("G境界" + UUID.randomUUID().toString().substring(0, 6) + "商事");
        saleSlip(c, LocalDate.of(2026, 11, 1).atStartOfDay(), true, new Object[]{"鉄くず", 3000, 2000, 10}); // 帳簿の始まり 0:00 → 数える
        saleSlip(c, BEFORE.atStartOfDay(), true, new Object[]{"鉄くず", 3000, 2000, 500});               // before の 0:00 → 数えない
        Result r = service.tendency(c.getId(), null, BEFORE, List.of("鉄くず"));
        assertThat(r.systemRows()).isEqualTo(1);
        assertThat(only(r).max()).isEqualTo(1.0);
    }

    @Test
    @DisplayName("K6: テスト伝票（is_test）は確認済でも数えない")
    void testSlipsAreNotCounted() {
        excelImport(List.of());
        Customer c = buyer("Gテスト" + UUID.randomUUID().toString().substring(0, 6) + "商事");
        saleSlip(c, LocalDateTime.of(2026, 11, 3, 10, 0), true, new Object[]{"鉄くず", 3000, 2000, 10});
        long t = saleSlip(c, LocalDateTime.of(2026, 11, 4, 10, 0), true, new Object[]{"鉄くず", 3000, 2000, 500});
        jdbc.update("UPDATE slips SET is_test = TRUE WHERE id=?", t);
        Result r = service.tendency(c.getId(), null, BEFORE, List.of("鉄くず"));
        assertThat(r.systemRows()).isEqualTo(1);
        assertThat(only(r).max()).isEqualTo(1.0);
    }

    @Test
    @DisplayName("K8: 名前の鍵が空の買主（法人格だけの名前）でも、顧客 id が同じ伝票は数える・名前の鍵が空の他の行とは寄せない")
    void sameCustomerIdIsMatchedWithoutNameKey() {
        // 名前の鍵はシステム側も今の顧客名（COALESCE(c.name, …)）を読むので、ふつうの改名では id でも名前でも当たる。
        // 差が出るのは鍵が空になる名前のときで、そこでは id だけが頼り。
        excelImport(List.<Object[]>of(row("COUNTED", "2025-01-10", "(株)", "鉄くず", 2000, 1000, 100))); // 鍵が空の Excel 行 → 寄せない
        Customer c = buyer("株式会社");
        saleSlip(c, LocalDateTime.of(2026, 11, 3, 10, 0), true, new Object[]{"鉄くず", 3000, 2000, 10});
        Result r = service.tendency(c.getId(), null, BEFORE, List.of("鉄くず"));
        assertThat(r.excelRows()).isZero();
        assertThat(r.systemRows()).isEqualTo(1);
        assertThat(only(r).count()).isEqualTo(1);
        assertThat(service.buyerTops(List.of(c.getId()), BEFORE).get(0).products())
                .extracting(ProductTendency::count).containsExactly(1);
    }

    @Test
    @DisplayName("買主の札: 買主ごとに回数の多い品名 2 つ・字は一番多い書き方・記録の無い買主は buyerKnown=false・聞いた順で返す")
    void buyerTopsPerBuyer() {
        String core = "G札" + UUID.randomUUID().toString().substring(0, 6);
        Customer a = buyer("株式会社" + core);
        Customer none = buyer("G札なし" + UUID.randomUUID().toString().substring(0, 6));
        excelImport(List.of(
                row("COUNTED", "2025-01-10", "(株)" + core, "鉄くず", 2000, 1000, 10),
                row("COUNTED", "2025-01-11", core, "鉄 くず", 2000, 1000, 10),
                row("COUNTED", "2025-01-12", core, "鉄くず", 2000, 1000, 30),
                row("COUNTED", "2025-01-13", core, "アルミ缶", 1000, 0, 60),
                row("COUNTED", "2025-01-14", core, "アルミ缶", 1000, 0, 80),
                row("COUNTED", "2025-01-15", core, "銅", 1000, 0, 10),
                row("COUNTED", "2025-01-16", core, "銅", 1000, 0, 900),   // 除く → 数は 1
                row("COUNTED", "2025-01-17", core, "ステンレス", 1000, 0, 0)));
        saleSlip(a, LocalDateTime.of(2026, 11, 3, 10, 0), true, new Object[]{"鉄くず", 3000, 2000, 10});

        List<BuyerTendency> r = service.buyerTops(List.of(none.getId(), a.getId()), BEFORE);
        assertThat(r).extracting(BuyerTendency::customerId).containsExactly(none.getId(), a.getId());
        assertThat(r.get(0).buyerKnown()).isFalse();
        assertThat(r.get(0).products()).isEmpty();
        BuyerTendency ta = r.get(1);
        assertThat(ta.buyerKnown()).isTrue();
        assertThat(ta.products()).extracting(ProductTendency::name).containsExactly("鉄くず", "アルミ缶");
        assertThat(ta.products().get(0).count()).isEqualTo(4);
        assertThat(ta.products().get(0).median()).isEqualTo(1.0);
        assertThat(ta.products().get(1).median()).isEqualTo(7.0);

        assertThat(service.buyerTops(List.of(), BEFORE)).isEmpty();
        assertThatThrownBy(() -> service.buyerTops(List.of(a.getId()), null)).isInstanceOf(IllegalArgumentException.class);
        List<Long> many = new ArrayList<>();
        for (long i = 1; i <= SaleDeductionTendencyService.MAX_BUYERS + 1; i++) many.add(i);
        assertThatThrownBy(() -> service.buyerTops(many, BEFORE)).isInstanceOf(IllegalArgumentException.class);
    }
}
