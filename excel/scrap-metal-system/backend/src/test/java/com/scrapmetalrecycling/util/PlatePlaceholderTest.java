package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「その車号は本当に車の番号か」（便6・裁定 C-3）。
 *
 * <p>⚠️ @Nested を使わない —— この仓库では中身が 1 例も走らない（2026-09-20 実測）。</p>
 */
@DisplayName("PlatePlaceholder — 0 号は車号ではなく印")
class PlatePlaceholderTest {

    @Test
    @DisplayName("0 は車で来ていない印（本番に 365 人・2 位の車号は 58 人）")
    void ゼロは印() {
        assertThat(PlatePlaceholder.looksLikePlaceholder("0")).isTrue();
        assertThat(PlatePlaceholder.looksLikePlaceholder(" 0 ")).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"1", "00", "000", "0000", "8888", "07"})
    @DisplayName("🔴 0 以外は真の車号 —— 0000 や 00 を巻き込まない")
    void 他の番号は車号のまま(String plate) {
        assertThat(PlatePlaceholder.looksLikePlaceholder(plate)).isFalse();
    }

    @Test
    @DisplayName("🔴 空と NULL は「車なし」ではない —— それは「まだ聞いていない」")
    void 空は印ではない() {
        assertThat(PlatePlaceholder.looksLikePlaceholder("")).isFalse();
        assertThat(PlatePlaceholder.looksLikePlaceholder(null)).isFalse();
        assertThat(PlatePlaceholder.looksLikePlaceholder("   ")).isFalse();
    }

    @Test
    @DisplayName("列の印が在ればそれが正本（値より優先）")
    void 列の印が優先() {
        // 0 でも「印ではない」と明示されていれば真の車号として扱う
        assertThat(PlatePlaceholder.isPlaceholder(false, "0")).isFalse();
        // 0 以外でも印が付いていれば印
        assertThat(PlatePlaceholder.isPlaceholder(true, "8888")).isTrue();
    }

    @Test
    @DisplayName("列が未設定なら値で判断（移行前の行・外から来た値）")
    void 列が無ければ値で判断() {
        assertThat(PlatePlaceholder.isPlaceholder(null, "0")).isTrue();
        assertThat(PlatePlaceholder.isPlaceholder(null, "8888")).isFalse();
    }

    @Test
    @DisplayName("🔴 印の付いた車号では「同じ車の人」を数えない —— 365 人の塊は嘘になる")
    void 印では数えない() {
        assertThat(PlatePlaceholder.countableAsVehicle(true, "0")).isFalse();
        assertThat(PlatePlaceholder.countableAsVehicle(null, "0")).isFalse();
    }

    @Test
    @DisplayName("真の車号では数える（この仕組みが効く客層）")
    void 真の車号では数える() {
        assertThat(PlatePlaceholder.countableAsVehicle(false, "8888")).isTrue();
        assertThat(PlatePlaceholder.countableAsVehicle(null, "8888")).isTrue();
    }

    @Test
    @DisplayName("聞いていない車号も数えない（理由は違うが、結果は同じ）")
    void 空も数えない() {
        assertThat(PlatePlaceholder.countableAsVehicle(null, "")).isFalse();
        assertThat(PlatePlaceholder.countableAsVehicle(null, null)).isFalse();
    }
}
