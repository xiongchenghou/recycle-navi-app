package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterContactCorrectionService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CurrentActorService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.PostMapping;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * 🔴 係員の電話・住所の放行（大王 2026-10-11）: {@code POST /counter/sessions/{id}/contact-waiver} {@code {"field":"PHONE"|"ADDRESS"}}。
 * 前端（api/counter.ts）と同じ道・同じ本文で、操作した本人（CurrentActor）を渡す。権限は後端で ADMIN / OPERATOR だけ。
 */
class CounterContactWaiverEndpointTest {
    MockMvc mvc;
    CounterSessionService sessions;
    final UUID session = UUID.randomUUID();
    final CurrentActor actor = new CurrentActor(1L, "synthetic", "合成操作員", "OPERATOR", Set.of());

    @BeforeEach void setup() {
        var actors = mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenReturn(actor);
        sessions = mock(CounterSessionService.class);
        mvc = MockMvcBuilders.standaloneSetup(new CounterContactCorrectionController(
                mock(CounterContactCorrectionService.class), actors, sessions)).build();
    }

    @Test void postsTheFieldAndTheActingOperatorToTheService() throws Exception {
        when(sessions.recordContactWaiver(session, "ADDRESS", null, actor)).thenReturn(new CounterSessionService.ContactWaiverMark(
                null, new CounterSessionService.ContactWaiverMark.Stamp("合成操作員", "2026-10-11T10:00:00", null), null));
        mvc.perform(post("/counter/sessions/" + session + "/contact-waiver").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"field\":\"ADDRESS\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.address.by").value("合成操作員"))
                .andExpect(jsonPath("$.address.at").value("2026-10-11T10:00:00"));
        verify(sessions).recordContactWaiver(session, "ADDRESS", null, actor);
    }

    /** OCR が氏名を読み違えたとき（2026-10-11）: 係員が証明書と目視で同じと確かめた氏名を本文の name で渡す */
    @Test void postsTheEyeCheckedNameForANameRelease() throws Exception {
        when(sessions.recordContactWaiver(session, "NAME", "渡辺 太郎", actor)).thenReturn(new CounterSessionService.ContactWaiverMark(
                null, null, new CounterSessionService.ContactWaiverMark.Stamp("合成操作員", "2026-10-11T10:00:00", "渡辺 太郎")));
        mvc.perform(post("/counter/sessions/" + session + "/contact-waiver").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"field\":\"NAME\",\"name\":\"渡辺 太郎\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name.name").value("渡辺 太郎"))
                .andExpect(jsonPath("$.name.by").value("合成操作員"));
        verify(sessions).recordContactWaiver(session, "NAME", "渡辺 太郎", actor);
    }

    @Test void onlyAdminsAndOperatorsMayRelease() {
        Method m = Arrays.stream(CounterContactCorrectionController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals("contactWaiver")).findFirst().orElseThrow();
        assertThat(m.getAnnotation(RequireRole.class)).as("@RequireRole が無い").isNotNull();
        assertThat(m.getAnnotation(RequireRole.class).value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        assertThat(m.getAnnotation(PostMapping.class).value()).containsExactly("/sessions/{sessionId}/contact-waiver");
    }
}
