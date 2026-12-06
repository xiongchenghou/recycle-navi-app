package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.SaleTaxNoticeService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** 「分かった、直す」の入口の形（前端 {@code salesInspectionApi.taxAck} と対）。書き方は {@code SaleTaxNoticeIntegrationTest} */
@ExtendWith(MockitoExtension.class)
@DisplayName("売鉄記録・税理士資料の後に直す確認の入口の形")
class SalesInspectionTaxAckContractTest {

    @Mock SaleTaxNoticeService taxNoticeService;
    @Mock CurrentActorService currentActorService;
    @InjectMocks SalesInspectionController controller;

    @Test
    @DisplayName("書いた枚数を返す。「誰が」は画面の申告ではなくログインから引く")
    void returnsCountAndTakesActorFromLogin() {
        HttpServletRequest http = mock(HttpServletRequest.class);
        when(currentActorService.auditNameFor(http)).thenReturn("admin1");
        when(taxNoticeService.ack(List.of(11L, 12L), "admin1")).thenReturn(2);

        assertThat(controller.taxAck(new SalesInspectionController.TaxAckBody(List.of(11L, 12L)), http).getBody())
                .isEqualTo(Map.of("acked", 2));
    }

    @Test
    @DisplayName("本文なしは 400 相当（サービスへ行かない）")
    void missingBodyIsBadRequest() {
        assertThatThrownBy(() -> controller.taxAck(null, mock(HttpServletRequest.class)))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(taxNoticeService);
    }
}
