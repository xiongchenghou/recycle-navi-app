package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.CounterTabletNoticeService.Flag;
import com.scrapmetalrecycling.service.CounterTabletNoticeService.Reason;
import com.scrapmetalrecycling.service.CounterTabletNoticeService.TabBadge;
import com.scrapmetalrecycling.service.CounterTabletNoticeService.TabletState;
import com.scrapmetalrecycling.service.CounterTabletNoticeService.Tone;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** PC のタブの角標（OCR iPad 流程改版 第②便）。判断は純関数 decideLive / decideConfirmed / pick / merge が持つ */
class CounterTabletNoticeServiceTest {
    private static final UUID S = UUID.fromString("00000000-0000-0000-0000-0000000000a1");
    private static final UUID D = UUID.fromString("00000000-0000-0000-0000-0000000000d1");
    private static final LocalDateTime T0 = LocalDateTime.of(2026, 11, 11, 10, 0, 0);

    private static TabletState state(String page, int pageAgo, Map<Flag, LocalDateTime> flags, LocalDateTime plateAt) {
        return new TabletState(D, page, T0.minusSeconds(pageAgo), flags, plateAt, T0);
    }

    private static Map<Flag, LocalDateTime> flags(Flag flag, int ago) {
        Map<Flag, LocalDateTime> m = new EnumMap<>(Flag.class);
        m.put(flag, T0.minusSeconds(ago));
        return m;
    }

    private static TabBadge live(boolean offline, TabletState st, boolean waiting) {
        return CounterTabletNoticeService.decideLive(S, "tab-1", offline, st, waiting, T0);
    }

    @Nested
    @DisplayName("占めている受付")
    class Live {
        @Test
        @DisplayName("平常（何も知らせていない・止まりも閾値未満）は角標なし")
        void quiet() {
            assertThat(live(false, null, false)).isNull();
            assertThat(live(false, state("scan", 44, Map.of(), null), false)).isNull();
            assertThat(live(false, state("profile", 89, Map.of(), null), false)).isNull();
            assertThat(live(false, state("details", 600, Map.of(), null), false)).isNull();
        }

        @Test
        @DisplayName("赤: 離線・係員待ち・読めなかった 3 回・カメラ不可・欠けが 20 秒")
        void reds() {
            assertThat(live(true, null, false).reason()).isEqualTo(Reason.OFFLINE);
            assertThat(live(false, null, true).reason()).isEqualTo(Reason.WAIT_STAFF);
            assertThat(live(false, state("wait", 0, Map.of(), null), false).reason()).isEqualTo(Reason.WAIT_STAFF);
            assertThat(live(false, state("scan", 0, flags(Flag.SCAN_FAIL_3, 0), null), false).reason()).isEqualTo(Reason.SCAN_FAIL);
            assertThat(live(false, state("scan", 0, flags(Flag.CAMERA_BLOCKED, 0), null), false).reason()).isEqualTo(Reason.CAMERA);
            TabBadge missing = live(false, state("profile", 30, flags(Flag.CONTACT_MISSING, 20), null), false);
            assertThat(missing.tone()).isEqualTo(Tone.RED);
            assertThat(missing.reason()).isEqualTo(Reason.CONTACT_MISSING);
            assertThat(missing.seconds()).isEqualTo(20);
        }

        @Test
        @DisplayName("欠けは 19 秒ではまだ出ない（閾値の境）")
        void contactMissingBoundary() {
            assertThat(live(false, state("profile", 19, flags(Flag.CONTACT_MISSING, 19), null), false)).isNull();
        }

        @Test
        @DisplayName("橙: 車が違う・扫証件 45 秒・確認 90 秒・署名 90 秒")
        void oranges() {
            assertThat(live(false, state("profile", 0, Map.of(), T0), false).reason()).isEqualTo(Reason.PLATE_NOT_MINE);
            TabBadge scan = live(false, state("scan", 45, Map.of(), null), false);
            assertThat(scan.tone()).isEqualTo(Tone.ORANGE);
            assertThat(scan.reason()).isEqualTo(Reason.STALL_SCAN);
            assertThat(scan.seconds()).isEqualTo(45);
            assertThat(live(false, state("profile", 90, Map.of(), null), false).reason()).isEqualTo(Reason.STALL_PROFILE);
            assertThat(live(false, state("sign", 90, Map.of(), null), false).reason()).isEqualTo(Reason.STALL_SIGN);
        }

        @Test
        @DisplayName("先後: 離線＞係員待ち＞読めない＞カメラ＞欠け＞車が違う＞止まり")
        void order() {
            Map<Flag, LocalDateTime> all = new EnumMap<>(Flag.class);
            all.put(Flag.SCAN_FAIL_3, T0); all.put(Flag.CAMERA_BLOCKED, T0); all.put(Flag.CONTACT_MISSING, T0.minusSeconds(60));
            TabletState st = state("scan", 300, all, T0);
            assertThat(live(true, st, true).reason()).isEqualTo(Reason.OFFLINE);
            assertThat(live(false, st, true).reason()).isEqualTo(Reason.WAIT_STAFF);
            assertThat(live(false, st, false).reason()).isEqualTo(Reason.SCAN_FAIL);
            all.remove(Flag.SCAN_FAIL_3);
            assertThat(live(false, st, false).reason()).isEqualTo(Reason.CAMERA);
            all.remove(Flag.CAMERA_BLOCKED);
            assertThat(live(false, st, false).reason()).isEqualTo(Reason.CONTACT_MISSING);
            all.remove(Flag.CONTACT_MISSING);
            assertThat(live(false, st, false).reason()).isEqualTo(Reason.PLATE_NOT_MINE);
            assertThat(live(false, state("scan", 300, Map.of(), null), false).reason()).isEqualTo(Reason.STALL_SCAN);
        }
    }

