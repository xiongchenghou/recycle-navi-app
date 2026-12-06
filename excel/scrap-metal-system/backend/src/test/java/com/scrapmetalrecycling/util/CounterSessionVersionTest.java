package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 便3 後半の版。<b>中身が変われば必ず版も変わる</b>ことを釘で留める。
 *
 * <p>ここが緩むと、長ポーリングは「まだ同じ物です」と言って待ち続け、
 * iPad の画面が古いまま黙って止まる —— 例外もテスト失敗も出ない形。</p>
 */
@DisplayName("便3: iPad に見せる内容の版")
class CounterSessionVersionTest {

    @Test
    @DisplayName("同じ中身なら同じ版")
    void stable() {
        assertThat(CounterSessionVersion.of("a", "b", null, "c"))
                .isEqualTo(CounterSessionVersion.of("a", "b", null, "c"));
    }

    @Test
    @DisplayName("どの項目が変わっても版は変わる")
    void anyFieldMoves() {
        String[] base = { "id", "PROFILE", "{}", "v1.1", "2026-09-20T10:00", null, "DONE", "山田", "東京" };
        String baseline = CounterSessionVersion.of(base);
        Set<String> seen = new HashSet<>();
        seen.add(baseline);
        for (int i = 0; i < base.length; i++) {
            String[] moved = base.clone();
            moved[i] = "CHANGED";
            String v = CounterSessionVersion.of(moved);
            assertThat(v).as("項目 %d を変えたのに版が同じ", i).isNotEqualTo(baseline);
            assertThat(seen.add(v)).as("項目 %d の版が他の項目と衝突", i).isTrue();
        }
    }

    /**
     * 🔴 区切りが無いと、隣り合う項目の<b>境界がずれただけ</b>で同じ版になる。
     * 「氏名 AB・住所 C」と「氏名 A・住所 BC」は別人の別住所なのに、
     * 素朴に連結するとどちらも "ABC"。
     */
    @Test
    @DisplayName("🔴 隣の項目へ 1 文字ずれても別の版になる")
    void boundaryShift() {
        assertThat(CounterSessionVersion.of("AB", "C"))
                .isNotEqualTo(CounterSessionVersion.of("A", "BC"));
    }

    /**
     * 🔴 「まだ読めていない」(null) と「読んだが空だった」("") は画面で違う物を出す。
     * 同じ版にすると、空で確定した瞬間に iPad が起きない。
     */
    @Test
    @DisplayName("🔴 null と空文字は別の版")
    void nullIsNotEmpty() {
        assertThat(CounterSessionVersion.of("x", null, "y"))
                .isNotEqualTo(CounterSessionVersion.of("x", "", "y"));
    }

    @Test
    @DisplayName("項目が増えても短いまま（長ポーリングの本文に毎回載る）")
    void short_() {
        assertThat(CounterSessionVersion.of("a")).hasSize(32);
        assertThat(CounterSessionVersion.of("a", "b", "c", "d", "e", "f", "g", "h", "i")).hasSize(32);
    }
}
