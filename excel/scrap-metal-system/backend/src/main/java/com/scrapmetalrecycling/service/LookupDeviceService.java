package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.exception.LookupDeviceException;
import com.scrapmetalrecycling.service.LookupDeviceRepository.CodeRow;
import com.scrapmetalrecycling.service.LookupDeviceRepository.DeviceRow;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayDeque;
import java.util.Base64;
import java.util.Deque;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 会社しらべ（kaisha.recycle-navi.co.jp）の端末認証（V98）。
 *
 * <h2>形</h2>
 * <ol>
 *   <li>ADMIN が注文システムで<b>登録コード</b>を発行（{@link #issueCode}）— 15 分・1 回限り</li>
 *   <li>老板娘がその端末で 1 回入力（{@link #activate}）— 端末は<b>長期令牌</b>を受け取り Cookie に持つ</li>
 *   <li>以後は Cookie（または頭 {@code X-Lookup-Device}）で通る（{@link #authenticate}）</li>
 * </ol>
 *
 * <h2>規律</h2>
 * <ul>
 *   <li><b>DB にはコードも令牌もハッシュしか置かない。</b> 原文はこのクラスの外へ出るまでしか生きない</li>
 *   <li><b>通路が閉じていれば（{@code app.lookup.enabled=false}）何もかも通らない</b>（fail-closed。VBA/スキャナ鍵と同じ）</li>
 *   <li>401 の本文は固定文 —— 入力されたコードも「どこまで合っていたか」も返さない</li>
 *   <li>時刻は {@link Clock} から取り、DB には明示的に書く（列に DEFAULT は無い）</li>
 * </ul>
 *
 * <p>MAC アドレスはブラウザから読めない（大王に説明済み・2026-09-16）。「この端末だけ」は
 * このコード→令牌の交換で表す。</p>
 */
@Service
@Slf4j
public class LookupDeviceService {

    public static final String COOKIE_NAME = "lookup_device";
    public static final String HEADER_NAME = "X-Lookup-Device";

    /** 登録コードの寿命。人が LINE で受け取って隣の部屋で打つ、に十分 */
    /**
     * 登録コードの有効期間。
     *
     * <p>🔴 <b>期限内なら何台でも登録できる</b>（大王の裁定 2026-09-16）。もとは「15 分・1 回限り」だったが、
     * 「記憶」はブラウザごとなので <b>同じスマホでも Safari で開き直すともう一度聞かれる</b> ——
     * そのたびにコードを発行し直すのは現実的でなかった（大王が実際に踏んだ）。
     * 1 枚で スマホ・Safari・家の PC・事務所の PC をまとめて登録できるようにする。</p>
     *
     * <p>引き換えに、24 時間のあいだコードを知っている人は端末を増やせる。守りは
     * ①期限が短い ②端末は 1 台ずつ停止できる ③照会そのものは車道の上限（8/分・1 日 300）で頭を押さえてある、の 3 つ。</p>
     */
    static final Duration CODE_TTL = Duration.ofHours(24);
    /** 端末令牌の寿命（大王裁定 2026-09-16: 180 日）。切れたらその端末でコードをもう 1 度 */
    public static final Duration TOKEN_TTL = Duration.ofDays(180);
    /** 端末名の列幅（V98 の VARCHAR(40)）。DB に判定させると 22001 で 500 になる */
    static final int LABEL_MAX = 40;
    /** 同じ IP からコードを外せる回数と、その窓 */
    static final int ACTIVATE_FAILURES_PER_WINDOW = 5;
    static final Duration ACTIVATE_FAILURE_WINDOW = Duration.ofHours(1);
    /** 最終使用の書き込み間隔。毎リクエスト UPDATE しない */
    static final Duration TOUCH_INTERVAL = Duration.ofMinutes(1);

    /** 紛らわしい 0/O/1/I を抜いた 32 字。8 字で 40 bit — IP ごと 5 回/時 の中では総当たりできない */
    private static final String CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final int CODE_LENGTH = 8;
    private static final String CODE_PREFIX = "KAISHA";

    /** 画面へ返す身元。{@code actor()} が監査ログと流量の鍵（{@code device:<id>}） */
    public record LookupPrincipal(long deviceId, String label) {
        public String actor() {
            return "device:" + deviceId;
        }
    }

    /** 発行直後にだけ原文を持つ。この record を保存しない・ログに出さない */
    public record IssuedCode(String code, String deviceLabel, LocalDateTime expiresAt) {
    }

    /** 登録直後にだけ令牌の原文を持つ。Cookie に載せたら捨てる */
    public record Activation(String token, LookupPrincipal principal) {
    }

    /** 管理画面向け（ハッシュを含まない） */
    public record DeviceView(long id, String label, LocalDateTime activatedAt, LocalDateTime lastSeenAt,
                             long requestCount, LocalDateTime revokedAt, String revokedBy,
                             String activatedIp, String lastSeenIp, String userAgent, String issuedBy) {
    }

    /** 履歴の 1 行（画面向け） */
    public record EventView(long id, Long deviceId, String deviceLabel, String kind,
                            LocalDateTime at, String ip, String detail) {
    }

    public record PendingCodeView(long id, String deviceLabel, String issuedBy,
                                  LocalDateTime issuedAt, LocalDateTime expiresAt) {
    }

    private final LookupDeviceRepository repo;
    private final boolean enabled;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();
    /** IP → 外した時刻（窓の中だけ） */
    private final Map<String, Deque<Instant>> activationFailures = new ConcurrentHashMap<>();
    /** 端末 id → 最後に last_seen を書いた時刻 */
    private final Map<Long, Instant> lastTouched = new ConcurrentHashMap<>();

    @Autowired
    public LookupDeviceService(LookupDeviceRepository repo,
                               @Value("${app.lookup.enabled:false}") boolean enabled) {
        this(repo, enabled, Clock.systemDefaultZone());
    }

    /** テスト用: 時計を差し替える */
    public LookupDeviceService(LookupDeviceRepository repo, boolean enabled, Clock clock) {
        this.repo = repo;
        this.enabled = enabled;
        this.clock = clock;
        log.info("会社しらべの端末通路: {}", enabled ? "OPEN" : "CLOSED（app.lookup.enabled=false）");
    }

    public boolean isEnabled() {
        return enabled;
    }

    // ────────────────────────────────────────────────────────────
    // 発行（ADMIN）
    // ────────────────────────────────────────────────────────────

    public IssuedCode issueCode(String label, String issuedBy) {
        String cleanLabel = requireLabel(label);
        String code = randomCode();
        LocalDateTime now = LocalDateTime.now(clock);
        LocalDateTime expiresAt = now.plus(CODE_TTL);
        repo.insertCode(sha256(code), cleanLabel, issuedBy, now, expiresAt);
        // 原文はログに出さない。誰が・どの端末名で・いつまで、だけ
        log.info("会社しらべ 登録コード発行 label=\"{}\" by={} expiresAt={}", cleanLabel, issuedBy, expiresAt);
        return new IssuedCode(CODE_PREFIX + "-" + code.substring(0, 4) + "-" + code.substring(4), cleanLabel, expiresAt);
    }

    // ────────────────────────────────────────────────────────────
    // 登録（端末）
    // ────────────────────────────────────────────────────────────

    /**
     * 登録コードを端末令牌に交換する。
     *
     * @param rawCode 人が打った形のまま（小文字・ハイフン・空白・KAISHA の有無は吸収する）
     * @param ip      監査用と回数制限の鍵
     */
    @Transactional
    public Activation activate(String rawCode, String ip) {
        return activate(rawCode, ip, null);
    }

    /** UA つき（誰が・何で繋いだかを残す。V100） */
    public Activation activate(String rawCode, String ip, String userAgent) {
        requireOpen();
        String ipKey = ip == null || ip.isBlank() ? "-" : ip;
        Instant now = clock.instant();
        if (tooManyFailures(ipKey, now)) {
            log.warn("会社しらべ 端末登録を回数で止めた ip={}", ipKey);
            throw new LookupDeviceException(HttpStatus.TOO_MANY_REQUESTS, "LOOKUP_ACTIVATE_THROTTLED",
                    "登録コードの入力を何度も間違えたため、しばらく受け付けられません。1時間ほど待つか、新しいコードを発行してもらってください。");
        }
        String core = normalizeCode(rawCode);
        Optional<CodeRow> found = core == null ? Optional.empty() : repo.findCodeByHash(sha256(core));
        LocalDateTime nowLocal = LocalDateTime.now(clock);
        if (found.isEmpty() || !found.get().expiresAt().isAfter(nowLocal)) {
            recordFailure(ipKey, now);
            log.warn("会社しらべ 端末登録の失敗 ip={} 理由={}", ipKey, found.isEmpty() ? "コード不一致" : "期限切れ");
            throw invalidCode();
        }
        CodeRow code = found.get();
        String token = randomToken();
        long deviceId = repo.insertDevice(code.deviceLabel(), sha256(token), nowLocal, ipKey,
                clip(userAgent, 300), code.issuedBy());
        // 2 台目以降は false（used_at は最初の 1 台の記録）。期限内なら何台でも通すので、これは失敗ではない
        repo.markCodeUsed(code.id(), deviceId, nowLocal);
        repo.insertEvent(deviceId, code.deviceLabel(), "ACTIVATE", nowLocal, ipKey,
                code.issuedBy() == null ? null : "コード発行: " + code.issuedBy());
        log.info("会社しらべ 端末登録 deviceId={} label=\"{}\" ip={}", deviceId, code.deviceLabel(), ipKey);
        return new Activation(token, new LookupPrincipal(deviceId, code.deviceLabel()));
    }

    // ────────────────────────────────────────────────────────────
    // 認証（毎リクエスト）
    // ────────────────────────────────────────────────────────────

    /** Cookie か頭の令牌から端末を特定する。特定できなければ empty（理由は言わない） */
    public Optional<LookupPrincipal> authenticate(HttpServletRequest request) {
        if (!enabled || request == null) return Optional.empty();
        String token = tokenFrom(request);
        if (token == null || token.isBlank()) return Optional.empty();
        Optional<DeviceRow> device = repo.findActiveDeviceByTokenHash(sha256(token));
        if (device.isEmpty()) return Optional.empty();
        DeviceRow row = device.get();
        LocalDateTime now = LocalDateTime.now(clock);
        if (row.activatedAt() != null && !row.activatedAt().plus(TOKEN_TTL).isAfter(now)) {
            log.info("会社しらべ 令牌の期限切れ deviceId={} label=\"{}\"", row.id(), row.label());
            return Optional.empty();
        }
        touchIfDue(row.id(), clock.instant(), now, clientIpOf(request));
        return Optional.of(new LookupPrincipal(row.id(), row.label()));
    }

    // ────────────────────────────────────────────────────────────
    // 管理（ADMIN）
    // ────────────────────────────────────────────────────────────

    public List<DeviceView> devices() {
        return repo.listDevices().stream()
                .map(d -> new DeviceView(d.id(), d.label(), d.activatedAt(), d.lastSeenAt(),
                        d.requestCount(), d.revokedAt(), d.revokedBy(),
                        d.activatedIp(), d.lastSeenIp(), d.activatedUserAgent(), d.issuedBy()))
                .toList();
    }

    public List<PendingCodeView> pendingCodes() {
        return repo.listPendingCodes(LocalDateTime.now(clock)).stream()
                .map(c -> new PendingCodeView(c.id(), c.deviceLabel(), c.issuedBy(), c.issuedAt(), c.expiresAt()))
                .toList();
    }

    public void revoke(long deviceId, String by) {
        if (!repo.revoke(deviceId, by, LocalDateTime.now(clock))) {
            throw new LookupDeviceException(HttpStatus.NOT_FOUND, "LOOKUP_DEVICE_NOT_FOUND",
                    "その端末は見つからないか、すでに停止しています。");
        }
        recordAdminEvent(deviceId, "REVOKE", by);
        log.info("会社しらべ 端末停止 deviceId={} by={}", deviceId, by);
    }

    /**
     * 停止を解く。<b>同じ令牌のまま戻る</b>ので、その端末は新しいコードなしで再び開ける。
     *
     * <p>大王の裁定 2026-09-16:「発行したら終わりで、こっちが何も出来ないのはおかしい」。
     * 止める・戻す・消すの 3 つを画面から握れるようにした。<b>失くした端末は「削除」</b>（令牌ごと消す）。</p>
     */
    public void resume(long deviceId, String by) {
        if (!repo.resume(deviceId)) {
            throw new LookupDeviceException(HttpStatus.NOT_FOUND, "LOOKUP_DEVICE_NOT_FOUND",
                    "その端末は見つからないか、止まっていません。");
        }
        recordAdminEvent(deviceId, "RESUME", by);
        log.info("会社しらべ 端末再開 deviceId={} by={}", deviceId, by);
    }

    /** 行ごと消す。令牌のハッシュも消えるので<b>元に戻せない</b>（その端末は新しいコードが要る） */
    public void delete(long deviceId, String by) {
        // 消す前に名前を控える —— 履歴は端末が消えても残す（何を見ていたかは消えたら二度と分からない）
        String label = repo.listDevices().stream().filter(d -> d.id() == deviceId).findFirst()
                .map(LookupDeviceRepository.DeviceRow::label).orElse("(削除済み)");
        if (!repo.delete(deviceId)) {
            throw new LookupDeviceException(HttpStatus.NOT_FOUND, "LOOKUP_DEVICE_NOT_FOUND",
                    "その端末は見つかりません。");
        }
        repo.insertEvent(null, label, "DELETE", LocalDateTime.now(clock), null, "操作: " + by);
        log.info("会社しらべ 端末削除 deviceId={} by={}", deviceId, by);
    }

    // ────────────────────────────────────────────────────────────
    // 小道具
    // ────────────────────────────────────────────────────────────

    private void requireOpen() {
        if (!enabled) {
            throw new LookupDeviceException(HttpStatus.SERVICE_UNAVAILABLE, "LOOKUP_DISABLED",
                    "会社しらべは現在利用できません（サーバ側で通路が閉じています）。管理者にお問い合わせください。");
        }
    }

    private static LookupDeviceException invalidCode() {
        return new LookupDeviceException(HttpStatus.UNAUTHORIZED, "LOOKUP_CODE_INVALID",
                "登録コードが違うか、期限切れです。大王に新しいコードを発行してもらってください。");
    }

    private static String requireLabel(String label) {
        String clean = label == null ? "" : label.strip();
        if (clean.isEmpty()) throw new IllegalArgumentException("端末名を入力してください");
        if (clean.length() > LABEL_MAX) {
            throw new IllegalArgumentException("端末名は" + LABEL_MAX + "文字以内で入力してください（現在 " + clean.length() + " 文字）");
        }
        return clean;
    }

    /** 人の入力を発行時の 8 字に戻す。形が合わなければ null（＝不一致として数える） */
    static String normalizeCode(String raw) {
        if (raw == null) return null;
        String upper = raw.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]", "");
        if (upper.startsWith(CODE_PREFIX)) upper = upper.substring(CODE_PREFIX.length());
        return upper.length() == CODE_LENGTH ? upper : null;
    }

    private String randomCode() {
        StringBuilder sb = new StringBuilder(CODE_LENGTH);
        for (int i = 0; i < CODE_LENGTH; i++) {
            sb.append(CODE_ALPHABET.charAt(random.nextInt(CODE_ALPHABET.length())));
        }
        return sb.toString();
    }

    private String randomToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static String sha256(String value) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 が使えない JVM", e);
        }
    }

    private static String tokenFrom(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies != null) {
            for (Cookie c : cookies) {
                if (COOKIE_NAME.equals(c.getName()) && c.getValue() != null && !c.getValue().isBlank()) {
                    return c.getValue();
                }
            }
        }
        return request.getHeader(HEADER_NAME);
    }

    private boolean tooManyFailures(String ip, Instant now) {
        Deque<Instant> q = activationFailures.get(ip);
        if (q == null) return false;
        synchronized (q) {
            while (!q.isEmpty() && q.peekFirst().isBefore(now.minus(ACTIVATE_FAILURE_WINDOW))) q.pollFirst();
            return q.size() >= ACTIVATE_FAILURES_PER_WINDOW;
        }
    }

    private void recordFailure(String ip, Instant now) {
        Deque<Instant> q = activationFailures.computeIfAbsent(ip, k -> new ArrayDeque<>());
        synchronized (q) {
            q.addLast(now);
        }
        if (activationFailures.size() > 1024) {
            activationFailures.entrySet().removeIf(e -> {
                synchronized (e.getValue()) {
                    return e.getValue().isEmpty()
                            || e.getValue().peekLast().isBefore(now.minus(ACTIVATE_FAILURE_WINDOW));
                }
            });
        }
    }

    private void touchIfDue(long deviceId, Instant now, LocalDateTime nowLocal, String ip) {
        Instant last = lastTouched.get(deviceId);
        if (last != null && last.plus(TOUCH_INTERVAL).isAfter(now)) return;
        lastTouched.put(deviceId, now);
        repo.touch(deviceId, nowLocal, ip);
    }

    /** 端末が国税庁を引いたことを履歴へ（controller が種類と中身を知っている） */
    public void recordLookup(LookupPrincipal principal, String kind, String ip, String detail) {
        if (principal == null) return;
        repo.insertEvent(principal.deviceId(), principal.label(), kind, LocalDateTime.now(clock),
                ip, clip(detail, 200));
    }

    /** 履歴（新しい順）。{@code deviceId} が null なら全端末ぶん */
    public List<EventView> events(Long deviceId, int limit) {
        return repo.listEvents(deviceId, limit).stream()
                .map(e -> new EventView(e.id(), e.deviceId(), e.deviceLabel(), e.kind(), e.at(), e.ip(), e.detail()))
                .toList();
    }

    private void recordAdminEvent(long deviceId, String kind, String by) {
        String label = repo.listDevices().stream().filter(d -> d.id() == deviceId).findFirst()
                .map(LookupDeviceRepository.DeviceRow::label).orElse("(不明)");
        repo.insertEvent(deviceId, label, kind, LocalDateTime.now(clock), null, "操作: " + by);
    }

    private static String clip(String value, int max) {
        if (value == null) return null;
        String trimmed = value.trim();
        if (trimmed.isEmpty()) return null;
        return trimmed.length() <= max ? trimmed : trimmed.substring(0, max);
    }

    /** 端末通路の IP（nginx 越し）。CompanyLookupController と同じ優先順 */
    private static String clientIpOf(HttpServletRequest request) {
        if (request == null) return null;
        String real = request.getHeader("X-Real-IP");
        if (real != null && !real.isBlank()) return real.trim();
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) return forwarded.split(",")[0].trim();
        return request.getRemoteAddr();
    }
}
