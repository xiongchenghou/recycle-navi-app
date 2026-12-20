package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.entity.PriceHistory;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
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
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Slack カードの店頭価格（裁定 366 ⑦）で使う「伝票の後で最初に価格が動いた行」の 2 本を<b>実 DB</b>で。
 * 守ること: 伝票より前の変更は拾わない・名称変更など値の動かない行を飛ばす・買値と売値の行を混ぜない・最初の 1 行を返す。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("伝票の時点の店頭価格（実 DB）")
class ShopPriceAsOfIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("shop_price_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private PriceHistoryMapper history;
    private long productId;
    static final LocalDateTime TX = LocalDateTime.of(2026, 10, 20, 10, 15);

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration config = new MybatisConfiguration();
        config.setMapUnderscoreToCamelCase(true);
        config.setEnvironment(new Environment("shop-price", new JdbcTransactionFactory(), source));
        config.addMapper(PriceHistoryMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(config);
    }

    @BeforeEach
    void fixture() throws Exception {
        session = factory.openSession(false);
        history = session.getMapper(PriceHistoryMapper.class);
        try (PreparedStatement st = session.getConnection().prepareStatement(
                "INSERT INTO products(name,unit_price,category) VALUES ('架空 店頭品',1300,'架空分類') RETURNING id");
             ResultSet rs = st.executeQuery()) {
            rs.next();
            productId = rs.getLong(1);
        }
        insert(1000, 1100, null, null, TX.minusHours(2), "MANUAL");        // 伝票より前 → 拾わない
        insert(1100, 1100, null, null, TX.plusMinutes(10), "RENAME");      // 値が動かない → 飛ばす
        insert(1100, 1100, null, null, TX.plusMinutes(20), "SALE_PRICE");  // 読めない旧い売値行 → 飛ばす
        insert(1100, 1100, null, 1250, TX.plusMinutes(30), "SALE_PRICE");  // 最初の売値の変更（旧 null＝未設定）
        insert(1100, 1200, null, null, TX.plusHours(1), "MANUAL");         // 最初の買値の変更 → 旧 1100
        insert(1200, 1300, null, null, TX.plusHours(2), "MANUAL");
    }

    @AfterEach
    void rollback() {
        session.rollback(true);
        session.close();
    }

    @Test
    @DisplayName("買値: 伝票の後で最初に値が動いた MANUAL 行（旧 1,100）を返す")
    void buy() {
        PriceHistory h = history.findFirstBuyPriceChangeAfter(productId, TX);
        assertThat(h.getOldPrice()).isEqualByComparingTo(new BigDecimal("1100"));
        assertThat(h.getNewPrice()).isEqualByComparingTo(new BigDecimal("1200"));
        assertThat(history.findFirstBuyPriceChangeAfter(productId, TX.plusHours(3))).isNull();
    }

    @Test
    @DisplayName("売値: 読めない旧い行を飛ばし、最初の SALE_PRICE 行（旧 null＝未設定）を返す")
    void sell() {
        PriceHistory h = history.findFirstSalePriceChangeAfter(productId, TX);
        assertThat(h.getOldSalePrice()).isNull();
        assertThat(h.getNewSalePrice()).isEqualByComparingTo(new BigDecimal("1250"));
        assertThat(history.findFirstSalePriceChangeAfter(productId, TX.plusMinutes(30))).isNull();
    }

    private void insert(int oldPrice, int newPrice, Integer oldSale, Integer newSale, LocalDateTime at, String type) throws Exception {
        try (PreparedStatement st = session.getConnection().prepareStatement(
                "INSERT INTO price_history(product_id, product_name, old_price, new_price, old_sale_price, new_sale_price, change_type, created_at) "
                        + "VALUES (?, '架空 店頭品', ?, ?, ?, ?, ?, ?)")) {
            st.setLong(1, productId);
            st.setInt(2, oldPrice);
            st.setInt(3, newPrice);
            st.setObject(4, oldSale);
            st.setObject(5, newSale);
            st.setString(6, type);
            st.setObject(7, at);
            st.executeUpdate();
        }
    }
}
