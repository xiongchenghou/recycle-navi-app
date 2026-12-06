package com.scrapmetalrecycling.mapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;

import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

/**
 * 商品選択の模板（裁定 201〔仮番〕・V201）。版と記録は<b>追記だけ</b>（UPDATE/DELETE/TRUNCATE は DB の trigger が拒む）。
 * 模板の行は名前・錠・回収箱・いまの版だけ変わる。行を消す SQL はここに無い。
 */
@Repository
public class ProductSelectorTemplateRepository {
    private final JdbcTemplate jdbc;

    public ProductSelectorTemplateRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record TemplateRow(long id, String name, boolean locked, LocalDateTime deletedAt, String deletedBy,
                              int currentVersionNo, LocalDateTime createdAt, String createdBy, LocalDateTime updatedAt) { }

    public record VersionRow(long id, long templateId, int versionNo, String snapshotJson, String contentHash,
                             Integer viewportW, Integer viewportH, String note, String savedBy, String signedName,
                             String savedBrowser, LocalDateTime createdAt) { }

    public record EventRow(long id, long templateId, String templateName, String kind, Integer versionNo, String detail,
                           String actor, String signedName, String savedBrowser, LocalDateTime createdAt) { }

    public record NewVersion(int versionNo, String snapshotJson, String contentHash, Integer viewportW, Integer viewportH,
                             String note, String savedBy, String signedName, String savedBrowser, LocalDateTime at) { }

    private static LocalDateTime ts(ResultSet rs, String col) throws SQLException {
        Timestamp t = rs.getTimestamp(col);
        return t == null ? null : t.toLocalDateTime();
    }

    private static Integer intOrNull(ResultSet rs, String col) throws SQLException {
        int v = rs.getInt(col);
        return rs.wasNull() ? null : v;
    }

    private static final RowMapper<TemplateRow> TEMPLATE = (rs, n) -> new TemplateRow(
            rs.getLong("id"), rs.getString("name"), rs.getBoolean("locked"), ts(rs, "deleted_at"), rs.getString("deleted_by"),
            rs.getInt("current_version_no"), ts(rs, "created_at"), rs.getString("created_by"), ts(rs, "updated_at"));

    private static final RowMapper<VersionRow> VERSION = (rs, n) -> new VersionRow(
            rs.getLong("id"), rs.getLong("template_id"), rs.getInt("version_no"), rs.getString("snapshot"),
            rs.getString("content_hash"), intOrNull(rs, "viewport_w"), intOrNull(rs, "viewport_h"), rs.getString("note"),
            rs.getString("saved_by"), rs.getString("signed_name"), rs.getString("saved_browser"), ts(rs, "created_at"));

    private static final String VERSION_COLS = "id, template_id, version_no, snapshot::text AS snapshot, content_hash, viewport_w, viewport_h, "
            + "note, saved_by, signed_name, saved_browser, created_at";

    public Optional<TemplateRow> find(long id) {
        return jdbc.query("SELECT * FROM product_selector_templates WHERE id = ?", TEMPLATE, id).stream().findFirst();
    }

    /** 版を足す前に模板の行を押さえる（2 台が同時に保存しても版番号が重ならない） */
    public Optional<TemplateRow> findForUpdate(long id) {
        return jdbc.query("SELECT * FROM product_selector_templates WHERE id = ? FOR UPDATE", TEMPLATE, id).stream().findFirst();
    }

