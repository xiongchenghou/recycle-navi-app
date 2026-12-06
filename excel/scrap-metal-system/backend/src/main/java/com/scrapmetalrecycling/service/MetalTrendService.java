package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.MetalTrendMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.MetalTrend;
import com.scrapmetalrecycling.util.MetalTrend.Payload;
import com.scrapmetalrecycling.util.MetalTrend.Point;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * お客様に見せる「相場のうごき」頁（大王 2026-11-19 問答卡）の材料を集める。読むだけ。
 *
 * <p>ログインなしの口から呼ばれるので、<b>誰が何回叩いても DB へ行くのは {@link #TTL_MILLIS} に 1 回</b>
 * （応答をまるごと覚えておく）。相場は 1 日に数回しか変わらず、買取価格の改定が数分遅れて映っても困らない。</p>
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class MetalTrendService {

    /** 応答を覚えておく時間。 */
    static final long TTL_MILLIS = 5 * 60 * 1000L;

    private final MetalTrendMapper mapper;

    private volatile Cached cached;

    private record Cached(Payload payload, long loadedAt) {
    }

    /** いまの応答（覚えている物が新しければそれ）。材料が取れなければ、前の応答か空 —— 客の前で 500 を出さない。 */
    public Payload current() {
        return current(System.currentTimeMillis(), JstBusinessDate.today());
    }

    Payload current(long nowMillis, LocalDate today) {
        Cached c = cached;
        if (c != null && nowMillis - c.loadedAt() < TTL_MILLIS) {
            return c.payload();
        }
        synchronized (this) {
            c = cached;
            if (c != null && nowMillis - c.loadedAt() < TTL_MILLIS) {
                return c.payload();
            }
            try {
                Payload fresh = load(today);
                cached = new Cached(fresh, nowMillis);
                return fresh;
            } catch (Exception e) {
                log.warn("相場のうごき頁の材料を読めませんでした {}", e.toString());
                // 失敗も TTL のあいだ覚える（落ちている DB を匿名の連打で叩き続けない）
                Payload fallback = c != null ? c.payload() : MetalTrend.empty();
                cached = new Cached(fallback, nowMillis);
                return fallback;
            }
        }
    }

    private Payload load(LocalDate today) {
        LocalDate from = today.minusDays(MetalTrend.SERIES_DAYS);
        // 銅は自社建値（JX 金属）が本命。国際相場（LME 換算）と混ぜない
        List<Point> jx = MetalTrend.points(mapper.series("COPPER", MetalMarketReportService.JX_SOURCE, from, today));
        List<Point> lmeCopper =
                MetalTrend.points(mapper.series("COPPER", MetalsApiService.METALS_API_SOURCE, from, today));
        List<Point> copper = MetalTrend.preferFirst(jx, lmeCopper);
        Map<String, List<Point>> metals = new LinkedHashMap<>();
        metals.put("COPPER", copper);
        metals.put("ALUMINUM",
                MetalTrend.points(mapper.series("ALUMINUM", MetalsApiService.METALS_API_SOURCE, from, today)));
        metals.put("NICKEL",
                MetalTrend.points(mapper.series("NICKEL", MetalsApiService.METALS_API_SOURCE, from, today)));
        // 「更新日」は実際に取れた行の日付で決める（下で足す「今日まで続く」点は数えない）
        String asOf = MetalTrend.asOf(metals);
        if (copper == jx) {
            // 建値は改定日にしか行が無い。次の改定まで同じ値が続く形へ直す（LME 換算は毎日の値なので直さない）。
            // 🔴 延ばすのは「どれかの相場が実際に取れた最後の日」まで —— 取得が止まっているのに「今日も同じ値」と言わない
            //    （建値の取得が生きているかは行からは分からない。毎日取れる LME 換算の行を、系統が動いている証拠に使う）
            Map<String, List<Point>> seen = new LinkedHashMap<>(metals);
            seen.put("LME_COPPER", lmeCopper);
            String alive = MetalTrend.asOf(seen);
            LocalDate through = alive == null ? today : LocalDate.parse(alive);
            metals.put("COPPER", MetalTrend.hold(jx, through.isAfter(today) ? today : through));
        }

        var products = MetalTrend.productRows(mapper.publicProducts());
        var changes = MetalTrend.changeRows(
                mapper.priceChanges(today.minusDays(MetalTrend.CHANGE_WINDOW_DAYS).atStartOfDay()));
        return new Payload(asOf, metals, MetalTrend.groups(products, changes, today));
    }
}
