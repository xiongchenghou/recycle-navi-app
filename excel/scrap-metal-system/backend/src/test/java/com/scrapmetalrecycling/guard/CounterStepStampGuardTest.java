package com.scrapmetalrecycling.guard;

import com.scrapmetalrecycling.service.CounterStep;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 <b>法定の本人確認時刻が、前端と後端の「暗黙の約束」1 本で支えられている</b>。
 *
 * <p>後端の {@code markStep} は<b>偏移口径</b> —— 引数は「<b>これから入る段</b>」で、
 * 刻むのは<b>その一つ前の段</b>の列（PROFILE へ入る ＝ 本人確認が済んだ）。
 * 同じ表の同じ列を書くもう一人（{@code confirm}）は<b>逆の口径</b> ——
 * 引数は「<b>いま終わった段</b>」。<b>型も値域も引数名も同じで、意味だけが反対</b>。</p>
 *
 * <p><b>2026-09-20（便6）: 対応表の手書きを廃した。</b>順序も 2 つの口径も
 * {@code CounterStep} の宣言順 1 か所から出る（{@code confirmedColumn} / {@code enteredColumn}）。
 * 実際に刻まれる列が正しいかは<b>実 DB のふるまい</b>で見る
 * （{@code CounterStepStampIntegrationTest}）—— 字面で見られるのは
 * 「前端と後端がまだ同じ約束に乗っているか」だけなので、このファイルはそこに絞る。</p>
 *
 * <h2>この守衛が居る理由</h2>
 *
 * <p>前端は「客が証明書の頁を抜けたら {@code advance('PROFILE')}」で本人確認時刻を刻んでいる。
 * これは<b>上の対応表が変わらないこと</b>に乗っている。段の順序を
 * {@code IDENTITY → PROFILE → SIGNATURE → DETAILS} へ変える計画が在り、そのとき
 * 後端だけ直すと<b>前端の刻印が間違った列へ落ちる</b> —— しかも画面は何も言わない。</p>
 *
 * <p>人の申し送りでは守れない（どちらかが忘れれば終わり）ので、機械で結ぶ。
 * <b>片方だけ変えたらここが赤くなる。</b></p>
 *
 * <h2>⚠️ なぜ前端ではなく後端に住んでいるか</h2>
 *
 * <p>最初 {@code frontend/src/utils/counterStepStamp.guard.test.ts} に置き、
 * {@code node:fs} で Java を読んでいた。<b>手元では緑・CI だけ赤</b>になった（2026-09-19）——
 * 前端は {@code @types/node} を依存に持たないのに、TypeScript が typeRoots を
 * <b>祖先ディレクトリまで遡って</b> {@code /Users/kuma/node_modules/@types/node} を拾っていたため。
 * CI の素の検出にはそれが無い。{@code ?raw} で後端を読む手も使えない
 * （パッケージ外の import は Vercel の {@code tsc -b} だけが TS2307 で落ちる:
 * 記憶 `vercel-cli-uploads-package-dir-only`）。
 * <b>後端のテストなら両方をただのファイルとして読める</b> ——
 * {@code PlateConstantsFrontEndParityTest} / {@code StrandedReasonLengthGuardTest} と同じ作法。</p>
 */
@DisplayName("段の刻印は前端と後端の約束で成り立っている")
class CounterStepStampGuardTest {

    private static final String BACKEND =
            "src/main/java/com/scrapmetalrecycling/service/CounterSessionService.java";
    private static final String FRONTEND = "../frontend/src/pages/CounterTabletPage.tsx";

    @Test
    @DisplayName("陽性対照: 両端のソースを実際に読めている（読めないまま緑になるのを防ぐ）")
    void bothSourcesAreActuallyReadable() {
        // 🔴 空文字のまま下の断言を走らせると「無い」と「読めていない」が
        //    区別できず、全部緑になる（記憶: `zero-data-turns-count-checks-all-green`）
        String java = readSource(BACKEND);
        assertThat(java.length()).as("後端のソースが実体を持つ").isGreaterThan(1000);
        assertThat(java).contains("class CounterSessionService");
        assertThat(java).contains("public void markStep(");

        String tsx = readSource(FRONTEND);
        assertThat(tsx.length()).as("前端のソースが実体を持つ").isGreaterThan(1000);
    }

