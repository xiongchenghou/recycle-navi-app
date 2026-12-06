package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.zip.GZIPInputStream;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("DB バックアップは gzip で保存する（2026-10-08 根盤が埋まった事故の再発防止）")
class DatabaseBackupServiceCompressionTest {

    @Test
    @DisplayName("標準出力の中身を gzip にして書き、gunzip すると元のダンプに戻る（日本語も壊れない）")
    void compressedFileRestoresToTheOriginalDump(@TempDir Path dir) throws IOException {
        String dump = "-- PostgreSQL database dump\nCREATE TABLE t(id int);\nINSERT INTO t VALUES (1);\n"
                + "COMMENT ON TABLE t IS '顧客台帳：車号９９９９';\n".repeat(2000);
        Path target = dir.resolve("scrapmetaldb_20261009_020000.sql.gz");

        DatabaseBackupService.compressTo(new ByteArrayInputStream(dump.getBytes(StandardCharsets.UTF_8)), target);

        byte[] raw = Files.readAllBytes(target);
        assertThat(raw[0] & 0xff).as("gzip の先頭バイト").isEqualTo(0x1f);
        assertThat(raw[1] & 0xff).isEqualTo(0x8b);
        assertThat(raw.length).as("反復の多い SQL なので圧縮で小さくなる").isLessThan(dump.length() / 10);
        try (GZIPInputStream in = new GZIPInputStream(Files.newInputStream(target))) {
            assertThat(new String(in.readAllBytes(), StandardCharsets.UTF_8)).isEqualTo(dump);
        }
    }

    @Test
    @DisplayName("バックアップとして扱う名前は新形式 .sql.gz と旧形式 .sql だけ。書き込み途中の .part・他のファイルは含めない")
    void onlyFinishedBackupFilesAreBackups() {
        assertThat(DatabaseBackupService.isBackupFile("scrapmetaldb_20261009_020000.sql.gz")).isTrue();
        assertThat(DatabaseBackupService.isBackupFile("scrapmetaldb_20261008_020000.sql")).isTrue();
        assertThat(DatabaseBackupService.isBackupFile("scrapmetaldb_20261009_020000.sql.gz.part")).isFalse();
        assertThat(DatabaseBackupService.isBackupFile("notes.txt")).isFalse();
        assertThat(DatabaseBackupService.isBackupFile(null)).isFalse();
    }
}
