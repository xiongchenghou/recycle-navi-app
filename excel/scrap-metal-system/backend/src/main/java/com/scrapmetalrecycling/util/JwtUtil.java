package com.scrapmetalrecycling.util;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.Date;

public class JwtUtil {

    /** トークン世代のクレーム名（{@code auth_token_epoch} と突き合わせる） */
    public static final String TOKEN_EPOCH_CLAIM = "te";
    /** 人ごとの世代（V222〔仮番〕・裁定 305）。無いトークンは 1（上線で誰も落とさない） */
    public static final String OPERATOR_EPOCH_CLAIM = "oe";
    /** クレームを持たない古いトークンの扱い */
    public static final long LEGACY_TOKEN_EPOCH = 1L;

    /**
     * 毎日この時刻（JST）でログインを切る（大王 2026-11-16 問答卡「全按推荐」・登録頁改版①）。
     * 以前は「発行から 24 時間」で、柜台は毎日午後の一番忙しい時間に開単の途中で
     * ログイン画面へ戻されていた（11-06〜11-15 実測 15:32→16:07）。朝の開店で 1 度入れば、その日は切れない。
     */
    public static final LocalTime DAILY_CUTOFF = LocalTime.of(4, 0);

    private final SecretKey key;
    private final long expirationMs;
    private final Clock clock;

    public JwtUtil(String secret, long expirationMs) {
        this(secret, expirationMs, Clock.system(JstBusinessDate.ZONE));
    }

    public JwtUtil(String secret, long expirationMs, Clock clock) {
        // HS256 には 256bit 以上の鍵が必須。短い鍵をゼロ埋めで水増しすると
        // 実効エントロピーが激減するため、fail-fast で起動を拒否する。
        byte[] keyBytes = secret.getBytes(StandardCharsets.UTF_8);
        if (keyBytes.length < 32) {
            throw new IllegalStateException(
                    "JWT_SECRET は32バイト(32文字)以上が必須です。現在: " + keyBytes.length + " バイト");
        }
        this.key = Keys.hmacShaKeyFor(keyBytes);
        this.expirationMs = expirationMs;
        this.clock = clock;
    }

    /**
     * 次の {@link #DAILY_CUTOFF}（JST）。ちょうど 4:00 に発行したら翌日の 4:00。
     * 夜中 3 時台に入った人は 4 時に 1 度入り直す（その時刻に開単している人はいない・草稿の代価欄どおり）。
     */
    public static Instant nextDailyCutoff(Instant now) {
        ZonedDateTime local = now.atZone(JstBusinessDate.ZONE);
        ZonedDateTime cutoff = local.toLocalDate().atTime(DAILY_CUTOFF).atZone(JstBusinessDate.ZONE);
        if (!cutoff.isAfter(local)) cutoff = cutoff.plusDays(1);
        return cutoff.toInstant();
    }

    /**
     * 有効期限 = 次の 4:00 と {@code app.auth.jwt-expiration}（既定 24 時間）の早いほう。
     * 設定値は上限として残す（試験や緊急時に短くできる）。
     */
    Instant expiryFor(Instant issuedAt) {
        Instant byCutoff = nextDailyCutoff(issuedAt);
        Instant byLimit = issuedAt.plusMillis(expirationMs);
        return byCutoff.isBefore(byLimit) ? byCutoff : byLimit;
    }

    public String generateToken(Long operatorId, String name, String role) {
        return generateToken(operatorId, name, role, 1L);
    }

    /**
     * トークン世代つきの発行（V44）。
     *
     * <p>9/1 リセットは operators を {@code TRUNCATE ... RESTART IDENTITY} するので、
     * 発行済みトークンの {@code sub=1} がリセット後の<b>別人</b>に当たる。
     * DB 側の世代を上げれば、発行済みトークンを一斉に無効化できる。</p>
     */
    public String generateToken(Long operatorId, String name, String role, long tokenEpoch) {
        return generateToken(operatorId, name, role, tokenEpoch, LEGACY_TOKEN_EPOCH);
    }

    /**
     * 全社の世代＋人ごとの世代つきの発行（V222〔仮番〕）。
     * 停止・役割の変更・パスワード再設定・強制ログアウトで人ごとの世代が上がると、その人のトークンだけが落ちる。
     */
    public String generateToken(Long operatorId, String name, String role, long tokenEpoch, long operatorEpoch) {
        Instant issued = clock.instant();
        Date now = Date.from(issued);
        Date expiry = Date.from(expiryFor(issued));

        return Jwts.builder()
                .subject(String.valueOf(operatorId))
                .claim("name", name)
                .claim("role", role)
                .claim(TOKEN_EPOCH_CLAIM, tokenEpoch)
                .claim(OPERATOR_EPOCH_CLAIM, operatorEpoch)
                .issuedAt(now)
                .expiration(expiry)
                .signWith(key)
                .compact();
    }

    /**
     * トークンに載っている世代。<b>クレームが無い古いトークンは世代 1 とみなす</b>
     * （この機構を入れた瞬間に全員ログアウトさせないため。リセットで世代が 2 になれば一緒に死ぬ）。
     */
    public static long tokenEpochOf(Claims claims) {
        return epochClaim(claims, TOKEN_EPOCH_CLAIM);
    }

    /** トークンに載っている人ごとの世代。クレームが無い古いトークンは 1 */
    public static long operatorEpochOf(Claims claims) {
        return epochClaim(claims, OPERATOR_EPOCH_CLAIM);
    }

    private static long epochClaim(Claims claims, String name) {
        Object raw = claims.get(name);
        if (raw instanceof Number n) return n.longValue();
        if (raw instanceof String s) {
            try {
                return Long.parseLong(s);
            } catch (NumberFormatException ignored) {
                return LEGACY_TOKEN_EPOCH;
            }
        }
        return LEGACY_TOKEN_EPOCH;
    }

    public Claims parseToken(String token) {
        return Jwts.parser()
                .verifyWith(key)
                .build()
                .parseSignedClaims(token)
                .getPayload();
    }

    public boolean isValid(String token) {
        try {
            parseToken(token);
            return true;
        } catch (JwtException | IllegalArgumentException e) {
            return false;
        }
    }
}
