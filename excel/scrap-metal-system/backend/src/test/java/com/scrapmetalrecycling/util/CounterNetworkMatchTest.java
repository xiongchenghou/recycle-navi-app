package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** PC と OCR 平板が同じネットワークから来ているか（大王 2026-10-19 草稿 v1：違えば黄色） */
@DisplayName("カウンター: 同じネットワークかの判定")
class CounterNetworkMatchTest {

    @Test
    @DisplayName("IPv4 は出口の番地が同じなら SAME、違えば OTHER")
    void ipv4() {
        assertThat(CounterNetworkMatch.of("203.0.113.5", "203.0.113.5")).isEqualTo("SAME");
        assertThat(CounterNetworkMatch.of("203.0.113.5", "203.0.113.6")).isEqualTo("OTHER");
    }

    @Test
    @DisplayName("IPv6 は端末ごとに番地が違うので、前半 64 ビット（同じ回線）で比べる")
    void ipv6ByPrefix() {
        assertThat(CounterNetworkMatch.of("2001:db8:1:2:aaaa::1", "2001:db8:1:2:bbbb::9")).isEqualTo("SAME");
        assertThat(CounterNetworkMatch.of("2001:db8:1:2::1", "2001:db8:1:3::1")).isEqualTo("OTHER");
        assertThat(CounterNetworkMatch.of("2001:0db8:0001:0002::1", "2001:db8:1:2::9")).as("0 詰めの違いは同じ").isEqualTo("SAME");
    }

    @Test
    @DisplayName("片方が判らない・IPv4 と IPv6 が混ざる・読めない値は UNKNOWN（黄色にしない）")
    void unknown() {
        assertThat(CounterNetworkMatch.of(null, "203.0.113.5")).isEqualTo("UNKNOWN");
        assertThat(CounterNetworkMatch.of("203.0.113.5", " ")).isEqualTo("UNKNOWN");
        assertThat(CounterNetworkMatch.of("203.0.113.5", "2001:db8::1")).isEqualTo("UNKNOWN");
        assertThat(CounterNetworkMatch.of("unknown", "203.0.113.5")).isEqualTo("UNKNOWN");
    }
}
