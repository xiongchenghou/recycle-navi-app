package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * 「実行」の記帳の段（SlipService.confirmLedgerEntry）が、記帳は成立したが買掛金が立たなかった警告を
 * 画面へ返すこと（2026-11-18・変異検査の穴埋め・機能は変えない）。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("confirmLedgerEntry — 買掛金が立たなかった警告を返す")
class SlipServiceLedgerWarningMutationGapsTest {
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
    @Mock private com.scrapmetalrecycling.mapper.SlipNoReservationMapper slipNoReservationMapper;
    @Mock private com.scrapmetalrecycling.mapper.PrintTaskMapper printTaskMapper;
    @Mock private ShipmentService shipmentService;
    @Mock private VbaWriteAuditService vbaWriteAuditService;
    @Mock private ReceivableEditGuard receivableEditGuard;

    @InjectMocks
    private SlipService slipService;

    @BeforeAll
    static void initMybatisLambdaCache() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
    }

    private static Slip slip() {
        return Slip.builder().id(7L).slipNo(40001)
                .transactionDate(LocalDateTime.of(2026, 11, 1, 10, 0))
                .customerName("通りすがり").totalAmount(new BigDecimal("300000"))
                .status("PRINTED").slipType("PURCHASE").paymentMethod("TRANSFER").build();
    }

    @Test
    @DisplayName("買掛金の警告があれば CREATED と一緒に warning で返す")
    void payableWarningIsReturned() {
        when(slipMapper.selectOne(any())).thenReturn(slip());
        when(cashManagementService.isSlipConfirmed(7L)).thenReturn(false);
        when(cashManagementService.confirmSlipToLedgerDetailed(7L)).thenReturn(
                new CashManagementService.LedgerConfirmOutcome(null, "顧客が未登録のため、買掛金は計上されていません"));

        Map<String, Object> result = slipService.confirmLedgerEntry(40001);

        assertThat(result.get("status")).isEqualTo("CREATED");
        assertThat((String) result.get("warning")).contains("買掛金は計上されていません");
    }

    @Test
    @DisplayName("警告が無ければ warning の鍵自体を置かない")
    void noWarningKeyWithoutWarning() {
        when(slipMapper.selectOne(any())).thenReturn(slip());
        when(cashManagementService.isSlipConfirmed(7L)).thenReturn(false);
        when(cashManagementService.confirmSlipToLedgerDetailed(7L)).thenReturn(
                new CashManagementService.LedgerConfirmOutcome(null, null));

        Map<String, Object> result = slipService.confirmLedgerEntry(40001);

        assertThat(result).doesNotContainKey("warning");
    }
}
