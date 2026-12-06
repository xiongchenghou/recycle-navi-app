package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.TaxReportDTO.MailDraft;
import com.scrapmetalrecycling.exception.TaxReportDeliveryException;
import com.scrapmetalrecycling.service.TaxReportService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("TaxReportController メール草稿HTTP契約")
class TaxReportControllerMailDraftHttpTest {

    private TaxReportService service;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        service = Mockito.mock(TaxReportService.class);
        mvc = MockMvcBuilders.standaloneSetup(new TaxReportController(service))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("versionと摘要を指定すると版固定サービスへ転送する")
    void forwardsVersionBoundDraftRequest() throws Exception {
        String digest = "a".repeat(64);
        when(service.mailDraft(2026, 6, 2, digest)).thenReturn(MailDraft.builder()
                .to("tax@example.com")
                .cc("owner@example.com")
                .subject("2026年6月 月次資料")
                .body("202606_仕入記録_修正版v2.csv")
                .version(2)
                .attachmentSha256(digest)
                .attachmentFileName("202606_税理士提出.zip")
                .draftSha256("c".repeat(64))
                .build());

        mvc.perform(get("/tax-reports/2026/6/mail-draft")
                        .param("version", "2")
                        .param("attachmentSha256", digest))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.to").value("tax@example.com"))
                .andExpect(jsonPath("$.body").value("202606_仕入記録_修正版v2.csv"))
                .andExpect(jsonPath("$.version").value(2))
                .andExpect(jsonPath("$.attachmentSha256").value(digest))
                .andExpect(jsonPath("$.attachmentFileName").value("202606_税理士提出.zip"))
                .andExpect(jsonPath("$.draftSha256").value("c".repeat(64)));

        verify(service).mailDraft(2026, 6, 2, digest);
    }

    @Test
    @DisplayName("版固定条件の不一致は409で返す")
    void versionBoundMismatchIsConflict() throws Exception {
        String digest = "b".repeat(64);
        when(service.mailDraft(2026, 6, 2, digest))
                .thenThrow(new IllegalStateException("指定した版は最新版ではありません"));

        mvc.perform(get("/tax-reports/2026/6/mail-draft")
                        .param("version", "2")
                        .param("attachmentSha256", digest))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409))
                .andExpect(jsonPath("$.message").value("指定した版は最新版ではありません"));
    }

    @Test
    @DisplayName("従来の無引数クエリは従来サービス契約を保つ")
    void unversionedDraftRemainsCompatible() throws Exception {
        when(service.mailDraft(2026, 6)).thenReturn(MailDraft.builder()
                .subject("従来草稿")
                .body("従来本文")
                .build());

        mvc.perform(get("/tax-reports/2026/6/mail-draft"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.subject").value("従来草稿"));

        verify(service).mailDraft(2026, 6);
    }

    @Test
    @DisplayName("正式送付は表示済み草稿摘要をサービスへ渡す")
    void forwardsDisplayedDraftIdentityToFormalSend() throws Exception {
        String attachmentDigest = "d".repeat(64);
        String draftDigest = "e".repeat(64);
        when(service.sendMail(2026, 6, 2, attachmentDigest,
                null, draftDigest, "管理者")).thenReturn(java.util.Map.of(
                        "to", "tax@example.com",
                        "test", false,
                        "attachment", "202606_税理士提出.zip"));

        mvc.perform(post("/tax-reports/2026/6/send-mail")
                        .requestAttr("operatorName", "管理者")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"version":2,"attachmentSha256":"%s","draftSha256":"%s"}
                                """.formatted(attachmentDigest, draftDigest)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attachment").value("202606_税理士提出.zip"));

        verify(service).sendMail(2026, 6, 2, attachmentDigest,
                null, draftDigest, "管理者");
    }

    @Test
    @DisplayName("メール基盤の利用不能は安定コード付き503で返し409にしない")
    void deliveryUnavailableIsServiceUnavailable() throws Exception {
        String attachmentDigest = "f".repeat(64);
        String draftDigest = "1".repeat(64);
        when(service.sendMail(2026, 6, 2, attachmentDigest,
                null, draftDigest, "管理者"))
                .thenThrow(new TaxReportDeliveryException("メール通知が無効です"));

        mvc.perform(post("/tax-reports/2026/6/send-mail")
                        .requestAttr("operatorName", "管理者")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"version":2,"attachmentSha256":"%s","draftSha256":"%s"}
                                """.formatted(attachmentDigest, draftDigest)))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value(503))
                .andExpect(jsonPath("$.code").value("TAX_REPORT_DELIVERY_UNAVAILABLE"))
                .andExpect(jsonPath("$.message").value("メール通知が無効です"));
    }
}
