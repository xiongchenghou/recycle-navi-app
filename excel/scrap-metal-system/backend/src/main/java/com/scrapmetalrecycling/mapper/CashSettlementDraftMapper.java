package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Map;

/** 結算の下書き（V140）。JSONB は文字列で出し入れする（読みは {@code payload::text}） */
@Mapper
public interface CashSettlementDraftMapper {

    @Select("SELECT business_date AS \"businessDate\", payload::text AS \"payload\", updated_at AS \"updatedAt\", updated_by AS \"updatedBy\" "
            + "FROM cash_settlement_drafts WHERE business_date = #{date}")
    Map<String, Object> findByDate(@Param("date") LocalDate date);

    @Insert("INSERT INTO cash_settlement_drafts (business_date, payload, updated_at, updated_by) "
            + "VALUES (#{date}, CAST(#{payload} AS jsonb), #{updatedAt}, #{updatedBy}) "
            + "ON CONFLICT (business_date) DO UPDATE SET payload = EXCLUDED.payload, "
            + "updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by")
    int upsert(@Param("date") LocalDate date, @Param("payload") String payload,
               @Param("updatedAt") LocalDateTime updatedAt, @Param("updatedBy") String updatedBy);

    @Delete("DELETE FROM cash_settlement_drafts WHERE business_date = #{date}")
    int deleteByDate(@Param("date") LocalDate date);
}
