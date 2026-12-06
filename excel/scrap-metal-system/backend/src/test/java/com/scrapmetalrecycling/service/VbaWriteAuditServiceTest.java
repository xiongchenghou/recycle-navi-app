package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class VbaWriteAuditServiceTest {

    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final CompanySettingsMapper settings = mock(CompanySettingsMapper.class);
    private final VbaWriteAuditService service = new VbaWriteAuditService(jdbc, settings);

    @Test
    void marksWritesOnAndAfterTheConfiguredWebPrimaryDateAsEmergency() {
        when(settings.selectList(null)).thenReturn(List.of(CompanySettings.builder()
                .webPrimarySince(LocalDate.of(2026, 9, 8)).build()));
        LocalDateTime receivedAt = LocalDateTime.of(2026, 9, 8, 9, 30);

        boolean emergency = service.record(
                "SLIP_SYNC", "excel-vba", 40001, "CREATED", receivedAt);

        assertThat(emergency).isTrue();
        ArgumentCaptor<Object[]> params = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc).update(any(String.class), params.capture());
        assertThat(params.getValue()).containsExactly(
                "SLIP_SYNC", "excel-vba", "40001", "CREATED", true, receivedAt);
    }

    @Test
    void keepsTheOriginalSourceAndDoesNotMarkPreCutoverWrites() {
        when(settings.selectList(null)).thenReturn(List.of(CompanySettings.builder()
                .webPrimarySince(LocalDate.of(2026, 9, 8)).build()));
        LocalDateTime receivedAt = LocalDateTime.of(2026, 9, 7, 17, 0);

        boolean emergency = service.record(
                "OUTBOUND_SYNC", "workbook-yard-1", "OS-000001", "CREATED", receivedAt);

        assertThat(emergency).isFalse();
        verify(jdbc).update(any(String.class), eq("OUTBOUND_SYNC"), eq("workbook-yard-1"),
                eq("OS-000001"), eq("CREATED"), eq(false), eq(receivedAt));
    }
}
