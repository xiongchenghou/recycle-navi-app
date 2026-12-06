package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CopperPrice;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Mapper
public interface CopperPriceMapper extends BaseMapper<CopperPrice> {

    @Select("SELECT * FROM copper_prices ORDER BY price_date DESC LIMIT 1")
    CopperPrice findLatest();

    /** 期間内の日次建値（同一日に複数レコードがある場合は最新 id を採用） */
    @Select("SELECT price_date, price FROM (" +
            "SELECT price_date, price, ROW_NUMBER() OVER (PARTITION BY price_date ORDER BY id DESC) as rn " +
            "FROM copper_prices WHERE price_date >= #{dateFrom} AND price_date <= #{dateTo}" +
            ") t WHERE rn = 1 ORDER BY price_date")
    List<Map<String, Object>> findDailyLatestInRange(@Param("dateFrom") LocalDate dateFrom,
                                                      @Param("dateTo") LocalDate dateTo);
}
