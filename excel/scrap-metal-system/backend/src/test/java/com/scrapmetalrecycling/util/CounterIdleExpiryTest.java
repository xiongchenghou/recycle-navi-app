package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 受付の無操作タイムアウト（大王 2026-09-26 00:2x「没人碰 3 分钟才过期」）。 */
@DisplayName("受付の無操作タイムアウト: 分の決め方と次の期限")
class CounterIdleExpiryTest {

    @Test
    @DisplayName("設定が 1〜60 ならその値、無い・範囲外なら既定（3 分）")
    void minutesFromSetting() {
        assertThat(CounterIdleExpiry.minutes(5)).isEqualTo(5);
        assertThat(CounterIdleExpiry.minutes(1)).isEqualTo(1);
        assertThat(CounterIdleExpiry.minutes(60)).isEqualTo(60);
        assertThat(CounterIdleExpiry.minutes(null)).isEqualTo(3);
        assertThat(CounterIdleExpiry.minutes(0)).isEqualTo(3);
        assertThat(CounterIdleExpiry.minutes(61)).isEqualTo(3);
        assertThat(CounterIdleExpiry.DEFAULT_MINUTES).isEqualTo(3);
    }

    @Test
    @DisplayName("次の期限は「いま＋分」（操作のたびに延長する）")
    void nextExpiry() {
        LocalDateTime now = LocalDateTime.of(2026, 9, 26, 9, 0, 0);
        assertThat(CounterIdleExpiry.next(now, 3)).isEqualTo(LocalDateTime.of(2026, 9, 26, 9, 3, 0));
    }

    @Test
    @DisplayName("画面から保存する値は 1〜60 だけ（それ以外は断る）")
    void validateForSave() {
        assertThat(CounterIdleExpiry.validated(10)).isEqualTo(10);
        assertThatThrownBy(() -> CounterIdleExpiry.validated(0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CounterIdleExpiry.validated(61)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CounterIdleExpiry.validated(null)).isInstanceOf(IllegalArgumentException.class);
    }

    @org.junit.jupiter.api.Test
    @org.junit.jupiter.api.DisplayName("明細が届いているか: items が 1 件以上のときだけ（空・無し・壊れた JSON は届いていない）")
    void displayHasItems() {
        org.assertj.core.api.Assertions.assertThat(CounterIdleExpiry.displayHasItems("{\"items\":[{\"productName\":\"上銅\"}]}")).isTrue();
        org.assertj.core.api.Assertions.assertThat(CounterIdleExpiry.displayHasItems("{\"items\":[]}")).isFalse();
        org.assertj.core.api.Assertions.assertThat(CounterIdleExpiry.displayHasItems("{\"name\":\"架空\"}")).isFalse();
        org.assertj.core.api.Assertions.assertThat(CounterIdleExpiry.displayHasItems("{壊れた")).isFalse();
        org.assertj.core.api.Assertions.assertThat(CounterIdleExpiry.displayHasItems(null)).isFalse();
    }
}
