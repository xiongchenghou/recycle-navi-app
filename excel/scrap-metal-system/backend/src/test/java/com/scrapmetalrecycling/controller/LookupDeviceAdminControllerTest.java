package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.exception.LookupDeviceException;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.LookupDeviceService;
import com.scrapmetalrecycling.service.LookupDeviceService.DeviceView;
import com.scrapmetalrecycling.service.LookupDeviceService.IssuedCode;
import com.scrapmetalrecycling.service.LookupDeviceService.PendingCodeView;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@code /lookup-devices/*}（注文システム 設定 → 会社しらべ端末）の HTTP 契約。
 * ロールは {@code RoleAuthInterceptor}（クラスレベル ADMIN）が見るが、<b>誰が発行・停止したか</b>を
 * 残すために端点の中でも {@code CurrentActorService.requireAdmin} を通す（身元が取れなければ 403）。
 */
@DisplayName("LookupDeviceAdminController: 発行・一覧・停止")
class LookupDeviceAdminControllerTest {

    private MockMvc mvc;
    private LookupDeviceService devices;
    private CurrentActorService actors;

    private static final CurrentActor ADMIN = new CurrentActor(1L, "makoto", "誠", "ADMIN", Set.of());

    @BeforeEach
    void setUp() {
        devices = Mockito.mock(LookupDeviceService.class);
        actors = Mockito.mock(CurrentActorService.class);
        Mockito.when(actors.requireAdmin(Mockito.any())).thenReturn(ADMIN);
        mvc = MockMvcBuilders.standaloneSetup(new LookupDeviceAdminController(devices, actors))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    @DisplayName("一覧は端末・未使用コード・通路の開閉を返す")
    void listShape() throws Exception {
        LocalDateTime t = LocalDateTime.of(2026, 9, 16, 10, 0);
        Mockito.when(devices.isEnabled()).thenReturn(true);
        Mockito.when(devices.devices()).thenReturn(List.of(
                new DeviceView(7L, "事務所のパソコン", t, t.plusHours(3), 312, null, null,
                        "203.0.113.5", "203.0.113.9", "Mozilla/5.0 (iPhone)", "makoto")));
        Mockito.when(devices.pendingCodes()).thenReturn(List.of(
                new PendingCodeView(3L, "iPad", "makoto", t, t.plusMinutes(15))));

        mvc.perform(get("/lookup-devices"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(true))
                // 🔴 誰が・どこから・何で繋いだか（V100・大王の裁定 2026-09-16）。令牌は出さない
                .andExpect(jsonPath("$.devices[0].activatedIp").value("203.0.113.5"))
                .andExpect(jsonPath("$.devices[0].lastSeenIp").value("203.0.113.9"))
                .andExpect(jsonPath("$.devices[0].userAgent").value("Mozilla/5.0 (iPhone)"))
                .andExpect(jsonPath("$.devices[0].issuedBy").value("makoto"))
                .andExpect(jsonPath("$.devices[0].id").value(7))
                .andExpect(jsonPath("$.devices[0].label").value("事務所のパソコン"))
                .andExpect(jsonPath("$.devices[0].requestCount").value(312))
                .andExpect(jsonPath("$.pendingCodes[0].deviceLabel").value("iPad"));
    }

    @Test
    @DisplayName("発行: 端末名を受け取り、コードの原文をこの 1 回だけ返す。発行者は今の ADMIN の loginCode")
    void issueCode() throws Exception {
        Mockito.when(devices.issueCode("iPad", "makoto")).thenReturn(
                new IssuedCode("KAISHA-ABCD-EFGH", "iPad", LocalDateTime.of(2026, 9, 16, 10, 15)));

        mvc.perform(post("/lookup-devices/codes")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"label\":\"iPad\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("KAISHA-ABCD-EFGH"))
                .andExpect(jsonPath("$.deviceLabel").value("iPad"))
                .andExpect(jsonPath("$.expiresAt").exists());
    }

    @Test
    @DisplayName("発行: 端末名が空なら 400（サービスの IllegalArgumentException をそのまま 400 に）")
    void issueCodeValidation() throws Exception {
        Mockito.when(devices.issueCode(Mockito.any(), Mockito.any()))
                .thenThrow(new IllegalArgumentException("端末名を入力してください"));
        mvc.perform(post("/lookup-devices/codes")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"label\":\"  \"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("端末名を入力してください"));
    }

    @Test
    @DisplayName("停止: 204。無い端末は 404")
    void revoke() throws Exception {
        mvc.perform(post("/lookup-devices/7/revoke")).andExpect(status().isNoContent());
        Mockito.verify(devices).revoke(7L, "makoto");

        Mockito.doThrow(new LookupDeviceException(HttpStatus.NOT_FOUND, "LOOKUP_DEVICE_NOT_FOUND", "無い"))
                .when(devices).revoke(99L, "makoto");
        mvc.perform(post("/lookup-devices/99/revoke"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("LOOKUP_DEVICE_NOT_FOUND"));
    }

    @Test
    @DisplayName("身元が取れなければ 403 で、発行も停止も走らない")
    void requiresActor() throws Exception {
        Mockito.when(actors.requireAdmin(Mockito.any()))
                .thenThrow(new ForbiddenOperationException("この操作は ADMIN のみ行えます"));
        mvc.perform(post("/lookup-devices/codes")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"label\":\"iPad\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/lookup-devices/7/revoke")).andExpect(status().isForbidden());
        Mockito.verify(devices, Mockito.never()).issueCode(Mockito.any(), Mockito.any());
        Mockito.verify(devices, Mockito.never()).revoke(Mockito.anyLong(), Mockito.any());
    }
}
