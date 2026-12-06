package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.when;

/**
 * {@code GET /cash/spent-rows} の各行に顧客 id を載せる（Codex P2・PR #1011）。
 *
 * <p>疑似同一取引の印はサーバが (日, 顧客 id) で付けるのに、行には顧客名しか無かったので、
 * 前端は名前で客をまとめるしかなく、同名の別人が 1 人に合流していた（印紙の回数が足され、客数も少なく出る）。
 * 既存の列は 1 つも変えない —— 足すだけ。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("spent-rows: 行に顧客 id を載せる（同名の別人を前端で見分けるため）")
class CashManagementSpentRowsTest {

    @Mock private CashControlService cashControlService;
    @Mock private CashSpentService spentService;
    @Mock private SlipItemMapper slipItemMapper;

    @InjectMocks private CashManagementService cashManagementService;

    private final LocalDate day = LocalDate.of(2026, 10, 21);

    private CashSpentService.Row row(long ledgerId, long slipId, String customerName, Long customerId) {
        BigDecimal a = new BigDecimal("1000");
        return new CashSpentService.Row(ledgerId, slipId, (int) slipId, customerName, "op", null, day,
                a, BigDecimal.ZERO, a, slipId, 1, a, customerId, false, 0, BigDecimal.ZERO);
    }

    @Test
    @DisplayName("同名の別人は別の customerId を持ち、未登録の客（顧客の無い伝票）は null。既存の列はそのまま")
    void rowsCarryCustomerId() {
        when(spentService.rows(day, day)).thenReturn(List.of(
                row(1, 101, "山田 太郎", 11L),
                row(2, 102, "山田 太郎", 12L),
                row(3, 103, "飛び込み", null)));
        when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(
                SlipItem.builder().slipId(101L).productName("銅線").build()));

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rows = (List<Map<String, Object>>) cashManagementService.spentRows(day).get("rows");

        assertThat(rows).hasSize(3);
        assertThat(rows.get(0).get("customerId")).isEqualTo(11L);
        assertThat(rows.get(1).get("customerId")).isEqualTo(12L);
        assertThat(rows.get(2).get("customerId")).isNull();
        // 足しただけ: 既存の列と名前は 1 つも消えていない
        assertThat(rows.get(0)).containsKeys("ledgerId", "slipId", "slipNo", "time", "customerName", "itemsSummary",
                "operatorName", "paymentMethod", "ledgerAmount", "stampDeduction", "amount", "bundle");
        assertThat(rows.get(0).get("customerName")).isEqualTo("山田 太郎");
        assertThat(rows.get(0).get("itemsSummary")).isEqualTo("銅線");
    }
}
