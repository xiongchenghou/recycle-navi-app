package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.dto.OffSlipChargeStatRow;
import com.scrapmetalrecycling.entity.SlipOffCharge;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface SlipOffChargeMapper extends BaseMapper<SlipOffCharge> {

    @Select("SELECT * FROM slip_off_charges WHERE slip_id = #{slipId} ORDER BY sort_order, id")
    List<SlipOffCharge> findBySlipId(@Param("slipId") Long slipId);

    @Select("SELECT COUNT(*) FROM slip_off_charges WHERE slip_id = #{slipId}")
    int countBySlipId(@Param("slipId") Long slipId);

    @Delete("DELETE FROM slip_off_charges WHERE slip_id = #{slipId}")
    int deleteBySlipId(@Param("slipId") Long slipId);

    /**
     * 期間の別収費用（取引日で数える・テスト伝票は除く）。作廃の伝票の行も返し、voided で印を付ける
     * （画面は灰色で残し、合計からは外す）。
     */
    @Select("""
            SELECT c.id, c.slip_id, s.slip_no, s.transaction_date, s.customer_name, s.payment_method,
                   s.operator_name, (s.status = 'VOID') AS voided,
                   c.name, c.unit_kind, c.unit_label, c.quantity, c.unit_price, c.default_price, c.amount, c.created_by, c.created_at
              FROM slip_off_charges c
              JOIN slips s ON s.id = c.slip_id
             WHERE s.transaction_date >= #{from} AND s.transaction_date < #{toExclusive}
               AND COALESCE(s.is_test, false) = false
             ORDER BY s.transaction_date, s.slip_no, c.sort_order, c.id
            """)
    List<OffSlipChargeStatRow> findInRange(@Param("from") LocalDateTime from,
                                           @Param("toExclusive") LocalDateTime toExclusive);
}
