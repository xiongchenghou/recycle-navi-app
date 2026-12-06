package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;

/**
 * 秤の自動読取の開関（小秤・大秤・既定 OFF・ADMIN が切る・大王 2026-10-24「可随时切换」）。
 *
 * <p>長ポーリングは秤の値が変わるたび（最多 5 回/秒）に今の姿を作るので、毎回 DB を引かない。
 * {@link #TTL} だけ覚えて使い回す ——「切り替えたら 5 秒以内に各端へ効く」（方案 §1-2）。
 * この窓で切り替えたときは覚えを捨てて待ち手を起こすので即時。</p>
 */
@Service
public class ScaleSettingsService {
    public static final Duration TTL = Duration.ofSeconds(5);

    /** 切り下げ単位の上限（kg）。大秤でも 1 t 単位より粗くはしない */
    public static final BigDecimal MAX_STEP = new BigDecimal("1000");

    /** 単位（kg）は null ＝未設定（その秤は取り入れを断る） */
    public record Settings(boolean smallEnabled, boolean truckEnabled, BigDecimal smallStep, BigDecimal truckStep) {
        public boolean enabled(String source) {
            return "small".equals(source) ? smallEnabled : "truck".equals(source) && truckEnabled;
        }

        public BigDecimal step(String source) {
            return "small".equals(source) ? smallStep : "truck".equals(source) ? truckStep : null;
        }
    }

    private record Cached(Settings settings, Instant at) {}

    private final JdbcTemplate jdbc;
    private final ScaleReadingHub hub;
    private final Clock clock;
    private volatile Cached cached;

    /** 構築子が 2 つあるので、Spring が使う方を明示する（無いと起動で落ちる） */
    @Autowired
    public ScaleSettingsService(JdbcTemplate jdbc, ScaleReadingHub hub) {
        this(jdbc, hub, Clock.systemUTC());
    }

    ScaleSettingsService(JdbcTemplate jdbc, ScaleReadingHub hub, Clock clock) {
        this.jdbc = jdbc;
        this.hub = hub;
        this.clock = clock;
    }

    public Settings get() {
        Cached c = cached;
        Instant now = clock.instant();
        if (c != null && Duration.between(c.at(), now).compareTo(TTL) < 0) return c.settings();
        Settings s = jdbc.queryForObject(
                "SELECT small_enabled, truck_enabled, small_step, truck_step FROM scale_settings WHERE id = 1",
                (rs, i) -> new Settings(rs.getBoolean(1), rs.getBoolean(2), rs.getBigDecimal(3), rs.getBigDecimal(4)));
        cached = new Cached(s, now);
        return s;
    }

    /** 開関だけ変える（単位はそのまま） */
    public Settings update(Boolean small, Boolean truck, String actor) {
        return update(small, truck, null, null, actor);
    }

    /** null の項目は変えない。単位は {@link #validStep} を通らなければ {@link IllegalArgumentException} */
    public Settings update(Boolean small, Boolean truck, BigDecimal smallStep, BigDecimal truckStep, String actor) {
        if (smallStep != null && !validStep(smallStep)) throw new IllegalArgumentException("small_step");
        if (truckStep != null && !validStep(truckStep)) throw new IllegalArgumentException("truck_step");
        Settings before = get();
        boolean s = small == null ? before.smallEnabled() : small;
        boolean t = truck == null ? before.truckEnabled() : truck;
        BigDecimal ss = smallStep == null ? before.smallStep() : smallStep;
        BigDecimal ts = truckStep == null ? before.truckStep() : truckStep;
        jdbc.update("UPDATE scale_settings SET small_enabled = ?, truck_enabled = ?, small_step = ?, truck_step = ?, "
                        + "updated_at = ?, updated_by = ? WHERE id = 1",
                s, t, ss, ts, LocalDateTime.now(JstBusinessDate.ZONE), clip(actor));
        cached = null;
        hub.bump();
        return get();
    }

    /** 0 より大きく {@link #MAX_STEP} 以下、小数 1 桁まで（取り入れた値は小数 1 桁で持つ） */
    public static boolean validStep(BigDecimal step) {
        if (step == null || step.signum() <= 0 || step.compareTo(MAX_STEP) > 0) return false;
        return step.setScale(1, RoundingMode.DOWN).compareTo(step) == 0;
    }

    private static String clip(String v) {
        if (v == null) return "?";
        return v.length() <= 64 ? v : v.substring(0, 64);
    }
}
