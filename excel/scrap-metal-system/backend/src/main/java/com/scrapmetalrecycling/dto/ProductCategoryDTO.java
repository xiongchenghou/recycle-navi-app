package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ProductCategoryDTO {

    private Long id;
    private String name;
    private Integer displayOrder;
    private String color;
    private String icon;
    private Boolean isActive;
    private Integer productCount;
}