    public long insertTemplate(String name, LocalDateTime at, String createdBy) {
        KeyHolder kh = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement("""
                    INSERT INTO product_selector_templates (name, locked, current_version_no, created_at, created_by, updated_at)
                    VALUES (?, FALSE, 1, ?, ?, ?)
                    """, Statement.RETURN_GENERATED_KEYS);
            ps.setString(1, name);
            ps.setTimestamp(2, Timestamp.valueOf(at));
            ps.setString(3, createdBy);
            ps.setTimestamp(4, Timestamp.valueOf(at));
            return ps;
        }, kh);
        Number id = (Number) kh.getKeys().get("id");
        return id.longValue();
    }

    public void insertVersion(long templateId, NewVersion v) {
        jdbc.update("""
                INSERT INTO product_selector_template_versions
                  (template_id, version_no, snapshot, content_hash, viewport_w, viewport_h, note, saved_by, signed_name, saved_browser, created_at)
                VALUES (?, ?, CAST(? AS jsonb), ?, ?, ?, ?, ?, ?, ?, ?)
                """, templateId, v.versionNo(), v.snapshotJson(), v.contentHash(), v.viewportW(), v.viewportH(), v.note(),
                v.savedBy(), v.signedName(), v.savedBrowser(), Timestamp.valueOf(v.at()));
    }

    public void setCurrentVersion(long id, int versionNo, LocalDateTime at) {
        jdbc.update("UPDATE product_selector_templates SET current_version_no = ?, updated_at = ? WHERE id = ?", versionNo, Timestamp.valueOf(at), id);
    }

    public void setName(long id, String name, LocalDateTime at) {
        jdbc.update("UPDATE product_selector_templates SET name = ?, updated_at = ? WHERE id = ?", name, Timestamp.valueOf(at), id);
    }

    public void setLocked(long id, boolean locked, LocalDateTime at) {
        jdbc.update("UPDATE product_selector_templates SET locked = ?, updated_at = ? WHERE id = ?", locked, Timestamp.valueOf(at), id);
    }

    /** 回収箱へ入れる（deletedBy=null で出す）。行は消さない */
    public void setDeleted(long id, LocalDateTime deletedAt, String deletedBy, LocalDateTime at) {
        jdbc.update("UPDATE product_selector_templates SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?",
                deletedAt == null ? null : Timestamp.valueOf(deletedAt), deletedBy, Timestamp.valueOf(at), id);
    }

    public Optional<VersionRow> findVersion(long templateId, int versionNo) {
        return jdbc.query("SELECT " + VERSION_COLS + " FROM product_selector_template_versions WHERE template_id = ? AND version_no = ?",
                VERSION, templateId, versionNo).stream().findFirst();
    }

    public List<VersionRow> findVersions(long templateId) {
        return jdbc.query("SELECT " + VERSION_COLS + " FROM product_selector_template_versions WHERE template_id = ? ORDER BY version_no DESC",
                VERSION, templateId);
    }

    /** 各模板のいまの版（一覧で中身ごと返す・1 個 1〜2KB） */
    public record TemplateWithCurrent(TemplateRow template, VersionRow current) { }

    /**
     * 模板といまの版を<b>1 本の SQL</b>で読む（同じ快照）。2 本に分けると、間に他の人が作った模板・保存した版が
     * 片方にだけ見え、「v1 があるのに current が null」や「新しい名前に古い中身」が返る（Codex P2・#1491）。
     */
    public List<TemplateWithCurrent> findAllWithCurrent() {
        return jdbc.query("""
                SELECT t.id, t.name, t.locked, t.deleted_at, t.deleted_by, t.current_version_no, t.created_at, t.created_by, t.updated_at,
                       v.id AS v_id, v.version_no AS v_version_no, v.snapshot::text AS v_snapshot, v.content_hash AS v_content_hash,
                       v.viewport_w AS v_viewport_w, v.viewport_h AS v_viewport_h, v.note AS v_note, v.saved_by AS v_saved_by,
                       v.signed_name AS v_signed_name, v.saved_browser AS v_saved_browser, v.created_at AS v_created_at
                  FROM product_selector_templates t
                  LEFT JOIN product_selector_template_versions v
                    ON v.template_id = t.id AND v.version_no = t.current_version_no
                 ORDER BY t.id
                """, (rs, n) -> {
            TemplateRow t = TEMPLATE.mapRow(rs, n);
            long vid = rs.getLong("v_id");
            VersionRow v = rs.wasNull() ? null : new VersionRow(vid, t.id(), rs.getInt("v_version_no"), rs.getString("v_snapshot"),
                    rs.getString("v_content_hash"), intOrNull(rs, "v_viewport_w"), intOrNull(rs, "v_viewport_h"), rs.getString("v_note"),
                    rs.getString("v_saved_by"), rs.getString("v_signed_name"), rs.getString("v_saved_browser"), ts(rs, "v_created_at"));
            return new TemplateWithCurrent(t, v);
        });
    }

    /**
     * 取り込みの「同じ中身はもう在るか」を中身の hash ごとに直列にする（取引が終わると自動で外れる）。
     * 2 台が同時に初めて開いても、後の方は先の方の commit を見てから判断する（Codex P2・#1491）。
     */
    public void lockImportOf(String contentHash) {
        long key = Long.parseUnsignedLong(contentHash.substring(0, 15), 16);
        jdbc.query("SELECT pg_advisory_xact_lock(?, ?)", rs -> null, 201, (int) (key ^ (key >>> 32)));
    }

    public void insertEvent(long templateId, String kind, Integer versionNo, String detail, String actor,
                            String signedName, String savedBrowser, LocalDateTime at) {
        jdbc.update("""
                INSERT INTO product_selector_template_events
                  (template_id, kind, version_no, detail, actor, signed_name, saved_browser, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, templateId, kind, versionNo, detail, actor, signedName, savedBrowser, Timestamp.valueOf(at));
    }

    public List<EventRow> findEvents(Long templateId, int limit) {
        String where = templateId == null ? "" : " WHERE e.template_id = ?";
        Object[] args = templateId == null ? new Object[]{limit} : new Object[]{templateId, limit};
        return jdbc.query("""
                SELECT e.id, e.template_id, t.name AS template_name, e.kind, e.version_no, e.detail, e.actor, e.signed_name,
                       e.saved_browser, e.created_at
                  FROM product_selector_template_events e JOIN product_selector_templates t ON t.id = e.template_id
                """ + where + " ORDER BY e.created_at DESC, e.id DESC LIMIT ?",
                (rs, n) -> new EventRow(rs.getLong("id"), rs.getLong("template_id"), rs.getString("template_name"),
                        rs.getString("kind"), intOrNull(rs, "version_no"), rs.getString("detail"), rs.getString("actor"),
                        rs.getString("signed_name"), rs.getString("saved_browser"), ts(rs, "created_at")),
                args);
    }
}
