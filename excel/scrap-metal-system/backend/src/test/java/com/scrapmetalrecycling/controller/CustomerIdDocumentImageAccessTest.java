package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Real controller/interceptor/current-actor contract. JWT signature and SQL auditing have separate integration coverage. */
class CustomerIdDocumentImageAccessTest {
    private OperatorMapper operators;
    private CustomerIdDocumentService documents;
    private CustomerIdDocumentIntakeService intake;
    private MockMvc mvc;

    @BeforeEach void setup() {
        operators = mock(OperatorMapper.class);
        OperatorCapabilityMapper capabilities = mock(OperatorCapabilityMapper.class);
        when(capabilities.findActiveCapabilities(anyString())).thenReturn(List.of());
        documents = mock(CustomerIdDocumentService.class);
        intake = mock(CustomerIdDocumentIntakeService.class);
        CustomerIdScanJobService jobs = mock(CustomerIdScanJobService.class);
        CurrentActorService actors = new CurrentActorService(operators, capabilities);
        mvc = MockMvcBuilders.standaloneSetup(
                        new CustomerIdDocumentController(documents, jobs, intake, actors),
                        new CustomerIdDocumentIntakeController(intake, jobs, actors, mock(com.scrapmetalrecycling.service.CounterIntakeOcrViewService.class),
                                mock(com.scrapmetalrecycling.service.IdDocumentIntakeTriageService.class)))
                .addInterceptors(new RoleAuthInterceptor())
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private String imagePath(boolean unassigned) {
        return unassigned ? "/id-document-intake/9/image" : "/customers/7/id-document/FRONT/image";
    }
    private String deletePath(boolean unassigned) {
        return unassigned ? "/id-document-intake/9" : "/customers/7/id-document/FRONT";
    }
    private void operator(String role, boolean active) {
        when(operators.selectById(4L)).thenReturn(Operator.builder().id(4L).loginCode("fixture")
                .name("現在の担当").role(role).active(active).build());
    }

    @ParameterizedTest @CsvSource({"false,ADMIN", "false,OPERATOR", "true,ADMIN", "true,OPERATOR"})
    void bothRolesReadWithDatabaseIdentity(boolean unassigned, String role) throws Exception {
        operator(role, true);
        var image = new CustomerIdDocumentService.StoredImage("image/png", "RklYVFVSRQ==");
        when(documents.image(eq(7L), eq("FRONT"), any())).thenReturn(image);
        when(intake.image(eq(9L), any())).thenReturn(image);
        mvc.perform(get(imagePath(unassigned)).requestAttr("operatorId", 4L).requestAttr("role", role)
                        .requestAttr("operatorName", "古い名乗り"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.imageBase64").value("RklYVFVSRQ=="));
        ArgumentCaptor<CurrentActor> actor = ArgumentCaptor.forClass(CurrentActor.class);
        if (unassigned) verify(intake).image(eq(9L), actor.capture());
        else verify(documents).image(eq(7L), eq("FRONT"), actor.capture());
        assertThat(actor.getValue().name()).isEqualTo("現在の担当");
        assertThat(actor.getValue().role()).isEqualTo(role);
    }

    /** 候補行の小図（大王 2026-10-15「点候选慢」）: 縮めても閲覧監査の口（service.image）は同じく通る */
    @org.junit.jupiter.api.Test
    void thumbShrinksToCandidateEdgeAndStillGoesThroughAuditedRead() throws Exception {
        operator("OPERATOR", true);
        var original = new java.awt.image.BufferedImage(1568, 989, java.awt.image.BufferedImage.TYPE_INT_RGB);
        var bytes = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(original, "jpeg", bytes);
        String base64 = java.util.Base64.getEncoder().encodeToString(bytes.toByteArray());
        when(documents.image(eq(7L), eq("FRONT"), any())).thenReturn(new CustomerIdDocumentService.StoredImage("image/jpeg", base64));

        String body = mvc.perform(get(imagePath(false)).param("thumb", "true").requestAttr("operatorId", 4L).requestAttr("role", "OPERATOR"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.mime").value("image/jpeg"))
                .andReturn().getResponse().getContentAsString();
        String small = new com.fasterxml.jackson.databind.ObjectMapper().readTree(body).get("imageBase64").asText();
        var decoded = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(java.util.Base64.getDecoder().decode(small)));
        assertThat(Math.max(decoded.getWidth(), decoded.getHeight())).isEqualTo(com.scrapmetalrecycling.util.IdImageThumbnailer.CANDIDATE_EDGE_PIXELS);
        verify(documents).image(eq(7L), eq("FRONT"), any());

        // 付けなければ原図のまま（拡大・照合は原図が要る）
        mvc.perform(get(imagePath(false)).requestAttr("operatorId", 4L).requestAttr("role", "OPERATOR"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.imageBase64").value(base64));
    }

    /** 縮められない画像でも顔が見えなくならない —— 原図をそのまま返す */
    @org.junit.jupiter.api.Test
    void thumbFallsBackToOriginalWhenImageCannotBeShrunk() throws Exception {
        operator("ADMIN", true);
        when(documents.image(eq(7L), eq("FRONT"), any())).thenReturn(new CustomerIdDocumentService.StoredImage("image/png", "RklYVFVSRQ=="));
        mvc.perform(get(imagePath(false)).param("thumb", "true").requestAttr("operatorId", 4L).requestAttr("role", "ADMIN"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.mime").value("image/png"))
                .andExpect(jsonPath("$.imageBase64").value("RklYVFVSRQ=="));
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void inactiveDatabaseActorCannotReadWithOldAdminClaim(boolean unassigned) throws Exception {
        operator("ADMIN", false);
        mvc.perform(get(imagePath(unassigned)).requestAttr("operatorId", 4L).requestAttr("role", "ADMIN"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(documents, intake);
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void missingIdentityNeverReadsImage(boolean unassigned) throws Exception {
        mvc.perform(get(imagePath(unassigned)).requestAttr("role", "OPERATOR"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(documents, intake);
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void operatorAndDemotedAdminCannotDelete(boolean unassigned) throws Exception {
        operator("OPERATOR", true);
        mvc.perform(delete(deletePath(unassigned)).requestAttr("operatorId", 4L).requestAttr("role", "OPERATOR"))
                .andExpect(status().isForbidden());
        mvc.perform(delete(deletePath(unassigned)).requestAttr("operatorId", 4L).requestAttr("role", "ADMIN"))
                .andExpect(status().isForbidden());
        verifyNoInteractions(documents, intake);
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void adminDeletionRemainsAvailable(boolean unassigned) throws Exception {
        operator("ADMIN", true);
        mvc.perform(delete(deletePath(unassigned)).requestAttr("operatorId", 4L).requestAttr("role", "ADMIN"))
                .andExpect(status().isNoContent());
        if (unassigned) verify(intake).delete(eq(9L), any(CurrentActor.class));
        else verify(documents).delete(eq(7L), eq("FRONT"), any(CurrentActor.class), org.mockito.ArgumentMatchers.isNull());
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void failedAuditedReadReturnsNoImage(boolean unassigned) throws Exception {
        operator("OPERATOR", true);
        when(documents.image(eq(7L), eq("FRONT"), any())).thenThrow(new org.springframework.dao.DataAccessResourceFailureException("audit unavailable"));
        when(intake.image(eq(9L), any())).thenThrow(new org.springframework.dao.DataAccessResourceFailureException("audit unavailable"));
        mvc.perform(get(imagePath(unassigned)).requestAttr("operatorId", 4L).requestAttr("role", "OPERATOR"))
                .andExpect(status().isInternalServerError()).andExpect(jsonPath("$.imageBase64").doesNotExist());
    }

    /**
     * 🔴 宙に浮いた写しの拾い直しは <b>ADMIN だけ</b>（2026-09-18）。
     *
     * <p>これは<b>法定記録を作る操作</b> —— 押すと写しが顧客の正式な控えになり、
     * 台帳に書類種別・有効期限・年齢が載る。注釈を書いただけでは門は閉まらないので、
     * OPERATOR が実際に弾かれることをここで見る。</p>
     */
    @ParameterizedTest @CsvSource({
            "ADMIN,200", "OPERATOR,403"
    })
    void onlyAdminCanListStranded(String role, int expected) throws Exception {
        operator(role, true);
        when(intake.listStranded()).thenReturn(List.of());
        mvc.perform(get("/id-document-intake/stranded")
                        .requestAttr("operatorId", 4L).requestAttr("role", role)
                        .requestAttr("operatorName", "古い名乗り"))
                .andExpect(status().is(expected));
    }

    @ParameterizedTest @CsvSource({
            "ADMIN,200", "OPERATOR,403"
    })
    void onlyAdminCanHandOverStranded(String role, int expected) throws Exception {
        operator(role, true);
        when(intake.handOverStranded(anyList(), any(), any())).thenReturn(List.of());
        mvc.perform(post("/id-document-intake/stranded/hand-over")
                        .contentType("application/json").content("{\"intakeIds\":[1,2]}")
                        .requestAttr("operatorId", 4L).requestAttr("role", role)
                        .requestAttr("operatorName", "古い名乗り"))
                .andExpect(status().is(expected));
        if (expected == 403) verify(intake, never()).handOverStranded(anyList(), any(), any());
    }
}
