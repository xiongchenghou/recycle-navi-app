package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.data.Offset.offset;

/**
 * 最上段（控）だけ、標題と会社情報から下を丸ごと下げる（2026-09-27 大王裁定
 * 「公司名上端不能被切」）。
 *
 * <p>最上段の上は紙の端で、多くのプリンタは端から 4mm 前後を刷れない。下げる量は
 * 控えが刷らない脚注の高さ（{@code CONTROL_COPY_TOP_INSET_PT}）ちょうど —— それより
 * 大きいと、最悪ケースの伝票で控えの下端が紙から落ちる。</p>
 */
class PdfServiceControlCopyInsetTest {

    private final PdfService pdf = new PdfService(null, null);
    private static final float MM = 2.8346f;
    private static final float SECTION_H = 99 * MM;
    /** 脚注 1 行（6.5pt × 1.15）＋ 段落の上マージン 1pt */
    private static final float INSET = 1f + 6.5f * 1.15f;

    private static CompanySettings settings() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票").build();
    }

    /** 最悪ケース: 明細 7 行・長い備考 */
    private static SlipPrintDTO worstSlip() {
        List<SlipPrintDTO.SlipItemPrintDTO> items = new ArrayList<>();
        for (int i = 1; i <= 7; i++) {
            items.add(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(i).productName("被覆銅線（太物）")
                    .grossWeight(new BigDecimal("8776.5")).emptyWeight(new BigDecimal("1200.0"))
                    .netWeight(new BigDecimal("7576.5"))
                    .unitPrice(new BigDecimal("120")).amount(new BigDecimal("909180")).build());
        }
        return SlipPrintDTO.builder().slipNo(90046).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 27, 10, 30))
                .customerName("田中 太郎").plateNo("8888").operatorName("四本松 誠")
                .remarks("軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。"
                        + "ダンプ1台分は明日持ち込み予定。支払は月末締めで振込、端数は切り捨てで了承済み。")
                .items(items).totalNetWeight(new BigDecimal("53035.5"))
                .totalAmountBeforeTax(new BigDecimal("5785800")).taxRate(new BigDecimal("10.00"))
                .taxAmount(new BigDecimal("578580")).totalAmount(new BigDecimal("6364380"))
                .build();
    }

    private static float fromSectionTop(List<PdfLayoutProbe.Piece> pieces, int section, String needle) {
        PdfLayoutProbe.Piece p = PdfLayoutProbe.find(PdfLayoutProbe.inSection(pieces, section), needle);
        assertThat(p).as("区画 " + section + " に「" + needle + "」が在る").isNotNull();
        return (section + 1) * SECTION_H - p.baselineY();
    }

    @Test
    @DisplayName("🔴 控えの社名・標題・宛名は、第 2 段より脚注 1 行ぶんだけ下にある")
    void controlCopyIsInsetFromThePaperEdge() {
        List<PdfLayoutProbe.Piece> pieces = PdfLayoutProbe.read(pdf.buildPdf(worstSlip(), settings()));
        for (String needle : List.of("仁和商事", "田中", "日時")) {
            assertThat(fromSectionTop(pieces, 2, needle) - fromSectionTop(pieces, 1, needle))
                    .as("「" + needle + "」の下げ幅（pt）").isCloseTo(INSET, offset(0.05f));
        }
    }

    @Test
    @DisplayName("🔴 下げても最悪ケース（明細 7 行・長い備考）で控えの最下行が紙に残る")
    void controlCopyStillFitsInItsSection() {
        List<PdfLayoutProbe.Piece> pieces = PdfLayoutProbe.read(pdf.buildPdf(worstSlip(), settings()));
        List<PdfLayoutProbe.Piece> top = PdfLayoutProbe.inSection(pieces, 2);
        assertThat(PdfLayoutProbe.find(top, "税込額計")).as("控えの合計欄が控えの区画に在る").isNotNull();
        assertThat(PdfLayoutProbe.find(top, "端数は切り捨て")).as("控えの備考の最後").isNotNull();
        // 第 2 段の最下の文字（脚注）が生き残っているなら、控えの最下行は同じ高さより上に在る
        float noteY = PdfLayoutProbe.find(PdfLayoutProbe.inSection(pieces, 1), "適切な範囲").baselineY() - SECTION_H;
        float lowestTop = top.stream().map(PdfLayoutProbe.Piece::baselineY).min(Float::compare).orElseThrow() - 2 * SECTION_H;
        assertThat(lowestTop).as("控えの最下行（区画下端からの高さ）").isGreaterThan(noteY);
    }
}
