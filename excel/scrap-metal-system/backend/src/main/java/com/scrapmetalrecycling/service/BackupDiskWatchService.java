package com.scrapmetalrecycling.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;

/**
 * 根盤の空きと夜のバックアップを毎時見て、問題があれば Slack へ（2026-11-06 大王 運維卡）。
 *
 * <p>2026-10-08 は根盤が満杯になって初めて分かり、10-27 は配布の再起動で pg_dump が途切れて
 * <b>例外も出ず</b>その夜の控えが無いまま誰も気づかなかった。だから失敗の通知とは別に「無いこと」を見る。</p>
 *
 * <p>同じ問題は 1 日 1 通。送れなかったら次の見回りで送り直す。再起動で記憶は消える（もう 1 通鳴るだけ）。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class BackupDiskWatchService {

    static final int MIN_FREE_PERCENT = 20;
    /** 毎晩 02:10 頃に書き終わる。次の夜の分が 04:10 までに無ければ途切れている */
    static final Duration BACKUP_MAX_AGE = Duration.ofHours(26);
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final DateTimeFormatter WHEN = DateTimeFormatter.ofPattern("M/d HH:mm").withZone(JST);

    private final DatabaseBackupService backups;
    private final NotificationService notifications;

    @Value("${app.backup.enabled:true}")
    private boolean enabled = true;

    private final Instant startedAt = Instant.now();
    private LocalDate diskAlertedOn;
    private LocalDate backupAlertedOn;

    Instant startedAt() {
        return startedAt;
    }

    @Scheduled(cron = "${app.backup.watch-cron:0 5 * * * *}", zone = "Asia/Tokyo")
    public void watch() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("バックアップ容量の見張り")) return;
        if (!enabled) return;
        try {
            check(Instant.now());
        } catch (Exception e) {
            log.warn("根盤とバックアップの見回りに失敗: {}", e.getMessage());
        }
    }

    synchronized void check(Instant now) {
        LocalDate today = now.atZone(JST).toLocalDate();
        backups.diskSpace().ifPresent(disk -> {
            long percent = disk.totalBytes() == 0 ? 100 : disk.usableBytes() * 100 / disk.totalBytes();
            if (percent < MIN_FREE_PERCENT && !today.equals(diskAlertedOn) && send(
                    "🔴 サーバーの根盤の空きが " + percent + "%（" + disk.usableBytes() / (1024 * 1024 * 1024) + "GB）です。"
                            + MIN_FREE_PERCENT + "% を切りました。満杯になると業務が止まります。")) {
                diskAlertedOn = today;
            }
        });

        Instant newest = backups.newestBackupTime().orElse(startedAt);
        if (Duration.between(newest, now).compareTo(BACKUP_MAX_AGE) > 0 && !today.equals(backupAlertedOn) && send(
                "🔴 昨夜のバックアップがありません（最後は " + WHEN.format(newest) + "）。途切れた可能性があります。手で取り直してください。")) {
            backupAlertedOn = today;
        }
    }

    private boolean send(String message) {
        boolean sent = notifications.sendSlackMessage(message);
        if (!sent) log.warn("Slack へ送れなかった（次の見回りで送り直す）: {}", message);
        return sent;
    }
}
