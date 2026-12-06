package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 2 枚の答えから車両の種類を 1 つ選ぶ {@code pickVehicleType} の順序の守り（A 審 #1857 nit ①）。
 * 集成試験は「none → cart」の順しか通していなかったので、「後から来た方が勝つ」に変えても緑だった。
 */
class YardVehicleReadServicePickTypeTest {

    @Test
    void 先に車両なら_後の_none_に上書きされない() {
        assertThat(YardVehicleReadService.pickVehicleType("cart", "none")).isEqualTo("cart");
        assertThat(YardVehicleReadService.pickVehicleType("truck", "none")).isEqualTo("truck");
    }

    @Test
    void 先に_none_なら_後の車両が勝つ() {
        assertThat(YardVehicleReadService.pickVehicleType("none", "cart")).isEqualTo("cart");
        assertThat(YardVehicleReadService.pickVehicleType(null, "none")).isEqualTo("none");
    }

    @Test
    void 車両どうしは先に来た方を残す_知らない語は無視() {
        assertThat(YardVehicleReadService.pickVehicleType("truck", "forklift")).isEqualTo("truck");
        assertThat(YardVehicleReadService.pickVehicleType("truck", "spaceship")).isEqualTo("truck");
        assertThat(YardVehicleReadService.pickVehicleType(null, " Forklift ")).isEqualTo("forklift");
    }
}
