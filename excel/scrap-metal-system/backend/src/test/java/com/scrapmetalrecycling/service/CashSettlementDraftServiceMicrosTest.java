package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.mapper.CashSettlementDraftMapper;
import com.scrapmetalrecycling.mapper.DailyCashCountMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Map;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Linux の時計はナノ秒、PG の TIMESTAMP はマイクロ秒。ナノ秒のまま書いて返すと DB が丸め、返した updatedAt と
 * 次回の読みが一致せず、前端の次の自動保存が必ず DRAFT_CONFLICT になる（A 審 #649・本機の Mac は時計がマイクロ秒なので気づけない）。
 */
@DisplayName("結算の下書き: 書く値と返す値はマイクロ秒に揃える（ナノ秒の時計でも）")
class CashSettlementDraftServiceMicrosTest {

    @Test
    @SuppressWarnings("unchecked")
    void writtenAndReturnedTimestampAreTheSameMicrosecondValue() {
        Clock nanos = Clock.fixed(Instant.parse("2026-10-08T03:04:05.803046576Z"), ZoneId.of("Asia/Tokyo"));
        CashSettlementDraftMapper mapper = mock(CashSettlementDraftMapper.class);
        when(mapper.findByDate(any())).thenReturn(null); // 下書きは未作成
        ObjectProvider<Clock> clocks = mock(ObjectProvider.class);
        when(clocks.getIfAvailable(any(Supplier.class))).thenReturn(nanos);
        CashSettlementDraftService service = new CashSettlementDraftService(
                mapper, mock(DailyCashCountMapper.class), new ObjectMapper(), clocks);

        Map<String, Object> out = service.put(LocalDate.of(2026, 10, 8), Map.of("a", 1), null, "甲");

        ArgumentCaptor<LocalDateTime> written = ArgumentCaptor.forClass(LocalDateTime.class);
        verify(mapper).upsert(eq(LocalDate.of(2026, 10, 8)), any(), written.capture(), eq("甲"));
        assertThat(written.getValue().getNano() % 1000).as("DB に書く値はマイクロ秒（下 3 桁が 0）").isZero();
        assertThat(out.get("updatedAt")).as("返す値＝書いた値").isEqualTo(written.getValue().toString());
        assertThat(written.getValue()).isEqualTo(LocalDateTime.parse("2026-10-08T12:04:05.803046"));
    }
}
