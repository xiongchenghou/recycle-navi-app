package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.SaleDeductionTendencyService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 売鉄 G（裁定 282〔仮番〕）: 品名は同じ名前の引数を 1 つずつ（products=a&amp;products=b）で受け、字の中の区切りで割らない。
 * Spring は {@code @RequestParam List<String>} に値が 1 つだけ来ると半角カンマで割るので、「銅線,被覆」1 品が 2 品になっていた。
 */
class SaleDeductionTendencyControllerTest {

    @SuppressWarnings("unchecked")
    private List<String> productsSent(String... products) throws Exception {
        SaleDeductionTendencyService service = mock(SaleDeductionTendencyService.class);
        when(service.tendency(any(), any(), any(), any()))
                .thenReturn(new SaleDeductionTendencyService.Result(true, List.of(), 0, 0));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new SaleDeductionTendencyController(service)).build();
        var req = get("/sales-records/inspection/deduction-tendency").param("customerId", "7").param("before", "2026-11-14");
        if (products.length > 0) req.param("products", products);
        mvc.perform(req).andExpect(status().isOk());
        ArgumentCaptor<List<String>> cap = ArgumentCaptor.forClass(List.class);
        verify(service).tendency(eq(7L), any(), eq(LocalDate.of(2026, 11, 14)), cap.capture());
        return cap.getValue();
    }

    @Test
    @DisplayName("半角カンマを含む品名 1 つは 1 品のまま（2 品に割らない）")
    void singleProductWithAsciiCommaStaysOne() throws Exception {
        assertThat(productsSent("架空銅線,被覆")).containsExactly("架空銅線,被覆");
    }

    @Test
    @DisplayName("複数の品名は送った数・送った字のまま（カンマ入りが混ざっても）")
    void severalProductsKeepTheirOwnCommas() throws Exception {
        assertThat(productsSent("架空銅線,被覆", "架空鉄くず")).containsExactly("架空銅線,被覆", "架空鉄くず");
    }

    @Test
    @DisplayName("全角カンマ・読点も割らない")
    void fullWidthCommaAndIdeographicCommaStayOne() throws Exception {
        assertThat(productsSent("架空銅線，被覆")).containsExactly("架空銅線，被覆");
        assertThat(productsSent("架空銅線、被覆")).containsExactly("架空銅線、被覆");
    }

    @Test
    @DisplayName("品名を送らなければ空")
    void noProductsIsEmpty() throws Exception {
        assertThat(productsSent()).isEmpty();
    }
}
