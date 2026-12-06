package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 会計年度（9月起算）の計算。
 *
 * <p>Excel の売鉄記録は毎年8月末で締めて新シートに切り替えていた
 * （売鉄記録202408 / 売鉄記録202409-202508）。業主の年度感覚がそこにあるので、
 * 境界を1日でもずらすと「去年の売上」と「今年の売上」が入れ替わる。</p>
 */
@DisplayName("FiscalYearUtil: 9月起算の年度計算")
class FiscalYearUtilTest {

    @Test
    @DisplayName("9/1 から新年度、8/31 は前年度 — 境界の1日")
    void fiscalYearBoundary() {
        assertThat(FiscalYearUtil.fiscalYearOf(LocalDate.of(2026, 8, 31))).isEqualTo(2025);
        assertThat(FiscalYearUtil.fiscalYearOf(LocalDate.of(2026, 9, 1))).isEqualTo(2026);
    }

    @Test
    @DisplayName("年内の各月が正しい年度に入る")
    void monthsMapToFiscalYear() {
        // 1〜8月は前年度
        assertThat(FiscalYearUtil.fiscalYearOf(LocalDate.of(2026, 1, 15))).isEqualTo(2025);
        assertThat(FiscalYearUtil.fiscalYearOf(LocalDate.of(2026, 4, 1))).isEqualTo(2025);
        // 9〜12月は当年度
        assertThat(FiscalYearUtil.fiscalYearOf(LocalDate.of(2026, 9, 30))).isEqualTo(2026);
        assertThat(FiscalYearUtil.fiscalYearOf(LocalDate.of(2026, 12, 31))).isEqualTo(2026);
    }

    @Test
    @DisplayName("LocalDateTime でも同じ判定（時刻は無視）")
    void acceptsDateTime() {
        assertThat(FiscalYearUtil.fiscalYearOf(LocalDateTime.of(2026, 8, 31, 23, 59, 59))).isEqualTo(2025);
        assertThat(FiscalYearUtil.fiscalYearOf(LocalDateTime.of(2026, 9, 1, 0, 0, 0))).isEqualTo(2026);
    }

    @Test
    @DisplayName("年度の範囲は半開区間 [開始, 翌年度開始)")
    void rangeIsHalfOpen() {
        assertThat(FiscalYearUtil.fiscalStart(2026)).isEqualTo(LocalDateTime.of(2026, 9, 1, 0, 0));
        assertThat(FiscalYearUtil.fiscalEndExclusive(2026)).isEqualTo(LocalDateTime.of(2027, 9, 1, 0, 0));
        // 終端は「含まない」— 2027-08-31 23:59:59 は入るが 2027-09-01 00:00 は入らない
        assertThat(FiscalYearUtil.fiscalEndExclusive(2026))
                .isAfter(LocalDateTime.of(2027, 8, 31, 23, 59, 59));
    }

    @Test
    @DisplayName("年度の開始と前年度の終端が隙間なく接する（伝票が落ちない）")
    void consecutiveYearsTileWithoutGap() {
        assertThat(FiscalYearUtil.fiscalEndExclusive(2025)).isEqualTo(FiscalYearUtil.fiscalStart(2026));
    }

    @Test
    @DisplayName("月の範囲も半開区間。年跨ぎ（12月→1月）も正しい")
    void monthRange() {
        assertThat(FiscalYearUtil.monthStart(2026, 12)).isEqualTo(LocalDateTime.of(2026, 12, 1, 0, 0));
        assertThat(FiscalYearUtil.monthEndExclusive(2026, 12)).isEqualTo(LocalDateTime.of(2027, 1, 1, 0, 0));
    }

    @Test
    @DisplayName("うるう年の2月も月末で正しく閉じる")
    void leapFebruary() {
        // 2028 はうるう年
        assertThat(FiscalYearUtil.monthEndExclusive(2028, 2)).isEqualTo(LocalDateTime.of(2028, 3, 1, 0, 0));
        assertThat(FiscalYearUtil.monthEndExclusive(2027, 2)).isEqualTo(LocalDateTime.of(2027, 3, 1, 0, 0));
    }

    @Test
    @DisplayName("年度内 n 番目の月: 0=9月, 3=12月, 4=翌年1月, 11=翌年8月")
    void fiscalMonthIndex() {
        assertThat(FiscalYearUtil.fiscalMonthAt(2026, 0)).isEqualTo(LocalDate.of(2026, 9, 1));
        assertThat(FiscalYearUtil.fiscalMonthAt(2026, 3)).isEqualTo(LocalDate.of(2026, 12, 1));
        assertThat(FiscalYearUtil.fiscalMonthAt(2026, 4)).isEqualTo(LocalDate.of(2027, 1, 1));
        assertThat(FiscalYearUtil.fiscalMonthAt(2026, 11)).isEqualTo(LocalDate.of(2027, 8, 1));
    }

    @Test
    @DisplayName("年度内12ヶ月がその年度に収まる（13ヶ月目は翌年度）")
    void twelveMonthsFitInFiscalYear() {
        for (int i = 0; i < 12; i++) {
            assertThat(FiscalYearUtil.fiscalYearOf(FiscalYearUtil.fiscalMonthAt(2026, i)))
                    .as("index " + i).isEqualTo(2026);
        }
        assertThat(FiscalYearUtil.fiscalYearOf(FiscalYearUtil.fiscalMonthAt(2026, 12))).isEqualTo(2027);
    }
}
