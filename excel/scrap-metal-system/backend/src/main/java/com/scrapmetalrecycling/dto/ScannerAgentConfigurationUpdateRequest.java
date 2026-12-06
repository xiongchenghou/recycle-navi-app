package com.scrapmetalrecycling.dto;

/** 管理者が変更できる項目だけを受ける。代理状態やversionはサーバーが決める。 */
public record ScannerAgentConfigurationUpdateRequest(Integer scanDpi, String printColorMode) {
}
