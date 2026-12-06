package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.scrapmetalrecycling.util.CustomerDataStatusSql;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.dto.CustomerDeclaredFillRequest;
import com.scrapmetalrecycling.dto.CustomerDeclaredFillResult;
import com.scrapmetalrecycling.dto.CustomerDetailDTO;
import com.scrapmetalrecycling.dto.CustomerFormerIdentityDTO;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergePreviewDTO;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeRequest;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeResultDTO;
import com.scrapmetalrecycling.dto.CustomerHistoryDTO;
import com.scrapmetalrecycling.dto.CustomerPlateDetailsUpdateRequest;
import com.scrapmetalrecycling.service.CustomerHistoryService;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.service.CustomerPhotoThumbService;
import com.scrapmetalrecycling.service.CustomerDormancyService;
import com.scrapmetalrecycling.service.CustomerService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/customers")
@RequiredArgsConstructor
public class CustomerController {

    private final CustomerService customerService;
    /** 休眠（V149）。コンストラクタ引数を増やさない（既存の単体テストが new で組み立てているため）ので setter 注入 */
    @org.springframework.beans.factory.annotation.Autowired
    private CustomerDormancyService customerDormancyService;
    @org.springframework.beans.factory.annotation.Autowired
    private com.scrapmetalrecycling.service.CustomerBatchActionService customerBatchActionService;
    /** 一覧の証明書の小図（V194）。同じ理由で setter 注入 */
    @org.springframework.beans.factory.annotation.Autowired
    private com.scrapmetalrecycling.service.SlipIdEvidenceService slipIdEvidenceService;
    @org.springframework.beans.factory.annotation.Autowired
    private com.scrapmetalrecycling.service.CurrentActorService currentActorService;
    /** 電話で探した監査（裁定 210〔仮番〕）。new で組む既存の単体テストを壊さないようフィールド注入 */
    @org.springframework.beans.factory.annotation.Autowired
    private com.scrapmetalrecycling.service.PhoneSearchAuditService phoneSearchAuditService;
    private final CustomerMergeService customerMergeService;
    private final CustomerHistoryService customerHistoryService;
    private final CustomerPhotoThumbService customerPhotoThumbService;

    @GetMapping
    public ResponseEntity<?> getAll(
            @RequestParam(required = false) Integer page,
            @RequestParam(required = false) Integer size,
            @RequestParam(required = false) String sortBy,
            @RequestParam(required = false) String sortDir) {
        if (sortDir != null && page == null) {
            throw new IllegalArgumentException("sortDir は分页一覧で指定してください");
        }
        if (page != null) {
            return ResponseEntity.ok(customerService.getAllPaged(page, size != null ? size : 20, sortBy, sortDir));
        }
        return ResponseEntity.ok(customerService.getAll());
    }

    @GetMapping("/{id}")
    public ResponseEntity<CustomerDTO> getById(@PathVariable Long id) {
        return ResponseEntity.ok(customerService.getById(id));
    }

