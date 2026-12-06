package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 受付セッションの読み出し SQL と RowMapper が<b>同じ列を指しているか</b>。
 *
 * <h2>なぜ要るか（2026-09-15 に実際に踏んだ）</h2>
 *
 * <p>{@code SessionRow} に 2 列足したとき、RowMapper には
 * {@code rs.getObject("details_confirmed_at", ...)} を書いたのに
 * {@code SELECT_ROW} の列並びに足し忘れた。結果は
 * <b>「column details_confirmed_at was not found in this ResultSet」で全経路 500</b>。</p>
 *
 * <p>🔴 <b>この欠陥は既存のテストを 1 件も落とさなかった。</b>
 * 単体テストは {@code JdbcTemplate} を替え玉にするので、
 * <b>SQL 文字列は一度も実行されない</b>（[[sql-guard-tests-never-execute-sql]]）。
 * 4216 例が全部緑のまま、実ブラウザで iPad が
 * 「ただいま接続できません」になって初めて判った。</p>
 *
 * <p>だから<b>文字列どうしを突き合わせる</b>。実 DB を立てずに、
 * 「読む列が SELECT に在るか」だけは機械で止められる。</p>
 */
class CounterSessionSqlContractTest {

    private static final Path SOURCE = Path.of(
            "src/main/java/com/scrapmetalrecycling/service/CounterSessionService.java");

    /** {@code rs.getXxx("列名")} / {@code rs.getObject("列名", 型)} を拾う */
    private static final Pattern READS = Pattern.compile("rs\\.get\\w+\\(\\s*\"([a-z_]+)\"");

    @Test
    @DisplayName("🔴 RowMapper が読む列は、必ず SELECT_ROW に並んでいる（替え玉テストでは絶対に判らない欠陥）")
    void everyColumnReadIsSelected() throws IOException {
        String src = Files.readString(SOURCE, StandardCharsets.UTF_8);

        String selectRow = between(src, "private static final String SELECT_ROW", "FROM counter_sessions");
        String rowMapper = between(src, "RowMapper<SessionRow> rowMapper", "private Optional<SessionRow> liveSessionOn");

        Set<String> read = new LinkedHashSet<>();
        Matcher m = READS.matcher(rowMapper);
        while (m.find()) read.add(m.group(1));

        // 母数を先に示す —— 0 件なら「合格」ではなく「何も見ていない」
        assertThat(read)
                .as("RowMapper が読んでいる列（0 件ならこの検査は空回りしている）")
                .hasSizeGreaterThan(10);

        Set<String> missing = new LinkedHashSet<>();
        for (String col : read) {
            // SELECT は "s.col" か "d.col"（預かりの読めた印だけ "i.col"・2026-10-17）の形で並ぶ
            if (!selectRow.contains("s." + col) && !selectRow.contains("d." + col) && !selectRow.contains("i." + col)) missing.add(col);
        }
        assertThat(missing)
                .as("RowMapper が読むのに SELECT_ROW に無い列（実行すると 500 になる）")
                .isEmpty();
    }

    @Test
    @DisplayName("陽性対照: 実在しない列を読ませれば、この検査は落ちる")
    void theCheckItselfCanFail() {
        String selectRow = "SELECT s.id, s.step FROM counter_sessions";
        String rowMapper = "rs.getObject(\"id\", UUID.class), rs.getString(\"zzz_not_selected\")";
        Set<String> read = new LinkedHashSet<>();
        Matcher m = READS.matcher(rowMapper);
        while (m.find()) read.add(m.group(1));
        assertThat(read).contains("zzz_not_selected");
        assertThat(selectRow.contains("s.zzz_not_selected")).isFalse();
    }

    private static String between(String src, String from, String to) {
        int a = src.indexOf(from);
        assertThat(a).as("目印 '" + from + "' が見つからない（改名したらこの検査も直す）").isNotNegative();
        int b = src.indexOf(to, a);
        assertThat(b).as("目印 '" + to + "' が見つからない").isNotNegative();
        return src.substring(a, b);
    }
}
