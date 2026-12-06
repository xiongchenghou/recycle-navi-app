package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.service.CompanyCandidateService;
import com.scrapmetalrecycling.service.CompanyCandidateService.Candidate;
import com.scrapmetalrecycling.service.CounterDeviceService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.hamcrest.Matchers.not;
import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@DisplayName("CounterAgentCompanyController: iPad の法人頁から国税庁を探す（BOARD #55/#61）")
class CounterAgentCompanyControllerTest {

    private MockMvc mvc;
    private CounterDeviceService devices;
    private CompanyCandidateService candidates;
    private JdbcTemplate jdbc;
    private final UUID deviceId = UUID.randomUUID();
    private final UUID sessionId = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        devices = Mockito.mock(CounterDeviceService.class);
        candidates = Mockito.mock(CompanyCandidateService.class);
        jdbc = Mockito.mock(JdbcTemplate.class);
        mvc = MockMvcBuilders.standaloneSetup(new CounterAgentCompanyController(devices, candidates, jdbc))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        Mockito.when(devices.verify("good")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(deviceId, "iPad", "PRIMARY")));
        Mockito.when(devices.verify(Mockito.argThat(k -> !"good".equals(k)))).thenReturn(Optional.empty());
    }

    private static Candidate c(String name) {
        return new Candidate("1234567890123", "T1234567890123", name, null, "神奈川県", "横浜市鶴見区", "1-2-3", "2300001",
                false, true, 1.0, List.of("NAME_EXACT"));
    }

    @Test
    @DisplayName("資格が無ければ 401・国税庁へ出ない")
    void noKey() throws Exception {
        mvc.perform(get("/counter-agent/company-lookup").param("sessionId", sessionId.toString()).param("name", "くーるず"))
                .andExpect(status().isUnauthorized());
        Mockito.verifyNoInteractions(candidates);
    }

    @Test
    @DisplayName("生きている受付が無ければ 404・国税庁へ出ない")
    void noLiveSession() throws Exception {
        Mockito.when(jdbc.queryForObject(any(String.class), eq(Integer.class), eq(sessionId), eq(deviceId))).thenReturn(0);
        mvc.perform(get("/counter-agent/company-lookup").header("X-Counter-Key", "good")
                        .param("sessionId", sessionId.toString()).param("name", "くーるず"))
                .andExpect(status().isNotFound());
        Mockito.verifyNoInteractions(candidates);
    }

    @Test
    @DisplayName("受付中なら最大 3 件・会社名と所在地だけ（登録番号・法人番号を返さない）")
    void returnsNamesOnly() throws Exception {
        Mockito.when(jdbc.queryForObject(any(String.class), eq(Integer.class), eq(sessionId), eq(deviceId))).thenReturn(1);
        Mockito.when(candidates.find(Mockito.argThat(k -> ("counter:" + deviceId).equals(k.actor())), eq("くーるず"),
                        Mockito.isNull(), Mockito.isNull(), Mockito.isNull()))
                .thenReturn(new CompanyCandidateService.Result(List.of(c("A"), c("B"), c("C"), c("D")), List.of(), false));
        mvc.perform(get("/counter-agent/company-lookup").header("X-Counter-Key", "good")
                        .param("sessionId", sessionId.toString()).param("name", "くーるず"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.candidates.length()").value(3))
                .andExpect(jsonPath("$.candidates[0].name").value("A"))
                .andExpect(jsonPath("$.candidates[0].cityName").value("横浜市鶴見区"))
                .andExpect(content().string(not(containsString("1234567890123"))));
    }
}
