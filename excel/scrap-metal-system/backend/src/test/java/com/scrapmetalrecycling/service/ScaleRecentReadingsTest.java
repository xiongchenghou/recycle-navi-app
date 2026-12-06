package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link ScaleRecentReadings} の境目（2026-11-18 の変異検査で、既存の試験が見逃した 4 つの変異を捕まえる）。
 * 時刻は全部この試験の中で決める（時計に頼らない）。0 付近の幅は 20 kg。
 */
@DisplayName("大秤: 直前・揺れの記憶の境目")
class ScaleRecentReadingsTest {
    private static final Instant T0 = Instant.parse("2026-11-18T01:00:00Z");
    private final ScaleRecentReadings rr = new ScaleRecentReadings(new BigDecimal("20"));

    private static Instant at(double seconds) { return T0.plusMillis(Math.round(seconds * 1000)); }
    private static BigDecimal kg(String v) { return new BigDecimal(v); }

    @Test
    @DisplayName("ちょうど 0 付近の幅（20 kg）は「降りた」に数える")
    void zeroBandEdgeCountsAsLeft() {
        rr.observe(kg("5620"), true, 7, false, at(0));
        rr.observe(kg("20"), true, 8, false, at(1));
        assertThat(rr.justLeft(at(1))).isNotNull();
        assertThat(rr.justLeft(at(1)).seq()).isEqualTo(7);
    }

    @Test
    @DisplayName("「もう取り入れ済み」は取り入れた読数の番号だけ（別の番号には言わない）")
    void justLeftTakenOnlyForThatSeq() {
        rr.observe(kg("5620"), true, 7, false, at(0));
        rr.markTaken(7);
        rr.observe(kg("0"), true, 8, false, at(1));
        assertThat(rr.justLeftTaken(at(1), 7)).isTrue();
        assertThat(rr.justLeftTaken(at(1), 6)).isFalse();
    }

    @Test
    @DisplayName("降りてちょうど 60 秒はまだ取れる・期限切れと言わない（61 秒で切れ）")
    void sixtySecondsIsStillInTime() {
        rr.observe(kg("5620"), true, 7, false, at(0));
        rr.observe(kg("0"), true, 8, false, at(1));
        for (int s = 4; s <= 61; s += 3) rr.observe(kg("0"), true, 8 + s, false, at(s)); // 心跳（5 秒以内）
        rr.observe(kg("0"), true, 99, false, at(61));
        assertThat(rr.justLeft(at(61))).isNotNull();
        assertThat(rr.justLeftExpired(at(61), 7)).isFalse();
        rr.observe(kg("0"), true, 100, false, at(62));
        assertThat(rr.justLeft(at(62))).isNull();
        assertThat(rr.justLeftExpired(at(62), 7)).isTrue();
    }

    @Test
    @DisplayName("揺れの窓（30 秒）より前に終わった値は、最小・最大にも最頻にも入れない")
    void valuesEndedBeforeWindowAreLeftOut() {
        for (int s = 0; s <= 9; s += 3) rr.observe(kg("100"), false, 1 + s, false, at(s)); // 心跳（途切れると記憶ごと消える）
        rr.observe(kg("200"), false, 2, false, at(12));
        for (int s = 15; s <= 41; s += 3) rr.observe(kg("200"), false, s, false, at(s));
        // 最後の心跳 39 秒の時点では 100 の区間（0〜12 秒）はまだ窓（9 秒〜）に掛かっているので残る。
        // 43 秒に問うと窓は 13 秒〜なので、100 は窓より前に終わっている。
        ScaleRecentReadings.Swing swing = rr.swing(at(43));
        assertThat(swing).isNotNull();
        assertThat(swing.min()).isEqualByComparingTo("200");
        assertThat(swing.max()).isEqualByComparingTo("200");
        assertThat(swing.mode()).isEqualByComparingTo("200");
    }

    @Test
    @DisplayName("取り入れ済みの印・取り消しは、その読数の番号のときだけ動く")
    void markAndReleaseOnlyForThatSeq() {
        rr.observe(kg("5620"), true, 7, false, at(0));
        rr.markTaken(6);
        rr.observe(kg("0"), true, 8, false, at(1));
        assertThat(rr.justLeft(at(1))).as("別の番号の markTaken で取れなくならない").isNotNull();
        rr.markTaken(7);
        assertThat(rr.release(6)).as("別の番号の release で取り消さない").isFalse();
        assertThat(rr.justLeft(at(1))).isNull();
        assertThat(rr.release(7)).isTrue();
        assertThat(rr.justLeft(at(1))).isNotNull();
    }

    @Test
    @DisplayName("揺れの取り入れの取り消しも、その番号のときだけ")
    void swingReleaseOnlyForThatSeq() {
        for (int s = 0; s <= 12; s += 2) rr.observe(kg(s % 4 == 0 ? "5600" : "5640"), false, s, false, at(s));
        assertThat(rr.swing(at(12))).isNotNull();
        rr.swingTaken(12, at(12));
        assertThat(rr.swing(at(12))).as("取り入れた直後は出さない").isNull();
        assertThat(rr.release(11)).isFalse();
        assertThat(rr.swing(at(12))).isNull();
        assertThat(rr.release(12)).isTrue();
        assertThat(rr.swing(at(12))).isNotNull();
    }
}
