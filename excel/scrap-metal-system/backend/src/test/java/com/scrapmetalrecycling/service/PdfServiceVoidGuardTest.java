package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/**
 * PDF の入口は2つある。もう一方（{@code SlipPrintService.renderPrintPdf}）だけ塞いでも
 * <b>こちらから作廃伝票の紙が出る</b>ので、同じ門番を通していることをここで固定する。
 *
 * <p>{@code GET /slips/{id}/pdf} は前端から呼ばれていない（{@code slipApi.pdf} は宣言だけで
 * 参照ゼロ）が、端点は生きていて JWT だけで叩ける。<b>「画面に無い＝安全」ではない。</b></p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("PdfService 作廃ガード（もう一つのPDF入口）")
class PdfServiceVoidGuardTest {

    @Mock
    private SlipService slipService;

    @Mock
    private CompanySettingsService companySettingsService;

    private PdfService pdfService;

    @BeforeEach
    void setUp() {
        pdfService = new PdfService(slipService, companySettingsService);
    }

    @Test
    @DisplayName("作廃伝票は描画に入る前に止まる（生データすら読まない）")
    void testVoidSlipIsNotRendered() {
        doThrow(new IllegalStateException("伝票No.40100 は作廃済みのため印刷できません。"))
                .when(slipService).assertPrintable(1L);

        assertThatThrownBy(() -> pdfService.generateSlipPdf(1L))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("作廃");

        verify(slipService, never()).getPrintData(anyLong());
        verify(companySettingsService, never()).get();
    }
}
