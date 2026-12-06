package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.ExpenseCategory;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface ExpenseCategoryMapper extends BaseMapper<ExpenseCategory> {
}
