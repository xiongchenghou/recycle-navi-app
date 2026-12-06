package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PriceCenterMappingService;
import com.scrapmetalrecycling.service.PriceCenterService;
import com.scrapmetalrecycling.service.PriceCenterStateRepository;
import com.scrapmetalrecycling.service.PriceCenterSyncDispatcher;
import com.scrapmetalrecycling.service.ProductPriceRelationService;
import com.scrapmetalrecycling.service.ProductService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.Optional;
import java.util.Set;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("PATCH /price-center/items/{productId}: HTTP 稳定验证错误")
class PriceCenterHttpValidationTest {
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        CurrentActorService actors = Mockito.mock(CurrentActorService.class);
        Mockito.when(actors.resolve(Mockito.any())).thenReturn(Optional.of(
                new CurrentActor(7L, "operator-7", "真实员工", "OPERATOR", Set.of())));
        PriceCenterService service = new PriceCenterService(Mockito.mock(JdbcTemplate.class),
                Mockito.mock(ProductService.class), Mockito.mock(PriceCenterMappingService.class),
                Mockito.mock(PriceCenterStateRepository.class), Mockito.mock(PriceCenterSyncDispatcher.class));
        mvc = MockMvcBuilders.standaloneSetup(new PriceCenterController(actors, service,
                        Mockito.mock(ProductPriceRelationService.class),
                        Mockito.mock(com.scrapmetalrecycling.service.ProductWebsiteImageService.class)))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    @DisplayName("空 body 返回 400 INVALID_PRICE，不进入 NPE 500")
    void nullBodyReturnsStable400() throws Exception {
        mvc.perform(patch("/price-center/items/9").contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_PRICE"));
    }

    @Test
    @DisplayName("缺 websitePublicActive 返回 400 WEBSITE_FLAG_REQUIRED")
    void missingWebsiteFlagReturnsStable400() throws Exception {
        mvc.perform(patch("/price-center/items/9").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"price\":43}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("WEBSITE_FLAG_REQUIRED"));
    }

    @Test
    @DisplayName("上界+1与极大科学计数 JSON 都返回稳定 400 INVALID_PRICE")
    void oversizedJsonNumbersReturnStable400() throws Exception {
        for (String price : new String[]{"100000000", "1e100000"}) {
            mvc.perform(patch("/price-center/items/9").contentType(MediaType.APPLICATION_JSON)
                            .content("{\"price\":" + price + ",\"websitePublicActive\":true}"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_PRICE"));
        }
    }
}
