package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.Sha256;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

/**
 * 買主の仕切書の原本（FAX の走査・写真・PDF）を仕切に付ける（売鉄記録 第 3 便 D・V207〔仮番〕）。
 *
 * <p>紙が正本で、ここに置くのは探さずに済むための写し。ただし後で証拠として出せるよう
 * <b>保存したら中身は変えられない・消せない</b>（DB の trigger が止める。ここの約束ではない）。
 * 間違えたら「取り下げ」（理由つき・行は残る）か「差し替え」（新しい 1 枚を足して旧い 1 枚を取り下げる）。</p>
 *
 * <p>原本は仕切（日 × 買主）ではなく<b>取り込んだ時にその仕切に居た伝票</b>へ結ぶ。顧客統合や買主・日付の訂正で
 * 仕切の鍵が変わっても、原本は伝票に付いて行く。画面は「仕切の伝票のどれかに結ばれた原本」を見せる。</p>
 *
 * <p>原本が無くても確定は止めない（大王「宁可记错，也不能挡营业」）。ここは置き場であって門ではない。</p>
 */
@Service
@RequiredArgsConstructor
public class SaleStatementOriginalService {

    /** 1 枚の上限。表の CHECK と同じ値（nginx の 10M の下・毎晩のバックアップに乗るので欲張らない） */
    public static final int MAX_BYTES = 5_242_880;
    static final int MAX_THUMB_BYTES = 24_576;
    /** 1 つの仕切に生きている原本の上限。FAX は数枚。桁違いの取り込み（フォルダごと落とした等）を止める柵 */
    public static final int MAX_ACTIVE = 20;
    static final int MAX_SLIPS = SaleRecordHistoryService.MAX_SLIPS;
    static final int MAX_REASON = 200;
    static final int MAX_NAME = 200;
    static final Set<String> ALLOWED_MIME = Set.of("image/jpeg", "image/png", "application/pdf");
    static final Set<String> THUMB_MIME = Set.of("image/jpeg", "image/png");

    private final JdbcTemplate jdbc;

    /** 前端から届く 1 枚。画像は一律 JSON base64（multipart は既定 1MB のまま・SlipPhotoController と同じ流儀） */
    public record Upload(String fileName, String mime, String base64, String thumbMime, String thumbBase64) {}

    /** 一覧の 1 枚（中身は持たない。小さい絵だけ） */
    public record Meta(long id, String fileName, String mime, int byteSize, String sha256, String thumbMime, String thumbBase64,
                       LocalDateTime createdAt, String createdBy, Long replacesId,
                       LocalDateTime retiredAt, String retiredBy, String retireReason) {}

    public record Content(String fileName, String mime, String sha256, byte[] bytes) {}

    /** 一覧の印のための結び（生きている原本だけ） */
    public record Link(long originalId, long slipId) {}

    private record Decoded(String fileName, String mime, byte[] bytes, String sha256, String thumbMime, byte[] thumb) {}

    private NamedParameterJdbcTemplate named() {
        return new NamedParameterJdbcTemplate(jdbc);
    }

    private static Timestamp now() {
        return Timestamp.valueOf(LocalDateTime.now(JstBusinessDate.ZONE));
    }

    /** 仕切の伝票のどれかに結ばれた原本を、取り下げたものも含めて古い順に */
    @Transactional(readOnly = true)
    public List<Meta> list(Collection<Long> slipIds) {
        List<Long> ids = normalize(slipIds);
        return named().query(
                "SELECT o.id, o.file_name, o.mime, o.byte_size, o.sha256, o.thumb_mime, o.thumb_bytes, o.created_at, o.created_by, "
                        + "       o.replaces_id, o.retired_at, o.retired_by, o.retire_reason "
                        + "  FROM sale_statement_originals o "
                        + " WHERE o.id IN (SELECT l.original_id FROM sale_statement_original_slips l WHERE l.slip_id IN (:ids)) "
                        + " ORDER BY o.created_at, o.id",
                new MapSqlParameterSource("ids", ids),
                (rs, i) -> {
                    byte[] thumb = rs.getBytes("thumb_bytes");
                    Timestamp retired = rs.getTimestamp("retired_at");
                    return new Meta(rs.getLong("id"), rs.getString("file_name"), rs.getString("mime"), rs.getInt("byte_size"),
                            rs.getString("sha256"), rs.getString("thumb_mime"),
                            thumb == null ? null : Base64.getEncoder().encodeToString(thumb),
                            rs.getTimestamp("created_at").toLocalDateTime(), rs.getString("created_by"),
                            (Long) rs.getObject("replaces_id"),
                            retired == null ? null : retired.toLocalDateTime(), rs.getString("retired_by"), rs.getString("retire_reason"));
                });
    }

