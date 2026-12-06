package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.SlipCorrectionSlackCard;
import com.scrapmetalrecycling.util.SlipSlackCard;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mail.javamail.JavaMailSender;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Slack の伝票カード（裁定 98/99/102）で、変異を入れても緑のままだった所（11-18 注文線の変異 m25）。
 * 記入済みもカードを出す・日の境は取引日・先週同曜は同じ区分・取れない値は 0 にしない・±0%・合計だけ変わっても訂正。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class NotificationServiceSlipCardMutationTest {
    @Mock JavaMailSender defaultMailSender;
    @Mock SlipMapper slipMapper;
    @Mock CustomerMapper customerMapper;
    @Mock NotificationSettingsService notificationSettingsService;
    @Mock CompanySettingsService companySettingsService;
    @Mock NotificationDeliveryLedgerService deliveryLedger;
    @InjectMocks NotificationService service;

    private static SlipDTO slip(String type, LocalDateTime tx, LocalDateTime printed) {
        SlipDTO s = new SlipDTO();
        s.setId(42L);
        s.setSlipNo(101523);
        s.setSlipType(type);
        s.setTotalAmount(new BigDecimal("12000"));
        s.setTransactionDate(tx);
        s.setPrintedAt(printed);
        s.setStatus("PRINTED");
        return s;
    }

    @Test
    void 記入済みの伝票もカードを出す() {
        SlipDTO s = slip("PURCHASE", LocalDateTime.of(2026, 10, 18, 14, 30), null);
        s.setStatus("LEDGER_CONFIRMED");
        assertThat(NotificationService.isPrintedForCard(s)).isTrue();
        s.setStatus("SAVED");
        assertThat(NotificationService.isPrintedForCard(s)).isFalse();     // 対照
    }

    @Test
    void 翌日に刷った伝票でも本日の境は取引日で切る() {
        SlipDTO s = slip("PURCHASE", LocalDateTime.of(2026, 10, 18, 17, 0), LocalDateTime.of(2026, 10, 19, 9, 0));
        service.slipCardContext(s);
        verify(slipMapper).notifyDayProgress(eq("PURCHASE"), eq(LocalDateTime.of(2026, 10, 18, 0, 0)),
                eq(LocalDateTime.of(2026, 10, 19, 0, 0)), eq(LocalDateTime.of(2026, 10, 19, 9, 0)), eq(42L));
    }

    @Test
    void 販売カードの先週同曜は販売だけで数える() {
        SlipDTO s = slip("SALE", LocalDateTime.of(2026, 10, 18, 14, 30), LocalDateTime.of(2026, 10, 18, 14, 32));
        service.slipCardContext(s);
        verify(slipMapper).notifyDayProgress(eq("SALE"), eq(LocalDateTime.of(2026, 10, 11, 0, 0)),
                eq(LocalDateTime.of(2026, 10, 12, 0, 0)), any(), eq(-1L));
    }

    @Test
    void 件数が取れなければ0ではなく空() {
        Map<String, Object> row = new HashMap<>();
        row.put("cnt", null);
        row.put("amount", new BigDecimal("5000"));
        when(slipMapper.notifyDayProgress(anyString(), any(), any(), any(), anyLong())).thenReturn(row);
        SlipSlackCard.Context ctx = service.slipCardContext(slip("PURCHASE", LocalDateTime.of(2026, 10, 18, 14, 30), null));
        assertThat(ctx.dayCount()).isNull();
        assertThat(ctx.dayAmount()).isEqualByComparingTo("5000");     // 対照
    }

    @Test
    void 訂正カードの累計が取れなければ件数は空() {
        when(slipMapper.notifyDayProgress(anyString(), any(), any(), any(), anyLong())).thenReturn(null);
        SlipCorrectionSlackCard.Totals t = service.correctionTotals(slip("PURCHASE", LocalDateTime.of(2026, 10, 18, 14, 30), null));
        assertThat(t.dayCount()).isNull();
    }

    @Test
    void 明細が同じでも合計が変われば訂正として知らせる() {
        SlipDTO before = slip("PURCHASE", null, null), after = slip("PURCHASE", null, null);
        after.setTotalAmount(new BigDecimal("13000"));
        assertThat(SlipCorrectionSlackCard.amountOrItemsChanged(before, after)).isTrue();
        assertThat(SlipCorrectionSlackCard.amountOrItemsChanged(before, slip("PURCHASE", null, null))).isFalse();     // 対照
    }
}
