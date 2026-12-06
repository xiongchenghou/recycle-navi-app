package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CustomerFormerIdentityDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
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
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

/**
 * 「この客の今」に「車号 12 → 15（2026-09-16 変更）」と書くための材料（草図 S7）。
 * 旧識別子は統合由来（source ≠ 本人）と本人の訂正（source = 本人）が同じ表に並ぶので、
 * 種別と「誰が」（customer_events）を付けて返す。閲覧は監査を書かない（REQ 21-4）。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("旧識別子の一覧: 種別（統合／本人の訂正）と誰がを付けて新しい順に返す")
class CustomerFormerIdentityListTest {

    @Mock private CustomerMapper customerMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private CustomerFormerIdentityMapper formerIdentityMapper;
    @Mock private CustomerHistoryMapper customerHistoryMapper;
    @Mock private JdbcTemplate jdbcTemplate;
    @InjectMocks private CustomerService customerService;

    private static final long ID = 4711L;

    @Test
    @DisplayName("本人の訂正は CHANGE + 誰が、統合由来は MERGE + 統合元 id")
    void listsWithKindAndActor() {
        Customer self = new Customer();
        self.setId(ID);
        when(customerMapper.selectById(ID)).thenReturn(self);
        when(formerIdentityMapper.findByCustomerId(ID)).thenReturn(List.of(
                CustomerFormerIdentity.builder().id(9931L).customerId(ID).sourceCustomerId(ID)
                        .formerName("（株）鈴木工業").formerPlateNo("12").formerRegion("多摩")
                        .createdAt(LocalDateTime.of(2026, 9, 16, 10, 42)).build(),
                CustomerFormerIdentity.builder().id(9001L).customerId(ID).sourceCustomerId(8123L)
                        .formerName("鈴木商店").formerPlateNo("8")
                        .createdAt(LocalDateTime.of(2026, 8, 3, 9, 0)).build()));
        when(jdbcTemplate.queryForList(anyString(), eq(ID))).thenReturn(List.of(
                Map.of("event_content", "{\"fields\":[\"plateNo\"],\"formerIdentityId\":9931}",
                        "operator_name", "makoto")));

        List<CustomerFormerIdentityDTO> rows = customerService.listFormerIdentities(ID);

        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).getId()).isEqualTo(9931L);
        assertThat(rows.get(0).getKind()).isEqualTo("CHANGE");
        assertThat(rows.get(0).getFormerPlateNo()).isEqualTo("12");
        assertThat(rows.get(0).getChangedAt()).isEqualTo(LocalDateTime.of(2026, 9, 16, 10, 42));
        assertThat(rows.get(0).getChangedBy()).isEqualTo("makoto");
        assertThat(rows.get(1).getKind()).isEqualTo("MERGE");
        assertThat(rows.get(1).getSourceCustomerId()).isEqualTo(8123L);
        assertThat(rows.get(1).getChangedBy()).isNull();
    }

    @Test
    @DisplayName("居ない顧客は 404")
    void unknownCustomerIsNotFound() {
        when(customerMapper.selectById(1L)).thenReturn(null);

        assertThatThrownBy(() -> customerService.listFormerIdentities(1L))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("旧識別子が無ければ空（事件表は引かない）")
    void emptyWhenNoHistory() {
        Customer self = new Customer();
        self.setId(ID);
        when(customerMapper.selectById(ID)).thenReturn(self);
        when(formerIdentityMapper.findByCustomerId(ID)).thenReturn(List.of());

        assertThat(customerService.listFormerIdentities(ID)).isEmpty();
    }
}
