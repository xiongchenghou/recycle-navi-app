package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.DemoMode;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.demo.DemoResetService;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.CounterTestScanService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import java.util.UUID;

/**
 * 演示套件の口（DEMO_MODE）。
 *
 * <ul>
 *   <li>{@code GET /public/demo-status} —— 公開・読取専用・引数なし。画面の「デモ環境」の札を出すかだけ。本番は常に false</li>
 *   <li>{@code GET /demo/reset/preview}・{@code POST /demo/reset} —— 管理者だけ・デモ環境だけ（それ以外は 404）</li>
 *   <li>{@code POST /demo/test-scan} —— 開単頁の「仮スキャン（デモ）」。PC の JWT で、その受付の端末に代わって
 *       模擬スキャンを結ぶ。デモ環境だけ（それ以外は 404）。読み取りの中身は {@link CounterTestScanService}</li>
 * </ul>
 */
@RestController
@RequiredArgsConstructor
public class DemoController {

    private final DemoResetService resetService;
    private final CounterTestScanService testScans;
    private final JdbcTemplate jdbc;

    public record Status(boolean demoMode) {}

    public record TestScanRequest(UUID sessionId, String persona) {}

    @GetMapping("/public/demo-status")
    public ResponseEntity<Status> status() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Status(DemoMode.isOn()));
    }

    @GetMapping("/demo/reset/preview")
    @RequireRole("ADMIN")
    public DemoResetService.Preview preview() {
        requireDemo();
        return resetService.preview();
    }

    @PostMapping("/demo/reset")
    @RequireRole("ADMIN")
    public Map<String, Integer> reset() {
        requireDemo();
        return resetService.reset();
    }

    @PostMapping("/demo/test-scan")
    @RequireRole({"ADMIN", "OPERATOR"})
    public Map<String, Object> testScan(@RequestBody TestScanRequest body) {
        requireDemo();
        if (body == null || body.sessionId() == null) throw new IllegalArgumentException("受付が指定されていません");
        UUID deviceId = jdbc.queryForList("SELECT device_id FROM counter_sessions WHERE id = ? AND status = 'IN_PROGRESS'",
                UUID.class, body.sessionId()).stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("接客中の受付が見つかりません"));
        var r = testScans.scan(body.sessionId(), deviceId, CounterTestScanService.Persona.of(body.persona()));
        return Map.of("intakeId", r.intakeId(), "status", r.status());
    }

    /** デモ環境でなければ口ごと無いことにする（本番で 403 と出すと「何かある」と知らせてしまう） */
    private static void requireDemo() {
        if (!DemoMode.isOn()) throw new ResourceNotFoundException("Not Found");
    }
}
