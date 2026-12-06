package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

/**
 * カウンター受付端末（iPad）の登録簿（V93）。
 *
 * <p>この系の他の設備通路（{@code X-Scanner-Key} / {@code X-Yard-Key}）は
 * <b>通路ごとに 1 本の共有鍵</b>を env で持つ。カウンターだけ作りが違う理由は
 * <b>1 台ずつ無効化できないといけない</b>から（裁定 63-4 / 67-1）——
 * 共有鍵だと 1 台失くしただけで全端末を作り直すことになる。</p>
 *
 * <p>そのため資格は<b>行</b>として持ち、照合はこのサービスがやる。
 * {@code JwtAuthFilter} は「この経路は JWT ではなく設備通路」を判定するだけで、
 * 資格そのものは見ない（見るには DB を引く必要があり、フィルタでやる仕事ではない）。</p>
 *
 * <h2>平文のコードはこの系に 1 度しか存在しない</h2>
 * <p>{@link #issue} の戻り値がその 1 度。DB には lookup と verifier しか残らないので、
 * <b>後から「あの端末のコードは何だったか」を答えることはできない</b>。
 * 失くしたら無効化して新しく発行する（それが正しい）。</p>
 *
 * <p>時刻はアプリが JST で書く（RDS の {@code now()} は UTC で 9 時間ずれる）。</p>
 */
@Service
@Slf4j
public class CounterDeviceService {

    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final int NAME_MAX = 64;
    private static final int NOTE_MAX = 200;

    private final JdbcTemplate jdbc;
    private final CounterCodeHasher hasher;

    public CounterDeviceService(JdbcTemplate jdbc, CounterCodeHasher hasher) {
        this.jdbc = jdbc;
        this.hasher = hasher;
    }

    /** 画面へ返す 1 台ぶん。<b>コードは含まない</b>（存在しないので返しようがない）。 */
    public record DeviceRow(UUID id, String deviceName, String kind, String status,
                            LocalDateTime issuedAt, String issuedBy, LocalDateTime expiresAt,
                            LocalDateTime lastSeenAt, String agentNote,
                            LocalDateTime revokedAt, String revokedBy) {}

    /** 発行の戻り。{@code plainCode} は<b>この 1 回きり</b>（QR にして端末へ渡す）。 */
    public record IssuedDevice(DeviceRow device, String plainCode) {}

    /** 照合を通った端末。通っていなければそもそも返らない。 */
    public record VerifiedDevice(UUID id, String deviceName, String kind) {}

    // ================================================================
    // 発行・一覧・無効化（ADMIN の設定画面）
    // ================================================================

    /**
     * 端末を登録して資格コードを 1 本発行する。
     *
     * @param kind PRIMARY（常用機）/ SPARE（予備機）/ DAY_PASS（当日限り）
     * @throws IllegalStateException pepper 未設定（弱い資格を作らせない）
     */
    @Transactional
    public IssuedDevice issue(String deviceName, String kind, String issuedBy) {
        hasher.requireConfigured();
        String name = clip(deviceName, NAME_MAX);
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("端末の名前を入れてください（例: 受付①）");
        }
        String normalizedKind = normalizeKind(kind);
        if (issuedBy == null || issuedBy.isBlank()) {
            throw new IllegalArgumentException("発行した操作員が特定できません");
        }

        String code = hasher.newCode();
        String salt = hasher.newSalt();
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(JST);
        // 当日限りの合鍵は「その日の終わり」まで。長期資格は期限を持たない
        LocalDateTime expiresAt = "DAY_PASS".equals(normalizedKind)
                ? LocalDate.now(JST).plusDays(1).atStartOfDay()
                : null;

        jdbc.update("INSERT INTO counter_devices "
                        + "(id, device_name, kind, code_salt, code_hash, code_lookup, status, "
                        + " issued_at, issued_by, expires_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)",
                id, name, normalizedKind, salt,
                hasher.verifier(code, salt), hasher.lookup(code),
                now, clip(issuedBy, NAME_MAX), expiresAt);

