package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * カウンターの電子署名（V94・裁定 15「筆圧動的署名」）。
 *
 * <h2>なぜ PNG だけでは足りないか</h2>
 *
 * <p>偽造者は署名の<b>形</b>をなぞれるが、書く<b>速さと筆圧の波</b>はなぞれない。
 * 机の上に機器を 1 台も足さずに比較可能な生体特徴を採れる唯一の道で、
 * しかも「いま作るならほぼ零円・稼働後に変えると過去の全データを作り直し」
 * （裁定 15）。だから最初から座標・時刻・筆圧を残す。</p>
 *
 * <h2>🔴 指で書いた署名も断らない</h2>
 *
 * <p>Apple Pencil はまだ無い（大王 2026-09-15）。指で書くと端末が筆圧を報さず
 * 一定値になるが、<b>それでも受け取る</b> —— 断ると署名そのものが取れない。
 * 代わりに {@code has_pressure} / {@code input_kind} に<b>そのことを記録する</b>ので、
 * 後から「これは筆圧の比較に使えない署名だ」と judged できる。
 * 黙って「筆圧あり」として保存するほうが、争いになった日に危ない。</p>
 */
@Slf4j
@Service
public class CounterSignatureService {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    /** 画面いっぱいに書いても数十 KB。桁違いの物が来たら受け取らない */
    private static final int MAX_PNG_BYTES = 2 * 1024 * 1024;
    /** 60Hz × 十数秒でも 100KB 程度。上限は事故用 */
    private static final int MAX_STROKE_CHARS = 1_000_000;

    private static final Set<String> INPUT_KINDS = Set.of("PEN", "TOUCH", "MOUSE", "UNKNOWN");

