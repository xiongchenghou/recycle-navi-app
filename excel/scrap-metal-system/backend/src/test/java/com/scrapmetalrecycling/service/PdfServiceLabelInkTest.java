package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.EventType;
import com.itextpdf.kernel.pdf.canvas.parser.PdfCanvasProcessor;
import com.itextpdf.kernel.pdf.canvas.parser.data.IEventData;
import com.itextpdf.kernel.pdf.canvas.parser.data.TextRenderInfo;
import com.itextpdf.kernel.pdf.canvas.parser.listener.IEventListener;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.time.LocalDateTime;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 伝票の見出し（明細の見出し行・日時・伝票No.・車両No.・入力者）は<b>純黒</b>で刷る（2026-09-27 大王「蓝色的改成黑色」）。
 *
 * <p>灰 (90,90,90) だった頃、会社のカラープリンタは灰を色インクで作り、実紙で見出しが<b>青く</b>見えていた。
 * 字の色は目で見ないと分からないので、刷った PDF から見出しの文字の塗り色を読んで固定する（A 査読 #360 の提案）。</p>
 */
class PdfServiceLabelInkTest {

    private final PdfService pdf = new PdfService(null, null);

    private static final List<String> LABELS = List.of("日時", "伝票No.", "車両No.", "入力者", "品名", "総重量", "空車重量", "正味重量");

    @Test
    @DisplayName("🔴 見出しの文字は 3 連とも純黒（灰・色が混ざらない）")
    void labelsArePureBlack() throws Exception {
        byte[] bytes = pdf.buildPdf(SlipPrintDTO.builder().slipNo(90070).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 27, 10, 30)).customerName("架空 太郎")
                .plateNo("8888").operatorName("架空 操作員")
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(1).productName("鋼くず")
                        .grossWeight(new BigDecimal("1000.0")).netWeight(new BigDecimal("1000.0"))
                        .unitPrice(new BigDecimal("50")).amount(new BigDecimal("50000")).build()))
                .totalNetWeight(new BigDecimal("1000.0")).totalAmount(new BigDecimal("50000"))
                .taxAmount(new BigDecimal("4545")).totalAmountBeforeTax(new BigDecimal("45455"))
                .build(), CompanySettings.builder().id(1L).companyName("架空商事(株)").build());

        Map<String, List<float[]>> colors = new HashMap<>();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            new PdfCanvasProcessor(new IEventListener() {
                @Override public void eventOccurred(IEventData data, EventType type) {
                    if (type != EventType.RENDER_TEXT) return;
                    TextRenderInfo t = (TextRenderInfo) data;
                    String s = Normalizer.normalize(t.getText(), Normalizer.Form.NFKC).trim();
                    if (LABELS.contains(s)) colors.computeIfAbsent(s, k -> new ArrayList<>()).add(t.getFillColor().getColorValue());
                }
                @Override public Set<EventType> getSupportedEvents() { return Set.of(EventType.RENDER_TEXT); }
            }).processPageContent(doc.getPage(1));
        }

        // 母数: 見出しが読めていること（0 件なら「全部黒」ではなく「何も読めていない」）
        assertThat(colors.keySet()).as("読めた見出し").containsAll(LABELS);
        colors.forEach((label, list) -> {
            assertThat(list).as("「" + label + "」は 3 連ぶん刷られている").hasSizeGreaterThanOrEqualTo(3);
            for (float[] c : list) {
                for (float v : c) assertThat(v).as("「" + label + "」の塗り色の成分").isEqualTo(0f);
            }
        });
    }
}
