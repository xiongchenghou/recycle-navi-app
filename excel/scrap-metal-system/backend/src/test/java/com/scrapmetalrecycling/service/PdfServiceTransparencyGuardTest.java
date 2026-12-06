package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 伝票PDFに<b>透明構造が1つも無い</b>ことの機械検査。
 *
 * <p><b>なぜこれが守衛として要るのか</b>: 印章の {@code setFillOpacity(0.8f)} が
 * PDF に透明度（ExtGState）を持ち込み、Chrome の印刷経路が<b>頁全体を
 * ビットマップ化</b>していた — 「Excel は鮮明なのに Web はぼやける」という
 * 大王の4年来の不満の主因（2026-08-15 実測で確定・根治）。
 * アルファ付き画像をそのまま埋めても iText が SMask を書くので同罪。
 * どちらも再発した瞬間に全文字の鮮明さが失われるが、<b>画面では気づけない</b>
 * （ぼやけるのは紙の上だけ）。だからバイト列で見張る。</p>
 *
 * <p>この検査は<b>変異テストで赤を確認してから</b>数えている:
 * flattenStamp を素通しに戻すと SMask で赤、drawStampBackground に
 * ExtGState を戻すと ExtGState で赤（2026-08-15 実施）。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("伝票PDF: 透明構造ゼロの守衛（印刷ビットマップ化の再発防止）")
class PdfServiceTransparencyGuardTest {

    @Mock private SlipService slipService;
    @Mock private CompanySettingsService companySettingsService;
    @InjectMocks private PdfService pdfService;

    /** アルファチャンネル付き PNG（透明背景に赤い正方形）— 実際の印章アップロードと同じ形 */
    private static String alphaStampBase64() throws Exception {
        BufferedImage img = new BufferedImage(120, 120, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setColor(new Color(200, 40, 40, 255));
        g.fillRect(20, 20, 80, 80);
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(out.toByteArray());
    }

    private static SlipPrintDTO data() {
        return SlipPrintDTO.builder()
                .slipNo(90001)
                .transactionDate(LocalDateTime.of(2026, 8, 15, 10, 0))
                .customerName("守衛テスト商店")
                .plateNo("1234")
                .operatorName("guard")
                .totalNetWeight(new BigDecimal("1064.0"))
                .totalAmount(new BigDecimal("45752"))
                .taxAmount(new BigDecimal("4159"))
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder()
                        .lineNo(1).productName("鉄くず")
                        .grossWeight(new BigDecimal("6600.0"))
                        .emptyWeight(new BigDecimal("5480.0"))
                        .dustDeduction(new BigDecimal("56.0"))
                        .netWeight(new BigDecimal("1064.0"))
                        .unitPrice(new BigDecimal("43"))
                        .amount(new BigDecimal("45752"))
                        .build()))
                .build();
    }

    @Test
    @DisplayName("印章がアルファ付きPNGでも、PDFバイト列に ExtGState / SMask が現れない")
    void noTransparencyStructuresInPdf() throws Exception {
        CompanySettings cs = CompanySettings.builder()
                .id(1L).companyName("仁和商事株式会社")
                .stampImage(alphaStampBase64())
                .build();

        byte[] pdf = pdfService.buildPdf(data(), cs);
        // 資源辞書は既定の PdfWriter では平文で書かれる（オブジェクトストリーム圧縮なし）。
        // 前提が崩れたらこの断言ごと見直すこと — まず下の前提検査が落ちる。
        String raw = new String(pdf, StandardCharsets.ISO_8859_1);

        assertThat(raw)
                .as("前提: PDF に印章画像(XObject)が実在する — 無ければ以降の否定断言は空転する")
                .contains("/XObject");
        assertThat(raw)
                .as("ExtGState が復活している — Chrome が頁全体をビットマップ化し、全文字がぼやける")
                .doesNotContain("/ExtGState");
        assertThat(raw)
                .as("SMask（画像アルファ）が残っている — flattenStamp が素通しになっていないか")
                .doesNotContain("/SMask");
    }

    @Test
    @DisplayName("flattenStamp: アルファを白に焼き込み、不透明RGBのPNGを返す")
    void flattenBakesAlphaAgainstWhite() throws Exception {
        BufferedImage img = new BufferedImage(10, 10, BufferedImage.TYPE_INT_ARGB);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);

        byte[] flat = PdfService.flattenStamp(out.toByteArray());
        BufferedImage decoded = ImageIO.read(new ByteArrayInputStream(flat));

        assertThat(decoded.getColorModel().hasAlpha())
                .as("焼き込み後の画像にアルファが残っている")
                .isFalse();
        // 完全透明だった画素は白になる（下は常に白紙という前提を画像側で固定）
        assertThat(decoded.getRGB(5, 5) & 0xFFFFFF).isEqualTo(0xFFFFFF);
    }

    @Test
    @DisplayName("印章なしでも PDF は生成でき、透明構造も無い")
    void worksWithoutStamp() {
        CompanySettings cs = CompanySettings.builder().id(1L).companyName("仁和商事株式会社").build();
        byte[] pdf = pdfService.buildPdf(data(), cs);
        String raw = new String(pdf, StandardCharsets.ISO_8859_1);
        assertThat(pdf.length).isGreaterThan(1000);
        assertThat(raw).doesNotContain("/ExtGState");
    }
}
