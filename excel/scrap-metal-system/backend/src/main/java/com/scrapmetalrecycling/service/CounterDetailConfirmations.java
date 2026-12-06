package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;

import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 明細の確認（V134）の読み書きと判定を 1 か所に集める。
 *
 * <p>大王 2026-10-06: 販売の iPad は客が「確認」し「署名」する。買取は本人確認の署名が前の段で済んでいるので
 * 明細後は「確認しました」だけ。どちらも<b>確認したあと、PC の係員が「iPad を閉じる」を押すまで iPad は明細を出し続ける</b>
 * （印刷・出納帳へ記入・無操作の 3 分では閉じない）。この「出し続ける状態」を {@code 常駐} と呼ぶ。</p>
 *
 * <p>🔴 常駐 ＝ 閉じておらず（{@code closed_at IS NULL}）、古くなっていない（{@code invalidated_at IS NULL}）確認の行がある。
 * 判定は SQL 断片 {@link #activeExists} <b>1 か所</b>に寄せる —— 掃除・印刷解放・端末の返答・次の受付の拒否が
 * それぞれ別の式を持つと、1 つだけ直して iPad が居座る／消える形ができる。</p>
 *
 * <p>⚠️ 販売でも {@code counter_sessions.signed_at / details_confirmed_at / submitted_*} は書かない
 * （本人確認の法定列に架空の時刻を作らない・09-28 裁定）。</p>
 */
public final class CounterDetailConfirmations {

    private CounterDetailConfirmations() {}

    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    public static final String KIND_SALE = "SALE";
    public static final String KIND_PURCHASE = "PURCHASE";
    public static final String CLOSED_BY_PC = "PC_CLOSED";
    public static final String CLOSED_SHIFT_END = "SHIFT_END";
    public static final String CLOSED_FORCE = "FORCE_RELEASE";

    private static final int MAX_PNG_BYTES = 2 * 1024 * 1024;
    private static final byte[] PNG_MAGIC = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};

    /** 常駐中の確認が在る、という SQL 断片。{@code sessionIdExpr} は受付の id を指す式（例: {@code "s.id"}）。 */
    public static String activeExists(String sessionIdExpr) {
        return "EXISTS (SELECT 1 FROM counter_detail_confirmations dc WHERE dc.session_id = " + sessionIdExpr
                + " AND dc.closed_at IS NULL AND dc.invalidated_at IS NULL)";
    }

    public static boolean active(JdbcTemplate jdbc, UUID sessionId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT " + activeExists("?"), Boolean.class, sessionId));
    }

    /** その受付の最後の確認が、PC（または日終い）に閉じられたか（古くなって捨てられたものは数えない） */
    public static boolean closed(JdbcTemplate jdbc, UUID sessionId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM counter_detail_confirmations WHERE session_id = ? "
                        + "AND closed_at IS NOT NULL)", Boolean.class, sessionId));
    }

    /** 次のお客様を渡そうとしたが、前のお客様の確認画面が iPad に出たまま。PC が「前の画面を閉じて渡しますか？」と確かめる */
    public static class IpadResidentException extends IllegalStateException {
        public static final String CODE = "IPAD_RESIDENT";
        private final UUID residentSessionId;
        public IpadResidentException(UUID residentSessionId) {
            super("前のお客様の確認画面が iPad に出たままです。「iPad を閉じる」を押してから、次のお客様を渡してください");
            this.residentSessionId = residentSessionId;
        }
        public UUID getResidentSessionId() { return residentSessionId; }
    }

    /** この端末に出たままの常駐の受付 id（居なければ empty） */
    public static Optional<UUID> residentOnDeviceId(JdbcTemplate jdbc, UUID deviceId) {
        return jdbc.queryForList("SELECT s.id FROM counter_sessions s WHERE s.device_id = ? "
                        + "AND s.status IN ('IN_PROGRESS','COMPLETED') AND " + activeExists("s.id")
                        + " ORDER BY s.created_at DESC LIMIT 1", UUID.class, deviceId).stream().findFirst();
    }

    /** この端末に、まだ閉じられていない常駐が居るか（居れば次のお客様を渡せない・PC が先に閉じる） */
    public static boolean residentOnDevice(JdbcTemplate jdbc, UUID deviceId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM counter_sessions s WHERE s.device_id = ? "
                        + "AND s.status IN ('IN_PROGRESS','COMPLETED') AND " + activeExists("s.id") + ")",
                Boolean.class, deviceId));
    }

    /** 営業日の終わり（次の日の 0 時 JST）。常駐の最長の居座り */
    public static LocalDateTime endOfBusinessDay(LocalDateTime now) {
        return now.toLocalDate().plusDays(1).atStartOfDay();
    }

    /** 明細が直されて版が変わった: いまの確認は古い。履歴は残す */
    public static int invalidate(JdbcTemplate jdbc, UUID sessionId, LocalDateTime now) {
        return jdbc.update("UPDATE counter_detail_confirmations SET invalidated_at = ? "
                        + "WHERE session_id = ? AND closed_at IS NULL AND invalidated_at IS NULL",
                now, sessionId);
    }

    /**
     * 版（rev）の<b>指紋</b>。{@code confirmed_rev} には版そのものではなくこれを書く。
     *
     * <p>🔴 版は前端 {@code counterDetailsRevision()} の JSON（<b>明細の中身ぜんぶ</b>）で、何百字にもなる。
     * 列は {@code VARCHAR(64)}（V136・適用済みで変えない）なので、そのまま書くと
     * {@code value too long for type character varying(64)} で確認が 500 になる（2026-10-07 本番 P0・巻き戻し）。
     * SHA-256 の 16 進は常に 64 文字。<b>書く側も比べる側も必ずこの関数を通す</b>（生の rev と指紋を比べない）。</p>
     */
    public static String revFingerprint(String rev) {
        return sha256(rev.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    /** 有効な確認が確認した版の<b>指紋</b>（無ければ empty）。版そのものは DB に無い —— 比べるなら {@link #activeRevIs} */
    public static Optional<String> activeRev(JdbcTemplate jdbc, UUID sessionId) {
        return jdbc.queryForList("SELECT confirmed_rev FROM counter_detail_confirmations "
                        + "WHERE session_id = ? AND closed_at IS NULL AND invalidated_at IS NULL",
                String.class, sessionId).stream().findFirst();
    }

    /** 有効な確認が、この版（{@code rev}）を確認したものか */
    public static boolean activeRevIs(JdbcTemplate jdbc, UUID sessionId, String rev) {
        return rev != null && activeRev(jdbc, sessionId).filter(revFingerprint(rev)::equals).isPresent();
    }

    /** 買取: 客が明細を確認した（署名なし）。同じ版の確認が既に有効なら何もしない（重ね打ち） */
    public static void recordPurchase(JdbcTemplate jdbc, UUID sessionId, UUID deviceId, String rev, Long total,
                                      LocalDateTime now) {
        if (rev == null || rev.isBlank()) return;   // 版の無い明細（旧い PC）は常駐させない＝従来どおり
        if (activeRevIs(jdbc, sessionId, rev)) return;
        invalidate(jdbc, sessionId, now);
        jdbc.update("INSERT INTO counter_detail_confirmations "
                        + "(id, session_id, device_id, kind, confirmed_at, confirmed_rev, confirmed_total) "
                        + "VALUES (?,?,?,?,?,?,?)",
                UUID.randomUUID(), sessionId, deviceId, KIND_PURCHASE, now, revFingerprint(rev), total);
    }

    /** 販売: 確認＋署名。署名の画像は PNG だけを受ける */
    public record SaleSignature(byte[] png, int width, int height, int points, int strokes) {}

    public static SaleSignature decodeSignature(String base64, Integer width, Integer height,
                                                Integer points, Integer strokes) {
        if (base64 == null || base64.isBlank()) throw new IllegalArgumentException("署名の画像が空です");
        String body = base64;
        int comma = body.indexOf(',');
        if (body.startsWith("data:") && comma > 0) body = body.substring(comma + 1);
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(body.replaceAll("\\s", ""));
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("署名の画像が読めません");
        }
        if (bytes.length > MAX_PNG_BYTES) throw new IllegalArgumentException("署名の画像が大きすぎます");
        if (bytes.length < PNG_MAGIC.length) throw new IllegalArgumentException("署名の画像が壊れています");
        for (int i = 0; i < PNG_MAGIC.length; i++)
            if (bytes[i] != PNG_MAGIC[i]) throw new IllegalArgumentException("署名の画像が PNG ではありません");
        int w = width == null ? 0 : width, h = height == null ? 0 : height;
        int p = points == null ? 0 : points, s = strokes == null ? 0 : strokes;
        if (p <= 0 || s <= 0) throw new IllegalArgumentException("署名が書かれていません");
        if (w <= 0 || h <= 0) throw new IllegalArgumentException("署名の大きさが不正です");
        return new SaleSignature(bytes, w, h, p, s);
    }

    public static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** PC が読む 1 件の要約（画像は別口） */
    public record View(String kind, LocalDateTime confirmedAt, Long confirmedTotal, boolean hasSignature,
                       boolean ipadShowing, LocalDateTime closedAt, String closedReason, boolean stale,
                       Long autoCloseInMs, boolean reshowable, boolean ipadBusy) {
        /**
         * 印刷を出してから自動で閉じるまでの残り・「再表示」できるか・iPad が次の接客で塞がっているか（裁定 253〔仮番〕）。
         * autoCloseInMs は印刷を出していなければ null。
         */
        public View withAutoClose(Long autoCloseInMs, boolean reshowable, boolean ipadBusy) {
            return new View(kind, confirmedAt, confirmedTotal, hasSignature, ipadShowing, closedAt, closedReason, stale,
                    autoCloseInMs, reshowable, ipadBusy);
        }
    }

    /** 最新の確認 1 件（古くなったものだけ在る場合は stale=true で返す。無ければ empty） */
    public static Optional<View> view(JdbcTemplate jdbc, UUID sessionId) {
        List<View> rows = jdbc.query(
                "SELECT kind, confirmed_at, confirmed_total, (signature_png IS NOT NULL) AS has_sig, "
                        + "closed_at, closed_reason, invalidated_at, "
                        + "(SELECT status FROM counter_sessions s WHERE s.id = session_id) AS session_status "
                        + "FROM counter_detail_confirmations "
                        + "WHERE session_id = ? ORDER BY confirmed_at DESC LIMIT 1",
                (rs, n) -> new View(rs.getString("kind"),
                        rs.getObject("confirmed_at", LocalDateTime.class),
                        rs.getObject("confirmed_total", Long.class), rs.getBoolean("has_sig"),
                        // 取消・期限切れで受付そのものが終わっていれば「iPad 表示中」ではない（行は閉じずに残る）
                        rs.getObject("closed_at") == null && rs.getObject("invalidated_at") == null
                                && List.of("IN_PROGRESS", "COMPLETED").contains(rs.getString("session_status")),
                        rs.getObject("closed_at", LocalDateTime.class), rs.getString("closed_reason"),
                        rs.getObject("invalidated_at") != null, null, false, false),
                sessionId);
        return rows.stream().findFirst();
    }

    public static Optional<byte[]> signaturePng(JdbcTemplate jdbc, UUID sessionId) {
        return jdbc.query("SELECT signature_png FROM counter_detail_confirmations WHERE session_id = ? "
                                + "AND signature_png IS NOT NULL ORDER BY confirmed_at DESC LIMIT 1",
                        (rs, n) -> rs.getBytes(1), sessionId).stream().findFirst();
    }
}
