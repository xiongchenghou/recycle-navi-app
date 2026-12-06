package com.scrapmetalrecycling.service;

import java.math.BigDecimal;

/** 官网价格中心可持久化到 DECIMAL(10,2) 的整数价格唯一校验器。 */
final class PriceCenterPriceValidator {
    static final BigDecimal MAX_PRICE = new BigDecimal("99999999");

    private PriceCenterPriceValidator() {
    }

    static void requireValid(BigDecimal price) {
        if (price == null || price.signum() <= 0
                || price.stripTrailingZeros().scale() > 0
                || price.compareTo(MAX_PRICE) > 0) {
            throw new IllegalArgumentException("価格は1以上99,999,999以下の整数でなければなりません");
        }
    }
}
