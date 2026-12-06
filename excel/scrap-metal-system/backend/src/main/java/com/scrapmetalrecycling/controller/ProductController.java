package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.ProductI18nCsv;
import com.scrapmetalrecycling.dto.BatchPriceUpdateRequest;
import com.scrapmetalrecycling.dto.PriceGridSave;
import com.scrapmetalrecycling.dto.ProductCreateRequest;
import com.scrapmetalrecycling.dto.ProductDTO;
import com.scrapmetalrecycling.entity.PriceHistory;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PriceChangeReportService;
import com.scrapmetalrecycling.service.ProductService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/products")
@RequiredArgsConstructor
public class ProductController {

    private final ProductService productService;
    /**
     * V44: 監査の操作者名は<b>JWT subject から引き直す</b>。
     * 契約 PPS-DEC-010 が query/body の actor / operator / operatorName を禁じている。
     */
    private final CurrentActorService currentActorService;
    private final PriceChangeReportService priceChangeReportService;

    @GetMapping
    public ResponseEntity<List<ProductDTO>> getAll() {
        return ResponseEntity.ok(productService.getAll());
    }

    /**
     * 本日の改価が何件あるか。画面はこれが 0 なら印刷ボタンを出さない
     * （値段を直していないのに押せるボタンがあり、押すと空の紙が出る、という
     * 初版の欠陥を潰すための問い合わせ。大王の指摘 2026-08-31）。
     */
    @GetMapping("/price-change-report/summary")
    public ResponseEntity<PriceChangeReportService.Summary> priceChangeReportSummary() {
        return ResponseEntity.ok(priceChangeReportService.summary());
    }

    /**
     * 本日の改価リスト PDF — 工場裏の価格看板を書き替えに行くための一枚。
     * 商品管理・官网価格センターのどちらの画面からも同じ紙を出す。
     * 該当 0 件なら 404（空の紙は作らない）。
     */
    @GetMapping("/price-change-report/pdf")
    public ResponseEntity<byte[]> priceChangeReportPdf() {
        byte[] pdf = priceChangeReportService.generate();
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setContentDispositionFormData("attachment",
                "kaika_list_" + java.time.LocalDate.now(java.time.ZoneId.of("Asia/Tokyo")) + ".pdf");
        return ResponseEntity.ok().headers(headers).body(pdf);
    }

    @GetMapping("/all")
    public ResponseEntity<List<ProductDTO>> getAllIncludeInactive() {
        return ResponseEntity.ok(productService.getAllIncludeInactive());
    }

    /** 品目 id → 使った伝票の数（商品管理の盤面で削除の可否を出す・大王 2026-10-22 ②） */
    @GetMapping("/usage-counts")
    public ResponseEntity<Map<Long, Long>> usageCounts() {
        return ResponseEntity.ok(productService.slipUsageCounts());
    }

    @GetMapping("/{id}")
    public ResponseEntity<ProductDTO> getById(@PathVariable Long id) {
        return ResponseEntity.ok(productService.getById(id));
    }

    @GetMapping("/categories")
    public ResponseEntity<List<String>> getCategories() {
        return ResponseEntity.ok(productService.getAllCategories());
    }

    @GetMapping("/category/{category}")
    public ResponseEntity<List<ProductDTO>> getByCategory(@PathVariable String category) {
        return ResponseEntity.ok(productService.getByCategory(category));
    }

    @PostMapping
    public ResponseEntity<ProductDTO> create(@RequestBody ProductCreateRequest request) {
        return ResponseEntity.ok(productService.create(request));
    }

    /**
     * 品目更新（単価・ダスト率・名称・分類）。
     *
     * <p><b>@RequireRole は付けない。</b> 伝票入力画面の商品セレクタは単価のインライン編集で
     * この API を叩く現場の日常業務なので、クラス/メソッドに ADMIN を付けると
     * 一般操作員の伝票入力が丸ごと 403 になる。</p>
     *
     * <p>2026-07-31（オーナー決定）: かつては名称変更だけを ProductService 内で
     * ADMIN 限定にしていたが、その制限も撤廃した — 品目名の打ち間違いを直せるのが
     * 管理者だけでは現場が止まるため。<b>認証済みの操作員なら誰でも改名できる</b>。
     * 代わりに改名の痕跡（PriceHistory の RENAME 行）は従来どおり必ず残す。</p>
     */
    @PutMapping("/{id}")
    public ResponseEntity<ProductDTO> update(
            @PathVariable Long id,
            @RequestBody ProductDTO dto,
            @RequestParam(required = false) String operator,
            HttpServletRequest request) {
        // 操作者名は監査痕跡（RENAME / MANUAL 行）のために拾う。ロールは見ない。
        //
        // V44: operator パラメータは<b>受け取るが採用しない</b>。以前はこれが最優先だったので
        // 認証済みなら誰でも他人の名前で価格履歴を残せた。互換のため引数は残す
        // （既存の前端が付けて送ってきても 400 にはしない）が、実際に書くのは
        // JWT subject から引き直した「今の操作員」の名前だけ。
        String operatorName = currentActorService.auditNameFor(request);
        return ResponseEntity.ok(productService.update(id, dto, operatorName));
    }

