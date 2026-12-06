package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 車牌の「使ってよい文字」を、<b>前端と後端が同じ定義で持っているか</b>を突き合わせる。
 *
 * <p>なぜ要るか: 客が iPad で入れた車牌は前端の規則で通ったあと、後端の
 * {@code CustomerService.validatePlateDetails} をもう一度通る。<b>2 つがずれていると、
 * 客の画面では「入った」のに保存だけが 400 で落ちる</b> —— しかも客の前で。
 * 逆向きにずれれば、前端の護りをすり抜けた値が主档に入る。</p>
 *
 * <p>2026-09-18 の実測では<b>かな 43 字と分類の規則は一致していた</b>。
 * この試験はそれを<b>固定する</b>ためのもので、直しに行くためのものではない。</p>
 *
 * <p>🟡 <b>地名だけは元から別物</b>（前端＝121 件の有限リスト、後端＝12 文字以内の任意文字列）。
 * これは<b>報告のみで、ここでは突き合わせない</b> —— 後端を有限リストへ狭めるかは
 * 業務判断（大王の裁定事項）であって、試験が勝手に決めてよいことではない。
 * 下の {@code 地名の規則差は既知}（差が在ることそのものを固定する）を参照。</p>
 *
 * <p>作法は {@code CustomerSearchFormerIdentityGuardTest} の {@code readSource()} に倣う
 * —— 実行時の値ではなく<b>ソースの字面</b>を読む。定数が private でも、片方が TypeScript でも見える。</p>
 */
@DisplayName("車牌の使用可能文字: 前端と後端の定義が一致しているか")
class PlateConstantsFrontEndParityTest {

    /** 後端: {@code !kana.contains("...")} のひらがな一覧 */
    private static final Pattern BACKEND_KANA =
            Pattern.compile("!\"([\\u3040-\\u309F]+)\"\\s*\\.contains\\(kana\\)");

    /** 後端: {@code plateClass.matches("...")} の正規表現 */
    private static final Pattern BACKEND_CLASS =
            Pattern.compile("plateClass\\.matches\\(\"([^\"]+)\"\\)");

    /** 後端: 地名の長さ上限 {@code region.length() > 12} */
    private static final Pattern BACKEND_REGION_MAXLEN =
            Pattern.compile("region\\.length\\(\\)\\s*>\\s*(\\d+)");

    /** 前端: {@code export const VALID_PLATE_KANA = '...';} */
    private static final Pattern FRONTEND_KANA =
            Pattern.compile("export const VALID_PLATE_KANA\\s*=\\s*'([^']+)'");

    /** 前端: {@code export const VALID_PLATE_CLASS_LETTERS = '...';} */
    private static final Pattern FRONTEND_CLASS_LETTERS =
            Pattern.compile("export const VALID_PLATE_CLASS_LETTERS\\s*=\\s*'([^']+)'");

    /** 前端: {@code PLATE_REGIONS} の中の地名（'…' の羅列） */
    private static final Pattern FRONTEND_REGION_ENTRY = Pattern.compile("'([^']+)'");

    // ================================================================

    @Test
    @DisplayName("🔴 かなの一覧が 1 字も違わない（客の画面で通って保存だけ落ちる形を作らない）")
    void かなの一覧が一致する() {
        String backend = captureOne(BACKEND_KANA, serviceSource(), "後端のかな一覧");
        String frontend = captureOne(FRONTEND_KANA, plateValidationSource(), "前端の VALID_PLATE_KANA");

        // 母数を先に出す。「0 字どうしが一致」で緑になる事故を防ぐ
        assertThat(backend).as("後端のかな一覧が空ではない").isNotEmpty();
        assertThat(backend.length())
                .as("かなは 42 字のはず（お・し・へ・ん を除く。2026-09-26 に へ を外した。変わったなら両端とも変わったか確かめること）")
                .isEqualTo(42);

        assertThat(frontend)
                .as("前端(plateValidation.ts) と後端(CustomerService.java) のかな一覧")
                .isEqualTo(backend);
    }

