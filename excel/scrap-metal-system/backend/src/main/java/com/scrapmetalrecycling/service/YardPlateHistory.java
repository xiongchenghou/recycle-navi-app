package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.YardScaleRules;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 一連番号の過去の伝票にある車牌詳細（F8／F9 の {@link YardArrivalService} と「看车牌」の {@link YardPlateLookService} が同じ所を見る）。
 */
@Component
public class YardPlateHistory {
    /** 過去の伝票で詳細を補うときに遡る日数。 */
    static final int HISTORY_DAYS = 400;

    private final JdbcTemplate jdbc;

    public YardPlateHistory(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 詳細が全部そろった物だけ。読めなければ空（補わない・下げない。伝票側の不調で F8 や「看车牌」を止めない）。
     *
     * @param excludeSlipId この伝票は数えない（自分の答えを自分で裏づけない）。無ければ null
     */
    public List<YardScaleRules.Detail> details(String plateNo, LocalDateTime before, Long excludeSlipId) {
        if (plateNo == null) return List.of();
        try {
            return jdbc.query(
                    "SELECT DISTINCT TRIM(plate_region) AS r, TRIM(plate_class) AS c, TRIM(plate_kana) AS k FROM slips "
                            + "WHERE plate_no = ? AND transaction_date >= ? AND transaction_date < ? "
                            + "AND (status IS NULL OR status <> 'VOID') AND id <> ? "
                            + "AND TRIM(COALESCE(plate_region, '')) <> '' AND TRIM(COALESCE(plate_class, '')) <> '' "
                            + "AND TRIM(COALESCE(plate_kana, '')) <> ''",
                    (rs, i) -> new YardScaleRules.Detail(rs.getString("r"), rs.getString("c"), rs.getString("k")),
                    plateNo, Timestamp.valueOf(before.minusDays(HISTORY_DAYS)),
                    Timestamp.valueOf(before), excludeSlipId == null ? -1L : excludeSlipId);
        } catch (DataAccessException e) {
            return List.of();
        }
    }
}
