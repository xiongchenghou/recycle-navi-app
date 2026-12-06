package com.scrapmetalrecycling.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.lang.NonNull;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * 要求を受けた瞬間を控える（無感監視 第 4 歩・大王 2026-11-20「系统自己记＋补缺」）。
 *
 * <p>開単頁の軌跡は待ち時間をブラウザの時計でしか持っておらず、遅いときに「サーバーが遅いのか・回線か・画面か」が
 * 分けられなかった。ここで受けた時刻を要求の属性に置き、{@link ServerTimingAdvice} が本文を書く直前に
 * 経過 ms を {@link #HEADER} で返す（CORS の exposedHeaders に載せてある＝別オリジンの前端が読める）。</p>
 *
 * <ul>
 *   <li>新しい表は作らない。記録は前端の軌跡（{@code pc_trace_events.meta.srvMs}）に載る。</li>
 *   <li>🔴 <b>本文を溜めない</b>（ContentCachingResponseWrapper は使わない）—— PDF・ZIP の大きな本文や長ポーリングの
 *       非同期の応答を抱え込むと、記録のためにメモリ（堆 512MB）と待ち時間を食う。頭を付けられない経路
 *       （本文の無い応答・拦截器が直接書く 401）は頭が無いだけで、要求は何も変わらない。</li>
 *   <li>一番外側で受ける（{@link Ordered#HIGHEST_PRECEDENCE}）—— 認証の拦截器・CORS の処理まで含めた時間にする。</li>
 * </ul>
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class ServerTimingFilter extends OncePerRequestFilter {

    /** 応答の頭の名前（前端 {@code api/requestId.ts} の {@code SERVER_MS_HEADER} と同じ字） */
    public static final String HEADER = "X-Server-Ms";
    static final String START_ATTR = ServerTimingFilter.class.getName() + ".startNanos";

    @Override
    protected void doFilterInternal(@NonNull HttpServletRequest request, @NonNull HttpServletResponse response,
                                    @NonNull FilterChain chain) throws ServletException, IOException {
        if (request.getAttribute(START_ATTR) == null) request.setAttribute(START_ATTR, System.nanoTime());
        chain.doFilter(request, response);
    }

    /** 受けてからの ms。控えが無ければ null（この濾過器を通らなかった要求） */
    public static Long elapsedMs(HttpServletRequest request) {
        Object v = request == null ? null : request.getAttribute(START_ATTR);
        if (!(v instanceof Long start)) return null;
        long ms = (System.nanoTime() - start) / 1_000_000L;
        return ms < 0 ? 0L : ms;
    }
}
