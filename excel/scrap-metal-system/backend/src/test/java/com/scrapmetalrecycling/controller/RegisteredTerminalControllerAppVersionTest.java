package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.FieldTerminalStatusService;
import com.scrapmetalrecycling.service.OcrTerminalStatusService;
import com.scrapmetalrecycling.service.RegisteredTerminalPurpose;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 🔴 外場が名乗った前端の版を、PC の「登録済み端末」一覧の行へ載せる（2026-11-13・DT3 が配布 9 回を取り残した）。
 * 版は用途の hook（外場は {@code FieldTerminalPurpose}）が覚えている物を<b>端末の id で</b>引く。
 */
@DisplayName("登録済み端末の一覧: 外場が名乗った版を行に載せる")
class RegisteredTerminalControllerAppVersionTest {

    private static final UUID DT3 = UUID.fromString("00000000-0000-0000-0000-0000000000d3");
    private static final UUID SPARE = UUID.fromString("00000000-0000-0000-0000-00000000005e");

    private static RegisteredTerminalService.TerminalRow row(UUID id, String name) {
        LocalDateTime t = LocalDateTime.of(2026, 11, 13, 9, 0);
        return new RegisteredTerminalService.TerminalRow(id, "FIELD", name, "ACTIVE", t, "架空 太郎", null, t, null, null, null);
    }

    @Test
    @DisplayName("名乗った端末には版が載り、名乗っていない端末は null")
    void versionFollowsTerminalId() {
        RegisteredTerminalService registry = mock(RegisteredTerminalService.class);
        RegisteredTerminalPurpose hook = mock(RegisteredTerminalPurpose.class);
        when(hook.connected()).thenReturn(Set.of(DT3));
        when(hook.todayOnly()).thenReturn(List.of());
        when(hook.appVersions()).thenReturn(Map.of(DT3, "b2026-11-13.1012.g31f6-2c4"));
        when(registry.purposeOf("FIELD")).thenReturn(Optional.of(hook));
        when(registry.list("FIELD")).thenReturn(List.of(row(DT3, "DT3"), row(SPARE, "予備")));
        when(registry.openCodes("FIELD")).thenReturn(List.of());

        var c = new RegisteredTerminalController(registry, mock(CurrentActorService.class),
                mock(OcrTerminalStatusService.class), mock(FieldTerminalStatusService.class));
        var rows = c.overview("FIELD").terminals();

        assertThat(rows).extracting(RegisteredTerminalController.TerminalView::name,
                        RegisteredTerminalController.TerminalView::appVersion)
                .containsExactly(org.assertj.core.groups.Tuple.tuple("DT3", "b2026-11-13.1012.g31f6-2c4"),
                        org.assertj.core.groups.Tuple.tuple("予備", null));
    }
}
