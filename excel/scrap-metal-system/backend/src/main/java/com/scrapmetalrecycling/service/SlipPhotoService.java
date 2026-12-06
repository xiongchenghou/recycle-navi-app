package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Slip;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;

/**
 * 伝票そのものの写真（磅秤の読み・荷台・先方の秤量票など、その取引の物証）。
 *
 * <p>顧客写真（{@code customers.photo}）とは別物。あちらは「この人・この車」に付くので
 * 同じ客の伝票はどれも同じ写真を見る。こちらは<b>この 1 枚の伝票</b>に付く。</p>
 *
 * <h2>裸の JdbcTemplate を使う理由</h2>
 * <p>MyBatis Plus の {@code BaseMapper} は列を選ばない（{@code SELECT *}）。この表は
 * 原図（最大 1MB）とサムネの 2 種のバイトを同じ行に持つので、Entity を作った瞬間に
 * 「メタ情報だけ欲しい」場面で原図 4 枚 = 4MB が JVM に乗る。V68 と同じ判断。</p>
 *
 * <p>⚠️ <b>この表に {@code SELECT *} を書かないこと。</b> 取る列は必ず明示する。
 * 一覧用の一括取得は {@code thumb_bytes} だけを読み、{@code image_bytes} を読むのは
 * 「1 枚を開くとき」と INSERT だけ。{@code SlipPhotoSqlScopeTest} が文字列で固定している。</p>
 */
@Service
@Slf4j
public class SlipPhotoService {

    /** 1 伝票あたりの上限。DB 側は UNIQUE(slip_id, position) + CHECK で同じ値を守っている */
    public static final int MAX_PHOTOS_PER_SLIP = 4;

    /** 原図の上限。前端が 1600px / q0.82 に圧縮するので通常は 300KB 前後に収まる */
    static final int MAX_IMAGE_BYTES = 1_048_576;

    /**
     * サムネの上限。一覧は 1 ページ最大 100 行（{@code PAGE_SIZE_OPTIONS = [20,50,100]}）なので、
     * ここが緩いと一覧の転送量が MB 級になる。前端は 160px / q0.6 で 4〜8KB を出す。
     */
    static final int MAX_THUMB_BYTES = 24_576;

    /** 一括サムネ取得で受け取る伝票 ID の上限（= 最大ページサイズ） */
    static final int MAX_THUMB_LOOKUP_IDS = 100;

    private static final Set<String> ALLOWED_MIME = Set.of("image/jpeg", "image/png", "image/webp");

    private final JdbcTemplate jdbc;
    private final SlipService slipService;
    private final SlipAuditService slipAuditService;

    public SlipPhotoService(JdbcTemplate jdbc, SlipService slipService, SlipAuditService slipAuditService) {
        this.jdbc = jdbc;
        this.slipService = slipService;
        this.slipAuditService = slipAuditService;
    }

    /**
     * 一覧用: 指定の伝票のうち<b>写真を持つものだけ</b>、先頭 1 枚のサムネと枚数を返す。
     *
     * <p>持たない伝票は配列に現れない。大半の伝票は写真を持たないので、実際の応答は
     * ほぼ空配列になる — これが一覧を軽く保つ一番効く仕掛け。</p>
     */
    @Transactional(readOnly = true)
    public List<ThumbRow> thumbs(List<Long> slipIds) {
        if (slipIds == null || slipIds.isEmpty()) return List.of();
        if (slipIds.size() > MAX_THUMB_LOOKUP_IDS) {
            throw new IllegalArgumentException(
                    "写真サムネの一括取得は " + MAX_THUMB_LOOKUP_IDS + " 件までです");
        }
        String placeholders = String.join(",", java.util.Collections.nCopies(slipIds.size(), "?"));
        // DISTINCT ON で伝票ごとに position 最小の 1 行だけを取る。
        // image_bytes には触れない（触ると 1 ページで数 MB になる）。
        // 枚数は窓関数で 1 パス。相関副問い合わせにすると伝票ごとに引き直しになる
        String sql = "SELECT DISTINCT ON (slip_id) slip_id, thumb_mime, thumb_bytes, "
                + "COUNT(*) OVER (PARTITION BY slip_id) AS photo_count "
                + "FROM slip_photos WHERE slip_id IN (" + placeholders + ") "
                + "ORDER BY slip_id, position";
        return jdbc.query(sql, (rs, rowNum) -> new ThumbRow(
                rs.getLong("slip_id"),
                rs.getInt("photo_count"),
                rs.getString("thumb_mime"),
                Base64.getEncoder().encodeToString(rs.getBytes("thumb_bytes"))),
                slipIds.toArray());
    }

