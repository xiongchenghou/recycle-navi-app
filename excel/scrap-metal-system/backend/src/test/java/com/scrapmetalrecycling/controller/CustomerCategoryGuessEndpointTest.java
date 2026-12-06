package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.service.CustomerHistoryService;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.service.CustomerPhotoThumbService;
import com.scrapmetalrecycling.service.CustomerService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 開単の「個人／法人／その他」の既定（大王 2026-10-14）。新しいお客様は主档が無いので、名前だけを
 * 後端の唯一の判定 {@code CustomerCategoryResolver} に掛ける。主档にも DB にも触らない。
 */
@DisplayName("GET /customers/category-guess: 名前だけで区分を推定し、何も保存しない")
class CustomerCategoryGuessEndpointTest {

    private CustomerService customerService;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        customerService = mock(CustomerService.class);
        mvc = MockMvcBuilders.standaloneSetup(new CustomerController(customerService, mock(CustomerMergeService.class),
                mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class)))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    @DisplayName("法人格の表記がある名前 → CORPORATE・確か")
    void corporateMark() throws Exception {
        mvc.perform(get("/customers/category-guess").param("name", "三好実業（合）"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.category").value("CORPORATE"))
                .andExpect(jsonPath("$.certain").value(true));
        verifyNoInteractions(customerService);
    }

    @Test
    @DisplayName("法人格の表記が無い名前・空の名前 → INDIVIDUAL（消去法）")
    void plainOrEmpty() throws Exception {
        mvc.perform(get("/customers/category-guess").param("name", "山田太郎"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.category").value("INDIVIDUAL"))
                .andExpect(jsonPath("$.certain").value(false));
        mvc.perform(get("/customers/category-guess"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.category").value("INDIVIDUAL"));
    }
}
