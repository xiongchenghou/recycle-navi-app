package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThat;

class LegalFormTest {

    @ParameterizedTest(name = "{0} → {1} {2} {3}")
    @DisplayName("前株・後株だけでなく 有限・合同・合資・合名・各種法人・組合 の前後を読む（大王 2026-10-15）")
    @CsvSource({
            "株式会社ソレイユ, KK, PRE, ソレイユ",
            "ソレイユ株式会社, KK, POST, ソレイユ",
            "有限会社山田商店, YK, PRE, 山田商店",
            "山田商店有限会社, YK, POST, 山田商店",
            "合同会社ABC, GD, PRE, ABC",
            "ABC合同会社, GD, POST, ABC",
            "合資会社丸一, GS, PRE, 丸一",
            "丸一合名会社, GM, POST, 丸一",
            "一般社団法人日本鉄リサイクル工業会, ISHA, PRE, 日本鉄リサイクル工業会",
            "特定非営利活動法人みどり, NPO, PRE, みどり",
            "NPO法人みどり, NPO, PRE, みどり",
            "医療法人社団健和会, IRYO_SHA, PRE, 健和会",
            "医療法人健和会, IRYO, PRE, 健和会",
            "愛知金属事業協同組合, JIGYO_KYO, POST, 愛知金属",
            "愛知金属協同組合, KYODO, POST, 愛知金属",
            "社会福祉法人さくら, FUKU, PRE, さくら",
            "独立行政法人造幣局, DOKUHO, PRE, 造幣局",
    })
    void parsesEveryTypeAndPosition(String name, String type, String position, String core) {
        LegalForm.Parsed p = LegalForm.parse(name);
        assertThat(p.type()).isEqualTo(type);
        assertThat(p.position()).isEqualTo(LegalForm.Position.valueOf(position));
        assertThat(p.core()).isEqualTo(core);
    }

    @ParameterizedTest(name = "{0}")
    @DisplayName("略記 (株)・（株）・㈱・(有)・㈲・(同) も同じ種類として読む（NFKC）")
    @CsvSource({
            "(株)ソレイユ, KK, PRE",
            "（株）ソレイユ, KK, PRE",
            "㈱ソレイユ, KK, PRE",
            "ソレイユ㈱, KK, POST",
            "(有)山田, YK, PRE",
            "山田㈲, YK, POST",
            "(同)ABC, GD, PRE",
    })
    void readsAbbreviations(String name, String type, String position) {
        LegalForm.Parsed p = LegalForm.parse(name);
        assertThat(p.type()).isEqualTo(type);
        assertThat(p.position()).isEqualTo(LegalForm.Position.valueOf(position));
    }

    @Test
    @DisplayName("種類の書いていない名前・種類だけの名前は 種類なし")
    void noType() {
        assertThat(LegalForm.parse("ソレイユ").hasType()).isFalse();
        assertThat(LegalForm.parse("ソレイユ").core()).isEqualTo("ソレイユ");
        assertThat(LegalForm.parse("株式会社").hasType()).isFalse();
        assertThat(LegalForm.parse(" 株式会社 ソレイユ ").core()).as("空白は捨てる").isEqualTo("ソレイユ");
    }

    @Test
    @DisplayName("compose は正式な書き方で前後に付ける")
    void compose() {
        assertThat(LegalForm.compose("KK", LegalForm.Position.POST, "ソレイユ")).isEqualTo("ソレイユ株式会社");
        assertThat(LegalForm.compose("YK", LegalForm.Position.PRE, "山田")).isEqualTo("有限会社山田");
        assertThat(LegalForm.compose(null, null, "山田")).isEqualTo("山田");
    }

    @Test
    @DisplayName("compareKey: 全角半角・大小・ひらがなカタカナ・中黒を揃える")
    void compareKey() {
        assertThat(LegalForm.compareKey("ｿﾚｲﾕ")).isEqualTo(LegalForm.compareKey("ソレイユ"));
        assertThat(LegalForm.compareKey("それいゆ")).isEqualTo(LegalForm.compareKey("ソレイユ"));
        assertThat(LegalForm.compareKey("ａｂｃ")).isEqualTo("ABC");
        assertThat(LegalForm.compareKey("エー・ビー")).isEqualTo("エービー");
    }

    @Test
    @DisplayName("表は全種類に正式名・分類を持ち、符号が重複しない")
    void tableIsConsistent() {
        assertThat(LegalForm.TYPES).extracting(LegalForm.Type::key).doesNotHaveDuplicates();
        assertThat(LegalForm.TYPES).allSatisfy(t -> {
            assertThat(t.full()).isNotBlank();
            assertThat(t.category()).isIn("COMPANY", "CORPORATION", "UNION", "PUBLIC");
            assertThat(LegalForm.typeOf(t.key())).isSameAs(t);
        });
    }
}
