package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.dto.SlipSearchCriteria;
import com.scrapmetalrecycling.dto.VbaSyncResultDTO;
import com.scrapmetalrecycling.entity.SlipAuditLog;
import com.scrapmetalrecycling.service.SlipAuditService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.service.VbaHeartbeatService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/slips")
@RequiredArgsConstructor
public class SlipController {

    private final SlipService slipService;
    private final SlipAuditService slipAuditService;
    private final com.scrapmetalrecycling.service.SlipLegalLedgerService slipLegalLedgerService;

    /**
     * VBA 読み取り経路の生存痕跡（F5-B3）。これらの GET は従来 DB に何も残さず、
     * 「経路が生きている」ことの証拠が同期ラグでしか近似できなかった。
     * 記録は間引き付き・独立トランザクション・失敗握り潰しなので、
     * ここでの呼び出しが業務レスポンスを遅らせたり落としたりすることはない。
     */
    private final VbaHeartbeatService vbaHeartbeatService;
    private final com.scrapmetalrecycling.service.FieldSlipPrintMarker fieldSlipPrintMarker;
    private final com.scrapmetalrecycling.service.OffSlipChargeService offSlipChargeService;
    private final com.scrapmetalrecycling.service.SlipWithOffChargesService slipWithOffChargesService;
    private final com.scrapmetalrecycling.service.CurrentActorService currentActorService;
    /** 電話で探した監査（裁定 210〔仮番〕）。コンストラクタ引数を増やさない（既存の単体テストが new で組み立てているため）ので setter 注入 */
    @org.springframework.beans.factory.annotation.Autowired
    private com.scrapmetalrecycling.service.PhoneSearchAuditService phoneSearchAuditService;

    @GetMapping("/today")
    public ResponseEntity<List<SlipDTO>> getTodaySlips() {
        return ResponseEntity.ok(slipService.getTodaySlips());
    }

    /** 外場タブの黄帯: この車番で今日もう印刷した Web の伝票（大王 2026-10-20）。{@code /{id}} より前に置く */
    @GetMapping("/printed-today")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<List<com.scrapmetalrecycling.dto.SamePlateSlipDTO>> printedToday(@RequestParam String plateNo) {
        return ResponseEntity.ok(slipService.findPrintedTodayByPlate(plateNo));
    }

    @GetMapping("/{id}")
    public ResponseEntity<SlipDTO> getById(@PathVariable Long id) {
        SlipDTO slip = slipService.getById(id);
        if (slip != null) slip.setOffSlipCharges(offSlipChargeService.findBySlip(id));
        return ResponseEntity.ok(slip);
    }

    /** 伝票の別収費用だけ（履歴・出納帳から印刷確認／記入の弹窗を開く前に読む） */
    @GetMapping("/{id}/off-slip-charges")
    public ResponseEntity<List<com.scrapmetalrecycling.dto.OffSlipChargeLine>> offSlipCharges(@PathVariable Long id) {
        return ResponseEntity.ok(offSlipChargeService.findBySlip(id));
    }

    /**
     * この伝票が凍結した証件（表）の写しの預かり id だけを返す（開単頁の顧客名の格の小図・大王 2026-09-27）。
     * 無ければ 204。画像は {@code /id-document-intake/{id}/image}（同じ役割・閲覧監査つき）から取る。
     */
    @GetMapping("/{id}/id-intake")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<java.util.Map<String, Long>> getIdIntake(@PathVariable Long id) {
        Long intakeId = slipLegalLedgerService.frontIntakeIdOf(id);
        return intakeId == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(java.util.Map.of("intakeId", intakeId));
    }

    @AgentChannelOnly("vbaChannel")
    @GetMapping("/by-no/{slipNo}")
    public ResponseEntity<SlipDTO> getBySlipNo(@PathVariable Integer slipNo) {
        return ResponseEntity.ok(slipService.getBySlipNo(slipNo));
    }