        // 誰がいつどの端末を登録したかはログに残してよい（個人情報ではない）。コードは絶対に出さない
        log.info("counter device issued id={} name={} kind={} by={}", id, name, normalizedKind, issuedBy);
        return new IssuedDevice(
                new DeviceRow(id, name, normalizedKind, "ACTIVE", now, issuedBy, expiresAt,
                        null, null, null, null),
                code);
    }

    /**
     * その日の回（{@code counter_shifts}）に入った iPad の資格を 1 本作る（V123・大王 2026-09-21 / 09-27）。
     *
     * <p>名前は聞かない —— 呼ぶ側が「1 台目」「2 台目」を渡す。期限は持たない（回が閉じれば {@link #verify} が落とす）。</p>
     */
    @Transactional
    public IssuedDevice issueForShift(UUID shiftId, String deviceName, String issuedBy, UUID registeredTerminalId) {
        hasher.requireConfigured();
        String code = hasher.newCode();
        String salt = hasher.newSalt();
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("INSERT INTO counter_devices "
                        + "(id, device_name, kind, code_salt, code_hash, code_lookup, status, "
                        + " issued_at, issued_by, shift_id, registered_terminal_id) "
                        + "VALUES (?, ?, 'PRIMARY', ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)",
                id, clip(deviceName, NAME_MAX), salt, hasher.verifier(code, salt), hasher.lookup(code),
                now, clip(issuedBy, NAME_MAX), shiftId, registeredTerminalId);
        log.info("counter device joined shift id={} shift={} name={}", id, shiftId, deviceName);
        return new IssuedDevice(
                new DeviceRow(id, deviceName, "PRIMARY", "ACTIVE", now, issuedBy, null, null, null, null, null),
                code);
    }

    /**
     * 登録簿。無効化したものも含めて返す（「いつ誰が切ったか」が読めないと運用できない）。
     * <b>消した（DELETED）端末だけは出さない</b>（V115）。
     */
    @Transactional(readOnly = true)
    public List<DeviceRow> list() {
        return jdbc.query("SELECT id, device_name, kind, status, issued_at, issued_by, expires_at, "
                        + "last_seen_at, agent_note, revoked_at, revoked_by "
                        + "FROM counter_devices WHERE status <> 'DELETED' ORDER BY status, issued_at DESC",
                (rs, n) -> new DeviceRow(
                        rs.getObject("id", UUID.class), rs.getString("device_name"),
                        rs.getString("kind"), rs.getString("status"),
                        rs.getObject("issued_at", LocalDateTime.class), rs.getString("issued_by"),
                        rs.getObject("expires_at", LocalDateTime.class),
                        rs.getObject("last_seen_at", LocalDateTime.class), rs.getString("agent_note"),
                        rs.getObject("revoked_at", LocalDateTime.class), rs.getString("revoked_by")));
    }

    /**
     * 1 台だけ無効化する（裁定 63-4: 予備機も長期資格を持つので、丸ごとではなく 1 台ずつ）。
     * 既に無効なものへの再実行は 0 行更新で素通り（冪等）。
     */
    @Transactional
    public void revoke(UUID deviceId, String revokedBy) {
        if (revokedBy == null || revokedBy.isBlank()) {
            throw new IllegalArgumentException("無効化した操作員が特定できません");
        }
        int changed = jdbc.update(
                "UPDATE counter_devices SET status = 'REVOKED', revoked_at = ?, revoked_by = ? "
                        + "WHERE id = ? AND status = 'ACTIVE'",
                LocalDateTime.now(JST), clip(revokedBy, NAME_MAX), deviceId);
        log.info("counter device revoke id={} by={} changed={}", deviceId, revokedBy, changed);
    }

    /** {@link #delete} の結果。画面が「消しました／履歴があるので隠しました」を言い分ける。 */
    public enum DeleteOutcome { DELETED, HIDDEN }

    /**
     * まだ使える端末か。<b>ACTIVE で、期限が無いか期限内</b>。
     * 期限の切れた当日限りの端末は ACTIVE のままでも照合を通らない（{@link #verify}）ので使えない側。
     */
    public static boolean isUsable(String status, LocalDateTime expiresAt, LocalDateTime now) {
        return "ACTIVE".equals(status) && (expiresAt == null || !now.isAfter(expiresAt));
    }

    /**
     * 使えなくなった端末を一覧から消す（V115・大王 2026-09-26 11:4x「没用的这些你得让我删除」）。
     *
     * <ul>
     *   <li>受付にも署名にも使われていない → <b>行ごと消す</b>（{@link DeleteOutcome#DELETED}）</li>
     *   <li>使われたことがある → <b>status=DELETED にして隠す</b>（{@link DeleteOutcome#HIDDEN}）。
     *       {@code counter_sessions.device_id} は NOT NULL の外部キーで、過去の受付・署名から
     *       「どの端末で受けたか」を引けなくなるのは困る</li>
     * </ul>
     * どちらの場合も {@code counter_device_audit} に 1 行残す（行ごと消した端末はここにしか残らない）。
     *
     * @throws ResourceNotFoundException 無い・既に消した
     * @throws IllegalStateException     まだ使える（先に無効化させる）
     */
    @Transactional
    public DeleteOutcome delete(UUID deviceId, String actor) {
        if (actor == null || actor.isBlank()) {
            throw new IllegalArgumentException("削除した操作員が特定できません");
        }
        List<Object[]> rows = jdbc.query(
                "SELECT device_name, status, expires_at FROM counter_devices WHERE id = ? FOR UPDATE",
                (rs, n) -> new Object[]{rs.getString("device_name"), rs.getString("status"),
                        rs.getObject("expires_at", LocalDateTime.class)},
                deviceId);
        if (rows.isEmpty() || "DELETED".equals(rows.getFirst()[1])) {
            throw new ResourceNotFoundException("受付端末が見つかりません");
        }
        String name = (String) rows.getFirst()[0];
        LocalDateTime now = LocalDateTime.now(JST);
        if (isUsable((String) rows.getFirst()[1], (LocalDateTime) rows.getFirst()[2], now)) {
            throw new IllegalStateException("使える端末は消せません。先に無効化してください");
        }

        int sessionsCount = count("SELECT count(*) FROM counter_sessions WHERE device_id = ?", deviceId);
        int signaturesCount = count("SELECT count(*) FROM counter_signatures WHERE device_id = ?", deviceId);
        String who = clip(actor, NAME_MAX);
        DeleteOutcome outcome;
        if (sessionsCount == 0 && signaturesCount == 0) {
            jdbc.update("DELETE FROM counter_devices WHERE id = ?", deviceId);
            outcome = DeleteOutcome.DELETED;
        } else {
            jdbc.update("UPDATE counter_devices SET status = 'DELETED', deleted_at = ?, deleted_by = ? "
                    + "WHERE id = ?", now, who, deviceId);
            outcome = DeleteOutcome.HIDDEN;
        }
        jdbc.update("INSERT INTO counter_device_audit (device_id, device_name, action, sessions_count, "
                        + " signatures_count, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                deviceId, name, outcome == DeleteOutcome.DELETED ? "DELETE" : "HIDE",
                sessionsCount, signaturesCount, who, now);
        log.info("counter device {} id={} name={} sessions={} signatures={} by={}",
                outcome, deviceId, name, sessionsCount, signaturesCount, actor);
        return outcome;
    }

    private int count(String sql, Object arg) {
        Integer n = jdbc.queryForObject(sql, Integer.class, arg);
        return n == null ? 0 : n;
    }

    // ================================================================
    // 照合（設備通路）
    // ================================================================

    /**
     * 端末が名乗ったコードを照合する。
     *
     * <p>通らない理由（存在しない・無効化済み・期限切れ・pepper 未設定）を
     * <b>呼び出し側へ区別して返さない</b> —— 外から総当たりする相手に
     * 「この資格は存在するが失効している」を教える必要が無い。</p>
     *
     * <p>⚠️ {@code code_lookup} で行を引いてから {@code code_hash} を照合する 2 段。
     * 索引に当たっただけでは通さない（行ごとの salt が効くのはこの 2 段目）。</p>
     */
    @Transactional(readOnly = true)
    public Optional<VerifiedDevice> verify(String plainCode) {
        if (plainCode == null || plainCode.isBlank() || !hasher.isConfigured()) {
            return Optional.empty();
        }
        /* 🔴 その日の回に属し、回が開いている端末だけ（V123・大王 2026-09-21）。
           回に属さない端末（今までの恒久登録）・回が閉じた端末は通さない */
        List<Object[]> rows = jdbc.query(
                "SELECT d.id, d.device_name, d.kind, d.code_salt, d.code_hash, d.expires_at "
                        + "FROM counter_devices d JOIN counter_shifts sh ON sh.id = d.shift_id AND sh.purpose = 'OCR' "
                        + "WHERE d.code_lookup = ? AND d.status = 'ACTIVE' AND sh.closed_at IS NULL",
                (rs, n) -> new Object[]{
                        rs.getObject("id", UUID.class), rs.getString("device_name"),
                        rs.getString("kind"), rs.getString("code_salt"), rs.getString("code_hash"),
                        rs.getObject("expires_at", LocalDateTime.class)},
                hasher.lookup(plainCode));
        if (rows.isEmpty()) return Optional.empty();

        Object[] row = rows.getFirst();
        String salt = (String) row[3];
        String storedHash = (String) row[4];
        // ⚠️ CHAR(n) は回読で空白詰めされて返る（CLAUDE.md の既知の罠）。必ず trim してから比べる
        String expected = hasher.verifier(plainCode, salt == null ? "" : salt.trim());
        if (storedHash == null || !constantTimeEquals(expected, storedHash.trim())) {
            return Optional.empty();
        }
        LocalDateTime expiresAt = (LocalDateTime) row[5];
        if (expiresAt != null && LocalDateTime.now(JST).isAfter(expiresAt)) {
            return Optional.empty();   // 当日限りの合鍵が日を跨いだ
        }
        return Optional.of(new VerifiedDevice((UUID) row[0], (String) row[1], (String) row[2]));
    }

    /**
     * OCR 平板が最後にどこ（接続元の番地）から来たか。大王 2026-10-19。
     *
     * <p>PC「今日の受付」と送り先の選択の「同じネットワーク／別のネットワーク」の材料。
     * 🔴 <b>DB に残さない</b>（番地そのものを記録しない・画面にも出さない）。再起動で消えても、
     * 平板は輪詢のたびに名乗り直すので 25 秒ほどで戻る。</p>
     */
    public record DeviceSighting(String source) {}

    private static final int SIGHTINGS_MAX = 2_000;
    private final java.util.Map<UUID, DeviceSighting> sightings = new java.util.concurrent.ConcurrentHashMap<>();

    public void noteSighting(UUID deviceId, String source) {
        if (deviceId == null) return;
        if (sightings.size() >= SIGHTINGS_MAX && !sightings.containsKey(deviceId)) sightings.clear();
        String src = source == null || source.isBlank() ? null : source.trim();
        sightings.put(deviceId, new DeviceSighting(src));
    }

    public Optional<DeviceSighting> sightingOf(UUID deviceId) {
        return deviceId == null ? Optional.empty() : Optional.ofNullable(sightings.get(deviceId));
    }

    /**
     * PC の受付端末頁の「いま更新」（大王 2026-10-27「营业中不换版」の手動の出口）。
     *
     * <p>音を鳴らせる iPad は営業中に新しい版へ自動で入れ替わらない（読み込み直すと次に誰かが触るまで
     * 頁の声が出ない）。急ぎの直しを届けるときだけ管理者が押す。</p>
     *
     * <p>🔴 <b>DB に残さない</b>（{@link #sightings} と同じ）。依頼は {@link #RELOAD_REQUEST_TTL} の間
     * 輪詢のたびに同じ番号で配り、iPad は果たした番号を覚えて 2 度目を無視する ——
     * 応答が 1 回届かなくても次の輪詢で届く。再起動で消えたら押し直すだけ。</p>
     */
    public record ReloadRequest(String id, java.time.Instant expiresAt) {}

    static final java.time.Duration RELOAD_REQUEST_TTL = java.time.Duration.ofMinutes(10);
    private final java.util.Map<UUID, ReloadRequest> reloadRequests = new java.util.concurrent.ConcurrentHashMap<>();

    /** 依頼を立てて番号を返す。同じ端末へ押し直せば新しい番号（もう一度読み込み直す） */
    public String requestReload(UUID deviceId, java.time.Instant now) {
        if (deviceId == null) throw new IllegalArgumentException("deviceId");
        if (reloadRequests.size() >= SIGHTINGS_MAX && !reloadRequests.containsKey(deviceId)) reloadRequests.clear();
        String id = UUID.randomUUID().toString();
        reloadRequests.put(deviceId, new ReloadRequest(id, now.plus(RELOAD_REQUEST_TTL)));
        return id;
    }

    /** 輪詢の応答に載せる番号。期限が切れていれば捨てて null */
    public String reloadRequestFor(UUID deviceId, java.time.Instant now) {
        if (deviceId == null) return null;
        ReloadRequest r = reloadRequests.get(deviceId);
        if (r == null) return null;
        if (!now.isBefore(r.expiresAt())) {
            reloadRequests.remove(deviceId, r);
            return null;
        }
        return r.id();
    }

    /**
     * 生存痕跡。{@code last_seen_at} は<b>長ポーリングの待ち始めに 1 回だけ</b>打たれる ——
     * 待っている間は進まないので、オフライン判定はその待ち時間より長くしておくこと
     * （{@code CounterSessionService.maxLongPollMillis} が頭を押さえている）。
     */
    @Transactional
    public void touch(UUID deviceId, String agentNote) {
        jdbc.update("UPDATE counter_devices SET last_seen_at = ?, agent_note = ? WHERE id = ?",
                LocalDateTime.now(JST), clip(agentNote, NOTE_MAX), deviceId);
    }

    // ================================================================

    private static String normalizeKind(String kind) {
        String k = kind == null ? "PRIMARY" : kind.trim().toUpperCase(Locale.ROOT);
        if (!k.equals("PRIMARY") && !k.equals("SPARE") && !k.equals("DAY_PASS")) {
            throw new IllegalArgumentException("端末の種別は PRIMARY / SPARE / DAY_PASS のいずれかです");
        }
        return k;
    }

    /** 長さ差以外は定数時間（`JwtAuthFilter` の鍵照合と同じ作法）。 */
    private static boolean constantTimeEquals(String a, String b) {
        return java.security.MessageDigest.isEqual(
                a.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                b.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    static String clip(String s, int max) {
        if (s == null) return null;
        String t = s.trim();
        return t.length() <= max ? t : t.substring(0, max);
    }
}
