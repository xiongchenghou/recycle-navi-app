package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.Optional;

import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.*;

@DisplayName("根盤の空き 20% 未満と、夜のバックアップが無いことを Slack へ（2026-11-06 大王 運維卡）")
class BackupDiskWatchServiceTest {

    static final long GB = 1024L * 1024 * 1024;
    static final Instant NOW = Instant.parse("2026-11-06T01:05:00Z"); // JST 10:05

    DatabaseBackupService backups;
    NotificationService notifications;
    BackupDiskWatchService watch;

    @BeforeEach
    void setUp() {
        backups = mock(DatabaseBackupService.class);
        notifications = mock(NotificationService.class);
        when(notifications.sendSlackMessage(anyString())).thenReturn(true);
        watch = new BackupDiskWatchService(backups, notifications);
        when(backups.newestBackupTime()).thenReturn(Optional.of(NOW.minus(Duration.ofHours(8))));
    }

    private void disk(long usableGb) {
        when(backups.diskSpace()).thenReturn(Optional.of(new DatabaseBackupService.DiskSpace(usableGb * GB, 100 * GB)));
    }

    @Test
    @DisplayName("ちょうど 20% は鳴らない・19% は鳴る")
    void thresholdIsBelowTwentyPercent() {
        disk(20);
        watch.check(NOW);
        verify(notifications, never()).sendSlackMessage(anyString());

        disk(19);
        watch.check(NOW);
        verify(notifications, times(1)).sendSlackMessage(contains("19%"));
    }

    @Test
    @DisplayName("同じ日は 1 通だけ・翌日まだ足りなければまた 1 通")
    void diskAlertOncePerDay() {
        disk(10);
        watch.check(NOW);
        watch.check(NOW.plus(Duration.ofHours(1)));
        verify(notifications, times(1)).sendSlackMessage(contains("根盤"));

        watch.check(NOW.plus(Duration.ofDays(1)));
        verify(notifications, times(2)).sendSlackMessage(contains("根盤"));
    }

    @Test
    @DisplayName("送れなかったら次の見回りで送り直す（送れていないのに黙らない）")
    void failedSendIsRetried() {
        disk(10);
        when(notifications.sendSlackMessage(anyString())).thenReturn(false);
        watch.check(NOW);
        watch.check(NOW.plus(Duration.ofHours(1)));
        verify(notifications, times(2)).sendSlackMessage(anyString());
    }

    @Test
    @DisplayName("最後のバックアップが 26 時間より前なら鳴る（再起動で途切れると例外も出ない・10-27 の実例）")
    void staleBackupAlerts() {
        disk(50);
        when(backups.newestBackupTime()).thenReturn(Optional.of(NOW.minus(Duration.ofHours(26))));
        watch.check(NOW);
        verify(notifications, never()).sendSlackMessage(anyString());

        when(backups.newestBackupTime()).thenReturn(Optional.of(NOW.minus(Duration.ofHours(27))));
        watch.check(NOW);
        watch.check(NOW.plus(Duration.ofHours(1)));
        verify(notifications, times(1)).sendSlackMessage(contains("バックアップがありません"));
    }

    @Test
    @DisplayName("1 本も無いときは起動から 26 時間までは待つ（新しい環境で起動直後に鳴らさない）")
    void noBackupYetCountsFromStartup() {
        disk(50);
        when(backups.newestBackupTime()).thenReturn(Optional.empty());
        Instant started = watch.startedAt();
        watch.check(started.plus(Duration.ofHours(25)));
        verify(notifications, never()).sendSlackMessage(anyString());

        watch.check(started.plus(Duration.ofHours(27)));
        verify(notifications, times(1)).sendSlackMessage(contains("バックアップがありません"));
    }

    @Test
    @DisplayName("空きが読めない環境では見回りを落とさず、バックアップの見張りは続ける")
    void unreadableDiskIsSkipped() {
        when(backups.diskSpace()).thenReturn(Optional.empty());
        when(backups.newestBackupTime()).thenReturn(Optional.of(NOW.minus(Duration.ofHours(30))));
        watch.check(NOW);
        verify(notifications, times(1)).sendSlackMessage(contains("バックアップがありません"));
    }

    @Test
    @DisplayName("バックアップ無効の環境では何も鳴らさない")
    void disabledDoesNothing() {
        disk(1);
        org.springframework.test.util.ReflectionTestUtils.setField(watch, "enabled", false);
        watch.watch();
        verifyNoInteractions(notifications);
    }
}
