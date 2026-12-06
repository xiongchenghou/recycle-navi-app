package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 競合価格の品名クリーニング。
 *
 * <p>本文抽出の正規表現が括弧と空白を品名として拾い、
 * 「{@code )}」「{@code 号銅)}」「{@code kg(税込) 家電線}」が品名として保存されていた。
 * 実害は表示だけではない — <b>複数の別品目が同じ欠片に潰れる</b>ため、
 * 1 日 2 回の取得で違う品目の価格が同じキーに書かれ、
 * 建値変動アラートに上下逆の行が対で並ぶ（実測: 欠片「{@code )}」が
 * 7/23 に ¥2,700、7/31 に ¥1,260）。</p>
 *
 * <p>ここが守るのは 2 つ: <b>読めない欠片を通さない</b>ことと、
 * <b>正しい品名を削らない</b>こと。</p>
 */
@DisplayName("競合価格: 品名のクリーニング")
class CompetitorProductNameTest {

    private final CompetitorPriceScraperService service =
            new CompetitorPriceScraperService(null, null, null, null, null, null);

    private String normalize(String raw) throws Exception {
        Method m = CompetitorPriceScraperService.class
                .getDeclaredMethod("normalizeProductName", String.class);
        m.setAccessible(true);
        return (String) m.invoke(service, raw);
    }

    @Test
    @DisplayName("記号だけの欠片は捨てる（別品目が同じキーに潰れるのを止める）")
    void dropsPunctuationOnlyFragments() throws Exception {
        assertThat(normalize(")")).isEmpty();
        assertThat(normalize(" ) ")).isEmpty();
        assertThat(normalize("（）")).isEmpty();
        assertThat(normalize("・・")).isEmpty();
        assertThat(normalize("  ")).isEmpty();
        assertThat(normalize(null)).isEmpty();
    }

    @Test
    @DisplayName("対応の取れない括弧を落とす（「号銅)」→「号銅」）")
    void stripsUnmatchedParens() throws Exception {
        assertThat(normalize("号銅)")).isEqualTo("号銅");
        assertThat(normalize("雑電線)")).isEqualTo("雑電線");
        assertThat(normalize("(1号銅")).isEqualTo("1号銅");
    }

    @Test
    @DisplayName("頭に混ざった単位表記を落とす（「kg(税込) 家電線」→「家電線」）")
    void stripsLeadingUnitPrefix() throws Exception {
        assertThat(normalize("kg(税込) 家電線")).isEqualTo("家電線");
        assertThat(normalize("kg(税込) 給湯器 白釜")).isEqualTo("給湯器 白釜");
        assertThat(normalize("kg(税込) ガス給湯器(湯沸器)")).isEqualTo("ガス給湯器(湯沸器)");
        assertThat(normalize("円/kg 銅")).isEqualTo("銅");
    }

    @Test
    @DisplayName("正しい品名は 1 文字も削らない")
    void keepsValidNamesIntact() throws Exception {
        assertThat(normalize("黄銅")).isEqualTo("黄銅");
        assertThat(normalize("1号銅")).isEqualTo("1号銅");
        assertThat(normalize("ネス(自動車線)")).isEqualTo("ネス(自動車線)");
        assertThat(normalize("並銅(なみどう)")).isEqualTo("並銅(なみどう)");
        assertThat(normalize("真鍮コイン(メダル)")).isEqualTo("真鍮コイン(メダル)");
        assertThat(normalize("リン青銅(燐青銅)")).isEqualTo("リン青銅(燐青銅)");
        assertThat(normalize("付物なし")).isEqualTo("付物なし");
    }

    @Test
    @DisplayName("先頭の箇条書き記号は従来どおり落とす")
    void stripsBulletMarkers() throws Exception {
        assertThat(normalize("●銅線")).isEqualTo("銅線");
        assertThat(normalize("・アルミ")).isEqualTo("アルミ");
    }

    @Test
    @DisplayName("長すぎる文字列は品名ではない（本文がまるごと入った場合）")
    void rejectsOverlyLongText() throws Exception {
        assertThat(normalize("あ".repeat(41))).isEmpty();
    }
}
