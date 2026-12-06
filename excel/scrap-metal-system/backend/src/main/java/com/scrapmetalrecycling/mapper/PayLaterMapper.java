package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.dto.PayLaterRowDTO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 後日払いの「未払い一覧」（大王 2026-09-27）。待ちは買掛金の行（purchase_payables）で持つので、
 * 伝票の支払方法が PAY_LATER の行だけを読む。作廃した伝票・テストの伝票は出さない。
 */
@Mapper
public interface PayLaterMapper {

    String COLUMNS = "p.id AS payable_id, p.slip_id, s.slip_no, COALESCE(s.customer_name, p.customer_name) AS customer_name, "
            + "COALESCE(s.slip_type, 'PURCHASE') AS slip_type, s.transaction_date::date AS slip_date, p.due_date, "
            + "p.amount, p.status, COALESCE(s.status, 'SAVED') AS slip_status, p.paid_at, p.paid_by ";

    String LIVE_PAY_LATER = "s.payment_method = 'PAY_LATER' AND COALESCE(s.status, 'SAVED') <> 'VOID' "
            + "AND COALESCE(s.is_test, FALSE) = FALSE ";

    /** まだ払っていない後日払い。約定日の古い順（期限切れが先） */
    @Select("SELECT " + COLUMNS + "FROM purchase_payables p JOIN slips s ON s.id = p.slip_id "
            + "WHERE " + LIVE_PAY_LATER + "AND p.status = 'UNPAID' "
            + "ORDER BY p.due_date ASC, s.slip_no ASC LIMIT 500")
    List<PayLaterRowDTO> findOpen();

    /** 払った後日払い（{@code since} 以降）。新しい順 */
    @Select("SELECT " + COLUMNS + "FROM purchase_payables p JOIN slips s ON s.id = p.slip_id "
            + "WHERE " + LIVE_PAY_LATER + "AND p.status = 'PAID' AND p.paid_at >= #{since} "
            + "ORDER BY p.paid_at DESC LIMIT 500")
    List<PayLaterRowDTO> findPaidSince(@Param("since") LocalDateTime since);

    /** 伝票 No で 1 件（払った・まだ、どちらも。作廃・テストは出さない） */
    @Select("SELECT " + COLUMNS + "FROM purchase_payables p JOIN slips s ON s.id = p.slip_id "
            + "WHERE " + LIVE_PAY_LATER + "AND s.slip_no = #{slipNo} AND p.status IN ('UNPAID', 'PAID') "
            + "ORDER BY p.id DESC LIMIT 1")
    PayLaterRowDTO findBySlipNo(@Param("slipNo") int slipNo);

    /** 伝票 id で 1 件 */
    @Select("SELECT " + COLUMNS + "FROM purchase_payables p JOIN slips s ON s.id = p.slip_id "
            + "WHERE s.id = #{slipId} AND s.payment_method = 'PAY_LATER' LIMIT 1")
    PayLaterRowDTO findBySlipId(@Param("slipId") long slipId);

    /** 今日が約定日のまだの件数 */
    @Select("SELECT COUNT(*) FROM purchase_payables p JOIN slips s ON s.id = p.slip_id "
            + "WHERE " + LIVE_PAY_LATER + "AND p.status = 'UNPAID' AND p.due_date = #{today}")
    long countDueOn(@Param("today") LocalDate today);

    /** 約定日を過ぎたまだの件数 */
    @Select("SELECT COUNT(*) FROM purchase_payables p JOIN slips s ON s.id = p.slip_id "
            + "WHERE " + LIVE_PAY_LATER + "AND p.status = 'UNPAID' AND p.due_date < #{today}")
    long countOverdue(@Param("today") LocalDate today);
}
