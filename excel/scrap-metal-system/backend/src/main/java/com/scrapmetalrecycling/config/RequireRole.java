package com.scrapmetalrecycling.config;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * ロールベースアクセス制御アノテーション
 * Controller クラスまたはメソッドに付与して、必要なロールを指定する
 */
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
public @interface RequireRole {
    String[] value();  // e.g. {"ADMIN"}
}
