package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static com.scrapmetalrecycling.service.CounterReviewAskService.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 裁定 280〔仮番〕: 口コミのお願いを誰に大きく出すか（純関数の全部の枝）と、会社設定のリンクの形。 */
@DisplayName("280: 口コミのお願いの判断")
class CounterReviewAskDecideTest {
    static final LocalDateTime NOW = LocalDateTime.of(2026, 11, 14, 10, 0);

    @Test @DisplayName("販売の受付は出さない（この受付で出した後でも）")
    void sale() {
        assertThat(decide(true, false, true, 0, null, NOW)).isEqualTo(NONE);
        assertThat(decide(true, true, true, 0, null, NOW)).isEqualTo(NONE);
    }

    @Test @DisplayName("🔴 この受付で一度出したら最後まで FULL（3 回目を数えた直後でも入れ替わらない）")
    void stickyInSession() {
        assertThat(decide(false, true, true, 3, NOW, NOW)).isEqualTo(FULL);
    }

    @Test @DisplayName("🔴 誰か分からない受付（客が付いていない）は大きい画面を出さず小さい QR だけ（大王 11-14 卡答・同じ人に何度も頼まない）")
    void noCustomer() {
        assertThat(decide(false, false, false, 0, null, NOW)).isEqualTo(SMALL);
        // 一度出した受付は最後まで FULL（裁定 111・入れ替えない）は客なしでも同じ
        assertThat(decide(false, true, false, 0, null, NOW)).isEqualTo(FULL);
    }

    @Test @DisplayName("🔴 3 回出した客は小さい QR だけ")
    void maxThree() {
        assertThat(decide(false, false, true, 2, NOW.minusDays(31), NOW)).isEqualTo(FULL);
        assertThat(decide(false, false, true, 3, NOW.minusDays(400), NOW)).isEqualTo(SMALL);
    }

    @Test @DisplayName("🔴 前回から 30 日たたない間は小さい QR・30 日ちょうどで FULL")
    void gap30Days() {
        assertThat(decide(false, false, true, 1, NOW.minusDays(29), NOW)).isEqualTo(SMALL);
        assertThat(decide(false, false, true, 1, NOW.minusDays(30).plusMinutes(1), NOW)).isEqualTo(SMALL);
        assertThat(decide(false, false, true, 1, NOW.minusDays(30), NOW)).isEqualTo(FULL);
        assertThat(decide(false, false, true, 0, null, NOW)).isEqualTo(FULL);
    }

    @Test @DisplayName("会社設定のリンク: Google の https だけ・空は消す・null は触らない")
    void normalizeUrl() {
        assertThat(CompanySettingsService.normalizeReviewUrl(null)).isNull();
        assertThat(CompanySettingsService.normalizeReviewUrl("  ")).isEmpty();
        String ok = "https://search.google.com/local/writereview?placeid=TEST_PLACE";
        assertThat(CompanySettingsService.normalizeReviewUrl("  " + ok + " ")).isEqualTo(ok);
        assertThat(CompanySettingsService.normalizeReviewUrl("https://g.page/r/abc/review")).isNotNull();
        for (String bad : new String[]{"http://search.google.com/x", "https://evil.example.com/x",
                "javascript:alert(1)", "https://search.google.com.evil.com/x", "https://search.google.com/a b",
                "https://search.google.com/" + "x".repeat(500)}) {
            assertThatThrownBy(() -> CompanySettingsService.normalizeReviewUrl(bad))
                    .as(bad).isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test @DisplayName("車番の鍵: 数字だけ・先頭 0 を落とす・空と 0 は鍵にしない")
    void plateKeys() {
        assertThat(plateKey("8888")).isEqualTo("8888");
        assertThat(plateKey("0123")).isEqualTo("123");
        assertThat(plateKey("１２３４")).isEqualTo("1234");
        assertThat(plateKey(" 12-34 ")).isEqualTo("1234");
        assertThat(plateKey(null)).isNull();
        assertThat(plateKey("")).isNull();
        assertThat(plateKey("0")).isNull();
        assertThat(plateKey("0000")).isNull();
    }
}
