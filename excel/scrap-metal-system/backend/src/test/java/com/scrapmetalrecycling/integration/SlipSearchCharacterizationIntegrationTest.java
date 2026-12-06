package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.SlipService;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.util.ReflectionTestUtils;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.LocalDateTime;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;

/**
 * {@code SlipService.searchPaged} の<b>今の挙動</b>を実 PostgreSQL で釘付けにする特徴付けテスト。
 *
 * <p>検索条件の組み立てを {@code SlipSearchConditions} へ移す改修（取引履歴の改版）の前に書き、
 * <b>改修前のコードで緑になることを確認した</b>うえで、改修後も一字も変えずに緑でなければならない。
 * 公開の入口（14 引数の {@code searchPaged}）だけを使うので、内部の形が変わっても同じ表を叩ける。
 * 仕組み: 組み上がった wrapper を {@code slipMapper.selectPage} の差し替えで捕まえ、それを実 DB の
 * {@link SlipMapper#selectList} で流して id 集合を比べる（文字列比較では「常に偽の EXISTS」を見逃すため）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
class SlipSearchCharacterizationIntegrationTest {

    private static final LocalDateTime AT = LocalDateTime.of(2026, 10, 1, 10, 0);
    private static final LocalDateTime FROM = AT.minusDays(1);
    private static final LocalDateTime TO = AT.plusDays(1);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("slip_search_char").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private SlipMapper realSlipMapper;
    private SlipMapper capturingSlipMapper;
    private SlipService service;
    private int slipNumber;

    private long oldBuy;        // 仕入・印刷済み・現金・顧客「現名商店」(控えは旧名)・車号 1234・入力者 佐藤太郎
    private long saleCash;      // 販売・計上済み・現金・車号 5678
    private long saleOpen;      // 販売・未計上
    private long monthly;       // 仕入・月結
    private long voided;        // 仕入・作廃
    private long saved;         // 仕入・下書き
    private long legacyNull;    // 仕入・slip_type が NULL（旧データ。payment_method は NOT NULL 列なので現金）
    private long testRow;       // テスト伝票（一覧には出る）
    private long suspect;       // 仕入のまま売り先の顧客
    private long outOfRange;    // 期間外
    private long ledgerConfirmed;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("slip-search-char", new JdbcTransactionFactory(), source));
        configuration.addMapper(SlipMapper.class);
        configuration.addMapper(CustomerMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void fixture() throws Exception {
        session = factory.openSession(false);
        realSlipMapper = session.getMapper(SlipMapper.class);
        capturingSlipMapper = Mockito.mock(SlipMapper.class);
        IPage<Slip> empty = new Page<>(1, 20);
        empty.setRecords(List.of());
        Mockito.when(capturingSlipMapper.selectPage(any(), any())).thenReturn(empty);
        service = Mockito.mock(SlipService.class, Mockito.CALLS_REAL_METHODS);
        ReflectionTestUtils.setField(service, "slipMapper", capturingSlipMapper);
        ReflectionTestUtils.setField(service, "customerMapper", session.getMapper(CustomerMapper.class));

        execute("DELETE FROM slips");
        execute("DELETE FROM customers WHERE name LIKE '特徴付け%'");
        slipNumber = 970_000;

        long renamed = customer("特徴付け現名商店", false, "1234");
        long partner = customer("特徴付け売り先", true, "9999");
        oldBuy = slip("PURCHASE", "PRINTED", "CASH", "特徴付け旧名商店", renamed, "1234", "佐藤太郎", false, null, AT);
        saleCash = slip("SALE", "PRINTED", "CASH", "特徴付け売り先", partner, "5678", "山田花子", false, AT, AT);
        saleOpen = slip("SALE", "PRINTED", "CASH", "特徴付け売り先", partner, "5678", "山田花子", false, null, AT);
        monthly = slip("PURCHASE", "PRINTED", "MONTHLY", "特徴付け月結商店", null, "3333", "佐藤太郎", false, null, AT);
        voided = slip("PURCHASE", "VOID", "CASH", "特徴付け作廃商店", null, "4444", "佐藤太郎", false, null, AT);
        saved = slip("PURCHASE", "SAVED", "CASH", "特徴付け下書き商店", null, "2222", "鈴木一郎", false, null, AT);
        legacyNull = slip(null, "PRINTED", "CASH", "特徴付け旧データ商店", null, "1111", null, false, null, AT);
        testRow = slip("PURCHASE", "PRINTED", "CASH", "特徴付けテスト商店", null, "7777", "佐藤太郎", true, null, AT);
        suspect = slip("PURCHASE", "PRINTED", "CASH", "特徴付け売り先", partner, "9999", "佐藤太郎", false, null, AT);
        outOfRange = slip("PURCHASE", "PRINTED", "CASH", "特徴付け期間外商店", null, "0001", "佐藤太郎", false, null, AT.minusDays(30));
        ledgerConfirmed = slip("PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", "特徴付け記帳商店", null, "6666", "鈴木一郎", false, null, AT);
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @Test
    void periodOnlyReturnsEveryRowInTheWindowIncludingVoidDraftAndTest() throws Exception {
        assertThat(run(null, null, null, null, null, null, null, null)).containsExactlyInAnyOrder(
                oldBuy, saleCash, saleOpen, monthly, voided, saved, legacyNull, testRow, suspect, ledgerConfirmed);
    }

    @Test
    void customerNameFindsTheSnapshotNameAndAlsoTheCurrentNameThroughTheCustomerId() throws Exception {
        assertThat(run("旧名商店", null, null, null, null, null, null, null)).containsExactly(oldBuy);
        assertThat(run("現名商店", null, null, null, null, null, null, null))
                .as("控えは旧名のままでも、今の名前で顧客 id 経由で届く").containsExactly(oldBuy);
        assertThat(run("存在しない名前", null, null, null, null, null, null, null)).isEmpty();
    }

    @Test
    void plateNoIsAnExactMatchOnTheSnapshotPlate() throws Exception {
        assertThat(run(null, "5678", null, null, null, null, null, null)).containsExactlyInAnyOrder(saleCash, saleOpen);
        assertThat(run(null, "567", null, null, null, null, null, null)).isEmpty();
        assertThat(run(null, "1234", null, null, null, null, null, null)).containsExactly(oldBuy);
    }

    @Test
    void slipTypeFilterKeepsLegacyNullRowsInPurchaseAndSuspectNeedsASalesPartner() throws Exception {
        assertThat(run(null, null, null, null, "PURCHASE", null, null, null)).containsExactlyInAnyOrder(
                oldBuy, monthly, voided, saved, legacyNull, testRow, suspect, ledgerConfirmed);
        assertThat(run(null, null, null, null, "SALE", null, null, null)).containsExactlyInAnyOrder(saleCash, saleOpen);
        assertThat(run(null, null, null, null, "SUSPECT", null, null, null))
                .as("売り先の顧客なのに仕入のまま").containsExactly(suspect);
    }

    @Test
    void statusFilterIncludingTheTwoSearchOnlyValues() throws Exception {
        assertThat(run(null, null, null, "PRINTED", null, null, null, null)).containsExactlyInAnyOrder(
                oldBuy, saleCash, saleOpen, monthly, legacyNull, testRow, suspect);
        assertThat(run(null, null, null, "VOID", null, null, null, null)).containsExactly(voided);
        assertThat(run(null, null, null, "SAVED", null, null, null, null)).containsExactly(saved);
        assertThat(run(null, null, null, "COMPLETED", null, null, null, null)).containsExactlyInAnyOrder(
                oldBuy, saleCash, saleOpen, monthly, legacyNull, testRow, suspect, ledgerConfirmed);
        assertThat(run(null, null, null, "SALE_UNCONFIRMED", null, null, null, null)).containsExactly(saleOpen);
    }

    @Test
    void paymentMethodFilterAndUnknownValuesAreRejected() throws Exception {
        assertThat(run(null, null, null, null, null, "CASH", null, null)).containsExactlyInAnyOrder(
                oldBuy, saleCash, saleOpen, voided, saved, legacyNull, testRow, suspect);
        assertThat(run(null, null, null, null, null, "MONTHLY", null, null)).containsExactly(monthly);
        assertThat(run(null, null, null, null, null, "TRANSFER", null, null)).containsExactly(ledgerConfirmed);
        assertThatThrownBy(() -> run(null, null, null, null, null, "BITCOIN", null, null))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void operatorNameIsAPartialMatch() throws Exception {
        assertThat(run(null, null, "佐藤", null, null, null, null, null)).containsExactlyInAnyOrder(
                oldBuy, monthly, voided, testRow, suspect);
        assertThat(run(null, null, "山田花子", null, null, null, null, null)).containsExactlyInAnyOrder(saleCash, saleOpen);
    }

    @Test
    void slipNumberRangeIsInclusive() throws Exception {
        int base = (int) value("SELECT slip_no FROM slips WHERE id=?", oldBuy);
        assertThat(run(null, null, null, null, null, null, base, base)).containsExactly(oldBuy);
        assertThat(run(null, null, null, null, null, null, base + 1, base + 2)).containsExactlyInAnyOrder(saleCash, saleOpen);
    }

    @Test
    void testRowsAreStillListedByDefault() throws Exception {
        assertThat(run(null, null, null, null, null, null, null, null)).contains(testRow);
    }

    @Test
    void combinedFiltersAreAnd() throws Exception {
        assertThat(run(null, null, "佐藤", "PRINTED", "PURCHASE", "CASH", null, null))
                .containsExactlyInAnyOrder(oldBuy, testRow, suspect);
    }

    // ------------------------------------------------------------------ helpers

    private Set<Long> run(String customerName, String plateNo, String operatorName, String status, String slipType,
                          String paymentMethod, Integer slipNoFrom, Integer slipNoTo) throws Exception {
        Mockito.clearInvocations(capturingSlipMapper);
        service.searchPaged(customerName, plateNo, operatorName, status, slipType, paymentMethod,
                slipNoFrom, slipNoTo, FROM, TO, 1, 20, null, null);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<LambdaQueryWrapper<Slip>> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        Mockito.verify(capturingSlipMapper).selectPage(any(), captor.capture());
        Set<Long> out = new LinkedHashSet<>();
        for (Slip s : realSlipMapper.selectList(captor.getValue())) out.add(s.getId());
        return out;
    }

    private long customer(String name, boolean partner, String plate) throws Exception {
        return insertId("INSERT INTO customers(name,is_sales_partner,plate_no) VALUES (?,?,?) RETURNING id", name, partner, plate);
    }

    private long slip(String type, String status, String payment, String customerName, Long customerId, String plate,
                      String operator, boolean test, LocalDateTime confirmedAt, LocalDateTime at) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,slip_type,status,"
                        + "payment_method,operator_name,is_test,sale_confirmed_at,total_amount) VALUES (?,?,?,?,?,?,?,?,?,?,?,1000) RETURNING id",
                ++slipNumber, at, customerId, customerName, plate, type, status, payment, operator, test, confirmedAt);
    }

    private long value(String sql, Object... values) throws Exception {
        return insertId(sql, values);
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
