package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.util.CustomerDeletionAudit;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 顧客を消したら、誰が・いつ・どこから・誰を消したかを残す（大王 2026-10-10 P0 ⑤「删除不禁止但记操作者」・A 案）。
 * 独立合成 PG15（実 SQL）。顧客の行は消えても、控えは外部キーを持たないので残る。
 */
@Testcontainers(disabledWithoutDocker = true)
class CustomerDeletionAuditIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final CustomerDeletionAudit.Actor ADMIN = new CustomerDeletionAudit.Actor(3L, "合成管理者", "192.0.2.10");

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void clean() {
        jdbc.execute("TRUNCATE customers, customer_deletion_audit CASCADE");
    }

    long customer(String name, String plate, String kind) {
        return jdbc.queryForObject("INSERT INTO customers(name, plate_no, customer_kind) VALUES (?,?,?) RETURNING id",
                Long.class, name, plate, kind);
    }

    @Test void theDeletedCustomerIsRememberedWithWhoWhenAndWhere() {
        long id = customer("合成 太郎", "1234", "INDIVIDUAL");

        int written = CustomerDeletionAudit.record(jdbc, id, ADMIN);
        jdbc.update("DELETE FROM customers WHERE id=?", id);

        assertThat(written).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers WHERE id=?", Integer.class, id)).isZero();
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM customer_deletion_audit WHERE customer_id=?", id);
        assertThat(row.get("customer_name")).isEqualTo("合成 太郎");
        assertThat(row.get("plate_no")).isEqualTo("1234");
        assertThat(row.get("customer_kind")).isEqualTo("INDIVIDUAL");
        assertThat(((Number) row.get("operator_id")).longValue()).isEqualTo(3L);
        assertThat(row.get("operator_name")).isEqualTo("合成管理者");
        assertThat(row.get("client_ip")).isEqualTo("192.0.2.10");
        assertThat(row.get("deleted_at")).isNotNull();
    }

    @Test void aCustomerThatDoesNotExistLeavesNoRow() {
        assertThat(CustomerDeletionAudit.record(jdbc, 999_999L, ADMIN)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_deletion_audit", Integer.class)).isZero();
    }

    @Test void theRecordDoesNotDependOnTheCustomerRowSurviving() {
        // 外部キー（ON DELETE CASCADE）が付いていたら、顧客を消した瞬間に控えも消える —— それでは意味が無い
        Integer fks = jdbc.queryForObject("SELECT count(*) FROM information_schema.table_constraints "
                + "WHERE table_name='customer_deletion_audit' AND constraint_type='FOREIGN KEY'", Integer.class);
        assertThat(fks).isZero();
    }
}
