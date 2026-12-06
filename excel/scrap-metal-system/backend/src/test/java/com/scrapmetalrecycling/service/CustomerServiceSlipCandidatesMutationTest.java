package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.dao.DataAccessResourceFailureException;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

/**
 * 変異検査（訂単線）で生き残った箇所: 開単の車号候補で証件画像の有無を読めないときは<b>隠さない</b>
 * （候補が出ないより、余計に出るほうが営業を止めない・裁定 107 の兜底）。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("CustomerService 開単の車号候補（変異検査の補強）")
class CustomerServiceSlipCandidatesMutationTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper formerIdentityMapper;
    @Mock private com.scrapmetalrecycling.mapper.CustomerHistoryMapper customerHistoryMapper;
    @Mock private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;
    @InjectMocks private CustomerService customerService;

    @Test
    @DisplayName("証件画像の有無を読めないときは、画像の無い個人も隠さずに候補へ出す")
    void keepsIndividualsWhenImageLookupFails() {
        Customer individual = Customer.builder().id(501L).name("読めない個人").plateNo("7860")
                .invoiceRegistrationStatus("UNVERIFIED").createdAt(LocalDateTime.now()).updatedAt(LocalDateTime.now()).build();
        when(customerMapper.findByExactPlateNo("7860")).thenReturn(List.of(individual));
        when(jdbcTemplate.queryForList(anyString(), eq(Long.class), any(Object[].class))).thenAnswer(inv -> {
            String sql = inv.getArgument(0);
            if (sql.contains("customer_id_documents")) throw new DataAccessResourceFailureException("db down");
            return List.of();
        });

        List<CustomerDTO> slip = customerService.searchSlipPlateCandidates("7860");

        assertThat(slip).extracting(CustomerDTO::getId).containsExactly(501L);
    }
}
