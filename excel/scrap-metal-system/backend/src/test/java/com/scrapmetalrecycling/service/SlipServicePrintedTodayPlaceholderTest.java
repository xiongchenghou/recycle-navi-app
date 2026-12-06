package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.mockito.ArgumentCaptor;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 外場タブの黄帯（#990 Codex P1）: 車番 {@code 0}（車で来ていない客・{@link com.scrapmetalrecycling.util.PlatePlaceholder}）は
 * 車番ではないので数えない。数えると車なしの客の今日の伝票が全部「同じ車」になり、関係ない外場の作業を閉じる口まで出る。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SlipService: 今日の印刷済み（黄帯）は車なしの 0 を数えない")
class SlipServicePrintedTodayPlaceholderTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;
    @Mock private SlipMapper slipMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ProductMapper productMapper;
    @Mock private NotificationService notificationService;
    @Mock private CustomerMapper customerMapper;
    @Mock private CashLedgerEntryMapper cashLedgerEntryMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private CashManagementService cashManagementService;
    @Mock private InventoryService inventoryService;
    @Mock private VbaSyncLogMapper vbaSyncLogMapper;
    @Mock private SlipNoReservationMapper slipNoReservationMapper;
    @Mock private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;

    @InjectMocks private SlipService slipService;

    @Test
    @DisplayName("🔴 0（前後の空白も）は引かずに空・空欄も空")
    void placeholderAndBlankReturnNothingWithoutQuerying() {
        assertThat(slipService.findPrintedTodayByPlate("0")).isEmpty();
        assertThat(slipService.findPrintedTodayByPlate(" 0 ")).isEmpty();
        assertThat(slipService.findPrintedTodayByPlate("")).isEmpty();
        assertThat(slipService.findPrintedTodayByPlate(null)).isEmpty();
        verify(slipMapper, never()).findPrintedByPlateBetween(anyString(), any(), any());
    }

    @Test
    @DisplayName("対照: 本物の車番は引く（0 を含む番号 10・1000 も）")
    void realPlatesAreQueried() {
        when(slipMapper.findPrintedByPlateBetween(anyString(), any(), any())).thenReturn(List.of());
        slipService.findPrintedTodayByPlate("10");
        slipService.findPrintedTodayByPlate("1000");
        verify(slipMapper).findPrintedByPlateBetween(eq("10"), any(), any());
        verify(slipMapper).findPrintedByPlateBetween(eq("1000"), any(), any());
    }

    @Test
    @DisplayName("🔴 「今日」は JST の業務日 0:00〜翌 0:00（昨日 23:59・明日 0:00 は入らない）")
    void todayIsTheJstBusinessDayExactly() {
        // 窓を 1 日広げても（昨日を含む・明日を含む）SQL の試験は呼び手の境で流すので赤くならない（#990 A 存活変異 b_dayfrom / b_dayto）。
        // ここで呼び手が渡す境そのものを固定する。日付をまたいだ瞬間に走ったら、もう一度だけ測り直す。
        when(slipMapper.findPrintedByPlateBetween(anyString(), any(), any())).thenReturn(List.of());
        ArgumentCaptor<LocalDateTime> from = ArgumentCaptor.forClass(LocalDateTime.class), to = ArgumentCaptor.forClass(LocalDateTime.class);
        LocalDate before, after;
        int calls = 0;
        do {
            before = LocalDate.now(JstBusinessDate.ZONE);
            slipService.findPrintedTodayByPlate("1234");
            calls++;
            after = LocalDate.now(JstBusinessDate.ZONE);
        } while (!before.equals(after) && calls < 2);
        verify(slipMapper, org.mockito.Mockito.times(calls)).findPrintedByPlateBetween(eq("1234"), from.capture(), to.capture());
        assertThat(from.getValue()).isEqualTo(after.atStartOfDay());
        assertThat(to.getValue()).isEqualTo(after.plusDays(1).atStartOfDay());
    }
}
