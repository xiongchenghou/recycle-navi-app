package com.scrapmetalrecycling.controller;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.http.MediaType;
import java.util.List;
import java.util.Optional;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class SlipAgentPrintControllerTest {
    @org.springframework.web.bind.annotation.RestController
    static class ScannerPathProbe {
        @org.springframework.web.bind.annotation.GetMapping("/scanner-agent/jobs/**")
        public String unexpectedAgentPath() { return "must require JWT"; }
    }

    @Test void invalidSlipPrintShapesCannotUseTheSharedKeyThroughMockMvc() throws Exception {
        var filter=new JwtAuthFilter(mock(AuthService.class),mock(AuthTokenEpochService.class),true,"",false,"scanner-test-key","");
        var mvc=MockMvcBuilders.standaloneSetup(new ScannerPathProbe()).addInterceptors(filter).build();
        for (String suffix:List.of("7/status","7/pdf/extra","a/pdf","../pdf","./validity","pdf","7")) {
            mvc.perform(get(java.net.URI.create("/scanner-agent/jobs/slip-print/"+suffix)).header("X-Scanner-Key","scanner-test-key"))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Test void allSlipPrintAgentEndpointsTraverseTheRealJwtInterceptor() throws Exception {
        var jobs=mock(SlipAgentPrintJobService.class);
        var scans=mock(CustomerIdScanJobService.class);
        var controller=new ScannerAgentController(scans,25000,System::currentTimeMillis);
        ReflectionTestUtils.setField(controller,"slipPrintJobs",jobs);
        var now=java.time.Instant.parse("2026-09-29T00:00:00Z");
        when(jobs.pdf(7,"office")).thenReturn("%PDF-test".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        when(jobs.validity(7,"office")).thenReturn(new SlipAgentPrintJobService.Validity(now.plusSeconds(180),now));
        var filter=new JwtAuthFilter(mock(AuthService.class),mock(AuthTokenEpochService.class),true,"",false,"scanner-test-key","");
        var mvc=MockMvcBuilders.standaloneSetup(controller).addInterceptors(filter).build();
        for (String action:List.of("pdf","validity","print-result")) {
            boolean result=action.equals("print-result");
            var path="/scanner-agent/jobs/slip-print/7/"+action;
            var valid=(result?post(path):get(path)).header("X-Scanner-Agent-Id","office")
                    .header("X-Scanner-Key","scanner-test-key").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"agentId\":\"office\",\"printed\":true}");
            mvc.perform(valid).andExpect(status().is(result?204:200));
            var missing=(result?post(path):get(path)).header("X-Scanner-Agent-Id","office")
                    .contentType(MediaType.APPLICATION_JSON).content("{\"agentId\":\"office\",\"printed\":true}");
            mvc.perform(missing).andExpect(status().isForbidden());
            var wrong=(result?post(path):get(path)).header("X-Scanner-Agent-Id","office")
                    .header("X-Scanner-Key","wrong-key").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"agentId\":\"office\",\"printed\":true}");
            mvc.perform(wrong).andExpect(status().isForbidden());
        }
        verify(jobs).pdf(7,"office"); verify(jobs).validity(7,"office");
        verify(jobs).result(7,"office",true,null); verifyNoMoreInteractions(jobs);
    }

    @Test void browserRequiresOperatorAndReturnsTaskNotPrintedSlip() throws Exception {
        var jobs=mock(SlipAgentPrintJobService.class);
        var expiry=java.time.Instant.parse("2026-09-29T00:03:00Z");
        when(jobs.request(1,false,"manual-key",null,"テスト")).thenReturn(new SlipAgentPrintJobService.JobView(7,"REQUESTED",List.of(1L,2L),null,expiry));
        var mvc=MockMvcBuilders.standaloneSetup(new SlipAgentPrintController(jobs)).addInterceptors(new RoleAuthInterceptor()).build();
        mvc.perform(post("/slips/1/agent-print").contentType(MediaType.APPLICATION_JSON).content("{\"requestKey\":\"manual-key\"}")).andExpect(status().isForbidden());
        mvc.perform(post("/slips/1/agent-print").requestAttr("role","FIELD_OPERATOR").contentType(MediaType.APPLICATION_JSON).content("{\"requestKey\":\"manual-key\"}")).andExpect(status().isForbidden());
        mvc.perform(post("/slips/1/agent-print").requestAttr("role","OPERATOR").requestAttr("operatorName","テスト").contentType(MediaType.APPLICATION_JSON).content("{\"requestKey\":\"manual-key\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.jobId").value(7)).andExpect(jsonPath("$.status").value("REQUESTED")).andExpect(jsonPath("$.slipIds.length()").value(2))
                .andExpect(jsonPath("$.expiresAt").value("2026-09-29T00:03:00Z")).andExpect(header().string("Cache-Control","no-store"));
        verify(jobs,times(1)).request(anyLong(),anyBoolean(),any(),any(),any());
    }

    @Test void browserStatusReturnsZonedExpiryAndNotReadyUsesTheExplicitCode() throws Exception {
        var jobs=mock(SlipAgentPrintJobService.class);
        var expiry=java.time.Instant.parse("2026-09-29T00:03:00Z");
        when(jobs.find(1,7)).thenReturn(new SlipAgentPrintJobService.JobView(7,"CLAIMED",List.of(1L),null,expiry));
        when(jobs.request(1,false,"busy-key",null,"テスト")).thenThrow(new CustomerIdDocumentService.IdDocumentException(
                org.springframework.http.HttpStatus.CONFLICT,"PRINT_AGENT_NOT_READY","代理は使用中です"));
        var mvc=MockMvcBuilders.standaloneSetup(new SlipAgentPrintController(jobs))
                .setControllerAdvice(new com.scrapmetalrecycling.config.GlobalExceptionHandler())
                .addInterceptors(new RoleAuthInterceptor()).build();
        mvc.perform(get("/slips/1/agent-print/7").requestAttr("role","OPERATOR"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CLAIMED"))
                .andExpect(jsonPath("$.expiresAt").value("2026-09-29T00:03:00Z"))
                .andExpect(header().string("Cache-Control","no-store"));
        mvc.perform(post("/slips/1/agent-print").requestAttr("role","OPERATOR").requestAttr("operatorName","テスト")
                .contentType(MediaType.APPLICATION_JSON).content("{\"requestKey\":\"busy-key\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PRINT_AGENT_NOT_READY"));
    }
    @Test void legacyPollDoesNotClaimPrintButCapablePollDoesWithoutChangingScanShape() throws Exception {
        var scans=mock(CustomerIdScanJobService.class);var prints=mock(SlipAgentPrintJobService.class);
        when(scans.maxLongPollMillis()).thenReturn(25000L);
        when(scans.poll(any(),any(),any(),any())).thenReturn(Optional.empty());
        var controller=new ScannerAgentController(scans,25000,System::currentTimeMillis);ReflectionTestUtils.setField(controller,"slipPrintJobs",prints);
        var old=controller.poll(new ScannerAgentController.PollRequest("office","1","READY","EPSON"));
        verify(prints,never()).claimPending(any());verify(prints).reportCapability("office",false);
        old.setResult(null);
        when(prints.claimPending("office")).thenReturn(Optional.of(new SlipAgentPrintJobService.ClaimedJob("SLIP_PRINT",42,1,null)));
        var fresh=controller.poll(new ScannerAgentController.PollRequest("office","2","READY","EPSON",false,null,null,true));
        assertThat(fresh.hasResult()).isTrue();
        String json=new ObjectMapper().writeValueAsString(((org.springframework.http.ResponseEntity<?>)fresh.getResult()).getBody());
        assertThat(json).contains("\"kind\":\"SLIP_PRINT\"","\"id\":42","\"slipId\":1");
        verify(prints,times(1)).claimPending("office");
    }
    @Test void agentHeaderAndBodyMustAgreeBeforeResultIsProcessed() {
        var controller=new ScannerAgentController(mock(CustomerIdScanJobService.class),25000,System::currentTimeMillis);
        var prints=mock(SlipAgentPrintJobService.class);ReflectionTestUtils.setField(controller,"slipPrintJobs",prints);
        assertThatThrownBy(()->controller.slipPrintResult(1,"office",new ScannerAgentController.SlipPrintResultRequest("other",true,null))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->controller.slipPrintResult(1,"office",new ScannerAgentController.SlipPrintResultRequest("office",null,null))).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(prints);
    }
    @Test void validityIsLightweightNoStoreAndIncludesServerClock() throws Exception {
        var controller=new ScannerAgentController(mock(CustomerIdScanJobService.class),25000,System::currentTimeMillis);
        var jobs=mock(SlipAgentPrintJobService.class);ReflectionTestUtils.setField(controller,"slipPrintJobs",jobs);
        var now=java.time.Instant.parse("2026-09-28T12:00:00Z");
        when(jobs.validity(7,"office")).thenReturn(new SlipAgentPrintJobService.Validity(now.plusSeconds(180),now));
        var response=controller.slipPrintValidity(7,"office");
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(response.getBody().serverTime()).isEqualTo(now);
        assertThat(response.getBody().expiresAt()).isEqualTo(now.plusSeconds(180));
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        mvc.perform(get("/scanner-agent/jobs/slip-print/7/validity").header("X-Scanner-Agent-Id","office"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
                .andExpect(jsonPath("$.expiresAt").value("2026-09-28T12:03:00Z"))
                .andExpect(jsonPath("$.serverTime").value("2026-09-28T12:00:00Z"));
        verify(jobs,times(2)).validity(7,"office");verifyNoMoreInteractions(jobs);
    }

}
