package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * 大秤データ活用 第 1・2 条（大王 2026-11-10 問答卡）。
 * 第 1 条: 車が降りて 60 秒以内なら直前の安定値をまだ取り入れられる。次の車が乗った瞬間に無効。
 * 第 2 条: 揺れが 10 秒続いたら、その間に一番長く出ていた値を取り入れられる。
 * 🔴 どちらも人が押したときだけ・記録は取り方を偽らない（take_mode）・安定の口径（裁定 215）は変えない。
 */
@DisplayName("大秤: 車が降りた後の取り入れ／揺れている間の取り入れ")
class ScaleTakeModesTest {
    private final ScaleTestClock clock = new ScaleTestClock();
    private final ScaleReadingHub hub = new ScaleReadingHub(clock);
    private final ScaleSettingsService settings = mock(ScaleSettingsService.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final ScaleTakeService svc = new ScaleTakeService(hub, settings, jdbc);
    private final ScaleSettingsService.Settings on =
            new ScaleSettingsService.Settings(false, true, new BigDecimal("0.5"), new BigDecimal("10"));

    private BigDecimal lastValue;
    private boolean lastStable;

    @BeforeEach
    void truckSwitchOn() {
        when(settings.get()).thenReturn(on);
        when(jdbc.queryForObject(startsWith("INSERT INTO scale_takes"), eq(Long.class), any(Object[].class))).thenReturn(501L);
    }

    private static BigDecimal kg(String v) { return new BigDecimal(v); }

    /** 秤の横の機械が送ってくる読数 */
    private long scale(String v, boolean stable) {
        lastValue = kg(v);
        lastStable = stable;
        return hub.report("truck", lastValue, stable, "office-truck").seq();
    }

    /** 同じ値のまま n 秒（1 秒ごとの心跳つき） */
    private void hold(int seconds) {
        for (int i = 0; i < seconds; i++) {
            clock.advance(Duration.ofSeconds(1));
            hub.report("truck", lastValue, lastStable, "office-truck");
        }
    }

    private ScaleTakeService.TakeResult takeJustLeft(long seq) {
        return svc.takeRecent(ScaleTakeService.Mode.JUST_LEFT, seq, null, ScaleTakeService.Channel.PC, "op",
                new ScaleTakeService.Target("tab-1", null, 0, "gross"));
    }

    private ScaleTakeService.TakeResult takeSwing(String value) {
        return svc.takeRecent(ScaleTakeService.Mode.UNSTABLE, null, kg(value), ScaleTakeService.Channel.PC, "op",
                new ScaleTakeService.Target("tab-1", null, 0, "gross"));
    }

    private void verifyNoInsert() {
        verify(jdbc, never()).queryForObject(anyString(), eq(Long.class), any(Object[].class));
    }

    @Nested
    @DisplayName("第 1 条: 車が降りた後 60 秒")
    class JustLeft {
        /** 8,860 で安定 → 降りた（0 付近） */
        private long weighedAndLeft() {
            long s = scale("8860", true);
            hold(3);
            scale("4000", false);
            clock.advance(Duration.ofSeconds(1));
            scale("10", true); // 空でも 10〜20kg を行き来する（0 付近）
            return s;
        }

        @Test void theLastStableValueCanStillBeTakenAndIsRecordedAsJustLeft() {
            long s = weighedAndLeft();
            hold(12);
            var j = hub.justLeft("truck", clock.instant());
            assertThat(j).isNotNull();
            assertThat(j.value()).isEqualByComparingTo("8860");
            assertThat(j.seq()).isEqualTo(s);

            var r = takeJustLeft(s);
            assertThat(r.ok()).isTrue();
            assertThat(r.value()).isEqualByComparingTo("8860");
            assertThat(r.seq()).isEqualTo(s);
            assertThat(r.takeId()).isEqualTo(501L);
            // 記録: 元の読数の番号・元の値・取り方は JUST_LEFT（STABLE と書かない）
            verify(jdbc).queryForObject(contains("take_mode"), eq(Long.class), eq("truck"), eq(hub.bootId()), eq(s),
                    eq(kg("8860")), eq(new BigDecimal("8860.0")), eq(kg("10")), eq(false), eq(true), eq("PC"), eq("op"), any(),
                    eq("tab-1"), isNull(), eq(0), eq("gross"), eq("JUST_LEFT"));
        }

        @Test void oneReadingGoesIntoOneCellOnly() {
            long s = weighedAndLeft();
            assertThat(takeJustLeft(s).ok()).isTrue();
            assertThat(hub.justLeft("truck", clock.instant())).as("取り入れたら帯から消える").isNull();
            var again = takeJustLeft(s);
            assertThat(again.ok()).isFalse();
            assertThat(again.code()).isEqualTo("TAKEN");
            verify(jdbc, times(1)).queryForObject(anyString(), eq(Long.class), any(Object[].class));
        }

        @Test void aValueAlreadyTakenWhileTheTruckWasOnTheScaleIsNotOfferedAgain() {
            long s = scale("8860", true);
            assertThat(svc.take("truck", s, ScaleTakeService.Channel.PC, "op").ok()).isTrue();
            hold(2);
            scale("0", true);
            assertThat(hub.justLeft("truck", clock.instant())).isNull();
            assertThat(takeJustLeft(s).code()).isEqualTo("TAKEN");
            verify(jdbc, times(1)).queryForObject(anyString(), eq(Long.class), any(Object[].class));
        }

        @Test void theNextTruckKillsItAtOnce() {
            long s = weighedAndLeft();
            hold(5);
            scale("3200", false); // 次の車が乗り始めた（まだ安定していない）
            assertThat(hub.justLeft("truck", clock.instant())).isNull();
            var r = takeJustLeft(s);
            assertThat(r.ok()).as("押したら前の車の数が入った、を作らない").isFalse();
            assertThat(r.code()).isEqualTo("MOVED");
            // 次の車が安定せずに降りても、前の車の値は戻ってこない
            clock.advance(Duration.ofSeconds(1));
            scale("0", true);
            assertThat(hub.justLeft("truck", clock.instant())).isNull();
            assertThat(takeJustLeft(s).ok()).isFalse();
            verifyNoInsert();
        }

        @Test void itExpiresAfterSixtySeconds() {
            long s = weighedAndLeft();
            hold(60);
            assertThat(hub.justLeft("truck", clock.instant())).as("ちょうど 60 秒はまだ取れる").isNotNull();
            hold(1);
            assertThat(hub.justLeft("truck", clock.instant())).isNull();
            var r = takeJustLeft(s);
            assertThat(r.ok()).isFalse();
            assertThat(r.code()).isEqualTo("STALE");
            verifyNoInsert();
        }

        @Test void aTruckThatNeverSettledLeavesNothing() {
            scale("5000", false);
            clock.advance(Duration.ofSeconds(1));
            scale("5200", false);
            clock.advance(Duration.ofSeconds(1));
            scale("0", true);
            assertThat(hub.justLeft("truck", clock.instant())).isNull();
        }

        @Test void aNegativeStableValueIsNeverOffered() {
            // 負の値は普通の取り入れでも断る（NEGATIVE）。直前の値としても出さない
            long s = scale("-50", true);
            hold(2);
            scale("0", true);
            assertThat(hub.justLeft("truck", clock.instant())).isNull();
            assertThat(takeJustLeft(s).ok()).isFalse();
            verifyNoInsert();
        }

        @Test void itIsTheLastStableValueOfThatTrip() {
            scale("8860", true);
            hold(2);
            scale("8900", false);
            clock.advance(Duration.ofSeconds(1));
            long s2 = scale("8850", true);
            hold(2);
            scale("0", true);
            var j = hub.justLeft("truck", clock.instant());
            assertThat(j.value()).isEqualByComparingTo("8850");
            assertThat(j.seq()).isEqualTo(s2);
        }

        @Test void aBrokenLineDropsIt() {
            long s = weighedAndLeft();
            clock.advance(Duration.ofSeconds(6)); // 便りが 5 秒超えて途切れた
            assertThat(hub.justLeft("truck", clock.instant())).as("断線前の古い数を出さない").isNull();
            assertThat(takeJustLeft(s).code()).isEqualTo("OFFLINE");
            scale("0", true); // 繋がり直しても戻らない（途切れている間に何が乗り降りしたか分からない）
            assertThat(hub.justLeft("truck", clock.instant())).isNull();
            assertThat(takeJustLeft(s).ok()).isFalse();
            verifyNoInsert();
        }

        @Test void switchOffRefusesAndShowsNothing() {
            long s = weighedAndLeft();
            var off = new ScaleSettingsService.Settings(false, false, new BigDecimal("0.5"), new BigDecimal("10"));
            when(settings.get()).thenReturn(off);
            assertThat(takeJustLeft(s).code()).isEqualTo("DISABLED");
            assertThat(ScaleStatusView.both(hub, off).truck())
                    .isEqualTo(new ScaleStatusView.One(false, false, null, false, null, false, null, null));
            verifyNoInsert();
            assertThat(hub.justLeft("truck", clock.instant())).as("断っただけで印は付けない").isNotNull();
        }

        @Test void stepUnsetRefusesWithoutMarking() {
            long s = weighedAndLeft();
            when(settings.get()).thenReturn(new ScaleSettingsService.Settings(false, true, new BigDecimal("0.5"), null));
            assertThat(takeJustLeft(s).code()).isEqualTo("STEP_UNSET");
            assertThat(hub.justLeft("truck", clock.instant())).isNotNull();
            verifyNoInsert();
        }

        @Test void dbFailureGivesTheValueBack() {
            long s = weighedAndLeft();
            when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class)))
                    .thenThrow(new DataAccessResourceFailureException("down"));
            assertThatThrownBy(() -> takeJustLeft(s)).isInstanceOf(DataAccessResourceFailureException.class);
            assertThat(hub.justLeft("truck", clock.instant())).as("書けなかったら取り直せる").isNotNull();
        }

        @Test void discardingTheTakeGivesTheValueBack() {
            long s = weighedAndLeft();
            assertThat(takeJustLeft(s).ok()).isTrue();
            when(jdbc.update(startsWith("UPDATE scale_takes"), any(Object[].class))).thenReturn(1);
            assertThat(svc.discard("truck", s, ScaleTakeService.Channel.PC, "op").ok()).isTrue();
            assertThat(hub.justLeft("truck", clock.instant())).isNotNull();
            assertThat(takeJustLeft(s).ok()).isTrue();
        }

        @Test void theScreenGetsTheValueItsNumberAndTheTimeLeft() {
            long s = weighedAndLeft();
            hold(12);
            var truck = ScaleStatusView.both(hub, on).truck();
            assertThat(truck.value()).as("今の読数は空の秤のまま").isEqualByComparingTo("10");
            assertThat(truck.justLeft().value()).isEqualByComparingTo("8860");
            assertThat(truck.justLeft().seq()).isEqualTo(s);
            assertThat(truck.justLeft().agoMs()).isEqualTo(12_000L);
            assertThat(truck.justLeft().remainMs()).isEqualTo(48_000L);
            assertThat(truck.swing()).isNull();
            assertThat(ScaleStatusView.both(hub, on).small().justLeft()).as("小秤は今までどおり").isNull();
        }

        @Test void expiryWakesTheScreensWithoutAnyNewReading() {
            weighedAndLeft();
            hub.watchOffline();
            hold(60);
            hub.watchOffline();
            String t = hub.token();
            hold(1);
            assertThat(hub.token()).as("心跳だけでは起こさない").isEqualTo(t);
            hub.watchOffline();
            assertThat(hub.token()).as("60 秒で消えたことを 1 秒以内に知らせる").isNotEqualTo(t);
        }

        @Test void normalTakeIsUntouchedAndStaysStable() {
            // 普通の取り入れは今までどおりの INSERT（take_mode は既定の STABLE）
            long s = scale("8860", true);
            assertThat(svc.take("truck", s, ScaleTakeService.Channel.PC, "op").ok()).isTrue();
            verify(jdbc).queryForObject(argThat(sql -> sql.startsWith("INSERT INTO scale_takes") && !sql.contains("take_mode")),
                    eq(Long.class), any(Object[].class));
        }
    }

    @Nested
    @DisplayName("第 2 条: 揺れが 10 秒続いた後")
    class Swing {
        /** 6,150 を 2 秒 → 6,170 を 6 秒 → 6,190 を 1 秒 → 6,170（計 9 秒経過） */
        private void swinging() {
            scale("6150", false);
            hold(2);
            scale("6170", false);
            hold(6);
            scale("6190", false);
            hold(1);
            scale("6170", false);
        }

        @Test void nothingForTheFirstTenSeconds() {
            swinging();
            assertThat(hub.swing("truck", clock.instant())).isNull();
            var r = takeSwing("6170");
            assertThat(r.ok()).isFalse();
            assertThat(r.code()).isEqualTo("UNSTABLE");
            verifyNoInsert();
        }

        @Test void afterTenSecondsTheLongestHeldValueCanBeTaken() {
            swinging();
            hold(1);
            var w = hub.swing("truck", clock.instant());
            assertThat(w.min()).isEqualByComparingTo("6150");
            assertThat(w.max()).isEqualByComparingTo("6190");
            assertThat(w.mode()).isEqualByComparingTo("6170");
            scale("6180", false); // 押した瞬間の数は 6,180 だが、入るのは一番長く出ていた 6,170
            long cur = hub.current("truck").seq();

            var r = takeSwing("6170");
            assertThat(r.ok()).isTrue();
            assertThat(r.value()).isEqualByComparingTo("6170");
            // 読数の番号は占めない（A 11-12）: 揺れの取り入れ専用の負の番号で残し、画面へもその番号を返す（捨てるときに使う）
            assertThat(r.seq()).isNegative().isNotEqualTo(cur);
            verify(jdbc).queryForObject(contains("take_mode"), eq(Long.class), eq("truck"), eq(hub.bootId()), eq(r.seq()),
                    argThat((BigDecimal v) -> v.compareTo(kg("6170")) == 0), eq(new BigDecimal("6170.0")), eq(kg("10")),
                    eq(false), eq(true), eq("PC"), eq("op"), any(), eq("tab-1"), isNull(), eq(0), eq("gross"), eq("UNSTABLE"));
        }

        @Test void theServerRecountsAndRefusesAValueTheScreenDidNotSee() {
            swinging();
            hold(1);
            var r = takeSwing("6150"); // 画面が古い数を見て押した
            assertThat(r.ok()).isFalse();
            assertThat(r.code()).isEqualTo("MOVED");
            verifyNoInsert();
            assertThat(takeSwing("6170").ok()).as("断っただけなら次は通る").isTrue();
        }

        @Test void settlingResetsTheCount() {
            swinging();
            hold(1);
            scale("6170", true); // 途中で安定した: 普通の取り入れの番
            assertThat(hub.swing("truck", clock.instant())).isNull();
            assertThat(takeSwing("6170").code()).isEqualTo("MOVED");
            scale("6180", false);
            hold(9);
            assertThat(hub.swing("truck", clock.instant())).as("揺れの秒は数え直し").isNull();
            hold(1);
            assertThat(hub.swing("truck", clock.instant()).mode()).isEqualByComparingTo("6180");
            verifyNoInsert();
        }

        @Test void aTieGoesToTheMoreRecentValue() {
            scale("6150", false);
            hold(5);
            scale("6170", false);
            hold(5);
            assertThat(hub.swing("truck", clock.instant()).mode()).isEqualByComparingTo("6170");
        }

        @Test void aTieGoesToTheMoreRecentValueTheOtherWayRound() {
            scale("6170", false);
            hold(5);
            scale("6150", false);
            hold(5);
            assertThat(hub.swing("truck", clock.instant()).mode()).isEqualByComparingTo("6150");
        }

        @Test void onlyTheLastThirtySecondsCount() {
            scale("6150", false);
            hold(25);
            scale("6170", false);
            hold(16);
            // 全体では 6,150 が 25 秒で最長だが、直近 30 秒では 6,150 は 14 秒・6,170 は 16 秒
            var w = hub.swing("truck", clock.instant());
            assertThat(w.mode()).isEqualByComparingTo("6170");
            hold(15); // 6,150 が窓から完全に出たら範囲からも消える
            w = hub.swing("truck", clock.instant());
            assertThat(w.min()).isEqualByComparingTo("6170");
        }

        @Test void theSameSwingDoesNotGoIntoTwoCellsInARow() {
            swinging();
            hold(1);
            assertThat(takeSwing("6170").ok()).isTrue();
            assertThat(hub.swing("truck", clock.instant())).isNull();
            assertThat(takeSwing("6170").code()).isEqualTo("UNSTABLE");
            scale("6180", false);
            hold(9);
            assertThat(hub.swing("truck", clock.instant())).isNull();
            hold(1);
            assertThat(hub.swing("truck", clock.instant())).as("また 10 秒揺れたら取れる").isNotNull();
            verify(jdbc, times(1)).queryForObject(anyString(), eq(Long.class), any(Object[].class));
        }

        @Test void dbFailureGivesTheSwingBack() {
            swinging();
            hold(1);
            when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class)))
                    .thenThrow(new DataAccessResourceFailureException("down"));
            assertThatThrownBy(() -> takeSwing("6170")).isInstanceOf(DataAccessResourceFailureException.class);
            assertThat(hub.swing("truck", clock.instant())).isNotNull();
        }

        @Test void anEmptyScaleNeverSwings() {
            scale("10", false);
            hold(3);
            scale("20", false);
            hold(3);
            scale("-10", false);
            hold(6);
            assertThat(hub.swing("truck", clock.instant())).isNull();
        }

        @Test void theNextTruckStartsItsOwnCount() {
            swinging();
            hold(1);
            assertThat(hub.swing("truck", clock.instant())).isNotNull();
            scale("0", false); // 揺れたまま降りた
            clock.advance(Duration.ofSeconds(1));
            scale("3200", false); // 次の車
            hold(1);
            assertThat(hub.swing("truck", clock.instant())).as("前の車の揺れを引き継がない").isNull();
            assertThat(takeSwing("6170").ok()).isFalse();
            verifyNoInsert();
        }

        @Test void aBrokenLineOrAStaleReadingIsRefused() {
            swinging();
            hold(1);
            clock.advance(Duration.ofSeconds(3)); // 便りが 2 秒超えて古い
            assertThat(takeSwing("6170").code()).isEqualTo("STALE");
            clock.advance(Duration.ofSeconds(3)); // 5 秒超えて未接続
            assertThat(hub.swing("truck", clock.instant())).isNull();
            assertThat(takeSwing("6170").code()).isEqualTo("OFFLINE");
            verifyNoInsert();
        }

        @Test void switchOffRefusesAndShowsNothing() {
            swinging();
            hold(1);
            var off = new ScaleSettingsService.Settings(false, false, new BigDecimal("0.5"), new BigDecimal("10"));
            when(settings.get()).thenReturn(off);
            assertThat(takeSwing("6170").code()).isEqualTo("DISABLED");
            assertThat(ScaleStatusView.both(hub, off).truck().swing()).isNull();
            verifyNoInsert();
        }

        @Test void theScreenGetsTheRangeAndTheLongestHeldValue() {
            swinging();
            assertThat(ScaleStatusView.both(hub, on).truck().swing()).isNull();
            hold(1);
            var truck = ScaleStatusView.both(hub, on).truck();
            assertThat(truck.stable()).isFalse();
            assertThat(truck.swing().min()).isEqualByComparingTo("6150");
            assertThat(truck.swing().max()).isEqualByComparingTo("6190");
            assertThat(truck.swing().mode()).isEqualByComparingTo("6170");
            assertThat(truck.justLeft()).isNull();
        }

        @Test void becomingTakeableWakesTheScreensWithoutAnyNewReading() {
            swinging();
            hub.watchOffline();
            String t = hub.token();
            hold(1); // 同じ値のまま 10 秒目を越えた（値は変わっていない）
            assertThat(hub.token()).isEqualTo(t);
            hub.watchOffline();
            assertThat(hub.token()).isNotEqualTo(t);
        }

        @Test void aChangeOfTheLongestHeldValueWakesTheScreensWithoutAnyNewReading() {
            // #1586 Codex P2: 値は 6,170 のまま、30 秒の窓の中で一番長い値だけが 6,150 → 6,170 へ移る
            scale("6150", false);
            hold(20);
            scale("6170", false);
            hold(10);
            assertThat(hub.swing("truck", clock.instant()).mode()).isEqualByComparingTo("6150");
            hub.watchOffline();
            String t = hub.token();
            hold(6);
            assertThat(hub.swing("truck", clock.instant()).mode()).isEqualByComparingTo("6170");
            assertThat(hub.token()).as("心跳だけでは起こさない").isEqualTo(t);
            hub.watchOffline();
            assertThat(hub.token()).isNotEqualTo(t);
        }

        @Test void theValuesAreSentAsPlainNumbers() {
            // A 11-12 意見 2: stripTrailingZeros の 12340 は 1.234E+4 になる
            scale("12340.0", false);
            hold(4);
            scale("12350.0", false);
            hold(7);
            var w = hub.swing("truck", clock.instant());
            assertThat(w.mode().toString()).isEqualTo("12350");
            assertThat(w.min().toString()).isEqualTo("12340");
            assertThat(w.max().toString()).isEqualTo("12350");
        }

        @Test void theStableRuleItselfIsNotLoosened() {
            // 裁定 215: 揺れている読数を普通の取り入れ（番号で押す）では取れないまま
            swinging();
            hold(1);
            long cur = hub.current("truck").seq();
            assertThat(svc.take("truck", cur, ScaleTakeService.Channel.PC, "op").code()).isEqualTo("UNSTABLE");
            verifyNoInsert();
        }
    }
}
