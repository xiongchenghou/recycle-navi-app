package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 会社名義の車（D 草稿 FQuHo5zih33sREg6eHfPhN ③）: 車号＋車牌詳細が全部一致し、名義がただ 1 社の法人のときだけ返す。
 * 推測しない（裁定 12）—— 2 社・個人だけ・詳細の欠け・作廃／テスト伝票は返さない。
 */
@Testcontainers(disabledWithoutDocker = true)
class SlipCustomerCorrectionPlateOwnerIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    SlipCustomerCorrectionService service;
    static final CurrentActor OP = new CurrentActor(7L, "op", "操作員", "OPERATOR", Set.of());

    @BeforeAll
    static void migrate() {
        var source = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void clean() {
        jdbc.execute("TRUNCATE slips, customers RESTART IDENTITY CASCADE");
        service = new SlipCustomerCorrectionService(jdbc, null, null, null, null, null);
    }

    long customer(String name, String kind, String plateNo, String region, String klass, String kana) {
        return jdbc.queryForObject("INSERT INTO customers(name, customer_kind, plate_no, plate_region, plate_class, plate_kana, created_at, updated_at) "
                + "VALUES (?,?,?,?,?,?, TIMESTAMP '2026-01-01 09:00', TIMESTAMP '2026-01-01 09:00') RETURNING id",
                Long.class, name, kind, plateNo, region, klass, kana);
    }

    int seq = 0;
    void slip(long customerId, String plateNo, String region, String klass, String kana, String status, boolean test) {
        seq++;
        jdbc.update("INSERT INTO slips(slip_no, slip_type, customer_id, customer_name, plate_no, plate_region, plate_class, plate_kana, "
                + "transaction_date, status, is_test, total_amount) VALUES (?,?,?,?,?,?,?,?, TIMESTAMP '2026-10-01 10:00', ?, ?, 0)",
                90000 + seq, "PURCHASE", customerId, "x", plateNo, region, klass, kana, status, test);
    }

    @Test
    void aCompanyWhoseMasterPlateMatchesExactlyIsReturned() {
        long co = customer("株式会社山田運送", "CORPORATE", "1234", "練馬", "500", "あ");
        var owner = service.plateOwner("1234", "練馬", "500", "あ", OP);
        assertThat(owner).isNotNull();
        assertThat(owner.customerId()).isEqualTo(co);
        assertThat(owner.name()).isEqualTo("株式会社山田運送");
        // 前の 0 を付けても同じ車
        assertThat(service.plateOwner("01234", "練馬", "500", "あ", OP)).isNotNull();
    }

    @Test
    void aCompanySeenOnlyOnPastSlipsIsReturned() {
        long co = customer("有限会社佐藤商事", null, null, null, null, null);
        slip(co, "88", "群馬", "100", "さ", "PRINTED", false);
        assertThat(service.plateOwner("88", "群馬", "100", "さ", OP)).extracting("customerId").isEqualTo(co);
    }

    @Test
    void neverGuesses() {
        customer("株式会社山田運送", "CORPORATE", "1234", "練馬", "500", "あ");
        // 車牌詳細が 1 つでも違う・欠けるなら言わない
        assertThat(service.plateOwner("1234", "練馬", "500", "い", OP)).isNull();
        assertThat(service.plateOwner("1234", "練馬", null, "あ", OP)).isNull();
        assertThat(service.plateOwner("1234", "", "500", "あ", OP)).isNull();
        // 個人だけなら言わない
        customer("田中一郎", "INDIVIDUAL", "77", "高崎", "300", "た");
        assertThat(service.plateOwner("77", "高崎", "300", "た", OP)).isNull();
    }

    @Test
    void twoCompaniesMeansNobody() {
        customer("株式会社山田運送", "CORPORATE", "1234", "練馬", "500", "あ");
        long other = customer("株式会社鈴木建設", "CORPORATE", null, null, null, null);
        slip(other, "1234", "練馬", "500", "あ", "SAVED", false);
        assertThat(service.plateOwner("1234", "練馬", "500", "あ", OP)).isNull();
    }

    @Test
    void voidAndTestSlipsDoNotCount() {
        long co = customer("株式会社鈴木建設", "CORPORATE", null, null, null, null);
        slip(co, "55", "前橋", "400", "ま", "VOID", false);
        slip(co, "55", "前橋", "400", "ま", "PRINTED", true);
        assertThat(service.plateOwner("55", "前橋", "400", "ま", OP)).isNull();
        slip(co, "55", "前橋", "400", "ま", "PRINTED", false);
        assertThat(service.plateOwner("55", "前橋", "400", "ま", OP)).isNotNull();
    }
}
