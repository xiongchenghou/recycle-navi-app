package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 銅の門（金属盗対策法の対象判定）。
 *
 * <p>固定データは<b>本番に実在する分類名だけ</b>を使う（2026-09-16 実測）。
 * 架空の分類名で緑にしても、本番で何が起きるかを何も語らないため。</p>
 */
@DisplayName("銅の門: どの伝票が金属盗対策法の対象か")
class CopperGateTest {

    @Nested
    @DisplayName("本番に実在する分類名で判定する")
    class RealCategories {

        /** 本番実測: 銅類 214 / 線類 384 / 真鍮類 227 / 砲金類 23 行 */
        @ParameterizedTest(name = "{0} は銅側")
        @ValueSource(strings = {"銅類", "線類", "真鍮類", "砲金類", "真鍮・砲金"})
        void copperSide(String category) {
            assertThat(CopperGate.isCopperLine(category, null)).isTrue();
        }

        /**
         * 🔴 陰性対照。本番に実在する<b>銅でない</b>分類を全部並べる。
         * ここが 1 つでも true になったら、門が広がりすぎている。
         */
        @ParameterizedTest(name = "{0} は銅側でない")
        @ValueSource(strings = {"鉄類", "雑品類", "アルミ", "ステンレス", "バッテリー",
                                "パイプ管類", "モーター", "未分類", "タイヤ"})
        void notCopperSide(String category) {
            assertThat(CopperGate.isCopperLine(category, null)).isFalse();
        }
    }

    @Nested
    @DisplayName("分類マスタの控えに門を任せない（裁定 21）")
    class ClassificationIsNotTheGate {

        /**
         * 🔴 この試験がこのクラスの主眼。
         * {@code tax_material_classification} は本番の 95.3% が UNCLASSIFIED なので、
         * それを先に見ると銅が大量にすり抜ける。<b>category が在るならそれが勝つ。</b>
         */
        @Test
        @DisplayName("category=鉄類 なら classification=COPPER_BASED でも銅側にしない")
        void categoryWins() {
            assertThat(CopperGate.isCopperLine("鉄類", "COPPER_BASED")).isFalse();
        }

        @Test
        @DisplayName("category が空のときだけ classification で補う")
        void fallbackOnlyWhenCategoryMissing() {
            assertThat(CopperGate.isCopperLine(null, "COPPER_BASED")).isTrue();
            assertThat(CopperGate.isCopperLine("  ", "COPPER_BASED")).isTrue();
            assertThat(CopperGate.isCopperLine(null, "UNCLASSIFIED")).isFalse();
            assertThat(CopperGate.isCopperLine(null, null)).isFalse();
        }
    }

    @Nested
    @DisplayName("伝票の単位（1 行でも銅なら該当。割合では見ない）")
    class SlipLevel {

        @Test
        @DisplayName("裁定 58-1: 5kg の銅 + 500kg の鉄でも該当する")
        void oneLineIsEnough() {
            var lines = List.of(CopperGate.Line.of("鉄類"), CopperGate.Line.of("銅類"));
            assertThat(CopperGate.hasCopperLine(lines)).isTrue();
        }

        @Test
        @DisplayName("陰性対照: 銅側が 1 行も無ければ該当しない")
        void noCopperLine() {
            var lines = List.of(CopperGate.Line.of("鉄類"), CopperGate.Line.of("アルミ"),
                                CopperGate.Line.of("ステンレス"));
            assertThat(CopperGate.hasCopperLine(lines)).isFalse();
        }

        @Test
        @DisplayName("明細が無い伝票は判定材料が無いので該当しない")
        void emptyOrNull() {
            assertThat(CopperGate.hasCopperLine(List.of())).isFalse();
            assertThat(CopperGate.hasCopperLine(null)).isFalse();
        }

        @Test
        @DisplayName("該当した分類名を重複なく並べる（台帳の説明欄に使う）")
        void listsWhy() {
            var lines = List.of(CopperGate.Line.of("線類"), CopperGate.Line.of("鉄類"),
                                CopperGate.Line.of("線類"), CopperGate.Line.of("銅類"));
            assertThat(CopperGate.copperCategoriesOf(lines)).containsExactly("線類", "銅類");
        }
    }

    @Test
    @DisplayName("⚠️ 分類名の定数が本番の実在値から外れていない（推測で足さない）")
    void constantMatchesProduction() {
        assertThat(CopperGate.COPPER_CATEGORIES)
                .as("本番 slip_items.category の実測値（2026-09-16）と一致すること")
                .containsExactlyInAnyOrder("銅類", "線類", "真鍮類", "砲金類", "真鍮・砲金");
    }
}
