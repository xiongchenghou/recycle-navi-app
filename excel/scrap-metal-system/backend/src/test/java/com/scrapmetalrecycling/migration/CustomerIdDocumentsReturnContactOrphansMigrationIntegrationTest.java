package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationVersion;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 顧客統合で取り残された司机の写しを今の会社へ戻す移行（customer_id_documents_return_contact_orphans・裁定 157〔仮番〕）を
 * <b>データの載った</b>実 PostgreSQL で流す。
 *
 * <p>形は本番の只読実測（10-30）に合わせた: 統合元に取り残された写し・戻す先に同じ面が既に在る写し・同じ面の取り残しが 2 枚。
 * 司机の重複は合わせない（裁定 168: 画面で 1 組ずつ）。番号は規則 A で変わるのでファイル名から引く。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("移行: 取り残しの司机の写しを今の会社へ戻す（消さない・司机は合わせない）")
class CustomerIdDocumentsReturnContactOrphansMigrationIntegrationTest {

    private static final String SUFFIX = "__customer_id_documents_return_contact_orphans.sql";
    private static final LocalDate BIRTH = LocalDate.of(1975, 6, 7);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("contacts_fold")
                    .withUsername("postgres")
                    .withPassword("postgres");

    private static int version() throws Exception {
        var found = new PathMatchingResourcePatternResolver().getResources("classpath:db/migration/V*" + SUFFIX);
        assertThat(found).as("移行ファイルがちょうど 1 本").hasSize(1);
        String f = found[0].getFilename();
        return Integer.parseInt(f.substring(1, f.indexOf("__")));
    }

    @Test
    @DisplayName("本番と同じ形のデータで: 写しは今の会社へ・同じ面が在れば動かさない・2 枚あれば新しい方だけ・司机は合わせない")
    void returnsOrphanedDocumentsWithoutTouchingContacts() throws Exception {
        int v = version();
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        Flyway.configure().dataSource(ds).locations("classpath:db/migration")
                .target(MigrationVersion.fromVersion(String.valueOf(v - 1))).load().migrate();

        long company = customer(jdbc, "合併検証商事");
        long oldSource = customer(jdbc, "合併検証商事（統合元）");
        long olderSource = customer(jdbc, "合併検証商事（旧統合元）");

        // 統合で会社だけ移り、写しが統合元に残った司机
        long driver = contact(jdbc, company, "検証 一郎", null, null, false);
        long misplacedFront = document(jdbc, oldSource, driver, "FRONT", BIRTH);
        long misplacedBack = document(jdbc, oldSource, driver, "BACK", null);

        // 戻す先に同じ面が既に在る → 動かさない
        long driver2 = contact(jdbc, company, "検証 二郎", BIRTH, null, false);
        document(jdbc, company, driver2, "FRONT", BIRTH);
        long blockedFront = document(jdbc, oldSource, driver2, "FRONT", BIRTH);

        // 同じ面の取り残しが 2 社に 1 枚ずつ → 新しい方だけ戻す（一意索引にぶつからない）
        long driver3 = contact(jdbc, company, "検証 三郎", BIRTH, null, false);
        long olderFront = document(jdbc, olderSource, driver3, "FRONT", BIRTH);
        long newerFront = document(jdbc, oldSource, driver3, "FRONT", BIRTH);

        // 同じ会社の同名・同生年月日の 2 人は合わせない（裁定 168）
        long dupA = contact(jdbc, company, "検証 四郎", BIRTH, null, false);
        long dupB = contact(jdbc, company, "検証四郎", BIRTH, null, false);

        int docsBefore = count(jdbc, "SELECT count(*) FROM customer_id_documents");
        int contactsBefore = count(jdbc, "SELECT count(*) FROM customer_contacts");

        Flyway.configure().dataSource(ds).locations("classpath:db/migration")
                .target(MigrationVersion.fromVersion(String.valueOf(v))).load().migrate();

        assertThat(count(jdbc, "SELECT count(*) FROM customer_id_documents")).as("写しは 1 枚も消さない").isEqualTo(docsBefore);
        assertThat(count(jdbc, "SELECT count(*) FROM customer_contacts")).as("司机は 1 人も消さない").isEqualTo(contactsBefore);

        assertThat(owner(jdbc, misplacedFront)).as("取り残しの写しは司机の今の会社へ").isEqualTo(company);
        assertThat(owner(jdbc, misplacedBack)).isEqualTo(company);
        assertThat(owner(jdbc, blockedFront)).as("戻す先に同じ面が在れば統合元に残す").isEqualTo(oldSource);
        assertThat(owner(jdbc, newerFront)).as("2 枚あれば新しい方を戻す").isEqualTo(company);
        assertThat(owner(jdbc, olderFront)).isEqualTo(olderSource);

        assertThat(count(jdbc, "SELECT count(*) FROM customer_contacts WHERE id IN (" + dupA + "," + dupB
                + ") AND hidden_at IS NULL AND merged_into_contact_id IS NULL"))
                .as("重複の司机は合わせない（画面で合併）").isEqualTo(2);
        assertThat(count(jdbc, "SELECT count(*) FROM customer_contact_audit")).as("司机の監査は書かない").isZero();
    }

    private static long customer(JdbcTemplate jdbc, String name) {
        return jdbc.queryForObject("INSERT INTO customers(name, plate_no) VALUES (?, '9381') RETURNING id", Long.class, name);
    }

    private static long contact(JdbcTemplate jdbc, long customerId, String name, LocalDate birth, String phone, boolean primary) {
        return jdbc.queryForObject("INSERT INTO customer_contacts (customer_id, name, birth_date, phone, is_primary, created_at, updated_at) "
                + "VALUES (?, ?, ?, ?, ?, now(), now()) RETURNING id", Long.class, customerId, name, birth, phone, primary);
    }

    private static long document(JdbcTemplate jdbc, long customerId, long contactId, String side, LocalDate birth) {
        return jdbc.queryForObject("INSERT INTO customer_id_documents (customer_id, contact_id, side, mime, byte_size, "
                + "sha256, image_bytes, source, id_birth_date, created_at) VALUES (?, ?, ?, 'image/jpeg', 1, ?, '\\x00'::bytea, "
                + "'UPLOAD', ?, now()) RETURNING id", Long.class, customerId, contactId, side, "0".repeat(64), birth);
    }

    private static int count(JdbcTemplate jdbc, String sql) {
        return jdbc.queryForObject(sql, Integer.class);
    }

    private static long owner(JdbcTemplate jdbc, long docId) {
        return jdbc.queryForObject("SELECT customer_id FROM customer_id_documents WHERE id=?", Long.class, docId);
    }

}
