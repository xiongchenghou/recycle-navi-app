package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

/**
 * 🔴 開関（scale_settings）が OFF の間は、樹莓派が値を送り続けていても
 * PC の口は何も見せず・何も書かず・秤へ何も送らない（方案 v1 §4.5・大王 10-24「随时可切换，不影响营业」）。
 * 秤の帯・「↓」を描く画面は {@code enabled=false} を見て何も描かない＝今までどおり。
 */
@DisplayName("秤の口：開関 OFF の間は何も見せず・書かず・送らない")
class ScaleControllerSwitchOffTest {
    private final ScaleReadingHub hub = new ScaleReadingHub();
    private final ScaleSettingsService settings = mock(ScaleSettingsService.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final ScaleCommandQueue commands = mock(ScaleCommandQueue.class);
    private final CurrentActorService actors = mock(CurrentActorService.class);
    private final HttpServletRequest http = mock(HttpServletRequest.class);
    private final ScaleController controller = new ScaleController(
            hub, settings, new ScaleTakeService(hub, settings, jdbc), commands, actors);
    private long smallSeq;
    private long truckSeq;

    @BeforeEach
    void bothOffWhileThePiKeepsSending() {
        when(settings.get()).thenReturn(new ScaleSettingsService.Settings(false, false, new BigDecimal("0.5"), new BigDecimal("10")));
        when(actors.requireActor(http)).thenReturn(mock(CurrentActor.class));
        smallSeq = hub.report("small", new BigDecimal("128.3"), true, "pi-small").seq();
        truckSeq = hub.report("truck", new BigDecimal("12340"), true, "pi-office").seq();
    }

    private static void assertHidden(ScaleStatusView.One one) {
        assertThat(one.enabled()).isFalse();
        assertThat(one.connected()).isFalse();
        assertThat(one.value()).isNull();
        assertThat(one.seq()).isNull();
        assertThat(one.ageMs()).isNull();
        assertThat(one.step()).isNull();
    }

    @Test void statusShowsNoValue() {
        var both = controller.status();
        assertHidden(both.small());
        assertHidden(both.truck());
    }

    @Test void waitShowsNoValue() {
        @SuppressWarnings("unchecked")
        var res = (ResponseEntity<ScaleStatusView.Both>) controller.await(null).getResult();
        assertThat(res).isNotNull();
        assertHidden(res.getBody().small());
        assertHidden(res.getBody().truck());
    }

    @Test void takeIsRefusedAndWritesNothing() {
        for (var t : new Object[][]{{"small", smallSeq}, {"truck", truckSeq}}) {
            var r = controller.take(http, new ScaleController.TakeRequest((String) t[0], (Long) t[1], "tab-1", 42L, 0, "gross"));
            assertThat(r.ok()).isFalse();
            assertThat(r.code()).isEqualTo("DISABLED");
            assertThat(r.value()).isNull();
        }
        verifyNoInteractions(jdbc);
        assertThat(hub.current("small").taken()).isFalse();
        assertThat(hub.current("truck").taken()).isFalse();
    }

    @Test void tareAndZeroAreNotSentToTheScale() {
        for (String source : new String[]{"small", "truck"}) {
            for (String cmd : new String[]{"T", "Z"}) {
                assertThatThrownBy(() -> controller.command(http, new ScaleController.CommandRequest(source, cmd)))
                        .isInstanceOf(ResponseStatusException.class)
                        .hasMessageContaining("DISABLED");
            }
        }
        verifyNoInteractions(commands);
    }
}
