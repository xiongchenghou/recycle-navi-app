package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.MetalMarketReportService;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Map;

/**
 * 金属行情の周报・快报（大王 2026-10-31）の見本と試し送り。画面のメニューは無い（後端だけ・ADMIN）。
 * 定時の送信は {@link MetalMarketReportService} のスケジュールが行う。
 */
@RestController
@RequestMapping("/metal-report")
@RequireRole({"ADMIN"})
@RequiredArgsConstructor
public class MetalMarketReportController {

    private final MetalMarketReportService service;

    /** 周报の見本（送らない）。asOf を省くと直近の日曜まで。 */
    @GetMapping(value = "/weekly/preview", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> weeklyPreview(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate asOf) {
        return ResponseEntity.ok(service.previewWeeklyHtml(asOf == null ? lastSunday() : asOf));
    }

    /** 今日の時点で鳴る快报の見本（送らない）。鳴らなければ空の配列。 */
    @GetMapping("/flash/preview")
    public ResponseEntity<Map<String, Object>> flashPreview() {
        List<String> html = service.previewFlashHtml(JstBusinessDate.today());
        return ResponseEntity.ok(Map.of("count", html.size(), "html", html));
    }

    /** 周报を通知設定のメール宛先へ今すぐ 1 通（件名の頭に [测试]）。 */
    @PostMapping("/weekly/test-send")
    public ResponseEntity<Map<String, Object>> weeklyTestSend(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate asOf) {
        return ResponseEntity.ok(Map.of("sent", service.sendWeeklyTest(asOf == null ? lastSunday() : asOf)));
    }

    private static LocalDate lastSunday() {
        return JstBusinessDate.today().minusDays(1).with(TemporalAdjusters.previousOrSame(DayOfWeek.SUNDAY));
    }
}
