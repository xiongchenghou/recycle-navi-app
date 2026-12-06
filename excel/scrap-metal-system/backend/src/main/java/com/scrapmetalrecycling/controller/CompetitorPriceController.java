package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CompetitorPriceDTO;
import com.scrapmetalrecycling.service.CompetitorPriceScraperService;
import com.scrapmetalrecycling.service.CompetitorSettingService;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/competitor-prices")
@RequiredArgsConstructor
@RequireRole({"ADMIN", "OPERATOR"})
public class CompetitorPriceController {

    private final CompetitorPriceScraperService scraperService;
    private final CompetitorSettingService competitorSettings;

    /** 「比較しない」社は手動でも取りに行かない（大王 2026-12-03：オフ＝取得も止める） */
    private void requireEnabled(String code) {
        if (!competitorSettings.isEnabled(code)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "この競合先は「比較しない」に設定されています");
        }
    }

    /** 全競合他社の最新価格を取得 */
    @GetMapping("/latest")
    public ResponseEntity<List<CompetitorPriceDTO>> getLatestAll() {
        return ResponseEntity.ok(scraperService.getLatestAll());
    }

    /** 特定の競合他社の最新価格 */
    @GetMapping("/latest/{code}")
    public ResponseEntity<List<CompetitorPriceDTO>> getLatestByCompetitor(@PathVariable String code) {
        return ResponseEntity.ok(scraperService.getLatestByCompetitor(code.toUpperCase()));
    }

    /** 全競合他社の価格を今すぐ取得（手動トリガー） */
    @PostMapping("/fetch")
    public ResponseEntity<Map<String, List<CompetitorPriceDTO>>> fetchAll() {
        return ResponseEntity.ok(scraperService.fetchAll());
    }

    /** 新栄通商の価格を今すぐ取得 */
    @PostMapping("/fetch/shinei")
    public ResponseEntity<List<CompetitorPriceDTO>> fetchShinei() {
        requireEnabled("SHINEI");
        return ResponseEntity.ok(scraperService.fetchShinei());
    }

    /** 大畑商事の価格を今すぐ取得 */
    @PostMapping("/fetch/ohata")
    public ResponseEntity<List<CompetitorPriceDTO>> fetchOhata() {
        requireEnabled("OHATA");
        return ResponseEntity.ok(scraperService.fetchOhata());
    }

    /** サンビームの価格を今すぐ取得 */
    @PostMapping("/fetch/sunbeam")
    public ResponseEntity<List<CompetitorPriceDTO>> fetchSunbeam() {
        requireEnabled("SUNBEAM");
        return ResponseEntity.ok(scraperService.fetchSunbeam());
    }
}
