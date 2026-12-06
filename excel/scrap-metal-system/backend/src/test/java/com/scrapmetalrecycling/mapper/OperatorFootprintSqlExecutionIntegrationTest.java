package com.scrapmetalrecycling.mapper;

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
import java.sql.SQLException;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

/**
 * 痕跡照会 SQL が<b>実 PostgreSQL で本当に実行できる</b>ことを確かめる。
 *
 * <h2>なぜ要るのか（導入時に実際に踏んだ）</h2>
 * <p>{@code OperatorDeletionServiceTest} は Mapper を mock するので、
 * <b>SQL の中身は一文字も検証しない</b>。{@code OperatorFootprintSqlScopeTest} は
 * SQL を文字列として見るだけで、<b>その列が実在するかは知らない</b>。
 * 結果、単体テストが全部緑のまま
 * {@code price_publish_error_receipts.acknowledged_by_operator_id}
 * という<b>存在しない表・存在しない列</b>を参照する SQL が通ってしまい、
 * 画面を開いた瞬間に 500 になった
 * （実際の列は {@code excel_emergency_reminders.acknowledged_by_operator_id}。
 * schema.sql を grep して {@code ALTER TABLE} を直前の {@code CREATE TABLE} に
 * 誤って結び付けたのが原因）。</p>
 *
 * <p>だから<b>実 DB に対して各問い合わせを 1 回ずつ流す</b>。件数は 0 でよい —
 * ここが見たいのは「文法と列名が実在の schema と噛み合っているか」だけ。
 * 痕跡照会は 6 本あり、うち 2 本は 10 個の表を跨ぐ。1 つでも表名を間違えると
 * 削除の判定が丸ごと 500 になり、<b>「消せないはずの人が消せるか」以前に
 * 画面が使えなくなる</b>。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("痕跡照会 SQL: 実 DB で実行できる（列名・表名が実在する）")
class OperatorFootprintSqlExecutionIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("footprint_test")
                    .withUsername("test")
                    .withPassword("test");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void migrate() throws SQLException {
        DataSource ds = new SimpleDriverDataSource(
                new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds)
                .locations("classpath:db/migration")
                .load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    /**
     * {@link OperatorFootprintMapper} の SQL をそのまま実 DB へ流す。
     *
     * <p>アノテーションから SQL を取り出して {@code #{...}} を {@code ?} に替えるので、
     * <b>Mapper を書き換えたらこのテストが自動的に新しい SQL を見る</b>
     * （SQL をテスト側に写すと、写した時点の姿しか守れない）。</p>
     */
    private void assertRunnable(String methodName, Object... params) {
        String sql = SqlOf.select(methodName).replaceAll("#\\{\\w+\\}", "?");
        assertThatCode(() -> jdbc.queryForObject(sql, Long.class, params))
                .as("%s の SQL が実 DB で実行できない（表名・列名が実在しない疑い）%n%s", methodName, sql)
                .doesNotThrowAnyException();
    }

    @Test
    @DisplayName("痕跡を数える 6 本すべてが実 DB で実行できる")
    void allFootprintQueriesRunAgainstRealSchema() {
        assertRunnable("countSlipsByOperatorName", "誰も居ない名前", 999999L);
        assertRunnable("countSlipAuditLogs", 999999L, "誰も居ない名前", 999999L);
        assertRunnable("countCashAuditLogs", "誰も居ない名前", 999999L);
        assertRunnable("countCapabilityRecords", "no-such-login-code");
        // この 2 本が 10 個の表を跨ぐ — 導入時に壊れていたのはこちら
        assertRunnable("countPricePublishActions", 999999L, 999999L, 999999L, 999999L, 999999L);
        assertRunnable("countExcelEmergencyActions", 999999L, 999999L, 999999L, 999999L, 999999L, 999999L);
    }

    @Test
    @DisplayName("付属データの件数照会も実 DB で実行できる")
    void attachmentQueriesRunAgainstRealSchema() {
        assertRunnable("countFavorites", 999999L);
        assertRunnable("countDrafts", 999999L);
    }

    /**
     * <b>後から増える capability も痕跡として数える</b>ことを実データで確かめる。
     *
     * <p>PIN 関卡が {@code PIN_RESET}（他人の PIN を再設定できる権限）を足す。
     * この表は <b>{@code login_code} が鍵</b>で、しかも本番リセットの
     * {@code reset-for-golive.sh} では <b>KEEP に入っていて TRUNCATE されない</b>
     * （＝権限はリセットを跨いで残る。V44 の設計意図どおり）。
     * つまり「PIN_RESET を持つ makoto を物理削除 → 同じ login_code で作り直す」と、
     * <b>新しい makoto が PIN_RESET を継承する</b>。</p>
     *
     * <p>SQL ガードは「capability 名で絞っていない」ことしか言えない。
     * ここでは<b>実際に PIN_RESET の行を入れて数えられるか</b>を見る。</p>
     */
    @Test
    @DisplayName("PIN_RESET のような後発の権限も痕跡として数える — 種類を問わない")
    void laterAddedCapabilitiesAreAlsoCounted() {
        String sql = SqlOf.select("countCapabilityRecords").replaceAll("#\\{\\w+\\}", "?");

        jdbc.update("INSERT INTO operator_capabilities (login_code, capability, granted_at) "
                + "VALUES ('pin-reset-holder', 'PIN_RESET', now())");
        // 撤回済みでも数える（login_code 再利用で継承される穴を塞ぐため）
        jdbc.update("INSERT INTO operator_capabilities (login_code, capability, granted_at, revoked_at) "
                + "VALUES ('revoked-holder', 'PIN_RESET', now(), now())");

        assertThat(jdbc.queryForObject(sql, Long.class, "pin-reset-holder"))
                .as("PIN_RESET だけ持つ操作員が「痕跡なし」と判定されると、物理削除できてしまう")
                .isEqualTo(1L);
        assertThat(jdbc.queryForObject(sql, Long.class, "revoked-holder"))
                .as("撤回済みの PIN_RESET も数えないと、削除→同 login_code で再作成した別人が継承する")
                .isEqualTo(1L);
        assertThat(jdbc.queryForObject(sql, Long.class, "nobody"))
                .as("付与記録の無い login_code は 0 でなければならない（何でも 1 を返す壊れ方の検出）")
                .isEqualTo(0L);
    }

    @Test
    @DisplayName("削除は operator_capabilities を消さない — 消すと再作成後に誰も権限を持てなくなる")
    void deletionNeverRemovesCapabilities() {
        for (String m : new String[]{"deleteFavorites", "deleteDrafts", "deleteProfile", "deleteOperator"}) {
            String sql = java.util.Arrays.stream(OperatorFootprintMapper.class.getDeclaredMethods())
                    .filter(x -> x.getName().equals(m)).findFirst()
                    .map(x -> String.join(" ", x.getAnnotation(org.apache.ibatis.annotations.Delete.class).value()))
                    .orElseThrow();
            assertThat(sql)
                    .as("%s が operator_capabilities を消している。"
                            + "PIN_RESET を持つ makoto を作り直したとき、誰も PIN を再設定できなくなる", m)
                    .doesNotContain("operator_capabilities");
        }
    }

    @Test
    @DisplayName("SQL が触る表がすべて実在する — 存在しない表を参照していない")
    void everyReferencedTableExists() {
        List<String> referenced = SqlOf.tablesReferencedByFootprintQueries();
        assertThat(referenced).as("参照している表を 1 つも拾えていない（抽出が壊れている）").isNotEmpty();

        for (String table : referenced) {
            Integer found = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.tables "
                            + "WHERE table_schema='public' AND table_name=?", Integer.class, table);
            assertThat(found).as("SQL が参照している表 %s が schema に存在しない", table).isEqualTo(1);
        }
    }

    /** Mapper のアノテーションから SQL を読む小道具 */
    private static final class SqlOf {
        static String select(String methodName) {
            return java.util.Arrays.stream(OperatorFootprintMapper.class.getDeclaredMethods())
                    .filter(m -> m.getName().equals(methodName))
                    .findFirst()
                    .map(m -> String.join(" ", m.getAnnotation(org.apache.ibatis.annotations.Select.class).value()))
                    .orElseThrow(() -> new AssertionError("メソッドが無い: " + methodName));
        }

        static List<String> tablesReferencedByFootprintQueries() {
            java.util.regex.Pattern from = java.util.regex.Pattern.compile("FROM\\s+([a-z_]+)");
            java.util.Set<String> tables = new java.util.TreeSet<>();
            for (var m : OperatorFootprintMapper.class.getDeclaredMethods()) {
                var sel = m.getAnnotation(org.apache.ibatis.annotations.Select.class);
                var del = m.getAnnotation(org.apache.ibatis.annotations.Delete.class);
                String sql = sel != null ? String.join(" ", sel.value())
                        : del != null ? String.join(" ", del.value()) : null;
                if (sql == null) continue;
                var matcher = from.matcher(sql);
                while (matcher.find()) tables.add(matcher.group(1));
            }
            return List.copyOf(tables);
        }
    }
}
