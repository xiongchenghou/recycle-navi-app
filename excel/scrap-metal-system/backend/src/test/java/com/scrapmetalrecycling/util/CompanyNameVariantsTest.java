package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("CompanyNameVariants: 社名の揺れを吸収する（BOARD #55/#61）")
class CompanyNameVariantsTest {

    @Test
    @DisplayName("会社の種類を前後どちらからも外す（株式会社・(株)・㈱・有限会社 など）")
    void stripLegalForm() {
        assertThat(CompanyNameVariants.stripLegalForm("株式会社クールズ")).isEqualTo("クールズ");
        assertThat(CompanyNameVariants.stripLegalForm("クールズ株式会社")).isEqualTo("クールズ");
        assertThat(CompanyNameVariants.stripLegalForm("ｸｰﾙｽﾞ㈱")).isEqualTo("ｸｰﾙｽﾞ");
        assertThat(CompanyNameVariants.stripLegalForm("（有）山田商店")).isEqualTo("山田商店");
        assertThat(CompanyNameVariants.stripLegalForm("合同会社 グリーン")).isEqualTo("グリーン");
        assertThat(CompanyNameVariants.stripLegalForm("山田商店")).isEqualTo("山田商店");
    }

    @Test
    @DisplayName("混入した簡体字を日本の字へ（宫→宮・查→査・舖→舗 —— 09-11 の全件照会で実際に出た字）")
    void simplifiedToJapanese() {
        assertThat(CompanyNameVariants.simplifiedToJapanese("宫田商事")).isEqualTo("宮田商事");
        assertThat(CompanyNameVariants.simplifiedToJapanese("东京资源")).isEqualTo("東京資源");
        assertThat(CompanyNameVariants.hasSimplified("宫田")).isTrue();
        assertThat(CompanyNameVariants.hasSimplified("宮田")).isFalse();
    }

    @Test
    @DisplayName("英字を含むか（英語表記での検索に回すか）")
    void latin() {
        assertThat(CompanyNameVariants.hasLatin("株式会社Cools")).isTrue();
        assertThat(CompanyNameVariants.hasLatin("株式会社ＣＯＯＬＳ")).isTrue();
        assertThat(CompanyNameVariants.hasLatin("株式会社クールズ")).isFalse();
        assertThat(CompanyNameVariants.latinPart("株式会社Ｃｏｏｌｓ Metal")).isEqualTo("Cools Metal");
    }

    @Test
    @DisplayName("比べるための形: 全角/半角・ひらがな/カタカナ・大小文字・会社の種類・空白と記号をそろえる")
    void normalizeForCompare() {
        assertThat(CompanyNameVariants.normalizeForCompare("株式会社 くーるず"))
                .isEqualTo(CompanyNameVariants.normalizeForCompare("ｸｰﾙｽﾞ㈱"));
        assertThat(CompanyNameVariants.normalizeForCompare("株式会社Cools"))
                .isEqualTo(CompanyNameVariants.normalizeForCompare("株式会社ＣＯＯＬＳ"));
        assertThat(CompanyNameVariants.normalizeForCompare("宫田・商事"))
                .isEqualTo(CompanyNameVariants.normalizeForCompare("宮田商事株式会社"));
    }

    @Test
    @DisplayName("似ている度合い: 同じ 1.0 > 片方が片方を含む > 文字の並びが近い > 無関係")
    void similarity() {
        double same = CompanyNameVariants.similarity("株式会社クールズ", "ｸｰﾙｽﾞ㈱");
        double contains = CompanyNameVariants.similarity("クールズ", "株式会社クールズプロダクツ");
        double near = CompanyNameVariants.similarity("サクラ金属", "さくら金属工業");
        double far = CompanyNameVariants.similarity("クールズ", "山田商店");
        assertThat(same).isEqualTo(1.0);
        assertThat(contains).isLessThan(same).isGreaterThan(far);
        assertThat(near).isGreaterThan(far);
        assertThat(far).isLessThan(0.2);
    }

    @Test
    @DisplayName("会社の名前だと言える（AI へ送ってよい）のは会社の種類が書いてあるときだけ")
    void looksLikeCompany() {
        assertThat(CompanyNameVariants.looksLikeCompany("Cools株式会社")).isTrue();
        assertThat(CompanyNameVariants.looksLikeCompany("ｸｰﾙｽﾞ㈱")).isTrue();
        assertThat(CompanyNameVariants.looksLikeCompany("（株）宮田商事")).isTrue();
        assertThat(CompanyNameVariants.looksLikeCompany("Green Metal Co., Ltd.")).isTrue();
        assertThat(CompanyNameVariants.looksLikeCompany("ＣＯＯＬＳ ＩＮＣ")).isTrue();
        assertThat(CompanyNameVariants.looksLikeCompany("山田太郎")).isFalse();
        assertThat(CompanyNameVariants.looksLikeCompany("Yamada Taro")).isFalse();
        assertThat(CompanyNameVariants.looksLikeCompany("Incheon Kim")).isFalse();
        assertThat(CompanyNameVariants.looksLikeCompany("")).isFalse();
        assertThat(CompanyNameVariants.looksLikeCompany(null)).isFalse();
    }
}
