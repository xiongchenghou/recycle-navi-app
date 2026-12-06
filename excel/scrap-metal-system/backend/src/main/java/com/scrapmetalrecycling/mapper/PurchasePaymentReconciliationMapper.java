package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.dto.BankReconciliationDTO;
import com.scrapmetalrecycling.entity.PurchasePaymentReconciliation;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.util.List;

@Mapper
public interface PurchasePaymentReconciliationMapper extends BaseMapper<PurchasePaymentReconciliation> {

    @Select("""
            <script>
            SELECT p.id AS payment_id, p.customer_id, p.customer_name, p.payment_date,
                   p.bank_name, CASE WHEN p.status = 'ACTIVE' THEN p.amount ELSE 0 END AS system_amount,
                   p.amount AS recorded_amount, p.status AS payment_status,
                   r.id AS reconciliation_id, COALESCE(r.outcome, 'PENDING') AS outcome,
                   r.statement_amount, r.difference_amount, r.note, r.reconciled_by,
                   r.reconciled_at, COALESCE(r.reconciliation_count, 0) AS reconciliation_count
              FROM purchase_payments p
              LEFT JOIN LATERAL (
                    SELECT pr.*, CAST(COUNT(*) OVER () AS INTEGER) AS reconciliation_count
                      FROM purchase_payment_reconciliations pr
                     WHERE pr.payment_id = p.id
                     ORDER BY pr.reconciled_at DESC, pr.id DESC
                     LIMIT 1
              ) r ON TRUE
             WHERE p.method = 'TRANSFER'
               <if test="from != null">AND p.payment_date &gt;= #{from}</if>
               <if test="to != null">AND p.payment_date &lt;= #{to}</if>
             ORDER BY p.payment_date DESC, p.id DESC
            </script>
            """)
    List<BankReconciliationDTO> findChecklist(@Param("from") LocalDate from,
                                               @Param("to") LocalDate to);

    @Select("""
            SELECT p.id AS payment_id, p.customer_id, p.customer_name, p.payment_date,
                   p.bank_name, CASE WHEN p.status = 'ACTIVE' THEN p.amount ELSE 0 END AS system_amount,
                   p.amount AS recorded_amount, p.status AS payment_status,
                   r.id AS reconciliation_id, COALESCE(r.outcome, 'PENDING') AS outcome,
                   r.statement_amount, r.difference_amount, r.note, r.reconciled_by,
                   r.reconciled_at, COALESCE(r.reconciliation_count, 0) AS reconciliation_count
              FROM purchase_payments p
              LEFT JOIN LATERAL (
                    SELECT pr.*, CAST(COUNT(*) OVER () AS INTEGER) AS reconciliation_count
                      FROM purchase_payment_reconciliations pr
                     WHERE pr.payment_id = p.id
                     ORDER BY pr.reconciled_at DESC, pr.id DESC
                     LIMIT 1
              ) r ON TRUE
             WHERE p.id = #{paymentId}
            """)
    BankReconciliationDTO findOne(@Param("paymentId") Long paymentId);
}