    @GetMapping("/{id}/print")
    public ResponseEntity<SlipPrintDTO> getPrintData(@PathVariable Long id) {
        return ResponseEntity.ok(slipService.getPrintData(id));
    }

    /** 日付は必須の {@code @RequestParam} で受ける（欠けたら従来どおり 400）。criteria 側の日付には束縛させない */
    @InitBinder
    void disallowSearchDates(WebDataBinder binder) {
        binder.setDisallowedFields("dateFrom", "dateTo");
    }

    /**
     * 取引履歴の一覧。条件は {@link SlipSearchCriteria}（従来のパラメータ名はそのまま・
     * 新しい条件は全部任意で、渡さなければ従来どおり）。組み立ては {@code SlipSearchConditions} の 1 か所。
     *
     * <p>並び替えはサーバ側: ページングがサーバ側にある以上、画面が取得後に並べ替えると
     * 「切片の並び替え」になり、全期間で金額降順にしても全体の最大額が出ない。
     * 受け付ける値は {@code SlipService.applySlipSortOrder} のホワイトリストのみ。
     * 未知値・未指定は既定（取引日時 降順）へ落ちる。</p>
     */
    @GetMapping("/search")
    public ResponseEntity<?> search(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo,
            @RequestParam(required = false) Integer page,
            @RequestParam(required = false) Integer size,
            @RequestParam(required = false) String sortBy,
            @RequestParam(required = false) String sortDir,
            @ModelAttribute SlipSearchCriteria criteria,
            jakarta.servlet.http.HttpServletRequest request) {
        LocalDateTime dtFrom = dateFrom.atStartOfDay();
        LocalDateTime dtTo = dateTo.plusDays(1).atStartOfDay();
        criteria.setDateFrom(dtFrom);
        criteria.setDateTo(dtTo);

        if (page != null) {
            int sz = size != null ? size : 20;
            Map<String, Object> result = slipService.searchPaged(criteria, page, sz, sortBy, sortDir);
            // 検索の取引が閉じた後に記す（書けなくても検索は止めない。new で組んだ単体テストでは null）
            if (phoneSearchAuditService != null) {
                phoneSearchAuditService.recordHistorySearch(criteria.getPhone(), page, sz, request);
            }
            return ResponseEntity.ok(result);
        }
        // page なしの古い形（配列）。名前・車牌・期間だけなら従来の SQL のまま。それ以外の条件（仮番・状態・電話 …）が
        // 1 つでも在れば一覧と同じ条件で全件を返す —— 以前はそれを黙って捨て、期間の全件を返していた（11-18 ② 実測）
        if (!criteria.hasOnlyLegacyConditions()) {
            List<SlipDTO> rows = slipService.searchList(criteria, sortBy, sortDir);
            if (phoneSearchAuditService != null) {
                phoneSearchAuditService.recordHistorySearch(criteria.getPhone(), 1, Integer.MAX_VALUE, request);
            }
            return ResponseEntity.ok(rows);
        }
        return ResponseEntity.ok(slipService.search(criteria.getCustomerName(), criteria.getPlateNo(), dtFrom, dtTo));
    }

    /**
     * 前回売値の参照（品目ごとに直近1件の売り単価）。
     * ロール制限なし — OPERATOR も売り伝票を開くので、JWT だけで読める。
     */
    @GetMapping("/sale-price-references")
    public ResponseEntity<List<Map<String, Object>>> getSalePriceReferences() {
        return ResponseEntity.ok(slipService.getSalePriceReferences());
    }

    @GetMapping("/check-duplicate")
    public ResponseEntity<Map<String, Boolean>> checkDuplicate(
            @RequestParam String customerName,
            @RequestParam BigDecimal amount) {
        boolean isDuplicate = slipService.checkDuplicate(customerName, amount);
        return ResponseEntity.ok(Map.of("isDuplicate", isDuplicate));
    }

