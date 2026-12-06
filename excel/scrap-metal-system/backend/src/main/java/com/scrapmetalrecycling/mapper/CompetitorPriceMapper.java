package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CompetitorPrice;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface CompetitorPriceMapper extends BaseMapper<CompetitorPrice> {

    @Select("SELECT DISTINCT ON (competitor_code, product_name) * " +
            "FROM competitor_prices ORDER BY competitor_code, product_name, price_date DESC")
    List<CompetitorPrice> findLatestAll();

    @Select("SELECT DISTINCT ON (product_name) * " +
            "FROM competitor_prices WHERE competitor_code = #{code} ORDER BY product_name, price_date DESC")
    List<CompetitorPrice> findLatestByCompetitor(String code);

    @Select("SELECT * FROM competitor_prices WHERE competitor_code = #{code} AND product_name = #{productName} " +
            "ORDER BY price_date DESC LIMIT #{limit}")
    List<CompetitorPrice> findHistory(String code, String productName, int limit);
}
