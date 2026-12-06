package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * 固定端末の登録（V166・大王 2026-10-19 Q 窓の問答卡・最終草稿 v2）。OCR の受付端末と外場の DT3 が共用する。
 *
 * <ul>
 *   <li>🔴 登録した端末だけがつながる。端末は登録のとき 1 回だけ鍵（{@code term1.} + 32 バイト乱数）を受け取り、
 *       以後は鍵で入る。DB には lookup と verifier しか残さない（{@link CounterCodeHasher}・V93 と同じ持ち方）</li>
 *   <li>6 桁のコードは 10 分・1 回きり。{@code REGISTER}（登録してよい・今日だけにも使える）／{@code TODAY}（今日だけ）／
 *       {@code REKEY}（既存端末の鍵の作り直し）</li>
 *   <li>🔴 登録・作廃・鍵の作り直し・名前の変更は ADMIN だけ。今日だけのコードは操作員も出せる（後端で止める）</li>
 *   <li>台数の上限なし。長く来ない端末は放っておく（自動で消さない）</li>
 * </ul>
 *
 * <p>当日の資格（{@code counter_devices} / {@code field_terminals}）はこの型の外。作廃・鍵の作り直しの瞬間に
 * {@link RegisteredTerminalPurpose#onRevoked} で用途側に止めてもらう。</p>
 */
@Slf4j
@Service
public class RegisteredTerminalService {

    public static final String OCR = "OCR";
    public static final String FIELD = "FIELD";
    /** 店舗アプリ（店舗端の統一代理・V212〔仮番〕・大王 2026-11-11）。常駐する PC なので「今日だけ」が無い */
    public static final String STORE = "STORE";
    public static final String KEY_PREFIX = "term1.";
    /** 6 桁コードの寿命 */
    public static final int CODE_MINUTES = 10;
    public static final int NAME_MAX = 32;

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final SecureRandom RANDOM = new SecureRandom();

    public enum CodeKind { REGISTER, TODAY, REKEY }

    /** 端末側の選択（草稿 B「この端末をどう使いますか？」） */
    public enum Choice { REGISTER, TODAY }

    /** 鍵で確かめられた登録端末 */
    public record Registered(UUID id, String purpose, String name) {}

    /**
     * コードを使った結果。{@code plainKey} は登録・鍵の作り直しのときだけ（平文はこの 1 回しか無い）。
     * 今日だけは {@code terminalId} も {@code plainKey} も null。
     */
    public record Enrolled(CodeKind kind, UUID terminalId, String name, String plainKey) {
        public boolean todayOnly() { return terminalId == null; }
    }

    /** PC に出す 6 桁（出した瞬間だけ平文を持つ） */
    public record IssuedCode(UUID id, String purpose, CodeKind kind, String code, UUID targetTerminalId,
                             LocalDateTime expiresAt) {}

    /** まだ使える 6 桁（一覧用。平文は出さない） */
    public record OpenCode(UUID id, String purpose, CodeKind kind, UUID targetTerminalId, String issuedBy,
                           LocalDateTime issuedAt, LocalDateTime expiresAt) {}

    public record TerminalRow(UUID id, String purpose, String name, String status,
                              LocalDateTime registeredAt, String registeredBy, LocalDateTime rekeyedAt,
                              LocalDateTime lastSeenAt, LocalDateTime revokedAt, String revokedBy,
                              String revokedReason) {}

    /** コードが無い・期限切れ・使用済み・取り消し済み（どれかを言い分けない） */
    public static class NoSuchCodeException extends RuntimeException {
        public NoSuchCodeException() { super("コードが違うか、期限が切れています"); }
    }

    /** 同じ用途に同じ名前の端末がある */
    public static class DuplicateNameException extends RuntimeException {
        public DuplicateNameException(String name) { super("「" + name + "」はもう使われています。別の名前にしてください"); }
    }

    /** その操作はできない（今日だけのコードで登録しようとした・ADMIN 以外が登録のコードを出した 等） */
    public static class NotAllowedException extends RuntimeException {
        public NotAllowedException(String message) { super(message); }
    }

    public static class TerminalNotFoundException extends RuntimeException {
        public TerminalNotFoundException() { super("端末が見つかりません"); }
    }

    private final JdbcTemplate jdbc;
    private final CounterCodeHasher hasher;
    private final Map<String, RegisteredTerminalPurpose> purposes;

    public RegisteredTerminalService(JdbcTemplate jdbc, CounterCodeHasher hasher,
                                     List<RegisteredTerminalPurpose> purposes) {
        this.jdbc = jdbc;
        this.hasher = hasher;
        this.purposes = purposes == null ? Map.of()
                : purposes.stream().collect(Collectors.toMap(RegisteredTerminalPurpose::purpose, Function.identity()));
    }

    // ================================================================
    // 二段の上線（大王 2026-10-19「照你的两步走」）
    // ================================================================

    /** 会社設定「未登録の端末を通さない」。false の間は営業の回の 6 桁でも入れる（第 1 段） */
    @Transactional(readOnly = true)
    public boolean requireRegistered() {
        List<Boolean> v = jdbc.queryForList(
                "SELECT require_registered FROM terminal_registration_settings WHERE id = 1", Boolean.class);
        return !v.isEmpty() && Boolean.TRUE.equals(v.getFirst());
    }

    @Transactional
    public void setRequireRegistered(boolean on, String actor, String role) {
        requireAdmin(role, "「未登録の端末を通さない」は管理者だけが切り替えられます");
        jdbc.update("UPDATE terminal_registration_settings SET require_registered = ?, updated_at = ?, updated_by = ? "
                + "WHERE id = 1", on, LocalDateTime.now(JST), clip(actor, 64));
        log.info("terminal registration required={} by={}", on, actor);
    }

    // ================================================================
    // 6 桁のコード
    // ================================================================

    /**
     * PC が 6 桁を出す。{@code REGISTER} / {@code REKEY} は ADMIN だけ、{@code TODAY} は ADMIN と操作員。
     * 開いている受付の回のコードとも、まだ使える別のコードとも重ならない。
     */
    @Transactional
    public IssuedCode issueCode(String purpose, CodeKind kind, UUID targetTerminalId, String actor, String role) {
        String p = requirePurpose(purpose);
        if (kind == null) throw new IllegalArgumentException("コードの種類がありません");
        if (STORE.equals(p) && kind == CodeKind.TODAY) {
            throw new NotAllowedException("店舗アプリには「今日だけ」のコードがありません。登録のコードを出してください");
        }
        if (kind != CodeKind.TODAY) requireAdmin(role, "端末の登録・鍵の作り直しのコードは管理者だけが出せます");
        if (!"ADMIN".equals(role) && !"OPERATOR".equals(role)) throw new NotAllowedException("この操作はできません");
        if (kind == CodeKind.REKEY) {
            if (targetTerminalId == null) throw new IllegalArgumentException("鍵を作り直す端末を選んでください");
            Integer active = jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals WHERE id = ? AND purpose = ? "
                    + "AND status = 'ACTIVE'", Integer.class, targetTerminalId, p);
            if (active == null || active == 0) throw new TerminalNotFoundException();
        } else {
            targetTerminalId = null;
        }
        hasher.requireConfigured();
        LocalDateTime now = LocalDateTime.now(JST);
        retireExpired(now);
        String code = freshCode();
        UUID id = UUID.randomUUID();
        LocalDateTime expires = now.plusMinutes(CODE_MINUTES);
        jdbc.update("INSERT INTO terminal_enroll_codes (id, purpose, kind, target_terminal_id, code_lookup, "
                        + "issued_at, issued_by, issued_role, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                id, p, kind.name(), targetTerminalId, hasher.lookup(code), now, clip(actor, 64), role, expires);
        log.info("terminal enroll code issued id={} purpose={} kind={} by={}", id, p, kind, actor);
        return new IssuedCode(id, p, kind, code, targetTerminalId, expires);
    }

    /** 出したコードを取り消す。登録・鍵の作り直しのコードは ADMIN だけ */
    @Transactional
    public boolean cancelCode(UUID codeId, String actor, String role) {
        List<String> kinds = jdbc.queryForList("SELECT kind FROM terminal_enroll_codes WHERE id = ? "
                + "AND used_at IS NULL AND cancelled_at IS NULL FOR UPDATE", String.class, codeId);
        if (kinds.isEmpty()) return false;
        if (!CodeKind.TODAY.name().equals(kinds.getFirst())) requireAdmin(role, "このコードは管理者だけが取り消せます");
        jdbc.update("UPDATE terminal_enroll_codes SET cancelled_at = ? WHERE id = ?", LocalDateTime.now(JST), codeId);
        log.info("terminal enroll code cancelled id={} by={}", codeId, actor);
        return true;
    }

    /** まだ使える 6 桁 */
    @Transactional(readOnly = true)
    public List<OpenCode> openCodes(String purpose) {
        String p = requirePurpose(purpose);
        return jdbc.query("SELECT id, purpose, kind, target_terminal_id, issued_by, issued_at, expires_at "
                        + "FROM terminal_enroll_codes WHERE purpose = ? AND used_at IS NULL AND cancelled_at IS NULL "
                        + "AND expires_at > ? ORDER BY issued_at",
                (rs, n) -> new OpenCode(rs.getObject("id", UUID.class), rs.getString("purpose"),
                        CodeKind.valueOf(rs.getString("kind")), rs.getObject("target_terminal_id", UUID.class),
                        rs.getString("issued_by"), rs.getObject("issued_at", LocalDateTime.class),
                        rs.getObject("expires_at", LocalDateTime.class)),
                p, LocalDateTime.now(JST));
    }

    /** 出したコードがまだ使えるなら、その期限（使用済み・取り消し済み・期限切れは empty） */
    @Transactional(readOnly = true)
    public Optional<LocalDateTime> openCodeExpiry(UUID codeId) {
        if (codeId == null) return Optional.empty();
        return jdbc.queryForList("SELECT expires_at FROM terminal_enroll_codes WHERE id = ? AND used_at IS NULL "
                        + "AND cancelled_at IS NULL AND expires_at > ?", LocalDateTime.class, codeId, LocalDateTime.now(JST))
                .stream().findFirst();
    }

    /**
     * 打たれた 6 桁がこの用途の登録用コードか。<b>使わない・数えない</b>（empty ＝ 登録用コードではない。
     * 呼ぶ側はそのあとテストの回のコードを見る）。
     */
    @Transactional(readOnly = true)
    public Optional<CodeKind> peekCode(String purpose, String code) {
        if (!isSixDigits(code) || !hasher.isConfigured()) return Optional.empty();
        List<String> kinds = jdbc.queryForList("SELECT kind FROM terminal_enroll_codes WHERE code_lookup = ? "
                        + "AND purpose = ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?",
                String.class, hasher.lookup(code.trim()), requirePurpose(purpose), LocalDateTime.now(JST));
        return kinds.stream().findFirst().map(CodeKind::valueOf);
    }

    /** 6 桁がいずれかの用途のまだ使える登録用コードか（受付の回のコードと重ねないため） */
    @Transactional(readOnly = true)
    public boolean isOpenEnrollCode(String code) {
        if (!isSixDigits(code) || !hasher.isConfigured()) return false;
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM terminal_enroll_codes WHERE code_lookup = ? "
                + "AND used_at IS NULL AND cancelled_at IS NULL", Integer.class, hasher.lookup(code.trim()));
        return n != null && n > 0;
    }

    /**
     * コードを使う（行を押さえて 1 回きり）。
     * <ul>
     *   <li>{@code REGISTER} のコード: {@code choice} が REGISTER なら {@code name} で登録して鍵を返す。TODAY なら今日だけ</li>
     *   <li>{@code TODAY} のコード: 今日だけ。REGISTER を選ばれたら断る（{@link NotAllowedException}）</li>
     *   <li>{@code REKEY} のコード: {@code choice}・{@code name} は見ない。同じ行の鍵を替え、古い鍵の当日の資格を止める</li>
     * </ul>
     * 今日だけは<b>登録簿に何も書かない</b> —— 当日の資格は呼ぶ側（用途）が作る。
     * ⚠️ 今日だけを使う前に、呼ぶ側が営業の回の開きを確かめること（閉じていれば使わずに待たせる）。
     */
    @Transactional
    public Enrolled consumeCode(String purpose, String code, Choice choice, String name) {
        String p = requirePurpose(purpose);
        if (!isSixDigits(code) || !hasher.isConfigured()) throw new NoSuchCodeException();
        LocalDateTime now = LocalDateTime.now(JST);
        List<Object[]> rows = jdbc.query("SELECT id, kind, target_terminal_id, issued_by FROM terminal_enroll_codes "
                        + "WHERE code_lookup = ? AND purpose = ? AND used_at IS NULL AND cancelled_at IS NULL "
                        + "AND expires_at > ? FOR UPDATE",
                (rs, n) -> new Object[]{rs.getObject("id", UUID.class), rs.getString("kind"),
                        rs.getObject("target_terminal_id", UUID.class), rs.getString("issued_by")},
                hasher.lookup(code.trim()), p, now);
        if (rows.isEmpty()) throw new NoSuchCodeException();
        UUID codeId = (UUID) rows.getFirst()[0];
        CodeKind kind = CodeKind.valueOf((String) rows.getFirst()[1]);
        UUID target = (UUID) rows.getFirst()[2];
        // 登録した人＝コードを出した人（平板には人が居ない）。誰が端末を足したか後から辿れるように（Q 査読 #981・09-21 の教訓）
        String issuedBy = (String) rows.getFirst()[3];

        Enrolled result;
        if (kind == CodeKind.REKEY) {
            result = rekey(p, target, issuedBy, now);
        } else if (STORE.equals(p) && choice != Choice.REGISTER) {
            // 店舗アプリは登録するだけ（今日だけの資格を作る用途側が無い）。コードは使わずに断る
            throw new NotAllowedException("店舗アプリは登録して使います");
        } else if (choice == Choice.REGISTER) {
            if (kind == CodeKind.TODAY) {
                throw new NotAllowedException("このコードは今日だけ使えるコードです。登録するには管理者に登録のコードを出してもらってください");
            }
            result = register(p, name, issuedBy, now);
        } else {
            result = new Enrolled(kind, null, null, null);
        }
        jdbc.update("UPDATE terminal_enroll_codes SET used_at = ?, used_terminal_id = ? WHERE id = ?",
                now, result.terminalId(), codeId);
        log.info("terminal enroll code used id={} purpose={} kind={} terminal={}", codeId, p, kind, result.terminalId());
        return result;
    }

    private Enrolled register(String purpose, String rawName, String issuedBy, LocalDateTime now) {
        String name = normalizeName(rawName);
        Integer taken = jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals WHERE purpose = ? AND name = ? "
                + "AND status = 'ACTIVE'", Integer.class, purpose, name);
        if (taken != null && taken > 0) throw new DuplicateNameException(name);
        String key = newKey();
        String salt = hasher.newSalt();
        UUID id = UUID.randomUUID();
        try {
            jdbc.update("INSERT INTO registered_terminals (id, purpose, name, key_lookup, key_salt, key_verifier, "
                            + "status, registered_at, registered_by) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)",
                    id, purpose, name, hasher.lookup(key), salt, hasher.verifier(key, salt), now, issuedBy);
        } catch (DuplicateKeyException e) {
            throw new DuplicateNameException(name);
        }
        log.info("terminal registered id={} purpose={} name={}", id, purpose, name);
        return new Enrolled(CodeKind.REGISTER, id, name, key);
    }

    private Enrolled rekey(String purpose, UUID target, String issuedBy, LocalDateTime now) {
        List<String> names = jdbc.queryForList("SELECT name FROM registered_terminals WHERE id = ? AND purpose = ? "
                + "AND status = 'ACTIVE' FOR UPDATE", String.class, target, purpose);
        if (names.isEmpty()) throw new NoSuchCodeException();   // 出した後で作廃された
        String key = newKey();
        String salt = hasher.newSalt();
        jdbc.update("UPDATE registered_terminals SET key_lookup = ?, key_salt = ?, key_verifier = ?, rekeyed_at = ?, "
                        + "rekeyed_by = ? WHERE id = ?",
                hasher.lookup(key), salt, hasher.verifier(key, salt), now, issuedBy, target);
        purposeOf(purpose).ifPresent(h -> h.onRevoked(target, "鍵の作り直し"));
        log.info("terminal rekeyed id={} purpose={}", target, purpose);
        return new Enrolled(CodeKind.REKEY, target, names.getFirst(), key);
    }

    // ================================================================
    // 鍵
    // ================================================================

    /** 端末の鍵を確かめる。使える登録端末だけ（作廃・別の用途・知らない鍵は empty）。最後の接続を打つ */
    @Transactional
    public Optional<Registered> verifyKey(String purpose, String plainKey) {
        if (plainKey == null || !plainKey.startsWith(KEY_PREFIX) || plainKey.length() > 128 || !hasher.isConfigured()) {
            return Optional.empty();
        }
        String p = requirePurpose(purpose);
        List<Object[]> rows = jdbc.query("SELECT id, name, key_salt, key_verifier FROM registered_terminals "
                        + "WHERE key_lookup = ? AND purpose = ? AND status = 'ACTIVE'",
                (rs, n) -> new Object[]{rs.getObject("id", UUID.class), rs.getString("name"),
                        rs.getString("key_salt"), rs.getString("key_verifier")},
                hasher.lookup(plainKey), p);
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = rows.getFirst();
        // ⚠️ CHAR(n) は空白詰めで返る。trim してから比べる
        String expected = hasher.verifier(plainKey, ((String) row[2]).trim());
        if (!MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
                ((String) row[3]).trim().getBytes(StandardCharsets.UTF_8))) {
            return Optional.empty();
        }
        UUID id = (UUID) row[0];
        jdbc.update("UPDATE registered_terminals SET last_seen_at = ? WHERE id = ?", LocalDateTime.now(JST), id);
        return Optional.of(new Registered(id, p, (String) row[1]));
    }

    // ================================================================
    // 管理（ADMIN）
    // ================================================================

    /**
     * 一覧。最後の接続は {@code registered_terminals.last_seen_at}（鍵で入った時刻）と
     * 用途側の心跳（{@link RegisteredTerminalPurpose#lastHeartbeats}）の遅いほう
     */
    @Transactional(readOnly = true)
    public List<TerminalRow> list(String purpose) {
        Map<UUID, LocalDateTime> beats = purposeOf(purpose).map(RegisteredTerminalPurpose::lastHeartbeats).orElse(Map.of());
        return jdbc.query("SELECT id, purpose, name, status, registered_at, registered_by, rekeyed_at, last_seen_at, "
                        + "revoked_at, revoked_by, revoked_reason FROM registered_terminals WHERE purpose = ? "
                        + "ORDER BY (status = 'ACTIVE') DESC, registered_at",
                (rs, n) -> new TerminalRow(rs.getObject("id", UUID.class), rs.getString("purpose"),
                        rs.getString("name"), rs.getString("status"),
                        rs.getObject("registered_at", LocalDateTime.class), rs.getString("registered_by"),
                        rs.getObject("rekeyed_at", LocalDateTime.class),
                        later(rs.getObject("last_seen_at", LocalDateTime.class), beats.get(rs.getObject("id", UUID.class))),
                        rs.getObject("revoked_at", LocalDateTime.class), rs.getString("revoked_by"),
                        rs.getString("revoked_reason")),
                requirePurpose(purpose));
    }

    private static LocalDateTime later(LocalDateTime a, LocalDateTime b) {
        if (a == null) return b;
        if (b == null) return a;
        return a.isAfter(b) ? a : b;
    }

    /** 作廃。その端末に今日出た資格も同じトランザクションで止める（用途側の {@code onRevoked}） */
    @Transactional
    public void revoke(UUID terminalId, String reason, String actor, String role) {
        requireAdmin(role, "端末の作廃は管理者だけができます");
        String why = reason == null || reason.isBlank() ? "管理者が作廃" : clip(reason.trim(), 200);
        List<String> ps = jdbc.queryForList("SELECT purpose FROM registered_terminals WHERE id = ? AND status = 'ACTIVE' "
                + "FOR UPDATE", String.class, terminalId);
        if (ps.isEmpty()) throw new TerminalNotFoundException();
        jdbc.update("UPDATE registered_terminals SET status = 'REVOKED', revoked_at = ?, revoked_by = ?, revoked_reason = ? "
                + "WHERE id = ?", LocalDateTime.now(JST), clip(actor, 64), why, terminalId);
        // 出ていた鍵の作り直しのコードも使えなくする
        jdbc.update("UPDATE terminal_enroll_codes SET cancelled_at = ? WHERE target_terminal_id = ? "
                + "AND used_at IS NULL AND cancelled_at IS NULL", LocalDateTime.now(JST), terminalId);
        purposeOf(ps.getFirst()).ifPresent(h -> h.onRevoked(terminalId, why));
        log.info("terminal revoked id={} by={}", terminalId, actor);
    }

    @Transactional
    public void rename(UUID terminalId, String rawName, String actor, String role) {
        requireAdmin(role, "端末の名前は管理者だけが変えられます");
        String name = normalizeName(rawName);
        List<String> ps = jdbc.queryForList("SELECT purpose FROM registered_terminals WHERE id = ? AND status = 'ACTIVE' "
                + "FOR UPDATE", String.class, terminalId);
        if (ps.isEmpty()) throw new TerminalNotFoundException();
        Integer taken = jdbc.queryForObject("SELECT COUNT(*) FROM registered_terminals WHERE purpose = ? AND name = ? "
                + "AND status = 'ACTIVE' AND id <> ?", Integer.class, ps.getFirst(), name, terminalId);
        if (taken != null && taken > 0) throw new DuplicateNameException(name);
        jdbc.update("UPDATE registered_terminals SET name = ? WHERE id = ?", name, terminalId);
        log.info("terminal renamed id={} by={}", terminalId, actor);
    }

    public Optional<RegisteredTerminalPurpose> purposeOf(String purpose) {
        return Optional.ofNullable(purposes.get(purpose));
    }

    // ================================================================

    /** 名前の正規化: 前後の空白を落とし、空・長すぎは断る */
    public static String normalizeName(String raw) {
        String t = raw == null ? "" : raw.strip().replaceAll("\\s+", " ");
        if (t.isEmpty()) throw new IllegalArgumentException("端末の名前を入れてください");
        if (t.length() > NAME_MAX) throw new IllegalArgumentException("端末の名前は " + NAME_MAX + " 字までです");
        return t;
    }

    private static String newKey() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return KEY_PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static boolean isSixDigits(String code) {
        return code != null && code.trim().matches("\\d{6}");
    }

    private static void requireAdmin(String role, String message) {
        if (!"ADMIN".equals(role)) throw new NotAllowedException(message);
    }

    private static String requirePurpose(String purpose) {
        if (OCR.equals(purpose) || FIELD.equals(purpose) || STORE.equals(purpose)) return purpose;
        throw new IllegalArgumentException("用途が違います: " + purpose);
    }

    /** 期限が切れた未使用のコードを片付ける（まだ使える 6 桁の一意索引を空ける） */
    private void retireExpired(LocalDateTime now) {
        jdbc.update("UPDATE terminal_enroll_codes SET cancelled_at = ? WHERE used_at IS NULL AND cancelled_at IS NULL "
                + "AND expires_at <= ?", now, now);
    }

    /** まだ使えるコード・開いている受付の回のコードと重ならない 6 桁 */
    private String freshCode() {
        for (int i = 0; i < 20; i++) {
            String code = String.format("%06d", RANDOM.nextInt(1_000_000));
            Integer shift = jdbc.queryForObject("SELECT COUNT(*) FROM counter_shifts WHERE closed_at IS NULL AND code = ?",
                    Integer.class, code);
            if ((shift == null || shift == 0) && !isOpenEnrollCode(code)) return code;
        }
        throw new IllegalStateException("コードを作れませんでした。もう一度押してください");
    }

    private static String clip(String s, int max) {
        if (s == null) return null;
        String t = s.trim();
        return t.length() <= max ? t : t.substring(0, max);
    }
}
