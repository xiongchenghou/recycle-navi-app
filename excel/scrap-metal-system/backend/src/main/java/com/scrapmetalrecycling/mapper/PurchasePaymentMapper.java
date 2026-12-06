package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.PurchasePayment;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

@Mapper
public interface PurchasePaymentMapper extends BaseMapper<PurchasePayment> {

    /** 支払履歴（顧客・期間の任意フィルター、新しい順） */
    @Select("""
            <script>
            SELECT * FROM purchase_payments
            <where>
                <if test="customerId != null">AND customer_id = #{customerId}</if>
                <if test="from != null">AND payment_date &gt;= #{from}</if>
                <if test="to != null">AND payment_date &lt;= #{to}</if>
            </where>
            ORDER BY payment_date DESC, id DESC
            </script>
            """)
    List<PurchasePayment> findByFilter(@Param("customerId") Long customerId,
                                       @Param("from") LocalDate from,
                                       @Param("to") LocalDate to);

    /** 行ロック付き単行取得（支払取消の並行二重取消防止用） */
    @Select("SELECT * FROM purchase_payments WHERE id = #{id} FOR UPDATE")
    PurchasePayment selectByIdForUpdate(@Param("id") Long id);

    /**
     * 現金口径: 日次締め（理論残高）に算入する買掛金支払は
     * method='CASH' かつ status='ACTIVE' のみ（TRANSFER・取消済みは対象外）。
     */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM purchase_payments " +
            "WHERE payment_date = #{date} AND method = 'CASH' AND status = 'ACTIVE'")
    BigDecimal sumCashByDate(@Param("date") LocalDate date);

    /** 現金口径（期間版）: 期間サマリーの理論残高用 */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM purchase_payments " +
            "WHERE payment_date BETWEEN #{dateFrom} AND #{dateTo} AND method = 'CASH' AND status = 'ACTIVE'")
    BigDecimal sumCashByDateRange(@Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    /**
     * その買掛金に、取り消されていない支払（purchase_payments.status='ACTIVE'）の配分が何件あるか。
     * 事後の支払方法の訂正（裁定 266）は、本当に払った記録がある月結・振込を止める —— 黙って消すと二重に払った形になる。
     * 補録の「支払済」（配分の無い PAID）は 0 件なので止めない
     */
    @Select("SELECT COUNT(*) FROM purchase_payment_allocations a JOIN purchase_payments p ON p.id = a.payment_id "
            + "WHERE a.payable_id = #{payableId} AND p.status = 'ACTIVE'")
    long countActiveAllocationsForPayable(@Param("payableId") long payableId);

    /** V60 の不変現金交付事実に接続済みか。 */
    @Select("SELECT EXISTS(SELECT 1 FROM cash_events "
            + "WHERE event_type='PAYABLE_CASH_PAID_OUT' AND source_type='PURCHASE_PAYMENT' "
            + "AND source_id=CAST(#{paymentId} AS text) AND source_version=1)")
    boolean hasCashPayoutEvent(@Param("paymentId") long paymentId);
}
