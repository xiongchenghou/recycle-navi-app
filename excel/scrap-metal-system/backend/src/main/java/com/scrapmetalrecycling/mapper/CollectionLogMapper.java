package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CollectionLog;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface CollectionLogMapper extends BaseMapper<CollectionLog> {

    @Select("SELECT * FROM collection_logs WHERE customer_id = #{customerId} ORDER BY action_date DESC, created_at DESC")
    List<CollectionLog> findByCustomerId(@Param("customerId") Long customerId);

    /**
     * 顧客ごとの最新督促記録を1行ずつ返す（買主別ワークベンチの「要フォロー」判定用）。
     * 顧客数ぶん findByCustomerId を回すと N+1 になるので1クエリで取る。
     * DISTINCT ON は PostgreSQL 方言 — 本リポジトリは既に '~' 正規表現等 PG 専用構文を使用済み。
     */
    @Select("SELECT DISTINCT ON (customer_id) * FROM collection_logs " +
            "ORDER BY customer_id, action_date DESC, created_at DESC")
    List<CollectionLog> findLatestPerCustomer();
}
