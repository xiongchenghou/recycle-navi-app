package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.*;

@DisplayName("本機のバックアップは最新 1 本・所有者だけ読める・失敗は Slack へ（2026-11-06 大王 運維卡）")
class DatabaseBackupServiceRetentionTest {

    @TempDir Path temp;
    Path dir;
    NotificationService notifications;
    DatabaseBackupService service;

    @BeforeEach
    void setUp() {
        dir = temp.resolve("backups");
        notifications = mock(NotificationService.class);
        when(notifications.sendSlackMessage(anyString())).thenReturn(true);
        service = new DatabaseBackupService(notifications);
        ReflectionTestUtils.setField(service, "enabled", true);
        ReflectionTestUtils.setField(service, "backupDir", dir.toString());
        ReflectionTestUtils.setField(service, "retentionDays", 30);
        ReflectionTestUtils.setField(service, "localKeepCount", 1);
        ReflectionTestUtils.setField(service, "excludeTableData", "");
        ReflectionTestUtils.setField(service, "s3Bucket", "");
        ReflectionTestUtils.setField(service, "dbUrl", "jdbc:postgresql://localhost:5432/testdb");
        ReflectionTestUtils.setField(service, "dbUsername", "u");
        ReflectionTestUtils.setField(service, "dbPassword", "p");
    }

    private Path backupAged(String name, Duration age) throws IOException {
        Files.createDirectories(dir);
        Path file = dir.resolve(name);
        Files.writeString(file, "x");
        Files.setLastModifiedTime(file, FileTime.from(Instant.now().minus(age)));
        return file;
    }

    private String script(String name, String body) throws IOException {
        Path script = temp.resolve(name);
        Files.writeString(script, "#!/bin/sh\n" + body + "\n");
        Files.setPosixFilePermissions(script, PosixFilePermissions.fromString("rwx------"));
        return script.toString();
    }

    private List<String> names() throws IOException {
        try (Stream<Path> files = Files.list(dir)) {
            return files.map(f -> f.getFileName().toString()).sorted().toList();
        }
    }

    @Test
    @DisplayName("掃除は最新 1 本だけ残す（保持日数の内でも）")
    void cleanupKeepsOnlyTheNewest() throws IOException {
        backupAged("scrapmetaldb_20261103_020000.sql.gz", Duration.ofDays(2));
        backupAged("scrapmetaldb_20261104_020000.sql.gz", Duration.ofDays(1));
        backupAged("scrapmetaldb_20261105_020000.sql.gz", Duration.ofMinutes(5));

        service.cleanupOldBackups();

        assertThat(names()).containsExactly("scrapmetaldb_20261105_020000.sql.gz");
    }

    @Test
    @DisplayName("保持日数を超えていても最新の 1 本は消さない（失敗が続いた夜に手動で掃除しても控えが残る）")
    void cleanupNeverDeletesTheNewestEvenIfExpired() throws IOException {
        backupAged("scrapmetaldb_20260901_020000.sql.gz", Duration.ofDays(60));
        backupAged("scrapmetaldb_20260902_020000.sql.gz", Duration.ofDays(59));

        service.cleanupOldBackups();

        assertThat(names()).containsExactly("scrapmetaldb_20260902_020000.sql.gz");
    }

    @Test
    @DisplayName("1 日より前の .part（再起動で途切れた残骸）は消す・書いている最中のものは消さない")
    void cleanupRemovesOnlyOrphanedParts() throws IOException {
        backupAged("scrapmetaldb_20261027_020000.sql.gz.part", Duration.ofDays(2));
        backupAged("scrapmetaldb_20261106_020000.sql.gz.part", Duration.ofMinutes(3));

        service.cleanupOldBackups();

        assertThat(names()).containsExactly("scrapmetaldb_20261106_020000.sql.gz.part");
    }

    @Test
    @DisplayName("成功: 新しい 1 本だけ残り、ファイルは 600・置き場は 700、Slack は鳴らない")
    void successfulBackupIsOwnerOnlyAndReplacesTheOldOne() throws IOException {
        backupAged("scrapmetaldb_20261105_020000.sql.gz", Duration.ofDays(1));
        ReflectionTestUtils.setField(service, "pgDumpPath", script("pg_dump_ok", "echo dump"));

        service.scheduledBackup();

        assertThat(names()).hasSize(1).noneMatch("scrapmetaldb_20261105_020000.sql.gz"::equals);
        Path made = dir.resolve(names().get(0));
        assertThat(PosixFilePermissions.toString(Files.getPosixFilePermissions(made))).isEqualTo("rw-------");
        assertThat(PosixFilePermissions.toString(Files.getPosixFilePermissions(dir))).isEqualTo("rwx------");
        verify(notifications, never()).sendSlackMessage(anyString());
    }

    @Test
    @DisplayName("失敗: 前夜の控えは消さず、途中のファイルも残さず、Slack へ 1 通")
    void failedBackupAlertsAndKeepsThePreviousOne() throws IOException {
        backupAged("scrapmetaldb_20261105_020000.sql.gz", Duration.ofDays(1));
        ReflectionTestUtils.setField(service, "pgDumpPath", script("pg_dump_ng", "exit 3"));

        service.scheduledBackup();

        assertThat(names()).containsExactly("scrapmetaldb_20261105_020000.sql.gz");
        verify(notifications, times(1)).sendSlackMessage(contains("バックアップに失敗"));
    }

    @Test
    @DisplayName("Slack 自体が例外でも定時処理は落ちない")
    void slackFailureDoesNotEscape() throws IOException {
        when(notifications.sendSlackMessage(anyString())).thenThrow(new IllegalStateException("slack down"));
        ReflectionTestUtils.setField(service, "pgDumpPath", script("pg_dump_ng2", "exit 3"));

        service.scheduledBackup();

        verify(notifications).sendSlackMessage(anyString());
    }

    @Test
    @DisplayName("S3 への複製だけ失敗: 本機の新しい控えは残し、Slack へ別の文で知らせる")
    void s3FailureAlertsButKeepsTheLocalBackup() throws IOException {
        ReflectionTestUtils.setField(service, "pgDumpPath", script("pg_dump_ok2", "echo dump"));
        ReflectionTestUtils.setField(service, "s3Bucket", "bucket");
        ReflectionTestUtils.setField(service, "awsCli", script("aws_ng", "exit 1"));

        service.scheduledBackup();

        assertThat(names()).hasSize(1);
        verify(notifications, times(1)).sendSlackMessage(contains("S3"));
    }

    @Test
    @DisplayName("最新のバックアップの時刻を返す・無ければ空（見張りが読む）")
    void newestBackupTime() throws IOException {
        assertThat(service.newestBackupTime()).isEmpty();
        backupAged("scrapmetaldb_20261104_020000.sql.gz", Duration.ofDays(2));
        Path newest = backupAged("scrapmetaldb_20261105_020000.sql.gz", Duration.ofHours(1));
        backupAged("scrapmetaldb_20261106_020000.sql.gz.part", Duration.ofMinutes(1));

        assertThat(service.newestBackupTime()).contains(Instant.ofEpochMilli(Files.getLastModifiedTime(newest).toMillis()));
    }
}
