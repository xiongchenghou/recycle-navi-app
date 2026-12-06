package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.itextpdf.kernel.pdf.*;
import org.junit.jupiter.api.Test;
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.List;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class SlipPrintGroupPdfTest {
    @Test void combinesRealTestPdfAllPagesAndChoosesReprintPerSheet() throws Exception {
        SlipPrintService prints=mock(SlipPrintService.class,CALLS_REAL_METHODS);
        SlipContinuationService continuation=mock(SlipContinuationService.class);
        when(continuation.groupOf(2)).thenReturn(new SlipContinuationService.Group(1,List.of(
                new SlipContinuationService.GroupSlip(1,100001,1,5,BigDecimal.TEN,"PRINTED"),
                new SlipContinuationService.GroupSlip(2,100002,2,3,BigDecimal.TEN,"SAVED")),BigDecimal.valueOf(20)));
        PdfService pdf=new PdfService(null,null);
        for(long id:List.of(1L,2L)) {
            SlipPrintDTO data=SlipPrintDTO.builder().slipNo(100000+(int)id).isTest(true).slipType("PURCHASE")
                    .transactionDate(LocalDateTime.of(2026,9,28,12,0)).customerName("架空 印刷テスト").operatorName("テスト係員")
                    .plateNo("9999").sheetNo((int)id).sheetCount(2).continuationOfSlipNo(id==2?100001:null)
                    .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(1).productName("テスト銅")
                            .netWeight(BigDecimal.TEN).grossWeight(BigDecimal.TEN).unitPrice(BigDecimal.TEN).amount(BigDecimal.valueOf(100)).build()))
                    .totalNetWeight(BigDecimal.TEN).totalAmount(BigDecimal.valueOf(100)).taxAmount(BigDecimal.valueOf(9)).build();
            byte[] bytes=pdf.buildPdf(data,CompanySettings.builder().companyName("架空商事").build());
            doReturn(bytes).when(prints).renderPrintPdf(id,id==1,"テスト");
        }
        var result=prints.renderPrintGroupPdf(2L,true,"テスト",continuation);
        assertThat(result.slipIds()).containsExactly(1L,2L);
        try(var document=new PdfDocument(new PdfReader(new ByteArrayInputStream(result.pdf())))) {
            assertThat(document.getNumberOfPages()).isEqualTo(2);
            for(int i=1;i<=2;i++) {
                assertThat(document.getPage(i).getPageSize().getWidth()).isBetween(595f,596f);
                assertThat(com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor.getTextFromPage(document.getPage(i))).contains("テスト");
            }
        }
        verify(prints).renderPrintPdf(1L,true,"テスト");verify(prints).renderPrintPdf(2L,false,"テスト");
        String output=System.getProperty("slip.agent.test.pdf");
        if(output!=null) Files.write(Path.of(output),result.pdf());
    }
    @Test void emptyGroupRetainsExistingSingleSlipGuard() {
        SlipPrintService prints=mock(SlipPrintService.class,CALLS_REAL_METHODS);SlipContinuationService continuation=mock(SlipContinuationService.class);
        when(continuation.groupOf(1)).thenReturn(new SlipContinuationService.Group(1,List.of(),BigDecimal.ZERO));
        doThrow(new IllegalStateException("void slip")).when(prints).renderPrintPdf(1L,false,"テスト");
        assertThatThrownBy(()->prints.renderPrintGroupPdf(1L,false,"テスト",continuation)).hasMessage("void slip");
    }
}
