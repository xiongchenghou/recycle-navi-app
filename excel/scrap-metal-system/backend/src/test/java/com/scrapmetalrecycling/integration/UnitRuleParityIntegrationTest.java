package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.util.UnitRule;
import com.scrapmetalrecycling.util.UnitSql;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「単位は kg か 本 のみ」の規則は 3 か所に実装がある（SQL = UnitSql.EFFECTIVE_UNIT / Java = UnitRule /
 * フロント = utils/slipItemSummary.ts の snapshotUnit）。<b>同じ入力で同じ答え</b>を機械で固定する（A 指摘 2026-10-10）。
 * フロント側の同じ表は frontend/src/utils/slipItemSummary.test.ts の「3 実装の対照表」。<b>この表を変えるなら両方</b>。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("単位規則: SQL と Java の実装が同じ答えを返す")
class UnitRuleParityIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("unit_parity").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void connect() {
        jdbc = new JdbcTemplate(new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword()));
    }

    /** {入力 unit, 品名, 期待} — フロントの対照表と同じ行 */
    static final List<String[]> CASES = List.of(
            new String[]{null, "鉄くず", "kg"},
            new String[]{"", "鉄くず", "kg"},
            new String[]{"   ", "鉄くず", "kg"},
            new String[]{"\t\n\r\f\u000b　", "鉄くず", "kg"},
            new String[]{"　", "鉄くず", "kg"},
            new String[]{null, "廃タイヤ", "本"},
            new String[]{"", "タイヤ(大)", "本"},
            new String[]{"  ", "アルミホイール付きタイヤ", "本"},
            new String[]{"本", "鉄くず", "本"},
            new String[]{" 本 ", "鉄くず", "本"},
            new String[]{"kg", "廃タイヤ", "kg"},          // 明示された単位は変えない（タイヤでも）
            new String[]{"　kg　", "鉄くず", "kg"},
            new String[]{null, null, "kg"},
            // U+2003（em space）・NBSP は SQL の BTRIM 集合にも Java の trim 集合にも無い＝記録された単位として残る
            // （JS の trim() とは違うのでフロントは明示集合を使う。slipItemSummary.test.ts の同じ 2 行）
            new String[]{"\u2003", "鉄くず", "\u2003"},
            new String[]{"\u00a0", "廃タイヤ", "\u00a0"});

    @Test
    void sameAnswerForEveryInput() {
        List<String> diffs = new ArrayList<>();
        for (String[] c : CASES) {
            String java = UnitRule.effective(c[0], c[1]);
            String sql = jdbc.queryForObject(
                    "SELECT " + UnitSql.EFFECTIVE_UNIT + " FROM (SELECT 1 AS id, ?::text AS unit, ?::text AS product_name) si",
                    String.class, c[0], c[1]);
            if (!c[2].equals(java) || !c[2].equals(sql)) {
                diffs.add("unit=" + (c[0] == null ? "NULL" : "[" + c[0] + "]") + " name=" + c[1]
                        + " 期待=" + c[2] + " Java=" + java + " SQL=" + sql);
            }
        }
        assertThat(diffs).as("母数 %d 行・SQL と Java と期待がすべて一致", CASES.size()).isEmpty();
    }
}
