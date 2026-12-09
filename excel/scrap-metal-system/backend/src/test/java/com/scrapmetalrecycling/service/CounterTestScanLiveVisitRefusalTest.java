package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 🔴 模擬スキャンは<b>テスト用の受付だけ</b>（大王 2026-10-16 再指示）—— Docker 無しでも回る版。
 *
 * <p>同じことを Postgres で確かめる {@code CounterTestScanPostgresIntegrationTest} は Docker が無い机では飛ばされる。
 * ここは「サーバーが受付の {@code test_mode} を読み、営業の受付なら合成の写しを作らず断る」を
 * 毎回の {@code mvn test} で守る。</p>
 */
class CounterTestScanLiveVisitRefusalTest {

    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final CounterSessionService sessions = mock(CounterSessionService.class);
    private final CounterTestScanService scans = new CounterTestScanService(jdbc, sessions);
    private final UUID session = UUID.randomUUID();
    private final UUID device = UUID.randomUUID();

    private void visit(Object testMode) { visit(testMode, null); }

    private void visit(Object testMode, Long intakeId) {
        when(sessions.liveContext(session, device)).thenReturn(new CounterSessionService.LiveContext("1847", 1L, "合成担当"));
        Map<String, Object> row = new java.util.HashMap<>();
        row.put("test_mode", testMode);
        row.put("step", "PROFILE");
        row.put("expires_at", Timestamp.valueOf(LocalDateTime.now().plusYears(1)));
        row.put("intake_id", intakeId);
        when(jdbc.queryForList(anyString(), eq(session), eq(device))).thenReturn(List.of(row));
    }

    @Test void aLiveVisitIsRefusedAndNoSyntheticCopyIsMade() {
        visit(false);
        assertThatThrownBy(() -> scans.scan(session, device))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,
                        e -> assertThat(e.code()).isEqualTo("TEST_SCAN_LIVE_VISIT"));
        verify(jdbc, never()).queryForObject(anyString(), eq(Long.class), any(Object[].class));
        verify(sessions, never()).attachIntake(any(), any(), anyLong());
    }

    @Test void aMissingTestModeIsTreatedAsALiveVisit() {
        visit(null);
        assertThatThrownBy(() -> scans.scan(session, device)).isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        verify(sessions, never()).attachIntake(any(), any(), anyLong());
    }

    @Test void aTestVisitGetsTheSyntheticCopyAttached() {
        visit(true);
        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class))).thenReturn(42L);
        assertThat(scans.scan(session, device)).isEqualTo(new CounterTestScanService.Result(42L, "DONE"));
        verify(sessions).attachIntake(session, device, 42L);
    }

    @Test void pressingAgainAfterALostResponseReturnsTheSameSyntheticCopy() {
        visit(true, 42L);
        when(jdbc.queryForList(anyString(), eq(String.class), eq(42L))).thenReturn(List.of("{\"docType\":\"運転免許証\",\"synthetic\":true}"));
        assertThat(scans.scan(session, device)).isEqualTo(new CounterTestScanService.Result(42L, "DONE"));
        verify(jdbc, never()).queryForObject(anyString(), eq(Long.class), any(Object[].class));
        verify(sessions, never()).attachIntake(any(), any(), anyLong());
    }

    @Test void aRealScanAlreadyAttachedIsStillRefused() {
        visit(true, 43L);
        when(jdbc.queryForList(anyString(), eq(String.class), eq(43L))).thenReturn(List.of("{\"isReadable\":true}"));
        assertThatThrownBy(() -> scans.scan(session, device))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,
                        e -> assertThat(e.code()).isEqualTo("TEST_SCAN_ALREADY_SCANNED"));
        verify(sessions, never()).attachIntake(any(), any(), anyLong());
    }

    /** 演示套件: デモ環境（DEMO_MODE）だけは営業の受付でも「仮スキャン（デモ）」を許す。is_test は FALSE で書く */
    @Test void inDemoModeALiveVisitGetsANonTestSyntheticCopy() {
        com.scrapmetalrecycling.config.DemoMode.setForTest(true);
        try {
            visit(false);
            when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class))).thenReturn(77L);
            assertThat(scans.scan(session, device)).isEqualTo(new CounterTestScanService.Result(77L, "DONE"));
            var args = org.mockito.ArgumentCaptor.forClass(Object[].class);
            verify(jdbc).queryForObject(anyString(), eq(Long.class), args.capture());
            Object[] a = args.getValue();
            assertThat(a[a.length - 1]).isEqualTo(false);
            verify(sessions).attachIntake(session, device, 77L);
        } finally {
            com.scrapmetalrecycling.config.DemoMode.setForTest(false);
        }
    }

    @Test void outsideDemoModeATestVisitStillWritesIsTestTrue() {
        visit(true);
        when(jdbc.queryForObject(anyString(), eq(Long.class), any(Object[].class))).thenReturn(42L);
        scans.scan(session, device);
        var args = org.mockito.ArgumentCaptor.forClass(Object[].class);
        verify(jdbc).queryForObject(anyString(), eq(Long.class), args.capture());
        Object[] a = args.getValue();
        assertThat(a[a.length - 1]).isEqualTo(true);
    }

    @Test void onlyAnOcrResultMarkedSyntheticCountsAsTheFake() {
        assertThat(CounterTestScanService.isSyntheticOcr("{\"synthetic\":true}")).isTrue();
        assertThat(CounterTestScanService.isSyntheticOcr("{\"synthetic\":false}")).isFalse();
        assertThat(CounterTestScanService.isSyntheticOcr("{\"synthetic\":\"true\"}")).isFalse();
        assertThat(CounterTestScanService.isSyntheticOcr("{\"isReadable\":true}")).isFalse();
        assertThat(CounterTestScanService.isSyntheticOcr("not json")).isFalse();
        assertThat(CounterTestScanService.isSyntheticOcr("")).isFalse();
        assertThat(CounterTestScanService.isSyntheticOcr(null)).isFalse();
    }
}
