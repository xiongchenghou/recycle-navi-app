package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.PaymentAllocation;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;
import java.util.List;

@Mapper
public interface PaymentAllocationMapper extends BaseMapper<PaymentAllocation> {

    /**
     * 振込手数料として締めた FEE の行（V210）を<b>入金日</b>で拾う —— 現金外の経費「支払手数料」（裁定 275）の唯一の出どころ。
     * 小口現金の帳簿（残高に入れない注記の行）と税理士の「振込手数料一覧」が読む。取消済みの入金は FEE の行ごと消えるが、
     * 念のため ACTIVE だけを見る。伝票 1 枚 ＝ 1 行（FEE は伝票ごとにその分を置く）。
     */
    @Select("SELECT p.payment_date, pa.allocated_amount AS amount, p.id AS payment_id, pa.id AS allocation_id, "
            + "       s.slip_no, COALESCE(NULLIF(c.name, ''), NULLIF(s.customer_name, ''), sh.customer_name) AS buyer_name "
            + "  FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id AND pa.kind = 'FEE' "
            + "  JOIN shipments sh ON sh.id = pa.shipment_id "
            + "  LEFT JOIN slips s ON s.id = sh.slip_id "
            + "  LEFT JOIN customers c ON c.id = p.customer_id "
            + " WHERE p.payment_date BETWEEN #{from} AND #{to} AND COALESCE(p.status, 'ACTIVE') <> 'VOIDED' "
            // テスト伝票の売りは税理士の売上記録から外れる（ShipmentMapper.findInRangeForTaxReport）ので、その手数料も出さない。
            // 伝票の無い出荷（手動出荷）は s が NULL → COALESCE で残る
            + "   AND " + com.scrapmetalrecycling.util.SlipTestScope.NOT_TEST_S + " "
            + " ORDER BY p.payment_date, p.id, s.slip_no, pa.id")
    List<com.scrapmetalrecycling.dto.TransferFeeExpenseRow> findTransferFeesByPaymentDate(
            @Param("from") java.time.LocalDate from, @Param("to") java.time.LocalDate to);

    @Select("SELECT * FROM payment_allocations WHERE payment_id = #{paymentId} ORDER BY created_at")
    List<PaymentAllocation> findByPaymentId(@Param("paymentId") Long paymentId);

    @Select("SELECT * FROM payment_allocations WHERE shipment_id = #{shipmentId} ORDER BY created_at")
    List<PaymentAllocation> findByShipmentId(@Param("shipmentId") Long shipmentId);

    /** 出荷伝票に対する消込済み合計金額（振込手数料として締めた FEE の行も含む＝売掛金が締まった額） */
    @Select("SELECT COALESCE(SUM(allocated_amount), 0) FROM payment_allocations WHERE shipment_id = #{shipmentId}")
    BigDecimal sumAllocatedByShipmentId(@Param("shipmentId") Long shipmentId);

    /**
     * 出荷伝票のうち<b>振込手数料として締めた額だけ</b>（FEE・裁定 275）。請求書の内訳で「入金」（通帳に入った額）と
     * 「手数料」を 2 行に分けて見せるため。締まったかの判断は従来どおり {@link #sumAllocatedByShipmentId}（FEE 込み）。
     */
    @Select("SELECT COALESCE(SUM(allocated_amount), 0) FROM payment_allocations WHERE shipment_id = #{shipmentId} AND kind = 'FEE'")
    BigDecimal sumFeeByShipmentId(@Param("shipmentId") Long shipmentId);

    /**
     * 入金に対する消込済み合計金額。🔴 <b>通帳の入金を充てた分（PAYMENT）だけ</b> —— 振込手数料として締めた行（FEE・V210）は
     * 通帳に入っていない金なので数えない（数えると未充当が偽って減り、入金の額を超えて消し込めてしまう）。
     * 出荷の側（{@link #sumAllocatedByShipmentId}）は FEE も数える（売掛金はそれで締まる）。
     */
    @Select("SELECT COALESCE(SUM(allocated_amount), 0) FROM payment_allocations WHERE payment_id = #{paymentId} AND kind = 'PAYMENT'")
    BigDecimal sumAllocatedByPaymentId(@Param("paymentId") Long paymentId);
    /**
     * 出荷ごとの消込合計を<b>1回のクエリで</b>返す（F8-C のサマリー用）。
     * 出荷1件ずつ sumAllocatedByShipmentId を呼ぶと出荷の数だけ往復する。
     * 取消済み(VOIDED)の入金による消込は voidPayment が行ごと削除するので、
     * ここで status を見る必要はない。
     */
    @org.apache.ibatis.annotations.Select(
            "SELECT shipment_id, COALESCE(SUM(allocated_amount),0) AS allocated " +
            "  FROM payment_allocations GROUP BY shipment_id")
    java.util.List<java.util.Map<String, Object>> sumAllocatedGroupByShipment();
}
