package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.IdDocumentExpiry.State;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("証明書の有効期限: 三態と境界（裁定 21）")
class IdDocumentExpiryTest {

    private static final LocalDate EXPIRES = LocalDate.of(2026, 3, 15);

    @Nested
    @DisplayName("境界は 3 点だけ見ればよい（前日・当日・翌日）")
    class Boundary {

        @Test
        @DisplayName("前日はまだ有効")
        void dayBefore() {
            assertThat(IdDocumentExpiry.state(EXPIRES, true, EXPIRES.minusDays(1))).isEqualTo(State.VALID);
        }

        @Test
        @DisplayName("🔴 期限当日は有効（ここを EXPIRED にしない）")
        void sameDay() {
            assertThat(IdDocumentExpiry.state(EXPIRES, true, EXPIRES)).isEqualTo(State.VALID);
        }

        @Test
        @DisplayName("翌日から期限切れ")
        void dayAfter() {
            assertThat(IdDocumentExpiry.state(EXPIRES, true, EXPIRES.plusDays(1))).isEqualTo(State.EXPIRED);
        }
    }

    @Nested
    @DisplayName("読めなかったときを失格にしない")
    class Unknown {

        @Test
        @DisplayName("🔴 期限が読めていない写しは UNKNOWN であって EXPIRED ではない")
        void unreadableIsNotExpired() {
            State s = IdDocumentExpiry.state(null, true, LocalDate.of(2030, 1, 1));
            assertThat(s).isEqualTo(State.UNKNOWN);
            assertThat(s).isNotEqualTo(State.EXPIRED);
        }

        @Test
        @DisplayName("UNKNOWN では銅の買取を止めない（止めるのは EXPIRED だけ）")
        void unknownDoesNotBlock() {
            assertThat(IdDocumentExpiry.blocksCopperPurchase(State.UNKNOWN)).isFalse();
            assertThat(IdDocumentExpiry.blocksCopperPurchase(State.EXPIRED)).isTrue();
            // 陰性対照: 有効・写し無しでも「期限切れだから止める」にはならない
            assertThat(IdDocumentExpiry.blocksCopperPurchase(State.VALID)).isFalse();
            assertThat(IdDocumentExpiry.blocksCopperPurchase(State.NONE)).isFalse();
        }

        @Test
        @DisplayName("今日を渡し忘れたら判定しなかったと言う（推測で VALID を返さない）")
        void missingTodayIsUnknown() {
            assertThat(IdDocumentExpiry.state(EXPIRES, true, null)).isEqualTo(State.UNKNOWN);
        }
    }

    @Test
    @DisplayName("写しが無ければ NONE（UNKNOWN と混ぜない）")
    void noDocument() {
        assertThat(IdDocumentExpiry.state(null, false, LocalDate.of(2026, 9, 16))).isEqualTo(State.NONE);
        // 期限だけ手入力された異常データでも、写しが無いなら NONE
        assertThat(IdDocumentExpiry.state(EXPIRES, false, LocalDate.of(2026, 9, 16))).isEqualTo(State.NONE);
    }

    @Test
    @DisplayName("⚠️ 本番 RDS は UTC。JST 00:00〜09:00 に 1 日ずれると判定が変わる日が在る")
    void utcWouldShiftTheVerdict() {
        // JST 2026-03-16 00:30 は UTC ではまだ 2026-03-15。
        // JST で見れば EXPIRED、UTC で見れば VALID —— 同じ瞬間で結論が割れる。
        LocalDate jstToday = LocalDate.of(2026, 3, 16);
        LocalDate utcToday = LocalDate.of(2026, 3, 15);
        assertThat(IdDocumentExpiry.state(EXPIRES, true, jstToday)).isEqualTo(State.EXPIRED);
        assertThat(IdDocumentExpiry.state(EXPIRES, true, utcToday)).isEqualTo(State.VALID);
    }
}
