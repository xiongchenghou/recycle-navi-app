package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.SaleStatementOriginalService;
import com.scrapmetalrecycling.service.SaleStatementOriginalService.Content;
import com.scrapmetalrecycling.service.SaleStatementOriginalService.Link;
import com.scrapmetalrecycling.service.SaleStatementOriginalService.Meta;
import com.scrapmetalrecycling.service.SaleStatementOriginalService.Upload;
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
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 仕切書の原本の入口の形（前端 {@code api/salesRecords.ts} の {@code originals / originalContent / addOriginal / retireOriginal} と対）。
 * 業務の柵は {@code SaleStatementOriginalServiceTest}・{@code SaleStatementOriginalIntegrationTest} が持つ。ここは応答の形と、
 * 「誰が」をクライアントの名乗りではなくログインから引くことだけを固定する。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("売鉄記録・仕切書の原本の入口の形")
class SalesInspectionOriginalsContractTest {

    @Mock SaleStatementOriginalService originalService;
    @Mock CurrentActorService currentActorService;
    @InjectMocks SalesInspectionController controller;

    private static Meta meta(long id) {
        return new Meta(id, "a.pdf", "application/pdf", 9, "ab".repeat(32), null, null,
                LocalDateTime.of(2026, 11, 12, 9, 5), "admin1", null, null, null, null);
    }

    @Test
    @DisplayName("一覧は originals と links の 2 つを返す（links は生きている原本の結び・一覧の印をその仕切だけ差し替える）")
    void listCarriesOriginalsAndLinks() {
        List<Long> ids = List.of(11L, 12L);
        when(originalService.list(ids)).thenReturn(List.of(meta(7)));
        when(originalService.activeLinks(ids)).thenReturn(List.of(new Link(7, 11), new Link(7, 12)));

        Map<String, Object> body = controller.originals(ids).getBody();

        assertThat(body).containsOnlyKeys("originals", "links");
        assertThat(body.get("originals")).isEqualTo(List.of(meta(7)));
        assertThat(body.get("links")).isEqualTo(List.of(new Link(7, 11), new Link(7, 12)));
    }

    @Test
    @DisplayName("中身は保存したバイトのまま・名乗った種類で・画面内表示・種類の推測を止める・sha256 を ETag に載せる")
    void contentIsServedAsStored() {
        byte[] bytes = "%PDF-1.7\nx".getBytes(StandardCharsets.UTF_8);
        when(originalService.content(7L)).thenReturn(new Content("仕切書 11月.pdf", "application/pdf", "cd".repeat(32), bytes));

        ResponseEntity<byte[]> res = controller.originalContent(7L);

        assertThat(res.getBody()).isEqualTo(bytes);
        HttpHeaders h = res.getHeaders();
        assertThat(h.getContentType()).hasToString("application/pdf");
        assertThat(h.getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(h.getETag()).isEqualTo("\"" + "cd".repeat(32) + "\"");
        assertThat(h.getContentDisposition().isInline()).isTrue();
        assertThat(h.getContentDisposition().getFilename()).isEqualTo("仕切書 11月.pdf");
        assertThat(h.getCacheControl()).contains("private");
    }

    @Test
    @DisplayName("名前の無い 1 枚にも名前を付けて返す")
    void contentWithoutNameGetsOne() {
        when(originalService.content(8L)).thenReturn(new Content(null, "image/png", "ef".repeat(32), new byte[]{1}));
        assertThat(controller.originalContent(8L).getHeaders().getContentDisposition().getFilename()).isEqualTo("original-8");
    }

    @Test
    @DisplayName("取り込みと取り下げの「誰が」はログインから引く。本文が無ければサービスへ行く前に断る")
    void actorComesFromLogin() {
        HttpServletRequest http = mock(HttpServletRequest.class);
        when(currentActorService.auditNameFor(http)).thenReturn("admin1");
        Upload file = new Upload("a.pdf", "application/pdf", "JVBERi0=", null, null);
        when(originalService.add(List.of(11L), file, "admin1")).thenReturn(meta(7));
        when(originalService.retire(7L, "向きが逆", file, "admin1")).thenReturn(meta(9));

        assertThat(controller.addOriginal(new SalesInspectionController.OriginalBody(List.of(11L), file), http).getBody()).isEqualTo(meta(7));
        Map<String, Object> out = controller.retireOriginal(7L, new SalesInspectionController.RetireBody("向きが逆", file), http).getBody();
        assertThat(out).containsEntry("retired", 7L).containsEntry("replacement", meta(9));
        verify(originalService).add(List.of(11L), file, "admin1");
        verify(originalService).retire(7L, "向きが逆", file, "admin1");
    }

    @Test
    @DisplayName("本文の無い要求は 400 にする（サービスを呼ばない）")
    void emptyBodiesAreRefused() {
        HttpServletRequest http = mock(HttpServletRequest.class);
        assertThatThrownBy(() -> controller.addOriginal(null, http)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> controller.retireOriginal(7L, null, http)).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(originalService);
    }
}
