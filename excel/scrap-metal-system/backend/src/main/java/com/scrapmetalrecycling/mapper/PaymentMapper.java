package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.Payment;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface PaymentMapper extends BaseMapper<Payment> {

    @Select("SELECT * FROM payments WHERE customer_id = #{customerId} ORDER BY payment_date DESC")
    List<Payment> findByCustomerId(@Param("customerId") Long customerId);

    /**
     * 入金 1 本の充て先を書き換える前に取る行錠。取消（{@code PaymentService.voidPayment}）と売鉄記録の「配分を直す」
     * （{@code SalesInspectionService.reallocatePayment}）が<b>同じ錠</b>を取り、充て先を読む前に待ち合わせる。
     * 片方だけだと、取消が古い充て先を読んで消し、付け替えた新しい充て先を残したまま VOIDED にする（Codex P1 #1683）。
     */
    @org.apache.ibatis.annotations.Options(flushCache = org.apache.ibatis.annotations.Options.FlushCachePolicy.TRUE)
    @Select("SELECT * FROM payments WHERE id = #{id} FOR UPDATE")
    Payment lockById(@Param("id") Long id);
    /** 期間内の入金（取消済みも含む。画面側で取り消し線にする） */
    @org.apache.ibatis.annotations.Select(
            "<script>SELECT * FROM payments WHERE 1=1 " +
            "<if test='from != null'> AND payment_date &gt;= #{from} </if>" +
            "<if test='to != null'> AND payment_date &lt;= #{to} </if>" +
            " ORDER BY payment_date DESC, id DESC LIMIT 500</script>")
    java.util.List<com.scrapmetalrecycling.entity.Payment> findInRange(
            @org.apache.ibatis.annotations.Param("from") java.time.LocalDate from,
            @org.apache.ibatis.annotations.Param("to") java.time.LocalDate to);

    /**
     * 未充当入金の件数と合計（有効な入金のうち、消込に使い切っていない残額がある行）。
     *
     * <p>前端の未充当 KPI が {@code GET /payments}（上の {@code findInRange} — LIMIT 500 の
     * 切片）を前端で合算していたのを SQL の全量集計に置き換えるためのもの。
     * 501 件目以降の未充当が黙って数から漏れる形だった。</p>
     *
     * <p>口径: {@code status <> 'VOIDED'}（取消は消込を全逆向してあるので、数えると
     * 幻の未充当が立つ）。残額 = {@code amount - SUM(allocated_amount)}（通帳の入金を充てた PAYMENT の行だけ・振込手数料として締めた FEE の行は通帳の金ではないので数えない・V210）。
     * 消込ゼロの入金は LEFT JOIN で残額 = 全額として数える。</p>
     */
    @Select("SELECT COUNT(*) AS count, COALESCE(SUM(t.remaining), 0) AS total FROM (" +
            "SELECT p.amount - COALESCE(SUM(pa.allocated_amount), 0) AS remaining " +
            "FROM payments p " +
            "LEFT JOIN payment_allocations pa ON pa.payment_id = p.id AND pa.kind = 'PAYMENT' " +
            "WHERE COALESCE(p.status,'ACTIVE') <> 'VOIDED' " +
            "GROUP BY p.id, p.amount" +
            ") t WHERE t.remaining > 0")
    java.util.Map<String, Object> sumUnallocated();
}