    /**
     * 高級検索（全条件組み合わせ対応）
     * GET /customers/search?plateNo=333&name=鈴木&region=北区&dateFrom=...&dateTo=...
     *
     * 後方互換: q パラメータのみ指定時は名前あいまい検索 + 地域フィルタ
     */
    @GetMapping("/search")
    public ResponseEntity<?> search(
            @RequestParam(required = false) String q,
            @RequestParam(required = false) String plateNo,
            @RequestParam(required = false) String name,
            @RequestParam(required = false) String region,
            @RequestParam(required = false) String plateClass,
            @RequestParam(required = false) String plateKana,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) LocalDateTime dateFrom,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) LocalDateTime dateTo,
            @RequestParam(required = false) Integer page,
            @RequestParam(required = false) Integer size,
            @RequestParam(required = false) String sortBy,
            /* 取引区分ビュー（F8-B2）: true=売り先のみ / false=仕入先のみ / 未指定=全件 */
            @RequestParam(required = false) Boolean isSalesPartner,
            /*
             * 「見分けがつかない客」だけに絞る。同じ車号に他の人が居て、かつ手がかり
             * （地名・分類番号・特徴メモ）が 1 つも無い客。開単で候補が並んだとき
             * 名前しか出ず誰だか分からない、という日々の困りごとの母集団。
             */
            @RequestParam(required = false) Boolean hardToTell,
            /*
             * 身分証（運転免許証）写しの有無で絞る（V74）。
             * true=写し取得済み / false=まだ取っていない / 未指定=絞らない。
             * 真偽値の列は無いので、後端は id_document_copied_at の NULL/非NULL で判定する。
             */
            @RequestParam(required = false) Boolean idDocumentCopied,
            /* true=住所が NULL/空の現役顧客。既存の高級検索の分页経路だけで受け付ける。 */
            @RequestParam(required = false) Boolean addressMissing,
            @RequestParam(required = false) String sortDir,
            @RequestParam(required = false) Boolean addressMissingRecent,
            /* 支払条件を明示設定した顧客だけ。月結名簿の確認は分页検索で行う。 */
            @RequestParam(required = false) String defaultPaymentMethod,
            /* 開単の名前検索だけが付ける（裁定 107）: 証件画像の無い個人を外す。顧客管理・名寄せ・付け替えは付けない */
            @RequestParam(defaultValue = "false") boolean slipCandidates,
            /*
             * 資料の状態 4 項（大王 2026-10-22 客户页大改）。各 HAS / MISSING（氏名は FULL / SURNAME_ONLY / UNSURE）、未指定は絞らない。叠加は AND。
             * 判定式は CustomerDataStatusSql の 1 か所。statusCounts=true で各選択肢の人数も返す。
             */
            @RequestParam(required = false) String statusIdImage,
            @RequestParam(required = false) String statusName,
            @RequestParam(required = false) String statusAddress,
            @RequestParam(required = false) String statusPhone,
            @RequestParam(required = false) Boolean statusCounts,
            jakarta.servlet.http.HttpServletRequest request) {

        CustomerDataStatusSql.Filter dataStatus = new CustomerDataStatusSql.Filter(
                CustomerDataStatusSql.Field.ID_IMAGE.parse("statusIdImage", statusIdImage),
                CustomerDataStatusSql.Field.NAME.parse("statusName", statusName),
                CustomerDataStatusSql.Field.ADDRESS.parse("statusAddress", statusAddress),
                CustomerDataStatusSql.Field.PHONE.parse("statusPhone", statusPhone));
        boolean withStatusCounts = Boolean.TRUE.equals(statusCounts);
        if ((!dataStatus.isEmpty() || withStatusCounts)
                && (page == null || page < 1 || (size != null && size < 1) || (q != null && !q.isEmpty()))) {
            throw new IllegalArgumentException(
                    "資料の状態の絞り込み・人数は page>=1 の高級検索で指定してください（size>=1、q は併用不可）");
        }

        if (Boolean.TRUE.equals(addressMissingRecent) && !Boolean.TRUE.equals(addressMissing)) {
            throw new IllegalArgumentException("addressMissingRecent=true は addressMissing=true と併用してください");
        }

        if (sortDir != null && (page == null || (q != null && !q.isEmpty()))) {
            throw new IllegalArgumentException("sortDir は分页高級検索で指定してください（q は併用不可）");
        }

        if (Boolean.TRUE.equals(addressMissing)
                && (page == null || page < 1 || (size != null && size < 1)
                || (q != null && !q.isEmpty()))) {
            throw new IllegalArgumentException(
                    "addressMissing=true は page>=1 の高級検索で指定してください（size>=1、q は併用不可）");
        }

        if (defaultPaymentMethod != null
                && (page == null || page < 1 || (size != null && size < 1)
                || (q != null && !q.isEmpty()))) {
            throw new IllegalArgumentException(
                    "defaultPaymentMethod は page>=1 の高級検索で指定してください（size>=1、q は併用不可）");
        }

        // 後方互換: q パラメータ（旧APIからの呼び出し） — page/size パラメータ対応
        if (q != null && !q.isEmpty()) {
            if (region != null && !region.isEmpty()) {
                return ResponseEntity.ok(customerService.searchByRegionAndKeyword(region, q));
            }
            int sz = size != null ? size : 50;
            int pg = page != null ? page : 0;
            if (slipCandidates) {
                CustomerService.SlipNameCandidates hits = customerService.searchSlipNameCandidates(q, pg, sz);
                return ResponseEntity.ok(Map.of("data", hits.data(), "totalCount", hits.totalCount()));
            }
            List<CustomerDTO> data = customerService.searchByNamePaged(q, pg, sz);
            int totalCount = customerService.countByName(q);
            return ResponseEntity.ok(Map.of("data", data, "totalCount", totalCount));
        }

        // 分页版高級検索
        if (page != null) {
            int sz = size != null ? size : 20;
            Map<String, Object> result = customerService.advancedSearchPaged(plateNo, name, region,
                    plateClass, plateKana, dateFrom, dateTo, isSalesPartner, hardToTell,
                    idDocumentCopied, addressMissing, page, sz, sortBy, sortDir,
                    addressMissingRecent, defaultPaymentMethod, dataStatus, withStatusCounts);
            // 検索の取引が閉じた後に記す（書けなくても検索は止めない。new で組んだ単体テストでは null）
            if (phoneSearchAuditService != null) {
                phoneSearchAuditService.recordCustomerListSearch(name, page, sz, request);
            }
            return ResponseEntity.ok(result);
        }

        // 新しい高級検索パラメータが指定された場合
        if (plateNo != null || name != null || dateFrom != null || dateTo != null) {
            return ResponseEntity.ok(customerService.advancedSearch(plateNo, name, region, dateFrom, dateTo));
        }

        // 地域のみ指定
        if (region != null && !region.isEmpty()) {
            return ResponseEntity.ok(customerService.searchByRegion(region));
        }

        // 条件なし → 全件
        return ResponseEntity.ok(customerService.getAll());
    }

    /** 車号完全一致検索 */
    @GetMapping("/by-plate")
    public ResponseEntity<List<CustomerDTO>> searchByPlateNo(@RequestParam String plateNo) {
        return ResponseEntity.ok(customerService.searchByPlateNo(plateNo));
    }

    /** Q-29: その客の最近の伝票の車号（新しい順・最大 5 つ）。権限は他の顧客検索と同じく JWT のみ。読むだけ。 */
    @GetMapping("/{id}/recent-plates")
    public ResponseEntity<List<String>> recentPlates(@PathVariable Long id) {
        return ResponseEntity.ok(customerService.recentPlateNos(id));
    }

    /**
     * 車号完全一致検索（別名エンドポイント）。{@code slipCandidates=true} は開単の候補一覧だけが付ける ——
     * 証件画像の無い個人を外す（裁定 107・判定は後端 {@code CustomerService.searchSlipPlateCandidates}）。
     */
    @GetMapping("/by-plate-exact")
    public ResponseEntity<List<CustomerDTO>> findByExactPlateNo(@RequestParam String plateNo,
                                                                @RequestParam(defaultValue = "false") boolean slipCandidates) {
        return ResponseEntity.ok(slipCandidates
                ? customerService.searchSlipPlateCandidates(plateNo)
                : customerService.findByExactPlateNo(plateNo));
    }

    /**
     * 登録番号で既存客を探す（新しい会社を作る前の重複確認・BOARD #98 ⑤）。権限は他の顧客検索と同じく JWT のみ。
     * 探すだけ。使うかどうかは操作員が選ぶ。
     */
    @GetMapping("/by-invoice-registration")
    public ResponseEntity<List<CustomerDTO>> findByInvoiceRegistration(@RequestParam String registration) {
        return ResponseEntity.ok(customerService.findByInvoiceRegistration(registration));
    }

    /** 開単の同名確認（裁定 227〔仮番〕）。探すだけ。使うかどうかは操作員が選ぶ */
    @GetMapping("/same-name")
    public ResponseEntity<List<CustomerDTO>> findSameName(@RequestParam String name) {
        return ResponseEntity.ok(customerService.findSameName(name));
    }

    /**
     * 開単の「個人／法人／その他」の既定を決めるための名前だけの推定（大王 2026-10-14 草稿批准・Q1〜Q4）。
     * 新しいお客様は主档が無いので、打った名前に法人格の表記があるかを<b>後端の唯一の判定</b>
     * {@code CustomerCategoryResolver} に聞く —— 前端に 3 つ目の推定を書かないため。何も保存しない。権限は JWT のみ。
     */
    @GetMapping("/category-guess")
    public ResponseEntity<Map<String, Object>> guessCategory(@RequestParam(defaultValue = "") String name) {
        var r = com.scrapmetalrecycling.util.CustomerCategoryResolver.resolve(name, null);
        return ResponseEntity.ok(Map.of("category", r.category().name(), "basis", r.basis(), "certain", r.certain()));
    }

    /**
     * 売り先（買い手）一覧（F8-B1 — 販売伝票のクイック選択パネル用）。
     * 権限は他の顧客検索と同じく JWT のみ — 開単は OPERATOR の仕事なので ADMIN にしない。
     */
    @GetMapping("/sales-partners")
    public ResponseEntity<List<CustomerDTO>> listSalesPartners() {
        return ResponseEntity.ok(customerService.listSalesPartners());
    }

    /** 車号前方一致検索（F8/P3-5 — 1-3桁入力時の候補提示。権限は完全一致と同じく JWT のみ） */
    // ===== 休眠（V149）=====

    /** 休眠中の顧客（客户管理の「休眠を表示」） */
    @GetMapping("/dormant")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<?> listDormant(@RequestParam(required = false) Integer page, @RequestParam(required = false) Integer size,
                                         @RequestParam(required = false) String q) {
        return ResponseEntity.ok(customerService.listDormant(page == null ? 1 : page, size == null ? 20 : size, q));
    }

    public record DormantRequest(Boolean dormant) {}

    /** 手動で休眠／解除（管理者）。法人は休眠にできない */
    @PutMapping("/{id}/dormant")
    @RequireRole("ADMIN")
    public ResponseEntity<Void> setDormant(@PathVariable Long id, @RequestBody DormantRequest body, HttpServletRequest request) {
        if (body == null || body.dormant() == null) throw new IllegalArgumentException("dormant は必須です");
        customerDormancyService.setDormant(id, body.dormant(), (String) request.getAttribute("operatorName"));
        return ResponseEntity.noContent().build();
    }

    /** 休眠の下見（読むだけ）: 実行時刻の口径で現算した件数と、未結清で休眠にしない客の一覧 */
    @GetMapping("/dormancy/plan")
    @RequireRole("ADMIN")
    public ResponseEntity<CustomerDormancyService.Plan> dormancyPlan() {
        return ResponseEntity.ok(customerDormancyService.plan());
    }

    @PostMapping("/dormancy/execute")
    @RequireRole("ADMIN")
    public ResponseEntity<CustomerDormancyService.ExecuteResult> dormancyExecute(HttpServletRequest request) {
        return ResponseEntity.ok(customerDormancyService.execute((String) request.getAttribute("operatorName")));
    }

    @PostMapping("/dormancy/restore/{batchId}")
    @RequireRole("ADMIN")
    public ResponseEntity<CustomerDormancyService.RestoreResult> dormancyRestore(@PathVariable Long batchId, HttpServletRequest request) {
        return ResponseEntity.ok(customerDormancyService.restore(batchId, (String) request.getAttribute("operatorName")));
    }

    @GetMapping("/dormancy/batches")
    @RequireRole("ADMIN")
    public ResponseEntity<?> dormancyBatches() {
        return ResponseEntity.ok(customerDormancyService.recentBatches());
    }

    @GetMapping("/by-plate-prefix")
    public ResponseEntity<List<CustomerDTO>> searchByPlateNoPrefix(@RequestParam String plateNo) {
        return ResponseEntity.ok(customerService.searchByPlateNoPrefix(plateNo));
    }

    /** 地域別検索 */
    @GetMapping("/by-region")
    public ResponseEntity<List<CustomerDTO>> searchByRegion(@RequestParam String region) {
        return ResponseEntity.ok(customerService.searchByRegion(region));
    }

    /** 全地域リスト（業務区分） */
    @GetMapping("/regions")
    public ResponseEntity<List<String>> getRegions() {
        return ResponseEntity.ok(customerService.getAllRegions());
    }

    /** ナンバープレート地域名リスト */
    @GetMapping("/plate-regions")
    public ResponseEntity<List<String>> getPlateRegions() {
        return ResponseEntity.ok(customerService.getAllPlateRegions());
    }

    /** 顧客詳細（基本情報 + 取引統計 + 月別推移 + 品目構成） */
    @GetMapping("/{id}/detail")
    public ResponseEntity<CustomerDetailDTO> getCustomerDetail(@PathVariable Long id) {
        return ResponseEntity.ok(customerService.getCustomerDetail(id));
    }

    /** 顧客の取引履歴（ページング対応） */
    @GetMapping("/{id}/transactions")
    public ResponseEntity<Map<String, Object>> getCustomerTransactions(
            @PathVariable Long id,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "50") int size) {
        return ResponseEntity.ok(customerService.getCustomerTransactions(id, page, size));
    }

    /** 顧客の旧識別子（統合由来＋本人の改名・換車）。取引履歴の「車号 12 → 15（X日変更）」の材料。閲覧は監査を書かない */
    @GetMapping("/{id}/former-identities")
    public ResponseEntity<List<CustomerFormerIdentityDTO>> listFormerIdentities(@PathVariable Long id) {
        return ResponseEntity.ok(customerService.listFormerIdentities(id));
    }

    /**
     * 伝票録入画面の履歴パネル: 退避スキーマも含めた全履歴（明細つき）。
     *
     * <p>{@code /transactions} と同じく <b>JWT のみ</b>（ロール制限なし）—— 録入するのは
     * OPERATOR なので、ここを ADMIN 限定にすると現場でパネルが開かない。</p>
     */
    @GetMapping("/{id}/history")
    public ResponseEntity<CustomerHistoryDTO> history(
            @PathVariable Long id,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(defaultValue = "true") boolean includeVoid,
            @RequestParam(defaultValue = "2000") int cap) {
        return ResponseEntity.ok(customerHistoryService.history(id, from, to, includeVoid, cap));
    }

    @PostMapping
    public ResponseEntity<CustomerDTO> create(@RequestBody CustomerDTO dto) {
        return ResponseEntity.status(HttpStatus.CREATED).body(customerService.create(dto));
    }

    /** 改名・換車の留痕に「誰が」を残すため、統合（merge）と同じく JWT の operatorName を渡す */
    @PutMapping("/{id}")
    public ResponseEntity<CustomerDTO> update(@PathVariable Long id, @RequestBody CustomerDTO dto,
                                              HttpServletRequest request) {
        return ResponseEntity.ok(customerService.update(id, dto, (String) request.getAttribute("operatorName")));
    }

    /** 開単中の車牌補完。読み始めた値が変わっていたら 409 を返し、他の担当者の更新を守る。 */
    @PatchMapping("/{id}/plate-details")
    public ResponseEntity<CustomerDTO> updatePlateDetails(
            @PathVariable Long id, @RequestBody CustomerPlateDetailsUpdateRequest body,
            HttpServletRequest request) {
        return ResponseEntity.ok(customerService.updatePlateDetails(id, body, (String) request.getAttribute("operatorName")));
    }

    /**
     * 提醒の帯の「以後ずっと現金／月結」（Q-20261008-15）。操作員が明示的に押したときだけ、その客の既定支払方法を直す。
     * 権限は<b>開単と同じ操作員以上</b>（管理者だけにすると、毎日提醒を見る操作員が直せない）。変更は customer_events に残る。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PatchMapping("/{id}/default-payment-method")
    public ResponseEntity<com.scrapmetalrecycling.dto.CustomerDefaultPaymentMethodResult> changeDefaultPaymentMethod(
            @PathVariable Long id, @RequestBody com.scrapmetalrecycling.dto.CustomerDefaultPaymentMethodRequest body,
            HttpServletRequest request) {
        return ResponseEntity.ok(customerService.changeDefaultPaymentMethod(
                id, body, (String) request.getAttribute("operatorName")));
    }

    /**
     * 受付で客が申告した連絡先を、主档の<b>空欄だけ</b>へ埋める（便6）。
     *
     * <p>🔴 権限は<b>開単と同じ</b>（JWT のみ・ADMIN 不要）—— 埋めるのは受付を回している
     * 操作員で、管理者ではない。空欄しか触らないので、誤操作で既存の連絡先は消えない。</p>
     */
    @PatchMapping("/{id}/declared-fields")
    public ResponseEntity<CustomerDeclaredFillResult> fillDeclaredFields(
            @PathVariable Long id, @RequestBody CustomerDeclaredFillRequest body,
            HttpServletRequest request) {
        return ResponseEntity.ok(customerService.fillDeclaredFields(
                id, body, (String) request.getAttribute("operatorName")));
    }

    public record BatchActionRequest(String action, List<Long> ids, Boolean dryRun) {}

    /**
     * 一括「隠す（HIDE）／戻す（UNHIDE）／削除（DELETE）」（大王 2026-10-22 客户页大改）。1 人ずつ結果を返す。
     * 休眠も削除も単件の API と同じく管理者だけ。{@code dryRun=true} は何も書かずに結果の見込みだけ返す。
     */
    @PostMapping("/batch-actions")
    @RequireRole("ADMIN")
    public ResponseEntity<com.scrapmetalrecycling.service.CustomerBatchActionService.Result> batchAction(
            @RequestBody BatchActionRequest body, HttpServletRequest request) {
        if (body == null) throw new IllegalArgumentException("action と ids は必須です");
        return ResponseEntity.ok(customerBatchActionService.run(
                com.scrapmetalrecycling.service.CustomerBatchActionService.parseAction(body.action()), body.ids(),
                Boolean.TRUE.equals(body.dryRun()),
                new com.scrapmetalrecycling.util.CustomerDeletionAudit.Actor(
                        (Long) request.getAttribute("operatorId"), (String) request.getAttribute("operatorName"),
                        CompanyLookupController.clientIp(request))));
    }

    @RequireRole("ADMIN")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id, HttpServletRequest request) {
        // 誰が・どこから消したか（JWT と nginx の送り元）を削除の控えへ（大王 2026-10-10 P0 ⑤）
        customerService.delete(id, new com.scrapmetalrecycling.util.CustomerDeletionAudit.Actor(
                (Long) request.getAttribute("operatorId"), (String) request.getAttribute("operatorName"),
                CompanyLookupController.clientIp(request)));
        return ResponseEntity.noContent().build();
    }

    /**
     * 取引履歴の一覧用に、顧客の顔写真のサムネを<b>疎らに</b>返す。
     *
     * <p>写真を持つ顧客の行だけ返る（持たない顧客は現れない）。本番で写真を持つ顧客は
     * ごく僅かなので、実際の応答はほぼ空配列になる —— だから一覧の DTO に混ぜず
     * 別口にしている（V73 の {@code GET /slips/photo-thumbs} と同じ作法）。</p>
     *
     * <p><b>ロール制限は付けない。</b> 一覧そのものが OPERATOR に開いており、
     * 写真は「目の前の客が誰か」を確かめるための材料 —— それを使うのは現場の人間。
     * {@code PUT /customers/{id}/photo} が無制限なのと対で意味を持つ。</p>
     *
     * <p>⚠️ この経路は文字どおりの {@code /customers/photo-thumbs}。
     * 配下に {@code /{id}} の雛形と紛れる端点を足さないこと。</p>
     */
    @GetMapping("/photo-thumbs")
    public List<CustomerPhotoThumbService.ThumbRow> photoThumbs(@RequestParam("ids") String ids) {
        List<Long> parsed = java.util.Arrays.stream(ids.split(","))
                .map(String::trim)
                .filter(sv -> !sv.isEmpty())
                .map(Long::valueOf)
                .distinct()
                .toList();
        return customerPhotoThumbService.thumbs(parsed);
    }

    /**
     * 顧客管理の一覧の 1 頁の、証明書の表の小図（大王 2026-10-25 問答卡②・草稿 MZ4YWvvcz6ZBP1NsjRMAeu）。
     * 証明書を持つ顧客だけ返る（疎ら）。監査は 1 頁 1 行（CUSTOMER_THUMB_VIEW・V194）。
     *
     * <p>特徴写真の {@code /photo-thumbs} と違いロールを付ける（証明書は個人情報の画像。取引履歴の
     * {@code /slips/id-thumbs} と同じ ADMIN / OPERATOR）。100 件を超えたら 400。</p>
     *
     * <p>⚠️ 文字どおりの {@code /customers/id-thumbs}（{@code /{id}} より優先される）。</p>
     */
    @GetMapping("/id-thumbs")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<List<com.scrapmetalrecycling.dto.CustomerIdThumbDTO>> idThumbs(
            @RequestParam("ids") String ids, HttpServletRequest request) {
        com.scrapmetalrecycling.dto.CurrentActor actor = currentActorService.requireActor(request);
        return ResponseEntity.ok().header("Cache-Control", "no-store")
                .body(slipIdEvidenceService.customerThumbs(parseCustomerIds(ids), actor));
    }

    /** 「1, 2,3」→ [1,2,3]。数字でない欠片は 400（黙って捨てると頼んだ数と監査の母数が合わなくなる） */
    static List<Long> parseCustomerIds(String raw) {
        List<Long> out = new java.util.ArrayList<>();
        if (raw == null || raw.isBlank()) return out;
        for (String part : raw.split(",")) {
            String t = part.trim();
            if (t.isEmpty()) continue;
            try {
                out.add(Long.parseLong(t));
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException("顧客IDの指定が不正です: " + t);
            }
        }
        return out;
    }

    /** 顧客写真を更新 */
    @PutMapping("/{id}/photo")
    public ResponseEntity<Void> updatePhoto(@PathVariable Long id, @RequestBody Map<String, String> body) {
        customerService.updatePhoto(id, body.get("photo"));
        return ResponseEntity.ok().build();
    }

    /**
     * VBA同期用: 全顧客の plateNo + name + region を返す（JWT不要）
     */
    @AgentChannelOnly("vbaChannel")
    @GetMapping("/vba-pull")
    public ResponseEntity<List<Map<String, String>>> pullForVba() {
        return ResponseEntity.ok(customerService.getAll().stream()
                .map(c -> {
                    var m = new java.util.LinkedHashMap<String, String>();
                    m.put("plateNo", c.getPlateNo() != null ? c.getPlateNo() : "");
                    m.put("name", c.getName() != null ? c.getName() : "");
                    m.put("region", c.getRegion() != null ? c.getRegion() : "");
                    return m;
                })
                .collect(java.util.stream.Collectors.toList()));
    }

    @PostMapping("/import")
    public ResponseEntity<Map<String, Object>> bulkImport(@RequestBody List<CustomerDTO> dtos) {
        if (dtos.size() > 1000) {
            throw new IllegalArgumentException("一括インポートは1000件以下にしてください（受信: " + dtos.size() + "件）");
        }
        int imported = customerService.bulkImport(dtos);
        return ResponseEntity.ok(Map.of(
            "imported", imported,
            "total", dtos.size(),
            "skipped", dtos.size() - imported
        ));
    }

    /** 既存顧客の拼音フィールドを一括更新（手動マイグレーション） */
    @PostMapping("/migrate-pinyin")
    @RequireRole("ADMIN")
    public ResponseEntity<Map<String, Object>> migratePinyin() {
        int updated = customerService.migratePinyin();
        return ResponseEntity.ok(Map.of("updated", updated));
    }

    /** 既存顧客のふりがな(nameKana)を一括自動生成 */
    @PostMapping("/migrate-kana")
    @RequireRole("ADMIN")
    public ResponseEntity<Map<String, Object>> migrateNameKana(
            @RequestParam(defaultValue = "false") boolean forceAll) {
        int updated = customerService.migrateNameKana(forceAll);
        return ResponseEntity.ok(Map.of("updated", updated, "forceAll", forceAll));
    }

    /** 全顧客の取引統計カウンターを実データと同期 */
    @PostMapping("/sync-stats")
    @RequireRole("ADMIN")
    public ResponseEntity<Map<String, Object>> syncTransactionStats() {
        int synced = customerService.syncTransactionStats();
        return ResponseEntity.ok(Map.of("synced", synced));
    }

    // ========== 顧客統合（V11/F4） ==========

    /**
     * 統合プレビュー。統合先と統合元を左右に並べ、食い違い（支払条件など）を
     * 警告として返す。UIはこれを見せてから統合を確定させる。
     */
    @GetMapping("/{targetId}/merge-preview")
    @RequireRole("ADMIN")
    public ResponseEntity<MergePreviewDTO> mergePreview(
            @PathVariable Long targetId,
            @RequestParam Long sourceId) {
        return ResponseEntity.ok(customerMergeService.preview(targetId, sourceId));
    }

    /**
     * 顧客統合の実行。取消（undo）は無いため理由が必須。
     * 🔴 <b>ADMIN 限定</b>（大王 Q6「合併権限は管理員だけ」・2026-10-10 重複客工作台 W1）。以前は「現場の名寄せ作業」として
     * 限定していなかったが、取消の無い操作なので管理員だけにした。理由の記録と統合ログは従来どおり。
     */
    @PostMapping("/{targetId}/merge")
    @RequireRole("ADMIN")
    public ResponseEntity<MergeResultDTO> merge(
            @PathVariable Long targetId,
            @Valid @RequestBody MergeRequest body,
            HttpServletRequest request) {
        String operator = (String) request.getAttribute("operatorName");
        return ResponseEntity.ok(customerMergeService.merge(
                targetId, body.getSourceCustomerId(), body.getReason(), operator));
    }
}
