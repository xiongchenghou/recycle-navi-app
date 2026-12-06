package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.entity.FavoriteProduct;
import com.scrapmetalrecycling.mapper.FavoriteProductMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

@Service
@Transactional
@RequiredArgsConstructor
public class FavoriteProductService {

    private final FavoriteProductMapper favoriteProductMapper;

    /**
     * 获取操作员的常用商品列表（按使用次数降序）
     */
    @Transactional(readOnly = true)
    public List<FavoriteProduct> getTopProducts(Long operatorId, int limit) {
        LambdaQueryWrapper<FavoriteProduct> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(FavoriteProduct::getOperatorId, operatorId)
               .gt(FavoriteProduct::getUseCount, 0)
               .orderByDesc(FavoriteProduct::getUseCount)
               .last("LIMIT " + Math.min(Math.max(limit, 1), 500));
        return favoriteProductMapper.selectList(wrapper);
    }

    /**
     * 获取操作员收藏的商品
     */
    @Transactional(readOnly = true)
    public List<FavoriteProduct> getFavorites(Long operatorId) {
        LambdaQueryWrapper<FavoriteProduct> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(FavoriteProduct::getOperatorId, operatorId)
               .eq(FavoriteProduct::getIsFavorited, true)
               .orderByDesc(FavoriteProduct::getUseCount);
        return favoriteProductMapper.selectList(wrapper);
    }

    /**
     * 增加商品使用次数
     */
    public void incrementUseCount(Long operatorId, Long productId) {
        FavoriteProduct fav = findOrCreate(operatorId, productId);
        fav.setUseCount(fav.getUseCount() + 1);
        fav.setLastUsed(LocalDateTime.now());
        favoriteProductMapper.updateById(fav);
    }

    /**
     * 切换收藏状态
     */
    public FavoriteProduct toggleFavorite(Long operatorId, Long productId) {
        FavoriteProduct fav = findOrCreate(operatorId, productId);
        fav.setIsFavorited(!fav.getIsFavorited());
        favoriteProductMapper.updateById(fav);
        return fav;
    }

    private FavoriteProduct findOrCreate(Long operatorId, Long productId) {
        LambdaQueryWrapper<FavoriteProduct> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(FavoriteProduct::getOperatorId, operatorId)
               .eq(FavoriteProduct::getProductId, productId);
        FavoriteProduct fav = favoriteProductMapper.selectOne(wrapper);
        if (fav == null) {
            fav = FavoriteProduct.builder()
                    .operatorId(operatorId)
                    .productId(productId)
                    .useCount(0)
                    .isFavorited(false)
                    .build();
            favoriteProductMapper.insert(fav);
        }
        return fav;
    }
}
