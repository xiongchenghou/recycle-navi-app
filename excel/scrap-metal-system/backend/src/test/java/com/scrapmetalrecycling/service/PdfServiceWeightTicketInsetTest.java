package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.data.Offset.offset;

/**
 * 第 3 段（計量票）は標題・会社情報から下を丸ごと 4mm 下げる（2026-10-26 大王が実紙を見て
 * 「計量票が上に寄りすぎ・全体を少し下へ」）。中身が区画に収まる範囲でだけ下げる。
 */
class PdfServiceWeightTicketInsetTest {

    private final PdfService pdf = new PdfService(null, null);
    private static final float MM = 2.8346f;
    private static final float SECTION_H = 99 * MM;
    private static final float INSET = 4f * MM;

    private static CompanySettings settings() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票").build();
    }

    private static SlipPrintDTO slip(int itemCount, String remarks) {
        List<SlipPrintDTO.SlipItemPrintDTO> items = new ArrayList<>();
        for (int i = 1; i <= itemCount; i++) {
            items.add(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(i).productName("被覆銅線（太物）")
                    .grossWeight(new BigDecimal("8776.5")).emptyWeight(new BigDecimal("1200.0"))
                    .netWeight(new BigDecimal("7576.5"))
                    .unitPrice(new BigDecimal("120")).amount(new BigDecimal("909180")).build());
        }
        return SlipPrintDTO.builder().slipNo(102034).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 10, 26, 14, 30))
                .customerName("田中 太郎").plateNo("8888").operatorName("四本松 誠")
                .remarks(remarks)
                .items(items).totalNetWeight(new BigDecimal("7576.5"))
                .totalAmountBeforeTax(new BigDecimal("909180")).taxRate(new BigDecimal("10.00"))
                .taxAmount(new BigDecimal("82653")).totalAmount(new BigDecimal("909180"))
                .build();
    }

    private static float fromSectionTop(List<PdfLayoutProbe.Piece> pieces, int section, String needle) {
        PdfLayoutProbe.Piece p = PdfLayoutProbe.find(PdfLayoutProbe.inSection(pieces, section), needle);
        assertThat(p).as("区画 " + section + " に「" + needle + "」が在る").isNotNull();
        return (section + 1) * SECTION_H - p.baselineY();
    }

    @Test
    @DisplayName("🔴 普通の伝票（明細 1 行）: 計量票の社名・宛名・日時は第 2 段より 4mm 下にある")
    void weightTicketIsLoweredBy4mm() {
        List<PdfLayoutProbe.Piece> pieces = PdfLayoutProbe.read(pdf.buildPdf(slip(1, ""), settings()));
        for (String needle : List.of("仁和商事", "田中", "日時")) {
            assertThat(fromSectionTop(pieces, 0, needle) - fromSectionTop(pieces, 1, needle))
                    .as("「" + needle + "」の下げ幅（pt）").isCloseTo(INSET, offset(0.05f));
        }
    }

    @Test
    @DisplayName("🔴 最悪ケース（明細 7 行・長い備考）でも計量票の重量計と備考の最後が紙に残る")
    void worstCaseStillFits() {
        String longRemarks = "軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。"
                + "ダンプ1台分は明日持ち込み予定。支払は月末締めで振込、端数は切り捨てで了承済み。";
        List<PdfLayoutProbe.Piece> pieces = PdfLayoutProbe.read(pdf.buildPdf(slip(7, longRemarks), settings()));
        List<PdfLayoutProbe.Piece> bottom = PdfLayoutProbe.inSection(pieces, 0);
        assertThat(PdfLayoutProbe.find(bottom, "重量計")).as("計量票の重量計").isNotNull();
        assertThat(PdfLayoutProbe.find(bottom, "端数は切り捨て")).as("計量票の備考の最後").isNotNull();
        float lowest = bottom.stream().map(PdfLayoutProbe.Piece::baselineY).min(Float::compare).orElseThrow();
        assertThat(lowest).as("計量票の最下行が紙の下端より上").isGreaterThan(0f);
        // 下げ幅は 0〜4mm の間（収まる範囲でだけ下げる）
        float d = fromSectionTop(pieces, 0, "仁和商事") - fromSectionTop(pieces, 1, "仁和商事");
        assertThat(d).isBetween(-0.05f, INSET + 0.05f);
    }

    @Test
    @DisplayName("🔴 計量票の朱印も標題と同じく第 2 段より 4mm 下にある（朱印だけ取り残さない）")
    void stampMovesWithTheTitle() {
        byte[] png = Base64.getDecoder().decode(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
        CompanySettings cs = settings();
        cs.setStampImage("data:image/png;base64," + Base64.getEncoder().encodeToString(png));
        List<PdfLayoutProbe.Img> images = PdfLayoutProbe.readImages(pdf.buildPdf(slip(1, ""), cs));
        PdfLayoutProbe.Img bottom = images.stream().filter(i -> i.top() <= SECTION_H).findFirst().orElseThrow();
        PdfLayoutProbe.Img middle = images.stream()
                .filter(i -> i.bottom() >= SECTION_H && i.top() <= 2 * SECTION_H).findFirst().orElseThrow();
        float bottomFromTop = SECTION_H - bottom.top();
        float middleFromTop = 2 * SECTION_H - middle.top();
        assertThat(bottomFromTop - middleFromTop).as("計量票の朱印の下げ幅（pt）").isCloseTo(INSET, offset(0.05f));
    }
}
