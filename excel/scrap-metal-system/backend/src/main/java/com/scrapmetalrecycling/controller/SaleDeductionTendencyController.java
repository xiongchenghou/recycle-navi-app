package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.SaleDeductionTendencyService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;

/**
 * 売鉄記録 G「買主の引き方」（裁定 282〔仮番〕・ADMIN・読むだけ）。検収の引き出しが重量引の下に出す 1 行の数字。
 * 書く端点は置かない。検収（{@link SalesInspectionController}）と同じくクラスレベル ADMIN で、端点ごとに緩めない。
 */
@RestController
@RequestMapping("/sales-records/inspection/deduction-tendency")
@RequiredArgsConstructor
@RequireRole("ADMIN")
public class SaleDeductionTendencyController {

    private final SaleDeductionTendencyService service;

    /**
     * @param customerId 買主（あれば顧客の名前で Excel と寄せる）
     * @param buyer      買主の名前（customerId の無い組だけ）
     * @param before     この日より前だけを数える（開いている組の日）
     * @param request    品名 {@code products} を<b>生の値のまま</b>読むため（同じ名前の引数を 1 つずつ・products=a&amp;products=b）。
     *                   {@code @RequestParam List<String>} にすると、値が 1 つだけのとき Spring が半角カンマで割り、
     *                   「銅線,被覆」1 品が「銅線」「被覆」2 品になる。全角カンマ・読点はもともと割られない。
     */
    @GetMapping
    public ResponseEntity<SaleDeductionTendencyService.Result> tendency(
            @RequestParam(required = false) Long customerId,
            @RequestParam(required = false) String buyer,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate before,
            HttpServletRequest request) {
        String[] raw = request.getParameterValues("products");
        List<String> products = raw == null ? List.of() : Arrays.asList(raw);
        return ResponseEntity.ok(service.tendency(customerId, buyer, before, products));
    }

    /**
     * 買主の札の下 2 行（草稿 G）: 買主ごとに回数の多い品名 2 つの「いつも」。返す順は customerIds の順。
     *
     * @param customerIds 買主（customerIds=1&amp;customerIds=2・数なので半角カンマで割られても困らない）
     * @param before      この日より前だけを数える（画面は JST の明日＝今日の分まで）
     */
    @GetMapping("/buyers")
    public ResponseEntity<List<SaleDeductionTendencyService.BuyerTendency>> buyers(
            @RequestParam(required = false) List<Long> customerIds,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate before) {
        return ResponseEntity.ok(service.buyerTops(customerIds, before));
    }
}
