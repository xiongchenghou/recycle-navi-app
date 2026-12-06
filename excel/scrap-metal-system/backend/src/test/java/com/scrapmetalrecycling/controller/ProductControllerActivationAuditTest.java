package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PriceChangeReportService;
import com.scrapmetalrecycling.service.ProductService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 外す／戻すの端点は、押した人の名前（監査名）を ProductService へ渡す（裁定 201 第 2 期 ⑥） */
@DisplayName("ProductController 外す／戻すは監査名を渡す")
class ProductControllerActivationAuditTest {

    @Test
    void deactivateAndActivatePassTheAuditName() {
        ProductService service = mock(ProductService.class);
        CurrentActorService actors = mock(CurrentActorService.class);
        MockHttpServletRequest req = new MockHttpServletRequest();
        when(actors.auditNameFor(req)).thenReturn("共用-1");
        ProductController controller = new ProductController(service, actors, mock(PriceChangeReportService.class));

        controller.deactivate(7L, req);
        controller.activate(8L, req);

        verify(service).deactivate(7L, "共用-1");
        verify(service).activate(8L, "共用-1");
    }
}
