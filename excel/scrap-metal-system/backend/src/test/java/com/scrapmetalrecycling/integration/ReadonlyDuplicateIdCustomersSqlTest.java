package com.scrapmetalrecycling.integration;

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
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 大王へ渡す只読の一覧（{@code scripts/readonly-duplicate-id-customers-2026-09-29.sql}）が、
 * 今の表の形で走り、同じ人の証件が 2 件の顧客に分かれた組だけを並べることを実 DB で確かめる。
 * 渡してから列名の違いで落ちると、本番の端末で直す羽目になる。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("只読: 証明書が重複した顧客の一覧（実 DB）")
class ReadonlyDuplicateIdCustomersSqlTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("dup_id_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    private long customer(String name, String plate) {
        return jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES (?, ?, now(), now()) RETURNING id", Long.class, plate, name);
    }

    private void front(long customerId, String idName, LocalDate birth, String docNo) {
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, "
                        + "id_name, id_birth_date, doc_type, doc_no, created_at, ocr_status) VALUES (?, 'FRONT', 'image/png', 1, "
                        + "md5(random()::text)||md5(random()::text), '\\x01'::bytea, 'COUNTER', ?, ?, 'DRIVERS_LICENSE', ?, now(), 'DONE')",
                customerId, idName, birth, docNo);
    }

    @Test
    @DisplayName("同じ生年月日＋氏名、または同じ証明書番号の顧客を組で並べる。1 人だけの証明書・別人は出さない")
    void listsOnlySplitPeople() throws Exception {
        LocalDate birth = LocalDate.of(1980, 1, 1);
        long a = customer("架空三島", "1983");
        long b = customer("架空三島 貴志", "1983");
        front(a, "架空三島 貴志", birth, "111111111111");
        front(b, "架空三島　貴志", birth, null);
        long c = customer("架空番号 一郎", "2000");
        long d = customer("架空番号 一郎（旧）", "2000");
        front(c, "架空番号 一郎", LocalDate.of(1970, 1, 1), "222222222222");
        front(d, "架空番号 イチロウ", LocalDate.of(1970, 1, 2), "222222222222");
        long alone = customer("架空単独", "3000");
        front(alone, "架空単独", birth, "333333333333");

        String sql = Files.readString(Path.of("../scripts/readonly-duplicate-id-customers-2026-09-29.sql"), StandardCharsets.UTF_8);
        String select = sql.substring(sql.indexOf("WITH docs AS"), sql.lastIndexOf(";", sql.indexOf("ROLLBACK;") - 1));
        assertThat(sql).contains("BEGIN READ ONLY;").contains("ROLLBACK;");

        List<Map<String, Object>> rows = jdbc.queryForList(select);
        assertThat(rows).extracting(r -> ((Number) r.get("顧客番号")).longValue()).containsExactly(a, b, c, d);
        assertThat(rows).extracting(r -> ((Number) r.get("組")).intValue()).containsExactly(1, 1, 2, 2);
    }
}
