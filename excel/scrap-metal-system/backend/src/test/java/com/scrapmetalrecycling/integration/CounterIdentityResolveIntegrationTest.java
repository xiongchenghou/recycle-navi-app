package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.util.CounterIdentityMatch.Outcome;
import com.scrapmetalrecycling.util.CounterIdentityMatch.Resolution;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDate;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 証件の氏名＋生年月日で控えを引く SQL を実 DB で通す（便1・裁定 71-1）。
 *
 * <p>ここを実 DB で回す理由は 3 つ。どれもモックでは消える:
 * <ol>
 *   <li>{@code translate(name,'():','（）：')} が本当に効くか（Java 側の matchKey と対）</li>
 *   <li>🔴 統合済み（{@code merged_into_customer_id}）が確かに除かれるか —— 本番に 82 件居る</li>
 *   <li>生年月日を<b>証件側</b>（{@code customer_id_documents.id_birth_date}）から見ているか。
 *       申告側の {@code customers.birth_date} と取り違えても型は同じなので、実データでしか判らない</li>
 * </ol>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("証明書で控えを引く（便1・実 DB）")
class CounterIdentityResolveIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("identity_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterIdentityService service;

    private static final LocalDate BIRTH = LocalDate.of(1978, 4, 2);

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM customers");
        service = new CounterIdentityService(jdbc);
    }

    /** 顧客 1 件 ＋ 証件の写し 1 件。{@code idBirth} が null なら写しを作らない */
    private long customer(String name, String plate, LocalDate idBirth, LocalDate declaredBirth) {
        LocalDateTime now = LocalDateTime.now();
        long id = jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, birth_date, created_at, updated_at) "
                        + "VALUES ('東京', ?, ?, ?, ?, ?) RETURNING id",
                Long.class, plate, name, declaredBirth, now, now);
        if (idBirth != null) {
            jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, "
                            + " image_bytes, source, id_name, id_birth_date, created_at) "
                            + "VALUES (?, 'FRONT','image/jpeg',3, ?, decode('000102','hex'),"
                            + " 'COUNTER', ?, ?, ?)",
                    id, "sha" + System.nanoTime(), name, idBirth, now);
        }
        return id;
    }

    @Test
    @DisplayName("氏名＋生年月日で 1 人に決まる")
    void resolvesOne() {
        long id = customer("駒場 誠", "8888", BIRTH, null);
        customer("杉山 太郎", "8888", BIRTH, null);

        Resolution r = service.resolve("駒場 誠", BIRTH, "8888");
        assertThat(r.outcome()).isEqualTo(Outcome.ONE);
        assertThat(r.customerId()).isEqualTo(id);
    }

    @Test
    @DisplayName("記号の全半角が違っても当たる（translate が効いている）")
    void symbolWidthIsIgnored() {
        long id = customer("（株）高橋金属", "38", BIRTH, null);

        Resolution r = service.resolve("(株)高橋金属", BIRTH, "38");
        assertThat(r.outcome()).isEqualTo(Outcome.ONE);
        assertThat(r.customerId()).isEqualTo(id);
    }

    @Test
    @DisplayName("🔴 統合済みの顧客は引かない（本番に 82 件居る）")
    void mergedCustomersAreExcluded() {
        long dead = customer("駒場 誠", "8888", BIRTH, null);
        long alive = customer("駒場 誠", "8888", BIRTH, null);
        jdbc.update("UPDATE customers SET merged_into_customer_id = ?, merged_at = ? WHERE id = ?",
                alive, LocalDateTime.now(), dead);

        Resolution r = service.resolve("駒場 誠", BIRTH, "8888");
        assertThat(r.outcome())
                .as("統合済みを外さないと AMBIGUOUS になり、毎回人に訊くことになる")
                .isEqualTo(Outcome.ONE);
        assertThat(r.customerId()).isEqualTo(alive);
    }

    @Test
    @DisplayName("🔴 生年月日は証明書側を見る（申告側の birth_date では当てない）")
    void usesIdDocumentBirthDateNotDeclared() {
        // 申告側には正しい生年月日が在るが、証件側の写しが無い人
        customer("駒場 誠", "8888", null, BIRTH);

        Resolution r = service.resolve("駒場 誠", BIRTH, "8888");
        assertThat(r.outcome())
                .as("証明書を一度も読ませていない人は、証明書では引き当てられない —— これが過渡期の姿")
                .isEqualTo(Outcome.NOT_FOUND);
    }

    @Test
    @DisplayName("当たらない回は車号の候補を手がかりに返す（常連の初回）")
    void fallsBackToPlateHints() {
        long a = customer("駒場", "8888", null, null);
        long b = customer("杉山", "8888", null, null);

        Resolution r = service.resolve("駒場 誠", BIRTH, "8888");
        assertThat(r.outcome()).isEqualTo(Outcome.NOT_FOUND);
        assertThat(r.hints()).containsExactly(a, b);
    }

    @Test
    @DisplayName("生年月日が読めていない回は SQL を撃たずに人へ回す")
    void noBirthDateGoesToHuman() {
        customer("駒場 誠", "8888", BIRTH, null);

        Resolution r = service.resolve("駒場 誠", null, "8888");
        assertThat(r.outcome()).isEqualTo(Outcome.AMBIGUOUS);
        assertThat(r.customerId()).isNull();
    }
}