    @Nested
    @DisplayName("確認したまま PC が閉じていない受付")
    class Confirmed {
        @Test
        @DisplayName("44 秒までは緑・45 秒から橙・時刻が読めなければなし")
        void greenThenOrange() {
            assertThat(CounterTabletNoticeService.decideConfirmed(S, "t", T0.minusSeconds(0), T0).tone()).isEqualTo(Tone.GREEN);
            assertThat(CounterTabletNoticeService.decideConfirmed(S, "t", T0.minusSeconds(44), T0).tone()).isEqualTo(Tone.GREEN);
            TabBadge stale = CounterTabletNoticeService.decideConfirmed(S, "t", T0.minusSeconds(45), T0);
            assertThat(stale.tone()).isEqualTo(Tone.ORANGE);
            assertThat(stale.reason()).isEqualTo(Reason.CONFIRMED_STALE);
            assertThat(CounterTabletNoticeService.decideConfirmed(S, "t", null, T0)).isNull();
        }

        @Test
        @DisplayName("2 つ出せるときは強い色。同じ色なら占めている受付")
        void pick() {
            TabBadge red = new TabBadge(S, "a", Tone.RED, Reason.SCAN_FAIL, null);
            TabBadge orange = new TabBadge(S, "b", Tone.ORANGE, Reason.CONFIRMED_STALE, 50);
            TabBadge green = new TabBadge(S, "b", Tone.GREEN, Reason.CONFIRMED, 3);
            TabBadge liveOrange = new TabBadge(S, "a", Tone.ORANGE, Reason.STALL_SCAN, 50);
            assertThat(CounterTabletNoticeService.pick(red, orange)).isEqualTo(red);
            assertThat(CounterTabletNoticeService.pick(null, green)).isEqualTo(green);
            assertThat(CounterTabletNoticeService.pick(liveOrange, null)).isEqualTo(liveOrange);
            assertThat(CounterTabletNoticeService.pick(green == null ? null : null, null)).isNull();
            assertThat(CounterTabletNoticeService.pick(liveOrange, orange)).isEqualTo(liveOrange);
            assertThat(CounterTabletNoticeService.pick(null, null)).isNull();
            TabBadge liveGreenless = new TabBadge(S, "a", Tone.ORANGE, Reason.PLATE_NOT_MINE, null);
            assertThat(CounterTabletNoticeService.pick(liveGreenless, green)).isEqualTo(liveGreenless);
        }
    }

    @Nested
    @DisplayName("知らせの合わせ方")
    class Merge {
        @Test
        @DisplayName("同じ頁なら止まりの起点を動かさない・頁が変われば起点は今")
        void pageSince() {
            TabletState first = CounterTabletNoticeService.merge(null, D, "scan", List.of(), false, T0);
            TabletState same = CounterTabletNoticeService.merge(first, D, "scan", List.of(), false, T0.plusSeconds(30));
            assertThat(same.pageSince()).isEqualTo(T0);
            TabletState moved = CounterTabletNoticeService.merge(same, D, "profile", List.of(), false, T0.plusSeconds(40));
            assertThat(moved.pageSince()).isEqualTo(T0.plusSeconds(40));
        }

        @Test
        @DisplayName("状態は差し替え（送らなければ消える）・続く状態は最初の時刻を残す・知らない語は捨てる")
        void flags() {
            TabletState a = CounterTabletNoticeService.merge(null, D, "profile", List.of("CONTACT_MISSING", "NOPE"), false, T0);
            assertThat(a.flagsSince()).containsOnlyKeys(Flag.CONTACT_MISSING);
            TabletState b = CounterTabletNoticeService.merge(a, D, "profile", List.of("CONTACT_MISSING"), false, T0.plusSeconds(25));
            assertThat(b.flagsSince().get(Flag.CONTACT_MISSING)).isEqualTo(T0);
            TabletState c = CounterTabletNoticeService.merge(b, D, "profile", List.of(), false, T0.plusSeconds(30));
            assertThat(c.flagsSince()).isEmpty();
        }

        @Test
        @DisplayName("「車が違う」は一度押したら受付の間ずっと残る")
        void plateSticks() {
            TabletState a = CounterTabletNoticeService.merge(null, D, "profile", List.of(), true, T0);
            TabletState b = CounterTabletNoticeService.merge(a, D, "sign", List.of(), false, T0.plusSeconds(10));
            assertThat(b.plateNotMineAt()).isEqualTo(T0);
        }
    }

    @Nested
    @DisplayName("受ける・断る")
    class Report {
        @Test
        @DisplayName("他の端末の受付・終わった受付は断る（買取・販売どちらでも受ける）")
        void rejects() {
            JdbcTemplate jdbc = mock(JdbcTemplate.class);
            when(jdbc.queryForList(anyString(), eq(String.class), any(), any())).thenReturn(List.of());
            CounterTabletNoticeService svc = new CounterTabletNoticeService(jdbc);
            assertThatThrownBy(() -> svc.report(S, D, "scan", List.of(), false)).isInstanceOf(ResourceNotFoundException.class);
            when(jdbc.queryForList(anyString(), eq(String.class), any(), any())).thenReturn(List.of("COMPLETED"));
            assertThatThrownBy(() -> svc.report(S, D, "scan", List.of(), false)).isInstanceOf(ResourceNotFoundException.class);
            when(jdbc.queryForList(anyString(), eq(String.class), any(), any())).thenReturn(List.of("IN_PROGRESS"));
            svc.report(S, D, "scan", List.of("SCAN_FAIL_3"), false);
        }
    }
}
