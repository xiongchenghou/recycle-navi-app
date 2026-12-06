package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.VbaChannelHeartbeatMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.concurrent.atomic.AtomicLong;

/**
 * VBA 読み取り経路の生存ハートビート（V14 / F5-B3）。
 *
 * <h2>何を記録するのか</h2>
 * <p>{@code POST /slips/vba-sync} だけが {@code vba_sync_logs} に行を残す。
 * {@code GET /slips/vba-pull}、{@code /slips/vba-max-slip-no}、
 * {@code /slips/vba-today-count}、{@code /slips/vba-slip-numbers} は
 * 何の痕跡も残さないため、V13 の時点では「経路が生きている」ことの証拠が
 * DB に一切無く、同期ラグで近似するしかなかった
 * （＝「伝票も同期も両方止まった」を「単に暇な時間帯」と区別できない）。
 * 本サービスはその4本が叩かれたことを<b>単一行に上書き</b>で記録する。</p>
 *
 * <h2>正直な現状の価値（隠さない）</h2>
 * <p><b>VBA の10分プルタイマーは誰も起動していない。</b>
 * {@code SyncToWeb.bas} に {@code StartWebPull}/{@code StartFullSync} は定義されているが、
 * これを呼ぶ箇所がどこにも無く、{@code Workbook_Open()} は空である。
 * したがって現状ここに入るのは<b>ユーザー操作起点のアクセスだけ</b>で、
 * 定期的な鼓動ではない。「最後に人が Excel から何か操作した時刻」に近い。
 * この信号の価値は、将来 VBA 側が定期プルを有効にするかどうかに依存する
 * （VBA は開発凍結中なので、それはオーナー判断になる）。</p>
 *
 * <p>そのため {@code SyncHealthService} ではこれを<b>補助信号</b>に留め、
 * ハートビートが無ければ従来の同期ラグ判定にそのままフォールバックする。</p>
 *
 * <h2>安さ・非ブロッキング性</h2>
 * <ul>
 *   <li>短間隔の連打は<b>プロセス内で間引く</b>（既定60秒）。ポーリング経路なので
 *       毎回 UPSERT を撃つ必要はない。単一 EC2 インスタンス運用のため
 *       プロセス内カウンタで足りる。</li>
 *   <li>記録は {@code REQUIRES_NEW} で独立コミットする — 呼び出し元の
 *       読み取りトランザクションに巻き込まない/巻き込まれない。</li>
 *   <li>失敗は握って {@code log.debug}。<b>監視のための書き込みが
 *       業務エンドポイントを落とすことは絶対にしない。</b></li>
 * </ul>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class VbaHeartbeatService {

    private final VbaChannelHeartbeatMapper heartbeatMapper;

    /** 記録の最小間隔（秒）。0 以下で間引きなし */
    @Value("${app.vba-heartbeat.min-interval-seconds:60}")
    private long minIntervalSeconds;

    @Value("${app.vba-heartbeat.enabled:true}")
    private boolean enabled;

    /** 最後に DB へ書いた時刻（epoch milli）。プロセス内の間引き用 */
    private final AtomicLong lastWrittenAtMillis = new AtomicLong(0L);

    /**
     * VBA 読み取り経路の到達を記録する。呼び出し側は結果を見ない（fire-and-forget）。
     *
     * @param endpoint 診断用のエンドポイント名（例: {@code vba-pull}）
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void touch(String endpoint) {
        if (!enabled) return;
        long now = System.currentTimeMillis();
        long last = lastWrittenAtMillis.get();
        if (minIntervalSeconds > 0 && last > 0 && now - last < minIntervalSeconds * 1000L) {
            return;   // 間引き（ポーリング経路を毎回書きに行かない）
        }
        if (!lastWrittenAtMillis.compareAndSet(last, now)) {
            return;   // 同時到達 — 片方が書けば十分
        }
        try {
            heartbeatMapper.touch(LocalDateTime.now(), endpoint);
        } catch (Exception e) {
            // 監視の書き込みが業務エンドポイントを落とすことは絶対にしない
            log.debug("VBAハートビートの記録に失敗（無視して続行）: endpoint={} error={}",
                    endpoint, e.getMessage());
        }
    }
}
