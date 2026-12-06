package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.PlateSuggestionService;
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
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 車牌の「よく使う」を真のデータで（BOARD #45・大王 2026-09-26）。
 * その客自身 → 店全体の「最近よく使う」順（伝票を半減期 30 日で薄めて数える・大王 2026-10-11）→ 主档の多い順で穴埋め。
 * 作廃・テスト・空欄・統合済みは数えない。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("車牌の推荐: その客 → 店全体（実 DB）")
class PlateSuggestionIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("plate_suggestion").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private static final AtomicLong SLIP_NO = new AtomicLong(900000);
    private PlateSuggestionService service;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        jdbc.update("UPDATE customers SET merged_into_customer_id = NULL");
        jdbc.update("DELETE FROM customers");
        service = new PlateSuggestionService(jdbc);
    }

    @Test
    @DisplayName("店全体: 伝票の多い順 → 主档で穴埋め。空欄・作廃・統合済みは数えない")
    void globalByFrequency() {
        customer("A", "相模", "300");
        customer("B", "相模", "300");
        customer("C", "湘南", "100");
        long merged = customer("D", "札幌", "999");
        long target = customer("E", "", "");
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", target, merged);
        slip(target, "湘南", "100", "PRINTED");
        slip(target, "湘南", "100", "PRINTED");
        slip(target, "足立", "500", "VOID");

        PlateSuggestionService.PlateSuggestions s = service.suggest(null);

        assertThat(s.classes()).containsExactly("100", "300");
        assertThat(s.regions()).containsExactly("湘南", "相模");
    }

    @Test
    @DisplayName("🔴 その客自身の値が先頭（主档の現在値 → その客の伝票で多い順）、続いて店全体")
    void ownFirst() {
        customer("A", "相模", "300");
        customer("B", "相模", "300");
        long me = customer("私", "八王子", "480");
        slip(me, "多摩", "400", "PRINTED");
        slip(me, "多摩", "400", "PRINTED");
        slip(me, "練馬", "200", "PRINTED");

        PlateSuggestionService.PlateSuggestions s = service.suggest(me);

        assertThat(s.classes()).startsWith("480", "400", "200");
        assertThat(s.classes()).contains("300");
        assertThat(s.regions()).startsWith("八王子", "多摩", "練馬");
        assertThat(s.regions()).doesNotHaveDuplicates();
    }

    @Test
    @DisplayName("上限を守る（分類 18・地域 20）")
    void limits() {
        for (int i = 0; i < 25; i++) customer("客" + i, "地" + i, String.valueOf(100 + i));

        PlateSuggestionService.PlateSuggestions s = service.suggest(null);

        assertThat(s.classes()).hasSize(18);
        assertThat(s.regions()).hasSize(20);
    }

    @Test
    @DisplayName("データが無ければ空（穴埋めは画面が持つ）")
    void emptyWhenNoData() {
        assertThat(service.suggest(null).classes()).isEmpty();
    }

    @Test
    @DisplayName("🔴 最近よく使う値が、昔よく使った値より前（580 が常用から落ちた件・大王 2026-10-11）")
    void recentBeatsOld() {
        // 昔の常用: 120 日前に 3 回（重さ 3 × 0.5^4 ≒ 0.19）＋主档に 5 人
        for (int i = 0; i < 5; i++) customer("昔" + i, "札幌", "401");
        long old = customer("昔の客", "", "");
        for (int i = 0; i < 3; i++) slipAt(old, "札幌", "401", "PRINTED", LocalDateTime.now().minusDays(120));
        // 今の常用: 今日 1 回（重さ 1）
        long now = customer("今の客", "", "");
        slipAt(now, "湘南", "580", "PRINTED", LocalDateTime.now());

        PlateSuggestionService.PlateSuggestions s = service.suggest(null);

        assertThat(s.classes()).containsExactly("580", "401");
        assertThat(s.regions()).containsExactly("湘南", "札幌");
    }

    @Test
    @DisplayName("同じ回数なら最近使った方が前")
    void tieBrokenByRecency() {
        long c = customer("客", "", "");
        slipAt(c, "相模", "100", "PRINTED", LocalDateTime.now().minusDays(10));
        slipAt(c, "湘南", "999", "PRINTED", LocalDateTime.now().minusHours(1));

        assertThat(service.suggest(null).classes()).containsExactly("999", "100");
    }

    @Test
    @DisplayName("🔴 テストの伝票は数えない（店全体・その客自身とも）")
    void testSlipsIgnored() {
        long c = customer("客", "", "");
        slip(c, "湘南", "400", "PRINTED");
        for (int i = 0; i < 3; i++) testSlip(c, "札幌", "777");

        assertThat(service.suggest(null).classes()).containsExactly("400");
        assertThat(service.suggest(c).classes()).containsExactly("400");
        assertThat(service.suggest(c).regions()).containsExactly("湘南");
    }

    @Test
    @DisplayName("1 年より前の伝票は読まない（主档に無ければ出ない）")
    void lookbackWindow() {
        long c = customer("客", "", "");
        slipAt(c, "札幌", "777", "PRINTED", LocalDateTime.now().minusDays(400));
        slip(c, "湘南", "400", "PRINTED");

        assertThat(service.suggest(null).classes()).containsExactly("400");
    }

    @Test
    @DisplayName("主档の穴埋めでもテストの顧客は数えない")
    void testCustomersIgnoredInFill() {
        customer("本物", "湘南", "300");
        long t = customer("テスト", "札幌", "777");
        jdbc.update("UPDATE customers SET is_test = TRUE WHERE id = ?", t);

        PlateSuggestionService.PlateSuggestions s = service.suggest(null);

        assertThat(s.classes()).containsExactly("300");
        assertThat(s.regions()).containsExactly("湘南");
    }

    @Test
    @DisplayName("🔴 車番の整套: 3 つ埋まった物だけ・枚数の多い順→最近・作廃/テスト/他の車番/統合済みは外す・主档だけは 0 枚")
    void combosForPlate() {
        long a = customer("A", "相模", "100");
        jdbc.update("UPDATE customers SET plate_no = '4721', plate_kana = 'さ' WHERE id = ?", a);
        long b = customer("B", "", "");
        jdbc.update("UPDATE customers SET plate_no = '4721', plate_region = '多摩', plate_class = '300', plate_kana = 'ね' WHERE id = ?", b);
        long merged = customer("C", "札幌", "999");
        jdbc.update("UPDATE customers SET plate_no = '4721', plate_kana = 'る', merged_into_customer_id = ? WHERE id = ?", a, merged);
        LocalDateTime now = LocalDateTime.now();
        plateSlip(a, "4721", "相模", "100", "さ", "PRINTED", now.minusDays(3), false);
        plateSlip(a, "4721", "相模", "100", "さ", "PRINTED", now.minusDays(20), false);
        plateSlip(a, "4721", "相模", "130", "さ", "PRINTED", now.minusDays(1), false);
        plateSlip(a, "4721", "相模", "130", "", "PRINTED", now, false);          // かな空 → 整套でない
        plateSlip(a, "4721", "湘南", "500", "あ", "VOID", now, false);          // 作廃
        plateSlip(a, "4721", "湘南", "501", "あ", "PRINTED", now, true);        // テスト
        plateSlip(a, "9999", "湘南", "502", "あ", "PRINTED", now, false);       // 他の車番

        var combos = service.combosForPlate(" 4721 ");

        assertThat(combos).extracting(c -> c.region() + c.plateClass() + c.kana())
                .containsExactly("相模100さ", "相模130さ", "多摩300ね");
        assertThat(combos.get(0).uses()).isEqualTo(2);   // 主档の 0 と足して 2
        assertThat(combos.get(0).lastUsed()).isEqualTo(now.minusDays(3).toLocalDate());
        assertThat(combos.get(2).uses()).isZero();
        assertThat(combos.get(2).lastUsed()).isNull();
    }

    @Test
    @DisplayName("車番の整套: 車番でない値・空は何も返さない（SQL に入れる前に止める）")
    void combosRejectBadPlateNo() {
        assertThat(service.combosForPlate(null)).isEmpty();
        assertThat(service.combosForPlate("")).isEmpty();
        assertThat(service.combosForPlate("12345")).isEmpty();
        assertThat(service.combosForPlate("12a")).isEmpty();
    }

    @Test
    @DisplayName("車番の整套: 最大 4 つ")
    void combosLimit() {
        long a = customer("A", "", "");
        for (int i = 0; i < 6; i++) plateSlip(a, "88", "相模", "10" + i, "さ", "PRINTED", LocalDateTime.now(), false);
        assertThat(service.combosForPlate("88")).hasSize(4);
    }

    @Test
    @DisplayName("地域の分類番号: その地域の伝票だけ・最近よく使う順・作廃/テストは数えない")
    void classesForRegion() {
        long a = customer("A", "", "");
        LocalDateTime now = LocalDateTime.now();
        plateSlip(a, "1", "相模", "130", "さ", "PRINTED", now, false);
        plateSlip(a, "2", "相模", "130", "さ", "PRINTED", now, false);
        plateSlip(a, "3", "相模", "100", "さ", "PRINTED", now, false);
        plateSlip(a, "4", "相模", "999", "さ", "VOID", now, false);
        plateSlip(a, "5", "相模", "888", "さ", "PRINTED", now, true);
        plateSlip(a, "6", "湘南", "777", "さ", "PRINTED", now, false);

        assertThat(service.classesForRegion("相模")).containsExactly("130", "100");
        assertThat(service.classesForRegion("")).isEmpty();
        assertThat(service.classesForRegion(null)).isEmpty();
    }

    private void plateSlip(long customerId, String plateNo, String region, String plateClass, String kana, String status,
                           LocalDateTime at, boolean test) {
        jdbc.update("INSERT INTO slips(slip_no, customer_id, customer_name, status, slip_type, total_amount, tax_amount, "
                        + "total_net_weight, transaction_date, plate_no, plate_region, plate_class, plate_kana, is_test) "
                        + "VALUES (?,?,'合成試験',?,'PURCHASE',1000,90,10,?,?,?,?,?,?)",
                (int) SLIP_NO.incrementAndGet(), customerId, status,
                Timestamp.valueOf(at), plateNo, region, plateClass, kana, test);
    }

    private long customer(String name, String region, String plateClass) {
        return jdbc.queryForObject("INSERT INTO customers(name, plate_region, plate_class) VALUES (?,?,?) RETURNING id",
                Long.class, name, region, plateClass);
    }

    private void slip(long customerId, String region, String plateClass, String status) {
        slipAt(customerId, region, plateClass, status, LocalDateTime.now());
    }

    private void slipAt(long customerId, String region, String plateClass, String status, LocalDateTime at) {
        insertSlip(customerId, region, plateClass, status, at, false);
    }

    private void testSlip(long customerId, String region, String plateClass) {
        insertSlip(customerId, region, plateClass, "PRINTED", LocalDateTime.now(), true);
    }

    private void insertSlip(long customerId, String region, String plateClass, String status, LocalDateTime at, boolean test) {
        jdbc.update("INSERT INTO slips(slip_no, customer_id, customer_name, status, slip_type, total_amount, tax_amount, "
                        + "total_net_weight, transaction_date, plate_region, plate_class, is_test) "
                        + "VALUES (?,?,'合成試験',?,'PURCHASE',1000,90,10,?,?,?,?)",
                (int) SLIP_NO.incrementAndGet(), customerId, status,
                Timestamp.valueOf(at), region, plateClass, test);
    }
}
