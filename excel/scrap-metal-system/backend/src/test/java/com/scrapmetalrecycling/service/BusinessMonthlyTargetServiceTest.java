package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.BusinessMonthlyTargetMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

@DisplayName("今月の仕入目標の設定（ADMIN・空で外す・0 円は目標にしない）")
class BusinessMonthlyTargetServiceTest {

    private final BusinessMonthlyTargetMapper mapper = mock(BusinessMonthlyTargetMapper.class);
    private final BusinessMonthlyTargetService service = new BusinessMonthlyTargetService(mapper);
    private static final CurrentActor ADMIN = new CurrentActor(1L, "admin", "管理者", "ADMIN", Set.of());

    @Test
    @DisplayName("月初の日付で保存し、書いた人の login_code を残す")
    void savesOnFirstDay() {
        service.save("2026-10", new BigDecimal("80000000"), ADMIN);
        verify(mapper).upsert(eq(LocalDate.of(2026, 10, 1)), eq(new BigDecimal("80000000")), eq("admin"), any());
    }

    @Test
    @DisplayName("空で送れば目標を外す（未設定へ戻る）")
    void nullRemoves() {
        service.save("2026-10", null, ADMIN);
        verify(mapper).delete(LocalDate.of(2026, 10, 1));
        verify(mapper, never()).upsert(any(), any(), any(), any());
    }

    @Test
    @DisplayName("0 円・負・端数・月の形でないものは断る")
    void rejectsBadInput() {
        assertThatThrownBy(() -> service.save("2026-10", BigDecimal.ZERO, ADMIN)).hasMessageContaining("1 円以上");
        assertThatThrownBy(() -> service.save("2026-10", new BigDecimal("-5"), ADMIN)).hasMessageContaining("1 円以上");
        assertThatThrownBy(() -> service.save("2026-10", new BigDecimal("100.5"), ADMIN)).hasMessageContaining("円単位");
        assertThatThrownBy(() -> service.save("10月", BigDecimal.TEN, ADMIN)).hasMessageContaining("YYYY-MM");
        assertThatThrownBy(() -> service.save("2026-10", BigDecimal.TEN, null)).hasMessageContaining("操作員");
        verify(mapper, never()).upsert(any(), any(), any(), any());
    }

    @Test
    @DisplayName("「80000000.00」のような小数 0 は円単位として受ける")
    void trailingZerosAccepted() {
        service.save("2026-10", new BigDecimal("80000000.00"), ADMIN);
        verify(mapper).upsert(eq(LocalDate.of(2026, 10, 1)), any(), eq("admin"), any());
        assertThat(BusinessMonthlyTargetService.parseMonth("2026-09").atDay(1)).isEqualTo(LocalDate.of(2026, 9, 1));
    }
}
