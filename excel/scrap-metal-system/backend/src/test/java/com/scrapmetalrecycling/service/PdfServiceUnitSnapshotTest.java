package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import static org.assertj.core.api.Assertions.assertThat;

class PdfServiceUnitSnapshotTest {
    private final PdfService pdf = new PdfService(null,null);
    private final ObjectMapper json = new ObjectMapper().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    private SlipPrintDTO.SlipItemPrintDTO item(int line, String unit, String quantity) {
        ObjectNode n=json.createObjectNode(); n.put("lineNo",line); n.put("productName",unit == null ? "旧品目" : "品目" + unit);
        if(unit != null) n.put("unit",unit);
        n.put("grossWeight",quantity); n.put("netWeight",quantity); n.put("unitPrice","100"); n.put("amount",new BigDecimal(quantity).multiply(new BigDecimal("100")));
        return json.convertValue(n,SlipPrintDTO.SlipItemPrintDTO.class);
    }
    private List<PdfLayoutProbe.Piece> render(String type,List<SlipPrintDTO.SlipItemPrintDTO> items) {
        BigDecimal sum=items.stream().map(SlipPrintDTO.SlipItemPrintDTO::getAmount).reduce(BigDecimal.ZERO,BigDecimal::add);
        var totals=com.scrapmetalrecycling.util.SlipTaxCalculator.compute(type,sum,BigDecimal.TEN,true);
        var data=SlipPrintDTO.builder().slipNo(90027).slipType(type).customerName("単位試験").plateNo("77")
                .transactionDate(LocalDateTime.of(2026,9,6,10,0)).items(items)
                .totalNetWeight(items.stream().map(SlipPrintDTO.SlipItemPrintDTO::getNetWeight).reduce(BigDecimal.ZERO,BigDecimal::add))
                .totalAmount(totals.totalAmount()).taxAmount(totals.taxAmount()).taxRate(BigDecimal.TEN)
                .totalAmountBeforeTax(totals.totalAmount().subtract(totals.taxAmount())).build();
        byte[] bytes=pdf.buildPdf(data,CompanySettings.builder().companyName("単位試験商会").build());
        // Keep the exact tested bytes available for the independent visual PDF review.
        String sample=items.size()==7 ? "seven-large-units"
                : items.stream().map(SlipPrintDTO.SlipItemPrintDTO::getUnit).distinct().count()>1 ? "mixed-units" : "single-unit";
        java.nio.file.Path artifact=java.nio.file.Path.of("target","unit-snapshot-artifacts",type.toLowerCase(java.util.Locale.ROOT)+"-"+sample+".pdf");
        try (var document=new com.itextpdf.kernel.pdf.PdfDocument(new com.itextpdf.kernel.pdf.PdfReader(new java.io.ByteArrayInputStream(bytes)))) {
            assertThat(document.getNumberOfPages()).as("Three slip copies stay on one A4 page").isEqualTo(1);
            java.nio.file.Files.createDirectories(artifact.getParent()); java.nio.file.Files.write(artifact,bytes);
        } catch(java.io.IOException failure) { throw new IllegalStateException("Cannot preserve tested PDF",failure); }
        return PdfLayoutProbe.read(bytes);
    }
    @Test void purchaseAndSaleKeepMixedUnitsSeparateIncludingTheTotal() {
        for(String type:List.of("PURCHASE","SALE")) {
            var pieces=render(type,List.of(item(1,"kg","10"),item(2,"本","3")));
            assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).anyMatch(s->s.contains("3.0本"));
            assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).noneMatch(s->s.contains("13.0kg"));
            assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).anyMatch(s->s.contains("10.0kg") && s.contains("3.0本"));
        }
    }
    @Test void allSevenDistinctUnitTotalsRemainPrintedInsideTheirSection() {
        var items=java.util.stream.IntStream.rangeClosed(1,7).mapToObj(i->item(i,"箱"+i,"99999.9")).toList();
        var logger=(ch.qos.logback.classic.Logger)org.slf4j.LoggerFactory.getLogger(PdfService.class);
        var appender=new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        appender.start(); logger.addAppender(appender);
        List<PdfLayoutProbe.Piece> pieces;
        try { pieces=render("PURCHASE",items); }
        finally { logger.detachAppender(appender); appender.stop(); }
        assertThat(appender.list).noneMatch(event -> event.getLevel().isGreaterOrEqual(ch.qos.logback.classic.Level.ERROR));
        for(int i=1;i<=7;i++) {
            String expected="99,999.9箱"+i;
            for(int section=0;section<=2;section++) {
                var sectionPieces=PdfLayoutProbe.inSection(pieces,section);
                var label=PdfLayoutProbe.find(sectionPieces,"重量計");
                assertThat(label).as("Each slip copy has its total label").isNotNull();
                assertThat(sectionPieces.stream().filter(piece -> piece.baselineY()<label.baselineY()).toList())
                        .as("Quantity and complete unit stay together in the total, not just in the item rows: " + expected)
                        .extracting(PdfLayoutProbe.Piece::text).anyMatch(text->text.contains(expected));
            }
        }
    }
    private SlipPrintDTO.SlipItemPrintDTO named(int line, String productName, String unit, String quantity) {
        ObjectNode n=json.createObjectNode(); n.put("lineNo",line); n.put("productName",productName);
        if(unit != null) n.put("unit",unit);
        n.put("grossWeight",quantity); n.put("netWeight",quantity); n.put("unitPrice","100"); n.put("amount",new BigDecimal(quantity).multiply(new BigDecimal("100")));
        return json.convertValue(n,SlipPrintDTO.SlipItemPrintDTO.class);
    }

    /**
     * 大王 10-09／10-10 問答卡 A: 単位が空の行は、品名にタイヤを含めば「本」、それ以外は「kg」（UnitRule・PC 画面・統計・OCR 屏と同じ）。
     * 見せ方だけ —— 印刷の快照（単位は空のまま）・金額は変えない。旧いタイヤ伝票の重印も「本」になる（大王承知）。
     */
    @Test void aTireRowWithoutARecordedUnitPrintsHonAndTotalsSeparately() {
        var pieces=render("PURCHASE",List.of(named(1,"タイヤ大",null,"4"),named(2,"鉄スクラップ",null,"10"),named(3,"タイヤ小","\u3000","2")));
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).anyMatch(s->s.contains("4.0本"));
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).anyMatch(s->s.contains("2.0本"));
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).noneMatch(s->s.contains("4.0kg") || s.contains("2.0kg"));
        // 合計は単位ごと（タイヤを kg に足し込まない）
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).anyMatch(s->s.contains("10.0kg") && s.contains("6.0本"));
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).noneMatch(s->s.contains("16.0kg"));
        // 金額は変わらない（¥400・¥1,000）
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).anyMatch(s->s.contains("¥400"));
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).anyMatch(s->s.contains("¥1,000"));
    }

    @Test void oldPrintDtoWithoutUnitKeepsLegacyKgFallback() {
        var pieces=render("PURCHASE",List.of(item(1,null,"3")));
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).anyMatch(s->s.contains("3.0kg"));
    }
    @Test void oneNonKgUnitTotalsAsThatUnitAndDoesNotChangeQuantityPrecision() {
        var pieces=render("PURCHASE",List.of(item(1,"本","3"),item(2,"本","2")));
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).anyMatch(s->s.contains("5.0本"));
        assertThat(pieces).extracting(PdfLayoutProbe.Piece::text).noneMatch(s->s.contains("5.0kg"));
    }

    /**
     * OCR 屏と紙の対照夹具（frontend/src/utils/fixtures/counterDetailsPdfParity.v1.json）の「単位の記録が無いタイヤ」を、
     * 本物の PdfService で描いて同じ文字列が出ることを見る（夹具を手で写しただけにしない）。前端は同じ夹具で OCR 屏側を見る。
     */
    @Test void theSharedParityFixtureForATireWithoutUnitMatchesThePrintedSlip() throws Exception {
        var root=json.readTree(java.nio.file.Files.readString(java.nio.file.Path.of(
                "../frontend/src/utils/fixtures/counterDetailsPdfParity.v1.json")));
        com.fasterxml.jackson.databind.JsonNode fixture=null;
        for(var c:root.path("cases")) if("purchase-tire-without-unit".equals(c.path("id").asText())) fixture=c;
        assertThat(fixture).as("夹具の行が在ること").isNotNull();
        var items=new java.util.ArrayList<SlipPrintDTO.SlipItemPrintDTO>();
        for(var it:fixture.path("data").path("items")) items.add(json.convertValue(it,SlipPrintDTO.SlipItemPrintDTO.class));
        assertThat(items).allMatch(it -> it.getUnit()==null);
        var texts=render("PURCHASE",items).stream().map(PdfLayoutProbe.Piece::text).toList();
        for(var row:fixture.path("expected").path("rows")) for(var field:java.util.List.of("grossWeight","netWeight","unitPrice","amount")) {
            String expected=row.path(field).asText();
            assertThat(texts).as(field+" "+expected).anyMatch(t -> t.contains(expected));
        }
        String total=fixture.path("expected").path("footer").get(1).asText();
        assertThat(texts).as("重量計 "+total).anyMatch(t -> t.contains(total));
    }
}
