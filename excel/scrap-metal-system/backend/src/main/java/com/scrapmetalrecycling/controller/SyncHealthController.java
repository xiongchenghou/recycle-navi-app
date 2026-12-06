package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.SyncHealthDTO;
import com.scrapmetalrecycling.service.SyncHealthService;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/**
 * 同期健全性モニタリング API（F5）。
 *
 * <p>Excel→Web の取込漏れを Web 側だけで検出する運用画面。現場データではなく
 * 運用監視のため、クラスレベルで ADMIN/OPERATOR に限定する。</p>
 *
 * <p>契約（フロントと並行開発 — フィールド名・パス固定 BINDING）:</p>
 * <pre>
 *   GET  /sync-health?date=YYYY-MM-DD → DayReport（常にライブ計算）
 *   GET  /sync-health/range?from=&to= → DaySummary[]（62日超は400）
 *   POST /sync-health/snapshot {date?} → DayReport（再計算してUPSERT・冪等）
 *   GET  /sync-health/summary         → Summary（ダッシュボードのバッジ用）
 * </pre>
 */
@RestController
@RequestMapping("/sync-health")
@RequireRole({"ADMIN", "OPERATOR"})
@RequiredArgsConstructor
public class SyncHealthController {

    private final SyncHealthService syncHealthService;

    /** 日次詳細。date 省略時は本日。スナップショット表ではなく常に最新を計算して返す */
    @GetMapping
    public ResponseEntity<SyncHealthDTO.DayReport> getDayReport(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok(syncHealthService.getDayReport(date));
    }

    /** 期間サマリ。保存済みスナップショットを優先し、無い日はその場で計算する */
    @GetMapping("/range")
    public ResponseEntity<List<SyncHealthDTO.DaySummary>> getRange(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ResponseEntity.ok(syncHealthService.getRange(from, to));
    }

    /**
     * 再計算して1営業日1行で保存する（同じ日を何度呼んでも行は増えない）。
     * 対象日は [本日 - {@code SNAPSHOT_MAX_AGE_YEARS} 年, 本日] に限る
     * （年 0202 / 9999 のような打ち間違いで永久に残る行を作らせない → 400）。
     */
    @PostMapping("/snapshot")
    public ResponseEntity<SyncHealthDTO.DayReport> takeSnapshot(
            @RequestBody(required = false) Map<String, String> body) {
        LocalDate date = null;
        if (body != null && body.get("date") != null && !body.get("date").isBlank()) {
            try {
                date = LocalDate.parse(body.get("date").trim());
            } catch (Exception e) {
                throw new IllegalArgumentException("date は YYYY-MM-DD 形式で指定してください: " + body.get("date"));
            }
        }
        return ResponseEntity.ok(syncHealthService.takeSnapshot(date));
    }

    /** ダッシュボードのバッジ用 */
    @GetMapping("/summary")
    public ResponseEntity<SyncHealthDTO.Summary> getSummary() {
        return ResponseEntity.ok(syncHealthService.getSummary());
    }
}
