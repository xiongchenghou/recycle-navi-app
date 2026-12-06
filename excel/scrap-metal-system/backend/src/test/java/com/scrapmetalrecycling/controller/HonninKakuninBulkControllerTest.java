package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.Batch;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.DayFile;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.Format;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;

import java.io.InputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 本人確認書まとめ落としの口（大王 2026-11-18「只有管理员」）。
 * 権限は後端で落とす —— 1 枚刷りは操作員も刷れるが、まとめて持ち出せる口は管理者だけ。
 */
@DisplayName("本人確認書まとめ落としの口: 管理者だけ・流したら消す")
class HonninKakuninBulkControllerTest {

    private final HonninKakuninBulkService bulk = mock(HonninKakuninBulkService.class);
    private final CurrentActorService actors = mock(CurrentActorService.class);
    private final HonninKakuninBulkController controller = new HonninKakuninBulkController(bulk, actors);
    private final HttpServletRequest http = mock(HttpServletRequest.class);
    private final CurrentActor admin = new CurrentActor(1L, "admin01", "架空 管理者", "ADMIN", Set.of());

    @Test
    @DisplayName("🔴 クラスレベルで ADMIN だけ。メソッドで緩めていない")
    void adminOnly() {
        RequireRole role = HonninKakuninBulkController.class.getAnnotation(RequireRole.class);
        assertThat(role).as("クラスに @RequireRole").isNotNull();
        assertThat(role.value()).containsExactly("ADMIN");
        for (Method m : HonninKakuninBulkController.class.getDeclaredMethods()) {
            assertThat(m.getAnnotation(RequireRole.class)).as("%s でロールを上書きしない", m.getName()).isNull();
        }
    }

    @Test
    @DisplayName("🔴 1 日分: 誰が落としたかはサーバーが引き直す。ファイル名・実際の枚数を返し、流し終えたら一時ファイルを消す")
    void dayStreamsAndDeletes(@TempDir Path dir) throws Exception {
        Path file = Files.write(dir.resolve("honnin-bulk-test.pdf"), "%PDF-架空".getBytes(StandardCharsets.UTF_8));
        when(actors.requireActor(http)).thenReturn(admin);
        when(bulk.buildDay(eq(LocalDate.of(2026, 10, 1)), eq(Format.PDF),
                eq(new Batch("11111111-2222-3333-4444-555555555555", LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 31), 27)),
                eq(admin)))
                .thenReturn(new DayFile(file, "本人確認書_2026-10-01_74件.pdf", Format.PDF, 74, List.of()));

        ResponseEntity<Resource> res = controller.day(http, "2026-10-01", "pdf",
                "11111111-2222-3333-4444-555555555555", "2026-10-01", "2026-10-31", 27);

        HttpHeaders h = res.getHeaders();
        assertThat(h.getContentType()).hasToString("application/pdf");
        assertThat(h.getFirst(HttpHeaders.CONTENT_DISPOSITION)).startsWith("attachment;")
                .contains("filename*=UTF-8''").contains("2026-10-01_74").contains(".pdf");
        assertThat(h.getFirst("X-Honnin-Count")).isEqualTo("74");
        assertThat(h.containsKey("X-Honnin-Skipped")).as("飛ばしが無ければヘッダごと出さない").isFalse();
        assertThat(h.getCacheControl()).isEqualTo("no-store");
        Resource body = res.getBody();
        assertThat(body.contentLength()).isEqualTo(Files.size(file));
        try (InputStream in = body.getInputStream()) {
            assertThat(in.readAllBytes()).startsWith("%PDF-".getBytes(StandardCharsets.US_ASCII));
            assertThat(file).as("流している間は在る").exists();
        }
        assertThat(file).as("🔴 流し終えたら消す（写しの載ったファイルをサーバーに残さない）").doesNotExist();
    }

    @Test
    @DisplayName("ZIP と、紙を作れなかった伝票の番号")
    void zipAndSkipped(@TempDir Path dir) throws Exception {
        Path file = Files.write(dir.resolve("honnin-bulk-test.zip"), new byte[]{'P', 'K'});
        when(actors.requireActor(http)).thenReturn(admin);
        when(bulk.buildDay(any(), eq(Format.ZIP), any(), any()))
                .thenReturn(new DayFile(file, "本人確認書_2026-10-01_72件.zip", Format.ZIP, 72, List.of(90802, 90810)));

        ResponseEntity<Resource> res = controller.day(http, "2026-10-01", "ZIP",
                "11111111-2222-3333-4444-555555555555", "2026-10-01", "2026-10-31", 27);

        assertThat(res.getHeaders().getContentType()).hasToString("application/zip");
        assertThat(res.getHeaders().getFirst("X-Honnin-Count")).isEqualTo("72");
        assertThat(res.getHeaders().getFirst("X-Honnin-Skipped")).isEqualTo("90802,90810");
        res.getBody().getInputStream().close();
        assertThat(file).doesNotExist();
    }

    @Test
    @DisplayName("日付・形式が変なら 400 側の例外で断り、何も作らない")
    void rejectsBadParams() {
        when(actors.requireActor(http)).thenReturn(admin);
        assertThatThrownBy(() -> controller.day(http, "10/01", "pdf", "x", "2026-10-01", "2026-10-31", 27))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> controller.day(http, "2026-10-01", "docx", "x", "2026-10-01", "2026-10-31", 27))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> controller.plan("2026-10-01", "きのう")).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(bulk);
    }
}
