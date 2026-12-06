package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/** 顧客の物理削除に連れて開単軌跡を消す。🔴 軌跡の掃除が壊れても顧客の削除は止まらない（宁可記錯，不能挡營業） */
@DisplayName("顧客削除: 開単軌跡の掃除は最善努力（失敗しても削除は続行）")
class CustomerServiceDeleteTraceTest {

    private final CustomerMapper customers = mock(CustomerMapper.class);
    private final PcTraceService trace = mock(PcTraceService.class);
    private final CustomerService service = new CustomerService(customers, mock(SlipMapper.class),
            mock(CustomerFormerIdentityMapper.class), mock(CustomerHistoryMapper.class), mock(JdbcTemplate.class));

    @Test
    @DisplayName("顧客を消した後に、その顧客の軌跡を消す")
    void purgesAfterDelete() {
        ReflectionTestUtils.setField(service, "pcTraceService", trace);
        service.delete(5L, null);
        var order = inOrder(customers, trace);
        order.verify(customers).deleteById(5L);
        order.verify(trace).purgeForCustomer(5L);
    }

    @Test
    @DisplayName("掃除が例外を投げても顧客の削除は成功する")
    void purgeFailureDoesNotBlockDelete() {
        ReflectionTestUtils.setField(service, "pcTraceService", trace);
        doThrow(new IllegalStateException("db down")).when(trace).purgeForCustomer(5L);
        assertThatCode(() -> service.delete(5L, null)).doesNotThrowAnyException();
        verify(customers).deleteById(5L);
    }

    @Test
    @DisplayName("削除そのものが失敗したら軌跡は消さない")
    void noPurgeWhenDeleteFails() {
        ReflectionTestUtils.setField(service, "pcTraceService", trace);
        doThrow(new IllegalStateException("fk")).when(customers).deleteById(5L);
        assertThatCode(() -> service.delete(5L, null)).isInstanceOf(IllegalStateException.class);
        verify(trace, never()).purgeForCustomer(5L);
    }

    @Test
    @DisplayName("掃除の部品が無い構成（手で組んだ試験）でも削除は動く")
    void worksWithoutTraceService() {
        assertThatCode(() -> service.delete(5L, null)).doesNotThrowAnyException();
        verify(customers).deleteById(5L);
    }
}
