package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.dto.PurchasePeriodSummaryDTO;
import com.scrapmetalrecycling.dto.PurchasePeriodSummaryDTO.PaymentPart;
import com.scrapmetalrecycling.mapper.PurchasePeriodSummaryMapper;
import com.scrapmetalrecycling.service.PurchasePeriodSummaryService.Unit;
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
import java.time.LocalDate;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/** 「月／四半期／年」まとめの SQL を全移行済みの使い捨て PostgreSQL 15 で実行する。各試験はロールバック。 */
@Testcontainers(disabledWithoutDocker = true)
class PurchasePeriodSummaryIntegrationTest {
    private static final LocalDate TODAY = LocalDate.of(2026, 10, 25);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("purchase_period_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private PurchasePeriodSummaryService service;
    private int slipNumber;
    private int plate;
    private int lineNo;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("purchase-period", new JdbcTransactionFactory(), source));
        configuration.addMapper(PurchasePeriodSummaryMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void prepare() throws Exception {
        session = factory.openSession(false);
        execute("DELETE FROM slips");
        slipNumber = 910_000;
        plate = 9_000;
        service = new PurchasePeriodSummaryService(session.getMapper(PurchasePeriodSummaryMapper.class));
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @Test
    void monthToDateCountsOnlyLivePurchasesAndSplitsByPayment() throws Exception {
        long oldCustomer = customer("期間集計・既存客");
        long newCustomer = customer("期間集計・新規客");

        slip(LocalDateTime.of(2026, 9, 5, 10, 0), oldCustomer, null, "CASH", "PURCHASE", "PRINTED", false, "8000");
        long a1 = slip(LocalDateTime.of(2026, 10, 2, 9, 0), oldCustomer, null, "CASH", "PURCHASE", "PRINTED", false, "10000");
        item(a1, "期間集計・鉄", "kg", "100.0", "10000");
        long a2 = slip(LocalDateTime.of(2026, 10, 3, 9, 0), oldCustomer, null, "MONTHLY", "PURCHASE", "PRINTED", false, "20000");
        item(a2, "期間集計・銅", "kg", "20.0", "18000");
        item(a2, "期間集計・タイヤ", null, "4", "2000");
        long b1 = slip(LocalDateTime.of(2026, 10, 10, 9, 0), newCustomer, null, "TRANSFER", "PURCHASE", "CONFIRMED", false, "5000");
        item(b1, "期間集計・鉄", "kg", "50.0", "5000");
        slip(LocalDateTime.of(2026, 10, 11, 9, 0), newCustomer, null, "BANK_TRANSFER", "PURCHASE", "PRINTED", false, "1000");
        long n1 = slip(LocalDateTime.of(2026, 10, 12, 9, 0), null, "期間集計・控え名だけ", "PAY_LATER", "PURCHASE", "PRINTED", false, "3000");
        item(n1, null, null, "0", "3000");
        slip(LocalDateTime.of(2026, 10, 25, 18, 0), oldCustomer, null, "CASH", "PURCHASE", "PRINTED", false, "700");

        // 外すもの: 作廃・未印刷・テスト・販売・明日
        slip(LocalDateTime.of(2026, 10, 4, 9, 0), oldCustomer, null, "CASH", "PURCHASE", "VOID", false, "99999");
        slip(LocalDateTime.of(2026, 10, 5, 9, 0), oldCustomer, null, "CASH", "PURCHASE", "SAVED", false, "99999");
        slip(LocalDateTime.of(2026, 10, 6, 9, 0), oldCustomer, null, "CASH", "PURCHASE", "PRINTED", true, "99999");
        slip(LocalDateTime.of(2026, 10, 7, 9, 0), oldCustomer, null, "CASH", "SALE", "PRINTED", false, "99999");
        slip(LocalDateTime.of(2026, 10, 26, 9, 0), oldCustomer, null, "CASH", "PURCHASE", "PRINTED", false, "99999");

        PurchasePeriodSummaryDTO s = service.summarize(Unit.MONTH, TODAY, TODAY);

        assertThat(s.getTotalAmount()).isEqualByComparingTo("39700");
        assertThat(s.getSlipCount()).isEqualTo(6);
        assertThat(s.getAvgAmountPerSlip()).isEqualByComparingTo("6617");
        assertThat(s.getPayments()).extracting(PaymentPart::getMethod)
                .containsExactly("CASH", "MONTHLY", "TRANSFER", "PAY_LATER");
        assertThat(s.getPayments().get(0).getAmount()).as("今日の夜の伝票まで入る").isEqualByComparingTo("10700");
        assertThat(s.getPayments().get(1).getAmount()).isEqualByComparingTo("20000");
        assertThat(s.getPayments().get(2).getAmount()).as("BANK_TRANSFER は振込へ").isEqualByComparingTo("6000");
        assertThat(s.getPayments().get(2).getSlipCount()).isEqualTo(2);
        assertThat(s.getPayments().get(3).getAmount()).isEqualByComparingTo("3000");

        assertThat(s.getComparison().getTotalAmount()).isEqualByComparingTo("8000");
        assertThat(s.getComparison().getSlipCount()).isEqualTo(1);

        assertThat(s.getBuckets()).hasSize(31);
        assertThat(s.getBuckets().get(1).getAmount()).isEqualByComparingTo("10000");
        assertThat(s.getBuckets().get(1).getCashAmount()).isEqualByComparingTo("10000");
        assertThat(s.getBuckets().get(2).getCashAmount()).isEqualByComparingTo("0");
        assertThat(s.getBuckets().get(24).getAmount()).isEqualByComparingTo("700");
        assertThat(s.getBuckets().get(25).isFuture()).isTrue();

        assertThat(s.getCustomerCount()).isEqualTo(3);
        assertThat(s.getNewCustomerCount()).as("新規客と控え名だけの客").isEqualTo(2);
        assertThat(s.getExistingCustomerCount()).isEqualTo(1);
        assertThat(s.getTopCustomers().get(0).getName()).isEqualTo("期間集計・既存客");
        assertThat(s.getTopCustomers().get(0).getAmount()).isEqualByComparingTo("30700");
        assertThat(s.getTopCustomers().get(0).isNewCustomer()).isFalse();
        assertThat(s.getTopCustomers().get(1).getName()).isEqualTo("期間集計・新規客");
        assertThat(s.getTopCustomers().get(1).isNewCustomer()).isTrue();
        assertThat(s.getTopCustomers().get(2).getCustomerId()).isNull();
        assertThat(s.getTopCustomers().get(2).getName()).isEqualTo("期間集計・控え名だけ");

        assertThat(s.getTopProducts()).extracting(PurchasePeriodSummaryDTO.ProductRow::getName)
                .containsExactly("期間集計・銅", "期間集計・鉄", "期間集計・タイヤ");
        assertThat(s.getTopProducts().get(1).getKgWeight()).isEqualByComparingTo("150.0");
        assertThat(s.getTopProducts().get(2).getKgWeight()).isEqualByComparingTo("0");
        assertThat(s.getTopProducts().get(2).getOtherQuantity()).isEqualByComparingTo("4");
        assertThat(s.getTopProducts().get(2).getOtherUnit()).isEqualTo("本");
        assertThat(s.getOtherProducts().getAmount()).as("品名の無い調整行").isEqualByComparingTo("3000");
        assertThat(s.getProductCount()).isEqualTo(3);
        assertThat(s.getProductsTotal()).isEqualByComparingTo("38000");
        assertThat(s.getKgWeight()).isEqualByComparingTo("170.0");
    }

    @Test
    void yearViewBucketsByMonthAndCustomerFirstSeenLastYearIsExisting() throws Exception {
        long c = customer("期間集計・去年から");
        slip(LocalDateTime.of(2025, 12, 20, 10, 0), c, null, "CASH", "PURCHASE", "PRINTED", false, "1000");
        slip(LocalDateTime.of(2026, 2, 3, 10, 0), c, null, "CASH", "PURCHASE", "PRINTED", false, "2000");
        slip(LocalDateTime.of(2026, 10, 1, 10, 0), c, null, "MONTHLY", "PURCHASE", "PRINTED", false, "3000");

        PurchasePeriodSummaryDTO y = service.summarize(Unit.YEAR, TODAY, TODAY);
        assertThat(y.getTotalAmount()).isEqualByComparingTo("5000");
        assertThat(y.getBuckets()).hasSize(12);
        assertThat(y.getBuckets().get(1).getAmount()).isEqualByComparingTo("2000");
        assertThat(y.getBuckets().get(9).getAmount()).isEqualByComparingTo("3000");
        assertThat(y.getBuckets().get(9).getCashAmount()).isEqualByComparingTo("0");
        assertThat(y.getNewCustomerCount()).isZero();
        assertThat(y.getExistingCustomerCount()).isEqualTo(1);
        assertThat(y.getComparison().getTotalAmount()).isEqualByComparingTo("0");

        PurchasePeriodSummaryDTO q = service.summarize(Unit.QUARTER, LocalDate.of(2026, 2, 1), TODAY);
        assertThat(q.getTo()).isEqualTo("2026-03-31");
        assertThat(q.getBuckets()).hasSize(3);
        assertThat(q.getComparison().getTotalAmount()).isEqualByComparingTo("1000");
    }

    /**
     * 大王 2026-10-26 問答卡「Excel 老档算老客」: Web の伝票が始まる前から主档がある客（Excel 時代の老客）は、
     * Web で初めて伝票を切った期間でも既存。主档の無い控え名だけの客と、伝票が始まってから作った主档は従来どおり。
     */
    @Test
    void customerRecordOlderThanFirstWebSlipIsExistingEvenOnFirstSlip() throws Exception {
        long excelEra = customer("期間集計・Excel 時代の客", LocalDateTime.of(2026, 3, 1, 9, 0));
        long webEra = customer("期間集計・Web から来た客", LocalDateTime.of(2026, 9, 20, 9, 0));
        long other = customer("期間集計・最初の伝票の客", LocalDateTime.of(2026, 3, 1, 9, 0));
        slip(LocalDateTime.of(2026, 8, 29, 10, 0), other, null, "CASH", "PURCHASE", "PRINTED", false, "100");
        slip(LocalDateTime.of(2026, 10, 2, 10, 0), excelEra, null, "CASH", "PURCHASE", "PRINTED", false, "3000");
        slip(LocalDateTime.of(2026, 10, 3, 10, 0), webEra, null, "CASH", "PURCHASE", "PRINTED", false, "2000");
        slip(LocalDateTime.of(2026, 10, 4, 10, 0), null, "期間集計・控え名だけ", "CASH", "PURCHASE", "PRINTED", false, "1000");

        PurchasePeriodSummaryDTO s = service.summarize(Unit.MONTH, TODAY, TODAY);
        assertThat(s.getCustomerCount()).isEqualTo(3);
        assertThat(s.getTopCustomers()).extracting(PurchasePeriodSummaryDTO.CustomerRow::isNewCustomer)
                .as("Excel 時代の客・Web から来た客・控え名だけ").containsExactly(false, true, true);
        assertThat(s.getNewCustomerCount()).isEqualTo(2);
        assertThat(s.getExistingCustomerCount()).isEqualTo(1);
    }

    /**
     * 大王 2026-11-02 問答卡「标出来＋给清单」: 合計に入らない未印刷（SAVED）の仕入伝票を、枚数・金額・一覧で添える。
     * 今日の分はお客様が待っている途中なので数えない。作廃・テスト・販売・期間の外も数えない。合計の口径は変わらない。
     */
    @Test
    void unprintedPurchasesAreListedBesideTheTotalButNotCounted() throws Exception {
        long c = customer("期間集計・未印刷の客");
        slip(LocalDateTime.of(2026, 10, 2, 9, 0), c, null, "CASH", "PURCHASE", "PRINTED", false, "10000");
        long late = slip(LocalDateTime.of(2026, 10, 20, 15, 0), c, null, "CASH", "PURCHASE", "SAVED", false, "4000");
        long early = slip(LocalDateTime.of(2026, 10, 3, 11, 0), c, null, "MONTHLY", "PURCHASE", "SAVED", false, "2500");
        execute("UPDATE slips SET plate_no = '1234' WHERE id = ?", early);
        slip(LocalDateTime.of(2026, 10, 25, 9, 0), c, null, "CASH", "PURCHASE", "SAVED", false, "777");      // 今日
        slip(LocalDateTime.of(2026, 10, 4, 9, 0), c, null, "CASH", "PURCHASE", "VOID", false, "888");
        slip(LocalDateTime.of(2026, 10, 5, 9, 0), c, null, "CASH", "PURCHASE", "SAVED", true, "999");        // テスト
        slip(LocalDateTime.of(2026, 10, 6, 9, 0), c, null, "CASH", "SALE", "SAVED", false, "111");
        slip(LocalDateTime.of(2026, 9, 30, 9, 0), c, null, "CASH", "PURCHASE", "SAVED", false, "222");       // 前月

        PurchasePeriodSummaryDTO s = service.summarize(Unit.MONTH, TODAY, TODAY);
        assertThat(s.getTotalAmount()).as("合計の口径は変わらない").isEqualByComparingTo("10000");
        assertThat(s.getUnprintedSlipCount()).isEqualTo(2);
        assertThat(s.getUnprintedAmount()).isEqualByComparingTo("6500");
        assertThat(s.getUnprintedSlips()).extracting(PurchasePeriodSummaryDTO.UnprintedSlip::getId)
                .as("古い順").containsExactly(early, late);
        PurchasePeriodSummaryDTO.UnprintedSlip first = s.getUnprintedSlips().get(0);
        assertThat(first.getSlipNo()).isNotNull();
        assertThat(first.getDate()).isEqualTo("2026-10-03");
        assertThat(first.getAmount()).isEqualByComparingTo("2500");
        assertThat(first.getPlateNo()).isEqualTo("1234");
        assertThat(first.getPaymentMethod()).isEqualTo("MONTHLY");

        PurchasePeriodSummaryDTO sept = service.summarize(Unit.MONTH, LocalDate.of(2026, 9, 1), TODAY);
        assertThat(sept.getUnprintedSlipCount()).as("終わった月は最終日まで").isEqualTo(1);
        assertThat(sept.getUnprintedAmount()).isEqualByComparingTo("222");

        PurchasePeriodSummaryDTO onlyToday = service.summarize(Unit.MONTH, TODAY, LocalDate.of(2026, 10, 1));
        assertThat(onlyToday.getUnprintedSlipCount()).as("今日が初日なら数えるものは無い").isZero();
        assertThat(onlyToday.getUnprintedSlips()).isEmpty();
    }

    private long customer(String name, LocalDateTime createdAt) throws Exception {
        return insertId("INSERT INTO customers (plate_no, name, created_at, updated_at) VALUES (?,?,?,?) RETURNING id",
                String.valueOf(++plate), name, createdAt, createdAt);
    }

    private long customer(String name) throws Exception {
        return insertId("INSERT INTO customers (plate_no, name, created_at, updated_at) VALUES (?,?,now(),now()) RETURNING id",
                String.valueOf(++plate), name);
    }

    private long slip(LocalDateTime at, Long customerId, String customerName, String payment, String type, String status,
                      boolean test, String amount) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,slip_type,status,total_amount,customer_id,customer_name,"
                        + "payment_method,is_test) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id", ++slipNumber, at, type, status,
                new BigDecimal(amount), customerId, customerName, payment, test);
    }

    private void item(long slip, String name, String unit, String net, String amount) throws Exception {
        execute("INSERT INTO slip_items(slip_id,line_no,product_name,unit,net_weight,amount) VALUES (?,?,?,?,?,?)",
                slip, ++lineNo, name, unit, new BigDecimal(net), new BigDecimal(amount));
    }

    private long insertId(String sql, Object... values) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) statement.setObject(i + 1, values[i]);
            try (ResultSet result = statement.executeQuery()) {
                result.next();
                session.clearCache();
                return result.getLong(1);
            }
        }
    }

    private void execute(String sql, Object... values) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) statement.setObject(i + 1, values[i]);
            statement.executeUpdate();
            session.clearCache();
        }
    }
}
