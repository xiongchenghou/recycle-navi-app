package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * PC「今日の受付」に返す回（{@code GET /counter/shifts}・大王 2026-10-19）。
 * 営業の回のコードは<b>「未登録の端末を通さない」を入れた後は返さない</b>（二段の上線の第 2 段）・第 1 段の間は返す・
 * テストの回はいつも返す・平板ごとに「同じネットワークか」と、登録端末か今日だけか。
 */
@DisplayName("カウンター: 今日の受付に返す回")
class CounterShiftViewTest {

    private final UUID live = UUID.randomUUID();
    private final UUID test = UUID.randomUUID();
    private final UUID sameNet = UUID.randomUUID();
    private final UUID otherNet = UUID.randomUUID();
    private final UUID unknown = UUID.randomUUID();
    private CounterController controller;
    private HttpServletRequest http;
    private final RegisteredTerminalService registry = mock(RegisteredTerminalService.class);
    private final UUID terminal = UUID.randomUUID();

    @BeforeEach
    void setup() {
        CounterShiftService shifts = mock(CounterShiftService.class);
        CounterDeviceService devices = mock(CounterDeviceService.class);
        CurrentActorService actors = mock(CurrentActorService.class);
        controller = new CounterController(null, null, shifts, null, null, null, null, devices, null, actors);
        org.springframework.test.util.ReflectionTestUtils.setField(controller, "registry", registry);
        http = mock(HttpServletRequest.class);
        when(http.getRemoteAddr()).thenReturn("203.0.113.5");
        CurrentActor me = mock(CurrentActor.class);
        when(me.operatorId()).thenReturn(1L);
        when(actors.requireActor(any())).thenReturn(me);
        LocalDateTime t = LocalDateTime.of(2026, 10, 19, 8, 31);
        when(shifts.openShiftsFor(1L)).thenReturn(List.of(
                new CounterShiftService.Shift(live, "LIVE", "482913", "架空 太郎", 1L, t),
                new CounterShiftService.Shift(test, "TEST", "305718", "架空 太郎", 1L, t)));
        when(shifts.devicesOf(live)).thenReturn(List.of(
                new CounterShiftService.ShiftDevice(sameNet, "受付1", t, t, terminal),
                new CounterShiftService.ShiftDevice(otherNet, "今日だけ 1", t, t, null),
                new CounterShiftService.ShiftDevice(unknown, "今日だけ 2", t, t, null)));
        when(shifts.devicesOf(test)).thenReturn(List.of());
        when(devices.sightingOf(sameNet)).thenReturn(Optional.of(new CounterDeviceService.DeviceSighting("203.0.113.5")));
        when(devices.sightingOf(otherNet)).thenReturn(Optional.of(new CounterDeviceService.DeviceSighting("198.51.100.7")));
        when(devices.sightingOf(unknown)).thenReturn(Optional.empty());
    }

    @Test
    @DisplayName("🔴 「未登録の端末を通さない」を入れた後は営業の回のコードを返さない。テストの回のコードは返す")
    void liveCodeIsHiddenOnceRegistrationIsRequired() {
        when(registry.requireRegistered()).thenReturn(true);
        var views = controller.shifts(http);
        assertThat(views).filteredOn(v -> v.mode().equals("LIVE")).singleElement()
                .satisfies(v -> assertThat(v.code()).isNull());
        assertThat(views).filteredOn(v -> v.mode().equals("TEST")).singleElement()
                .satisfies(v -> assertThat(v.code()).isEqualTo("305718"));
    }

    @Test
    @DisplayName("第 1 段（通さないを入れる前）は営業の回のコードも返す —— 登録が終わるまで今までどおり打って入れる")
    void liveCodeIsShownDuringFirstStage() {
        when(registry.requireRegistered()).thenReturn(false);
        assertThat(controller.shifts(http)).filteredOn(v -> v.mode().equals("LIVE")).singleElement()
                .satisfies(v -> assertThat(v.code()).isEqualTo("482913"));
    }

    @Test
    @DisplayName("🔴 平板ごとに、この PC と同じネットワークか（SAME / OTHER / 判らなければ UNKNOWN）と、登録端末の id・今日だけか")
    void eachDeviceSaysItsNetwork() {
        var liveView = controller.shifts(http).stream().filter(v -> v.mode().equals("LIVE")).findFirst().orElseThrow();
        assertThat(liveView.devices()).extracting(CounterController.ShiftDeviceView::network)
                .containsExactly("SAME", "OTHER", "UNKNOWN");
        assertThat(liveView.devices().getFirst().registeredTerminalId()).isEqualTo(terminal);
        assertThat(liveView.devices()).extracting(CounterController.ShiftDeviceView::todayOnly)
                .containsExactly(false, true, true);
        assertThat(liveView.devices().getFirst().name()).isEqualTo("受付1");
    }

    @Test
    @DisplayName("🔴 回ごとにスロットの開関を載せる（切れている間は PC が当たりの札を聞かない）・判らなければ null")
    void eachShiftCarriesTheSlotSwitch() {
        com.scrapmetalrecycling.service.CounterSlotService slots = mock(com.scrapmetalrecycling.service.CounterSlotService.class);
        org.springframework.test.util.ReflectionTestUtils.setField(controller, "slots", slots);
        when(slots.enabled()).thenReturn(false);
        assertThat(controller.shifts(http)).extracting(CounterController.ShiftView::perkLotteryOn).containsExactly(false, false);
        when(slots.enabled()).thenReturn(true);
        assertThat(controller.shifts(http)).extracting(CounterController.ShiftView::perkLotteryOn).containsExactly(true, true);
        when(slots.enabled()).thenThrow(new IllegalStateException("db"));
        assertThat(controller.shifts(http)).extracting(CounterController.ShiftView::perkLotteryOn).containsExactly(null, null);
    }

    @Test
    @DisplayName("回が 1 つも開いていなければ、スロットの開関を読みに行かない")
    void noOpenShiftDoesNotReadTheSlotSwitch() {
        com.scrapmetalrecycling.service.CounterSlotService slots = mock(com.scrapmetalrecycling.service.CounterSlotService.class);
        org.springframework.test.util.ReflectionTestUtils.setField(controller, "slots", slots);
        CounterShiftService shifts = (CounterShiftService) org.springframework.test.util.ReflectionTestUtils.getField(controller, "shifts");
        when(shifts.openShiftsFor(1L)).thenReturn(List.of());
        assertThat(controller.shifts(http)).isEmpty();
        verifyNoInteractions(slots);
    }
}
