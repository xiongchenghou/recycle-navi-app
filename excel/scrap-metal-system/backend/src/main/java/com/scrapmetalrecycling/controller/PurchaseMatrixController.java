package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.PurchaseMatrixDTO;
import com.scrapmetalrecycling.service.PurchaseMatrixService;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;

/**
 * 仕入記録（設計 §B）。Excel の「仕入統計」シートに対応する画面のAPI。
 *
 * <p>日常の仕入確認を担当する ADMIN / OPERATOR 共通。メニュー(navConfig)・
 * ルート(RequireRole)・この注解の三層を同じ権限にする。税務資料や売上統計と違い、
 * 現場担当者が自分で仕入量と元伝票を確認する業務画面である。</p>
 *
 * <p>データ源は {@code cash_ledger_entries} そのもの。出納帳の行を外す/補記入するだけで
 * ここの数字も自動的に変わる — 同期コードは無い（設計 §4）。</p>
 */
@RestController
@RequestMapping("/purchase-matrix")
@RequiredArgsConstructor
@RequireRole({"ADMIN", "OPERATOR"})
public class PurchaseMatrixController {

    private final PurchaseMatrixService purchaseMatrixService;

    @GetMapping
    public ResponseEntity<PurchaseMatrixDTO.MatrixResponse> matrix(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo,
            @RequestParam(defaultValue = "day") String granularity) {
        return ResponseEntity.ok(purchaseMatrixService.buildMatrix(dateFrom, dateTo, granularity));
    }

    @GetMapping("/breakdown")
    public ResponseEntity<List<PurchaseMatrixDTO.PaymentBreakdownRow>> breakdown(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(purchaseMatrixService.paymentBreakdown(dateFrom, dateTo));
    }

    @GetMapping("/coverage")
    public ResponseEntity<PurchaseMatrixDTO.Coverage> coverage(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(purchaseMatrixService.coverage(dateFrom, dateTo));
    }

    /** 仕入先別の集計（誰にいくら払ったか）。金額降順 */
    @GetMapping("/suppliers")
    public ResponseEntity<List<PurchaseMatrixDTO.SupplierSummaryRow>> suppliers(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(purchaseMatrixService.supplierSummary(dateFrom, dateTo));
    }

    /**
     * 二重計上の疑い（伝票は仕入だが相手が売り先 / 伝票が既に売り）。
     *
     * <p>⚠️ <b>権限の非対称は意図的</b>: 出納帳側の {@code GET /cash/ledger/misfiled} は
     * JWT のみ（現場が自分で気づけるように）だが、この端点はクラスレベル ADMIN
     * （経営数字の画面に属するため）。<b>揃えないこと。</b></p>
     */
    @GetMapping("/misfiled")
    public ResponseEntity<PurchaseMatrixDTO.MisfiledWarning> misfiled(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(purchaseMatrixService.misfiledWarning(dateFrom, dateTo));
    }

    @GetMapping("/cell")
    public ResponseEntity<List<PurchaseMatrixDTO.CellSlipRow>> cell(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo,
            @RequestParam String productName) {
        return ResponseEntity.ok(purchaseMatrixService.cellSlips(dateFrom, dateTo, productName));
    }
}