    /**
     * 🔴 段の並びは<b>宣言順 1 か所</b>。ここが変わると前端の刻印が別の列へ落ちるので、
     * 並べ替える便では<b>この試験が赤くなってから</b>前端を直す。
     */
    @Test
    @DisplayName("🔴 段の並びは IDENTITY → PROFILE → SIGNATURE → DETAILS → DONE")
    void theStepOrderIsTheOneTheFrontEndAssumes() {
        // 2026-09-20 に署名と明細を入れ替えた（§7.2d-2）。署名は<b>本人確認の申告</b>に対する物で、
        // 金額に対する物ではない —— 係員が計量している間に署名まで済ませられる
        assertThat(CounterStep.values()).containsExactly(
                CounterStep.IDENTITY, CounterStep.PROFILE, CounterStep.SIGNATURE,
                CounterStep.DETAILS, CounterStep.DONE);
        assertThat(CounterStep.PROFILE.enteredColumn())
                .as("PROFILE へ入る ＝ 本人確認が済んだ（前端の advance('PROFILE') がこれに乗る）")
                .isEqualTo("identity_confirmed_at");
    }

    @Test
    @DisplayName("🔴 偏移は手書きしない（対応表が 2 か所に増えると片方だけ直る）")
    void theOffsetIsDerivedNotHandWritten() {
        String java = readSource(BACKEND);
        assertThat(java)
                .as("markStep は段から列を貰う")
                .contains("entering.enteredColumn()");
        assertThat(java)
                .as("confirm は段自身の列を貰う")
                .contains("confirmed.confirmedColumn()");
        assertThat(java)
                .as("手書きの対応表が戻ってきていない")
                .doesNotContain("case \"PROFILE\" -> \"identity_confirmed_at\"");
    }

    @Test
    @DisplayName("前端は確認頁へ入る唯一の口で本人確認時刻を撃つ")
    void theFrontEndFiresOnLeavingTheDocumentFace() {
        String source = readSource(FRONTEND);
        int entry = source.indexOf("const enterConfirmFace = useCallback");
        assertThat(entry).as("確認頁の共通入口がある").isGreaterThan(-1);
        String helper = source.substring(entry, Math.min(source.length(), entry + 260));
        assertThat(helper)
                .as("確認頁へ入る時刻記録は共通入口で行う")
                .contains("setProfilePage('confirm')", "advance('PROFILE')");
        // #427: 登録形式は確認頁上の切替になった。旧kind頁のelse文ではなく、
        // 実際の読取出口と証件なし申告の出口をそれぞれ確認する。
        String afterScan = source.substring(source.indexOf("const enterAfterScan = useCallback"),
                source.indexOf("const handleRead = useCallback"));
        assertThat(afterScan)
                .as("証明書を読んだ出口は共通入口を通る")
                .contains("if (page === 'confirm') { enterConfirmFace(); return; }");
        String selection = source.substring(source.indexOf("const chooseRegistration = useCallback"),
                source.indexOf("const enterAfterScan = useCallback"));
        assertThat(selection)
                .as("証明書なしの明示申告も共通入口を通る")
                // B2: 銅なし 1 万円未満で証件を読まない便（nameSign）も同じ申告の出口を通る
                .contains("resolveCounterIdFace({ hasIdDoc: false, route: display.idExitRoute, nameSign }) === 'DECLARE'",
                        "enterConfirmFace(); return;");
        String code = source.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("(?m)(^|[^:])//.*$", "$1");
        assertThat(code.split("setProfilePage\\('confirm'\\)", -1))
                .as("時刻を撃たずに頁だけ移す第二の入口を作らない")
                .hasSize(2);
    }

    @Test
    @DisplayName("2 つの口径は反対のまま —— 同じ段を渡すと違う列が出る")
    void thetwoConventionsStayOpposite() {
        // confirm は「いま終わった段」、markStep は「これから入る段」
        assertThat(CounterStep.PROFILE.confirmedColumn()).isEqualTo("profile_confirmed_at");
        assertThat(CounterStep.PROFILE.enteredColumn()).isEqualTo("identity_confirmed_at");
    }

    /** {@code StrandedReasonLengthGuardTest.readSource} と同じ作法（実行位置に依存しない） */
    private String readSource(String relativePath) {
        Path path = Paths.get(relativePath);
        if (!Files.exists(path)) {
            path = Paths.get("backend").resolve(relativePath);
        }
        assertThat(Files.exists(path)).as("ソースが見つかりません: " + relativePath).isTrue();
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new AssertionError("ソースを読めません: " + path, e);
        }
    }
}