    @PostMapping
    public ResponseEntity<SlipDTO> create(@Valid @RequestBody CreateSlipRequest request, HttpServletRequest http) {
        // 伝票と別収費用は同じ取引（費用が断られたら伝票も作らない・Codex 審査 #1149）
        SlipDTO slip = slipWithOffChargesService.create(request, offSlipOperator(request, http));
        return ResponseEntity.status(HttpStatus.CREATED).body(slip);
    }

    /** 別収費用の行の記録者（費用に触れない保存では読まない） */
    private String offSlipOperator(CreateSlipRequest request, HttpServletRequest http) {
        return request.getOffSlipCharges() == null ? null
                : currentActorService.resolve(http).map(com.scrapmetalrecycling.dto.CurrentActor::name).orElse(request.getOperatorName());
    }

    /**
     * VBA同期用エンドポイント（JWT不要、PUBLIC_PATHS登録済み）
     * Excel保存時にVBAから呼ばれ、伝票データをDBに同期する。
     * 同じslipNoが既存なら既存を返す（幂等）。
     */
    @AgentChannelOnly("vbaChannel")
    @PostMapping("/vba-sync")
    public ResponseEntity<VbaSyncResultDTO> createFromVba(@RequestBody CreateSlipRequest request) {
        VbaSyncResultDTO result = slipService.syncFromVba(request);
        if ("CREATED".equals(result.getStatus())) {
            return ResponseEntity.status(HttpStatus.CREATED).body(result);
        }
        if ("ERROR".equals(result.getStatus())) {
            return ResponseEntity.badRequest().body(result);
        }
        return ResponseEntity.ok(result);
    }

    /**
     * VBA一括同期用（X-Vba-Key 必須）
     * 複数伝票を一括でDBに同期する。既存slipNoはスキップ。
     *
     * <p><b>push 時点の欠番検出は行わない</b>（F5-B1）。この経路は
     * {@code SyncToWeb.PushMissingSlips} が「Web に無い伝票」を 50件ずつ、
     * しかも<b>順不同で</b>投げてくる後追いの穴埋め専用である。
     * 途中経過は「まだ埋まっていない番号だらけ」なのが正常なので、
     * 1件ごとに欠番判定すると正当なバックフィルが毎回アラートになる。</p>
     */
    @AgentChannelOnly("vbaChannel")
    @PostMapping("/vba-sync-batch")
    public ResponseEntity<Map<String, Object>> createBatchFromVba(
            @RequestBody List<CreateSlipRequest> requests) {
        int created = 0;
        int skipped = 0;
        int updated = 0;
        int existed = 0;
        for (CreateSlipRequest req : requests) {
            try {
                VbaSyncResultDTO result = slipService.syncFromVba(req, false);
                if ("CREATED".equals(result.getStatus())) created++;
                else if ("UPDATED".equals(result.getStatus())) updated++;
                else if ("EXISTED".equals(result.getStatus())) existed++;
                else skipped++;
            } catch (Exception e) {
                skipped++;
            }
        }
        return ResponseEntity.ok(Map.of(
                "created", created, "updated", updated, "existed", existed, "skipped", skipped,
                "total", requests.size()));
    }

    /**
     * 欠番の復旧（F5/B5、ADMIN限定）— Excel が失った伝票を
     * <b>元の番号・元の取引日</b>で入れ直す。同期健全性画面が検出した欠番を
     * 「見つけた」で終わらせず解決まで運ぶための唯一の入口。
     *
     * <ul>
     *   <li>400 — 伝票番号 or 元の取引日が無い</li>
     *   <li>409 — その番号が既に使われている / まだ有効な予約が飛んでいる /
     *       期限切れ予約が残っていて<b>再利用される予定</b>の番号（RECYCLED_OR_MISSING）</li>
     *   <li>201 — 復旧成功（status=PRINTED、通知は送らない、
     *       {@code vba_sync_logs.source='web-recovery'} で通常同期と区別できる）</li>
     * </ul>
     */
    @PostMapping("/recover")
    @RequireRole("ADMIN")
    public ResponseEntity<VbaSyncResultDTO> recoverSlip(@Valid @RequestBody CreateSlipRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(slipService.recoverSlip(request));
    }