    /** 一覧の印（原本あり／なし）のための結び。生きている原本だけ */
    @Transactional(readOnly = true)
    public List<Link> activeLinks(Collection<Long> slipIds) {
        if (slipIds == null || slipIds.isEmpty()) return List.of();
        return named().query(
                "SELECT l.original_id, l.slip_id FROM sale_statement_original_slips l "
                        + "  JOIN sale_statement_originals o ON o.id = l.original_id "
                        + " WHERE l.slip_id IN (:ids) AND o.retired_at IS NULL ORDER BY l.original_id, l.slip_id",
                new MapSqlParameterSource("ids", slipIds), (rs, i) -> new Link(rs.getLong(1), rs.getLong(2)));
    }

    @Transactional(readOnly = true)
    public Content content(long id) {
        List<Content> rows = jdbc.query("SELECT file_name, mime, sha256, content FROM sale_statement_originals WHERE id = ?",
                (rs, i) -> new Content(rs.getString(1), rs.getString(2), rs.getString(3), rs.getBytes(4)), id);
        if (rows.isEmpty()) throw new ResourceNotFoundException("原本が見つかりません");
        return rows.get(0);
    }

    /** 1 枚取り込み、いまその仕切に居る伝票へ結ぶ */
    @Transactional
    public Meta add(Collection<Long> slipIds, Upload upload, String by) {
        List<Long> ids = normalize(slipIds);
        Decoded d = decode(upload);
        lock(ids);
        requireSlips(ids);
        List<String> active = activeHashes(ids);
        if (active.contains(d.sha256())) throw new IllegalStateException("同じファイルが既に取り込まれています");
        if (active.size() >= MAX_ACTIVE) {
            throw new IllegalStateException("原本は 1 つの仕切につき " + MAX_ACTIVE + " 枚までです");
        }
        return insert(ids, d, null, by);
    }

    /**
     * 取り下げる（{@code replacement} があれば差し替え＝新しい 1 枚を足してから旧い 1 枚を取り下げる）。
     * 取り下げた行は消えず、理由・誰が・いつ、と一緒に残る。取り下げは一度だけ。
     *
     * @return 差し替えたら新しい 1 枚、取り下げだけなら null
     */
    @Transactional
    public Meta retire(long id, String reason, Upload replacement, String by) {
        String why = reason == null ? "" : reason.strip();
        if (why.isEmpty()) throw new IllegalArgumentException("理由を入れてください");
        if (why.length() > MAX_REASON) throw new IllegalArgumentException("理由は " + MAX_REASON + " 文字までです");
        Decoded d = replacement == null ? null : decode(replacement);
        List<Long> ids = jdbc.queryForList("SELECT slip_id FROM sale_statement_original_slips WHERE original_id = ? ORDER BY slip_id",
                Long.class, id);
        lock(ids);
        List<Timestamp> retired = jdbc.query("SELECT retired_at FROM sale_statement_originals WHERE id = ?",
                (rs, i) -> rs.getTimestamp(1), id);
        if (retired.isEmpty()) throw new ResourceNotFoundException("原本が見つかりません");
        if (retired.get(0) != null) throw new IllegalStateException("この原本は既に取り下げ済みです");
        // 旧い 1 枚も含めて比べる: 同じファイルへの差し替えは何も変えないのに「差し替えた」記録だけ残る
        if (d != null && activeHashes(ids).contains(d.sha256())) {
            throw new IllegalStateException("同じファイルが既に取り込まれています");
        }
        Meta added = d == null ? null : insert(ids, d, id, by);
        int n = jdbc.update("UPDATE sale_statement_originals SET retired_at = ?, retired_by = ?, retire_reason = ? "
                + "WHERE id = ? AND retired_at IS NULL", now(), by, why, id);
        if (n != 1) throw new IllegalStateException("この原本は既に取り下げ済みです");
        return added;
    }

