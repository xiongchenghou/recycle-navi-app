package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.PayLaterRowDTO;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.InventoryTransaction;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 後日払い（裁定 82）で、変異を入れても緑のままだった所（11-18 注文線の変異 m24）。
 * 支払済みの一覧は 60 日・「PAID」でも通る・今日期日と期限切れを取り違えない・二重払いの文に払った日・
 * 無い伝票番号は見つからない・紙の印は予定日が無ければ出さない・販売と 0kg の行は入庫しない。
 */
class PayLaterServiceMutationTest {
    final PayLaterMapper mapper = mock(PayLaterMapper.class);
    final PayLaterService service = new PayLaterService(mapper, mock(CashManagementService.class));

    @Test
    void 支払済みの一覧は今日から60日前の0時より後を読む() {
        service.list("paid");
        ArgumentCaptor<LocalDateTime> since = ArgumentCaptor.forClass(LocalDateTime.class);
        verify(mapper).findPaidSince(since.capture());
        assertThat(since.getValue()).isEqualTo(LocalDate.now(JstBusinessDate.ZONE).minusDays(60).atStartOfDay());
        verify(mapper, never()).findOpen();
    }

    @Test
    void 大文字のPAIDでも支払済みの一覧() {
        service.list("PAID");
        verify(mapper).findPaidSince(any());
        verify(mapper, never()).findOpen();
    }

    @Test
    void 今日期日と期限切れを取り違えない() {
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        when(mapper.countDueOn(today)).thenReturn(1L);
        when(mapper.countOverdue(today)).thenReturn(2L);
        assertThat(service.summary()).isEqualTo(Map.of("dueToday", 1L, "overdue", 2L));
    }

    @Test
    void 二重払いの文には払った日と担当が出る() {
        PayLaterRowDTO row = new PayLaterRowDTO();
        row.setPaidAt(LocalDateTime.of(2026, 11, 5, 14, 0));
        row.setPaidBy("支払担当");
        assertThat(PayLaterService.paidMessage(row)).contains("11/5 支払済み").contains("担当 支払担当");
    }

    @Test
    void 無い伝票番号は見つからない() {
        assertThatThrownBy(() -> service.findBySlipNo(123456))
                .isInstanceOf(ResourceNotFoundException.class).hasMessageContaining("123456");
    }

    @Test
    void 紙の印は予定日が無ければ支払済みの日があっても出さない() {
        SlipPrintDTO data = SlipPrintDTO.builder().payLaterPaidAt(LocalDateTime.of(2026, 11, 5, 9, 0)).build();
        assertThat(PdfService.payLaterMark(data)).isNull();
        SlipPrintDTO both = SlipPrintDTO.builder().payLaterDueDate(LocalDate.of(2026, 11, 6))
                .payLaterPaidAt(LocalDateTime.of(2026, 11, 5, 9, 0)).build();
        assertThat(PdfService.payLaterMark(both)).isEqualTo("支払済 11/5");     // 対照
    }

    // ---- 印刷の日の入庫（InventoryService.syncPayLaterInbound） ----

    final InventoryTransactionMapper tx = mock(InventoryTransactionMapper.class);
    final SlipItemMapper items = mock(SlipItemMapper.class);
    final InventoryService inventory = new InventoryService(tx, mock(OutboundShipmentMapper.class),
            mock(OutboundShipmentItemMapper.class), mock(InventorySnapshotMapper.class),
            mock(InventorySnapshotItemMapper.class), mock(ProductMapper.class), items);

    static Slip printedPayLater(String type) {
        Slip s = new Slip();
        s.setId(88L);
        s.setSlipNo(100888);
        s.setPaymentMethod("PAY_LATER");
        s.setSlipType(type);
        s.setStatus("PRINTED");
        return s;
    }

    static SlipItem line(long id, String kg) {
        SlipItem i = new SlipItem();
        i.setId(id);
        i.setProductName("後日払い銅");
        i.setNetWeight(new BigDecimal(kg));
        return i;
    }

    @Test
    void 販売の伝票は後日払いでも印刷で入庫しない() {
        when(items.selectList(any())).thenReturn(List.of(line(1, "100")));
        inventory.syncPayLaterInbound(printedPayLater("SALE"));
        verify(tx, never()).insert(any(InventoryTransaction.class));
        verify(tx).deleteUnledgeredInboundBySlipId(88L);
    }

    @Test
    void 正味が0の行は入庫しない() {
        when(items.selectList(any())).thenReturn(List.of(line(1, "0"), line(2, "35.5")));
        inventory.syncPayLaterInbound(printedPayLater("PURCHASE"));
        ArgumentCaptor<InventoryTransaction> c = ArgumentCaptor.forClass(InventoryTransaction.class);
        verify(tx, times(1)).insert(c.capture());
        assertThat(c.getValue().getSlipItemId()).isEqualTo(2L);
        assertThat(c.getValue().getWeight()).isEqualByComparingTo("35.5");
    }
}
