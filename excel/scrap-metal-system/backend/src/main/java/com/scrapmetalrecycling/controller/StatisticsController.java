package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.DashboardDTO;
import com.scrapmetalrecycling.dto.DashboardV2DTO;
import com.scrapmetalrecycling.dto.PurchasePeriodSummaryDTO;
import com.scrapmetalrecycling.dto.ReportStatsDTO;
import com.scrapmetalrecycling.service.HomeSummaryService;
import com.scrapmetalrecycling.service.PurchasePeriodSummaryService;
import com.scrapmetalrecycling.service.StatisticsService;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/stats")
@RequiredArgsConstructor
public class StatisticsController {

    private final StatisticsService statisticsService;
    private final PurchasePeriodSummaryService purchasePeriodSummaryService;
    private final HomeSummaryService homeSummaryService;

    /** ホーム上段（今日・今月・保存のまま・日結）。期間に依らない。首页改版 D 草稿 DWEqpf2Bcgwf6Q75UatJiv。 */
    @RequireRole("ADMIN")
    @GetMapping("/home")
    public ResponseEntity<HomeSummaryService.Summary> getHome() {
        return ResponseEntity.ok(homeSummaryService.build());
    }

    @RequireRole("ADMIN")
    @GetMapping("/dashboard")
    public ResponseEntity<DashboardDTO> getDashboard() {
        return ResponseEntity.ok(statisticsService.getTodayDashboard());
    }

    /**
     * OPERATOR は「今日」に固定される（F6）。
     * 取引履歴ページの今日ヘッダ（件数/合計/状態）だけが必要で、それは当日の
     * 業務情報。しかし from/to を自由指定できると全期間の経営集計
     * （累計金額・トレンド・顧客ランキング）が API 経由で引き出せてしまうため、
     * 非 ADMIN はサーバ側で当日に強制クランプする。
     *
     * <p>⚠️ クランプするだけでは足りない。{@link StatisticsService#getDashboardV2(LocalDate, LocalDate, boolean)}
     * の3引数目に <b>非 ADMIN かどうかをそのまま渡す</b>こと — サービス側は「単日かどうか」だけでは
     * ADMIN が能動的に選んだ単日と非ADMINの強制クランプを区別できず、後者でも週次トレンドが
     * 漏れていた（2026-08-11 実測）。</p>
     */
    @GetMapping("/dashboard-v2")
    public ResponseEntity<DashboardV2DTO> getDashboardV2(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            jakarta.servlet.http.HttpServletRequest request) {
        boolean isAdmin = "ADMIN".equals(request.getAttribute("role"));
        if (!isAdmin) {
            LocalDate today = JstBusinessDate.today();
            from = today;
            to = today;
        }
        return ResponseEntity.ok(statisticsService.getDashboardV2(from, to, !isAdmin));
    }

    @RequireRole("ADMIN")
    @GetMapping("/daily")
    public ResponseEntity<List<Map<String, Object>>> getDailyStats(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok(statisticsService.getDailyStatistics(date));
    }

    @RequireRole("ADMIN")
    @GetMapping("/monthly")
    public ResponseEntity<List<Map<String, Object>>> getMonthlyStats(
            @RequestParam int year,
            @RequestParam int month) {
        return ResponseEntity.ok(statisticsService.getMonthlyStatistics(year, month));
    }

    /**
     * 顧客貢献度ランキング（PURCHASE のみ・VOID除外）
     */
    @RequireRole("ADMIN")
    @GetMapping("/customer-contribution")
    public ResponseEntity<List<ReportStatsDTO.CustomerContribution>> getCustomerContribution(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo,
            @RequestParam(defaultValue = "20") int limit) {
        return ResponseEntity.ok(statisticsService.getCustomerContribution(dateFrom, dateTo, limit));
    }

    /**
     * 品目マージン分析（仕入=PURCHASE / 売鉄=SALE、product_name スナップショット結合）
     */
    @RequireRole("ADMIN")
    @GetMapping("/product-margin")
    public ResponseEntity<List<ReportStatsDTO.ProductMargin>> getProductMargin(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(statisticsService.getProductMargin(dateFrom, dateTo));
    }

    /**
     * 銅価×銅類仕入量の日次連動系列
     */
    @RequireRole("ADMIN")
    @GetMapping("/copper-correlation")
    public ResponseEntity<List<ReportStatsDTO.CopperCorrelationPoint>> getCopperCorrelation(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(statisticsService.getCopperCorrelation(dateFrom, dateTo));
    }

    /**
     * 現金日結の「月／四半期／年」まとめ（仕入だけ・管理者だけ・大王 2026-10-25 問答卡）。
     * anchor はその期間の中の任意の日（省略時は今日）。まだ始まっていない期間は 400。
     */
    @RequireRole("ADMIN")
    @GetMapping("/purchase-period")
    public ResponseEntity<PurchasePeriodSummaryDTO> getPurchasePeriod(
            @RequestParam String unit,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate anchor) {
        LocalDate today = JstBusinessDate.today();
        return ResponseEntity.ok(purchasePeriodSummaryService.summarize(
                PurchasePeriodSummaryService.Unit.parse(unit), anchor == null ? today : anchor, today));
    }

    /**
     * VBA仕入統計同期用: 日付×商品の重量マトリクスを返す（JWT不要）
     */
    @AgentChannelOnly("vbaChannel")
    @GetMapping("/vba-shiire-matrix")
    public ResponseEntity<Map<String, Object>> getShiireMatrix(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(statisticsService.getShiireMatrix(dateFrom, dateTo));
    }
}