    /**
     * 詳細用: メタ情報 + サムネ。<b>原図は運ばない。</b>
     *
     * <p>サムネを載せるのは、詳細で 4 枚を並べて見せるため。1 枚 24KB 上限 ×
     * 最大 4 枚 = 最悪 96KB で、しかも詳細を開いたときにしか走らない。
     * 原図を混ぜると同じ操作が 4MB になるので、そこだけは {@link #get} に分ける。</p>
     */
    @Transactional(readOnly = true)
    public List<PhotoMeta> list(long slipId) {
        return jdbc.query("SELECT id, slip_id, position, mime, byte_size, "
                        + "thumb_mime, thumb_bytes, created_by_name, created_at "
                        + "FROM slip_photos WHERE slip_id=? ORDER BY position",
                (rs, rowNum) -> new PhotoMeta(
                        rs.getLong("id"), rs.getLong("slip_id"), rs.getInt("position"),
                        rs.getString("mime"), rs.getInt("byte_size"),
                        rs.getString("thumb_mime"),
                        Base64.getEncoder().encodeToString(rs.getBytes("thumb_bytes")),
                        rs.getString("created_by_name"),
                        rs.getObject("created_at", LocalDateTime.class)),
                slipId);
    }

    /** 拡大表示用: 1 枚だけ原図を返す。 */
    @Transactional(readOnly = true)
    public StoredPhoto get(long slipId, long photoId) {
        List<StoredPhoto> rows = jdbc.query(
                "SELECT id, slip_id, position, mime, byte_size, image_bytes, created_by_name, created_at "
                        + "FROM slip_photos WHERE id=? AND slip_id=?",
                (rs, rowNum) -> new StoredPhoto(
                        rs.getLong("id"), rs.getLong("slip_id"), rs.getInt("position"),
                        rs.getString("mime"), rs.getInt("byte_size"),
                        Base64.getEncoder().encodeToString(rs.getBytes("image_bytes")),
                        rs.getString("created_by_name"),
                        rs.getObject("created_at", LocalDateTime.class)),
                photoId, slipId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("写真が見つかりません");
        return rows.getFirst();
    }

    /**
     * 写真を 1 枚足す。追加はログインしていれば誰でもできる（現場で撮るのが仕事なので）。
     *
     * <p>空き position の選択は伝票行のロック下で行う。ロックを取らないと、2 台の端末が
     * 同時に「次は 3 番」と判断して片方が UNIQUE 違反で落ちる。</p>
     *
     * <p>同じ写真の再送（弱電波でのダブルタップ）は {@code UNIQUE(slip_id, sha256)} により
     * 既存の 1 枚を返すだけで、配額を無駄にしない。</p>
     */
    @Transactional
    public SaveResult add(long slipId, String mime, String imageBase64,
                          String thumbMime, String thumbBase64, CurrentActor actor) {
        Slip slip = slipService.assertPhotoMutable(slipId);

        byte[] bytes = decode(mime, imageBase64, MAX_IMAGE_BYTES,
                "写真は 1MB 以下で保存してください（画面側で自動圧縮されます）");
        byte[] thumb = decode(thumbMime, thumbBase64, MAX_THUMB_BYTES,
                "サムネイルが大きすぎます（画面側で自動生成されます）");

        // 伝票行のロック。position の採番と INSERT を直列化する
        jdbc.query("SELECT id FROM slips WHERE id=? FOR UPDATE",
                (rs, rowNum) -> rs.getLong("id"), slipId);

        String sha256 = sha256Hex(bytes);
        List<SaveResult> existing = jdbc.query(
                "SELECT id, position FROM slip_photos WHERE slip_id=? AND sha256=?",
                (rs, rowNum) -> new SaveResult(rs.getLong("id"), rs.getInt("position"), 0),
                slipId, sha256);
        if (!existing.isEmpty()) {
            // 同じ写真が既に居る = 再送。新しい行は作らず、いま何枚あるかだけ返す
            SaveResult found = existing.getFirst();
            return new SaveResult(found.id(), found.position(), count(slipId));
        }

        // 空いている最小の位置。全部埋まっていれば MIN が NULL を返す（＝上限に達している）
        Integer nextPosition = jdbc.queryForObject(
                "SELECT MIN(g) FROM generate_series(1, ?) AS g "
                        + "WHERE g NOT IN (SELECT position FROM slip_photos WHERE slip_id=?)",
                Integer.class, MAX_PHOTOS_PER_SLIP, slipId);
        if (nextPosition == null) {
            throw new IllegalStateException(
                    "写真は 1 枚の伝票につき " + MAX_PHOTOS_PER_SLIP + " 枚までです。"
                            + "先に不要な写真を削除してください。");
        }

        Long id = jdbc.queryForObject("INSERT INTO slip_photos "
                        + "(slip_id, position, mime, byte_size, sha256, image_bytes, "
                        + " thumb_mime, thumb_byte_size, thumb_bytes, "
                        + " created_by_operator_id, created_by_login_code, created_by_name, created_at) "
                        + "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id",
                Long.class,
                slipId, nextPosition, mime, bytes.length, sha256, bytes,
                thumbMime, thumb.length, thumb,
                actor.operatorId(), actor.loginCode(), actor.name(), LocalDateTime.now());

        // ⚠️ 監査には Slip 実体を渡す。slips に画像列を足していないので、
        //    new_data に base64 が混ざることは構造上あり得ない（V73 の設計理由のひとつ）。
        slipAuditService.logAction(slip, "PHOTO_ADD", null, actor.name());
        return new SaveResult(id, nextPosition, count(slipId));
    }

    /**
     * 写真を 1 枚消す。<b>ADMIN のみ。</b>
     *
     * <p>権限は {@code @RequireRole} でも止めているが、ここでも DB の事実で問い直す —
     * JWT の role は発行時のスナップショットで最長 24 時間古い。写真の削除は不可逆なので、
     * 「降格されたのに 24 時間は消せる」を残さない。</p>
     *
     * <p>0 行しか消えなかったときは 404 を投げる。ここで黙って 204 を返すと、画面は
     * 「削除しました」と言うのに実際は残る — {@code CustomerPhotoClearTest} が記録した
     * 本番バグと利用者から見た症状が同じになる。</p>
     */
    @Transactional
    public int delete(long slipId, long photoId, CurrentActor actor) {
        Slip slip = slipService.assertPhotoMutable(slipId);
        if (!actor.isAdmin()) {
            throw new ForbiddenOperationException("写真の削除は ADMIN のみ行えます");
        }
        int removed = jdbc.update("DELETE FROM slip_photos WHERE id=? AND slip_id=?", photoId, slipId);
        if (removed == 0) {
            throw new ResourceNotFoundException("削除する写真がありません");
        }
        slipAuditService.logAction(slip, "PHOTO_DELETE", null, actor.name());
        return count(slipId);
    }

    private int count(long slipId) {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM slip_photos WHERE slip_id=?", Integer.class, slipId);
        return n == null ? 0 : n;
    }

    private static byte[] decode(String mime, String base64, int maxBytes, String tooLargeMessage) {
        if (mime == null || !ALLOWED_MIME.contains(mime)) {
            throw new IllegalArgumentException("写真は JPEG / PNG / WebP のみ保存できます");
        }
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(base64 == null ? "" : base64);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("写真データを読み取れませんでした");
        }
        if (bytes.length == 0 || bytes.length > maxBytes) {
            throw new IllegalArgumentException(tooLargeMessage);
        }
        return bytes;
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** 一覧の 1 行ぶん。写真が 0 枚の伝票はそもそも配列に現れない */
    public record ThumbRow(long slipId, int count, String thumbMime, String thumbBase64) {
    }

    /** 詳細の一覧行（サムネは載せる・原図は載せない） */
    public record PhotoMeta(long id, long slipId, int position, String mime, int byteSize,
                            String thumbMime, String thumbBase64,
                            String createdByName, LocalDateTime createdAt) {
    }

    /** 拡大表示の 1 枚（原図を含む） */
    public record StoredPhoto(long id, long slipId, int position, String mime, int byteSize,
                              String imageBase64, String createdByName, LocalDateTime createdAt) {
    }

    public record SaveResult(long id, int position, int count) {
    }
}
