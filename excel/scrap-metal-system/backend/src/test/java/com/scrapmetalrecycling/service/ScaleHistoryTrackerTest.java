package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.ScaleHistoryTracker.*;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("秤の履歴: 読数を出来事へ畳む")
class ScaleHistoryTrackerTest {
    private static final LocalDateTime T0 = LocalDateTime.of(2026, 11, 7, 10, 0, 0);
    private final ScaleHistoryTracker t = new ScaleHistoryTracker(new BigDecimal("20"));
    private long seq;

    private static LocalDateTime at(long sec) { return T0.plusSeconds(sec); }
    private List<Op> see(long sec, String value, boolean stable) {
        return t.observe(new BigDecimal(value), stable, at(sec), "boot", ++seq, "pc");
    }
    private static <T> List<T> only(List<Op> ops, Class<T> type) {
        return ops.stream().filter(type::isInstance).map(type::cast).toList();
    }

    @Test void 空の秤は繋がった控えだけで出来事を作らない() {
        List<Op> all = new ArrayList<>();
        for (int i = 0; i < 30; i++) all.addAll(see(i, i % 2 == 0 ? "0" : "10", true));
        assertThat(only(all, OpenSpan.class)).hasSize(1);
        assertThat(only(all, InsertStable.class)).isEmpty();
        assertThat(only(all, InsertPeak.class)).isEmpty();
    }

    @Test void 安定した値は1行で心跳では増えず値が変わると閉じる() {
        see(0, "0", true);
        see(1, "3000", false);
        List<Op> first = see(3, "5620", true);
        assertThat(only(first, InsertStable.class)).singleElement().satisfies(i -> {
            assertThat(i.value()).isEqualByComparingTo("5620");
            assertThat(i.tripStartedAt()).isEqualTo(at(1));
            assertThat(i.at()).isEqualTo(at(3));
        });
        assertThat(see(4, "5620", true)).isEmpty();
        assertThat(see(5, "5620", false)).as("同じ値で安定だけ揺れても閉じない").isEmpty();
        assertThat(see(6, "5620", true)).as("同じ値へ戻っても 2 行にしない").isEmpty();
        List<Op> changed = see(7, "5630", false);
        assertThat(only(changed, CloseStable.class)).singleElement()
                .satisfies(c -> assertThat(c.at()).isEqualTo(at(7)));
    }

    @Test void 同じ乗り降りの中の2つの値は同じ旅の時刻を持ち0へ戻ると別の旅() {
        see(0, "0", true);
        InsertStable a = only(see(1, "5620", true), InsertStable.class).get(0);
        InsertStable b = only(see(5, "5000", true), InsertStable.class).get(0);
        assertThat(b.tripStartedAt()).isEqualTo(a.tripStartedAt());
        assertThat(only(see(9, "0", true), CloseStable.class)).hasSize(1);
        InsertStable c = only(see(20, "2180", true), InsertStable.class).get(0);
        assertThat(c.tripStartedAt()).isEqualTo(at(20));
    }

    @Test void 一度も止まらずに降りたら最大値だけ残す() {
        see(0, "0", true);
        assertThat(see(1, "1200", false)).isEmpty();
        see(2, "5300", false);
        see(3, "2100", false);
        assertThat(only(see(4, "0", false), InsertPeak.class)).singleElement().satisfies(p -> {
            assertThat(p.value()).isEqualByComparingTo("5300");
            assertThat(p.tripStartedAt()).isEqualTo(at(1));
            assertThat(p.endedAt()).isEqualTo(at(4));
        });
    }

    @Test void 止まった値がある旅には最大値を足さない() {
        see(0, "0", true);
        see(1, "9000", false);
        see(2, "5620", true);
        assertThat(only(see(3, "0", true), InsertPeak.class)).isEmpty();
    }

    @Test void 読数が途切れたら最後に届いた時刻で全部閉じ次は別の控え() {
        see(0, "5620", true);
        see(4, "5620", true);
        assertThat(t.tick(at(9))).as("5 秒ちょうどはまだ繋がっている").isEmpty();
        List<Op> ops = t.tick(at(10));
        assertThat(only(ops, CloseStable.class).get(0).at()).isEqualTo(at(4));
        assertThat(only(ops, CloseSpan.class).get(0).at()).isEqualTo(at(4));
        assertThat(t.tick(at(20))).as("閉じるのは 1 回だけ").isEmpty();
        List<Op> back = see(30, "5620", true);
        assertThat(only(back, OpenSpan.class)).hasSize(1);
        assertThat(only(back, InsertStable.class)).as("繋がり直したら同じ値でも新しい行").hasSize(1);
    }

    @Test void 見回りが無くても次の読数で途切れに気づく() {
        see(0, "0", true);
        List<Op> ops = see(60, "0", true);
        assertThat(only(ops, CloseSpan.class).get(0).at()).isEqualTo(at(0));
        assertThat(only(ops, OpenSpan.class).get(0).at()).isEqualTo(at(60));
    }

    @Test void 繋がっている間は60秒ごとに控えを伸ばす() {
        List<Op> all = new ArrayList<>();
        for (int i = 0; i <= 125; i++) all.addAll(see(i, "0", true));
        assertThat(only(all, TouchSpan.class)).extracting(TouchSpan::at).containsExactly(at(60), at(120));
    }

    @Test void 止めるときは閉じ切り何も無ければ何も出さない() {
        assertThat(t.shutdown()).isEmpty();
        see(0, "5620", true);
        List<Op> ops = t.shutdown();
        assertThat(only(ops, CloseStable.class)).hasSize(1);
        assertThat(only(ops, CloseSpan.class)).hasSize(1);
    }
}
