package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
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
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V79 履歴退避の基線を<b>実 PostgreSQL</b>で走らせる。
 *
 * <p>{@code V79MigrationTest} と {@code MapperSqlScopeTest} は SQL 原文を固定するだけで
 * 実行しない（この repo の教訓: 「守衛は全緑で GROUP BY の別名衝突が本番へ出た」）。
 * V79 は嵌套 dollar quoting（{@code $$ … $q$ … $q$ … $$}）・動的 SQL・再帰 CTE を
 * この repo で初めて使うので、走ることをここで証明する。</p>
 *
 * <p>ここで走らせる物: 関数の空転（退避スキーマ無し）／毒サンプル 4 種（VOID・下書き・
 * customer_id NULL・統合済み旧行）の帰属／幂等／退避消失の保険／Mapper の 5 本
 * （findCustomerSequences・getCustomerStats・syncAllTransactionStats・
 * resetCustomersWithoutSettledSlipsToBaseline・revertTransactionStats）を
 * <b>アノテーションから取り出したまま</b>実行して値まで見る。fixture の基線は 0 でない値
 * （0 だと「足していない」と「足した」が同じ答えになり断言が空転する）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
@DisplayName("V79 履歴退避の基線: 実 DB で関数と Mapper 5 本を走らせる")
class ArchivedBaselineIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("baseline_test")
                    .withUsername("test")
                    .withPassword("test");

    private static JdbcTemplate jdbc;
    private static long aId;   // 老客: 退避に 3 枚 + 統合元 B の 2 枚 = 基線 5
    private static long bId;   // A へ統合済み（退避側の伝票は付け替えられていない）
    private static long cId;   // 退避に 1 枚も無い新客（阴性対照）
    private static long dId;   // 伝票が 1 枚も無い顧客（COUNT(s.id) の対照）

    private static final String ARCHIVE = "archive_29991231";

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(
                new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    // ---------- helpers ----------

    private static String sqlOf(Class<?> mapper, String methodName) {
        return Arrays.stream(mapper.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .map(m -> {
                    Select sel = m.getAnnotation(Select.class);
                    if (sel != null) return String.join(" ", sel.value());
                    Update upd = m.getAnnotation(Update.class);
                    if (upd != null) return String.join(" ", upd.value());
                    throw new AssertionError("@Select/@Update が無い: " + methodName);
                })
                .orElseThrow(() -> new AssertionError("メソッドが無い: " + methodName))
                .replaceAll("#\\{\\w+\\}", "?");
    }

    /** {@code <script>} と {@code <foreach>} を素の SQL に落とす（顧客 2 人分の IN 句） */
    private static String customerSequencesSql() {
        return sqlOf(SlipMapper.class, "findCustomerSequences")
                .replace("<script>", "").replace("</script>", "")
                .replaceAll("<foreach[^>]*>.*?</foreach>", "(?, ?)");
    }

    private static int recompute() {
        return jdbc.queryForObject("SELECT recompute_customer_archived_baseline()", Integer.class);
    }

    private static long newCustomer(String name, String plate) {
        return jdbc.queryForObject(
                "INSERT INTO customers(name, plate_no, region) VALUES (?, ?, '相模') RETURNING id",
                Long.class, name, plate);
    }

    private static void archivedSlip(int slipNo, Long customerId, String status,
                                     long amount, String weight, String txDate) {
        jdbc.update("INSERT INTO " + ARCHIVE + ".slips(slip_no, customer_id, status, total_amount, total_net_weight, transaction_date) "
                        + "VALUES (?, ?, ?, ?, ?::numeric, ?::timestamp)",
                slipNo, customerId, status, amount, weight, txDate);
    }

    private static void publicSlip(int slipNo, long customerId, String status, long amount, String txDate) {
        jdbc.update("INSERT INTO slips(slip_no, customer_id, customer_name, status, total_amount, total_net_weight, transaction_date) "
                        + "VALUES (?, ?, 'x', ?, ?, 1, ?::timestamp)",
                slipNo, customerId, status, amount, txDate);
    }

    private static Map<String, Object> customer(long id) {
        return jdbc.queryForMap("SELECT archived_transactions, archived_amount, archived_net_weight, "
                + "archived_first_transaction_at, archived_last_transaction_at, "
                + "total_transactions, total_amount, last_transaction_at FROM customers WHERE id = ?", id);
    }

    private static LocalDateTime ts(Object o) {
        return o == null ? null : ((Timestamp) o).toLocalDateTime();
    }

    private static void syncAndReset() {
        jdbc.update(sqlOf(CustomerMapper.class, "syncAllTransactionStats"));
        jdbc.update(sqlOf(CustomerMapper.class, "resetCustomersWithoutSettledSlipsToBaseline"));
    }

    // ---------- tests（順序に依存する。@Order で固定） ----------

    @Test
    @Order(1)
    @DisplayName("退避スキーマが無い clean-room: V1→V79 が通り、関数は 0 を返して例外にしない")
    void cleanRoomHasNoArchiveAndTheFunctionIsANoop() {
        assertThat(recompute()).isZero();
        Map<String, Object> col = jdbc.queryForMap(
                "SELECT data_type, is_nullable FROM information_schema.columns "
                        + "WHERE table_name = 'customers' AND column_name = 'archived_first_transaction_at'");
        assertThat(col.get("data_type")).as("TIMESTAMPTZ だと LocalDateTime が読めない")
                .isEqualTo("timestamp without time zone");
        Map<String, Object> cnt = jdbc.queryForMap(
                "SELECT is_nullable, column_default FROM information_schema.columns "
                        + "WHERE table_name = 'customers' AND column_name = 'archived_transactions'");
        assertThat(cnt.get("is_nullable")).isEqualTo("NO");
        assertThat(String.valueOf(cnt.get("column_default"))).isEqualTo("0");
    }

    @Test
    @Order(2)
    @DisplayName("毒サンプル 4 種: VOID・下書きは数えない／customer_id NULL は誰にも入らない／統合済み旧行は統合先へ")
    void baselineAttributesArchivedSlipsCorrectly() {
        aId = newCustomer("A 老客", "1111");
        bId = newCustomer("B 統合済み", "2222");
        cId = newCustomer("C 新客", "3333");
        dId = newCustomer("D 伝票なし", "4444");
        jdbc.update("UPDATE customers SET merged_into_customer_id = ?, merged_at = now() WHERE id = ?", aId, bId);

        jdbc.execute("CREATE SCHEMA " + ARCHIVE);
        jdbc.execute("CREATE TABLE " + ARCHIVE + ".slips AS TABLE public.slips WITH NO DATA");
        archivedSlip(1, aId, "PRINTED",          1000, "10.5", "2025-01-10 10:00");
        archivedSlip(2, aId, "LEDGER_CONFIRMED", 2000, "20.0", "2025-06-01 10:00");
        archivedSlip(3, aId, "PRINTED",          3000, "30.0", "2026-08-30 10:00");
        archivedSlip(4, aId, "VOID",            99999, "999",  "2026-08-31 10:00");   // 数えない
        archivedSlip(5, aId, "SAVED",           88888, "888",  "2026-08-31 11:00");   // 数えない
        archivedSlip(6, bId, "PRINTED",           500, "5.0",  "2024-12-01 10:00");   // B→A
        archivedSlip(7, bId, "PRINTED",           700, "7.0",  "2025-03-03 10:00");   // B→A
        archivedSlip(8, null, "PRINTED",        12345, "1",    "2025-05-05 10:00");   // 誰にも入らない

        assertThat(recompute()).as("基線が変わったのは A だけ").isEqualTo(1);

        Map<String, Object> a = customer(aId);
        assertThat(a.get("archived_transactions")).isEqualTo(5);
        assertThat(((BigDecimal) a.get("archived_amount")).intValue()).isEqualTo(7200);
        assertThat(((BigDecimal) a.get("archived_net_weight")).doubleValue()).isEqualTo(72.5);
        assertThat(ts(a.get("archived_first_transaction_at"))).isEqualTo(LocalDateTime.of(2024, 12, 1, 10, 0));
        assertThat(ts(a.get("archived_last_transaction_at"))).isEqualTo(LocalDateTime.of(2026, 8, 30, 10, 0));

        for (long id : new long[]{bId, cId, dId}) {
            Map<String, Object> row = customer(id);
            assertThat(row.get("archived_transactions")).as("id=" + id).isEqualTo(0);
            assertThat(row.get("archived_first_transaction_at")).isNull();
        }

        assertThat(recompute()).as("幂等: 二度目は 0 行").isZero();
    }

    @Test
    @Order(3)
    @DisplayName("Mapper の再計算 2 本（sync + resetToBaseline）は基線を床にする: public に伝票が無くても total = 基線")
    void totalsAreRebasedOnTheBaseline() {
        syncAndReset();
        Map<String, Object> a = customer(aId);
        assertThat(a.get("total_transactions")).isEqualTo(5);
        assertThat(((BigDecimal) a.get("total_amount")).intValue()).isEqualTo(7200);
        assertThat(ts(a.get("last_transaction_at"))).isEqualTo(LocalDateTime.of(2026, 8, 30, 10, 0));
        assertThat(customer(cId).get("total_transactions")).isEqualTo(0);
        // 二度目は何も変えない
        assertThat(jdbc.update(sqlOf(CustomerMapper.class, "syncAllTransactionStats"))).isZero();
        assertThat(jdbc.update(sqlOf(CustomerMapper.class, "resetCustomersWithoutSettledSlipsToBaseline"))).isZero();
    }

    @Test
    @Order(4)
    @DisplayName("findCustomerSequences: 老客の次の 1 枚は「6 回目」、新客は「初回」（基線 5 ≠ 0 で断言が空転しない）")
    void customerSequenceAddsTheBaseline() {
        publicSlip(100001, aId, "PRINTED", 4000, "2026-09-10 10:00");
        publicSlip(100002, cId, "PRINTED",  100, "2026-09-11 10:00");
        List<Map<String, Object>> rows = jdbc.queryForList(customerSequencesSql(), aId, cId);
        Map<Integer, Long> seqBySlipNo = new HashMap<>();
        for (Map<String, Object> r : rows) {
            int slipNo = jdbc.queryForObject("SELECT slip_no FROM slips WHERE id = ?", Integer.class, r.get("id"));
            seqBySlipNo.put(slipNo, ((Number) r.get("seq")).longValue());
        }
        assertThat(seqBySlipNo.get(100001)).as("A: 退避 5 + public 1").isEqualTo(6L);
        assertThat(seqBySlipNo.get(100002)).as("C: 退避なし → 初回").isEqualTo(1L);
    }

    @Test
    @Order(5)
    @DisplayName("getCustomerStats: 通算 = 基線 + public。伝票ゼロの顧客は 0 回（COUNT(*) だと 1 回になる）")
    void customerStatsIncludeTheBaseline() {
        String sql = sqlOf(CustomerMapper.class, "getCustomerStats");
        Map<String, Object> a = jdbc.queryForMap(sql, aId);
        assertThat(((Number) a.get("tx_count")).intValue()).isEqualTo(6);
        assertThat(((BigDecimal) a.get("total_amt")).intValue()).isEqualTo(11200);
        assertThat(ts(a.get("first_tx"))).as("LEAST は NULL を無視して在るほう").isEqualTo(LocalDateTime.of(2024, 12, 1, 10, 0));
        assertThat(ts(a.get("last_tx"))).isEqualTo(LocalDateTime.of(2026, 9, 10, 10, 0));

        Map<String, Object> d = jdbc.queryForMap(sql, dId);
        assertThat(((Number) d.get("tx_count")).intValue()).as("COUNT(s.id) — LEFT JOIN で当たらない行を数えない").isZero();
        assertThat(d.get("first_tx")).isNull();
        assertThat(d.get("last_tx")).isNull();
    }

    @Test
    @Order(6)
    @DisplayName("作廃の減算（revertTransactionStats）は基線を割らない")
    void revertNeverGoesBelowTheBaseline() {
        syncAndReset();
        assertThat(customer(aId).get("total_transactions")).isEqualTo(6);
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE slip_no = 100001");
        // #{amount}, #{customerId}(副問合せ), #{customerId}(WHERE) の順
        jdbc.update(sqlOf(CustomerMapper.class, "revertTransactionStats"), 4000, aId, aId);
        Map<String, Object> a = customer(aId);
        assertThat(a.get("total_transactions")).isEqualTo(5);
        assertThat(((BigDecimal) a.get("total_amount")).intValue()).isEqualTo(7200);
        assertThat(ts(a.get("last_transaction_at"))).as("public が空なら基線の最終日").isEqualTo(LocalDateTime.of(2026, 8, 30, 10, 0));
    }

    @Test
    @Order(7)
    @DisplayName("🔴 退避スキーマが消えたのに基線を持つ顧客が居る → 例外で止まり、基線は書き換えない")
    void refusesToZeroTheBaselineWhenTheArchiveVanished() {
        jdbc.execute("DROP SCHEMA " + ARCHIVE + " CASCADE");
        assertThatThrownBy(ArchivedBaselineIntegrationTest::recompute)
                .hasMessageContaining("退避データが消えていないか");
        assertThat(customer(aId).get("archived_transactions")).as("止まった以上、値は元のまま").isEqualTo(5);
    }

    @Test
    @Order(8)
    @DisplayName("統合の鎖（E→B→A）を辿る。絶対値なので基線は 5 → 1 に「下がる」")
    void mergeChainResolvesToTheTerminalCustomer() {
        long eId = newCustomer("E 二重統合", "5555");
        jdbc.update("UPDATE customers SET merged_into_customer_id = ?, merged_at = now() WHERE id = ?", bId, eId);
        jdbc.execute("CREATE SCHEMA " + ARCHIVE);
        jdbc.execute("CREATE TABLE " + ARCHIVE + ".slips AS TABLE public.slips WITH NO DATA");
        archivedSlip(9, eId, "PRINTED", 42, "4.2", "2023-01-01 10:00");

        assertThat(recompute()).as("A が 5→1、他は 0 のまま").isEqualTo(1);
        assertThat(customer(aId).get("archived_transactions")).isEqualTo(1);
        assertThat(customer(eId).get("archived_transactions")).isEqualTo(0);
        assertThat(customer(bId).get("archived_transactions")).isEqualTo(0);
    }
}
