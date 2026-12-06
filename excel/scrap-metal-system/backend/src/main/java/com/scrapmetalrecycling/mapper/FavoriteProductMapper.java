package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.FavoriteProduct;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface FavoriteProductMapper extends BaseMapper<FavoriteProduct> {
}
