package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@DisplayName("秤の取り入れ（関門と記録）")
class ScaleTakeServiceTest {
    private final ScaleTestClock clock = new ScaleTestClock();
    private final ScaleReadingHub hub = new ScaleReadingHub(clock);
    private final ScaleSettingsService settings = mock(ScaleSettingsService.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final ScaleTakeService svc = new ScaleTakeService(hub, settings, jdbc);

    private void enabled(boolean small) {
        when(settings.get()).thenReturn(new ScaleSettingsService.Settings(small, false, new BigDecimal("0.5"), null));
    }

    @Test void switchOffWritesNothing() {
        enabled(false);
        long s = hub.report("small", new BigDecimal("12.7"), true, "pi").seq();
        var r = svc.take("small", s, ScaleTakeService.Channel.PC, "op");
        assertThat(r.ok()).isFalse();
        assertThat(r.code()).isEqualTo("DISABLED");
        assertThat(r.value()).isNull();
        verifyNoInteractions(jdbc);
        assertThat(hub.current("small").taken()).isFalse();
    }

    @Test void okWritesOneRowWithTheServerValueFloored() {
        enabled(true);
        long s = hub.report("small", new BigDecimal("12.7"), true, "pi").seq();
        when(jdbc.queryForObject(startsWith("INSERT INTO scale_takes"), eq(Long.class), any(Object[].class))).thenReturn(77L);
        var r = svc.take("small", s, ScaleTakeService.Channel.FIELD, "FIELD:x");
        assertThat(r.ok()).isTrue();
        // 第 3 条〔仮番〕: 書いた行の id を返す（画面が伝票明細へ持たせる）
        assertThat(r.takeId()).isEqualTo(77L);
        assertThat(r.value()).isEqualByComparingTo("12.5");
        verify(jdbc).queryForObject(startsWith("INSERT INTO scale_takes"), eq(Long.class), eq("small"), eq(hub.bootId()), eq(s),
                eq(new BigDecimal("12.7")), eq(new BigDecimal("12.5")), eq(new BigDecimal("0.5")),
                eq(true), eq(false), eq("FIELD"), eq("FIELD:x"), any(), isNull(), isNull(), isNull(), isNull());
        // 二度目（もう片方の端末）は通らず、書かない
        var again = svc.take("small", s, ScaleTakeService.Channel.PC, "op");
        assertThat(again.code()).isEqualTo("TAKEN");
        verify(jdbc, times(1)).queryForObject(anyString(), eq(Long.class), any(Object[].class));
    }

    @Test void unstableArrivingBetweenJudgeAndGateIsRefused() {
        // #1075 Codex P2: 判定の直後に「同じ重さ・不安定」が来ても（番号は進まない）取り入れない
        enabled(true);
        long s = hub.report("small", new BigDecimal("12.7"), true, "pi").seq();
        clock.onNextRead(() -> hub.report("small", new BigDecimal("12.7"), false, "pi"));
        var r = svc.take("small", s, ScaleTakeService.Channel.PC, "op");
        assertThat(r.ok()).isFalse();
        assertThat(r.code()).isEqualTo("UNSTABLE");
        assertThat(r.value()).isNull();
        verifyNoInteractions(jdbc);
        assertThat(hub.current("small").taken()).isFalse();
    }

    @Test void duplicateKeyIsTaken() {
        enabled(true);
        long s = hub.report("small", new BigDecimal("3"), true, "pi").seq();
        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class))).thenThrow(new DuplicateKeyException("dup"));
        assertThat(svc.take("small", s, ScaleTakeService.Channel.PC, "op").code()).isEqualTo("TAKEN");
    }

    @Test void dbFailureReleasesTheGate() {
        enabled(true);
        long s = hub.report("small", new BigDecimal("3"), true, "pi").seq();
        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class))).thenThrow(new DataAccessResourceFailureException("down"));
        assertThatThrownBy(() -> svc.take("small", s, ScaleTakeService.Channel.PC, "op"))
                .isInstanceOf(DataAccessResourceFailureException.class);
        assertThat(hub.current("small").taken()).isFalse();
    }

    @Test void targetIsRecordedAsGiven() {
        enabled(true);
        long s = hub.report("small", new BigDecimal("12.7"), true, "pi").seq();
        svc.take("small", s, ScaleTakeService.Channel.PC, "op", new ScaleTakeService.Target("tab-9", 42L, 3, "gross"));
        verify(jdbc).queryForObject(startsWith("INSERT INTO scale_takes"), eq(Long.class), eq("small"), eq(hub.bootId()), eq(s),
                any(), any(), any(), eq(true), eq(false), eq("PC"), eq("op"), any(), eq("tab-9"), eq(42L), eq(3), eq("gross"));
    }

    @Test void malformedTargetPartsAreDroppedButTheTakeStillGoesThrough() {
        assertThat(ScaleTakeService.Target.of("  t1 ", null, 0, "tare")).isEqualTo(new ScaleTakeService.Target("t1", null, 0, "tare"));
        assertThat(ScaleTakeService.Target.of("t1", 7L, 0, "tare").slipId()).isEqualTo(7L);
        assertThat(ScaleTakeService.Target.of("t1", 0L, 0, "tare").slipId()).isNull();
        assertThat(ScaleTakeService.Target.of("t1", -3L, 0, "tare").slipId()).isNull();
        assertThat(ScaleTakeService.Target.of("t1", null, 99, "gross").row()).isEqualTo(99);
        assertThat(ScaleTakeService.Target.of("t1", null, 100, "gross").row()).isNull();
        assertThat(ScaleTakeService.Target.of("t1", null, -1, "gross").row()).isNull();
        assertThat(ScaleTakeService.Target.of("t1", null, 1, "dust").field()).isNull();
        assertThat(ScaleTakeService.Target.of(" ", null, 1, "gross").ref()).isNull();
        assertThat(ScaleTakeService.Target.of("x".repeat(65), null, 1, "gross").ref()).isNull();
        assertThat(ScaleTakeService.Target.of("x".repeat(64), null, 1, "gross").ref()).hasSize(64);

        enabled(true);
        long s = hub.report("small", new BigDecimal("12.7"), true, "pi").seq();
        var r = svc.take("small", s, ScaleTakeService.Channel.PC, "op", new ScaleTakeService.Target("t", -1L, 500, "price"));
        assertThat(r.ok()).as("記録の欠けで取り入れを止めない").isTrue();
        verify(jdbc).queryForObject(startsWith("INSERT INTO scale_takes"), eq(Long.class), eq("small"), eq(hub.bootId()), eq(s),
                any(), any(), any(), eq(true), eq(false), eq("PC"), eq("op"), any(), eq("t"), isNull(), isNull(), isNull());
    }

    // ── 画面が値を捨てた（2.5 10-24）──
    private long takenSmall() {
        enabled(true);
        long s = hub.report("small", new BigDecimal("12.7"), true, "pi").seq();
        assertThat(svc.take("small", s, ScaleTakeService.Channel.PC, "op").ok()).isTrue();
        return s;
    }

    @Test void discardMarksTheRowAndReleasesTheSameReading() {
        long s = takenSmall();
        when(jdbc.update(startsWith("UPDATE scale_takes"), any(Object[].class))).thenReturn(1);
        var d = svc.discard("small", s, ScaleTakeService.Channel.PC, "op");
        assertThat(d.ok()).isTrue();
        assertThat(d.released()).isTrue();
        verify(jdbc).update(startsWith("UPDATE scale_takes SET discarded_at"), any(), eq("op"), eq("small"), eq(hub.bootId()), eq(s), eq("PC"), eq("op"));
        assertThat(hub.current("small").taken()).as("同じ安定読数をもう一度取れる").isFalse();
        assertThat(svc.take("small", s, ScaleTakeService.Channel.PC, "op").ok()).isTrue();
    }

    @Test void discardOfARowThatIsNotMineKeepsTheGate() {
        long s = takenSmall();
        when(jdbc.update(startsWith("UPDATE scale_takes"), any(Object[].class))).thenReturn(0);
        var d = svc.discard("small", s, ScaleTakeService.Channel.FIELD, "FIELD:other");
        assertThat(d.ok()).isFalse();
        assertThat(d.released()).isFalse();
        assertThat(hub.current("small").taken()).as("他人の取り入れの関門は戻さない").isTrue();
    }

    @Test void discardAfterTheReadingMovedOnlyMarks() {
        long s = takenSmall();
        hub.report("small", new BigDecimal("20.1"), true, "pi");
        when(jdbc.update(startsWith("UPDATE scale_takes"), any(Object[].class))).thenReturn(1);
        var d = svc.discard("small", s, ScaleTakeService.Channel.PC, "op");
        assertThat(d.ok()).isTrue();
        assertThat(d.released()).as("番号が進んでいれば印だけ").isFalse();
        assertThat(hub.current("small").seq()).isNotEqualTo(s);
    }
}
