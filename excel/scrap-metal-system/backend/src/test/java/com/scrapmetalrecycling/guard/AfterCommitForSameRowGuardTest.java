package com.scrapmetalrecycling.guard;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 トランザクションの中から {@code REQUIRES_NEW} を<b>直接呼ばない</b>ことを留める。
 *
 * <h2>2026-09-20 に実ブラウザで起こした自己デッドロック</h2>
 *
 * <p>{@code markStep} は {@code @Transactional} で {@code counter_sessions} の行を
 * UPDATE し、<b>その行のロックを握ったまま</b> {@code identityBinder.bindIfPossible()} を
 * 直接呼んでいた。binder は {@code REQUIRES_NEW}（別トランザクション）で
 * <b>同じ行</b>を UPDATE しようとする —— 自分自身のロック解放を待ち、
 * 外側は binder の戻りを待つ。結果 {@code /counter-agent/step} が<b>永久に返らない</b>。
 * PostgreSQL の {@code pg_blocking_pids} で連鎖を実測して確定させた。</p>
 *
 * <h2>なぜテストで見つからなかったか</h2>
 *
 * <p>集成テストはオブジェクトを手で {@code new} するので Spring の代理が挟まらず、
 * {@code @Transactional} も {@code REQUIRES_NEW} も<b>効かない</b> ——
 * 入れ子トランザクションが存在しないから、デッドロックも起きない。
 * <b>実ブラウザから叩いて初めて出た</b>類の欠陥で、いまも動作では守れない。
 * だからここは字面で留める。字面しか見ていないことを承知のうえで置く。</p>
 */
@DisplayName("受付: 同じ行を触る後続処理はコミット後に回す（自己デッドロック防止）")
class AfterCommitForSameRowGuardTest {

    private static final Path SOURCE = Path.of(
            "src/main/java/com/scrapmetalrecycling/service/CounterSessionService.java");

    private String source() throws Exception {
        assertThat(SOURCE).as("守る対象が実在すること（陽性対照）").exists();
        return Files.readString(SOURCE);
    }

    /** コメントを外す —— この仓库は注意書きに禁止形そのものを書く */
    private static String code(String src) {
        return src.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("//[^\\n]*", "");
    }

    @Test
    @DisplayName("🔴 REQUIRES_NEW の 2 つはコミット後に回っている（直接呼ぶと固まる）")
    void 別トランザクションの呼び出しはコミット後() throws Exception {
        String c = code(source());
        // 陽性対照: 呼び出し自体は在る（1 ホップが落ちていない）
        assertThat(c).contains("identityBinder.bindIfPossible(");
        assertThat(c).contains("corporateContactRecorder.recordIfCorporate(");

        // 本題: どちらも afterCommit(...) の中に居ること
        Matcher m = Pattern.compile("afterCommit\\(\\s*\\(\\)\\s*->\\s*([A-Za-z]+)\\.")
                .matcher(c);
        StringBuilder wrapped = new StringBuilder();
        while (m.find()) {
            wrapped.append(m.group(1)).append(' ');
        }
        assertThat(wrapped.toString())
                .as("identityBinder は afterCommit で包む")
                .contains("identityBinder");
        assertThat(wrapped.toString())
                .as("corporateContactRecorder も afterCommit で包む")
                .contains("corporateContactRecorder");
    }

    @Test
    @DisplayName("afterCommit は同期が無いときその場で走る（経路が変わっても機能が消えない）")
    void 同期が無ければその場で走る() throws Exception {
        String c = code(source());
        assertThat(c).contains("isSynchronizationActive()");
        assertThat(c).as("同期が無いときは task.run() で実行する").contains("task.run()");
    }

    @Test
    @DisplayName("呼ばれる側が本当に REQUIRES_NEW であること（この守衛の前提）")
    void 呼ばれる側はREQUIRES_NEW() throws Exception {
        for (String f : new String[]{"CounterIdentityBinder", "CorporateContactRecorder"}) {
            Path p = Path.of("src/main/java/com/scrapmetalrecycling/service/" + f + ".java");
            assertThat(p).as(f + " が実在すること").exists();
            assertThat(Files.readString(p))
                    .as("%s は REQUIRES_NEW（でなければこの守衛の前提が崩れる）", f)
                    .contains("Propagation.REQUIRES_NEW");
        }
    }
}
