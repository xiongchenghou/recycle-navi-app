package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** SQL call contract and controlled lock-race simulation; NOT PostgreSQL isolation proof. */
class CounterFieldPurposeAssemblyTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final CounterDeviceService devices = mock(CounterDeviceService.class);
    private final CounterShiftService service = new CounterShiftService(jdbc, devices, mock(RegisteredTerminalService.class));
    private final UUID id = UUID.randomUUID();
    private final CounterShiftService.Shift shift = new CounterShiftService.Shift(id, "TEST", "123456",
            "synthetic staff", 1L, LocalDateTime.of(2026, 10, 4, 9, 0));

    private void existingShift() {
        doReturn(List.of(shift)).when(jdbc).query(anyString(), any(RowMapper.class), any(Object[].class));
    }
    private void assertOcrQuery() {
        verify(jdbc).query(contains("purpose = 'OCR'"), any(RowMapper.class), any(Object[].class));
    }
    @ParameterizedTest @ValueSource(strings = {"LIVE", "TEST"})
    void openLooksUpOnlyOcrPurpose(String mode) {
        existingShift();
        assertThat(service.open(mode, 1L, "synthetic staff")).isSameAs(shift);
        assertOcrQuery();
    }
    @Test void closeCannotCloseFieldShiftThroughOcrService() {
        service.close(id, "synthetic staff");
        verify(jdbc).update(contains("purpose = 'OCR'"), any(Object[].class));
    }
    @Test void midnightOcrCleanupIsPurposeScoped() {
        service.closeAllOpen();
        verify(jdbc).update(contains("purpose = 'OCR'"), any(Object[].class));
    }
    @Test void operatorOcrListDoesNotIncludeFieldShifts() {
        service.openShiftsFor(1L);
        assertOcrQuery();
    }
    @Test void joinSelectsOcrAndRechecksOpenPurposeWhileHoldingShiftLock() {
        existingShift();
        doReturn(List.of(id)).when(jdbc).queryForList(anyString(), eq(UUID.class), any(Object[].class));
        service.join("123456");
        assertOcrQuery();
        verify(jdbc).queryForList(argThat(sql -> sql.contains("purpose = 'OCR'")
                && sql.contains("closed_at IS NULL") && sql.contains("FOR UPDATE")), eq(UUID.class), any(Object[].class));
        verify(devices).issueForShift(eq(id), anyString(), anyString(), isNull());
    }
    @Test void shiftClosedBetweenLookupAndLockCannotIssueDevice() {
        existingShift();
        doReturn(List.of()).when(jdbc).queryForList(anyString(), eq(UUID.class), any(Object[].class));
        assertThat(service.join("123456")).isEmpty();
        verifyNoInteractions(devices);
        verify(jdbc, never()).queryForObject(contains("COUNT(*) FROM counter_devices"), eq(Integer.class), any(Object[].class));
    }
    @Test void ocrCredentialLookupRequiresOcrShiftJoin() {
        var hasher = mock(CounterCodeHasher.class);
        when(hasher.isConfigured()).thenReturn(true);
        when(hasher.lookup("synthetic-ocr-key")).thenReturn("synthetic-lookup");
        var deviceService = new CounterDeviceService(jdbc, hasher);
        assertThat(deviceService.verify("synthetic-ocr-key")).isEmpty();
        verify(jdbc).query(argThat(sql -> sql.contains("JOIN counter_shifts sh ON sh.id = d.shift_id AND sh.purpose = 'OCR'")
                && sql.contains("d.status = 'ACTIVE'") && sql.contains("sh.closed_at IS NULL")), any(RowMapper.class), eq("synthetic-lookup"));
    }
}