    /**
     * VBA出納帳確認用エンドポイント（JWT不要）
     * Excelで「記録する」ボタンを押した後、VBAから呼ばれる。
     * 指定slipNoの伝票に対して出納帳エントリを作成する。
     */
    @AgentChannelOnly("vbaChannel")
    @PostMapping("/vba-ledger-confirm/{slipNo}")
    public ResponseEntity<Map<String, Object>> confirmLedgerFromVba(@PathVariable Integer slipNo) {
        Map<String, Object> result = slipService.confirmLedgerEntryFromVba(slipNo);
        return ResponseEntity.ok(result);
    }

    /**
     * VBA用: 今日の伝票件数を返す（JWT不要）
     * SendEmail.bas の xcount（本日第N件目）取得用。
     */
    @AgentChannelOnly("vbaChannel")
    @GetMapping("/vba-today-count")
    public ResponseEntity<Map<String, Integer>> getTodayCount() {
        vbaHeartbeatService.touch("vba-today-count");
        int count = slipService.countTodaySlips();
        return ResponseEntity.ok(Map.of("count", count));
    }

    /**
     * 伝票番号予約: nextval('slip_no_seq') を呼び、次の番号を返す。
     * VBA の「+」ボタンや新規伝票作成時に使用（JWT不要）。
     * 予約した番号は他のリクエストには割り当てられない。
     */
    @AgentChannelOnly("vbaChannel")
    @GetMapping("/reserve-slip-no")
    public ResponseEntity<Map<String, Integer>> reserveSlipNo() {
        Integer slipNo = slipService.reserveNextSlipNoFromVba();
        return ResponseEntity.ok(Map.of("slipNo", slipNo));
    }

    /**
     * VBA用: 現在の序列値を返す（番号を消費しない、JWT不要）
     * last_value FROM slip_no_seq を参照するだけ。
     * Excel DenPyo シートの伝票番号カウンタ同期用（ManualCheckSync等）。
     */
    @AgentChannelOnly("vbaChannel")
    @GetMapping("/vba-max-slip-no")
    public ResponseEntity<Map<String, Integer>> getMaxSlipNo() {
        vbaHeartbeatService.touch("vba-max-slip-no");
        Integer maxNo = slipService.getMaxSlipNo();
        return ResponseEntity.ok(Map.of("maxSlipNo", maxNo != null ? maxNo : 0));
    }

    /**
     * VBA拉取用エンドポイント（JWT不要）
     * Excel側から定期的に呼ばれ、指定slipNo以降の伝票一覧を返す。
     */
    @AgentChannelOnly("vbaChannel")
    @GetMapping("/vba-pull")
    public ResponseEntity<List<SlipDTO>> pullForVba(
            @RequestParam(required = false) Integer slipNoFrom,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo,
            @RequestParam(required = false) Integer limit) {
        vbaHeartbeatService.touch("vba-pull");
        return ResponseEntity.ok(slipService.pullForVba(slipNoFrom, dateFrom, dateTo, limit));
    }

    /**
     * VBA全量同期用: 全伝票番号リストを返す（JWT不要）
     * VBA側でExcelとの差分を計算し、不足分だけ同期する。
     */
    @AgentChannelOnly("vbaChannel")
    @GetMapping("/vba-slip-numbers")
    public ResponseEntity<List<Integer>> getAllSlipNumbers() {
        vbaHeartbeatService.touch("vba-slip-numbers");
        return ResponseEntity.ok(slipService.getAllSlipNumbers());
    }

    /**
     * 伝票アクション一括実行（印刷マーク + メール + LINE + 記帳を一度に処理）
     * フロント側のActionPanelから呼ばれる。各フラグはオプショナル。
     */
    @PostMapping("/{id}/execute-actions")
    public ResponseEntity<Map<String, Object>> executeActions(
            @PathVariable Long id,
            @RequestBody Map<String, Object> actions) {
        return ResponseEntity.ok(slipService.executeActions(id, actions));
    }

