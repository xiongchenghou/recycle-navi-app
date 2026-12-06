package com.scrapmetalrecycling.mapper;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 日報「気をつける所」の「Slack カードが送れた枚数」は、印刷し直した伝票の版ごとのキー
 * （{@code SLIP_CREATED:<id>:P<n>}・2026-10-19 訂正カード）も同じ伝票の通知として数える（A 査読）。
 * SQL は Mapper の注釈から取り出して実 PostgreSQL へ流すので、Mapper を直せばこのテストも新しい SQL を見る。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("日報 attention: 版ごとのカードキーも「通知済み」に数える・別伝票や訂正カードは数えない")
class DailyReportAttentionNotifiedIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("attention_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private static final LocalDateTime DAY = LocalDateTime.of(2026, 10, 19, 0, 0);

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    private static long slip(int no) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,customer_name,status,slip_type,total_amount,tax_amount,"
                + "total_net_weight,transaction_date,is_test) VALUES (?, '架空', 'PRINTED', 'PURCHASE', 1000, 91, 1, ?, false) "
                + "RETURNING id", Long.class, no, Timestamp.valueOf(DAY.plusHours(10)));
    }

    private static void delivery(String key, String type, String status) {
        jdbc.update("INSERT INTO notification_deliveries(event_key,event_type,channel,body,status) VALUES (?,?, 'SLACK','x',?)",
                key, type, status);
    }

    @Test
    void reprintedCardCounts() {
        long first = slip(990001);       // 初回のカード
        long reprinted = slip(990002);   // 印刷取消→印刷し直し：P1 だけ届いた
        long failed = slip(990003);      // P1 は FAILED・訂正カードだけ届いた → 数えない
        long prefix = slip(990004);      // id の前方一致（990004 の id が 1 なら 10 のキー）で拾わない
        delivery("SLIP_CREATED:" + first, "SLIP_CREATED", "SENT");
        delivery("SLIP_CREATED:" + reprinted + ":P1", "SLIP_CREATED", "SENT");
        delivery("SLIP_CREATED:" + failed + ":P1", "SLIP_CREATED", "FAILED");
        delivery("SLIP_CORRECTION:CANCEL_PRINT:" + failed + ":0", "SLIP_CORRECTION", "SENT");
        delivery("SLIP_CREATED:" + prefix + "0", "SLIP_CREATED", "SENT");
        delivery("SLIP_CREATED:" + prefix + "0:P1", "SLIP_CREATED", "SENT");

        String sql = Arrays.stream(DailyReportMapper.class.getDeclaredMethods())
                .filter(m -> m.getName().equals("attention")).findFirst()
                .map(m -> String.join(" ", m.getAnnotation(org.apache.ibatis.annotations.Select.class).value()))
                .orElseThrow().replaceAll("#\\{\\w+\\}", "?");
        Map<String, Object> r = jdbc.queryForMap(sql, Timestamp.valueOf(DAY), Timestamp.valueOf(DAY.plusDays(1)));

        assertThat(((Number) r.get("printed")).intValue()).isEqualTo(4);
        assertThat(((Number) r.get("notified")).intValue()).isEqualTo(2);
    }
}
