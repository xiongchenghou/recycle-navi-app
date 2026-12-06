package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.RetentionAbsenceEpisode;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface RetentionAbsenceEpisodeMapper extends BaseMapper<RetentionAbsenceEpisode> {

    /** 同じ不在（客×最後に来た日）は 1 行だけ。10:40・11:40 の再実行でも増えない。@return 書いた行数 */
    @Insert("INSERT INTO retention_absence_episodes (customer_id, last_visit_before, overdue_since, flagged_on, flagged_at) " +
            "VALUES (#{customerId}, #{lastVisitBefore}, #{overdueSince}, #{flaggedOn}, #{flaggedAt}) " +
            "ON CONFLICT (customer_id, last_visit_before) DO NOTHING")
    int insertIfAbsent(@Param("customerId") Long customerId, @Param("lastVisitBefore") LocalDate lastVisitBefore,
                       @Param("overdueSince") LocalDate overdueSince, @Param("flaggedOn") LocalDate flaggedOn,
                       @Param("flaggedAt") LocalDateTime flaggedAt);

    /** 一覧に入った 1 回分と、その後に戻った日（無ければ null） */
    record EpisodeReturn(Long customerId, LocalDate flaggedOn, LocalDate returnedOn) {}

    /**
     * {@code flagged_on} が [from, to] の不在と、<b>一覧に入った日から 30 日以内</b>（大王 11-21 卡答「拉回」）に
     * 買取で来た最初の日。来場の口径は {@link RetentionVisitMapper#visitsBetween} と同じ（どの品目でも来たら来た）。
     */
    @Select("SELECT e.customer_id AS customer_id, e.flagged_on AS flagged_on, " +
            "MIN(CAST(s.transaction_date AS date)) AS returned_on " +
            "FROM retention_absence_episodes e " +
            "LEFT JOIN slips s ON s.customer_id = e.customer_id " +
            "AND s.transaction_date >= e.flagged_on AND s.transaction_date < e.flagged_on + #{windowDays} + 1 " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND COALESCE(s.status,'SAVED') <> 'VOID' " +
            "AND COALESCE(s.is_test, FALSE) = FALSE " +
            "WHERE e.flagged_on >= #{from} AND e.flagged_on <= #{to} " +
            "GROUP BY e.id, e.customer_id, e.flagged_on ORDER BY e.flagged_on, e.customer_id")
    List<EpisodeReturn> episodesWithReturn(@Param("from") LocalDate from, @Param("to") LocalDate to,
                                           @Param("windowDays") int windowDays);
}
