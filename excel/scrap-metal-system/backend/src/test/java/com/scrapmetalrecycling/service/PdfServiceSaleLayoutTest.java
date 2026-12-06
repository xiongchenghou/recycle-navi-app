package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 売鉄(SALE)伝票の印刷の顔。
 *
 * <p><b>背景</b>: PdfService には 2026-08-15 まで SALE の分岐が1つも無く、
 * 買家へ渡す紙の標題が「仕入伝票」(=あなたから買い取った)と逆向きに印刷されていた。
 * 直近90日で売鉄43枚中42枚が実際に印刷されている生きた経路。</p>
 *
 * <p><b>印紙の扱い</b>: 印紙税は「金銭の受取書」に課される。仕入は印刷の場で現金を渡す
 * (この紙が受取の証)ので収入印紙枠と印紙代脚注が要るが、売りは後日の振込/月結 —
 * 開単時に金銭を受け取らないので、載せるほうが誤り。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("売上伝票の顔: 標題の切替と印紙まわりの抑止")
class PdfServiceSaleLayoutTest {

    @Mock private SlipService slipService;
    @Mock private CompanySettingsService companySettingsService;
    @InjectMocks private PdfService pdfService;

    private static SlipPrintDTO.SlipPrintDTOBuilder base() {
        return SlipPrintDTO.builder()
                .slipNo(90020)
                .transactionDate(LocalDateTime.of(2026, 8, 15, 9, 0))
                .customerName("東光金属").plateNo("6417").operatorName("四本松 誠")
                .totalNetWeight(new BigDecimal("7155.0"))
                .totalAmount(new BigDecimal("770940"))
                .taxAmount(new BigDecimal("70085"))
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder()
                        .lineNo(1).productName("鉄くず")
                        .grossWeight(new BigDecimal("7777.0"))
                        .netWeight(new BigDecimal("7155.0"))
                        .unitPrice(new BigDecimal("100"))
                        .amount(new BigDecimal("770940")).build()));
    }

    private static CompanySettings settings() {
        return CompanySettings.builder().id(1L).companyName("仁和商事株式会社")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります")
                .footerNote2("＊価格に疑問がある場合はお知らせください")
                .build();
    }

    private String pdfText(byte[] pdf) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            String raw = PdfTextExtractor.getTextFromPage(doc.getPage(1));
            // ⚠️ Noto CJK の ToUnicode は「入・車・力・金・日」等を康熙部首の碼位
            // (⼊ U+2F0A など)で返すことがある。見た目は同じでも contains が外れるので
            // NFKC で統合漢字へ正規化してから断言する。
            return java.text.Normalizer.normalize(raw, java.text.Normalizer.Form.NFKC);
        }
    }

    @Test
    @DisplayName("SALE: 三連の標題が 売上伝票(控)/売上伝票/計量票 になり、仕入の文字は一切出ない")
    void saleTitles() throws Exception {
        byte[] pdf = pdfService.buildPdf(base().slipType("SALE").build(), settings());
        String text = pdfText(pdf);
        assertThat(text).contains("売上伝票(控)").contains("売上伝票").contains("計量票");
        assertThat(text).as("買家へ渡す紙に「仕入」の語が残っている").doesNotContain("仕入伝票");
    }

    @Test
    @DisplayName("SALE: 収入印紙枠と印紙代脚注が出ない（金銭の受取書ではないため）")
    void saleSuppressesStampDuty() throws Exception {
        byte[] pdf = pdfService.buildPdf(base().slipType("SALE").build(), settings());
        String text = pdfText(pdf);
        assertThat(text).doesNotContain("収入印紙");
        assertThat(text).doesNotContain("印紙代");
        // ごサインは残す（受領の署名 — 納品書控の作法）
        assertThat(text).contains("ごサイン");
    }

    @Test
    @DisplayName("PURCHASE: 従来の顔は不変（標題・印紙枠・>5万脚注）— 回帰防止")
    void purchaseFaceUnchanged() throws Exception {
        byte[] pdf = pdfService.buildPdf(base().slipType("PURCHASE").build(), settings());
        String text = pdfText(pdf);
        assertThat(text).contains("仕入伝票(控)").contains("仕入伝票").contains("計量票");
        // 2026-09-18 大王裁定: 金額に関わらず枠も印紙代の脚注も刷らない。
        // 上の 3 標題の断言がこの紙の陽性対照になっている。
        assertThat(text).as("🔴 収入印紙の枠は仕入でも出さない").doesNotContain("収入印紙");
        assertThat(text).as("🔴 印紙代の脚注も出さない").doesNotContain("印紙代");
        assertThat(text).as("廃止したのは印紙代だけ — 価格注記は生きている").contains("価格に疑問");
        assertThat(text).doesNotContain("売上伝票");
    }

    @Test
    @DisplayName("slipType が null（旧スナップショット素通り時の最終防衛）→ 仕入として描く")
    void nullTypeFallsBackToPurchase() throws Exception {
        byte[] pdf = pdfService.buildPdf(base().build(), settings());
        String text = pdfText(pdf);
        assertThat(text).contains("仕入伝票(控)");
        assertThat(text).doesNotContain("売上伝票");
    }
}
