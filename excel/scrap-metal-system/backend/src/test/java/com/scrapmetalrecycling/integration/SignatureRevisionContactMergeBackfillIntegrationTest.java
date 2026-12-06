package com.scrapmetalrecycling.integration;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V191 —— 合併の前から在った署名し直しの控えを、残した司機へ付け替える（裁定 168・大王 2026-11-01）。
 * 合併されていない人を指す控え・司機の無い控えには触らない。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("V191: 署名し直しの控えを合併で残した司機へ（実 DB・移行の前後）")
class SignatureRevisionContactMergeBackfillIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("revision_backfill_test").withUsername("test").withPassword("test");

    @Test
    @DisplayName("吸収された人を指す控えだけが残した方へ移り、ほかは 1 つも変わらない")
    void repointsOnlyRevisionsOfAbsorbedDrivers() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").target("190").load().migrate();
        JdbcTemplate jdbc = new JdbcTemplate(ds);

        long company = jdbc.queryForObject("INSERT INTO customers (region,plate_no,name,customer_kind,created_at,updated_at) "
                + "VALUES ('','9041','架空運輸株式会社','CORPORATE',now(),now()) RETURNING id", Long.class);
        long kept = contact(jdbc, company, null);
        long absorbed = contact(jdbc, company, kept);
        long other = contact(jdbc, company, null);
        UUID onAbsorbed = revision(jdbc, absorbed), onKept = revision(jdbc, kept), onOther = revision(jdbc, other),
                noDriver = revision(jdbc, null);

        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();

        assertThat(contactOf(jdbc, onAbsorbed)).as("吸収された人の控えは残した方へ").isEqualTo(kept);
        assertThat(contactOf(jdbc, onKept)).isEqualTo(kept);
        assertThat(contactOf(jdbc, onOther)).as("合併されていない人には触らない").isEqualTo(other);
        assertThat(contactOf(jdbc, noDriver)).as("司機の無い控えは NULL のまま").isNull();
    }

    private static long contact(JdbcTemplate jdbc, long company, Long mergedInto) {
        return jdbc.queryForObject("INSERT INTO customer_contacts (customer_id,name,merged_into_contact_id,merged_at,created_at,updated_at) "
                + "VALUES (?,'架空 太郎',?,CASE WHEN CAST(? AS BIGINT) IS NULL THEN NULL ELSE now() END,now(),now()) RETURNING id",
                Long.class, company, mergedInto, mergedInto);
    }

    private static UUID revision(JdbcTemplate jdbc, Long contact) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_signature_revisions (id, session_id, contact_id, reason, voided_at) "
                + "VALUES (?, ?, ?, 'EDIT', now())", id, UUID.randomUUID(), contact);
        return id;
    }

    private static Long contactOf(JdbcTemplate jdbc, UUID revision) {
        return jdbc.queryForObject("SELECT contact_id FROM counter_signature_revisions WHERE id=?", Long.class, revision);
    }
}
