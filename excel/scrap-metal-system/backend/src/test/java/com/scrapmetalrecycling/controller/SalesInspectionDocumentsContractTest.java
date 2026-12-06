package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.SaleStatementDocumentService;
import com.scrapmetalrecycling.service.SaleStatementDocumentService.Printed;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 売上明細書の入口の形（前端 {@code api/salesRecords.ts} の {@code documents / printDocument / documentPdf} と対）。
 * 版の増え方は {@code SaleStatementDocumentIntegrationTest}、紙の中身は {@code SaleStatementDocumentPdfTest} が持つ。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("売鉄記録・売上明細書の入口の形")
class SalesInspectionDocumentsContractTest {

    @Mock SaleStatementDocumentService documentService;
    @Mock CurrentActorService currentActorService;
    @InjectMocks SalesInspectionController controller;

    private static final byte[] PDF = "%PDF-1.7\nx".getBytes(StandardCharsets.UTF_8);

    @Test
    @DisplayName("刷る: PDF を画面内表示で返し、溜めさせない。「誰が」はログインから引く")
    void printReturnsInlinePdfAndTakesActorFromLogin() {
        HttpServletRequest http = mock(HttpServletRequest.class);
        when(currentActorService.auditNameFor(http)).thenReturn("admin1");
        when(documentService.print(List.of(11L, 12L), "INTERNAL", "admin1"))
                .thenReturn(new Printed(PDF, "売上明細書_見本メタル_20261110_第2版_社内用.pdf", 2, 5L));

        ResponseEntity<byte[]> res = controller.printDocument(
                new SalesInspectionController.DocumentBody(List.of(11L, 12L), "INTERNAL"), http);

        assertThat(res.getBody()).isEqualTo(PDF);
        HttpHeaders h = res.getHeaders();
        assertThat(h.getContentType()).hasToString("application/pdf");
        assertThat(h.getContentDisposition().isInline()).isTrue();
        assertThat(h.getContentDisposition().getFilename()).isEqualTo("売上明細書_見本メタル_20261110_第2版_社内用.pdf");
        assertThat(h.getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(h.getCacheControl()).contains("no-store");
        assertThat(h.getFirst("X-PDF-Snapshot-Version")).isEqualTo("2");
        verify(documentService).print(List.of(11L, 12L), "INTERNAL", "admin1");
    }

    @Test
    @DisplayName("出した版の刷り直しと一覧はサービスの答えをそのまま返す")
    void reprintAndList() {
        when(documentService.reprint(5L)).thenReturn(new Printed(PDF, "a.pdf", 1, 5L));
        assertThat(controller.documentPdf(5L).getBody()).isEqualTo(PDF);
        assertThat(controller.documentPdf(5L).getHeaders().getContentDisposition().getFilename()).isEqualTo("a.pdf");

        Map<String, Object> list = Map.of("documents", List.of(), "confirmed", true);
        when(documentService.list(List.of(11L))).thenReturn(list);
        assertThat(controller.documents(List.of(11L)).getBody()).isSameAs(list);
    }

    @Test
    @DisplayName("確定前の紙には版の見出しを載せない（画面が「第 n 版」と言わないため）")
    void unconfirmedPaperCarriesNoVersion() {
        HttpServletRequest http = mock(HttpServletRequest.class);
        when(currentActorService.auditNameFor(http)).thenReturn("admin1");
        when(documentService.print(List.of(11L), null, "admin1")).thenReturn(new Printed(PDF, "a_未確定.pdf", null, null));

        ResponseEntity<byte[]> res = controller.printDocument(new SalesInspectionController.DocumentBody(List.of(11L), null), http);

        assertThat(res.getHeaders().containsKey("X-PDF-Snapshot-Version")).isFalse();
        assertThat(res.getHeaders().getContentDisposition().getFilename()).isEqualTo("a_未確定.pdf");
    }

    @Test
    @DisplayName("本文の無い要求は 400 にする（サービスを呼ばない）")
    void emptyBodyIsRefused() {
        assertThatThrownBy(() -> controller.printDocument(null, mock(HttpServletRequest.class)))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(documentService);
    }
}
