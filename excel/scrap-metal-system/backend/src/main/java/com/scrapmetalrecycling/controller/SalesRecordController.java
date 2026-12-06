package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.SalesRecordDTO;
import com.scrapmetalrecycling.service.SalesRecordService;
import com.scrapmetalrecycling.util.FiscalYearUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 売鉄記録（F8-B4）。Excel の「売鉄記録」シートに対応する画面のAPI。
 *
 * <p><b>クラスレベル ADMIN</b> — 売上は経営数字。メニュー(navConfig)・ルート(RequireRole)・
 * この注解の三層で一致させる（F6 で確立した原則）。</p>
 *
 * <p><b>書き込みエンドポイントは1本も無い。</b> 金額の訂正は元の伝票を直す。
 * 売鉄記録は伝票を映す鏡であって、独立した帳簿ではない。</p>
 */
@RestController
@RequestMapping("/sales-records")
@RequiredArgsConstructor
@RequireRole("ADMIN")
public class SalesRecordController {

    private final SalesRecordService salesRecordService;

    /** 明細一覧（1行 = 1品目）。期間は fiscalYear または year+month */
    @GetMapping
    public ResponseEntity<Map<String, Object>> list(
            @RequestParam(required = false) Integer fiscalYear,
            @RequestParam(required = false) Integer year,
            @RequestParam(required = false) Integer month,
            @RequestParam(required = false) Long customerId,
            @RequestParam(required = false) String productName,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "100") int size) {
        LocalDateTime[] r = salesRecordService.resolveRange(fiscalYear, year, month);
        return ResponseEntity.ok(
                salesRecordService.listRows(r[0], r[1], customerId, productName, page, size));
    }

    @GetMapping("/summary")
    public ResponseEntity<SalesRecordDTO.Summary> summary(
            @RequestParam(required = false) Integer fiscalYear,
            @RequestParam(required = false) Integer year,
            @RequestParam(required = false) Integer month) {
        LocalDateTime[] r = salesRecordService.resolveRange(fiscalYear, year, month);
        return ResponseEntity.ok(salesRecordService.summary(r[0], r[1]));
    }

    @GetMapping("/by-customer")
    public ResponseEntity<List<SalesRecordDTO.ByCustomer>> byCustomer(
            @RequestParam(required = false) Integer fiscalYear,
            @RequestParam(required = false) Integer year,
            @RequestParam(required = false) Integer month) {
        LocalDateTime[] r = salesRecordService.resolveRange(fiscalYear, year, month);
        return ResponseEntity.ok(salesRecordService.byCustomer(r[0], r[1]));
    }

    @GetMapping("/by-product")
    public ResponseEntity<List<SalesRecordDTO.ByProduct>> byProduct(
            @RequestParam(required = false) Integer fiscalYear,
            @RequestParam(required = false) Integer year,
            @RequestParam(required = false) Integer month) {
        LocalDateTime[] r = salesRecordService.resolveRange(fiscalYear, year, month);
        return ResponseEntity.ok(salesRecordService.byProduct(r[0], r[1]));
    }

    /** 財年12ヶ月の推移（9月始まり。データの無い月も0で埋まる） */
    @GetMapping("/monthly")
    public ResponseEntity<List<SalesRecordDTO.MonthlyPoint>> monthly(
            @RequestParam(required = false) Integer fiscalYear) {
        int fy = fiscalYear != null ? fiscalYear : FiscalYearUtil.fiscalYearOf(LocalDate.now());
        return ResponseEntity.ok(salesRecordService.monthly(fy));
    }

    /** 取りこぼし警告（区分の付け間違い・顧客未紐付） */
    @GetMapping("/warnings")
    public ResponseEntity<SalesRecordDTO.Warnings> warnings(
            @RequestParam(required = false) Integer fiscalYear,
            @RequestParam(required = false) Integer year,
            @RequestParam(required = false) Integer month) {
        LocalDateTime[] r = salesRecordService.resolveRange(fiscalYear, year, month);
        return ResponseEntity.ok(salesRecordService.warnings(r[0], r[1]));
    }
}
