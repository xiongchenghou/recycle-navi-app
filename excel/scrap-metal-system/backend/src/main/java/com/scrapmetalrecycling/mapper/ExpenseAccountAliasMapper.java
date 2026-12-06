package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.ExpenseAccountAlias;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface ExpenseAccountAliasMapper extends BaseMapper<ExpenseAccountAlias> {

    @Select("SELECT * FROM expense_account_aliases ORDER BY account_id, id")
    List<ExpenseAccountAlias> findAllOrdered();

    /** 完全一致照合の唯一の入口（あいまい照合は用意しない） */
    @Select("SELECT * FROM expense_account_aliases WHERE normalized_alias = #{normalizedAlias}")
    ExpenseAccountAlias findByNormalized(@Param("normalizedAlias") String normalizedAlias);

    @Select("SELECT * FROM expense_account_aliases WHERE account_id = #{accountId} ORDER BY id")
    List<ExpenseAccountAlias> findByAccountId(@Param("accountId") Long accountId);

    /** 科目を物理削除する際、宙に浮く別名を残さないため */
    @Delete("DELETE FROM expense_account_aliases WHERE account_id = #{accountId}")
    int deleteByAccountId(@Param("accountId") Long accountId);
}
