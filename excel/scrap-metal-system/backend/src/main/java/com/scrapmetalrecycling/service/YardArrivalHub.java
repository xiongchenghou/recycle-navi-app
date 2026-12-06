package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.async.DeferredResult;

import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/**
 * 「来車の並びが変わった」を開単の画面へ知らせる（{@link ScaleReadingHub}・{@link SharedWorkChangeHub} と同じ形）。
 *
 * <p>持つのは番号だけ。来車そのものは毎回 DB から読む（{@link YardArrivalService#snapshot}）。
 * 番号を進めるのは<b>書き終えた後</b> —— 先に進めると、起こされた待ち手がまだ無い行を読んで
 * 古い並びを「最新」として持ち帰る。</p>
 *
 * <p>伝票が出来て車が並びから消える・窓から古い車が落ちる、は番号を進めない。
 * 待ち手は {@link #MAX_WAIT_MS} で必ず今の並びを持ち帰るので、そこで追いつく。</p>
 */
@Component
@Slf4j
public class YardArrivalHub {

    /** 待ちの上限。nginx の 60 秒より十分短く（{@link ScaleReadingHub#MAX_WAIT_MS} と同じ）。 */
    public static final long MAX_WAIT_MS = 25_000;

    /** 再起動をまたいで番号を使い回さない（前の起動の「3」と今の「3」を同じと見ない）。 */
    private final String boot = UUID.randomUUID().toString().substring(0, 8);
    private final AtomicLong version = new AtomicLong();
    private final CopyOnWriteArrayList<Runnable> waiters = new CopyOnWriteArrayList<>();

    public String token() {
        return boot + ":" + version.get();
    }

    /** 並びが変わった。待ち手を起こす。呼ぶのは DB へ書き終えた後。 */
    public void bump() {
        version.incrementAndGet();
        for (Runnable waiter : waiters) {
            try {
                waiter.run();
            } catch (RuntimeException e) {
                // 1 人の待ち手の失敗で、残りの待ち手と呼び出し元（読み取り）を巻き込まない
                log.warn("yard arrival waiter failed type={}", e.getClass().getSimpleName());
            }
        }
    }

    /**
     * {@code known} から変わるまで最大 {@link #MAX_WAIT_MS} 待ち、{@code reply} で作った今の並びを返す。
     * 変わっていれば（初回・再起動を含む）即答。
     */
    public <T> DeferredResult<ResponseEntity<T>> await(String known, Supplier<T> reply) {
        DeferredResult<ResponseEntity<T>> deferred =
                new DeferredResult<>(MAX_WAIT_MS, (Supplier<ResponseEntity<T>>) () -> ResponseEntity.ok(reply.get()));
        if (known == null || !known.equals(token())) {
            deferred.setResult(ResponseEntity.ok(reply.get()));
            return deferred;
        }
        Runnable waiter = () -> {
            if (known.equals(token()) || deferred.isSetOrExpired()) return;
            try {
                deferred.setResult(ResponseEntity.ok(reply.get()));
            } catch (RuntimeException e) {
                deferred.setErrorResult(e);
            }
        };
        deferred.onCompletion(() -> waiters.remove(waiter));
        waiters.add(waiter);
        // 判定と登録の隙に進んだ番号を取りこぼさない一度きりの再確認
        waiter.run();
        return deferred;
    }

    int waiterCount() {
        return waiters.size();
    }
}
