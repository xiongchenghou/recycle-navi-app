package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.ProductCategory;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface ProductCategoryMapper extends BaseMapper<ProductCategory> {

    @Select("SELECT * FROM product_categories WHERE is_active = true ORDER BY display_order, name")
    List<ProductCategory> findAllActive();

    @Select("SELECT * FROM product_categories ORDER BY display_order, name")
    List<ProductCategory> findAllOrdered();
}
