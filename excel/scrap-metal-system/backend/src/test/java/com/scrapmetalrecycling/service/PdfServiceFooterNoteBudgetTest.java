package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.font.PdfFontFactory;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link PdfService.FooterNoteBudget} の単体テスト（Fix round 1, 2026-09-03 大王裁定
 * 「紙が詰まった伝票だけ番号を省く」の見積り式そのものを固定する）。
 *
 * <p>{@code PdfServiceCustomerRegistrationTest} は実際に PDF を組んで結果（脚注が残るか・
 * 番号が省かれるか）を見るのに対し、ここは見積り関数の<b>入力→出力の算術</b>だけを
 * 直接固定する。壊れると、まず先にこちらが赤くなるはず。</p>
 */
@DisplayName("FooterNoteBudget.estimateSlackPt — pulldown 吸収可否の見積り式")
class PdfServiceFooterNoteBudgetTest {

    private static PdfFont font;

    @BeforeAll
    static void loadFont() throws Exception {
        // PdfService.loadJapaneseFont() と同じ classpath 内蔵フォントを、同じ読み方で使う
        // （実際に幅を測る計算なので、本番と別のフォントで測ると値がずれる）。
        byte[] fontBytes = PdfService.class.getResourceAsStream("/fonts/NotoSansCJKjp-Regular.otf")
                .readAllBytes();
        font = PdfFontFactory.createFont(fontBytes, "Identity-H");
    }

    /** 基準余白を測ったときの会社情報の行数。{@link PdfService.FooterNoteBudget#BASELINE_COMPANY_INFO_LINES} と同じ。 */
    // ⚠️ 第 6 引数の 0f は「朱印なし」。2026-09-18 に 5 引数の重載を削除したので明示が必須。
    //    この試験は見積り式そのものを見るので朱印の逃げは 0 でよい（朱印ありの経路は
    //    PdfServiceDeductionTest#theStampShortfallIsSubtractedFromTheBudget が差分で押さえている）。
    private static final int BASE_LINES = PdfService.FooterNoteBudget.BASELINE_COMPANY_INFO_LINES;

