package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import java.util.Base64;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 仕切書の原本: DB へ行く前に断るもの（種類・中身の先頭・大きさ・理由）。実 DB の側は SaleStatementOriginalIntegrationTest */
class SaleStatementOriginalServiceTest {

    private static final byte[] JPEG = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 1, 2, 3};
    private static final byte[] PNG = {(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1};
    private static final byte[] PDF = "%PDF-1.7\n".getBytes();

    private static String b64(byte[] b) {
        return Base64.getEncoder().encodeToString(b);
    }

    private final SaleStatementOriginalService svc = new SaleStatementOriginalService(null);

    @Test
    void 名乗った種類と中身の先頭が合うものだけ通す() {
        assertThat(SaleStatementOriginalService.looksLike("image/jpeg", JPEG)).isTrue();
        assertThat(SaleStatementOriginalService.looksLike("image/png", PNG)).isTrue();
        assertThat(SaleStatementOriginalService.looksLike("application/pdf", PDF)).isTrue();
        assertThat(SaleStatementOriginalService.looksLike("image/jpeg", PNG)).isFalse();
        assertThat(SaleStatementOriginalService.looksLike("application/pdf", "<html>".getBytes())).isFalse();
        assertThat(SaleStatementOriginalService.looksLike("image/png", new byte[]{(byte) 0x89, 0x50})).isFalse();
        assertThat(SaleStatementOriginalService.looksLike("text/html", "<html>".getBytes())).isFalse();
    }

    @Test
    void 種類_中身_大きさ_空を_DBへ行く前に断る() {
        List<Long> ids = List.of(1L);
        assertThatThrownBy(() -> svc.add(ids, null, "a")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> svc.add(ids, new SaleStatementOriginalService.Upload("a.html", "text/html", b64("<html>".getBytes()), null, null), "a"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("JPEG・PNG・PDF");
        assertThatThrownBy(() -> svc.add(ids, new SaleStatementOriginalService.Upload("a.jpg", "image/jpeg", b64("<html>".getBytes()), null, null), "a"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("合いません");
        assertThatThrownBy(() -> svc.add(ids, new SaleStatementOriginalService.Upload("a.jpg", "image/jpeg", "", null, null), "a"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("空");
        assertThatThrownBy(() -> svc.add(ids, new SaleStatementOriginalService.Upload("a.jpg", "image/jpeg", "@@@", null, null), "a"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("読み取れません");
        byte[] big = new byte[SaleStatementOriginalService.MAX_BYTES + 1];
        System.arraycopy(PDF, 0, big, 0, PDF.length);
        assertThatThrownBy(() -> svc.add(ids, new SaleStatementOriginalService.Upload("a.pdf", "application/pdf", b64(big), null, null), "a"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("5MB");
        // 小さい絵も同じ門を通る（種類・大きさ・先頭）
        assertThatThrownBy(() -> svc.add(ids, new SaleStatementOriginalService.Upload("a.pdf", "application/pdf", b64(PDF), "image/jpeg", b64(PNG)), "a"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("小さい絵");
        assertThatThrownBy(() -> svc.add(ids, new SaleStatementOriginalService.Upload("a.pdf", "application/pdf", b64(PDF), "application/pdf", b64(PDF)), "a"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("小さい絵");
    }

    @Test
    void 伝票の指定が無い_多すぎる_理由が無い_長すぎる_を断る() {
        var file = new SaleStatementOriginalService.Upload("a.pdf", "application/pdf", b64(PDF), null, null);
        assertThatThrownBy(() -> svc.add(List.of(), file, "a")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> svc.add(null, file, "a")).isInstanceOf(IllegalArgumentException.class);
        List<Long> many = java.util.stream.LongStream.rangeClosed(1, SaleStatementOriginalService.MAX_SLIPS + 1).boxed().toList();
        assertThatThrownBy(() -> svc.add(many, file, "a")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("枚まで");
        assertThatThrownBy(() -> svc.retire(1, "  ", null, "a")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("理由");
        assertThatThrownBy(() -> svc.retire(1, "x".repeat(SaleStatementOriginalService.MAX_REASON + 1), null, "a"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("文字まで");
    }

    @Test
    void ファイル名は道と制御文字を落とし_長さを切る() {
        assertThat(SaleStatementOriginalService.cleanName("C:\\fax\\11月\\仕切書.pdf")).isEqualTo("仕切書.pdf");
        assertThat(SaleStatementOriginalService.cleanName("../../etc/passwd")).isEqualTo("passwd");
        assertThat(SaleStatementOriginalService.cleanName("a\u0000b\r\n.png")).isEqualTo("ab.png");
        assertThat(SaleStatementOriginalService.cleanName("  ")).isNull();
        assertThat(SaleStatementOriginalService.cleanName(null)).isNull();
        assertThat(SaleStatementOriginalService.cleanName("x".repeat(300) + ".pdf")).hasSize(SaleStatementOriginalService.MAX_NAME).endsWith(".pdf");
    }
}
