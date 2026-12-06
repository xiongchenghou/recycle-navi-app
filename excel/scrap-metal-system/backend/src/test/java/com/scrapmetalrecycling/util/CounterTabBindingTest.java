package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.CounterTabBinding.Action;
import com.scrapmetalrecycling.util.CounterTabBinding.Binding;
import com.scrapmetalrecycling.util.CounterTabBinding.OpenTab;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("どの伝票タブに結ぶか（裁定 71-1・便1）")
class CounterTabBindingTest {

    private static OpenTab free(String key, String plate) {
        return new OpenTab(key, plate, false);
    }

    private static OpenTab bound(String key, String plate) {
        return new OpenTab(key, plate, true);
    }

    @Nested
    @DisplayName("車号で決まるとき（忙しい日）")
    class ByPlate {

        @Test
        @DisplayName("尾号が 1 枚だけ一致 → そこへ結ぶ")
        void one() {
            Binding b = CounterTabBinding.bind(List.of("8888"),
                    List.of(free("A", "2934"), free("B", "8888"), free("C", "0715")));
            assertThat(b.action()).isEqualTo(Action.BIND);
            assertThat(b.tabKey()).isEqualTo("B");
            assertThat(b.reason()).isEqualTo("尾号一致 1 件");
        }

        @Test
        @DisplayName("複数台持ちの客は、どの車号でも当たる")
        void multiplePlatesOfSameCustomer() {
            Binding b = CounterTabBinding.bind(List.of("8888", "0715"),
                    List.of(free("A", "2934"), free("B", "0715")));
            assertThat(b.action()).isEqualTo(Action.BIND);
            assertThat(b.tabKey()).isEqualTo("B");
        }

        @Test
        @DisplayName("🔴 同じ尾号が 2 枚 → 黙って先頭を取らず訊く")
        void twoSamePlatesAsk() {
            Binding b = CounterTabBinding.bind(List.of("8888"),
                    List.of(free("A", "8888"), free("B", "8888")));
            assertThat(b.action()).isEqualTo(Action.ASK);
            assertThat(b.tabKey()).isNull();
            assertThat(b.candidates()).containsExactly("A", "B");
        }

        @Test
        @DisplayName("既に別のお客様が付いているタブは対象外")
        void boundTabsAreIgnored() {
            Binding b = CounterTabBinding.bind(List.of("8888"),
                    List.of(bound("A", "8888"), free("B", "2934")));
            assertThat(b.action())
                    .as("尾号は A に一致するが A は他人の物。残る B は尾号が違うが未結合 1 枚なので結ぶ")
                    .isEqualTo(Action.BIND);
            assertThat(b.tabKey()).isEqualTo("B");
            assertThat(b.reason()).isEqualTo("未結合のタブが 1 枚だけ");
        }
    }

    @Nested
    @DisplayName("車号で決まらないとき")
    class WithoutPlate {

        @Test
        @DisplayName("空いている日：未結合が 1 枚だけなら結ぶ")
        void singleFreeTab() {
            Binding b = CounterTabBinding.bind(List.of("8888"), List.of(free("A", null)));
            assertThat(b.action()).isEqualTo(Action.BIND);
            assertThat(b.tabKey()).isEqualTo("A");
        }

        @Test
        @DisplayName("🔴 忙しい日：尾号が合わず未結合が複数 → 訊く")
        void manyFreeTabsAsk() {
            Binding b = CounterTabBinding.bind(List.of("8888"),
                    List.of(free("A", "2934"), free("B", "0715"), free("C", null)));
            assertThat(b.action()).isEqualTo(Action.ASK);
            assertThat(b.candidates()).containsExactly("A", "B", "C");
        }

        @Test
        @DisplayName("控えに車号が 1 つも無い客でも、1 枚だけなら結べる")
        void customerWithoutAnyPlate() {
            Binding b = CounterTabBinding.bind(List.of(), List.of(free("A", "2934")));
            assertThat(b.action()).isEqualTo(Action.BIND);
            assertThat(b.tabKey()).isEqualTo("A");
        }
    }

    @Nested
    @DisplayName("開いていないとき")
    class NoTabs {

        @Test
        @DisplayName("1 枚も無い → 新しく立てる（計量せずに入ってきた小口）")
        void noneOpen() {
            Binding b = CounterTabBinding.bind(List.of("8888"), List.of());
            assertThat(b.action()).isEqualTo(Action.NEW_TAB);
            assertThat(b.tabKey()).isNull();
        }

        @Test
        @DisplayName("全部が他人に結合済み → 新しく立てる")
        void allBound() {
            Binding b = CounterTabBinding.bind(List.of("8888"),
                    List.of(bound("A", "8888"), bound("B", "2934")));
            assertThat(b.action()).isEqualTo(Action.NEW_TAB);
        }
    }

    @Nested
    @DisplayName("車号の比べ方")
    class PlateCompare {

        @Test
        @DisplayName("前後の空白は無視する")
        void trims() {
            Binding b = CounterTabBinding.bind(List.of(" 8888 "),
                    List.of(free("A", "2934"), free("B", "8888 ")));
            assertThat(b.action()).isEqualTo(Action.BIND);
            assertThat(b.tabKey()).isEqualTo("B");
        }

        @Test
        @DisplayName("🔴 桁を揃えたりしない — 「0715」と「715」は別の車")
        void noDigitNormalization() {
            Binding b = CounterTabBinding.bind(List.of("715"),
                    List.of(free("A", "0715"), free("B", "2934")));
            assertThat(b.action())
                    .as("勝手に 0 を詰めると別の車のタブに結んでしまう")
                    .isEqualTo(Action.ASK);
        }

        @Test
        @DisplayName("車号が空のタブは尾号一致に数えない")
        void blankPlateNeverMatches() {
            Binding b = CounterTabBinding.bind(List.of("8888"),
                    List.of(free("A", ""), free("B", "  ")));
            assertThat(b.action()).isEqualTo(Action.ASK);
        }
    }

    @Nested
    @DisplayName("理由は必ず入れる")
    class Reason {

        @Test
        @DisplayName("どの分岐でも空にならない — 画面に「なぜこのタブか」を出すため")
        void alwaysHasReason() {
            for (Binding b : List.of(
                    CounterTabBinding.bind(List.of("8888"), List.of(free("A", "8888"))),
                    CounterTabBinding.bind(List.of("8888"), List.of(free("A", "1"), free("B", "2"))),
                    CounterTabBinding.bind(List.of("8888"), List.of()))) {
                assertThat(b.reason()).isNotBlank();
            }
        }
    }
}
