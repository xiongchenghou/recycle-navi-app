package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CurrentActorService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.util.Set;
import java.util.UUID;
import java.time.LocalDateTime;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class CounterRecoveryEndpointTest {
    MockMvc mvc;
    final UUID device = UUID.randomUUID(), session = UUID.randomUUID();
    CounterSessionService sessions;
    final CurrentActor actor = new CurrentActor(1L,"synthetic","合成操作員","OPERATOR",Set.of());
    @BeforeEach void setup() {
        var actors = mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenReturn(actor);
        sessions = mock(CounterSessionService.class);
        mvc = MockMvcBuilders.standaloneSetup(new CounterController(sessions, null, null,
                null,null,null,null,null,null,actors)).build();
    }
    @Test void exposesRecoveryEvenWithoutAnOriginalBrowserTab() throws Exception {
        mvc.perform(get("/counter/devices/"+device+"/recovery"))
                .andExpect(status().isOk()).andExpect(content().json("[]"));
        verify(sessions).recoverySessions(device,actor);
    }
    @Test void acceptsAnExplicitVersionedSingleSessionRecovery() throws Exception {
        mvc.perform(post("/counter/sessions/"+session+"/recovery").contentType(MediaType.APPLICATION_JSON)
                .content("{\"deviceId\":\""+device+"\",\"expectedUpdatedAt\":\"2026-10-01T14:00:00\",\"action\":\"SUSPEND\"}"))
                .andExpect(status().isNoContent());
        verify(sessions).recoverSession(session,device,LocalDateTime.of(2026,10,1,14,0),"SUSPEND",actor);
    }
    @Test void exposesAtomicEndAndRestartForTheConfirmedReceptionAndCurrentTab() throws Exception {
        UUID next=UUID.randomUUID();
        when(sessions.restartSession(session,device,LocalDateTime.of(2026,10,1,14,0),actor,
                "current-new-order",null,null,null,"{}",null,null)).thenReturn(next);
        mvc.perform(post("/counter/sessions/"+session+"/restart").contentType(MediaType.APPLICATION_JSON)
                .content("{\"deviceId\":\""+device+"\",\"expectedUpdatedAt\":\"2026-10-01T14:00:00\",\"pcTabKey\":\"current-new-order\",\"displayJson\":\"{}\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.sessionId").value(next.toString()));
        verify(sessions).restartSession(session,device,LocalDateTime.of(2026,10,1,14,0),actor,
                "current-new-order",null,null,null,"{}",null,null);
    }
    @Test void uncertainMutationReadbackUsesActiveActorAndOnlyReturnsMinimalRecoveryMetadata() throws Exception {
        UUID next=UUID.randomUUID();
        when(sessions.recoveryResult(session,device,"current-new-order",actor))
                .thenReturn(new CounterSessionService.RecoveryResult("CANCELLED",next,"PENDING",LocalDateTime.of(2026,10,1,14,0)));
        mvc.perform(get("/counter/sessions/"+session+"/recovery-result").param("deviceId",device.toString()).param("pcTabKey","current-new-order"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.restartedSessionId").value(next.toString()))
                .andExpect(jsonPath("$.status").value("CANCELLED")).andExpect(jsonPath("$.submittedJson").doesNotExist());
        verify(sessions).recoveryResult(session,device,"current-new-order",actor);
    }
}
