package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.FieldBusinessCodec;
import com.scrapmetalrecycling.service.FieldProtocolException;
import com.scrapmetalrecycling.service.FieldTerminalService;
import com.scrapmetalrecycling.service.SharedWorkChangeHub;
import com.scrapmetalrecycling.service.SharedWorkPresenceService;
import com.scrapmetalrecycling.service.SharedWorkPresenceService.PresenceReply;
import com.scrapmetalrecycling.service.SharedWorkPresenceService.PresenceRequest;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.request.async.DeferredResult;

import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 同時編集（11-09 外場 ②）の 2 つの口 —— 札 {@link SharedWorkPresenceController}・変化待ち {@link SharedWorkWaitController} —— を
 * HTTP の形で直接叩く（A 査読 #1478 意見 5「2 本の新しい Controller を直接叩く試験が無い」・#1477 B8）。
 * standalone MVC だけ。Spring Boot・DB は起こさない。資格の中身（鍵の照合・班次の絞り込み）は各 Service の試験が守る ——
 * ここは「どの経路が・どの資格を・どの Service のどの入口へ渡すか」だけを固める。職員の口と外場の口を取り違えると、
 * 外場の鍵で職員の入口へ入れる／職員が班次の絞り込み無しで外場の入口を通る、のどちらかになる。
 */
class SharedWorkCoEditEndpointsHttpTest {
    static final String WORK = "00000000-0000-4000-8000-0000000000aa";
    static final String BODY = "{\"deviceKey\":\"dev-1\",\"workId\":\"" + WORK + "\",\"lineId\":\"line-1\",\"action\":\"enter\"}";
    static final PresenceRequest REQUEST = new PresenceRequest("dev-1", WORK, "line-1", "enter");

    @Nested
    @DisplayName("札（/shared-work/presence・/field-agent/shared-work/presence）")
    class Presence {
        final SharedWorkPresenceService presence = mock(SharedWorkPresenceService.class);
        final CurrentActorService actors = mock(CurrentActorService.class);
        final CurrentActor current = new CurrentActor(7L, "synthetic", "synthetic", "OPERATOR", Set.of());
        final MockMvc mvc = MockMvcBuilders.standaloneSetup(new SharedWorkPresenceController(presence, actors))
                .setControllerAdvice(new FieldSharedWorkExceptionHandler(new FieldBusinessCodec())).build();

