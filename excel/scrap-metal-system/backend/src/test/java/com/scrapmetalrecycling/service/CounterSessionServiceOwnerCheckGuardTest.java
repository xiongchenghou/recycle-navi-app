package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 担当者照合（受付を開いた操作員本人か管理者だけ）は {@link CounterSessionService#requireSessionOwner} 1 か所に置く。
 *
 * <p>2026-11-18 まで同じ 2 行が 6 か所に書き写されていた。書き写しは「1 か所だけ直して残りが古いまま」になる
 * （作廃の防護で 2026-08 に繰り返した形）。この守衛は ①5 つの口がそれぞれ本方法を呼んでいること
 * ②書き写しの形が本体の外へ戻っていないこと を見る。挙動は既存の結合試験
 * （{@code CounterReceptionRecoveryIntegrationTest} / {@code CounterWeighingItemsIntegrationTest} など）が守る。</p>
 *
 * <p>{@code recoverSession} だけは担当者 null を判定しない形だった（null なら NPE）。列 {@code counter_sessions.operator_id} は
 * V93 から NOT NULL なので実際には起きないが、6 つ目も同じ本方法へ寄せて出どころを 1 つにした（2026-11-18・5.0 指示）。</p>
 */
class CounterSessionServiceOwnerCheckGuardTest {

    private static final Path SOURCE = Path.of(
            "src/main/java/com/scrapmetalrecycling/service/CounterSessionService.java");
    private static final String MESSAGE = "他の操作員の受付です。担当者または管理者に確認してください";
    /** 担当者照合を通す口 */
    private static final List<String> CALLERS = List.of(
            "operateFromPc", "recoveryResult", "recoverSession", "updateWeighingItems", "recordContactWaiver",
            "recordIpadUnavailableFromPc");

    @Test
    @DisplayName("🔴 担当者照合は requireSessionOwner の 1 か所だけ —— 6 つの口が呼び、書き写しは本体の外に無い")
    void everyOwnerCheckGoesThroughOneMethod() throws IOException {
        String src = Files.readString(SOURCE, StandardCharsets.UTF_8);
        assertThat(src.length()).as("本体を読めていること（空振りの緑を防ぐ）").isGreaterThan(100_000);

        for (String method : CALLERS) {
            assertThat(body(src, method)).as(method + " は担当者照合を requireSessionOwner に任せる")
                    .contains("requireSessionOwner(actor, ")
                    .doesNotContain(MESSAGE);
        }
        assertThat(count(src, "requireSessionOwner(actor, ")).as("呼ぶ口は 6 つ").isEqualTo(CALLERS.size());

        String helper = body(src, "requireSessionOwner");
        assertThat(helper).contains("actor.isAdmin()").contains("owner == null").contains(MESSAGE);
        assertThat(count(src, MESSAGE)).as("担当者照合の文言は本体の 1 か所だけ（書き写していない）").isEqualTo(1);
    }

    /** 方法の宣言から次の方法の宣言（4 字下げの public/private/static/@）までを、多重定義ぶん全部つないで返す */
    private static String body(String src, String method) {
        Matcher m = Pattern.compile("\\n    (?:public |private |protected |static |final )+[^\\n=;(]*\\b"
                + Pattern.quote(method) + "\\(").matcher(src);
        Pattern nextDecl = Pattern.compile("\\n    (?:public|private|protected|static|@)");
        StringBuilder out = new StringBuilder();
        while (m.find()) {
            Matcher next = nextDecl.matcher(src);
            int end = next.find(m.end()) ? next.start() : src.length();
            out.append(src, m.start(), end);
        }
        assertThat(out).as(method + " の宣言が見つかること").isNotEmpty();
        return out.toString();
    }

    private static long count(String src, String needle) {
        long n = 0;
        for (int i = src.indexOf(needle); i >= 0; i = src.indexOf(needle, i + needle.length())) n++;
        return n;
    }
}
