package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.BatchPriceUpdateRequest;
import com.scrapmetalrecycling.dto.ProductDTO;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.ProductService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mock.web.MockHttpServletRequest;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 価格の審計身元がクライアントから詐称できないこと（契約 PPS-DEC-010）。
 *
 * <h2>直した穴</h2>
 * <p>{@code PUT /products/{id}}、{@code POST /products/{id}/confirm}、
 * {@code PUT /products/batch-move} は {@code ?operator=<名前>} を、
 * {@code PUT /products/batch-price} は body の {@code operatorName} を、
 * <b>JWT より優先して</b>価格履歴に書いていた。認証さえ通っていれば誰の名前でも名乗れた。</p>
 *
 * <p>互換のため引数は受け取り続ける（既存の前端が付けて送っても 400 にはしない）が、
 * 実際に書かれるのは {@code CurrentActorService} が JWT subject から引き直した名前だけ。
 * ここではその「受け取るが採用しない」を固定する。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("価格の審計身元: クライアントの名乗りは受け取っても採用しない")
class ProductActorAuditTest {

    private static final String FORGED = "他人の名前";
    private static final String REAL = "四本松 誠";

    @Mock
    private ProductService productService;

    @Mock
    private CurrentActorService currentActorService;

    private ProductController controller() {
        return new ProductController(productService, currentActorService,
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.PriceChangeReportService.class));
    }

    private MockHttpServletRequest authenticated() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute("operatorId", 1L);
        req.setAttribute("operatorName", "トークンに載っていた古い名前");
        when(currentActorService.auditNameFor(any())).thenReturn(REAL);
        return req;
    }

    @Test
    @DisplayName("PUT /products/{id}: ?operator= を送っても、書かれるのは JWT から引き直した名前")
    void updateIgnoresForgedOperatorParam() {
        MockHttpServletRequest req = authenticated();
        ProductDTO dto = ProductDTO.builder().unitPrice(new BigDecimal("120")).build();

        controller().update(9L, dto, FORGED, req);

        verify(productService).update(eq(9L), eq(dto), eq(REAL));
        verify(productService, never()).update(eq(9L), any(), eq(FORGED));
    }

    @Test
    @DisplayName("POST /products/{id}/confirm: 同じく ?operator= は採用しない")
    void confirmIgnoresForgedOperatorParam() {
        MockHttpServletRequest req = authenticated();
        ProductDTO patch = ProductDTO.builder().name("直した名前").build();

        controller().confirmAutoCreated(9L, patch, FORGED, req);

        verify(productService).confirmAutoCreated(eq(9L), eq(patch), eq(REAL));
        verify(productService, never()).confirmAutoCreated(eq(9L), any(), eq(FORGED));
    }

    @Test
    @DisplayName("PUT /products/batch-move: 同じく ?operator= は採用しない")
    void batchMoveIgnoresForgedOperatorParam() {
        MockHttpServletRequest req = authenticated();
        Map<String, Object> body = Map.of("productIds", List.of(1), "targetCategory", "銅類");

        controller().batchMoveCategory(body, FORGED, req);

        verify(productService).batchMoveCategory(any(), eq("銅類"), any(), eq(REAL));
    }

    @Test
    @DisplayName("PUT /products/batch-price: body の operatorName も採用しない")
    void batchPriceIgnoresForgedOperatorNameInBody() {
        MockHttpServletRequest req = authenticated();
        BatchPriceUpdateRequest request = new BatchPriceUpdateRequest();
        request.setAdjustmentType("FIXED");
        request.setAdjustmentValue(new BigDecimal("10"));
        request.setOperatorName(FORGED);          // 名乗り

        controller().batchUpdatePrices(request, req);

        verify(productService).batchUpdatePrices(eq(request), eq(REAL));
        verify(productService, never()).batchUpdatePrices(any(), eq(FORGED));
    }

    @Test
    @DisplayName("認証が無い開発環境では名無しで記録される（既存の挙動と同じ。捏造はされない）")
    void writesNullNameWhenNoActor() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        when(currentActorService.auditNameFor(any())).thenReturn(null);
        ProductDTO dto = ProductDTO.builder().unitPrice(new BigDecimal("120")).build();

        controller().update(9L, dto, FORGED, req);

        verify(productService).update(eq(9L), eq(dto), eq(null));
    }
}
