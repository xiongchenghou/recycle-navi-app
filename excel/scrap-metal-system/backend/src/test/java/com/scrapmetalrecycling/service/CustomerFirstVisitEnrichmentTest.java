package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.PurchasePayableMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.when;

/**
 * 「初回」の印は SQL の first_visit をそのまま運ぶ（N回目の seq===1 で判定しない・#1008）。
 * 伝票一覧と出納帳の 2 か所の後置充填が、それぞれ first_visit を DTO へ写すことを釘で止める
 * （A 査読: setter を消しても他の試験が全部緑だった）。seq と first_visit が食い違う行で確かめる。
 */
class CustomerFirstVisitEnrichmentTest {

    private static Map<String, Object> seqRow(long id, int seq, boolean firstVisit) {
        Map<String, Object> m = new HashMap<>();
        m.put("id", id);
        m.put("seq", seq);
        m.put("first_visit", firstVisit);
        return m;
    }

    @ExtendWith(MockitoExtension.class)
    @MockitoSettings(strictness = Strictness.LENIENT)
    @org.junit.jupiter.api.Nested
    class SlipList {
        @Mock private SlipMapper slipMapper;
        @InjectMocks private SlipService slipService;

        @Test
        @DisplayName("伝票一覧: seq は 1 でも first_visit=false なら初回にしない（9 月建档の老客）")
        void slipListCarriesFirstVisit() {
            SlipDTO oldCustomer = new SlipDTO();
            oldCustomer.setId(10L);
            oldCustomer.setCustomerId(7L);
            oldCustomer.setTransactionDate(LocalDateTime.of(2026, 10, 20, 10, 0));
            SlipDTO newCustomer = new SlipDTO();
            newCustomer.setId(11L);
            newCustomer.setCustomerId(8L);
            newCustomer.setTransactionDate(LocalDateTime.of(2026, 10, 20, 11, 0));
            when(slipMapper.findDaySequences(anyList())).thenReturn(List.of());
            when(slipMapper.findCustomerSequences(anyList()))
                    .thenReturn(List.of(seqRow(10L, 1, false), seqRow(11L, 1, true)));

            ReflectionTestUtils.invokeMethod(slipService, "enrichSequences", List.of(oldCustomer, newCustomer));

            assertThat(oldCustomer.getCustomerSeq()).isEqualTo(1);
            assertThat(oldCustomer.getCustomerFirstVisit()).isFalse();
            assertThat(newCustomer.getCustomerFirstVisit()).isTrue();
        }
    }

    @ExtendWith(MockitoExtension.class)
    @MockitoSettings(strictness = Strictness.LENIENT)
    @org.junit.jupiter.api.Nested
    class CashLedger {
        @Mock private CashLedgerEntryMapper ledgerMapper;
        @Mock private SlipMapper slipMapper;
        @Mock private SlipItemMapper slipItemMapper;
        @Mock private PurchasePayableMapper purchasePayableMapper;
        @InjectMocks private CashManagementService cashManagementService;

        @Test
        @DisplayName("出納帳: seq は 1 でも first_visit=false なら初回にしない（9 月建档の老客）")
        void ledgerCarriesFirstVisit() {
            LocalDate day = LocalDate.of(2026, 10, 20);
            CashLedgerEntry oldRow = new CashLedgerEntry();
            oldRow.setSlipId(10L);
            CashLedgerEntry newRow = new CashLedgerEntry();
            newRow.setSlipId(11L);
            Slip s10 = new Slip();
            s10.setId(10L);
            s10.setCustomerId(7L);
            s10.setTransactionDate(day.atTime(10, 0));
            Slip s11 = new Slip();
            s11.setId(11L);
            s11.setCustomerId(8L);
            s11.setTransactionDate(day.atTime(11, 0));
            when(ledgerMapper.findByDate(day)).thenReturn(List.of(oldRow, newRow));
            when(slipMapper.selectBatchIds(any())).thenReturn(List.of(s10, s11));
            when(slipMapper.findDaySequences(anyList())).thenReturn(List.of());
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of());
            when(purchasePayableMapper.findBySlipIds(anyList())).thenReturn(List.of());
            when(slipMapper.findCustomerSequences(anyList()))
                    .thenReturn(List.of(seqRow(10L, 1, false), seqRow(11L, 1, true)));

            List<CashLedgerEntry> rows = cashManagementService.getLedgerEntries(day);

            assertThat(rows.get(0).getCustomerSeq()).isEqualTo(1);
            assertThat(rows.get(0).getCustomerFirstVisit()).isFalse();
            assertThat(rows.get(1).getCustomerFirstVisit()).isTrue();
        }
    }
}
