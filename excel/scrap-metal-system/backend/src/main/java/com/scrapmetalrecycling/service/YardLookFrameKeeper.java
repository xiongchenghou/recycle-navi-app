package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;

/**
 * 「看车牌」の全景を<b>開発のためだけに</b>数日だけ残す（大王 2026-12-04 問答卡「临时存整图 3 天只给开发（推荐）」）。
 *
 * <p>11-10 の裁定「原図は残さない・残すのはナンバーの小図 14 天だけ」の<b>期限つきの例外</b>。
 * 車牌の位置を探すモデルを本物の 4K の写りで試すための素材で、画面には一切出さない。</p>
 *
 * <ul>
 *   <li>既定は切（{@code YARD_LOOK_KEEP_FRAMES=false}）。入れるときも 1.0 が .env で入れ、試し終えたら切る</li>
 *   <li>{@code keep-days} を過ぎたものは毎時消す。<b>切っても消す</b>（切った後に残骸が残らない）</li>
 *   <li>置き場の合計が {@code max-mb} を超えそうなら、それ以上は残さない（根の円盤を埋めない）</li>
 *   <li>失敗しても読み取りには一切影響させない（例外を外へ出さない）。ログに画像の中身・番号は書かない</li>
 * </ul>
 */
@Slf4j
@Component
public class YardLookFrameKeeper {

    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("yyyyMMdd");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HHmmss");

    private final boolean enabled;
    private final Path dir;
    private final Duration keepFor;
    private final long maxBytes;
    private final Clock clock;
    private long seq;
    private LocalDateTime fullWarnedAt;
    /** 置き場の合計（バイト）。purge が消すのと同じ 1 回の走査で数え直す（1 枚ごとに 2 回走査しない・#1924 A 意見②） */
    private long used;

    @Autowired
    public YardLookFrameKeeper(@Value("${app.yard.look.keep-frames.enabled:false}") boolean enabled,
                               @Value("${app.yard.look.keep-frames.dir:./look-frames}") String dir,
                               @Value("${app.yard.look.keep-frames.keep-days:3}") int keepDays,
                               @Value("${app.yard.look.keep-frames.max-mb:3000}") long maxMb) {
        this(enabled, Path.of(dir), Duration.ofDays(Math.max(1, keepDays)), Math.max(1, maxMb) * 1024 * 1024,
                Clock.system(JST));
        if (enabled) {
            log.warn("yard look frames are being kept for development dir={} keepDays={} maxMb={}",
                    this.dir.toAbsolutePath(), keepDays, maxMb);
        }
    }

    YardLookFrameKeeper(boolean enabled, Path dir, Duration keepFor, long maxBytes, Clock clock) {
        this.enabled = enabled;
        this.dir = dir;
        this.keepFor = keepFor;
        this.maxBytes = maxBytes;
        this.clock = clock;
    }

    public boolean enabled() {
        return enabled;
    }

    /** 1 枚を残す。切なら何もしない。どんな失敗も外へ出さない */
    public synchronized void keep(UUID look, int channel, byte[] jpeg) {
        if (!enabled || look == null || jpeg == null || jpeg.length == 0) return;
        try {
            purge();
            LocalDateTime now = LocalDateTime.now(clock);
            if (used + jpeg.length > maxBytes) {
                if (fullWarnedAt == null || fullWarnedAt.toLocalDate().isBefore(now.toLocalDate())) {
                    fullWarnedAt = now;
                    log.warn("yard look frame keep skipped: store is full maxBytes={}", maxBytes);
                }
                return;
            }
            Path day = dir.resolve(now.format(DAY));
            Files.createDirectories(day);
            String name = now.format(TIME) + "_" + look.toString().substring(0, 8) + "_ch" + channel + "_" + (seq++) + ".jpg";
            Files.write(day.resolve(name), jpeg, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
        } catch (IOException | RuntimeException e) {
            log.warn("yard look frame keep failed type={}", e.getClass().getSimpleName());
        }
    }

    /** 期限を過ぎた写りと、空になった日の箱を消す。切っていても動く。同じ 1 回の走査で残った合計を数え直す */
    @Scheduled(cron = "0 17 * * * *", zone = "Asia/Tokyo")
    public synchronized void purge() {
        if (!Files.isDirectory(dir)) {
            used = 0;
            return;
        }
        Instant cutoff = clock.instant().minus(keepFor);
        try (Stream<Path> walk = Files.walk(dir)) {
            List<Path> all = walk.sorted(Comparator.reverseOrder()).toList();   // 中身から先に
            long remaining = 0;
            for (Path p : all) {
                if (p.equals(dir)) continue;
                try {
                    if (Files.isRegularFile(p)) {
                        long size = Files.size(p);
                        if (p.getFileName().toString().endsWith(".jpg")
                                && Files.getLastModifiedTime(p).toInstant().isBefore(cutoff)) {
                            try {
                                Files.deleteIfExists(p);
                                continue;
                            } catch (IOException e) {
                                // 消せなかった分は置き場に残っている → 上限に数える（数えないと満杯でも入れ続ける・Codex #1934）
                                log.warn("yard look frame purge failed type={}", e.getClass().getSimpleName());
                            }
                        }
                        remaining += size;
                    } else if (Files.isDirectory(p)) {
                        try (Stream<Path> inside = Files.list(p)) {
                            if (inside.findAny().isEmpty()) Files.deleteIfExists(p);
                        }
                    }
                } catch (IOException e) {
                    log.warn("yard look frame purge failed type={}", e.getClass().getSimpleName());
                }
            }
            used = remaining;
        } catch (IOException | RuntimeException e) {
            log.warn("yard look frame purge failed type={}", e.getClass().getSimpleName());
        }
    }
}