    @PutMapping("/{id}")
    public ResponseEntity<SlipDTO> update(@PathVariable Long id, @Valid @RequestBody CreateSlipRequest request,
                                          HttpServletRequest http) {
        return ResponseEntity.ok(slipWithOffChargesService.update(id, request, offSlipOperator(request, http)));
    }

    /**
     * fieldWorkId: 外場へ戻したまま強制印刷した来場（D 草稿 v2・大王 2026-10-19）。伝票を印刷済みにした後で外場も印刷済みにし、
     * 結果を {@code fieldPrintMark} に載せる。外場の側が落ちても伝票の返事は変えない（{@link FieldSlipPrintMarker}）。
     * fieldSeenEpoch/fieldSeenSeq: PC がその時点で取り込んでいた外場の位置（V164・外場が「伝票に入っていない直し」を数える）
     */
    @PatchMapping("/{id}/mark-printed")
    public ResponseEntity<SlipDTO> markAsPrinted(@PathVariable Long id,
                                                  @RequestParam(required = false) String paymentType,
                                                  @RequestParam(required = false) String fieldWorkId,
                                                  @RequestParam(required = false) Long fieldSeenEpoch,
                                                  @RequestParam(required = false) Long fieldSeenSeq,
                                                  HttpServletRequest request) {
        SlipDTO slip = slipService.markAsPrinted(id, paymentType);
        String fieldPrintMark;
        try {
            fieldPrintMark = fieldSlipPrintMarker.mark(fieldWorkId, id, fieldSeenEpoch, fieldSeenSeq, request);
        } catch (RuntimeException e) {
            // 伝票はもう印刷済み。外場の側が何で落ちても伝票の返事は変えない（PC は外場の口で取り直す）
            fieldPrintMark = fieldWorkId == null || fieldWorkId.isBlank() ? null : "FAILED";
        }
        if (fieldPrintMark != null && slip != null) slip.setFieldPrintMark(fieldPrintMark);
        // 来場から作った伝票なら、fieldWorkId が無くても外場を閉じる（裁定 116・2026-10-30。返事は変えない）
        fieldSlipPrintMarker.markLinked(id, request);
        return ResponseEntity.ok(slip);
    }

    /**
     * 一键「訂正（編集に戻す）」（大王 2026-12-20 問答卡）: 記入済み・印刷済みを 1 手で SAVED へ。
     * <b>全員（ADMIN/OPERATOR）</b>・理由なし。body: {@code {version}}（任意）
     */
    @PostMapping("/{id}/reopen-for-edit")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<SlipDTO> reopenForEdit(@PathVariable Long id,
            @RequestBody(required = false) Map<String, Object> body, HttpServletRequest http) {
        Integer version = body != null && body.get("version") instanceof Number n ? n.intValue() : null;
        // 続き伝票の束は 1 つの取引で戻す（途中で断られたら束全体を巻き戻す）: group = [{id, version}, ...]
        java.util.LinkedHashMap<Long, Integer> rest = new java.util.LinkedHashMap<>();
        if (body != null && body.get("group") instanceof java.util.List<?> list) {
            for (Object o : list) {
                if (o instanceof Map<?, ?> m && m.get("id") instanceof Number gid) {
                    rest.put(gid.longValue(), m.get("version") instanceof Number gv ? gv.intValue() : null);
                }
            }
        }
        return ResponseEntity.ok(slipService.reopenGroupForEdit(id, version, rest, afterChangeActor(http)));
    }

    @PatchMapping("/{id}/cancel-print")
    public ResponseEntity<SlipDTO> cancelPrint(@PathVariable Long id) {
        return ResponseEntity.ok(slipService.cancelPrint(id));
    }

