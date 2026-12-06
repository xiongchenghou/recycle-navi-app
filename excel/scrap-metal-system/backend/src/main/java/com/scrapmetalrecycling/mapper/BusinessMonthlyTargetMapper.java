package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Map;

/** 今月の仕入目標（V174 仮番号・月に 1 行）。 */
@Mapper
public interface BusinessMonthlyTargetMapper {

    @Select("SELECT target_month, purchase_amount, updated_by, updated_at FROM business_monthly_targets "
            + "WHERE target_month = #{month}")
    Map<String, Object> find(@Param("month") LocalDate month);

    @Insert("INSERT INTO business_monthly_targets (target_month, purchase_amount, updated_by, updated_at) "
            + "VALUES (#{month}, #{amount}, #{by}, #{at}) ON CONFLICT (target_month) DO UPDATE SET "
            + "purchase_amount = EXCLUDED.purchase_amount, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at")
    int upsert(@Param("month") LocalDate month, @Param("amount") BigDecimal amount,
               @Param("by") String by, @Param("at") LocalDateTime at);

    @org.apache.ibatis.annotations.Delete("DELETE FROM business_monthly_targets WHERE target_month = #{month}")
    int delete(@Param("month") LocalDate month);
}
