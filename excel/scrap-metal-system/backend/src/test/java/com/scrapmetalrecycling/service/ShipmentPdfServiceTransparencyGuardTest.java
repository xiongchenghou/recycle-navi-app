package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.ShipmentDTO;
import com.scrapmetalrecycling.dto.ShipmentItemDTO;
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
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 出荷伝票PDFに<b>透明構造が1つも無い</b>ことの機械検査。
 *
 * <p><b>なぜ2枚目の守衛が要るのか</b>: 2026-08-15 に「印章の透明度1つで
 * Chrome が頁全体をビットマップ化する（＝Web 印刷がぼやける主因）」を根治したが、
 * 直したのは {@link PdfService} だけで、<b>出荷伝票の
 * {@code setFillOpacity(0.8f)} は 2026-08-16 まで生き残っていた</b>。
 * {@code PdfServiceTransparencyGuardTest} が伝票しか見ていなかったので、
 * <b>守衛の射程の外側で同じ欠陥が動き続けた</b>。
 * 「同じ欠陥が別クラスにも在る」を守衛が言えるように、射程をこちらへ広げる。</p>
 *
 * <p>この検査は<b>変異テストで赤を確認してから</b>数えている:
 * {@code drawStampBackground} に {@code setExtGState} を戻すと ExtGState で赤、
 * {@code loadStampData} の {@code flattenStamp} を外すと SMask で赤（2026-08-16 実施）。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("出荷伝票PDF: 透明構造ゼロの守衛（印刷ビットマップ化の再発防止）")
class ShipmentPdfServiceTransparencyGuardTest {

    @Mock private ShipmentService shipmentService;
    @Mock private CompanySettingsService companySettingsService;
    @InjectMocks private ShipmentPdfService shipmentPdfService;

    /** アルファチャンネル付き PNG — 実際の印章アップロードと同じ形 */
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

    private static ShipmentDTO data() {
        return ShipmentDTO.builder()
                .id(1L).shipmentNo("SH-20260816-001")
                .shipmentDate(LocalDateTime.of(2026, 8, 16, 13, 0))
                .customerName("東光金属株式会社")
                .vehiclePlate("6417").operatorName("四本松 誠")
                .ourTotalWeight(new BigDecimal("7155.0"))
                .subtotalExclTax(new BigDecimal("715500"))
                .taxAmount(new BigDecimal("71550"))
                .totalInclTax(new BigDecimal("787050"))
                .items(List.of(ShipmentItemDTO.builder()
                        .lineNo(1).productName("鉄くず")
                        .ourWeight(new BigDecimal("7155.0"))
                        .netWeight(new BigDecimal("7155.0"))
                        .finalUnitPrice(new BigDecimal("100"))
                        .lineAmount(new BigDecimal("715500"))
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

        byte[] pdf = shipmentPdfService.buildPdf(data(), cs);
        String raw = new String(pdf, StandardCharsets.ISO_8859_1);

        assertThat(raw)
                .as("前提: PDF に印章画像(XObject)が実在する — 無ければ以降の否定断言は空転する")
                .contains("/XObject");
        assertThat(raw)
                .as("ExtGState が復活している — Chrome が頁全体をビットマップ化し、全文字がぼやける")
                .doesNotContain("/ExtGState");
        assertThat(raw)
                .as("SMask（画像アルファ）が残っている — flattenStamp を通していないのでは")
                .doesNotContain("/SMask");
    }

    @Test
    @DisplayName("印章なしでも PDF は生成でき、透明構造も無い")
    void worksWithoutStamp() {
        CompanySettings cs = CompanySettings.builder().id(1L).companyName("仁和商事株式会社").build();
        byte[] pdf = shipmentPdfService.buildPdf(data(), cs);
        String raw = new String(pdf, StandardCharsets.ISO_8859_1);
        assertThat(pdf.length).isGreaterThan(1000);
        assertThat(raw).doesNotContain("/ExtGState");
    }
}
