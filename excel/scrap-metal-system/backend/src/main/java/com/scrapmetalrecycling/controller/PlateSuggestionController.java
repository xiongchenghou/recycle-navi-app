package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.PlateSuggestionService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 車牌の「よく使う」分類番号と地域（BOARD #45）。その客自身の値 → 店全体の多い順。
 * 顧客の読み取りと同じく全ロール（開単で使う）。統計の口径は {@link PlateSuggestionService} の 1 か所。
 */
@RestController
@RequestMapping("/customers")
@RequiredArgsConstructor
public class PlateSuggestionController {

    private final PlateSuggestionService plateSuggestionService;

    @GetMapping("/plate-suggestions")
    public ResponseEntity<PlateSuggestionService.PlateSuggestions> getPlateSuggestions(
            @RequestParam(required = false) Long customerId) {
        return ResponseEntity.ok(plateSuggestionService.suggest(customerId));
    }

    /** 同じ車番で以前登記した車牌詳細の整套（車牌詳細の窓の 1 行・押して初めて入る） */
    @GetMapping("/plate-combos")
    public ResponseEntity<List<PlateSuggestionService.PlateCombo>> getPlateCombos(@RequestParam String plateNo) {
        return ResponseEntity.ok(plateSuggestionService.combosForPlate(plateNo));
    }

    /** その地域でよく使う分類番号（分類番号の札に青い点を付けるだけ） */
    @GetMapping("/plate-region-classes")
    public ResponseEntity<List<String>> getPlateRegionClasses(@RequestParam String region) {
        return ResponseEntity.ok(plateSuggestionService.classesForRegion(region));
    }
}
