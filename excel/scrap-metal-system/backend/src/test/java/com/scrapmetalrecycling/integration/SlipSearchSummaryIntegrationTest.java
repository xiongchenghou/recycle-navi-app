package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.dto.SlipSearchCriteria;
import com.scrapmetalrecycling.dto.SlipSearchSummaryDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.SlipSearchConditions;
import com.scrapmetalrecycling.service.SlipSearchSummaryService;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.LocalDateTime;
import java.util.List;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 取引履歴の期間集計（{@link SlipSearchSummaryService}）の<b>不変式</b>。
 * (1) 同じ条件で、集計の件数・金額は「一覧を全部めくった合計」と等しい（一覧の行は Java 側で独立に数える）。
 * (2) 絶対値: 手計算した期待値と一致する（共有の条件構造器を通る限り、条件の取りこぼしは一覧と集計で
 *     一緒に壊れて比較では見えない。だから絶対値の断言も置く）。
 * 境界: テスト伝票・作廃・下書き・計上前の販売・NULL 状態の旧伝票・全角空白や空の単位・明細なし。
 */
@Testcontainers(disabledWithoutDocker = true)
class SlipSearchSummaryIntegrationTest {

    private static final LocalDateTime AT = LocalDateTime.of(2026, 10, 1, 10, 0);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("slip_summary_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private SlipSearchSummaryService service;
    private int slipNumber;
    private int lineNumber;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("slip-summary", new JdbcTransactionFactory(), source));
        configuration.addMapper(SlipMapper.class);
        configuration.addMapper(CustomerMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void fixture() throws Exception {
        session = factory.openSession(false);
        service = new SlipSearchSummaryService(session.getMapper(SlipMapper.class), session.getMapper(CustomerMapper.class));
        execute("DELETE FROM slips");
        slipNumber = 980_000;
        lineNumber = 0;

        // 仕入 印刷済み ¥10,000 現金: kg 10・空の単位 2(=kg)・全角空白の単位 3(=kg)・本 4・タイヤ空単位 5(=本)
        long a = slip("PURCHASE", "PRINTED", "CASH", 10_000, "佐藤", false, null);
        item(a, "銅線", "kg", "10");
        item(a, "鉄", null, "2");
        item(a, "鉄", "　", "3");
        item(a, "モーター", "本", "4");
        item(a, "ダンプタイヤ", "", "5");
        // 仕入 記帳済み ¥5,000 月結
        long b = slip("PURCHASE", "LEDGER_CONFIRMED", "MONTHLY", 5_000, "佐藤", false, null);
        item(b, "鉄", "kg", "20");
        // 仕入 下書き ¥700（金額・正味に数えない）
        long c = slip("PURCHASE", "SAVED", "CASH", 700, "山田", false, null);
        item(c, "鉄", "kg", "99");
        // 仕入 作廃 ¥300
        long d = slip("PURCHASE", "VOID", "CASH", 300, "山田", false, null);
        item(d, "鉄", "kg", "98");
        // 旧データ: status NULL（下書き扱い）
        long e = slip("PURCHASE", null, "CASH", 100, null, false, null);
        item(e, "鉄", "kg", "97");
        // 販売 計上済み ¥50,000: kg 30・本 6
        long f = slip("SALE", "PRINTED", "CASH", 50_000, "佐藤", false, AT);
        item(f, "銅線", "kg", "30");
        item(f, "タイヤ", "本", "6");
        // 販売 未計上 ¥20,000（金額に数えない・未計上に数える）
        long g = slip("SALE", "PRINTED", "CASH", 20_000, "山田", false, null);
        item(g, "鉄", "kg", "96");
        // テスト伝票 ¥7,000（既定では集計から除く）
        long h = slip("PURCHASE", "PRINTED", "CASH", 7_000, "佐藤", true, null);
        item(h, "鉄", "kg", "95");
        // 明細なし ¥4,000 振込（正味 5kg があるのに行が無い）
        slip("PURCHASE", "PRINTED", "TRANSFER", 4_000, "山田", false, null, "5.0");
        // 期間外
        long k = slip("PURCHASE", "PRINTED", "CASH", 123_456, "佐藤", false, null);
        execute("UPDATE slips SET transaction_date = ? WHERE id = ?", AT.minusDays(40), k);
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @Test
    void absoluteValuesWithDefaultsThatLeaveTestSlipsOut() {
        SlipSearchSummaryDTO s = service.summarize(criteria(c -> { }));

        // 件数: テスト伝票を除く 8 枚（期間外は期間で除かれる）
        assertThat(s.total()).isEqualTo(8);
        assertThat(s.voidCount()).isEqualTo(1);
        assertThat(s.testCount()).isZero();
        // 仕入: 10,000 + 5,000 + 4,000（明細なし）。下書き 700 と作廃 300 と NULL 状態 100 は金額に入れない
        assertThat(s.purchase().count()).isEqualTo(3);
        assertThat(s.purchase().amount()).isEqualByComparingTo("19000");
        assertThat(s.purchase().savedCount()).isEqualTo(2);              // 下書き + NULL 状態
        assertThat(s.purchase().savedAmount()).isEqualByComparingTo("800");
        // 正味: 銅線 10 + 鉄 2 + 全角空白の単位 3 = kg 15、鉄 20 → kg 35。本 = 4 + タイヤ 5 = 9
        assertThat(s.purchase().netKg()).isEqualByComparingTo("35");
        assertThat(s.purchase().netHon()).isEqualByComparingTo("9");
        // 販売
        assertThat(s.sale().count()).isEqualTo(1);
        assertThat(s.sale().amount()).isEqualByComparingTo("50000");
        assertThat(s.sale().unconfirmedCount()).isEqualTo(1);
        assertThat(s.sale().netKg()).isEqualByComparingTo("30");
        assertThat(s.sale().netHon()).isEqualByComparingTo("6");
        assertThat(s.otherUnitRows()).isZero();
        // 状態: 下書き 2（本物 + NULL）、印刷済み 4、記帳済み 1、作廃 1
        assertThat(s.status()).containsEntry("SAVED", 2L).containsEntry("PRINTED", 4L)
                .containsEntry("LEDGER_CONFIRMED", 1L).containsEntry("VOID", 1L);
        // 支払は金額に数える伝票だけ: 現金 = 仕入 10,000 + 販売 50,000、月結 5,000、振込 4,000
        assertThat(s.payment().get("CASH").count()).isEqualTo(2);
        assertThat(s.payment().get("CASH").amount()).isEqualByComparingTo("60000");
        assertThat(s.payment().get("MONTHLY").amount()).isEqualByComparingTo("5000");
        assertThat(s.payment().get("TRANSFER").amount()).isEqualByComparingTo("4000");
        assertThat(s.payment().get("PAY_LATER").count()).isZero();
        assertThat(s.missingDetailSlips()).isEqualTo(1);
        assertThat(s.firstVisitCount()).as("このデータの伝票は顧客に結びついていない").isZero();
        // 本人確認（仕入・金額に数える 3 枚）: 台帳の行が無いので 3 枚とも「不明」。販売は数えない
        assertThat(s.idEvidence()).containsOnlyKeys("THIS_SLIP", "REUSED", "ON_FILE", "NONE", "CORP_QUICK", "EXCEL", "UNKNOWN");
        assertThat(s.idEvidence().get("UNKNOWN")).isEqualTo(3);
        assertThat(s.idEvidence().values().stream().mapToLong(Long::longValue).sum())
                .as("7 態の合計 = 仕入の件数").isEqualTo(s.purchase().count());
        // 受付を通していない仕入（金額に数える 3 枚はどれも受付なし）
        assertThat(s.noReception()).isEqualTo(3);
        assertThat(s.operators().get(0).name()).as("山田 4 枚 > 佐藤 3 枚").isEqualTo("山田");
        assertThat(s.operators().get(0).count()).isEqualTo(4);
    }

    @Test
    void includingTestSlipsOnlyWhenAskedAndTheyAreCountedAsTestRows() {
        SlipSearchSummaryDTO s = service.summarize(criteria(c -> c.setExcludeTest(false)));
        assertThat(s.total()).isEqualTo(9);
        assertThat(s.testCount()).isEqualTo(1);
        assertThat(s.purchase().amount()).as("テスト伝票の ¥7,000 も印刷済みなので金額に入る").isEqualByComparingTo("26000");
    }

    @Test
    void summaryEqualsTheSumOfEveryRowOfTheListForTheSameConditions() {
        List<Consumer<SlipSearchCriteria>> conditions = List.of(
                c -> { },
                c -> c.setExcludeTest(false),
                c -> c.setOperator("佐藤"),
                c -> c.setSlipType("SALE"),
                c -> c.setSlipType("PURCHASE"),
                c -> c.setStatus("SAVED"),
                c -> c.setStatus("COMPLETED"),
                c -> c.setPaymentMethod("CASH"),
                c -> { c.setAmountMin(4_000L); c.setAmountMax(20_000L); },
                c -> c.setItemName("銅"),
                c -> c.setCounted(true),
                c -> c.setHasLedgerPhone(true));
        for (int i = 0; i < conditions.size(); i++) {
            SlipSearchCriteria listCriteria = criteria(conditions.get(i));
            // 一覧側の既定（テストを含む）で行を取り、集計側の既定（除く）に合わせて同じ条件にする
            SlipSearchCriteria forList = criteria(conditions.get(i));
            if (forList.getExcludeTest() == null) forList.setExcludeTest(true);
            List<Slip> rows = session.getMapper(SlipMapper.class)
                    .selectList(SlipSearchConditions.build(forList, session.getMapper(CustomerMapper.class)).wrapper());

            SlipSearchSummaryDTO s = service.summarize(listCriteria);

            long purchaseCount = rows.stream().filter(this::countsInTotals).filter(r -> !isSale(r)).count();
            BigDecimal purchaseAmount = rows.stream().filter(this::countsInTotals).filter(r -> !isSale(r))
                    .map(Slip::getTotalAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
            long saleCount = rows.stream().filter(this::countsInTotals).filter(this::isSale).count();
            BigDecimal saleAmount = rows.stream().filter(this::countsInTotals).filter(this::isSale)
                    .map(Slip::getTotalAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
            long voided = rows.stream().filter(r -> "VOID".equals(r.getStatus())).count();
            long savedPurchases = rows.stream().filter(r -> !isSale(r) && (r.getStatus() == null || "SAVED".equals(r.getStatus()))).count();
            String why = "condition #" + i;
            assertThat(s.total()).as(why + " total").isEqualTo(rows.size());
            assertThat(s.purchase().count()).as(why + " purchase count").isEqualTo(purchaseCount);
            assertThat(s.purchase().amount()).as(why + " purchase amount").isEqualByComparingTo(purchaseAmount);
            assertThat(s.sale().count()).as(why + " sale count").isEqualTo(saleCount);
            assertThat(s.sale().amount()).as(why + " sale amount").isEqualByComparingTo(saleAmount);
            assertThat(s.voidCount()).as(why + " void").isEqualTo(voided);
            assertThat(s.purchase().savedCount()).as(why + " saved purchases").isEqualTo(savedPurchases);
            // 恒等式
            long statusSum = s.status().values().stream().mapToLong(Long::longValue).sum();
            assertThat(statusSum).as(why + " 状態の合計 = 件数").isEqualTo(s.total());
            assertThat(s.total()).as(why + " 内訳の合計 = 件数").isEqualTo(
                    s.purchase().count() + s.purchase().savedCount() + s.sale().count()
                            + s.sale().unconfirmedCount() + s.voidCount()
                            + rows.stream().filter(r -> isSale(r) && r.getSaleConfirmedAt() != null
                            && !"VOID".equals(r.getStatus()) && !countsInTotals(r)).count()
                            + rows.stream().filter(r -> !isSale(r) && !countsInTotals(r)
                            && !"VOID".equals(r.getStatus()) && !(r.getStatus() == null || "SAVED".equals(r.getStatus()))).count());
            long paymentCount = s.payment().values().stream().mapToLong(SlipSearchSummaryDTO.Pay::count).sum();
            assertThat(paymentCount).as(why + " 支払の合計 = 仕入 + 販売").isEqualTo(s.purchase().count() + s.sale().count());
        }
    }

    // ------------------------------------------------------------------ helpers

    private boolean isSale(Slip r) {
        return "SALE".equals(r.getSlipType());
    }

    /** 金額に数える伝票を Java で独立に判定する（SQL の IN_TOTALS とは別実装） */
    private boolean countsInTotals(Slip r) {
        String st = r.getStatus() == null ? "SAVED" : r.getStatus();
        if ("VOID".equals(st)) return false;
        if (isSale(r)) return r.getSaleConfirmedAt() != null;
        return !"SAVED".equals(st);
    }

    private SlipSearchCriteria criteria(Consumer<SlipSearchCriteria> customise) {
        SlipSearchCriteria c = new SlipSearchCriteria();
        c.setDateFrom(AT.minusDays(1));
        c.setDateTo(AT.plusDays(1));
        customise.accept(c);
        return c;
    }

    private long slip(String type, String status, String payment, long total, String operator, boolean test,
                      LocalDateTime confirmedAt) throws Exception {
        return slip(type, status, payment, total, operator, test, confirmedAt, "1.0");
    }

    private long slip(String type, String status, String payment, long total, String operator, boolean test,
                      LocalDateTime confirmedAt, String headerNet) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,customer_name,slip_type,status,payment_method,operator_name,"
                        + "total_amount,is_test,total_net_weight,sale_confirmed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id",
                ++slipNumber, AT, "集計検証客", type, status, payment, operator, total, test, new BigDecimal(headerNet), confirmedAt);
    }

    private void item(long slip, String name, String unit, String net) throws Exception {
        execute("INSERT INTO slip_items(slip_id,line_no,product_name,category,unit,gross_weight,net_weight,unit_price,amount)"
                + " VALUES (?,?,?,?,?,0,?,1,1)", slip, ++lineNumber, name, "分類", unit, new BigDecimal(net));
    }

    private long insertId(String sql, Object... values) throws Exception {
        try (PreparedStatement st = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) st.setObject(i + 1, values[i]);
            try (ResultSet r = st.executeQuery()) {
                r.next();
                session.clearCache();
                return r.getLong(1);
            }
        }
    }

    private void execute(String sql, Object... values) throws Exception {
        try (PreparedStatement st = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) st.setObject(i + 1, values[i]);
            st.executeUpdate();
            session.clearCache();
        }
    }
}