    /**
     * 売り伝票を売鉄記録・売掛金へ計上する（V48）。買い側の
     * {@code POST /cash/ledger/confirm} と対。
     *
     * <p>例外を投げずに status（CREATED / ALREADY_CONFIRMED / NOT_SALE /
     * VOID_NOT_ALLOWED / NOT_FOUND）と message を返す。画面が理由をそのまま出せるように。</p>
     */
    @PostMapping("/{id}/confirm-sale")
    public ResponseEntity<Map<String, Object>> confirmSaleRecord(@PathVariable Long id) {
        return ResponseEntity.ok(slipService.confirmSaleRecord(id));
    }

    /**
     * 計上を取り消す（V48）。入金消込済み・請求書発行済みなら 409
     * （作廃と同じ門 {@code assertSlipVoidableForReceivable} を通す）。
     */
    @DeleteMapping("/{id}/confirm-sale")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<Map<String, Object>> cancelSaleRecord(@PathVariable Long id) {
        return ResponseEntity.ok(slipService.cancelSaleRecord(id));
    }

    /** 紙が出た伝票が無いか確かめる（無ければ 204・あれば番号つきの 409）。拆単を元へ戻す札を出す前に読む */
    @GetMapping("/unprinted-check")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<Void> assertUnprinted(@RequestParam List<Long> ids) {
        slipService.assertUnprinted(ids);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{id}")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<Void> delete(@PathVariable Long id,
                                       @RequestBody(required = false) java.util.Map<String, String> body,
                                       HttpServletRequest request) {
        String reason = body != null ? body.getOrDefault("reason", "") : "";
        String operator = body != null ? body.getOrDefault("operator", "") : "";
        // 作廃は税理士 CSV・出納帳に効く。理由が空では監査記録に「誰が何のために」が残らない（共用の操作員アカウント）。
        // 画面（理由必須）を迂回した呼び出しもここで止める — 400（GlobalExceptionHandler の IllegalArgumentException）
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("作廃の理由は必須です");
        }
        // 拆単を元へ戻すときの自動の作廃だけ、紙が出た枚を断る（店員が画面から作廃する道は今までどおり）
        if ("true".equals(body.get("unprintedOnly"))) slipService.deleteUnprinted(id, reason.trim(), operator);
        else slipService.delete(id, reason.trim(), operator);
        // 外場の来場から作った伝票なら来場も終わらせる（裁定 145〔仮番〕・作廃の返事は変えない）
        endFieldWorks(List.of(id), request);
        return ResponseEntity.noContent().build();
    }

    /** 作廃の後で外場の来場を終わらせる。何で落ちても作廃の返事は変えない */
    private void endFieldWorks(List<Long> ids, HttpServletRequest request) {
        try {
            fieldSlipPrintMarker.endVoided(ids, request);
        } catch (RuntimeException e) {
            // endVoided は 1 枚ずつ記録して握る。ここへ来るのは想定外だが、作廃はもう確定しているので返事は変えない
        }
    }

    @PatchMapping("/{id}/restore")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<SlipDTO> restore(@PathVariable Long id) {
        return ResponseEntity.ok(slipService.restore(id));
    }

    /**
     * 1 枚の伝票に何が起きたかを古い順に返す（作成・印刷・記帳・取消・作廃…）。
     *
     * <p>取引履歴の詳細で「この伝票の経過」を時系列に出すための口。記録は前からあったが
     * 読む手段が無かった（{@code SlipAuditLogMapper} が空殻だった）。</p>
     *
     * <p>権限は伝票の閲覧と同じ（ログインしていれば見られる）。中身は自社の操作履歴で、
     * 伝票本体より機微ではない。</p>
     */
    @GetMapping("/{id}/audit-logs")
    public ResponseEntity<List<SlipAuditLog>> auditLogs(@PathVariable Long id) {
        return ResponseEntity.ok(slipAuditService.findBySlipId(id));
    }

    /**
     * 物理削除（ADMIN専用）: VOID状態の伝票をDBから完全に削除する。
     */
    @DeleteMapping("/{id}/permanent")
    @RequireRole("ADMIN")
    public ResponseEntity<Void> permanentDelete(@PathVariable Long id,
            @RequestBody(required = false) Map<String, String> body) {
        String operator = body != null ? body.getOrDefault("operator", "") : "";
        slipService.permanentDelete(id, operator);
        return ResponseEntity.noContent().build();
    }

    /**
     * 伝票一括作廃
     */
    @PostMapping("/batch-void")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<Map<String, Object>> batchVoid(@RequestBody Map<String, Object> request,
                                                         HttpServletRequest httpRequest) {
        @SuppressWarnings("unchecked")
        List<Long> ids = ((List<Number>) request.get("ids")).stream().map(Number::longValue).toList();
        String reason = (String) request.getOrDefault("reason", "一括作廃");
        String operator = (String) request.getOrDefault("operator", "");
        // 単票と同じ。理由なしの一括作廃は通さない（キー自体が無いときだけ既定の「一括作廃」）
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("作廃の理由は必須です");
        }
        int count = slipService.batchVoid(ids, reason.trim(), operator);
        // 続きの自動作廃は 2 枚目以降だけを作廃する —— 2 枚目以降は来場と結ばれていないので来場は終わらない（V182）
        endFieldWorks(ids, httpRequest);
        return ResponseEntity.ok(Map.of("success", true, "count", count));
    }

    /**
     * 伝票一括物理削除（ADMIN限定）
     */
    @DeleteMapping("/batch-delete")
    @RequireRole("ADMIN")
    public ResponseEntity<Map<String, Object>> batchDelete(@RequestBody Map<String, Object> request) {
        @SuppressWarnings("unchecked")
        List<Long> ids = ((List<Number>) request.get("ids")).stream().map(Number::longValue).toList();
        String operator = (String) request.getOrDefault("operator", "");
        int count = slipService.batchPermanentDelete(ids, operator);
        return ResponseEntity.ok(Map.of("success", true, "count", count));
    }

    /**
     * 売買区分の訂正（ADMIN限定）。明細金額から合計・消費税を再計算し、状態・印刷日時は保持する。
     *
     * <p>Excel(VBA) は売買を区別できず、同期された伝票は顧客マスタの売り先フラグからの
     * 推定でしか区分が入らない。推定を外した 1 枚を後から直すための経路
     * （通常の編集は PRINTED を弾き、印刷取消を通すと伝票が全報表から消えるため使えない）。</p>
     *
     * <p>ADMIN 限定なのは、売買の反転が締めの金額を<b>2 倍</b>動かすため
     * （仕入から抜けて売上に立つ）。作廃(ADMIN/OPERATOR)より影響が大きい。</p>
     */
    @PatchMapping("/{id}/slip-type")
    @RequireRole("ADMIN")
    public ResponseEntity<SlipDTO> correctSlipType(@PathVariable Long id,
            @RequestBody Map<String, Object> body) {
        String slipType = (String) body.get("slipType");
        Integer version = body.get("version") instanceof Number n ? n.intValue() : null;
        String operator = (String) body.getOrDefault("operator", "");
        return ResponseEntity.ok(slipService.correctSlipType(id, slipType, version, operator));
    }

    /**
     * 事後の支払方法の訂正（裁定 266〔仮番〕・大王 2026-11-11「随时可以改」）。印刷済み・記入済み・日結済みも
     * その場で 現金↔月結↔振込。伝票の日時は動かさない。<b>全員（ADMIN/OPERATOR）</b>・監査に誰が何から何へ。
     * body: {@code {paymentMethod, version}}
     */
    @PatchMapping("/{id}/payment-method")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<Map<String, Object>> changePaymentMethod(@PathVariable Long id,
            @RequestBody Map<String, Object> body, HttpServletRequest http) {
        String method = body.get("paymentMethod") instanceof String m ? m : null;
        Integer version = body.get("version") instanceof Number n ? n.intValue() : null;
        return ResponseEntity.ok(slipService.changePaymentMethodAfterTheFact(id, method, version, afterChangeActor(http)));
    }

    /**
     * 事後の仕入↔販売の訂正（裁定 266〔仮番〕）。記入済みも 1 手（出納帳／売鉄記録の付け替えまで）。
     * 請求書・入金のある販売は 409（先にそちらを取り消す）。<b>全員（ADMIN/OPERATOR）</b>。
     * 既存の {@code PATCH /slip-type}（ADMIN・記入前だけ）は一括訂正などのため残す。body: {@code {slipType, version}}
     */
    @PatchMapping("/{id}/slip-type-after")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<Map<String, Object>> changeSlipTypeAfter(@PathVariable Long id,
            @RequestBody Map<String, Object> body, HttpServletRequest http) {
        String slipType = body.get("slipType") instanceof String t ? t : null;
        Integer version = body.get("version") instanceof Number n ? n.intValue() : null;
        return ResponseEntity.ok(slipService.changeSlipTypeAfterTheFact(id, slipType, version, afterChangeActor(http)));
    }

    /** 事後の訂正の画面の下見（読むだけ・止まる理由と区分を替えた時の合計） */
    @GetMapping("/{id}/after-change")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<Map<String, Object>> afterChangePreview(@PathVariable Long id) {
        return ResponseEntity.ok(slipService.afterChangePreview(id));
    }

    /** 監査に載せる「押した人」。画面の申告ではなくログイン中の本人 */
    private String afterChangeActor(HttpServletRequest http) {
        return currentActorService.resolve(http).map(com.scrapmetalrecycling.dto.CurrentActor::name).orElse(null);
    }

    /**
     * 出納帳に入ってしまった 1 枚を「売り」として扱い直す（ADMIN限定・2026-08-22）。
     *
     * <p>出納帳から外す → 区分を売りへ訂正 → 売鉄記録へ計上、の 3 手を 1 トランザクションで行う。
     * 途中で失敗すると「出納帳からは消えたが売掛金にも居ない」伝票が残るため、
     * 前端から 3 回叩く形にはしない（{@link SlipService#reclassifyLedgeredSlipAsSale}）。</p>
     *
     * <p>409 になる主な条件: 版数の食い違い / 出納帳に記録されていない /
     * 支払方法が月結・振込（「後払いの約束」が黙って消えるのを防ぐ既存の規則）/
     * 請求書発行済み・入金消込済みの派生出荷がある。<b>文言はそのまま画面に出すこと</b>。</p>
     */
    @PostMapping("/{id}/reclassify-as-sale")
    @RequireRole("ADMIN")
    public ResponseEntity<Map<String, Object>> reclassifyAsSale(@PathVariable Long id,
            @RequestBody(required = false) Map<String, Object> body) {
        Map<String, Object> req = body != null ? body : Map.of();
        Integer version = req.get("version") instanceof Number n ? n.intValue() : null;
        String operator = (String) req.getOrDefault("operator", "");
        return ResponseEntity.ok(slipService.reclassifyLedgeredSlipAsSale(id, version, operator));
    }

    /**
     * 売買区分の一括訂正（ADMIN限定）。
     *
     * <p>全か無かにしない — 1 枚ずつ成否を返す。数百枚をまとめて直すときに
     * 1 枚の記帳済みで全部が巻き戻ると、どれが直ったのか操作者に分からなくなる。</p>
     */
    @PostMapping("/batch-slip-type")
    @RequireRole("ADMIN")
    public ResponseEntity<Map<String, Object>> batchCorrectSlipType(@RequestBody Map<String, Object> request) {
        @SuppressWarnings("unchecked")
        List<Long> ids = ((List<Number>) request.get("ids")).stream().map(Number::longValue).toList();
        String slipType = (String) request.get("slipType");
        String operator = (String) request.getOrDefault("operator", "");
        List<SlipService.SlipTypeCorrectionResult> results =
                slipService.correctSlipTypeBatch(ids, slipType, operator);
        long ok = results.stream().filter(SlipService.SlipTypeCorrectionResult::ok).count();
        return ResponseEntity.ok(Map.of(
                "success", true,
                "count", ok,
                "failed", results.size() - ok,
                "results", results));
    }
}
