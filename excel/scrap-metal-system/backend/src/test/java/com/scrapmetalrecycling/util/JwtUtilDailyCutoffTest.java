package com.scrapmetalrecycling.util;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * ログインは毎日 4:00（JST）で切れる（大王 2026-11-16 問答卡「全按推荐」・登録頁改版①）。
 * 以前は発行から 24 時間で、柜台は毎日午後に開単の途中で締め出されていた。
 */
@DisplayName("JWT の期限: 次の 4:00（JST）と設定上限の早いほう")
class JwtUtilDailyCutoffTest {

    private static final String SECRET = "daily-cutoff-test-secret-0123456789abcdef-xx";
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final long DAY = 86_400_000L;

    private static Instant jst(String local) {
        return ZonedDateTime.parse(local + "+09:00[Asia/Tokyo]").toInstant();
    }

    private static Instant expiryOf(JwtUtil util) {
        String token = util.generateToken(1L, "試験", "OPERATOR");
        Claims c = Jwts.parser().verifyWith(Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8)))
                .clockSkewSeconds(Long.MAX_VALUE / 1000).build().parseSignedClaims(token).getPayload();
        return c.getExpiration().toInstant();
    }

    @Test
    @DisplayName("朝 8 時に入れば翌朝 4 時まで（午後に切れない）")
    void morningLoginLastsUntilNextFourAm() {
        JwtUtil util = new JwtUtil(SECRET, DAY, Clock.fixed(jst("2026-11-16T08:00:00"), JST));
        assertThat(expiryOf(util)).isEqualTo(jst("2026-11-17T04:00:00"));
    }

    @Test
    @DisplayName("前日の午後に入っても、今日の 4 時で切れる（24 時間待たない）")
    void afternoonLoginEndsAtNextFourAm() {
        JwtUtil util = new JwtUtil(SECRET, DAY, Clock.fixed(jst("2026-11-16T15:32:00"), JST));
        assertThat(expiryOf(util)).isEqualTo(jst("2026-11-17T04:00:00"));
    }

    @Test
    @DisplayName("境目: 3:59 は同じ日の 4:00、ちょうど 4:00 は翌日の 4:00")
    void boundaryAroundFourAm() {
        assertThat(JwtUtil.nextDailyCutoff(jst("2026-11-16T03:59:59"))).isEqualTo(jst("2026-11-16T04:00:00"));
        assertThat(JwtUtil.nextDailyCutoff(jst("2026-11-16T04:00:00"))).isEqualTo(jst("2026-11-17T04:00:00"));
        assertThat(JwtUtil.nextDailyCutoff(jst("2026-11-16T04:00:01"))).isEqualTo(jst("2026-11-17T04:00:00"));
    }

    @Test
    @DisplayName("JVM が UTC で動いても JST の 4 時で切る")
    void independentOfJvmZone() {
        JwtUtil util = new JwtUtil(SECRET, DAY, Clock.fixed(jst("2026-11-16T08:00:00"), ZoneId.of("UTC")));
        assertThat(expiryOf(util)).isEqualTo(jst("2026-11-17T04:00:00"));
    }

    @Test
    @DisplayName("設定の上限（app.auth.jwt-expiration）のほうが短ければ、そちらが勝つ")
    void configuredLimitStillCaps() {
        JwtUtil util = new JwtUtil(SECRET, 3_600_000L, Clock.fixed(jst("2026-11-16T08:00:00"), JST));
        assertThat(expiryOf(util)).isEqualTo(jst("2026-11-16T09:00:00"));
    }
}