    /** PNG の先頭 8 バイト（RFC 2083）。申告ではなく実体を見る（V80 と同じ作法） */
    private static final byte[] PNG_MAGIC = {
            (byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'
    };

    private final JdbcTemplate jdbc;

    public CounterSignatureService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 保存を頼む中身。iPad から来る。 */
    public record SaveCommand(
            UUID sessionId, UUID deviceId,
            String imagePngBase64, String strokeJson,
            int imageWidth, int imageHeight,
            int pointCount, int strokeCount, int durationMs,
            boolean hasPressure, String inputKind,
            Long signedTotal, String displayJson,
            /** iPad が出した同意文案の版（「同意して送信」の瞬間）。古い iPad は送らない＝null */
            String consentVersion) {}

    /** 同意文案の版の長さ（表の列 {@code consent_agreed_version VARCHAR(32)} と対） */
    private static final int CONSENT_VERSION_MAX = 32;

    /**
     * 「同意して送信」を押した記録を受付へ控える（大王 2026-09-26・Q-20260924-05 ②・V117）。
     *
     * <p>iPad はこの釦で署名を送る —— だから署名の保存＝押した瞬間。<b>時刻は必ず控える</b>。
     * 版は iPad が送ってきたときだけ控える（推測で埋めない）。</p>
     *
     * <p>🔴 <b>移行期（総指揮 0・2026-09-26）</b>: 古い iPad の前端は版を送らない（iPad は新しい前端を
     * なかなか受け取らない）。客は押しているので「同意した・版は不明（legacy）」として時刻だけ控え、
     * 申告は残す。版が来ない便は warn に残す —— 何台の iPad がまだ古いかを数えるため。
     * <b>移行期の終わり（版の無い同意を認めなくなる日）は未定</b>。決まったら
     * {@code DISCARD_DECLARATION_UNLESS_SIGNED} に版の条件を足す。</p>
     *
     * <p>時刻は<b>最初の 1 回</b>だけ（書き直しても最初に同意した時刻が法定記録）。</p>
     */
    private void recordConsent(UUID sessionId, UUID deviceId, String consentVersion, LocalDateTime now) {
        String version = consentVersion == null ? null : consentVersion.trim();
        if (version != null && version.isEmpty()) version = null;
        if (version == null) {
            log.warn("counter consent without version (legacy iPad) session={} device={}", sessionId, deviceId);
        } else if (version.length() > CONSENT_VERSION_MAX) {
            version = version.substring(0, CONSENT_VERSION_MAX);
        }
        jdbc.update("UPDATE counter_sessions SET consent_agreed_version = COALESCE(consent_agreed_version, ?), "
                        + "consent_agreed_at = COALESCE(consent_agreed_at, ?) WHERE id = ? AND device_id = ?",
                version, now, sessionId, deviceId);
    }

    /** PC が受付条・印刷で読む 1 件（画像そのものは別で引く）。 */
    public record SignatureMeta(UUID id, UUID sessionId, Long slipId,
                                int imageWidth, int imageHeight,
                                int pointCount, int strokeCount, int durationMs,
                                boolean hasPressure, String inputKind,
                                Long signedTotal, LocalDateTime capturedAt) {}

    /**
     * 署名を残す。<b>1 回の接客に 1 枚</b>（伝票に結び付く前なら書き直したら差し替え。後は書き直せない）。
     *
     * <p>履歴を積まないのは、積むと「どれが紙に出たものか」が判らなくなるから。
     * 客が書き直すのは「さっきのが気に入らない」だけなので、最後の 1 枚が正。</p>
     */
    @Transactional
    public UUID save(SaveCommand cmd) {
        if (cmd.sessionId() == null) throw new IllegalArgumentException("受付が指定されていません");
        CounterSessionService.requirePurchaseMode(jdbc, cmd.sessionId(), cmd.deviceId());
        byte[] png = decodePng(cmd.imagePngBase64());
        String strokes = cmd.strokeJson();
        if (strokes == null || strokes.isBlank()) {
            throw new IllegalArgumentException("署名の筆跡が空です");
        }
        if (strokes.length() > MAX_STROKE_CHARS) {
            throw new IllegalArgumentException("署名の筆跡が大きすぎます");
        }
        // 🔴 「署名した」という記録だけが在って中身が空、を作らない（表の CHECK と対）
        if (cmd.pointCount() <= 0 || cmd.strokeCount() <= 0) {
            throw new IllegalArgumentException("署名が書かれていません");
        }
        if (cmd.imageWidth() <= 0 || cmd.imageHeight() <= 0) {
            throw new IllegalArgumentException("署名の大きさが不正です");
        }
        String kind = cmd.inputKind() == null ? "UNKNOWN" : cmd.inputKind().toUpperCase();
        if (!INPUT_KINDS.contains(kind)) kind = "UNKNOWN";

        LocalDateTime now = LocalDateTime.now(JST).truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        refuseUnlessWritable(cmd.sessionId(), cmd.deviceId(), now);
        // 既存の受付錠の後に intake を押さえ、遅着 OCR と同じ資料を直列化する。
        CounterSignedSource.lockCurrentIntake(jdbc, cmd.sessionId());
        // 司機直接署名（Q-21）: 印があるのに預かり・司機が変わっていたら、古い画面の署名は受けない（409）
        CounterDriverDirect.requireCurrent(jdbc, cmd.sessionId());
        CounterSplitRelayService.requireResignDetails(jdbc, cmd.sessionId());
        CounterManualDeclarationService.requireSignatureSource(jdbc, cmd.sessionId(), cmd.displayJson());
        CounterDocumentCustomerChoiceService.requireSignatureSource(jdbc,cmd.sessionId(),cmd.deviceId(),cmd.displayJson());
        UUID id = jdbc.queryForList("SELECT id FROM counter_signatures WHERE session_id=?", UUID.class, cmd.sessionId())
                .stream().findFirst().orElseGet(UUID::randomUUID);
        String signedDisplay = CounterSignedSource.freezeDisplay(jdbc, cmd.sessionId(), id, now, cmd.displayJson());
        jdbc.update(
                "INSERT INTO counter_signatures (id, session_id, signed_total, display_json, "
                        + "stroke_json, image_png, image_width, image_height, point_count, "
                        + "stroke_count, duration_ms, has_pressure, input_kind, device_id, "
                        + "captured_at, created_at) "
                        + "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
                        + "ON CONFLICT (session_id) DO UPDATE SET "
                        + "signed_total = EXCLUDED.signed_total, display_json = EXCLUDED.display_json, "
                        + "stroke_json = EXCLUDED.stroke_json, image_png = EXCLUDED.image_png, "
                        + "image_width = EXCLUDED.image_width, image_height = EXCLUDED.image_height, "
                        + "point_count = EXCLUDED.point_count, stroke_count = EXCLUDED.stroke_count, "
                        + "duration_ms = EXCLUDED.duration_ms, has_pressure = EXCLUDED.has_pressure, "
                        + "input_kind = EXCLUDED.input_kind, captured_at = EXCLUDED.captured_at",
                id, cmd.sessionId(), cmd.signedTotal(), signedDisplay,
                strokes, png, cmd.imageWidth(), cmd.imageHeight(), cmd.pointCount(),
                cmd.strokeCount(), cmd.durationMs(), cmd.hasPressure(), kind, cmd.deviceId(),
                now, now);
        recordConsent(cmd.sessionId(), cmd.deviceId(), cmd.consentVersion(), now);
        CounterTransactionProfileService.captureSignedSource(jdbc,cmd.sessionId());
        // ⚠️ ログに筆跡そのものを出さない（本人の生体特徴）。数だけ
        log.info("counter signature saved session={} points={} strokes={} pressure={} kind={}",
                cmd.sessionId(), cmd.pointCount(), cmd.strokeCount(), cmd.hasPressure(), kind);
        return id;
    }

    /**
     * この端末がこの受付の署名を<b>いま</b>書いてよいか。だめなら投げる（書く前に・同じ取引の中で）。
     *
     * <ul>
     *   <li>🔴 <b>別の iPad・終わった受付には書かせない</b>（1.3 分診 g の S11）。この口は端末の認証しか
     *       見ておらず、他の端末の受付・期限切れ・取消・完了の受付にも署名を書けた。
     *       証件の口（{@code liveContext}）と同じ条件: この端末の・IN_PROGRESS の・期限内の受付だけ → 無ければ 404</li>
     *   <li>🔴 <b>伝票に結び付いた後は書き直させない</b>（大王 2026-09-26 00:2x 問答卡「印刷后禁止重签」）。
     *       差し替えは id も slip_id も変えないので、法定台帳の {@code signature_id} が同じ行を指したまま
     *       <b>中身だけ</b>が替わり、紙と DB の署名が痕跡なく食い違う。受付か署名のどちらかが伝票を
     *       持っていれば 409（{@link SignatureLockedException}）</li>
     * </ul>
     *
     * <p>⚠️ {@code FOR UPDATE} —— 読んでから書くまでの間に PC 側の結び付け（{@code attachSlip}）が
     * 割り込むと、結び付いた直後の署名を差し替えてしまう。</p>
     */
    private void refuseUnlessWritable(UUID sessionId, UUID deviceId, LocalDateTime now) {
        List<Long> live = jdbc.query(
                "SELECT slip_id FROM counter_sessions "
                        + "WHERE id = ? AND device_id = ? AND status = 'IN_PROGRESS' AND expires_at > ? "
                        + "FOR UPDATE",
                (rs, n) -> rs.getObject("slip_id", Long.class), sessionId, deviceId, now);
        if (live.isEmpty()) throw new ResourceNotFoundException("接客中の受付が見つかりません");
        boolean attached = live.getFirst() != null || Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM counter_signatures WHERE session_id = ? AND slip_id IS NOT NULL)",
                Boolean.class, sessionId));
        if (attached) throw new SignatureLockedException();
    }

    /** 受付条・印刷が読む。画像は {@link #findPng} で別に引く（一覧に BYTEA を載せない）。 */
    public Optional<SignatureMeta> findMeta(UUID sessionId) {
        List<SignatureMeta> rows = jdbc.query(
                "SELECT id, session_id, slip_id, image_width, image_height, point_count, "
                        + "stroke_count, duration_ms, has_pressure, input_kind, signed_total, captured_at "
                        + "FROM counter_signatures WHERE session_id = ?",
                (rs, n) -> new SignatureMeta(
                        rs.getObject("id", UUID.class), rs.getObject("session_id", UUID.class),
                        rs.getObject("slip_id", Long.class),
                        rs.getInt("image_width"), rs.getInt("image_height"),
                        rs.getInt("point_count"), rs.getInt("stroke_count"), rs.getInt("duration_ms"),
                        rs.getBoolean("has_pressure"), rs.getString("input_kind"),
                        rs.getObject("signed_total", Long.class),
                        rs.getObject("captured_at", LocalDateTime.class)),
                sessionId);
        return rows.stream().findFirst();
    }

    /** 署名の見た目（PNG のバイト）。 */
    public Optional<byte[]> findPng(UUID sessionId) {
        List<byte[]> rows = jdbc.query(
                "SELECT image_png FROM counter_signatures WHERE session_id = ?",
                (rs, n) -> rs.getBytes("image_png"), sessionId);
        return rows.stream().findFirst();
    }

    /**
     * 三連票に刷るための署名（{@code slip_id} で引く）。
     *
     * <p>⚠️ 無ければ {@link Optional#empty()}。<b>紙は署名が無くても出る</b> ——
     * 客が居ない自主発行（新裁定 13）や、署名まで行かなかった便が実在する。
     * ここで例外を投げると、署名が無い日の伝票が 1 枚も印刷できなくなる。</p>
     */
    public Optional<byte[]> signatureForSlip(Long slipId) {
        return printedSignature(jdbc, slipId);
    }

    private static Optional<byte[]> printedSignature(JdbcTemplate jdbc, Long slipId) {
        Optional<byte[]> own = signatureRowForSlip(jdbc, slipId).map(r -> (byte[]) r.get("image_png"));
        return own.isPresent() ? own : saleConfirmationSignatureForSlip(jdbc, slipId);
    }

    /**
     * この伝票の紙の署名欄に署名が載るか。台帳の「署名ありで強制印刷」はこれで決める ——
     * 紙に出ない署名（販売の確認で合計が違う等）を「署名あり」と書かない。{@link #signatureForSlip} と同じ 1 本。
     */
    public static boolean printsSignature(JdbcTemplate jdbc, Long slipId) {
        return printedSignature(jdbc, slipId).isPresent();
    }

    /**
     * 販売の客が iPad で明細を確認して書いた署名（V136 {@code counter_detail_confirmations}）を、三連票の「ごサイン」枠へ。
     *
     * <p>🔴 本番 JW-101176（2026-10-13）: 客は署名したのに紙にも伝票にも出なかった。販売の署名は受付の側
     * （{@code counter_detail_confirmations}）にだけ在り、この引き当ては {@code counter_signatures}（買取の本人確認の署名）
     * しか見ていなかったため。印刷がこれを読むようになれば、刷り直しで {@code SlipPrintService.attachLateSignature} が
     * 署名だけ足した版を作る（データは書き換えない）。</p>
     *
     * <p>載せるのは、古くなっていない（{@code invalidated_at IS NULL}）確認で、<b>客が見た合計が伝票の合計と一致する</b>ときだけ
     * —— 刷った後に金額を直した伝票へ、別の金額に書いた署名を刷らない。続き伝票は受付に結ばれた伝票の合計で比べる。
     * 作廃の伝票は合計に入れない（{@code detailsConfirmBlock} と同じ）。載せる先は販売伝票だけ。
     * PC が「iPad を閉じる」を押した後（{@code closed_at}）も署名は有効。</p>
     *
     * <p>⚠️ 外税の続き伝票は 1 枚ずつ丸めるので、合計が客の見た額と ±1 ずれると載らない（印字しないだけで、誤印字はしない）。</p>
     *
     * <p>⚠️ 本人確認書（{@link #signatureRowForSlip}）には載せない —— これは本人確認の署名ではない（09-28 裁定）。</p>
     */
    static Optional<byte[]> saleConfirmationSignatureForSlip(JdbcTemplate jdbc, Long slipId) {
        if (slipId == null) return Optional.empty();
        return jdbc.queryForList(
                "SELECT dc.signature_png FROM counter_session_slips l "
                        + "JOIN slips me ON me.id = l.slip_id AND me.slip_type = 'SALE' "
                        + "JOIN counter_detail_confirmations dc ON dc.session_id = l.session_id "
                        + "WHERE l.slip_id = ? AND dc.kind = 'SALE' AND dc.invalidated_at IS NULL "
                        + "AND dc.signature_png IS NOT NULL AND dc.confirmed_total = ("
                        + "SELECT SUM(s.total_amount) FROM counter_session_slips l2 JOIN slips s ON s.id = l2.slip_id "
                        + "WHERE l2.session_id = l.session_id AND s.status <> 'VOID') "
                        + "ORDER BY dc.confirmed_at DESC LIMIT 1", byte[].class, slipId).stream().findFirst();
    }

    /**
     * 伝票の署名の行（画像・入力の種類・書いた時刻）。三連票と本人確認書が<b>同じ 1 本</b>で引く ——
     * {@code static} なのは、署名のサービスを注入しない本人確認書からも呼ぶため。
     */
    public static Optional<java.util.Map<String, Object>> signatureRowForSlip(JdbcTemplate jdbc, Long slipId) {
        if (slipId == null) return Optional.empty();
        // 🔴 {@code counter_signatures.slip_id} で引かない（V124）。あの列は受付の<b>1 枚目</b>しか持たず、
        //    続きの 2 枚目以降は例外もなく署名欄が空で刷られる。伝票 → 受付 は counter_session_slips が唯一の答え
        //    （{@code CounterSessionService.sessionForSlip} と同じ表）。両方の UNIQUE で行は高々 1 つ
        return jdbc.queryForList(
                "SELECT g.id,g.session_id,g.display_json,g.image_png,g.input_kind,g.captured_at, "
                        + "s.display_json AS session_display_json FROM counter_session_slips l "
                        + "JOIN counter_signatures g ON g.session_id = l.session_id "
                        + "LEFT JOIN counter_sessions s ON s.id=g.session_id "
                        + "WHERE l.slip_id = ?", slipId).stream().findFirst();
    }

    /**
     * 伝票が決まったら結び付ける。
     *
     * <p>署名は伝票を保存する<b>前</b>に済むので、id は後から入る。
     * 三連票の印刷と台帳の署名別冊はこの列で引く。</p>
     */
    @Transactional
    public void attachToSlip(UUID sessionId, Long slipId) {
        CounterSessionService.requireExistingSlip(jdbc, slipId);
        int changed = jdbc.update(
                // 🔴 <b>客は受付そのものから引く</b>（2026-09-16）。
                //    以前は customerId を引数で受けていたが、<b>唯一の呼び出し点が null を
                //    渡していた</b>ので、この列は実運用で永久に NULL だった。
                //    「常に NULL の列」は、いつか誰かがそこを条件に数えて<b>静かに 0 件</b>を返す
                //    （計数型の検査は空と正常を見分けられない）。
                //    引数を消して受付から導けば、<b>null を渡す形そのものが書けない</b>。
                //    ⚠️ COALESCE は残す —— 受付が先に消えていても、既に入っている値を潰さない。
                // 🔴 slip_id は<b>1 枚目のまま</b>（V124）。続きの伝票で上書きしない —— 署名を刷るのは
                //    {@link #signatureForSlip}（counter_session_slips 経由）で、この列は「伝票に結ばれた＝もう書き直させない」
                //    の印として {@code refuseUnlessWritable} が読むだけ
                "UPDATE counter_signatures s "
                        + "SET slip_id = COALESCE(s.slip_id, ?), "
                        + "    customer_id = COALESCE("
                        + "        (SELECT cs.customer_id FROM counter_sessions cs WHERE cs.id = ?), "
                        + "        s.customer_id) "
                        + "WHERE s.session_id = ?",
                slipId, sessionId, sessionId);
        if (changed == 0) throw new ResourceNotFoundException("この受付の署名が見つかりません");
    }

    // ================================================================

    /**
     * data URL か素の base64 を受けて PNG のバイトにする。
     *
     * <p>🔴 <b>申告ではなく先頭バイトを見る</b>（V80 の来場カメラと同じ）。
     * ここへ来るのは客の端末から来たバイトで、後で紙に刷られ証拠になる。</p>
     */
    private static byte[] decodePng(String base64) {
        if (base64 == null || base64.isBlank()) {
            throw new IllegalArgumentException("署名の画像が空です");
        }
        String body = base64;
        int comma = body.indexOf(',');
        if (body.startsWith("data:") && comma > 0) body = body.substring(comma + 1);
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(body.replaceAll("\\s", ""));
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("署名の画像が読めません");
        }
        if (bytes.length > MAX_PNG_BYTES) {
            throw new IllegalArgumentException("署名の画像が大きすぎます");
        }
        if (bytes.length < PNG_MAGIC.length) {
            throw new IllegalArgumentException("署名の画像が壊れています");
        }
        for (int i = 0; i < PNG_MAGIC.length; i++) {
            if (bytes[i] != PNG_MAGIC[i]) {
                throw new IllegalArgumentException("署名の画像が PNG ではありません");
            }
        }
        return bytes;
    }

    /** 署名が伝票に結び付いた後の書き直し（409・code {@link #CODE}）。 */
    public static class SignatureLockedException extends IllegalStateException {
        public static final String CODE = "SIGNATURE_LOCKED";

        public SignatureLockedException() {
            // ⚠️ 錠は「伝票に結び付いた＝保存した」時点で掛かる（印刷より前）ので「印刷済み」と言わない（A の #303 審査）
            super("この署名は伝票に保存済みです。書き直すには伝票を取り消してやり直してください");
        }
    }
}
