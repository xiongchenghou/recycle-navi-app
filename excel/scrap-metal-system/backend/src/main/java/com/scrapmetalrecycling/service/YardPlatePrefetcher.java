package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.Instant;

/**
 * 大秤に車が載って止まったら、黙って「看车牌」を 1 回撮って読んでおく
 * （大王 2026-12-01 問答卡「上秤就后台先读，按钮瞬间出（推荐）」・押してから 13〜14 秒かかっていた）。
 *
 * <ul>
 *   <li>載った＝大秤が STABLE で {@link #ON_KG} 以上。1 回載るごとに 1 回だけ（止まり直しても撮り直さない）</li>
 *   <li>降りた＝{@link #OFF_KG} 未満。先読みを捨てる（次の車に前の車のナンバーを渡さない）</li>
 *   <li>秤の線が切れたら降りたのと同じに扱う（切れている間に車が入れ替わっても、前の車のナンバーを渡さない）</li>
 *   <li>店の PC の画面には何も出ない。撮るのは命令の通道だけ・画像は後端のメモリだけ（{@link YardPlateLookService}）</li>
 * </ul>
 * 失敗しても開単は止めない —— 先読みが無ければ、押したときに今までどおり撮る。
 */
@Slf4j
@Service
public class YardPlatePrefetcher {

    static final String SOURCE = "truck";
    /** 人の歩き（50〜80kg）で撮らない。{@link ScalePlateSnapshotService#HEAVY_KG} と同じ線 */
    static final BigDecimal ON_KG = BigDecimal.valueOf(ScalePlateSnapshotService.HEAVY_KG);
    /** 空になった。0 へ戻り切らない秤（風・泥）でも降りたと分かる高さ */
    static final BigDecimal OFF_KG = BigDecimal.valueOf(200);

    private final ScaleReadingHub hub;
    private final YardPlateLookService looks;
    private final boolean enabled;
    private boolean loaded;

    public YardPlatePrefetcher(ScaleReadingHub hub, YardPlateLookService looks,
                               @Value("${app.yard.look.prefetch:true}") boolean enabled) {
        this.hub = hub;
        this.looks = looks;
        this.enabled = enabled;
    }

    @Scheduled(fixedDelayString = "${app.yard.look.prefetch-ms:1000}", initialDelayString = "${app.yard.look.prefetch-ms:1000}")
    public synchronized void tick() {
        if (!enabled) return;
        try {
            step();
        } catch (RuntimeException e) {
            log.warn("大秤の先読みが 1 回失敗 type={}", e.getClass().getSimpleName());
        }
    }

    void step() {
        Instant now = hub.now();
        ScaleReadingHub.Reading r = hub.current(SOURCE);
        // 線が切れている間に車が入れ替わったかもしれない: 先読みを捨て、繋がり直してから載り直しとして数える
        if (!ScaleReadingHub.connected(r, now) || r.value() == null || r.value().compareTo(OFF_KG) < 0) {
            // loaded を問わず捨てる: 先読みしなかった軽い車でも「再看一次」の答えが先読みとして残っている（A 審 RETURN）
            looks.clearPrefetch();
            loaded = false;
            return;
        }
        if (loaded || !r.stable() || r.value().compareTo(ON_KG) < 0) return;
        loaded = true;
        if (looks.prefetch()) log.info("大秤の先読み: 撮り始め");
    }
}
