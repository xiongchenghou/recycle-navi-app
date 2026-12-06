package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class NameSearchKeyTest {

    @Test
    @DisplayName("鍵は空白・全半角・ひらカタ・異体字・法人の語を畳む")
    void keyFoldsEverythingTheOperatorCannotSee() {
        assertThat(NameSearchKey.key("山田　太郎")).isEqualTo("山田太郎");
        assertThat(NameSearchKey.key("ｽｽﾞｷ イチロウ")).isEqualTo("すずきいちろう");
        assertThat(NameSearchKey.key("㈱ ＡＢＣ")).isEqualTo("abc");
        assertThat(NameSearchKey.key("渡邊・健")).isEqualTo("渡辺健");
        assertThat(NameSearchKey.key(null)).isEmpty();
    }

    @Test
    @DisplayName("語に分け、法人の語だけの語は落とし、同じ語は 1 つにする")
    void tokensSplitAndDropCorporateWords() {
        assertThat(NameSearchKey.tokens(" 太郎　山田 ")).containsExactly("太郎", "山田");
        assertThat(NameSearchKey.tokens("株式会社 田中")).containsExactly("田中");
        assertThat(NameSearchKey.tokens("山田 やまだ ヤマダ")).containsExactly("山田", "やまだ");
        assertThat(NameSearchKey.tokens("株式会社")).isEmpty();
    }

    @Test
    @DisplayName("% _ \\ はワイルドカードとして働かない")
    void wildcardsAreEscaped() {
        assertThat(NameSearchKey.likePatterns("100% a_b")).containsExactly("%100\\%%", "%a\\_b%");
        assertThat(NameSearchKey.containsLike("a\\b")).isEqualTo("%a\\\\b%");
    }

    @Test
    @DisplayName("Java 版の判定（「現：○○」の印に使う）も語をすべて見る")
    void matchesRequiresEveryToken() {
        assertThat(NameSearchKey.matches("山田 太郎", "太郎山田")).isFalse();
        assertThat(NameSearchKey.matches("山田 太郎", "太郎 山田")).isTrue();
        assertThat(NameSearchKey.matches("山田 太郎", "太郎 次郎")).isFalse();
        assertThat(NameSearchKey.matches("株式会社 田中", "株式会社")).isFalse();
    }

    @Test
    @DisplayName("異体字の表はカウンターの認人と同じ（大王 2026-10-11）")
    void variantTableIsTheSameAsTheCounters() {
        assertThat(NameSearchKey.VARIANT_OLD.length()).isEqualTo(CounterDocumentMatch.OLD_TO_NEW.size());
        for (int i = 0; i < NameSearchKey.VARIANT_OLD.length(); i++) {
            assertThat(CounterDocumentMatch.OLD_TO_NEW.get(NameSearchKey.VARIANT_OLD.charAt(i)))
                    .as("%s", NameSearchKey.VARIANT_OLD.charAt(i))
                    .isEqualTo(NameSearchKey.VARIANT_NEW.charAt(i));
        }
    }

    @Test
    @DisplayName("条件の文字列は語の数だけ {n} を持つ")
    void allMatchSqlHasOnePlaceholderPerToken() {
        String sql = NameSearchKey.allMatchSql("slips.customer_name", 2);
        assertThat(sql).contains("{0}").contains("{1}").doesNotContain("{2}").contains("slips.customer_name");
        assertThat(List.of(sql)).noneMatch(s -> s.contains("${"));
    }
}
