package com.scrapmetalrecycling.dto;

import java.util.List;

/**
 * 全社で共有するナビ順。画面は個人設定が無い側だけこの値を使う。
 *
 * @param order PC の横バー・縦サイドバー順
 * @param mobileOrder 手機の底部タブ順
 */
public record CompanyNavigationDefaultsDTO(List<String> order, List<String> mobileOrder) { }
