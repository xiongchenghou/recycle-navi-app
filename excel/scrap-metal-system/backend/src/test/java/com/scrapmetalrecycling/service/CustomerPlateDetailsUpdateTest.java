package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.dto.CustomerPlateDetailsUpdateRequest;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class CustomerPlateDetailsUpdateTest {

    @Mock CustomerMapper customerMapper;
    @Mock SlipMapper slipMapper;
    @Mock CustomerFormerIdentityMapper formerIdentityMapper;
    @Mock CustomerHistoryMapper customerHistoryMapper;
    @Mock JdbcTemplate jdbcTemplate;
    @InjectMocks CustomerService customerService;

    private Customer customer;

    @BeforeEach
    void setUp() {
        customer = Customer.builder()
                .id(7L).name("確認先").plateNo("1234")
                .region("相模").plateRegion("相模").plateClass("300").plateKana("さ")
                .build();
        when(customerMapper.selectByIdForUpdate(7L)).thenReturn(customer);
    }

    @Test
    void updatesOnlyTheSubmittedPart() {
        var request = baseRequest();
        request.setPlateClass("3A");

        var result = customerService.updatePlateDetails(7L, request);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<UpdateWrapper<Customer>> captor = ArgumentCaptor.forClass(UpdateWrapper.class);
        verify(customerMapper).update(isNull(), captor.capture());
        String sqlSet = captor.getValue().getSqlSet();
        assertThat(sqlSet).contains("plate_class").doesNotContain("plate_kana", "plate_region");
        assertThat(result.getPlateClass()).isEqualTo("3A");
        assertThat(result.getPlateKana()).isEqualTo("さ");
    }

    @Test
    void permitsClearingOnePartWithoutClearingTheOthers() {
        var request = baseRequest();
        request.setPlateKana("");

        var result = customerService.updatePlateDetails(7L, request);

        assertThat(result.getPlateKana()).isEmpty();
        assertThat(result.getPlateRegion()).isEqualTo("相模");
        assertThat(result.getPlateClass()).isEqualTo("300");
        verify(customerMapper).update(isNull(), any(UpdateWrapper.class));
    }

    @Test
    void rejectsAStaleEditorAndReturnsTheCurrentCustomer() {
        var request = baseRequest();
        request.setExpectedPlateClass("500");
        request.setPlateKana("す");

        assertThatThrownBy(() -> customerService.updatePlateDetails(7L, request))
                .isInstanceOfSatisfying(CustomerService.CustomerPlateConflictException.class,
                        error -> assertThat(error.getCurrent().getPlateClass()).isEqualTo("300"));
        verify(customerMapper, never()).update(isNull(), any(UpdateWrapper.class));
    }

    @Test
    void rejectsInvalidCustomClassBeforeWriting() {
        var request = baseRequest();
        request.setPlateClass("3B0");

        assertThatThrownBy(() -> customerService.updatePlateDetails(7L, request))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("分類番号");
        verify(customerMapper, never()).update(isNull(), any(UpdateWrapper.class));
    }

    /** 🔴 日本の車牌は お・し・へ・ん を使わない（総指揮 0・2026-09-26）。新しく書く「へ」は断る */
    @Test
    void rejectsNewHeKana() {
        var request = baseRequest();
        request.setPlateKana("へ");

        assertThatThrownBy(() -> customerService.updatePlateDetails(7L, request))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ひらがな");
        verify(customerMapper, never()).update(isNull(), any(UpdateWrapper.class));
    }

    /**
     * 既に「へ」を持っている顧客（本番は 2026-09-26 時点で 0 行）でも、地名だけ直す保存は通す ——
     * 断るのは<b>新しく書く</b>値だけ。読み取り・表示・他の項目の保存を今回の変更で壊さない。
     */
    @Test
    void keepsLegacyHeKanaWhenOtherPartsChange() {
        customer.setPlateKana("へ");
        var request = baseRequest();
        request.setExpectedPlateKana("へ");
        request.setPlateKana("へ");
        request.setPlateRegion("湘南");

        var result = customerService.updatePlateDetails(7L, request);

        assertThat(result.getPlateRegion()).isEqualTo("湘南");
        assertThat(result.getPlateKana()).isEqualTo("へ");
    }

    @Test
    void sendsNoUpdateWhenNoPartChanged() {
        var result = customerService.updatePlateDetails(7L, baseRequest());

        assertThat(result.getPlateRegion()).isEqualTo("相模");
        verify(customerMapper, never()).update(isNull(), any(UpdateWrapper.class));
    }

    private CustomerPlateDetailsUpdateRequest baseRequest() {
        var request = new CustomerPlateDetailsUpdateRequest();
        request.setExpectedPlateRegion("相模");
        request.setExpectedPlateClass("300");
        request.setExpectedPlateKana("さ");
        return request;
    }
}
