package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;

/**
 * 🔴 試験の「今日」とサーバーの業務日を<b>同じ時計</b>から取るための固定時計（2026-10-22 CI 赤の再発防止）。
 *
 * <p>試験が {@code LocalDate.now(Asia/Tokyo)}（壁時計）で今日を握り、門（{@code CashControlService} の
 * {@code Clock}）が別に業務日を評価すると、その間に JST 0 時を跨いだ便だけ「今日以外」として 409 / 422 で弾かれる
 * （CI run 39796493387・JST 00:00:10）。{@code @Import(FixedBusinessDayClock.class)} で時計を
 * JST 23:59:59.999 に止め、試験の日付は {@link #TODAY} から取る。</p>
 */
@TestConfiguration
public class FixedBusinessDayClock {

    /** JST 2026-10-22 23:59:59.999 —— 日付が変わる直前。別々の時計を読めば、ここで必ず食い違う */
    public static final Instant NOW = Instant.parse("2026-10-22T14:59:59.999Z");

    /** サーバーの業務日と同じ「今日」 */
    public static final LocalDate TODAY = NOW.atZone(JstBusinessDate.ZONE).toLocalDate();

    @Bean
    @Primary
    Clock fixedBusinessDayClock() {
        return Clock.fixed(NOW, ZoneOffset.UTC);
    }
}
