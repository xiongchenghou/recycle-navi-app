package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

import java.util.Optional;

/**
 * Outbox の真の worker（Codex 審査 #3）。
 *
 * <p>これまで {@link PriceOutboxDispatcher#dispatchOnce()} はテストから手で呼ぶしか
 * なかった —— つまり本番では Outbox に積んでも<b>誰も送らない</b>。ここが定期撃発する。</p>
 *
 * <h2>既定では 1 通も出ない、は変わらない</h2>
 * <p>publisher が無効（既定）のあいだ、dispatchOnce は SKIPPED を返すだけで
 * 行にも触らない。worker を接続しても「外発は既定で関閉」の性質は崩れない。</p>
 *
 * <h2>1 tick の仕事</h2>
 * <ol>
 *   <li>死んだ INFLIGHT の租約回収（crash 後の再送可能化）</li>
 *   <li>送れる行を上限件数まで直列に捌く。SKIPPED（無効・停止中）や空になったら止める</li>
 * </ol>
 * <p>401/403 で停まった行（FAILED + next_attempt_at NULL）は claim の条件が拾わないので、
 * worker が回り続けても<b>認証拒否を無限再送しない</b>。</p>
 */
/*
 * 【Codex 復審 P2-8】テストでは既定で<b>起動しない</b>。
 *
 * 以前は @SpringBootTest のたびに本物の定時ジョブが動き、context を閉じた後も
 * Testcontainers の（既に閉じた）データソースを掴んで走り続けていた。
 * Surefire は 30 秒待って fork JVM を強制終了する —— テストは緑でも
 * 「終わっていない」状態で、しかもログに他所のエラーが混ざる。
 * 定時実行そのものを検証したいテストは、この property を true にするか
 * tick メソッドを直接呼ぶ（そちらのほうが決定的でもある）。
 */
@ConditionalOnProperty(name = "app.public-price.scheduler.enabled", havingValue = "true",
        matchIfMissing = true)
@Service
@Slf4j
public class PriceOutboxScheduler {

    private final PriceOutboxDispatcher dispatcher;
    private final PublicationRevisionService revisions;
    private final int maxPerTick;
    private final long reservationStaleMinutes;

    public PriceOutboxScheduler(PriceOutboxDispatcher dispatcher,
                                PublicationRevisionService revisions,
                                @Value("${app.public-price.dispatcher.max-per-tick:10}") int maxPerTick,
                                @Value("${app.public-price.reservation-reconciler.stale-minutes:15}") long reservationStaleMinutes) {
        this.dispatcher = dispatcher;
        this.revisions = revisions;
        this.maxPerTick = maxPerTick;
        this.reservationStaleMinutes = reservationStaleMinutes;
    }

    @Scheduled(fixedDelayString = "${app.public-price.dispatcher.poll-ms:30000}",
               initialDelayString = "${app.public-price.dispatcher.initial-delay-ms:15000}")
    public void tick() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("官網への価格送り")) return;
        try {
            if (dispatcher.isPaused()) {
                return;   // リセット前提の停止中は租約回収も含めて何も触らない
            }
            int recovered = dispatcher.recoverStaleInflight();
            if (recovered > 0) {
                log.warn("Outbox worker: INFLIGHT 租約を {} 件回収した", recovered);
            }
            for (int i = 0; i < maxPerTick; i++) {
                Optional<PriceOutboxDispatcher.DispatchOutcome> outcome = dispatcher.dispatchOnce();
                if (outcome.isEmpty() || outcome.get().isSkipped()) {
                    return;
                }
            }
            log.info("Outbox worker: 1 tick の上限（{} 件）に達した。残りは次の tick で送る", maxPerTick);
        } catch (Exception e) {
            // worker がここで死ぬと誰も送らなくなる。次の tick に賭ける（全 @Scheduled 共通の形）
            log.error("Outbox worker の tick に失敗しました", e);
        }
    }

    /**
     * revision 予約の crash reconciler（Codex 審査 #9）。
     *
     * <p>第 1 段の COMMIT と主事務の間で落ちると RESERVED とヘッドの busy が残り、
     * 以後の preview / confirm が永遠に弾かれる。時間で切って ABANDONED にする
     * （理由つき —— 説明できない欠番を作らない）。</p>
     */
    @Scheduled(fixedDelayString = "${app.public-price.reservation-reconciler.poll-ms:300000}",
               initialDelayString = "${app.public-price.reservation-reconciler.initial-delay-ms:60000}")
    public void reconcileReservations() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("価格予約の回収")) return;
        try {
            if (dispatcher.isPaused()) {
                return;
            }
            int n = revisions.reconcileStaleReservations(
                    java.time.Duration.ofMinutes(reservationStaleMinutes));
            if (n > 0) {
                log.warn("crash reconciler: 取り残された予約を {} 件終結させた", n);
            }
        } catch (Exception e) {
            log.error("予約の crash reconciler に失敗しました", e);
        }
    }
}
