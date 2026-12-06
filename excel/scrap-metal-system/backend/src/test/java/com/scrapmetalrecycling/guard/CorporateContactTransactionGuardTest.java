package com.scrapmetalrecycling.guard;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 担当者名簿への記録が<b>伝票を巻き添えにしない</b>ことを、字面で留める（便5）。
 *
 * <h2>なぜ字面のガードで我慢しているか（正直に書く）</h2>
 *
 * <p>本来は動かして確かめたい。ところが実 DB のテスト（{@code CorporateContactRecordedIntegrationTest}）は
 * オブジェクトを手で組み立てているので <b>Spring の代理が挟まらず {@code @Transactional} が効かない</b> ——
 * {@code REQUIRES_NEW} を外す変異を入れても 7 例すべて緑のままだった（2026-09-20 実測）。
 * 動作で守るには {@code @SpringBootTest} で本物の文脈を起こす必要があり、
 * この 1 つの注釈のために毎回それを払うかは別の判断になる。</p>
 *
 * <h2>何が起きるか</h2>
 *
 * <p>既定の {@code REQUIRED} だと recorder の例外が呼び出し元と同じトランザクションを
 * rollback-only にする。recorder の中で catch しても手遅れで、外側が commit する瞬間に
 * {@code UnexpectedRollbackException} が飛び、<b>{@code attachSlip} の結び付けごと巻き戻る</b>。
 * 「合規の記録が失敗しても商売は止めない」と書いた設計が、実際には逆になる。</p>
 *
 * <p>⚠️ このガードは<b>注釈が消えたこと</b>しか言えない。伝播の意味が変わる別の書き換え
 * （例: catch を外す）には気づけないので、その 2 つも一緒に見る。</p>
 */
@DisplayName("便5: 名簿への記録は別トランザクション（伝票を巻き添えにしない）")
class CorporateContactTransactionGuardTest {

    private static final Path SOURCE = Path.of(
            "src/main/java/com/scrapmetalrecycling/service/CorporateContactRecorder.java");

    private String source() throws Exception {
        assertThat(SOURCE).as("守る対象のファイルが在ること（陽性対照）").exists();
        return Files.readString(SOURCE);
    }

    @Test
    @DisplayName("🔴 REQUIRES_NEW が付いている —— 外すと伝票が巻き戻る")
    void 別トランザクションで走る() throws Exception {
        assertThat(source())
                .as("recordIfCorporate は REQUIRES_NEW でなければならない")
                .contains("@Transactional(propagation = Propagation.REQUIRES_NEW)");
    }

    @Test
    @DisplayName("例外を握って呼び出し元へ返さない（握りを外すと伝票が止まる）")
    void 例外を外へ出さない() throws Exception {
        String s = source();
        assertThat(s).contains("catch (RuntimeException e)");
        assertThat(s).as("握ったうえで判断を返す").contains("return new CorporateContactDecision.Decision(");
    }

    @Test
    @DisplayName("氏名をログに書かない（監査には残すが、ログには個人情報を落とさない）")
    void ログに個人情報を書かない() throws Exception {
        String s = source();
        // 陽性対照: ログ自体は出している
        assertThat(s).contains("log.info(");
        // 氏名そのものを渡していない（長さだけ）
        assertThat(s).doesNotContain("c.idName().trim())");
        assertThat(s).contains("c.idName().trim().length()");
    }
}
