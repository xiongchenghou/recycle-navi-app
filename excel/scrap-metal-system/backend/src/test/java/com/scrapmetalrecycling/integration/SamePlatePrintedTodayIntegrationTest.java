package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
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
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 外場タブの黄帯「この車番は今日もう印刷済み」（{@link SlipMapper#findPrintedByPlateBetween}・大王 2026-10-20）を
 * <b>本物の PostgreSQL</b>（Flyway 全移行）で流す。数える伝票と数えない伝票の両方を断言する。
 */
@Testcontainers(disabledWithoutDocker = true)
class SamePlatePrintedTodayIntegrationTest {

    private static final LocalDateTime DAY = LocalDateTime.of(2026, 10, 20, 0, 0);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("same_plate_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private int slipNumber;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("same-plate", new JdbcTransactionFactory(), source));
        configuration.addMapper(SlipMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void open() throws Exception {
        session = factory.openSession(false);
        execute("DELETE FROM slips");
        slipNumber = 970_000;
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @Test
    void countsOnlyTodaysPrintedLiveWebSlipsOfThePlateNewestFirst() throws Exception {
        long morning = slip("1234", DAY.plusHours(9), "PRINTED", DAY.plusHours(9).plusMinutes(5), false, null);
        long noon = slip("1234", DAY.plusHours(12), "LEDGER_CONFIRMED", DAY.plusHours(12).plusMinutes(1), false, null);
        slip("1234", DAY.plusHours(13), "SAVED", null, false, null);                                     // 下書き（未印刷）
        slip("1234", DAY.plusHours(14), "VOID", DAY.plusHours(14), false, null);                         // 作廃
        slip("1234", DAY.plusHours(15), "PRINTED", DAY.plusHours(15), true, null);                       // テストの回
        slip("1234", DAY.plusHours(16), "PRINTED", DAY.plusHours(16), false, noon);                      // 続き伝票の 2 枚目
        slip("1234", DAY.minusHours(1), "PRINTED", DAY.minusHours(1), false, null);                      // 昨日
        slip("1234", DAY.plusDays(1), "PRINTED", DAY.plusDays(1), false, null);                          // 明日
        slip("4321", DAY.plusHours(10), "PRINTED", DAY.plusHours(10), false, null);                      // 別の車番
        long excel = slip("1234", DAY.plusHours(11), "PRINTED", DAY.plusHours(11), false, null);         // Excel（VBA）由来
        execute("INSERT INTO vba_sync_logs(slip_no,status,source) SELECT slip_no,'CREATED','excel-vba' FROM slips WHERE id=?", excel);
        long failedSync = slip("1234", DAY.plusHours(8), "PRINTED", DAY.plusHours(8), false, null);     // 同期に失敗した行しか無い＝Web
        execute("INSERT INTO vba_sync_logs(slip_no,status,source) SELECT slip_no,'FAILED','excel-vba' FROM slips WHERE id=?", failedSync);

        List<Slip> found = session.getMapper(SlipMapper.class).findPrintedByPlateBetween("1234", DAY, DAY.plusDays(1));

        assertThat(found).extracting(Slip::getId).containsExactly(noon, morning, failedSync);
    }

    private long slip(String plate, LocalDateTime at, String status, LocalDateTime printedAt, boolean test, Long continuationOf) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,customer_name,slip_type,status,plate_no,printed_at,"
                        + "total_amount,is_test,total_net_weight,continuation_of_slip_id) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id",
                ++slipNumber, at, "同車番検証客", "PURCHASE", status, plate, printedAt, 1000, test, new java.math.BigDecimal("10.0"), continuationOf);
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
