package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerIdThumbDTO;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerHistoryService;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.service.CustomerPhotoThumbService;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.SlipIdEvidenceService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Set;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 顧客管理の一覧の証明書の小図の端点（{@code GET /customers/id-thumbs}・V194）。
 *
 * <p>守っている約束: リテラルの {@code /customers/id-thumbs} が {@code /customers/{id}} に食われない／
 * {@code Cache-Control: no-store}／顧客 id 以外・100 件超は 400。</p>
 */
@DisplayName("CustomerController: /customers/id-thumbs の経路・no-store・400")
class CustomerIdThumbsEndpointTest {

    static final CurrentActor ACTOR = new CurrentActor(3L, "op", "係員", "OPERATOR", Set.of());

    SlipIdEvidenceService service;
    CustomerService customers;
    MockMvc mvc;

    @BeforeEach
    void setUp() {
        service = mock(SlipIdEvidenceService.class);
        customers = mock(CustomerService.class);
        CurrentActorService actors = mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenReturn(ACTOR);
        CustomerController controller = new CustomerController(customers, mock(CustomerMergeService.class),
                mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class));
        ReflectionTestUtils.setField(controller, "slipIdEvidenceService", service);
        ReflectionTestUtils.setField(controller, "currentActorService", actors);
        mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    @DisplayName("🔴 /customers/id-thumbs は小図の端点へ届き（/customers/{id} に食われない）、no-store で返る")
    void literalPathWinsAndNoStore() throws Exception {
        when(service.customerThumbs(eq(List.of(5L, 7L)), eq(ACTOR))).thenReturn(List.of(new CustomerIdThumbDTO(
                5L, 50L, null, "運転免許証", null, "a".repeat(64), "image/jpeg", "AAAA", 160, 100)));
        mvc.perform(get("/customers/id-thumbs").param("ids", "5, 7"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$[0].customerId").value(5))
                .andExpect(jsonPath("$[0].documentId").value(50))
                .andExpect(jsonPath("$[0].thumbBase64").value("AAAA"));
        verify(service).customerThumbs(List.of(5L, 7L), ACTOR);
        verifyNoInteractions(customers);
    }

    @Test
    @DisplayName("数字でない id は 400（黙って捨てない）")
    void badIdIs400() throws Exception {
        mvc.perform(get("/customers/id-thumbs").param("ids", "1,abc"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }

    @Test
    @DisplayName("100 件超（サービスの IllegalArgumentException）は 400")
    void tooManyIs400() throws Exception {
        when(service.customerThumbs(any(), any())).thenThrow(new IllegalArgumentException("証明書の小図の一括取得は 100 件までです"));
        mvc.perform(get("/customers/id-thumbs").param("ids", "1"))
                .andExpect(status().isBadRequest());
    }
}
