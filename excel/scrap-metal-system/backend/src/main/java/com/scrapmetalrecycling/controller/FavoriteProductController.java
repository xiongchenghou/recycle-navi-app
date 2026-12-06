package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.entity.FavoriteProduct;
import com.scrapmetalrecycling.service.FavoriteProductService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/favorites")
@RequiredArgsConstructor
public class FavoriteProductController {

    private final FavoriteProductService favoriteProductService;

    /**
     * 获取操作员的常用商品（按使用频率排序，默认top 20）
     */
    @GetMapping("/{operatorId}")
    public ResponseEntity<List<FavoriteProduct>> getTopProducts(
            @PathVariable Long operatorId,
            @RequestParam(defaultValue = "20") int limit) {
        return ResponseEntity.ok(favoriteProductService.getTopProducts(operatorId, limit));
    }

    /**
     * 记录商品使用
     */
    @PostMapping("/{operatorId}/use/{productId}")
    public ResponseEntity<Void> recordUse(
            @PathVariable Long operatorId,
            @PathVariable Long productId) {
        favoriteProductService.incrementUseCount(operatorId, productId);
        return ResponseEntity.ok().build();
    }

    /**
     * 切换收藏状态
     */
    @PostMapping("/{operatorId}/toggle/{productId}")
    public ResponseEntity<FavoriteProduct> toggleFavorite(
            @PathVariable Long operatorId,
            @PathVariable Long productId) {
        return ResponseEntity.ok(favoriteProductService.toggleFavorite(operatorId, productId));
    }
}
