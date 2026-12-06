package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 一時計量票の SQL は<b>全部ここだけ</b>。{@code TempWeighSlipGuardTest} がこのクラスの SQL を機械で読み、
 * 「正式伝票・現金・台帳の表へ書かない」「正式番号の序列に触れない」を固定している。
 *
 * <p>⚠️ 正式伝票との関わりは {@link #findSlipForLink} の <b>SELECT 1 本だけ</b>（関連づけの検証用・読むだけ）。
 * ここへ {@code slips} への INSERT/UPDATE/DELETE や {@code nextval('slip_no_seq')} を足してはいけない。</p>
 */
@Repository
public class TempWeighSlipRepository {

    /** 一覧・詳細で使う列（payload も含む。一覧では使わないが 1 行 1 SELECT で足りる規模） */
    private static final String COLUMNS =
            "id, temp_no, client_request_id, request_digest, status, slip_type, payload_json::text AS payload_json, "
                    + "item_summary, total_weight, customer_name_snapshot, plate_no_snapshot, operator_id, operator_name, "
                    + "issued_at, print_count, last_printed_at, converted_slip_id, converted_at, converted_by, convert_source, "
                    + "voided_at, voided_by, void_reason";

    public record Row(
            long id, int tempNo, UUID clientRequestId, String requestDigest, String status, String slipType,
            String payloadJson, String itemSummary, BigDecimal totalWeight, String customerName, String plateNo,
            long operatorId, String operatorName, LocalDateTime issuedAt, int printCount,
            LocalDateTime lastPrintedAt, Long convertedSlipId, LocalDateTime convertedAt, String convertedBy,
            String convertSource, LocalDateTime voidedAt, String voidedBy, String voidReason) {
    }

    /** 関連づけの検証にだけ読む正式伝票の最小限（読むだけ） */
    public record SlipForLink(long id, Integer slipNo, String status, String slipType, LocalDateTime createdAt) {
    }

    private static final RowMapper<Row> ROW = (rs, n) -> new Row(
            rs.getLong("id"), rs.getInt("temp_no"), rs.getObject("client_request_id", UUID.class),
            rs.getString("request_digest"), rs.getString("status"), rs.getString("slip_type"),
            rs.getString("payload_json"), rs.getString("item_summary"), rs.getBigDecimal("total_weight"),
            rs.getString("customer_name_snapshot"), rs.getString("plate_no_snapshot"),
            rs.getLong("operator_id"), rs.getString("operator_name"),
            rs.getTimestamp("issued_at").toLocalDateTime(), rs.getInt("print_count"),
            ts(rs.getTimestamp("last_printed_at")), (Long) rs.getObject("converted_slip_id"),
            ts(rs.getTimestamp("converted_at")), rs.getString("converted_by"), rs.getString("convert_source"),
            ts(rs.getTimestamp("voided_at")), rs.getString("voided_by"), rs.getString("void_reason"));

    private static LocalDateTime ts(java.sql.Timestamp t) {
        return t == null ? null : t.toLocalDateTime();
    }

    private final JdbcTemplate jdbc;

    public TempWeighSlipRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<Row> findByRequestId(UUID clientRequestId) {
        return jdbc.query("SELECT " + COLUMNS + " FROM temp_weigh_slips WHERE client_request_id = ?", ROW, clientRequestId)
                .stream().findFirst();
    }

    public Optional<Row> findById(long id) {
        return jdbc.query("SELECT " + COLUMNS + " FROM temp_weigh_slips WHERE id = ?", ROW, id).stream().findFirst();
    }

    /** 一時計量票専用の序列。<b>正式番号の序列には触れない</b> */
    public int nextTempNo() {
        Integer n = jdbc.queryForObject("SELECT nextval('temp_slip_no_seq')", Integer.class);
        return n == null ? 0 : n;
    }

    /** @return 入れた行の id。同じ鍵が先に入っていれば空（呼び出し側が既存行を読み直す） */
    public Optional<Long> insertIfAbsent(int tempNo, UUID clientRequestId, String digest, String slipType,
                                         String payloadJson, String itemSummary, BigDecimal totalWeight,
                                         String customerName, String plateNo, long operatorId, String operatorName,
                                         LocalDateTime issuedAt) {
        return jdbc.queryForList(
                        "INSERT INTO temp_weigh_slips (temp_no, client_request_id, request_digest, status, slip_type, "
                                + "payload_json, item_summary, total_weight, customer_name_snapshot, plate_no_snapshot, "
                                + "operator_id, operator_name, issued_at) "
                                + "VALUES (?, ?, ?, 'ISSUED', ?, ?::jsonb, ?, ?, ?, ?, ?, ?, ?) "
                                + "ON CONFLICT (client_request_id) DO NOTHING RETURNING id",
                        Long.class, tempNo, clientRequestId, digest, slipType, payloadJson, itemSummary, totalWeight,
                        customerName, plateNo, operatorId, operatorName, issuedAt)
                .stream().findFirst();
    }

    public List<Row> list(String status, int limit, int offset) {
        return jdbc.query("SELECT " + COLUMNS + " FROM temp_weigh_slips WHERE status = ? "
                + "ORDER BY issued_at DESC, id DESC LIMIT ? OFFSET ?", ROW, status, limit, offset);
    }

    public long count(String status) {
        Long n = jdbc.queryForObject("SELECT count(*) FROM temp_weigh_slips WHERE status = ?", Long.class, status);
        return n == null ? 0 : n;
    }

    /** 印刷回数。<b>POST /print だけ</b>が呼ぶ（GET の閲覧・プレビューでは増やさない） */
    public void markPrinted(long id, LocalDateTime at) {
        jdbc.update("UPDATE temp_weigh_slips SET print_count = print_count + 1, last_printed_at = ? WHERE id = ?", at, id);
    }

    /** 比較して更新（CAS）。未転記のときだけ転記済みにする。@return 更新できた行数（0 または 1） */
    public int casConvert(long id, long slipId, LocalDateTime at, String by, String source) {
        return jdbc.update("UPDATE temp_weigh_slips SET status = 'CONVERTED', converted_slip_id = ?, converted_at = ?, "
                + "converted_by = ?, convert_source = ? WHERE id = ? AND status = 'ISSUED'", slipId, at, by, source, id);
    }

    /** 比較して更新（CAS）。未転記のときだけ作廃にする。@return 更新できた行数（0 または 1） */
    public int casVoid(long id, LocalDateTime at, String by, String reason) {
        return jdbc.update("UPDATE temp_weigh_slips SET status = 'VOID', voided_at = ?, voided_by = ?, void_reason = ? "
                + "WHERE id = ? AND status = 'ISSUED'", at, by, reason, id);
    }

    /**
     * 関連づけの検証用に正式伝票を<b>読むだけ</b>（専用の SELECT）。MyBatis の BaseMapper は挿入・更新・削除を
     * 持っているので、ここでは注入しない。
     */
    public Optional<SlipForLink> findSlipForLink(long slipId) {
        return findSlipsForLink(List.of(slipId)).stream().findFirst();
    }

    /**
     * 同じ専用 SELECT で複数を引く（一覧が「転記先の伝票番号」を出すため。{@code TempWeighSlipGuardTest} は
     * {@code FROM slips} の SQL がここ 1 本だけであることを固定しているので、2 本目は足さない）。
     */
    public List<SlipForLink> findSlipsForLink(Collection<Long> slipIds) {
        if (slipIds.isEmpty()) return List.of();
        return jdbc.query(con -> {
            var ps = con.prepareStatement("SELECT id, slip_no, status, slip_type, created_at FROM slips WHERE id = ANY (?)");
            ps.setArray(1, con.createArrayOf("bigint", slipIds.toArray()));
            return ps;
        }, (rs, n) -> new SlipForLink(rs.getLong("id"), (Integer) rs.getObject("slip_no"), rs.getString("status"),
                rs.getString("slip_type"), ts(rs.getTimestamp("created_at"))));
    }
}
