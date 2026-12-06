package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 売鉄記録の検収訂正の 3 つの表（V204 仮番・裁定 258）を読み書きするだけの薄い層。判断は持たない。
 *
 * <ul>
 *   <li>{@code sale_record_baselines} … 当社の計量の写し。<b>一度だけ書く</b>（ON CONFLICT DO NOTHING・UPDATE しない）</li>
 *   <li>{@code sale_record_checks} … 確認済の印</li>
 *   <li>{@code sale_statements} … 買主の仕切書の合計（日 × 買主）</li>
 * </ul>
 * 時刻は JST をアプリが書く（DB の DEFAULT は本番 UTC）。
 */
@Component
@RequiredArgsConstructor
public class SaleInspectionStore {

    private final JdbcTemplate jdbc;

    private NamedParameterJdbcTemplate named() {
        return new NamedParameterJdbcTemplate(jdbc);
    }

    private static Timestamp now() {
        return Timestamp.valueOf(LocalDateTime.now(JstBusinessDate.ZONE));
    }

    /** @return 今回書いたら true（既にあれば何もせず false） */
    public boolean captureBaselineIfAbsent(long slipId, String itemsJson, BigDecimal total, BigDecimal tax, String by) {
        return jdbc.update("INSERT INTO sale_record_baselines (slip_id, items_json, total_amount, tax_amount, captured_at, captured_by) "
                + "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (slip_id) DO NOTHING", slipId, itemsJson, total, tax, now(), by) > 0;
    }

    public Map<Long, String> baselines(Collection<Long> slipIds) {
        Map<Long, String> out = new HashMap<>();
        if (slipIds.isEmpty()) return out;
        named().query("SELECT slip_id, items_json FROM sale_record_baselines WHERE slip_id IN (:ids)",
                new MapSqlParameterSource("ids", slipIds),
                rs -> { out.put(rs.getLong(1), rs.getString(2)); });
        return out;
    }

    public boolean isChecked(long slipId) {
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM sale_record_checks WHERE slip_id = ?", Integer.class, slipId);
        return n != null && n > 0;
    }

    public record Check(LocalDateTime at, String by) {}

    public Map<Long, Check> checks(Collection<Long> slipIds) {
        Map<Long, Check> out = new HashMap<>();
        if (slipIds.isEmpty()) return out;
        named().query("SELECT slip_id, checked_at, checked_by FROM sale_record_checks WHERE slip_id IN (:ids)",
                new MapSqlParameterSource("ids", slipIds),
                rs -> { out.put(rs.getLong(1), new Check(rs.getTimestamp(2).toLocalDateTime(), rs.getString(3))); });
        return out;
    }

    /** @return 今回印を付けたら true */
    public boolean check(long slipId, String by) {
        return jdbc.update("INSERT INTO sale_record_checks (slip_id, checked_at, checked_by) VALUES (?, ?, ?) "
                + "ON CONFLICT (slip_id) DO NOTHING", slipId, now(), by) > 0;
    }

    /** @return 印があって外したら true */
    public boolean uncheck(long slipId) {
        return jdbc.update("DELETE FROM sale_record_checks WHERE slip_id = ?", slipId) > 0;
    }

    /**
     * 伝票の完全削除（作廃済み・未印刷のみ）に付いて、当社の計量と確認の印を消す。
     * 2 表とも slips への FK を持つので、消さないと伝票の DELETE が FK 違反で 500 になる。
     * 削除の事実と中身は slip_audit_log（PERMANENT_DELETE）に残る。
     */
    public void forgetSlip(long slipId) {
        jdbc.update("DELETE FROM sale_record_checks WHERE slip_id = ?", slipId);
        jdbc.update("DELETE FROM sale_record_baselines WHERE slip_id = ?", slipId);
    }

    public record Statement(LocalDate date, long customerId, BigDecimal total, LocalDateTime updatedAt, String updatedBy) {}

    public List<Statement> statements(LocalDate from, LocalDate toExclusive) {
        return jdbc.query("SELECT transaction_date, customer_id, statement_total, updated_at, updated_by FROM sale_statements "
                        + "WHERE transaction_date >= ? AND transaction_date < ? ORDER BY transaction_date, customer_id",
                (rs, i) -> new Statement(rs.getDate(1).toLocalDate(), rs.getLong(2), rs.getBigDecimal(3),
                        rs.getTimestamp(4).toLocalDateTime(), rs.getString(5)),
                java.sql.Date.valueOf(from), java.sql.Date.valueOf(toExclusive));
    }

    public void putStatement(LocalDate date, long customerId, BigDecimal total, String by) {
        jdbc.update("INSERT INTO sale_statements (transaction_date, customer_id, statement_total, updated_at, updated_by) "
                        + "VALUES (?, ?, ?, ?, ?) ON CONFLICT (transaction_date, customer_id) DO UPDATE "
                        + "SET statement_total = EXCLUDED.statement_total, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by",
                java.sql.Date.valueOf(date), customerId, total, now(), by);
    }

    public void deleteStatement(LocalDate date, long customerId) {
        jdbc.update("DELETE FROM sale_statements WHERE transaction_date = ? AND customer_id = ?", java.sql.Date.valueOf(date), customerId);
    }
}
