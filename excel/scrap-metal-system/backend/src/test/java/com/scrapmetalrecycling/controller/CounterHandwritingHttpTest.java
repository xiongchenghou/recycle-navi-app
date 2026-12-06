package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Optional;
import java.util.UUID;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** 実際の認証インターセプタを通した端末通路の試験。 */
class CounterHandwritingHttpTest {
    private CounterDeviceService devices;
    private CounterHandwritingService handwriting;
    private MockMvc mvc;
    private final UUID session = UUID.randomUUID(), device = UUID.randomUUID(), request = UUID.randomUUID();

    @BeforeEach void setup() {
        devices = mock(CounterDeviceService.class); handwriting = mock(CounterHandwritingService.class);
        var filter = new JwtAuthFilter(mock(AuthService.class), mock(AuthTokenEpochService.class),
                true, "test-vba", true, "test-scanner", "test-yard", mock(LookupDeviceService.class));
        mvc = MockMvcBuilders.standaloneSetup(new CounterHandwritingController(devices, handwriting), new NeighborController())
                .addInterceptors(filter).build();
    }

    private String body() { return "{\"sessionId\":\"" + session + "\",\"requestId\":\"" + request + "\",\"imageDataUrl\":\"synthetic-image\"}"; }

    @RestController static class NeighborController {
        @PostMapping({"/counter-agent/handwriting-name/other", "/counter-agent/handwriting-name/", "/counter/verifications"})
        String neighbor() { return "must not be accessible with device credential"; }
    }

    @Test void authenticatedDevicePassesRealFilterWithoutOperatorJwt() throws Exception {
        when(devices.verify("test-device")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(device, "テスト", "IPAD")));
        when(handwriting.recognize(session, device, request, "synthetic-image")).thenReturn("TEST NAME");
        mvc.perform(post("/counter-agent/handwriting-name").header("X-Counter-Key", "test-device")
                        .contentType(MediaType.APPLICATION_JSON).content(body()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.text").value("TEST NAME"));
        verify(handwriting).recognize(session, device, request, "synthetic-image");
    }

    @Test void missingDeviceCredentialCannotUsePaidReaderEvenWithJwt() throws Exception {
        mvc.perform(post("/counter-agent/handwriting-name").header("Authorization", "Bearer synthetic-expired-token")
                        .contentType(MediaType.APPLICATION_JSON).content(body())).andExpect(status().isForbidden());
        verifyNoInteractions(devices, handwriting);
    }

    @Test void invalidDeviceFailsInControllerWithoutCallingCloud() throws Exception {
        when(devices.verify("invalid-device")).thenReturn(Optional.empty());
        mvc.perform(post("/counter-agent/handwriting-name").header("X-Counter-Key", "invalid-device")
                        .contentType(MediaType.APPLICATION_JSON).content(body())).andExpect(status().isUnauthorized());
        verifyNoInteractions(handwriting);
    }

    @Test void deviceCredentialDoesNotOpenNeighborPaths() throws Exception {
        for (String path : new String[]{"/counter-agent/handwriting-name/other", "/counter-agent/handwriting-name/", "/counter/verifications"}) {
            mvc.perform(post(path).header("X-Counter-Key", "test-device")
                            .contentType(MediaType.APPLICATION_JSON).content(body())).andExpect(status().isUnauthorized());
        }
        verifyNoInteractions(devices, handwriting);
    }
}