    @Test
    @DisplayName("🔴 分類番号の英字が一致し、後端の正規表現が前端と同じ形をしている")
    void 分類番号の規則が一致する() {
        String backendPattern = captureOne(BACKEND_CLASS, serviceSource(), "後端の分類正規表現");
        String letters = captureOne(FRONTEND_CLASS_LETTERS, plateValidationSource(),
                "前端の VALID_PLATE_CLASS_LETTERS");

        assertThat(letters).as("前端の英字一覧が空ではない").isNotEmpty();

        // 前端 validatePlateClass が組む形: ^[0-9]([0-9]+letters){0,2}$
        // 後端は ^ $ を書かず String.matches() が全体一致を担う。その差だけを吸収して比べる。
        String expected = "[0-9][0-9" + letters + "]{0,2}";
        assertThat(backendPattern)
                .as("後端の分類正規表現は、前端の英字一覧から組んだものと同じでなければならない")
                .isEqualTo(expected);

        // 字面が合っているだけでなく、実際に同じ判定になることも見る（陽性・陰性の両方）
        assertThat("300".matches(backendPattern)).as("300 は通る").isTrue();
        assertThat("30A".matches(backendPattern)).as("30A は通る").isTrue();
        assertThat("3".matches(backendPattern)).as("1 桁は通る").isTrue();
        assertThat("A30".matches(backendPattern)).as("先頭が英字なら落ちる").isFalse();
        assertThat("30B".matches(backendPattern)).as("一覧に無い英字 B は落ちる").isFalse();
        assertThat("3000".matches(backendPattern)).as("4 桁は落ちる").isFalse();
        assertThat(letters).as("B は分類英字ではない（上の陰性対照が意味を持つ前提）").doesNotContain("B");
    }

    @Test
    @DisplayName("🟡 地名の規則は前端と後端で別物 —— 一致していないことを既知として固定する（報告のみ）")
    void 地名の規則差は既知() {
        String maxLen = captureOne(BACKEND_REGION_MAXLEN, serviceSource(), "後端の地名長さ上限");
        assertThat(maxLen).as("後端は地名を『長さ上限つきの任意文字列』として受ける").isEqualTo("12");

        // 前端は有限リスト。件数だけ数えて「リストである」ことを固定する
        String frontendSource = plateValidationSource();
        int start = frontendSource.indexOf("PLATE_REGIONS");
        assertThat(start).as("前端に PLATE_REGIONS が在る").isGreaterThan(0);
        Matcher m = FRONTEND_REGION_ENTRY.matcher(frontendSource.substring(start));
        int count = 0;
        while (m.find()) count++;

        assertThat(count)
                .as("前端の地名は有限リスト（後端の『12 文字以内の任意文字列』とは別物）")
                .isGreaterThan(100);

        // 🟡 ここは「差が在る」ことだけを言う。後端を有限リストへ狭めるかは大王の裁定事項。
        //    狭めた便では、この試験を『一致する』側へ書き換えること。
    }

    // ================================================================

    private String serviceSource() {
        return readSource("src/main/java/com/scrapmetalrecycling/service/CustomerService.java");
    }

    private String plateValidationSource() {
        return readSource("../frontend/src/utils/plateValidation.ts");
    }

    /** {@code CustomerSearchFormerIdentityGuardTest.readSource} と同じ作法（実行位置に依存しない） */
    private String readSource(String relativePath) {
        Path path = Paths.get(relativePath);
        if (!Files.exists(path)) {
            path = Paths.get("backend").resolve(relativePath);   // リポジトリ直下から実行された場合
        }
        assertThat(Files.exists(path)).as("ソースが見つかりません: " + relativePath).isTrue();
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new AssertionError("ソースを読めません: " + path, e);
        }
    }

    /**
     * 1 件だけ取れることを確かめてから取る。
     * <p>0 件（＝書き方が変わって検索が空振り）を「一致した」と読み違えないための門。</p>
     */
    private String captureOne(Pattern pattern, String source, String what) {
        Matcher m = pattern.matcher(source);
        assertThat(m.find())
                .as(what + " をソースから取り出せない。書き方が変わったなら、この正規表現も直すこと")
                .isTrue();
        String first = m.group(1);
        assertThat(m.find()).as(what + " が 2 か所以上ある（判断が散っている）").isFalse();
        return first;
    }
}