        @Test
        @DisplayName("🔴 職員の口は JWT の操作員を Service の職員入口へ渡す（本文は 4 欄そのまま・外場入口は呼ばない）")
        void staffRouteHandsTheJwtActorToTheStaffEntry() throws Exception {
            when(actors.requireActor(any())).thenReturn(current);
            when(presence.staff(current, REQUEST)).thenReturn(new PresenceReply(WORK, "line-1", true, "PC", 1234L));
            mvc.perform(post("/shared-work/presence").contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.workId").value(WORK)).andExpect(jsonPath("$.lineId").value("line-1"))
                    .andExpect(jsonPath("$.mine").value(true)).andExpect(jsonPath("$.holderRef").value("PC"))
                    .andExpect(jsonPath("$.expiresAtMs").value(1234));
            verify(presence).staff(current, REQUEST);
            verifyNoMoreInteractions(presence);
        }

        @Test
        @DisplayName("🔴 外場の口は X-Field-Key をそのまま Service の外場入口へ渡す（職員入口も操作員の解決も呼ばない）")
        void fieldRouteHandsTheDeviceCredentialToTheFieldEntry() throws Exception {
            when(presence.field("field1.key", REQUEST)).thenReturn(new PresenceReply(WORK, "line-1", false, "PC", 99L));
            mvc.perform(post("/field-agent/shared-work/presence").header("X-Field-Key", "field1.key")
                            .contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.mine").value(false)).andExpect(jsonPath("$.holderRef").value("PC"));
            verify(presence).field("field1.key", REQUEST);
            verifyNoMoreInteractions(presence);
            verifyNoInteractions(actors);
        }

        @Test
        @DisplayName("外場の口は X-Field-Key が無ければ 400（Service へ届かない）")
        void fieldRouteWithoutTheHeaderNeverReachesTheService() throws Exception {
            mvc.perform(post("/field-agent/shared-work/presence").contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isBadRequest());
            verifyNoInteractions(presence, actors);
        }

        @Test
        @DisplayName("本文が無ければ 400（どちらの口も Service へ届かない）")
        void missingBodyNeverReachesTheService() throws Exception {
            mvc.perform(post("/shared-work/presence").contentType(MediaType.APPLICATION_JSON)).andExpect(status().isBadRequest());
            mvc.perform(post("/field-agent/shared-work/presence").header("X-Field-Key", "field1.key").contentType(MediaType.APPLICATION_JSON))
                    .andExpect(status().isBadRequest());
            verifyNoInteractions(presence);
        }

        @Test
        @DisplayName("🔴 Service が断った状態（別の端末の deviceKey＝403・他班次＝404）は HTTP の状態と error.code にそのまま出る")
        void refusalsKeepTheirStatusAndCode() throws Exception {
            when(presence.field(any(), any())).thenThrow(new FieldProtocolException(403, "NOT_AUTHORIZED"));
            mvc.perform(post("/field-agent/shared-work/presence").header("X-Field-Key", "field1.key")
                            .contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("NOT_AUTHORIZED"));
            when(actors.requireActor(any())).thenReturn(current);
            when(presence.staff(any(), any())).thenThrow(new FieldProtocolException(404, "NOT_AUTHORIZED"));
            mvc.perform(post("/shared-work/presence").contentType(MediaType.APPLICATION_JSON).content(BODY))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.error.code").value("NOT_AUTHORIZED"));
        }
    }

    @Nested
    @DisplayName("変化待ち（/shared-work/wait・/field-agent/shared-work/wait）")
    class Wait {
        final UUID shift = UUID.randomUUID();
        final String changed = UUID.randomUUID().toString();
        final SharedWorkChangeHub hub = mock(SharedWorkChangeHub.class);
        final FieldTerminalService terminals = mock(FieldTerminalService.class);
        final MockMvc mvc = MockMvcBuilders.standaloneSetup(new SharedWorkWaitController(hub, terminals))
                .setControllerAdvice(new FieldSharedWorkExceptionHandler(new FieldBusinessCodec())).build();

        DeferredResult<ResponseEntity<SharedWorkChangeHub.WaitReply>> answered(String token, List<String> changes) {
            var out = new DeferredResult<ResponseEntity<SharedWorkChangeHub.WaitReply>>();
            out.setResult(ResponseEntity.ok(new SharedWorkChangeHub.WaitReply(token, changes)));
            return out;
        }

        void verifiedOnShift() {
            when(terminals.verify("field1.key")).thenReturn(new FieldTerminalService.Verified(
                    new SharedWorkPrincipal("FIELD_TERMINAL", UUID.randomUUID().toString(), "dev-1", UUID.randomUUID(), shift, "LIVE"), 1));
        }

        @Test
        @DisplayName("🔴 外場の口は鍵で確かめた端末の班次を付けて待つ（班次なしの全班次待ちへは入らない・#1477 B8 の HTTP 層）")
        void fieldRouteWaitsOnTheVerifiedShiftOnly() throws Exception {
            verifiedOnShift();
            when(hub.await("b-7", shift)).thenReturn(answered("b-8", List.of(changed)));
            MvcResult waiting = mvc.perform(post("/field-agent/shared-work/wait").header("X-Field-Key", "field1.key")
                            .contentType(MediaType.APPLICATION_JSON).content("{\"after\":\"b-7\"}"))
                    .andExpect(request().asyncStarted()).andReturn();
            mvc.perform(asyncDispatch(waiting)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.token").value("b-8"))
                    .andExpect(jsonPath("$.changes.length()").value(1)).andExpect(jsonPath("$.changes[0]").value(changed));
            verify(terminals).verify("field1.key");
            verify(hub).await("b-7", shift);
            verifyNoMoreInteractions(hub);
        }

        @Test
        @DisplayName("🔴 職員の口は班次で絞らずに待つ（外場の鍵の照合は通らない）")
        void staffRouteWaitsOnEveryShift() throws Exception {
            when(hub.await("b-7")).thenReturn(answered("b-8", List.of(changed)));
            MvcResult waiting = mvc.perform(post("/shared-work/wait").contentType(MediaType.APPLICATION_JSON).content("{\"after\":\"b-7\"}"))
                    .andExpect(request().asyncStarted()).andReturn();
            mvc.perform(asyncDispatch(waiting)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.token").value("b-8")).andExpect(jsonPath("$.changes[0]").value(changed));
            verify(hub).await("b-7");
            verifyNoMoreInteractions(hub);
            verifyNoInteractions(terminals);
        }

        @Test
        @DisplayName("本文なし（初回）は after=null のまま渡す（外場は班次付きのまま）")
        void firstCallWithoutABodyPassesNull() throws Exception {
            verifiedOnShift();
            when(hub.await(null)).thenReturn(answered("b-1", null));
            when(hub.await(null, shift)).thenReturn(answered("b-1", null));
            MvcResult staff = mvc.perform(post("/shared-work/wait")).andExpect(request().asyncStarted()).andReturn();
            mvc.perform(asyncDispatch(staff)).andExpect(status().isOk()).andExpect(jsonPath("$.token").value("b-1"));
            MvcResult field = mvc.perform(post("/field-agent/shared-work/wait").header("X-Field-Key", "field1.key"))
                    .andExpect(request().asyncStarted()).andReturn();
            mvc.perform(asyncDispatch(field)).andExpect(status().isOk()).andExpect(jsonPath("$.token").value("b-1"));
            verify(hub).await(null);
            verify(hub).await(null, shift);
            verifyNoMoreInteractions(hub);
        }

        @Test
        @DisplayName("🔴 外場の口: 鍵が無ければ 400・鍵が通らなければその状態で断り、どちらも待ちに入らない")
        void fieldRouteRefusesBeforeWaiting() throws Exception {
            mvc.perform(post("/field-agent/shared-work/wait").contentType(MediaType.APPLICATION_JSON).content("{\"after\":\"b-7\"}"))
                    .andExpect(status().isBadRequest()).andExpect(request().asyncNotStarted());
            verifyNoInteractions(terminals);
            when(terminals.verify("revoked.key")).thenThrow(new FieldProtocolException(401, "AUTH_REQUIRED"));
            mvc.perform(post("/field-agent/shared-work/wait").header("X-Field-Key", "revoked.key")
                            .contentType(MediaType.APPLICATION_JSON).content("{\"after\":\"b-7\"}"))
                    .andExpect(status().isUnauthorized()).andExpect(request().asyncNotStarted())
                    .andExpect(jsonPath("$.error.code").value("AUTH_REQUIRED"));
            verifyNoInteractions(hub);
        }
    }

    @Test
    @DisplayName("🔴 職員の口だけ @RequireRole(ADMIN, OPERATOR)。外場の口には付けない（外場端末は JWT の役割を持たない）")
    void onlyTheStaffRoutesCarryTheRole() throws Exception {
        var presenceStaff = SharedWorkPresenceController.class.getMethod("staff", PresenceRequest.class, HttpServletRequest.class);
        var presenceField = SharedWorkPresenceController.class.getMethod("field", String.class, PresenceRequest.class);
        var waitStaff = SharedWorkWaitController.class.getMethod("staff", SharedWorkWaitController.WaitRequest.class);
        var waitField = SharedWorkWaitController.class.getMethod("field", String.class, SharedWorkWaitController.WaitRequest.class);
        assertThat(presenceStaff.getAnnotation(RequireRole.class).value()).containsExactly("ADMIN", "OPERATOR");
        assertThat(waitStaff.getAnnotation(RequireRole.class).value()).containsExactly("ADMIN", "OPERATOR");
        assertThat(presenceField.isAnnotationPresent(RequireRole.class)).isFalse();
        assertThat(waitField.isAnnotationPresent(RequireRole.class)).isFalse();
        assertThat(SharedWorkPresenceController.class.isAnnotationPresent(RequireRole.class)).isFalse();
        assertThat(SharedWorkWaitController.class.isAnnotationPresent(RequireRole.class)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/shared-work/presence", "/api/shared-work/wait"})
    @DisplayName("🔴 職員の口は外場の鍵（X-Field-Key）だけでは入れない（JWT が無ければ 401）")
    void staffRoutesAreNotOpenedByADeviceCredential(String path) throws Exception {
        var filter = new JwtAuthFilter(mock(AuthService.class), mock(AuthTokenEpochService.class), true, "", false, "", "");
        var req = new MockHttpServletRequest("POST", path);
        req.setContextPath("/api");
        req.addHeader("X-Field-Key", "synthetic-device");
        var res = new MockHttpServletResponse();
        assertThat(filter.preHandle(req, res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(401);
    }
}
