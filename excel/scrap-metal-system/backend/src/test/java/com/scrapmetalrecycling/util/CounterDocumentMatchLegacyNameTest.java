package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 以前のお客様（姓だけ）と証件の全名の前方一致（大王 2026-09-29） */
class CounterDocumentMatchLegacyNameTest {

    @Test
    @DisplayName("主档の姓が全名の先頭に在れば同じ人を指し得る（空白・全半角は無視）")
    void surnamePrefix() {
        assertThat(CounterDocumentMatch.legacyNameCompatible("佐藤", "佐藤 祥泰")).isTrue();
        assertThat(CounterDocumentMatch.legacyNameCompatible("佐藤　祥泰", "佐藤祥泰")).isTrue();
    }

    @Test
    @DisplayName("🔴 部分一致・主档のほうが長い・空は偽（林≠小林／全名を姓へ縮めない）")
    void notPrefix() {
        assertThat(CounterDocumentMatch.legacyNameCompatible("林", "小林 太郎")).isFalse();
        assertThat(CounterDocumentMatch.legacyNameCompatible("佐藤 祥泰", "佐藤")).isFalse();
        assertThat(CounterDocumentMatch.legacyNameCompatible("", "佐藤 祥泰")).isFalse();
        assertThat(CounterDocumentMatch.legacyNameCompatible(null, "佐藤 祥泰")).isFalse();
        assertThat(CounterDocumentMatch.legacyNameCompatible("佐藤", null)).isFalse();
    }

    @Test
    @DisplayName("🔴 証明書が姓と名に分かれているときは、主档＝姓の 1 語まるごとか全名だけ（林≠林田 太郎・A 審 10-12）")
    void wordBoundaryWhenTheIdNameIsSplit() {
        assertThat(CounterDocumentMatch.legacyNameCompatible("林", "林田 太郎")).isFalse();
        assertThat(CounterDocumentMatch.legacyNameCompatible("林", "林 太郎")).isTrue();
        assertThat(CounterDocumentMatch.legacyNameCompatible("林 太郎", "林 太郎")).isTrue();
        // 区切りの無い読みは境目が判らないので、従来どおり先頭一致で残す
        assertThat(CounterDocumentMatch.legacyNameCompatible("林", "林田太郎")).isTrue();
    }

    @Test
    @DisplayName("🔴 異体字は同じ人（大王 10-11: 渡辺／渡邉／渡邊・高／髙・崎／﨑）。別の字・部分一致は今まで通り偽")
    void variantCharactersAreTheSamePerson() {
        assertThat(CounterDocumentMatch.legacyNameCompatible("渡辺", "渡邉 謙成")).isTrue();
        assertThat(CounterDocumentMatch.legacyNameCompatible("渡辺", "渡邊 一郎")).isTrue();
        assertThat(CounterDocumentMatch.legacyNameCompatible("高田", "髙田 裕一")).isTrue();
        assertThat(CounterDocumentMatch.legacyNameCompatible("山崎", "山﨑 太郎")).isTrue();
        assertThat(CounterDocumentMatch.legacyNameCompatible("渡辺", "渡部 謙成")).isFalse();
        assertThat(CounterDocumentMatch.legacyNameCompatible("林", "小林 太郎")).isFalse();
    }

    @Test
    @DisplayName("🔴 主档も姓と名に分かれているときは、姓が同じで証明書の名が主档の名で始まれば同じ人（佐藤 祥／佐藤 祥泰・A 審 #798 CI）")
    void bothSplitTheSameSurnameAndAGivenNamePrefix() {
        assertThat(CounterDocumentMatch.legacyNameCompatible("架空佐藤 祥", "架空佐藤 祥泰")).isTrue();
        assertThat(CounterDocumentMatch.legacyNameCompatible("佐藤 祥", "佐藤 祥泰")).isTrue();
        assertThat(CounterDocumentMatch.legacyNameCompatible("渡辺 謙", "渡邉 謙成")).isTrue();
        assertThat(CounterDocumentMatch.legacyNameCompatible("佐藤 太", "佐藤 祥泰")).isFalse();
        assertThat(CounterDocumentMatch.legacyNameCompatible("林 太", "林田 太郎")).isFalse();
        assertThat(CounterDocumentMatch.legacyNameCompatible("林", "林田 太郎")).isFalse();
    }
}