    private Meta insert(List<Long> slipIds, Decoded d, Long replacesId, String by) {
        Timestamp at = now();
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement(
                    "INSERT INTO sale_statement_originals (file_name, mime, byte_size, sha256, content, thumb_mime, thumb_bytes, "
                            + "created_at, created_by, replaces_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", new String[]{"id"});
            ps.setString(1, d.fileName());
            ps.setString(2, d.mime());
            ps.setInt(3, d.bytes().length);
            ps.setString(4, d.sha256());
            ps.setBytes(5, d.bytes());
            ps.setString(6, d.thumbMime());
            ps.setBytes(7, d.thumb());
            ps.setTimestamp(8, at);
            ps.setString(9, by);
            if (replacesId == null) ps.setNull(10, java.sql.Types.BIGINT); else ps.setLong(10, replacesId);
            return ps;
        }, key);
        long id = key.getKey().longValue();
        for (Long slipId : slipIds) {
            jdbc.update("INSERT INTO sale_statement_original_slips (original_id, slip_id) VALUES (?, ?)", id, slipId);
        }
        return new Meta(id, d.fileName(), d.mime(), d.bytes().length, d.sha256(), d.thumbMime(),
                d.thumb() == null ? null : Base64.getEncoder().encodeToString(d.thumb()),
                at.toLocalDateTime(), by, replacesId, null, null, null);
    }

    /** その仕切に生きている原本の sha256（同じファイルの二重取り込みと枚数の柵に使う） */
    private List<String> activeHashes(List<Long> slipIds) {
        if (slipIds.isEmpty()) return List.of();
        return named().queryForList(
                "SELECT o.sha256 FROM sale_statement_originals o WHERE o.retired_at IS NULL "
                        + "AND o.id IN (SELECT l.original_id FROM sale_statement_original_slips l WHERE l.slip_id IN (:ids))",
                new MapSqlParameterSource("ids", slipIds), String.class);
    }

    /** 同じ仕切への同時の取り込み・取り下げを 1 本ずつにする（二重取り込みの検査と挿入の間に割り込ませない） */
    private void lock(List<Long> slipIds) {
        for (Long id : new TreeSet<>(slipIds)) {
            jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?, 206))", Object.class, "sale-original:" + id);
        }
    }

    /** 伝票が実在するか。区分は問わない（旧い救済行＝買い手名義の仕入にも原本を付けられる） */
    private void requireSlips(List<Long> ids) {
        Integer n = named().queryForObject("SELECT COUNT(*) FROM slips WHERE id IN (:ids)",
                new MapSqlParameterSource("ids", ids), Integer.class);
        if (n == null || n != ids.size()) throw new IllegalArgumentException("伝票が見つかりません。画面を読み直してください");
    }

    private static List<Long> normalize(Collection<Long> slipIds) {
        if (slipIds == null || slipIds.isEmpty()) throw new IllegalArgumentException("伝票が指定されていません");
        TreeSet<Long> ids = new TreeSet<>();
        for (Long id : slipIds) if (id != null) ids.add(id);
        if (ids.isEmpty()) throw new IllegalArgumentException("伝票が指定されていません");
        if (ids.size() > MAX_SLIPS) throw new IllegalArgumentException("一度に扱えるのは " + MAX_SLIPS + " 枚までです");
        return new ArrayList<>(ids);
    }

    private static Decoded decode(Upload u) {
        if (u == null) throw new IllegalArgumentException("ファイルがありません");
        if (u.mime() == null || !ALLOWED_MIME.contains(u.mime())) {
            throw new IllegalArgumentException("取り込めるのは JPEG・PNG・PDF だけです");
        }
        byte[] bytes = base64(u.base64(), "ファイルを読み取れませんでした");
        if (bytes.length == 0) throw new IllegalArgumentException("ファイルが空です");
        if (bytes.length > MAX_BYTES) throw new IllegalArgumentException("1 枚 5MB までです。分けて走査するか、解像度を下げてください");
        if (!looksLike(u.mime(), bytes)) throw new IllegalArgumentException("ファイルの中身が種類（JPEG・PNG・PDF）と合いません");
        String thumbMime = null;
        byte[] thumb = null;
        if (u.thumbBase64() != null && !u.thumbBase64().isBlank()) {
            if (u.thumbMime() == null || !THUMB_MIME.contains(u.thumbMime())) throw new IllegalArgumentException("小さい絵は JPEG・PNG だけです");
            thumb = base64(u.thumbBase64(), "小さい絵を読み取れませんでした");
            if (thumb.length == 0 || thumb.length > MAX_THUMB_BYTES || !looksLike(u.thumbMime(), thumb)) {
                throw new IllegalArgumentException("小さい絵が大きすぎるか、中身が種類と合いません");
            }
            thumbMime = u.thumbMime();
        }
        return new Decoded(cleanName(u.fileName()), u.mime(), bytes, Sha256.hex(bytes), thumbMime, thumb);
    }

    private static byte[] base64(String s, String message) {
        try {
            return Base64.getDecoder().decode(s == null ? "" : s);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException(message);
        }
    }

    /**
     * 名乗った種類と中身の先頭が合うか。名乗りだけを信じると、画像と言って HTML を置き、後で同じ origin から開かせられる。
     */
    static boolean looksLike(String mime, byte[] b) {
        return switch (mime) {
            case "image/jpeg" -> starts(b, 0xFF, 0xD8, 0xFF);
            case "image/png" -> starts(b, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A);
            case "application/pdf" -> starts(b, 0x25, 0x50, 0x44, 0x46, 0x2D);
            default -> false;
        };
    }

    private static boolean starts(byte[] b, int... head) {
        if (b == null || b.length < head.length) return false;
        for (int i = 0; i < head.length; i++) if ((b[i] & 0xFF) != head[i]) return false;
        return true;
    }

    /** ファイル名は表示と保存時の名前にだけ使う。道（/ \）と制御文字を落として長さを切る */
    static String cleanName(String raw) {
        if (raw == null) return null;
        String s = raw.replace('\\', '/');
        s = s.substring(s.lastIndexOf('/') + 1).replaceAll("\\p{Cntrl}", "").strip();
        if (s.isEmpty()) return null;
        return s.length() > MAX_NAME ? s.substring(s.length() - MAX_NAME) : s;
    }
}
