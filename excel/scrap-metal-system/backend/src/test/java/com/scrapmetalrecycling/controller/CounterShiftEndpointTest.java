package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/** 営業終了の口（{@code POST /counter/shifts/{id}/close}・BOARD #66）。<b>他人のテストの回は閉じられない</b> */
@DisplayName("カウンター: 回を閉じる口")
class CounterShiftEndpointTest {

    private CounterShiftService shifts;
    private CurrentActorService actors;
    private CounterController controller;
    private HttpServletRequest http;
    private final UUID live = UUID.randomUUID();
    private final UUID othersTest = UUID.randomUUID();

    @BeforeEach
    void setup() {
        shifts = mock(CounterShiftService.class);
        actors = mock(CurrentActorService.class);
        controller = new CounterController(null, null, shifts, null, null, null, null, null, null, actors);
        http = mock(HttpServletRequest.class);
        CurrentActor me = mock(CurrentActor.class);
        when(me.operatorId()).thenReturn(1L);
        when(me.name()).thenReturn("架空 太郎");
        when(actors.requireActor(any())).thenReturn(me);
        when(shifts.openShiftsFor(1L)).thenReturn(List.of(
                new CounterShiftService.Shift(live, "LIVE", "482913", "架空 太郎", 1L, LocalDateTime.now())));
    }

    @Test
    @DisplayName("自分に見える回は閉じられる")
    void closesVisibleShift() {
        controller.closeShift(http, live);
        verify(shifts).close(live, "架空 太郎");
    }

    @Test
    @DisplayName("🔴 他人のテストの回（自分には見えない回）は 404 で、閉じない")
    void cannotCloseOthersShift() {
        assertThatThrownBy(() -> controller.closeShift(http, othersTest))
                .isInstanceOf(ResourceNotFoundException.class);
        verify(shifts, never()).close(any(), anyString());
    }

    @Test
    @DisplayName("🔴 権限監査 F5: テストの回（TEST）は管理者だけが開ける。操作員は 403 で、開かない")
    void operatorCannotOpenTestShift() {
        CurrentActor operator = new CurrentActor(1L, "op01", "架空 太郎", "OPERATOR", java.util.Set.of());
        when(actors.requireActor(any())).thenReturn(operator);
        assertThatThrownBy(() -> controller.openShift(http, new CounterController.OpenShiftBody("TEST")))
                .isInstanceOf(ForbiddenOperationException.class);
        verify(shifts, never()).open(anyString(), anyLong(), anyString());
    }

    @Test
    @DisplayName("権限監査 F5: 管理者はテストの回を開ける・営業の回（LIVE）は操作員も開ける")
    void adminOpensTestAndOperatorOpensLive() {
        CounterShiftService.Shift shift = new CounterShiftService.Shift(UUID.randomUUID(), "TEST", "123456", "架空 管理", 9L, LocalDateTime.now());
        when(shifts.open(anyString(), anyLong(), anyString())).thenReturn(shift);
        when(actors.requireActor(any())).thenReturn(new CurrentActor(9L, "admin", "架空 管理", "ADMIN", java.util.Set.of()));
        controller.openShift(http, new CounterController.OpenShiftBody("TEST"));
        verify(shifts).open("TEST", 9L, "架空 管理");

        when(actors.requireActor(any())).thenReturn(new CurrentActor(1L, "op01", "架空 太郎", "OPERATOR", java.util.Set.of()));
        controller.openShift(http, new CounterController.OpenShiftBody("LIVE"));
        verify(shifts).open("LIVE", 1L, "架空 太郎");
    }
}
