package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.SaleCorrectionDiff.Change;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 紙（売上明細書・社内用）に刷る「変えた所」の文。画面の経緯（前端 ja-JP の {@code saleLedger.hist.*}）と同じ言い回しであること。
 * 言い回しを変えるときは前端の 3 言語と一緒に（紙と画面で文が違うと、綴じた紙を画面と突き合わせる人が迷う）。
 */
@DisplayName("売鉄記録: 変えた所を紙の 1 文にする")
class SaleCorrectionSentencesTest {

    private static BigDecimal n(String v) {
        return new BigDecimal(v);
    }

    @Test
    @DisplayName("種類ごとの文（画面の経緯と同じ言い回し）")
    void sentencePerKind() {
        assertThat(SaleCorrectionSentences.ja(new Change("removed", "新断", null, null, null, n("120"), null, null, null)))
                .isEqualTo("新断 120.0 kg の行を消した");
        assertThat(SaleCorrectionSentences.ja(new Change("added", "ダライ粉", null, null, null, n("31.25"), null, null, null)))
                .isEqualTo("ダライ粉 31.25 kg の行を足した");
        assertThat(SaleCorrectionSentences.ja(new Change("split", "ステンレス", null, null, null, n("300"), null, "新断", null)))
                .isEqualTo("新断 のうち 300.0 kg を ステンレス に分けた");
        assertThat(SaleCorrectionSentences.ja(new Change("rename", "H2", null, null, null, null, "新断", null, null)))
                .isEqualTo("「新断」を「H2」に変えた");
        assertThat(SaleCorrectionSentences.ja(new Change("gross", "新断", null, n("5200"), n("5059.00"), null, null, null, null)))
                .isEqualTo("新断 の総重量 5,200.0 → 5,059.0 kg");
        assertThat(SaleCorrectionSentences.ja(new Change("empty", "新断", null, n("3000"), n("3010"), null, null, null, null)))
                .isEqualTo("新断 の空車 3,000.0 → 3,010.0 kg");
        assertThat(SaleCorrectionSentences.ja(new Change("dust", "新断", null, n("0"), n("110"), null, null, null, null)))
                .isEqualTo("新断 のダスト 0.0 → 110.0 kg");
        assertThat(SaleCorrectionSentences.ja(new Change("deduction", "新断", null, n("20"), n("0"), null, null, null, null)))
                .isEqualTo("新断 の引き 20.0 → 0.0 kg");
        assertThat(SaleCorrectionSentences.ja(new Change("price", "新断", null, n("50"), n("48.5"), null, null, null, null)))
                .isEqualTo("新断 の単価 50 → 48.5 円");
    }

    @Test
    @DisplayName("税区分は変えた後の区分で文を選ぶ。同じ品名が 2 行あるときは行番号を添える")
    void taxModeAndDuplicateNames() {
        assertThat(SaleCorrectionSentences.ja(new Change("taxMode", "新断", null, null, null, null, null, null, "INCL")))
                .isEqualTo("新断 の単価を税込にした");
        assertThat(SaleCorrectionSentences.ja(new Change("taxMode", "新断", null, null, null, null, null, null, "EXCL")))
                .isEqualTo("新断 の単価を税抜にした");
        assertThat(SaleCorrectionSentences.ja(new Change("gross", "新断", 2, n("100"), n("90"), null, null, null, null)))
                .isEqualTo("新断（2 行目） の総重量 100.0 → 90.0 kg");
    }

    @Test
    @DisplayName("知らない種類は黙って捨てず、種類の名前を出す")
    void unknownKindIsNotDropped() {
        assertThat(SaleCorrectionSentences.ja(new Change("later", "新断", null, null, null, null, null, null, null)))
                .isEqualTo("新断（later）");
    }
}
