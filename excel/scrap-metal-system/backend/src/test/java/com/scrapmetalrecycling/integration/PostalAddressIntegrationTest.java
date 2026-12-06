package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.PostalAddressImporter;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 郵便番号データの取り込みと検索を<b>実 PostgreSQL</b>で見る（便4）。
 *
 * <h2>🔴 なぜ字面では足りないか</h2>
 *
 * <p>この仓库の SQL 口径ガードは<b>文字列を比べるだけで SQL を実行しない</b>。
 * `PostalAddressMapper` の 5 本は MyBatis の &lt;script&gt; つきで、
 * 構文エラーも列の取りこぼしも字面では素通りする。</p>
 *
 * <p>さらに、期待値は<b>全部 2026-09-20 に日本郵便の実データを自分で数えた値</b>。
 * 引用ではないので、データを差し替えたときにここが落ちれば「中身が変わった」と判る。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("便4: 郵便番号データの取り込みと検索（実 DB）")
class PostalAddressIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("postal_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void setUp() throws Exception {
        DataSource ds = new SimpleDriverDataSource(
                new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        // 本番と同じ経路で入れる（起動時の取り込みをそのまま呼ぶ）
        new PostalAddressImporter(jdbc).importIfEmpty();
    }

    @Test
    @DisplayName("全国データが入る —— 2026-09-20 実測 124,496 行")
    void 取り込み件数() {
        Long n = jdbc.queryForObject("SELECT COUNT(*) FROM postal_addresses", Long.class);
        assertThat(n).isEqualTo(124_496L);
    }

    @Test
    @DisplayName("🔴 2 回目は何もしない —— 起動のたびに走るので冪等でなければ二重に入る")
    void 冪等() {
        new PostalAddressImporter(jdbc).importIfEmpty();
        Long n = jdbc.queryForObject("SELECT COUNT(*) FROM postal_addresses", Long.class);
        assertThat(n).isEqualTo(124_496L);
        Long dup = jdbc.queryForObject("""
                SELECT COUNT(*) FROM (
                  SELECT postal_code, prefecture, city, town
                  FROM postal_addresses GROUP BY 1,2,3,4 HAVING COUNT(*) > 1
                ) d""", Long.class);
        assertThat(dup).as("同じ (番号,県,市,町) が 2 行在ってはいけない").isZero();
    }

    @Test
    @DisplayName("47 都道府県ちょうど")
    void 都道府県は47件() {
        Long n = jdbc.queryForObject(
                "SELECT COUNT(DISTINCT prefecture) FROM postal_addresses", Long.class);
        assertThat(n).isEqualTo(47L);
    }

    @Test
    @DisplayName("市区町村の件数（実測値で固定）")
    void 市区町村の件数() {
        assertThat(cityCount("神奈川県")).isEqualTo(58);
        assertThat(cityCount("東京都")).isEqualTo(62);
        assertThat(cityCount("大阪府")).isEqualTo(72);
        // 🔴 最多は北海道。東京・大阪より多い —— 五十音の絞りが要る理由
        assertThat(cityCount("北海道")).isEqualTo(188);
    }

    @Test
    @DisplayName("五十音で絞ると本当に減る（絞りが効いている）")
    void 五十音で絞れる() {
        List<String> sa = jdbc.queryForList("""
                SELECT DISTINCT city FROM postal_addresses
                WHERE prefecture = '神奈川県' AND city_row = 'さ' ORDER BY city
                """, String.class);
        assertThat(sa).containsExactlyInAnyOrder(
                "相模原市中央区", "相模原市緑区", "相模原市南区", "座間市", "逗子市");
        // 陰性対照: 絞らなければ 58 件のまま（絞りが「何もしていない」わけではない）
        assertThat(cityCount("神奈川県")).isEqualTo(58);
    }

    @Test
    @DisplayName("町名は括弧を落として重複排除済み —— 相模原市南区は 31 件")
    void 町名の件数() {
        Long n = jdbc.queryForObject("""
                SELECT COUNT(DISTINCT town) FROM postal_addresses
                WHERE prefecture = '神奈川県' AND city = '相模原市南区' AND town_listable = true
                """, Long.class);
        assertThat(n).isEqualTo(31L);
    }

    @Test
    @DisplayName("町名の五十音: 相模原市南区の「あ」は 6 件（麻溝台＝あさみぞだい が入る）")
    void 町名を五十音で絞る() {
        List<String> a = jdbc.queryForList("""
                SELECT DISTINCT town FROM postal_addresses
                WHERE prefecture = '神奈川県' AND city = '相模原市南区'
                  AND town_listable = true AND town_row = 'あ' ORDER BY town
                """, String.class);
        assertThat(a).containsExactlyInAnyOrder(
                "旭町", "麻溝台", "新磯野", "磯部", "鵜野森", "大野台");
        // 🔴 漢字では「あ」と分からない字が、読みで正しく落ちていること
        assertThat(a).contains("麻溝台");
    }

    @Test
    @DisplayName("郵便番号から引ける（CHAR ではなく VARCHAR なので補白が付かない）")
    void 郵便番号から引く() {
        List<String> towns = jdbc.queryForList(
                "SELECT town FROM postal_addresses WHERE postal_code = '2520328'", String.class);
        assertThat(towns).containsExactly("麻溝台");

        // 🔴 補白が付いていたらここが落ちる（CHAR(7) にした瞬間に再発する）
        String code = jdbc.queryForObject(
                "SELECT postal_code FROM postal_addresses WHERE town = '麻溝台' LIMIT 1", String.class);
        assertThat(code).isEqualTo("2520328").hasSize(7);
    }

    @Test
    @DisplayName("「以下に掲載がない場合」は町名の選択肢から外れるが、番号からは引ける")
    void 代表番号の行() {
        Long hidden = jdbc.queryForObject(
                "SELECT COUNT(*) FROM postal_addresses WHERE town_listable = false", Long.class);
        assertThat(hidden).as("元データの 1,870 件").isEqualTo(1_870L);

        // 町名の選択肢には出ない
        Long listed = jdbc.queryForObject("""
                SELECT COUNT(*) FROM postal_addresses
                WHERE town_listable = false AND town <> ''
                """, Long.class);
        assertThat(listed).as("外した行に町名が残っていない").isZero();

        // でも郵便番号からは引ける（その市区町村の代表番号）
        List<String> city = jdbc.queryForList(
                "SELECT city FROM postal_addresses WHERE postal_code = '2300000'", String.class);
        assertThat(city).containsExactly("横浜市鶴見区");
    }

    @Test
    @DisplayName("五十音の行が全部「他」に落ちていない（取り込み時の行分けが効いている）")
    void 行分けが効いている() {
        Long other = jdbc.queryForObject(
                "SELECT COUNT(*) FROM postal_addresses WHERE city_row = '他'", Long.class);
        Long all = jdbc.queryForObject("SELECT COUNT(*) FROM postal_addresses", Long.class);
        assertThat(other).as("市区町村の読みは全件あるので「他」は 0 のはず").isZero();
        assertThat(all).isEqualTo(124_496L);

        // 陽性対照: 「か」が最多（実測 26,444 件）
        Long ka = jdbc.queryForObject(
                "SELECT COUNT(*) FROM postal_addresses WHERE city_row = 'か'", Long.class);
        assertThat(ka).isEqualTo(26_444L);
    }

    private int cityCount(String prefecture) {
        Long n = jdbc.queryForObject(
                "SELECT COUNT(DISTINCT city) FROM postal_addresses WHERE prefecture = ?",
                Long.class, prefecture);
        return n == null ? 0 : n.intValue();
    }
}
