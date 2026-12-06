package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CollectionLogDTO;
import com.scrapmetalrecycling.entity.CollectionLog;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.*;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

/**
 * 督促記録（画面内催収ワークベンチ、F8-C の督促タブ復元）。
 *
 * <p>守るもの: ①method は白名単（DB に CHECK が無いので Service 層が唯一の門）
 * ②統合済み顧客への記録は統合先に付く（入金側 Fix10 と同じ事故形態の防止）
 * ③操作者は JWT 優先（なりすまし防止）。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("PaymentService: 督促記録")
class PaymentServiceCollectionLogTest {

    @Mock private PaymentMapper paymentMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentService shipmentService;
    @Mock private CollectionLogMapper collectionLogMapper;
    @Mock private InvoiceService invoiceService;
    @Mock private CustomerMapper customerMapper;

    @InjectMocks private PaymentService paymentService;

    private Customer customer(Long id, String name, Long mergedInto) {
        return Customer.builder().id(id).name(name).mergedIntoCustomerId(mergedInto).build();
    }

    private CollectionLogDTO dto(Long customerId, String method) {
        return CollectionLogDTO.builder()
                .customerId(customerId).method(method)
                .content("入金予定の確認").build();
    }

    @Test
    @DisplayName("顧客未指定は受け付けない")
    void requiresCustomer() {
        assertThatThrownBy(() -> paymentService.addCollectionLog(dto(null, "PHONE"), "大王"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("顧客");
        verify(collectionLogMapper, never()).insert(any(CollectionLog.class));
    }

    @Test
    @DisplayName("督促方法は白名単外を拒否（DB に CHECK が無いので Service 層が唯一の門）")
    void rejectsUnknownMethod() {
        assertThatThrownBy(() -> paymentService.addCollectionLog(dto(1L, "SMOKE_SIGNAL"), "大王"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("督促方法");
        assertThatThrownBy(() -> paymentService.addCollectionLog(dto(1L, null), "大王"))
                .isInstanceOf(IllegalArgumentException.class);
        verify(collectionLogMapper, never()).insert(any(CollectionLog.class));
    }

    @Test
    @DisplayName("操作者は JWT が body より優先される（なりすまし防止）")
    void tokenOperatorWins() {
        when(customerMapper.selectById(1L)).thenReturn(customer(1L, "北村金属", null));
        CollectionLogDTO in = dto(1L, "PHONE");
        in.setOperatorName("他人のなまえ");

        paymentService.addCollectionLog(in, "大王");

        verify(collectionLogMapper).insert(argThat((CollectionLog l) ->
                "大王".equals(l.getOperatorName())));
    }

    @Test
    @DisplayName("統合済み顧客IDで記録しても統合先に付く（買主別一覧から消える事故の防止）")
    void resolvesMergedCustomer() {
        when(customerMapper.selectById(99L)).thenReturn(customer(99L, "富山繁", 1L));
        when(customerMapper.selectById(1L)).thenReturn(customer(1L, "富山繫", null));

        paymentService.addCollectionLog(dto(99L, "VISIT"), "大王");

        verify(collectionLogMapper).insert(argThat((CollectionLog l) ->
                l.getCustomerId().equals(1L)));
    }

    @Test
    @DisplayName("実施日を省略したら今日になる")
    void defaultsActionDateToToday() {
        when(customerMapper.selectById(1L)).thenReturn(customer(1L, "北村金属", null));

        paymentService.addCollectionLog(dto(1L, "EMAIL"), "大王");

        verify(collectionLogMapper).insert(argThat((CollectionLog l) ->
                LocalDate.now().equals(l.getActionDate())));
    }

    @Test
    @DisplayName("最新督促一覧は Mapper の結果を DTO にそのまま写す（顧客につき1行）")
    void latestLogsPassthrough() {
        when(collectionLogMapper.findLatestPerCustomer()).thenReturn(List.of(
                CollectionLog.builder().id(1L).customerId(1L).method("PHONE")
                        .actionDate(LocalDate.of(2026, 8, 7))
                        .nextAction("2026-08-15 に再連絡")
                        .createdAt(LocalDateTime.now()).build(),
                CollectionLog.builder().id(2L).customerId(2L).method("EMAIL")
                        .actionDate(LocalDate.of(2026, 8, 6))
                        .createdAt(LocalDateTime.now()).build()));

        List<CollectionLogDTO> out = paymentService.getLatestCollectionLogs();

        assertThat(out).hasSize(2);
        assertThat(out.get(0).getCustomerId()).isEqualTo(1L);
        assertThat(out.get(0).getNextAction()).contains("2026-08-15");
        assertThat(out.get(1).getMethod()).isEqualTo("EMAIL");
    }
}
