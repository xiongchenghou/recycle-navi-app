package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CustomerPrepaidBalance;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;

@Mapper
public interface CustomerPrepaidBalanceMapper extends BaseMapper<CustomerPrepaidBalance> {

    /** 全顧客の前払残高合計（サマリー用 prepaidTotal） */
    @Select("SELECT COALESCE(SUM(balance), 0) FROM customer_prepaid_balances")
    BigDecimal sumBalances();

    /**
     * 行ロック付き取得（FOR UPDATE）。前払残高を消費（SPENDING）する前に
     * 必ずこちらで読み、プール計算を安定させる（並行二重消費の防止）。
     * 行が存在しない場合は null（残高0扱い）。
     */
    @Select("SELECT * FROM customer_prepaid_balances WHERE customer_id = #{customerId} FOR UPDATE")
    CustomerPrepaidBalance selectForUpdate(@Param("customerId") Long customerId);

    /**
     * 原子的デルタ更新（UPSERT）。絶対値の上書きではなく増減分を適用することで、
     * 並行トランザクション間の lost update（繰越消失・二重消費）を排除する。
     * delta 正=繰越追加、負=消費。
     */
    @Insert("INSERT INTO customer_prepaid_balances(customer_id, balance, updated_at) " +
            "VALUES(#{customerId}, #{delta}, NOW()) " +
            "ON CONFLICT (customer_id) DO UPDATE SET " +
            "balance = customer_prepaid_balances.balance + #{delta}, updated_at = NOW()")
    int applyDelta(@Param("customerId") Long customerId, @Param("delta") BigDecimal delta);
}
