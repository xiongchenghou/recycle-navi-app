package com.scrapmetalrecycling.dto;

/** 「来場カメラのナンバー読み取り」の切り替え（V234）。model は {@code YardPlateReaderConfigService.CHOICES} のどれか。 */
public record YardPlateReaderConfigUpdateRequest(String model) {
}
