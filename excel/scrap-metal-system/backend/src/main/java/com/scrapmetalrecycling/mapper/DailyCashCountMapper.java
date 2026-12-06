package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.DailyCashCount;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;

@Mapper
public interface DailyCashCountMapper extends BaseMapper<DailyCashCount> {

    @Select("SELECT * FROM daily_cash_counts WHERE count_date = #{date}")
    DailyCashCount findByDate(@Param("date") LocalDate date);

    /** 指定日より前の直近の日次締めを取得（前日繰越 opening_balance の算出用） */
    @Select("SELECT * FROM daily_cash_counts WHERE count_date < #{date} ORDER BY count_date DESC LIMIT 1")
    DailyCashCount findLatestBefore(@Param("date") LocalDate date);

    /** 税理士月次報告（F2）: 対象月の日次締め一覧（継続性検査・未締め日検出用） */
    @Select("SELECT * FROM daily_cash_counts WHERE count_date >= #{dateFrom} AND count_date <= #{dateTo} ORDER BY count_date")
    java.util.List<DailyCashCount> findByDateRange(@Param("dateFrom") LocalDate dateFrom,
                                                   @Param("dateTo") LocalDate dateTo);

    /**
     * 同じ日の現金の書き込み（結算・補充）を直列にする advisory lock（取引終了で自動解放）。
     * 鍵は接頭辞つきの文字列を hashtext で int にしたもの（他の用途の advisory lock と衝突しにくくする）。
     */
    @org.apache.ibatis.annotations.Select("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(#{key}))) t")
    // 鍵の後に読み直す行が MyBatis の一級キャッシュ（同じトランザクション内の前回の selectById）から返らないよう、ここで捨てる（#878 A P1）
    @org.apache.ibatis.annotations.Options(flushCache = org.apache.ibatis.annotations.Options.FlushCachePolicy.TRUE)
    Integer lockDay(@org.apache.ibatis.annotations.Param("key") String key);
}
