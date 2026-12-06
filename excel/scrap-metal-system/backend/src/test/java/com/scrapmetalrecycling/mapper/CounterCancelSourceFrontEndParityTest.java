package com.scrapmetalrecycling.mapper;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「なぜやり直したか」（/evolve v1 D1）の来源の語は 3 か所に住む:
 * 前端 {@code utils/counterCancelSource.ts}（PC が cancel_reason に書く語）・
 * 後端 {@link CounterUxEventRepository#RESTART_SOURCE}（その語を畳む CASE）・
 * 前端 {@code utils/counterUxStats.ts} の {@code SOURCE_LABEL}（統計の見出し）。
 * 片方だけ改名すると、取消は全部「その他」へ落ち、見出しは機械の語のまま出る —— 試験はどれも緑のまま。
 * 作法は {@code StoredFrontReasonFrontEndParityTest} と同じ（後端の試験から両端を読む）。
 */
@DisplayName("受付取消の来源の語: 前端の書く語・後端の CASE・統計の見出しが一致する")
class CounterCancelSourceFrontEndParityTest {

    private static final String CANCEL_SOURCE_TS = "../frontend/src/utils/counterCancelSource.ts";
    private static final String UX_STATS_TS = "../frontend/src/utils/counterUxStats.ts";

    private static final Pattern THEN_WORD = Pattern.compile("THEN '([A-Z_]+)'");
    private static final Pattern ELSE_WORD = Pattern.compile("ELSE '([A-Z_]+)'");
    private static final Pattern EXACT_REASON = Pattern.compile("cancel_reason = '([A-Z_]+)'");
    private static final Pattern FRONT_SOURCE = Pattern.compile("^\\s*\\w+: '([A-Z_]+)',", Pattern.MULTILINE);
    private static final Pattern LABEL_TABLE =
            Pattern.compile("const SOURCE_LABEL: Record<string, string> = \\{(.*?)\\n\\};", Pattern.DOTALL);
    private static final Pattern LABEL_KEY = Pattern.compile("^\\s*([A-Z_]+):", Pattern.MULTILINE);

    @Test
    @DisplayName("PC が書く語は、後端の CASE が完全一致で拾い、同じ語で数える")
    void frontWrittenWordsAreFoldedByBackend() {
        Set<String> front = collect(FRONT_SOURCE, readSource(CANCEL_SOURCE_TS));
        // 陽性対照: 抽出が空振りすると下の断言が空転して緑になる
        assertThat(front).contains("PC_CANCEL_STRIP", "PC_CANCEL_ZONE").hasSizeGreaterThanOrEqualTo(2);

        Set<String> exact = collect(EXACT_REASON, CounterUxEventRepository.RESTART_SOURCE);
        Set<String> then = collect(THEN_WORD, CounterUxEventRepository.RESTART_SOURCE);
        assertThat(exact).as("後端 CASE が完全一致で拾う語").containsAll(front);
        assertThat(then).as("後端 CASE が出す語").containsAll(front);
    }

    @Test
    @DisplayName("後端 CASE が出す語（ELSE を含む）と統計の見出しの鍵は同じ集合")
    void backendWordsAndLabelKeysMatch() {
        Set<String> backend = collect(THEN_WORD, CounterUxEventRepository.RESTART_SOURCE);
        backend.addAll(collect(ELSE_WORD, CounterUxEventRepository.RESTART_SOURCE));
        assertThat(backend).contains("EXPIRED", "UNKNOWN", "RESTART", "OTHER").hasSizeGreaterThanOrEqualTo(10);

        Matcher table = LABEL_TABLE.matcher(readSource(UX_STATS_TS));
        assertThat(table.find()).as("SOURCE_LABEL の表が見つかりません").isTrue();
        Set<String> labels = collect(LABEL_KEY, table.group(1));
        assertThat(labels).contains("PC_CANCEL_STRIP", "UNKNOWN").hasSizeGreaterThanOrEqualTo(10);

        assertThat(labels).isEqualTo(backend);
    }

    private static Set<String> collect(Pattern pattern, String text) {
        Set<String> words = new TreeSet<>();
        Matcher m = pattern.matcher(text);
        while (m.find()) words.add(m.group(1));
        return words;
    }

    /** {@code PlateConstantsFrontEndParityTest.readSource} と同じ作法（実行位置に依存しない） */
    private String readSource(String relativePath) {
        Path path = Paths.get(relativePath);
        if (!Files.exists(path)) path = Paths.get("backend").resolve(relativePath);
        assertThat(Files.exists(path)).as("ソースが見つかりません: " + relativePath).isTrue();
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new AssertionError("ソースを読めません: " + path, e);
        }
    }
}