    private static CompanySettings.CompanySettingsBuilder prod() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)")
                .postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282")
                .phone("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)");
    }

    /**
     * <b>行数の実測を釘付けにする。</b> 見積り式は今や「行数 × 9.88pt」なので、
     * 行数の数え方が描画とずれた瞬間に脚注が落ちる。だから4通りを実測で固定する。
     *
     * <p>2026-09-03 の査読で見つかった穴そのもの: 旧式は「会社の登録番号があれば +1行」
     * という定数で、<b>印章の有無</b>を見ていなかった。印章があると折返し幅が
     * 208.71pt → 145.04pt に縮み、本番の TEL＋営業時間 がそれだけで2行に割れる。</p>
     */
    @Test
    @DisplayName("⭐ 会社情報の行数 — 印章と登録番号の4通りを実測で固定する")
    void companyInfoLineCountsAcrossStampAndRegistration() {
        int noStampNoReg   = PdfService.companyInfoLines(prod().build(), font, false).size();
        int stampNoReg     = PdfService.companyInfoLines(prod().build(), font, true).size();
        int noStampWithReg = PdfService.companyInfoLines(
                prod().registrationNumber("T1021001076992").build(), font, false).size();
        int stampWithReg   = PdfService.companyInfoLines(
                prod().registrationNumber("T1021001076992").build(), font, true).size();

        assertThat(noStampNoReg)
                .as("基準（印章なし・登録番号なし）— BASE_SLACK_PT を測った形")
                .isEqualTo(PdfService.FooterNoteBudget.BASELINE_COMPANY_INFO_LINES);
        // 🔴 2026-09-17: 会社情報を 6.5 → 8pt へ上げた便で、印章の有無は行数を変えなくなった。
        //    8pt では「TEL/FAX:…　8:00-19:00…」が 216.5pt で、印章なしの budget 191.8pt にも
        //    収まらないため、どちらも 3 行になる。以前は 2 行／3 行に分かれていた。
        //    <b>「印章があると1行増える」は旧字号での事実であって、守るべき仕様ではない。</b>
        //    守るべきなのは下の「行数が増えたら余白が減る」ほう。
        assertThat(stampNoReg)
                .as("印章あり・登録番号なし = 今の本番。字号を上げて以降は基準と同じ3行")
                .isEqualTo(noStampNoReg);
        // 8pt では登録番号は TEL の行へ同居できる（印章が無ければ budget 191.8pt に対し 187.7pt）
        assertThat(noStampWithReg)
                .as("印章なし・登録番号あり — 8pt でも TEL の行へ同居できるので増えない")
                .isEqualTo(noStampNoReg);
        // 印章があると budget が 139.2pt まで狭まり、逃げ道の「登録:」表記(163pt)でも入らない
        assertThat(stampWithReg)
                .as("印章あり・登録番号あり — 字号を固定したままなら4行に膨らむ")
                .isEqualTo(noStampNoReg + 1);
    }

    @Test
    @DisplayName("⭐ 会社情報は自動で縮んで3行に収まる — 脚注を落とさないための最後の砦")
    void companyInfoShrinksInsteadOfGrowingToFourLines() {
        // 🔴 2026-09-17 に入れた companyInfoSize の守衛。これが無いと、大王が設定画面で
        //    会社の登録番号を入れた日に会社情報が4行へ膨らみ、フッター注記（印紙代・価格説明）が
        //    99mm の崖から<b>無言で</b>落ちる。字が 1.5pt 小さくなるのは目に見える劣化、
        //    注記が消えるのは誰にも見えない事故なので、前者を選ぶという判断そのもの。
        CompanySettings withReg = prod().registrationNumber("T1021001076992").build();

        float sizeWithReg = PdfService.companyInfoSize(withReg, font, true);
        float sizeBase    = PdfService.companyInfoSize(prod().build(), font, true);

        assertThat(sizeBase).as("本番の設定（登録番号なし）では縮まない＝上限のまま")
                .isEqualTo(8f);
        assertThat(sizeWithReg).as("登録番号を入れると縮む").isLessThan(sizeBase);

        assertThat(PdfService.companyInfoLines(withReg, font, true, sizeWithReg).size())
                .as("縮めた結果、行数の上限（3行）に収まっていること")
                .isLessThanOrEqualTo(PdfService.FooterNoteBudget.BASELINE_COMPANY_INFO_LINES);
    }

    @Test
    @DisplayName("会社情報が1行増えるごとに見積り余白が減り、いずれ pulldown を吸収できなくなる")
    void extraCompanyInfoLineReducesEstimatedSlack() {
        // 🔴 この試験はもともと「印章の有無」で行数の差を作っていたが、2026-09-17 に
        //    字号を上げて以降どちらも 3 行になり、差が 0 になって<b>空転していた</b>。
        //    印章は行数を変える<b>一因</b>にすぎず、この式が見ているのは行数そのもの。
        //    行数を直接渡す形にして、意図（行が増える→余白が減る→いずれ諦める）を守る。
        int baseline = PdfService.FooterNoteBudget.BASELINE_COMPANY_INFO_LINES;

        float atBaseline = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, baseline, true, 0f);
        float oneMore    = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, baseline + 1, true, 0f);

        assertThat(atBaseline - oneMore)
                .as("1行ぶんの差")
                .isEqualTo(PdfService.FooterNoteBudget.COMPANY_INFO_LINE_COST_PT);
        assertThat(PdfService.FooterNoteBudget.canAffordPulldown(atBaseline))
                .as("基準の行数なら pulldown を吸収できる").isTrue();

        // 🔴 翻転点は版面とともに動く。2026-09-17 に明細の行送りを固定して 9.8pt 返したので、
        //    「1 行増えただけ」では倒れなくなった（BASE_SLACK_PT 9.4 → 24.2）。
        //    <b>倒れること自体</b>を確かめたいので、倒れるところまで行を増やす。
        //    ここが「何行で倒れるか」を版面の実態として記録している。
        int linesUntilFlip = baseline;
        while (linesUntilFlip < baseline + 10
                && PdfService.FooterNoteBudget.canAffordPulldown(
                        PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, linesUntilFlip, true, 0f))) {
            linesUntilFlip++;
        }
        // 🔴 2026-09-18: 翻転点が 1 行手前へ戻った。BASE_SLACK_PT を実測し直したら
        //    24.2 ではなく <b>8.4pt</b> だった —— 24.2 は<b>脚注の無い区画</b>を測った値で、
        //    注記を載せているのは区2 だけ。つまり 2026-09-17 の「1 行では倒れなくなった」は
        //    改善ではなく<b>測り間違い</b>で、その間ずっと区2 の注記を落とす側へ倒れていた。
        assertThat(linesUntilFlip)
                .as("会社情報が何行になると番号を諦める側へ倒れるか（版面が変われば動く）")
                .isEqualTo(baseline + 1);
        assertThat(PdfService.FooterNoteBudget.canAffordPulldown(
                        PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, baseline + 1, true, 0f)))
                .as("1行増えると吸収できない ＝ 番号を諦める側へ倒れる").isFalse();
    }

    @Test
    @DisplayName("基準ケース(明細1行・備考なし・会社にも登録番号なし)は BASE_SLACK_PT そのもの")
    void baselineMatchesBaseSlack() {
        float slack = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, BASE_LINES, true, 0f);
        assertThat(slack).isEqualTo(PdfService.FooterNoteBudget.BASE_SLACK_PT);
    }

    @Test
    @DisplayName("明細の行数は見積りに効く — 5行を超えると1行あたり DETAIL_ROW_COST_PT だけ減る")
    void itemCountMovesTheEstimateBeyondTheMinimumRows() {
        // 🔴 2026-09-18 に反転した。以前ここは「品目数は寄与しない」と断言していたが、
        //    行数可変（5/6/7行・大王裁定）にしたことで<b>寄与するようになった</b>。
        //    明細ブロックの合計は一定に見えても、<b>罫線の太さは setMinHeight に含まれない</b>ので
        //    行が増えた分だけ背が伸びる（実測: 区2 の余白が 5行 8.43 / 6行 7.03 / 7行 5.63pt）。
        float five  = PdfService.FooterNoteBudget.estimateSlackPt(font, 5, null, BASE_LINES, true, 0f);
        float one   = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, BASE_LINES, true, 0f);
        float six   = PdfService.FooterNoteBudget.estimateSlackPt(font, 6, null, BASE_LINES, true, 0f);
        float seven = PdfService.FooterNoteBudget.estimateSlackPt(font, 7, null, BASE_LINES, true, 0f);

        assertThat(one).as("1品目でも紙は5行刷るので、5行と同じ").isEqualTo(five);
        // ⚠️ <b>定数で定数を断言しない。</b> 最初 DETAIL_ROW_COST_PT と突き合わせて書いたが、
        //    それだと定数を 0 にしても両辺が 0 になって緑のまま＝何も守っていなかった
        //    （変異で確認済み）。区2 の余白を実測した値 1.4pt をそのまま釘にする
        //    （実測 2026-09-18: 5行 8.43 / 6行 7.03 / 7行 5.63pt）。
        var offset = org.assertj.core.data.Offset.offset(0.01f);
        assertThat(five - six).as("6行目の費用(pt)・実測値").isCloseTo(1.4f, offset);
        assertThat(six - seven).as("7行目の費用(pt)・実測値").isCloseTo(1.4f, offset);
    }

    @Test
    @DisplayName("会社設定の登録番号があると、ちょうど COMPANY_INFO_LINE_COST_PT だけ減る")
    void companyRegistrationCostsExactlyOneLine() {
        float without = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, BASE_LINES, true, 0f);
        float with = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, BASE_LINES + 1, true, 0f);
        assertThat(without - with).isEqualTo(PdfService.FooterNoteBudget.COMPANY_INFO_LINE_COST_PT);
    }

    @Test
    @DisplayName("備考が短い(1行相当)うちは無料 — null と同じ見積りになる")
    void shortRemarksAreFree() {
        float withNull = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, BASE_LINES, true, 0f);
        float withShort = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, "軽トラ1台分。", BASE_LINES, true, 0f);
        assertThat(withShort).isEqualTo(withNull);
    }

    @Test
    @DisplayName("備考が2行相当まではまだ無料（FREE_REMARKS_LINES=2）")
    void twoLinesOfRemarksStillFree() {
        // stampDutyBoxApplies=true の狭い列幅でも、実務でよくある2行程度の備考なら無料。
        String twoLineRemarks = "軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。";
        float slack = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, twoLineRemarks, BASE_LINES, true, 0f);
        assertThat(slack).isEqualTo(PdfService.FooterNoteBudget.BASE_SLACK_PT);
    }

    @Test
    @DisplayName("⭐ 備考は字号のほうが縮むので、下限に達するまで見積りを 1pt も動かさない")
    void remarksCostNothingWhileTheTypeCanStillShrink() {
        // 🔴 2026-09-18 大王裁定（remarksSize）で意味が反転した。
        //    以前は「3行目から 1 行ぶん減る」だったが、いまは<b>備考が伸びると字が縮む</b>ので
        //    フッターの背は伸びず、余白も減らない。減り始めるのは<b>下限 6.0pt でも
        //    収まらなくなってから</b>。これは甘くしたのではなく、<b>紙の実態が変わった</b>。
        String unit = "軽トラ2台分・雨天のため水分控除ありです"; // 20文字
        float two   = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, unit.repeat(2), BASE_LINES, true, 0f);
        float three = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, unit.repeat(3), BASE_LINES, true, 0f);
        float huge  = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, unit.repeat(13), BASE_LINES, true, 0f);

        assertThat(two).as("2行相当は基準値のまま")
                .isEqualTo(PdfService.FooterNoteBudget.BASE_SLACK_PT);
        assertThat(three).as("3行相当も、字が縮んで吸収されるので基準値のまま")
                .isEqualTo(PdfService.FooterNoteBudget.BASE_SLACK_PT);
        assertThat(huge).as("下限 6.0pt でも収まらない長さ（260字）まで来ると、ここから余白を削る")
                .isLessThan(two);
    }

    // ⚠️ Fix round 2 レビュー指摘: この判定は再実装せず、本番の
    // PdfService.FooterNoteBudget.canAffordPulldown(...) を直接呼ぶ。
    // <と<=の揺れやSAFETY_MARGIN_PTの付け忘れが、書き写した側でだけ静かに古くなるのを防ぐ。

    @Test
    @DisplayName("⭐ 境界: 会社に登録番号が無ければ吸収できる、あれば吸収できない")
    void decisionFlipsOnCompanyRegistration() {
        float withoutCompanyReg = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, BASE_LINES, true, 0f);
        float withCompanyReg = PdfService.FooterNoteBudget.estimateSlackPt(font, 1, null, BASE_LINES + 1, true, 0f);

        assertThat(PdfService.FooterNoteBudget.canAffordPulldown(withoutCompanyReg))
                .as("会社に登録番号が無ければ、標題の下へ落ちても脚注は残る余地がある")
                .isTrue();
        // 🔴 2026-09-18: 翻転点が 1 行手前へ戻った。BASE_SLACK_PT を実測し直したら
        //    24.2 ではなく <b>8.4pt</b> だった —— 24.2 は<b>脚注の無い区画</b>を測った値で、
        //    注記を載せているのは区2 だけ。つまり 2026-09-17 の「1 行では倒れなくなった」は
        //    改善ではなく<b>測り間違い</b>で、その間ずっと区2 の注記を落とす側へ倒れていた。
        assertThat(withoutCompanyReg - withCompanyReg)
                .as("会社の登録番号で会社情報が1行増え、その分だけ余白が減ること")
                .isEqualTo(PdfService.FooterNoteBudget.COMPANY_INFO_LINE_COST_PT);
        assertThat(PdfService.FooterNoteBudget.canAffordPulldown(withCompanyReg))
                .as("1行（9.88pt）減ると 8.4pt の余白では吸収できない ＝ 顧客の番号を諦める")
                .isFalse();
    }

    @Test
    @DisplayName("⭐ 境界: 備考がどれだけ伸びても、下限に達するまでは pulldown を諦めない")
    void longRemarksNoLongerForceGivingUpThePulldown() {
        // 🔴 2026-09-18: これも remarksSize で反転した。備考が長い＝紙が詰まる、ではなくなった。
        //    備考も登録番号も両方載る（字が小さくなるだけ）ほうが、どちらかを捨てるより良い
        //    —— 捨てると<b>紙から情報が消える</b>が、縮むだけなら消えない。
        String unit = "軽トラ2台分・雨天のため水分控除ありです";
        assertThat(PdfService.FooterNoteBudget.canAffordPulldown(
                        PdfService.FooterNoteBudget.estimateSlackPt(font, 1, unit.repeat(3), BASE_LINES, true, 0f)))
                .as("3行相当は字が縮んで吸収される").isTrue();
        assertThat(PdfService.FooterNoteBudget.canAffordPulldown(
                        PdfService.FooterNoteBudget.estimateSlackPt(font, 1, unit.repeat(13), BASE_LINES, true, 0f)))
                .as("下限 6.0pt でも収まらない長さ（260字・DB 上限 255 字を超える域）では諦める")
                .isFalse();
    }
}
