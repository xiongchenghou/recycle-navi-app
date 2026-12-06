package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.PriceAlert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

@Mapper
public interface PriceAlertMapper extends BaseMapper<PriceAlert> {

    @Select("SELECT * FROM price_alerts WHERE is_read = false ORDER BY created_at DESC")
    List<PriceAlert> findUnread();

    @Update("UPDATE price_alerts SET is_read = true WHERE is_read = false")
    int markAllRead();

    /** 同じアラート署名の並行書込を直列化する（トランザクション終了時に自動解放）。 */
    @Select("WITH lock_row AS MATERIALIZED (" +
            "SELECT pg_advisory_xact_lock(hashtextextended(#{signature}, 0))) " +
            "SELECT hashtextextended(#{signature}, 0) FROM lock_row")
    Long lockSignature(@Param("signature") String signature);

    /**
     * 金属相場は product_name が NULL なので、V24 の部分unique indexの対象外になる。
     * NULL安全比較で同日・同系列・同値動きの既存行を明示的に確認する。
     */
    @Select("SELECT COUNT(*) FROM price_alerts " +
            "WHERE alert_date = #{alertDate} AND metal_type = #{metalType} " +
            "AND source_name IS NOT DISTINCT FROM #{sourceName} " +
            "AND product_name IS NOT DISTINCT FROM #{productName} " +
            "AND old_price = #{oldPrice} AND new_price = #{newPrice}")
    int countMatching(@Param("alertDate") LocalDate alertDate,
                      @Param("metalType") String metalType,
                      @Param("sourceName") String sourceName,
                      @Param("productName") String productName,
                      @Param("oldPrice") BigDecimal oldPrice,
                      @Param("newPrice") BigDecimal newPrice);
}
