package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.dto.ProductCategoryDTO;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.ProductCategory;
import com.scrapmetalrecycling.mapper.ProductCategoryMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.stream.Collectors;

@Service
@Transactional
@RequiredArgsConstructor
public class ProductCategoryService {

    private final ProductCategoryMapper categoryMapper;
    private final ProductMapper productMapper;

    @Transactional(readOnly = true)
    public List<ProductCategoryDTO> getAllActive() {
        List<ProductCategory> cats = categoryMapper.findAllActive();
        return cats.stream().map(this::toDTOWithCount).collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public List<ProductCategoryDTO> getAll() {
        List<ProductCategory> cats = categoryMapper.findAllOrdered();
        return cats.stream().map(this::toDTOWithCount).collect(Collectors.toList());
    }

    public ProductCategoryDTO create(ProductCategoryDTO dto) {
        // Check name uniqueness
        LambdaQueryWrapper<ProductCategory> qw = new LambdaQueryWrapper<>();
        qw.eq(ProductCategory::getName, dto.getName());
        if (categoryMapper.selectCount(qw) > 0) {
            throw new IllegalStateException("同名のカテゴリが既に存在します: " + dto.getName());
        }

        ProductCategory cat = ProductCategory.builder()
                .name(dto.getName())
                .displayOrder(dto.getDisplayOrder() != null ? dto.getDisplayOrder() : 0)
                .color(dto.getColor() != null ? dto.getColor() : "#64748b")
                .icon(dto.getIcon() != null ? dto.getIcon() : "")
                .build();
        categoryMapper.insert(cat);
        return toDTOWithCount(cat);
    }

    public ProductCategoryDTO update(Long id, ProductCategoryDTO dto) {
        ProductCategory cat = categoryMapper.selectById(id);
        if (cat == null) throw new ResourceNotFoundException("カテゴリが見つかりません: " + id);

        String oldName = cat.getName();
        String newName = dto.getName();

        if (dto.getName() != null) cat.setName(newName);
        if (dto.getColor() != null) cat.setColor(dto.getColor());
        if (dto.getIcon() != null) cat.setIcon(dto.getIcon());
        if (dto.getDisplayOrder() != null) cat.setDisplayOrder(dto.getDisplayOrder());
        if (dto.getIsActive() != null) cat.setIsActive(dto.getIsActive());

        categoryMapper.updateById(cat);

        // Sync products.category when name changes
        if (newName != null && !oldName.equals(newName)) {
            UpdateWrapper<Product> uw = new UpdateWrapper<>();
            uw.eq("category", oldName).set("category", newName);
            productMapper.update(null, uw);
        }

        return toDTOWithCount(cat);
    }

    public void deactivate(Long id) {
        ProductCategory cat = categoryMapper.selectById(id);
        if (cat == null) throw new ResourceNotFoundException("カテゴリが見つかりません: " + id);
        cat.setIsActive(false);
        categoryMapper.updateById(cat);
    }

    public void reorder(List<Long> orderedIds) {
        for (int i = 0; i < orderedIds.size(); i++) {
            ProductCategory cat = categoryMapper.selectById(orderedIds.get(i));
            if (cat != null) {
                cat.setDisplayOrder(i + 1);
                categoryMapper.updateById(cat);
            }
        }
    }

    private ProductCategoryDTO toDTOWithCount(ProductCategory cat) {
        LambdaQueryWrapper<Product> qw = new LambdaQueryWrapper<>();
        qw.eq(Product::getCategory, cat.getName())
          .eq(Product::getIsActive, true);
        long count = productMapper.selectCount(qw);

        return ProductCategoryDTO.builder()
                .id(cat.getId())
                .name(cat.getName())
                .displayOrder(cat.getDisplayOrder())
                .color(cat.getColor())
                .icon(cat.getIcon())
                .isActive(cat.getIsActive())
                .productCount((int) count)
                .build();
    }
}
