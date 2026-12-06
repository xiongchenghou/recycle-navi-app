package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.util.CounterDocumentMatch.Probe;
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
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 車号の補助で老客の電話・職業を回填する（大王 2026-09-27 14:1x・実 DB）。
 *
 * <p>候補は「同じ車号の客」—— 主档の車号か、過去の伝票の車号。その中で 氏名（部分一致か姓・名）＋ 住所 50% 以上 が
 * <b>1 人だけ</b>当たれば電話・職業を出す。住所・車牌は出さない（証件の一意照合だけ）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("車号の補助で回填（実 DB）")
class CounterPlateAssistIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("plate_assist_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterIdentityService identity;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM slips WHERE slip_no >= 900000");
        jdbc.update("UPDATE customers SET merged_into_customer_id = NULL WHERE name LIKE '架空%'");
        jdbc.update("DELETE FROM customers WHERE name LIKE '架空%'");
        identity = new CounterIdentityService(jdbc);
    }

    /** 生年月日が読めなかった読み（本番でよくある形） */
    private static Probe read(String name, String address) {
        return new Probe(List.of(name), null, address, null, "運転免許証");
    }

    @Test
    @DisplayName("🔴 同じ車号の老客に 姓 ＋ 住所 が 1 人だけ当たれば、主档の電話・職業を出す（住所・車牌は出さない）")
    void uniqueHitFillsPhoneAndOccupation() {
        long kuri = customer("架空栗 正道", "7371", "架空県架空市試験町1-2-3", "090-0000-7371", "会社員");

        var profile = identity.plateAssistProfile(read("架空栗", "架空県架空市試験町1-2-3"), "7371").orElseThrow();

        assertThat(profile.customerId()).isEqualTo(kuri);
        assertThat(profile.phone()).isEqualTo("090-0000-7371");
        assertThat(profile.occupation()).isEqualTo("会社員");
        assertThat(profile.address()).isNull();
        assertThat(profile.plateRegion()).isNull();
        assertThat(profile.plateNo()).isNull();
    }

    @Test
    @DisplayName("主档の車号が違っても、過去の伝票にその車号があれば候補に入る")
    void pastSlipsCountAsTheSameVehicle() {
        long kuri = customer("架空栗 正道", "1111", "架空県架空市試験町1-2-3", "090-0000-7371", "会社員");
        slip(kuri, "7371");

        assertThat(identity.plateAssistProfile(read("架空栗 正道", "架空県架空市試験町1-2-3"), "7371"))
                .map(CounterIdentityService.ReturningProfile::customerId).contains(kuri);
    }

    @Test
    @DisplayName("🔴 同じ車号で 2 人とも当たる → 出さない（機械は 1 人を選ばない）")
    void twoHitsGiveNothing() {
        customer("架空栗 正道", "7371", "架空県架空市試験町1-2-3", "090-0000-0001", "会社員");
        customer("架空栗 一郎", "7371", "架空県架空市試験町1-2-3", "090-0000-0002", "自営業");

        assertThat(identity.plateAssistProfile(read("架空栗", "架空県架空市試験町1-2-3"), "7371")).isEmpty();
    }

    @Test
    @DisplayName("🔴 同じ車号でも別人（氏名が当たらない）・同じ氏名でも別の車号 → 出さない")
    void samePlateOtherPersonOrSameNameOtherPlate() {
        customer("架空松本 花子", "7371", "架空県架空市試験町1-2-3", "090-0000-0001", "会社員");
        customer("架空栗 正道", "8888", "架空県架空市試験町1-2-3", "090-0000-0002", "会社員");

        assertThat(identity.plateAssistProfile(read("架空栗 正道", "架空県架空市試験町1-2-3"), "7371")).isEmpty();
    }

    @Test
    @DisplayName("🔴 読めた生年月日が控えと食い違う・証明書が一意に別の人を指す・法人 → 出さない")
    void contradictionsAndCorporate() {
        long kuri = customer("架空栗 正道", "7371", "架空県架空市試験町1-2-3", "090-0000-7371", "会社員");
        idDoc(kuri, "架空栗 正道", LocalDate.of(1980, 5, 5));
        Probe withOtherBirth = new Probe(List.of("架空栗 正道"), LocalDate.of(1975, 1, 1),
                "架空県架空市試験町1-2-3", null, "運転免許証");
        assertThat(identity.plateAssistProfile(withOtherBirth, "7371")).isEmpty();

        // 証件（生年月日＋氏名）で一意に当たる人が別に居る → そちらが正。車号の補助は使わない
        long other = customer("架空栗 正道", "5555", "別県別市1-1", "090-9999-9999", "公務員");
        idDoc(other, "架空栗 正道", LocalDate.of(1975, 1, 1));
        assertThat(identity.plateAssistProfile(withOtherBirth, "7371")).isEmpty();

        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("UPDATE customers SET customer_kind = 'CORPORATE' WHERE id = ?", kuri);
        assertThat(identity.plateAssistProfile(read("架空栗 正道", "架空県架空市試験町1-2-3"), "7371")).isEmpty();
    }

    @Test
    @DisplayName("控えの住所だけが似ている（主档の住所は空）でも当たる")
    void idCopyAddressCounts() {
        long kuri = customer("架空栗 正道", "7371", null, "090-0000-7371", "会社員");
        idDocWithAddress(kuri, "架空栗 正道", "架空県架空市試験町1-2-3");

        assertThat(identity.plateAssistProfile(read("架空栗", "架空県架空市試験町1-2-3"), "7371"))
                .map(CounterIdentityService.ReturningProfile::customerId).contains(kuri);
    }

    @Test
    @DisplayName("同じ車号の候補が 20 人を超える車号では補助しない（共有車・読み違いの車号で広く当てない）")
    void tooManyCandidatesGiveNothing() {
        for (int i = 0; i < 20; i++) customer("架空他人" + i + " 太郎", "7371", "別県別市" + i, null, null);
        customer("架空栗 正道", "7371", "架空県架空市試験町1-2-3", "090-0000-7371", "会社員");

        assertThat(identity.plateAssistProfile(read("架空栗", "架空県架空市試験町1-2-3"), "7371")).isEmpty();
    }

    @Test
    @DisplayName("統合された（合併元の）顧客は候補にしない")
    void mergedCustomersAreNotCandidates() {
        long target = customer("架空統合先 花子", "1111", "別県別市1-1", null, null);
        long kuri = customer("架空栗 正道", "7371", "架空県架空市試験町1-2-3", "090-0000-7371", "会社員");
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", target, kuri);

        assertThat(identity.plateAssistProfile(read("架空栗", "架空県架空市試験町1-2-3"), "7371")).isEmpty();
    }

    // ===== 以前のお客様（Excel 時代・姓だけ・証件未登録）=====
    // 2026-10-22 大王問答卡「没扫过证件、没证件图片的人登记时不要再弹出来干扰」で、同じ車号の姓だけの老客を
    // PC に並べる手掛かり（legacyPlateCandidates）は廃止。重複は客户管理の重复客户工作台で後から合併する。

    private static Probe scanned(String name, LocalDate birth) {
        return new Probe(List.of(name), birth, "架空県架空市試験町1-2-3", null, "運転免許証");
    }

    @Test
    @DisplayName("同じ車号の姓だけの老客（住所も証明書も無い）は、車号の補助（住所が要る）でも iPad へ回填しない")
    void legacySurnameOnlyCustomerIsNotPrefilled() {
        customer("架空佐藤", "3456", null, null, null);
        customer("架空渡辺", "3456", null, null, null);

        assertThat(identity.plateAssistProfile(scanned("架空佐藤 祥泰", null), "3456")).isEmpty();
    }

    private long customer(String name, String plateNo, String address, String phone, String occupation) {
        return jdbc.queryForObject("INSERT INTO customers (plate_no, name, address, phone, occupation, created_at, updated_at) "
                + "VALUES (?, ?, ?, ?, ?, now(), now()) RETURNING id", Long.class, plateNo, name, address, phone, occupation);
    }

    private void slip(long customerId, String plateNo) {
        jdbc.update("INSERT INTO slips(slip_no, customer_id, customer_name, plate_no, status, slip_type, total_amount, "
                        + "tax_amount, total_net_weight, transaction_date) VALUES (900001, ?, '架空', ?, 'SAVED', 'PURCHASE', ?, 0, ?, ?)",
                customerId, plateNo, new BigDecimal("1000"), new BigDecimal("10"), LocalDate.now());
    }

    private void idDoc(long customerId, String name, LocalDate birth) {
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, "
                        + "id_name, id_birth_date, created_at, ocr_status) VALUES (?, 'FRONT', 'image/png', 1, md5(random()::text)||md5(random()::text), "
                        + "'\\x01'::bytea, 'COUNTER', ?, ?, now(), 'DONE')",
                customerId, name, birth);
    }

    private void idDocWithAddress(long customerId, String name, String address) {
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, "
                        + "id_name, id_address, created_at, ocr_status) VALUES (?, 'FRONT', 'image/png', 1, md5(random()::text)||md5(random()::text), "
                        + "'\\x01'::bytea, 'COUNTER', ?, ?, now(), 'DONE')",
                customerId, name, address);
    }
}