    /**
     * 品名の翻訳 CSV を一括取込（ADMIN 限定・大王 2026-10-12）。日本語名が完全一致する品目の空の欄だけを埋める。
     * 本文は CSV そのもの（text/plain, UTF-8）。結果は {filled, skipped, notFound}。
     */
    @RequireRole("ADMIN")
    @PostMapping(value = "/i18n-import", consumes = {"text/plain", "text/csv"})
    public ResponseEntity<ProductI18nCsv.Result> importI18n(@RequestBody String csv) {
        try {
            return ResponseEntity.ok(productService.importI18nNames(csv));
        } catch (IllegalArgumentException e) {
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, e.getMessage());
        }
    }

    /** 税務材質区分が未確認の品目（裁定 207・ダッシュボードと税理士資料の提醒が読む）。区分の確定は PUT /{id} */
    @RequireRole("ADMIN")
    @GetMapping("/tax-material-unconfirmed")
    public ResponseEntity<List<ProductDTO>> getTaxMaterialUnconfirmed() {
        return ResponseEntity.ok(productService.getTaxMaterialUnconfirmed());
    }

    /** 自動登録されたままレビュー未了の品目一覧（V11/F4） */
    @GetMapping("/auto-created")
    public ResponseEntity<List<ProductDTO>> getAutoCreated() {
        return ResponseEntity.ok(productService.getAutoCreated());
    }

    /**
     * 自動登録品目の承認（ADMIN限定）。
     *
     * <p>body に名称・分類・単価・ダスト率を載せると<b>直しながら承認</b>する（body は省略可）。
     * 「直す」と「承認する」を別操作にすると、直した後にもう一度ここへ戻る必要があり、
     * その導線は画面のどこにも書かれていなかった。</p>
     */
    @RequireRole("ADMIN")
    @PostMapping("/{id}/confirm")
    public ResponseEntity<ProductDTO> confirmAutoCreated(
            @PathVariable Long id,
            @RequestBody(required = false) ProductDTO patch,
            @RequestParam(required = false) String operator,
            HttpServletRequest request) {
        // 操作者名の拾い方は update と同じにする。ここだけフォールバックが無く、
        // 「直して確定」で書かれる改名・改価の監査行が operator_name = NULL になっていた
        // （前端は operator を送らないので、実質すべての痕跡が名無しだった）
        // V44: operator パラメータは採用しない（update と同じ理由）
        String operatorName = currentActorService.auditNameFor(request);
        return ResponseEntity.ok(productService.confirmAutoCreated(id, patch, operatorName));
    }

    /**
     * 一括改価（ADMIN 限定）。
     *
     * <p>V44: {@code request.operatorName} は<b>採用しない</b>。以前はそれがそのまま
     * 価格履歴の操作者になっていたので、body に他人の名前を入れれば誰の仕業にもできた。</p>
     */
    @RequireRole("ADMIN")
    @PutMapping("/batch-price")
    public ResponseEntity<List<ProductDTO>> batchUpdatePrices(@RequestBody BatchPriceUpdateRequest request,
                                                              HttpServletRequest httpRequest) {
        return ResponseEntity.ok(
                productService.batchUpdatePrices(request, currentActorService.auditNameFor(httpRequest)));
    }

    /**
     * 価格表のまとめて保存（大王 2026-10-27・裁定 155〔仮番〕）。
     *
     * <p><b>ADMIN だけ</b>（大王 2026-10-28 問答卡「价格表整张只有管理员能改」・逐格も一括も）。
     * 10-27 の「沿用现在的改价权限」を価格表についてだけ覆す —— 単品の {@code PUT /{id}}（盤面の編集欄・開単の単価）は従来どおり。
     * 他の人が先に変えた格は書かずに conflicts で返す。操作者名は JWT から引き直す（V44）。</p>
     */
    @RequireRole("ADMIN")
    @PutMapping("/price-grid")
    public ResponseEntity<PriceGridSave.Result> savePriceGrid(@RequestBody PriceGridSave.Request request,
                                                              HttpServletRequest httpRequest) {
        return ResponseEntity.ok(productService.savePriceGrid(request, currentActorService.auditNameFor(httpRequest)));
    }

    @PutMapping("/{id}/deactivate")
    public ResponseEntity<Void> deactivate(@PathVariable Long id, HttpServletRequest httpRequest) {
        productService.deactivate(id, currentActorService.auditNameFor(httpRequest));
        return ResponseEntity.ok().build();
    }

    @PutMapping("/{id}/activate")
    public ResponseEntity<Void> activate(@PathVariable Long id, HttpServletRequest httpRequest) {
        productService.activate(id, currentActorService.auditNameFor(httpRequest));
        return ResponseEntity.ok().build();
    }

    @RequireRole("ADMIN")
    @DeleteMapping("/{id}")
    public ResponseEntity<ProductService.ProductDeleteResult> delete(@PathVariable Long id) {
        // 使ったことのある品目は 409 で断る（大王 2026-10-22 ②・Q-20261006-03 の自動停用を置き換え）
        return ResponseEntity.ok(productService.hardDelete(id));
    }

    @PutMapping("/batch-move")
    public ResponseEntity<Void> batchMoveCategory(@RequestBody Map<String, Object> body,
                                                  @RequestParam(required = false) String operator,
                                                  HttpServletRequest request) {
        @SuppressWarnings("unchecked")
        List<Integer> ids = (List<Integer>) body.get("productIds");
        List<Long> productIds = ids.stream().map(Integer::longValue).toList();
        String targetCategory = (String) body.get("targetCategory");
        Long targetCategoryId = body.get("targetCategoryId") != null
                ? ((Number) body.get("targetCategoryId")).longValue() : null;
        // 操作者名は分類変更の監査痕跡のために拾う（update と同じ拾い方）。ロールは見ない
        // V44: operator パラメータは採用しない
        String operatorName = currentActorService.auditNameFor(request);
        productService.batchMoveCategory(productIds, targetCategory, targetCategoryId, operatorName);
        return ResponseEntity.ok().build();
    }

    @PutMapping("/reorder")
    public ResponseEntity<Void> reorder(@RequestBody Map<String, Object> body) {
        String category = (String) body.get("category");
        @SuppressWarnings("unchecked")
        List<Integer> ids = (List<Integer>) body.get("orderedIds");
        List<Long> orderedIds = ids.stream().map(Integer::longValue).toList();
        productService.reorder(category, orderedIds);
        return ResponseEntity.ok().build();
    }

    /**
     * 1 品目の履歴。from／to（JST の日付・両端含む）のどちらかを渡すと期間で切り、件数では切らない
     * （商品管理の調価履歴）。どちらも無ければ従来どおり新しい順に limit 件（開単頁の選品弹窗）。
     */
    @GetMapping("/{id}/price-history")
    public ResponseEntity<List<PriceHistory>> getPriceHistory(
            @PathVariable Long id,
            @RequestParam(defaultValue = "30") int limit,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        if (from != null || to != null) {
            return ResponseEntity.ok(productService.getPriceHistoryBetween(id, from, to));
        }
        return ResponseEntity.ok(productService.getPriceHistory(id, limit));
    }

    /** 全品目の変更行（調価履歴タブ）。from／to は JST の日付・両端含む・省略で端なし。 */
    @GetMapping("/change-history")
    public ResponseEntity<List<PriceHistory>> getProductChangesBetween(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ResponseEntity.ok(productService.getAllChangesBetween(from, to));
    }

    @GetMapping("/price-history/recent")
    public ResponseEntity<List<PriceHistory>> getRecentPriceChanges(
            @RequestParam(defaultValue = "7") int days) {
        return ResponseEntity.ok(productService.getRecentPriceChanges(days));
    }

    /** 商品変更の監査一覧。価格変動パネル・看板帳票の対象は変更しない。 */
    @GetMapping("/change-history/recent")
    public ResponseEntity<List<PriceHistory>> getRecentProductChanges(
            @RequestParam(defaultValue = "7") int days) {
        return ResponseEntity.ok(productService.getRecentProductChanges(days));
    }
}
