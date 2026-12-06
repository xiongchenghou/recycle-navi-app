package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CameraViewTokenService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;

import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CameraControllerTest {
    private static final String KEY = "k".repeat(40);
    private static final HttpServletRequest REQ = new MockHttpServletRequest();

    private static CameraController controller(String key, String url, String role) {
        CurrentActorService actors = mock(CurrentActorService.class);
        when(actors.resolve(any())).thenReturn(role == null ? Optional.empty()
                : Optional.of(new CurrentActor(1L, "u", "u", role, Set.of())));
        return new CameraController(new CameraViewTokenService(key), actors, url, new com.scrapmetalrecycling.service.CameraRelayQueue());
    }

    private static String claims(String token) {
        return new String(Base64.getUrlDecoder().decode(token.split("\\.")[1]));
    }

    @Test
    void allStaffMayView() throws Exception {
        // 大王 11-10 ⑤「登录的员工都能看」
        RequireRole r = CameraController.class.getMethod("viewToken", List.class, HttpServletRequest.class)
                .getAnnotation(RequireRole.class);
        assertArrayEquals(new String[]{"ADMIN", "OPERATOR"}, r.value());
    }

    @Test
    void issuesTokenWhenConfigured() {
        var v = controller(KEY, " http://192.168.10.50:8790 ", "OPERATOR").viewToken(List.of("slip:1", "slip:1", "weigh:2"), REQ);
        assertTrue(v.configured());
        assertEquals("{\"exp\":" + v.expiresAt() + ",\"refs\":[\"slip:1\",\"weigh:2\"]}", claims(v.token()));
        assertEquals("http://192.168.10.50:8790", v.agentUrl());
        assertFalse(v.canDelete());
    }

    @Test
    void onlyCurrentAdminGetsDelete() {
        // 大王 11-10「删除只给管理员」。JWT のクレームでなく今の操作員を見る
        var admin = controller(KEY, "http://x:8790", "ADMIN").viewToken(List.of("slip:1"), REQ);
        assertTrue(admin.canDelete());
        assertTrue(claims(admin.token()).endsWith(",\"del\":true}"));
        assertFalse(controller(KEY, "http://x:8790", null).viewToken(List.of("slip:1"), REQ).canDelete());
    }

    @Test
    void notConfiguredDoesNotFail() {
        // 伝票の画面を止めない: 鍵か場所が無ければ「未接続」を返すだけ
        assertFalse(controller("", "http://x:8790", "ADMIN").viewToken(List.of("slip:1"), REQ).configured());
        assertFalse(controller(KEY, "", "ADMIN").viewToken(List.of("slip:1"), REQ).configured());
    }

    @Test
    void rejectsBadRefs() {
        var c = controller(KEY, "http://x:8790", "OPERATOR");
        assertThrows(ResponseStatusException.class, () -> c.viewToken(List.of(), REQ));
        assertThrows(ResponseStatusException.class, () -> c.viewToken(List.of("customer:1"), REQ));
        assertThrows(ResponseStatusException.class, () -> c.viewToken(List.of("slip:1\""), REQ));
        var many = java.util.stream.IntStream.range(0, 21).mapToObj(i -> "slip:" + i).toList();
        assertThrows(ResponseStatusException.class, () -> c.viewToken(many, REQ));
    }
}
