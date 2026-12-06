package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipPrintSnapshot;
import com.scrapmetalrecycling.mapper.PrintLogMapper;
import com.scrapmetalrecycling.mapper.PrintTaskMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipPrintSnapshotMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 旧スナップショット(slipType を持たない)の再印刷が、伝票本体から型を補完して
 * <b>売鉄でも「売上伝票」の顔で刷れる</b>ことの守衛。
 *
 * <p>2026-08-15 以前のスナップショットには slipType が無い。補完しないと、
 * 既存の売鉄42枚は再印刷のたびに「仕入伝票」の標題へ戻る。
 * スナップショット自体は書き換えない（保存物は不変）— 描画時にだけ足す。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("再印刷: 旧スナップショットへの slipType 補完")
class SlipPrintSaleBackfillTest {

    @Mock private SlipMapper slipMapper;
    @Mock private SlipService slipService;
    @Mock private CompanySettingsService companySettingsService;
    @Mock private PdfService pdfService;
    @Mock private SlipPrintSnapshotMapper snapshotMapper;
    @Mock private PrintLogMapper printLogMapper;
    @Mock private PrintTaskMapper printTaskMapper;
    @Spy  private ObjectMapper objectMapper = new ObjectMapper();
    @InjectMocks private SlipPrintService service;

    @Test
    @DisplayName("スナップショットに slipType が無ければ伝票から補完して SALE で描く")
    void backfillsSlipTypeFromSlip() {
        // 旧形式: slipType キー自体が無い JSON
        SlipPrintSnapshot snap = SlipPrintSnapshot.builder()
                .slipId(58713L).slipNo(90023).version(1)
                .snapshotJson("{\"slipNo\":90023,\"customerName\":\"東光金属\"}")
                .companySettingsJson("{\"companyName\":\"仁和商事株式会社\"}")
                .build();
        when(snapshotMapper.findLatestBySlipId(58713L)).thenReturn(snap);
        when(slipMapper.selectById(58713L)).thenReturn(
                Slip.builder().id(58713L).slipNo(90023).slipType("SALE").build());
        when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class)))
                .thenReturn(new byte[]{1});

        service.renderPrintPdf(58713L, true, "guard");

        ArgumentCaptor<SlipPrintDTO> cap = ArgumentCaptor.forClass(SlipPrintDTO.class);
        verify(pdfService).buildPdf(cap.capture(), any(CompanySettings.class));
        assertThat(cap.getValue().getSlipType())
                .as("補完が無いと売鉄の再印刷が「仕入伝票」の顔に戻る")
                .isEqualTo("SALE");
    }

    @Test
    @DisplayName("新形式(slipType あり)のスナップショットは DB を引かずそのまま使う")
    void newSnapshotNeedsNoLookup() {
        SlipPrintSnapshot snap = SlipPrintSnapshot.builder()
                .slipId(58713L).slipNo(90023).version(2)
                .snapshotJson("{\"slipNo\":90023,\"slipType\":\"SALE\"}")
                .companySettingsJson("{}")
                .build();
        when(snapshotMapper.findLatestBySlipId(58713L)).thenReturn(snap);
        when(pdfService.buildPdf(any(SlipPrintDTO.class), any(CompanySettings.class)))
                .thenReturn(new byte[]{1});

        service.renderPrintPdf(58713L, true, "guard");

        ArgumentCaptor<SlipPrintDTO> cap = ArgumentCaptor.forClass(SlipPrintDTO.class);
        verify(pdfService).buildPdf(cap.capture(), any(CompanySettings.class));
        assertThat(cap.getValue().getSlipType()).isEqualTo("SALE");
        verify(slipMapper, org.mockito.Mockito.never()).selectById(any());
    }
}
