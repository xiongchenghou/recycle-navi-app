package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import java.util.zip.GZIPOutputStream;

/**
 * PostgreSQL データベース自動バックアップサービス。
 * pg_dump を使用してSQLダンプファイルを生成し、
 * 指定ディレクトリに保存。古いバックアップは自動クリーンアップ。
 *
 * <p>🔴 2026-10-09 から<b>gzip で圧縮して保存</b>する（{@code scrapmetaldb_*.sql.gz}）。無圧縮のままだと毎晩
 * 1 本が DB と同じ大きさで根盤に積まれ、保持日数が長いと根盤を埋めた（2026-10-08 の事故）。pg_dump の標準出力を
 * そのまま gzip へ流し込むので、<b>無圧縮の中間ファイルは作らない</b>。復元は {@code gunzip -c file.sql.gz | psql}。
 * 旧形式（{@code .sql}）の既存ファイルは一覧・保持期間の掃除・ダウンロードの対象に残る。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class DatabaseBackupService {

    private static final DateTimeFormatter TIMESTAMP_FMT = DateTimeFormatter.ofPattern("yyyyMMdd_HHmmss");
    private static final String BACKUP_SUFFIX_GZ = ".sql.gz";
    private static final String BACKUP_SUFFIX_PLAIN = ".sql";
    private static final String PART_SUFFIX = ".part";
    /** これより古い .part は書いている最中ではない（再起動で pg_dump が途切れた残骸） */
    private static final Duration ORPHAN_PART_AGE = Duration.ofDays(1);

    private final NotificationService notifications;

    @Value("${app.backup.enabled:true}")
    private boolean enabled;

    @Value("${app.backup.dir:./backups}")
    private String backupDir;

    @Value("${app.backup.pg-dump-path:pg_dump}")
    private String pgDumpPath;

    @Value("${spring.datasource.url}")
    private String dbUrl;

    @Value("${spring.datasource.username}")
    private String dbUsername;

    @Value("${spring.datasource.password}")
    private String dbPassword;

    @Value("${app.backup.retention-days:30}")
    private int retentionDays;

    /**
     * 本機に残す本数（2026-11-06 大王 運維卡「本机备份只留 1 份」）。主備は S3（60 日）。
     * 新しい 1 本を書き切ってから古いものを消すので、書いている間だけ盤に 2 本ある。
     */
    @Value("${app.backup.local-keep-count:1}")
    private int localKeepCount;

    /**
     * <b>行だけ</b>バックアップから外す表（カンマ区切り・空なら何も外さない）。V80。
     *
     * <p>{@code --exclude-table-data} を使う（{@code --exclude-table} ではない）——
     * あちらは<b>表の定義ごと</b>落とすので、そのダンプから復元した DB には表が無く、
     * Flyway が「適用済みなのに実体が無い」状態で起動できなくなる。</p>
     *
     * <p>既定で外すのは来場カメラの画像 2 表だけ。場内 7 日ぶんの JPEG が毎晩ダンプに
     * 乗ると、バックアップが数 GB 級に育つのに、<b>復元して価値がある中身ではない</b>
     *（カメラは明日も同じ場所を撮る）。⚠️ 学習の成果側（{@code vehicle_exemplars} /
     * {@code customer_portraits}）は<b>絶対に入れない</b> —— あれは撮り直せない。</p>
     */
    @Value("${app.backup.exclude-table-data:yard_vehicle_event_frames,yard_waiting_snapshots}")
    private String excludeTableData;

    /** 設定時は aws cli で S3 へも複製（EC2ローカル単一障害点の解消） */
    @Value("${app.backup.s3-bucket:}")
    private String s3Bucket;

    @Value("${app.backup.aws-cli:aws}")
    private String awsCli;

    /**
     * 毎日 02:00 (Asia/Tokyo) に自動バックアップを実行。
     */
    @Scheduled(cron = "${app.backup.cron:0 0 2 * * *}", zone = "Asia/Tokyo")
    public void scheduledBackup() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("定時バックアップ")) return;
        if (!enabled) {
            log.debug("データベースバックアップは無効化されています");
            return;
        }
        try {
            String file = executeBackup();
            log.info("定時バックアップ完了: {}", file);
            cleanupOldBackups();
        } catch (Exception e) {
            log.error("定時バックアップ失敗", e);
            alert("🔴 定時バックアップに失敗しました。今夜の控えはありません（前夜の分は残しています）。サーバーログの「定時バックアップ失敗」を確認してください。");
        }
    }

    /**
     * 手動バックアップ実行（APIから呼び出し可能）。
     * @return 作成されたバックアップファイル名
     */
    public String executeBackup() throws IOException, InterruptedException {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("バックアップ")) throw new IllegalStateException("デモ環境ではバックアップを取りません");
        Path dir = Paths.get(backupDir);
        Files.createDirectories(dir);
        restrictDirToOwner(dir);

        String timestamp = LocalDateTime.now().format(TIMESTAMP_FMT);
        String fileName = "scrapmetaldb_" + timestamp + BACKUP_SUFFIX_GZ;
        Path filePath = dir.resolve(fileName);
        Path partPath = dir.resolve(fileName + PART_SUFFIX);

        // PostgreSQL接続情報をURLから抽出
        String dbName = extractDbName(dbUrl);
        String host = extractHost(dbUrl);
        String port = extractPort(dbUrl);

        // -f を付けない＝標準出力へ出す（それを gzip へ流す。無圧縮の中間ファイルを作らない）
        List<String> command = new ArrayList<>(List.of(
                pgDumpPath,
                "-h", host,
                "-p", port,
                "-U", dbUsername,
                "-d", dbName,
                "--no-password",
                "--format=plain",
                "--encoding=UTF8"
        ));
        for (String table : excludedTables()) {
            command.add("--exclude-table-data=" + table);
        }
        ProcessBuilder pb = new ProcessBuilder(command);

        // PGPASSWORD環境変数でパスワードを渡す（-wオプションと併用）
        pb.environment().put("PGPASSWORD", dbPassword);

        Process process = pb.start();
        // 標準エラーは別スレッドで読み切る（読まないと pg_dump が詰まる）。標準出力は gzip へ。
        StringBuilder stderr = new StringBuilder();
        Thread errReader = new Thread(() -> {
            try {
                stderr.append(new String(process.getErrorStream().readAllBytes()));
            } catch (IOException ignored) {
                // プロセス終了後の読み取り失敗は終了コードの方で拾う
            }
        }, "pg-dump-stderr");
        errReader.setDaemon(true);
        errReader.start();

        try {
            compressTo(process.getInputStream(), partPath);
        } catch (IOException e) {
            process.destroyForcibly();
            Files.deleteIfExists(partPath);
            throw e;
        }
        int exitCode = process.waitFor();
        errReader.join(5000);

        if (exitCode != 0) {
            Files.deleteIfExists(partPath);
            log.error("pg_dump失敗 (exit={}): {}", exitCode, stderr);
            throw new IOException("pg_dump failed with exit code " + exitCode + ": " + stderr);
        }
        // 書き切ってから名前を確定する（途中の .part を「バックアップ」と取り違えない）
        Files.move(partPath, filePath, StandardCopyOption.ATOMIC_MOVE);

        log.info("バックアップ作成: {} ({}KB, gzip)", fileName, Files.size(filePath) / 1024);
        uploadToS3(filePath, fileName);
        return fileName;
    }

    /** 入力ストリームを gzip 圧縮してファイルへ書く（pg_dump の標準出力用。ここだけ単体で試験できる）。 */
    static void compressTo(InputStream in, Path target) throws IOException {
        createOwnerOnly(target);
        try (GZIPOutputStream out = new GZIPOutputStream(Files.newOutputStream(target), 64 * 1024)) {
            in.transferTo(out);
        }
    }

    /** 中身は証件画像を含む全データ。所有者しか読めない形で作ってから書き始める（改名しても権限は変わらない） */
    private static void createOwnerOnly(Path file) throws IOException {
        Files.deleteIfExists(file);
        try {
            Files.createFile(file, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
        } catch (UnsupportedOperationException notPosix) {
            Files.createFile(file);
        }
    }

    /** 置き場を所有者だけに。直せなくてもバックアップは止めない */
    private static void restrictDirToOwner(Path dir) {
        try {
            Files.setPosixFilePermissions(dir, PosixFilePermissions.fromString("rwx------"));
        } catch (UnsupportedOperationException notPosix) {
            log.debug("POSIX 権限の無いファイルシステム: {}", dir);
        } catch (IOException e) {
            log.warn("バックアップ置き場の権限を直せなかった: {}", e.getMessage());
        }
    }

    private void alert(String message) {
        try {
            if (!notifications.sendSlackMessage(message)) log.warn("Slack へ送れなかった: {}", message);
        } catch (Exception e) {
            log.warn("Slack へ送れなかった: {} ({})", message, e.getMessage());
        }
    }

    /** バックアップとして扱うファイル名（新形式 .sql.gz と、旧形式 .sql）。書き込み途中の .part は含めない。 */
    static boolean isBackupFile(String name) {
        return name != null && (name.endsWith(BACKUP_SUFFIX_GZ) || name.endsWith(BACKUP_SUFFIX_PLAIN));
    }

    /** S3 バケットが設定されていれば aws cli でアップロード。失敗してもローカルバックアップは有効。 */
    private void uploadToS3(Path filePath, String fileName) {
        if (s3Bucket == null || s3Bucket.isBlank()) return;
        try {
            ProcessBuilder pb = new ProcessBuilder(
                    awsCli, "s3", "cp",
                    filePath.toAbsolutePath().toString(),
                    "s3://" + s3Bucket + "/db-backups/" + fileName,
                    "--only-show-errors");
            pb.redirectErrorStream(true);
            Process p = pb.start();
            String out = new String(p.getInputStream().readAllBytes());
            if (p.waitFor() != 0) {
                log.error("S3アップロード失敗: {}", out);
                alert("🔴 バックアップの S3 への複製に失敗しました（本機の控えはあります）。サーバーログの「S3アップロード失敗」を確認してください。");
            } else {
                log.info("S3アップロード完了: s3://{}/db-backups/{}", s3Bucket, fileName);
            }
        } catch (Exception e) {
            log.error("S3アップロード例外", e);
            alert("🔴 バックアップの S3 への複製に失敗しました（本機の控えはあります）。サーバーログの「S3アップロード例外」を確認してください。");
        }
    }

    /**
     * 新しい順に {@code app.backup.local-keep-count} 本だけ残し、保持期間を超えたものも消す。
     * 🔴 最新の 1 本はどの条件でも消さない（失敗が続いた後に手動で掃除しても控えが残る）。
     * 途切れて残った古い .part も消す。
     */
    public void cleanupOldBackups() {
        try {
            Path dir = Paths.get(backupDir);
            if (!Files.exists(dir)) return;

            long now = System.currentTimeMillis();
            long cutoffMillis = now - ((long) retentionDays * 24 * 60 * 60 * 1000);
            int keep = Math.max(1, localKeepCount);
            List<Path> newestFirst;
            try (Stream<Path> files = Files.list(dir)) {
                newestFirst = files.filter(f -> isBackupFile(f.getFileName().toString()))
                        .sorted(Comparator.comparingLong(DatabaseBackupService::lastModifiedMillis).reversed())
                        .toList();
            }
            for (int i = 1; i < newestFirst.size(); i++) {
                Path f = newestFirst.get(i);
                if (i >= keep || lastModifiedMillis(f) < cutoffMillis) deleteQuietly(f, "古いバックアップを削除");
            }
            List<Path> parts;
            try (Stream<Path> files = Files.list(dir)) {
                parts = files.filter(f -> f.getFileName().toString().endsWith(PART_SUFFIX)).toList();
            }
            for (Path f : parts) {
                if (lastModifiedMillis(f) < now - ORPHAN_PART_AGE.toMillis()) deleteQuietly(f, "途切れたバックアップの残骸を削除");
            }
        } catch (IOException e) {
            log.warn("バックアップクリーンアップ失敗", e);
        }
    }

    /** 読めないファイルは「新しい」扱い（消す側へ倒さない） */
    private static long lastModifiedMillis(Path f) {
        try {
            return Files.getLastModifiedTime(f).toMillis();
        } catch (IOException e) {
            return Long.MAX_VALUE;
        }
    }

    private static void deleteQuietly(Path f, String what) {
        try {
            Files.delete(f);
            log.info("{}: {}", what, f.getFileName());
        } catch (IOException e) {
            log.warn("バックアップ削除失敗: {}", f.getFileName(), e);
        }
    }

    /** 書き切った最新のバックアップの時刻。見張り（{@link BackupDiskWatchService}）が読む */
    public Optional<Instant> newestBackupTime() {
        Path dir = Paths.get(backupDir);
        if (!Files.exists(dir)) return Optional.empty();
        try (Stream<Path> files = Files.list(dir)) {
            return files.filter(f -> isBackupFile(f.getFileName().toString()))
                    .map(DatabaseBackupService::lastModifiedMillis)
                    .filter(millis -> millis != Long.MAX_VALUE)
                    .max(Long::compare)
                    .map(Instant::ofEpochMilli);
        } catch (IOException e) {
            log.warn("バックアップの時刻を読めなかった", e);
            return Optional.empty();
        }
    }

    public record DiskSpace(long usableBytes, long totalBytes) {}

    /** 置き場がある盤の空き。読めなければ空 */
    public Optional<DiskSpace> diskSpace() {
        try {
            FileStore store = Files.getFileStore(Paths.get(backupDir));
            return Optional.of(new DiskSpace(store.getUsableSpace(), store.getTotalSpace()));
        } catch (IOException e) {
            log.debug("盤の空きを読めなかった: {}", e.getMessage());
            return Optional.empty();
        }
    }

    /**
     * 利用可能なバックアップファイル一覧を取得。
     */
    public List<Map<String, Object>> listBackups() {
        try {
            Path dir = Paths.get(backupDir);
            if (!Files.exists(dir)) return Collections.emptyList();

            try (Stream<Path> files = Files.list(dir)) {
                return files.filter(f -> isBackupFile(f.getFileName().toString()))
                        .sorted(Comparator.comparing(f -> {
                            try { return Files.getLastModifiedTime((Path) f); } catch (IOException e) { return null; }
                        }).reversed())
                        .map(f -> {
                            Map<String, Object> info = new LinkedHashMap<>();
                            info.put("fileName", f.getFileName().toString());
                            try {
                                info.put("sizeKB", Files.size(f) / 1024);
                                info.put("createdAt", Files.getLastModifiedTime(f).toString());
                            } catch (IOException e) {
                                info.put("sizeKB", -1);
                            }
                            return info;
                        })
                        .collect(Collectors.toList());
            }
        } catch (IOException e) {
            log.warn("バックアップ一覧取得失敗", e);
            return Collections.emptyList();
        }
    }

    /**
     * バックアップファイルのパスを取得（ダウンロード用）。
     */
    public Path getBackupFilePath(String fileName) {
        // ディレクトリトラバーサル防止（文字列チェック + 正規化パス検証）
        if (fileName == null || fileName.isEmpty()
                || fileName.contains("..") || fileName.contains("/") || fileName.contains("\\")
                || fileName.contains("\0")) {
            throw new IllegalArgumentException("Invalid file name");
        }
        Path baseDir = Paths.get(backupDir).toAbsolutePath().normalize();
        Path filePath = baseDir.resolve(fileName).normalize();
        // 正規化後もbaseDir内であることを確認
        if (!filePath.startsWith(baseDir)) {
            throw new IllegalArgumentException("Invalid file name");
        }
        if (!Files.exists(filePath)) {
            throw new ResourceNotFoundException("Backup file not found: " + fileName);
        }
        return filePath;
    }

    // ========== URL parsing ==========

    private String extractDbName(String url) {
        // jdbc:postgresql://host:port/dbname?...
        String withoutPrefix = url.replaceFirst("jdbc:postgresql://", "");
        String pathPart = withoutPrefix.contains("/") ? withoutPrefix.substring(withoutPrefix.indexOf('/') + 1) : "scrapmetaldb";
        return pathPart.contains("?") ? pathPart.substring(0, pathPart.indexOf('?')) : pathPart;
    }

    private String extractHost(String url) {
        String withoutPrefix = url.replaceFirst("jdbc:postgresql://", "");
        String hostPort = withoutPrefix.contains("/") ? withoutPrefix.substring(0, withoutPrefix.indexOf('/')) : withoutPrefix;
        return hostPort.contains(":") ? hostPort.substring(0, hostPort.indexOf(':')) : hostPort;
    }

    private String extractPort(String url) {
        String withoutPrefix = url.replaceFirst("jdbc:postgresql://", "");
        String hostPort = withoutPrefix.contains("/") ? withoutPrefix.substring(0, withoutPrefix.indexOf('/')) : withoutPrefix;
        return hostPort.contains(":") ? hostPort.substring(hostPort.indexOf(':') + 1) : "5432";
    }

    /**
     * {@link #excludeTableData} を表名の一覧へ。空要素と前後の空白は落とす。
     * 未設定（空文字）なら空リスト＝何も外さない。
     */
    List<String> excludedTables() {
        if (excludeTableData == null || excludeTableData.isBlank()) {
            return List.of();
        }
        return Arrays.stream(excludeTableData.split(","))
                .map(String::trim)
                .filter(t -> !t.isEmpty())
                .toList();
    }
}
