package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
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
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 商品選択の ▲▼ を「7 日以内の改定だけ」に出す材料（大王 2026-09-26）—— 新しい 2 本の SQL を<b>実 DB</b>で。
 *
 * <p>守りたい 2 点: ① 単価が動いていない行（RENAME・ダスト率だけ）を「改定」と数えない
 * ② 集計の列名（{@code productId}/{@code changedAt}）が Map の鍵としてそのまま返る
 * （別名を引用符で囲まないと PostgreSQL が小文字に畳み、サービス側の {@code row.get("productId")} が
 * null を返して<b>全品目の矢印が黙って消える</b>）。文字列比較の守衛では②は捕まらない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("単価が最後に動いた時刻（実 DB）")
class PriceChangeTimeIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("price_change_time_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private PriceHistoryMapper history;
    private long productId;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration config = new MybatisConfiguration();
        config.setMapUnderscoreToCamelCase(true);
        config.setEnvironment(new Environment("price-change-time", new JdbcTransactionFactory(), source));
        config.addMapper(PriceHistoryMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(config);
    }

    @BeforeEach
    void fixture() throws Exception {
        session = factory.openSession(false);
        history = session.getMapper(PriceHistoryMapper.class);
        try (PreparedStatement st = session.getConnection().prepareStatement(
                "INSERT INTO products(name,unit_price,category) VALUES ('架空 改定品',100,'架空分類') RETURNING id");
             ResultSet rs = st.executeQuery()) {
            rs.next();
            productId = rs.getLong(1);
        }
        // 本物の値動き（09-20）→ その後に単価の動かない行（名称変更・09-25）
        insertHistory(100, 120, LocalDateTime.of(2026, 9, 20, 10, 0), "MANUAL");
        insertHistory(120, 120, LocalDateTime.of(2026, 9, 25, 10, 0), "RENAME");
    }

    @AfterEach
    void rollback() {
        session.rollback(true);   // 自前の JDBC で書いたので MyBatis は dirty を知らない —— 強制しないと巻き戻らない
        session.close();
    }

    @Test
    @DisplayName("一覧用: 単価が動いた最新の時刻だけを返す（名称変更の行は数えない）・鍵は productId / changedAt")
    void listReturnsTheLastRealChange() {
        List<Map<String, Object>> rows = history.findLatestPriceChangeTimes();
        Map<String, Object> mine = rows.stream()
                .filter(r -> r.get("productId") instanceof Number n && n.longValue() == productId)
                .findFirst().orElseThrow(() -> new AssertionError("productId の鍵で引けない: " + rows));
        assertThat(mine.get("changedAt").toString()).startsWith("2026-09-20");
    }

    @Test
    @DisplayName("1 品目用: 同じ口径")
    void singleReturnsTheLastRealChange() {
        assertThat(history.findLatestPriceChangeTime(productId)).isEqualTo(LocalDateTime.of(2026, 9, 20, 10, 0));
    }

    @Test
    @DisplayName("値動きが 1 度も無い品目は null（矢印を出さない側へ倒れる）")
    void noRealChangeIsNull() throws Exception {
        session.getConnection().createStatement().executeUpdate(
                "DELETE FROM price_history WHERE product_id = " + productId + " AND change_type = 'MANUAL'");
        assertThat(history.findLatestPriceChangeTime(productId)).isNull();
    }

    private void insertHistory(int oldPrice, int newPrice, LocalDateTime at, String type) throws Exception {
        try (PreparedStatement st = session.getConnection().prepareStatement(
                "INSERT INTO price_history(product_id, product_name, old_price, new_price, change_type, created_at) "
                        + "VALUES (?, '架空 改定品', ?, ?, ?, ?)")) {
            st.setLong(1, productId);
            st.setInt(2, oldPrice);
            st.setInt(3, newPrice);
            st.setString(4, type);
            st.setObject(5, at);
            st.executeUpdate();
        }
    }
}
