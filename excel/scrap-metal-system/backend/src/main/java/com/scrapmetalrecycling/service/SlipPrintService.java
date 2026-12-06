package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.PrintResultRequest;
import com.scrapmetalrecycling.dto.PrintTaskDTO;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.dto.SlipPrintSnapshotVersionDTO;
import com.scrapmetalrecycling.util.PdfFilenameUtil;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.PrintLog;
import com.scrapmetalrecycling.entity.PrintTask;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipPrintSnapshot;
import com.scrapmetalrecycling.mapper.PrintLogMapper;
import com.scrapmetalrecycling.mapper.PrintTaskMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipPrintSnapshotMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 印刷スナップショット・印刷ログ・印刷タスクキュー（F3）
 *
 * 原則:
 *   - 初回印刷（reprint=false）はライブデータからスナップショットを新規版として凍結し、
 *     そのスナップショットから PDF を描画する（直近版とJSONが同一なら版は増やさない）
 *   - 再印刷（reprint=true）は最新スナップショットだけを読む — 生データは絶対に読まない
 *   - 印刷結果は print_logs に全件記録。失敗は print_tasks に積む（1伝票につき
 *     未処理タスク1件のdedupe）。印刷失敗が伝票入力を止めることはない
 *   - 状態機の権威は従来どおり markAsPrinted（フロントが初回印刷成功後に呼ぶ）。
 *     ここでの記録は加算的（additive）で状態遷移には触れない
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class SlipPrintService {

    private final SlipMapper slipMapper;
    private final SlipService slipService;
    private final CompanySettingsService companySettingsService;
    private final PdfService pdfService;
    private final SlipPrintSnapshotMapper snapshotMapper;
    private final PrintLogMapper printLogMapper;
    private final PrintTaskMapper printTaskMapper;
    private final ObjectMapper objectMapper;
    private final SlipAuditService slipAuditService;

    private static final Set<String> VALID_RESULTS = Set.of("SUCCESS", "FAILED", "MANUAL_FAILED", "SKIPPED");
    private static final Set<String> VALID_PRINT_TYPES = Set.of("FIRST", "REPRINT");

    // ========== 印刷PDF（スナップショット経由） ==========

    public record DownloadPdf(byte[] pdf, String source, Integer snapshotVersion, String filename) {}

    private record SnapshotData(SlipPrintDTO data, CompanySettings settings) {}

    /** Only frozen version metadata; a missing source remains UNKNOWN, never enriched from today's data. */
    @Transactional(readOnly = true)
    public List<SlipPrintSnapshotVersionDTO> listPrintSnapshots(Long slipId) {
        if (slipMapper.selectById(slipId) == null) throw new ResourceNotFoundException("伝票未找到: " + slipId);
        return snapshotMapper.findAllBySlipId(slipId).stream().map(snapshot -> {
            try {
                SnapshotData frozen = strictFrozenData(snapshot);
                return new SlipPrintSnapshotVersionDTO(snapshot.getVersion(), snapshot.getCreatedAt(),
                        "FROZEN_SNAPSHOT", frozen.data().getSlipType());
            } catch (IllegalStateException unavailable) {
                return new SlipPrintSnapshotVersionDTO(snapshot.getVersion(), snapshot.getCreatedAt(), "UNKNOWN", "UNKNOWN");
            }
        }).toList();
    }

    /** Rebuild a specified historical version without current type/payment/name/signature enrichment. */
    @Transactional(readOnly = true)
    public DownloadPdf renderSnapshotDownloadPdf(Long slipId, Integer version) {
        slipService.assertPrintable(slipId);
        if (version == null || version < 1) throw new ResourceNotFoundException("印刷版が見つかりません。");
        SlipPrintSnapshot snapshot = snapshotMapper.findBySlipIdAndVersion(slipId, version);
        if (snapshot == null) throw new ResourceNotFoundException("印刷版が見つかりません。");
        SnapshotData frozen = strictFrozenData(snapshot);
        return download(frozen.data(), frozen.settings(), slipId, "FROZEN_SNAPSHOT", version);
    }

    private static final String HISTORICAL_SOURCE_UNAVAILABLE =
            "この印刷版の保存資料が不足または不正です。現在情報では補完できません。";

    private SnapshotData strictFrozenData(SlipPrintSnapshot snapshot) {
        if (snapshot.getVersion() == null || snapshot.getVersion() < 1 || snapshot.getSnapshotJson() == null
                || snapshot.getCompanySettingsJson() == null) throw new IllegalStateException(HISTORICAL_SOURCE_UNAVAILABLE);
        try {
            var saved = objectMapper.readTree(snapshot.getSnapshotJson());
            requireSupportedFrozenObject(saved, SlipPrintDTO.class);
            if (!saved.path("items").isArray()) throw new IllegalStateException(HISTORICAL_SOURCE_UNAVAILABLE);
            for (var item : saved.path("items")) {
                requireSupportedFrozenObject(item, SlipPrintDTO.SlipItemPrintDTO.class);
                if (!item.path("productName").isTextual() || item.path("productName").asText().isBlank()
                        || !item.hasNonNull("amount"))
                    throw new IllegalStateException(HISTORICAL_SOURCE_UNAVAILABLE);
                if (item.hasNonNull("unit") && !item.path("unit").isTextual())
                    throw new IllegalStateException(HISTORICAL_SOURCE_UNAVAILABLE);
            }
            var savedCompany = objectMapper.readTree(snapshot.getCompanySettingsJson());
            requireSupportedFrozenObject(savedCompany, CompanySettings.class);
            SlipPrintDTO data = objectMapper.treeToValue(saved, SlipPrintDTO.class);
            CompanySettings company = objectMapper.treeToValue(savedCompany, CompanySettings.class);
            if (data == null || !("PURCHASE".equals(data.getSlipType()) || "SALE".equals(data.getSlipType()))
                    || data.getSlipNo() == null || data.getTransactionDate() == null
                    || data.getTotalAmount() == null || data.getTaxAmount() == null || saved == null
                    || !saved.hasNonNull("items") || data.getItems() == null
                    || data.getItems().stream().anyMatch(item -> item.getAmount() == null)
                    || company == null || company.getCompanyName() == null || company.getCompanyName().isBlank())
                throw new IllegalStateException(HISTORICAL_SOURCE_UNAVAILABLE);
            return new SnapshotData(data, company);
        } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
            throw new IllegalStateException(HISTORICAL_SOURCE_UNAVAILABLE);
        }
    }

    /** A newer non-null field must not disappear through Jackson's permissive unknown-field default. */
    private void requireSupportedFrozenObject(com.fasterxml.jackson.databind.JsonNode saved, Class<?> type) {
        if (saved == null || !saved.isObject()) throw new IllegalStateException(HISTORICAL_SOURCE_UNAVAILABLE);
        Set<String> supported = objectMapper.getDeserializationConfig()
                .introspect(objectMapper.constructType(type)).findProperties().stream()
                .map(com.fasterxml.jackson.databind.introspect.BeanPropertyDefinition::getName)
                .collect(Collectors.toSet());
        var fields = saved.fieldNames();
        while (fields.hasNext()) {
            String name = fields.next();
            if (!supported.contains(name) && saved.hasNonNull(name))
                throw new IllegalStateException(HISTORICAL_SOURCE_UNAVAILABLE);
        }
    }

    private DownloadPdf download(SlipPrintDTO data, CompanySettings settings, Long slipId,
                                 String source, Integer snapshotVersion) {
        Slip filenameSlip = Slip.builder().id(slipId).slipNo(data.getSlipNo())
                .slipType(data.getSlipType()).transactionDate(data.getTransactionDate()).build();
        return new DownloadPdf(pdfService.buildPdf(data, settings), source, snapshotVersion,
                PdfFilenameUtil.slipFilename(filenameSlip));
    }


    /**
     * GET /slips/{id}/print-pdf
     * reprint=false: ライブデータでスナップショットを（必要なら）新規版として保存し、
     *                そのスナップショットから描画する。
     * reprint=true : 最新スナップショットから描画する。
     *                <b>スナップショットが無ければ初回印刷として扱う</b>（下記参照）。
     */
    public byte[] renderPrintPdf(Long slipId, boolean reprint, String operatorName) {
        // 🔴 紙の行を握ってから判断する。握らないと、印刷の途中（控えが未コミット）に元へ戻す作廃が「まだ紙は無い」と読み、
        // 紙が出た枚を作廃し得る。作廃が先なら、待った後の assertPrintable がここで断る（A 審 #1344 意見 1）
        slipMapper.selectByIdForUpdate(slipId);
        // 作廃伝票は紙にしない。reprint=false は新しいスナップショットまで積むため、
        // スナップショットを読む前・書く前に弾く（SlipService に条件を一本化）
        slipService.assertPrintable(slipId);
        /* 🔴 初回の印刷だけ、客が iPad で確認した明細と金額が一致しているかを見る（大王 2026-09-27）。
           再印刷は止めない（大王 2026-08-09「紙が切れた…無条件で何度でも印刷したい」・中身も控えのまま） */
        if (!reprint) slipService.assertCustomerConfirmedDetails(slipId);

        if (reprint) {
            SlipPrintSnapshot latest = snapshotMapper.findLatestBySlipId(slipId);
            if (latest != null) {
                SlipPrintSnapshot signed = attachLateSignature(slipId, latest, operatorName);
                return renderFromSnapshot(signed != null ? signed : latest);
            }
            // スナップショットが無ければ 404 にせず、「初回印刷」として下へ抜ける。
            //
            // 大王の要件（2026-08-09）:「紙が切れた・紙を間違えた。同じ伝票を
            // 無条件で何度でも印刷したい」。ここで 404 を投げていたために
            // **一度も印刷せずに記帳まで進んだ伝票が永久に印刷できなかった**
            // （実例 JW-90018 = 実行時に印刷を外して Mail/Slack だけ送った伝票。
            //   画面には「印刷スナップショットがありません（初回印刷が未実行）」とだけ出て、
            //   紙を出す手段が一つも残らない）。
            //
            // 前端の reprint 判定は status が PRINTED / LEDGER_CONFIRMED かどうかしか
            // 見ない（SlipForm の isReprint）ので、「状態は印刷済だがスナップショットは無い」
            // は普通に起こる。状態から在庫を推定するのをやめ、実物の有無で分岐する。
            //
            // 作廃の遮断は上の assertPrintable が済ませているので、ここを通しても
            // 作廃伝票が紙になることはない。
        }

        // 🔴 P0 A（大王 2026-10-10「没认的单不让打印」）: 初回の印刷（＝控えがまだ無い）だけ、待認の受付に結ばれた伝票を止める。
        //    reprint の旗ではなく「控えが無い」で判ずる（reprint=true でも控えが無ければここへ来る）。出口は画面の三択
        slipService.assertCounterIdentityDecided(slipId);
        SlipPrintDTO data = slipService.getPrintData(slipId); // 404 は既存経路が投げる
        CompanySettings settings = companySettingsService.get();

        String dataJson = toJson(data, "伝票印刷データ");
        String settingsJson = toJson(settings, "会社設定");

        SlipPrintSnapshot latest = snapshotMapper.findLatestBySlipId(slipId);
        SlipPrintSnapshot snapshot;
        if (latest != null
                && dataJson.equals(latest.getSnapshotJson())
                && settingsJson.equals(latest.getCompanySettingsJson())) {
            // 内容が完全一致 → 版を増やさない（無意味な版の増殖防止）
            snapshot = latest;
        } else {
            snapshot = SlipPrintSnapshot.builder()
                    .slipId(slipId)
                    .slipNo(data.getSlipNo())
                    .snapshotJson(dataJson)
                    .companySettingsJson(settingsJson)
                    .version(latest != null ? latest.getVersion() + 1 : 1)
                    .createdBy(operatorName)
                    .createdAt(LocalDateTime.now())
                    .build();
            snapshotMapper.insert(snapshot);
            log.info("印刷スナップショット保存: slipNo={} version={} operator={}",
                    data.getSlipNo(), snapshot.getVersion(), operatorName);
        }

        // 初回印刷もスナップショットから描画する（保存物と印刷物の同一性保証）
        return renderFromSnapshot(snapshot);
    }

    /**
     * 🔴 お客様を付け替えた後（{@link SlipCustomerReassignService}）: 控えが<b>在るときだけ</b>、今の内容で版を 1 つ足す。
     * 再印刷は最新の控えを刷るので、足さないと付け替えた後も前のお客様の名前が紙に出る。古い版は消さない（履歴）。
     * 会社情報は前の控えのまま（変わったのはお客様だけ）。控えが無い伝票は初回印刷で今の内容が刷られるので何もしない。
     *
     * @return 足した版の番号。控えが無ければ null
     */
    public Integer snapshotAfterCustomerReassign(Long slipId, String operatorName) {
        SlipPrintSnapshot latest = snapshotMapper.findLatestBySlipId(slipId);
        if (latest == null) return null;
        SlipPrintDTO data = slipService.getPrintData(slipId);
        SlipPrintSnapshot next = SlipPrintSnapshot.builder()
                .slipId(slipId)
                .slipNo(latest.getSlipNo())
                .snapshotJson(toJson(data, "伝票印刷データ"))
                .companySettingsJson(latest.getCompanySettingsJson())
                .version(latest.getVersion() + 1)
                .createdBy(operatorName)
                .createdAt(LocalDateTime.now())
                .build();
        snapshotMapper.insert(next);
        return next.getVersion();
    }

    /** 紙の順・枚ごとの初印/再印を共通化。代理もブラウザも同じ快照を使う。 */
    public record GroupPdf(List<Long> slipIds, byte[] pdf) {}

    public GroupPdf renderPrintGroupPdf(Long slipId, boolean reprint, String operatorName,
                                        SlipContinuationService continuation) {
        List<SlipContinuationService.GroupSlip> sheets = continuation.groupOf(slipId).slips();
        if (sheets.isEmpty()) {
            return new GroupPdf(List.of(slipId), renderPrintPdf(slipId, reprint, operatorName));
        }
        List<Long> ids = sheets.stream().map(SlipContinuationService.GroupSlip::id).toList();
        byte[] pdf = com.scrapmetalrecycling.util.PdfConcat.concat(sheets.stream()
                .map(s -> renderPrintPdf(s.id(), "PRINTED".equals(s.status())
                        || "LEDGER_CONFIRMED".equals(s.status()), operatorName)).toList());
        return new GroupPdf(ids, pdf);
    }

    /** スナップショットJSONを復元して描画する（再印刷パリティの要） */
    private byte[] renderFromSnapshot(SlipPrintSnapshot snapshot) {
        try {
            SlipPrintDTO data = objectMapper.readValue(snapshot.getSnapshotJson(), SlipPrintDTO.class);
            // 旧スナップショット(2026-08-15 以前)は slipType を持たない。null のまま描くと
            // 売鉄の再印刷が「仕入伝票」の顔に戻ってしまうので、伝票本体から一度だけ補完する。
            // (スナップショット自体は書き換えない — 保存物は不変のまま、描画時にだけ足す)
            if (data.getSlipType() == null && snapshot.getSlipId() != null) {
                var slip = slipMapper.selectById(snapshot.getSlipId());
                if (slip != null) {
                    data.setSlipType(slip.getSlipType());
                }
            }
            // 後日払い: 刷ったときは未払でも、今は払ってあるかもしれない。控えは書き換えず、描くときにだけ今の状態を差す
            if (data.getPayLaterDueDate() != null && snapshot.getSlipId() != null) {
                data.setPayLaterPaidAt(slipService.payLaterPaidAtOrNull(snapshot.getSlipId()));
            }
            CompanySettings settings = snapshot.getCompanySettingsJson() != null
                    ? objectMapper.readValue(snapshot.getCompanySettingsJson(), CompanySettings.class)
                    : new CompanySettings();
            return pdfService.buildPdf(data, settings);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException(
                    "印刷スナップショットの復元に失敗しました: snapshotId=" + snapshot.getId(), e);
        }
    }

    /**
     * 🔴 後から受け取った署名を再印刷に載せる（Q-20260927-10・本番 伝票 100121・大王 2026-09-27 13:0x 問答卡
     * 「只在签名是后来才挂上的时允许生成新版」）。
     *
     * <p>受け取る前に刷った紙は署名が空白で、後から受け取っても再印刷は快照の重放なので空白のままだった。
     * 次の 3 つが揃うときだけ、<b>快照に署名だけを足した</b>新しい版（version+1）を作る:
     * ① 最新の快照に署名が無い ② いま伝票に署名がある ③ 金額・品目・番号が快照と一致する（刷った後に中身が
     * 変わっていない）。署名以外は快照の JSON を 1 字も動かさない（木の上で signaturePng だけ置く）。
     * 監査に {@code SIGNATURE_ADDED}（署名追加）。それ以外は従来どおり重放 —— null を返す。</p>
     */
    SlipPrintSnapshot attachLateSignature(Long slipId, SlipPrintSnapshot latest, String operatorName) {
        SlipPrintDTO kept;
        try {
            kept = objectMapper.readValue(latest.getSnapshotJson(), SlipPrintDTO.class);
        } catch (Exception e) {
            return null; // 読めない快照は触らない（重放側がこれまでどおり扱う）
        }
        if (hasSignature(kept.getSignaturePng())) return null;
        SlipPrintDTO live = slipService.getPrintData(slipId);
        if (live == null || !hasSignature(live.getSignaturePng())) return null;
        if (!samePaper(kept, live)) {
            log.warn("再印刷: 署名は後から付いたが、刷った後に中身が変わっているので版を足さない slipId={}", slipId);
            return null;
        }
        String json;
        try {
            com.fasterxml.jackson.databind.node.ObjectNode tree =
                    (com.fasterxml.jackson.databind.node.ObjectNode) objectMapper.readTree(latest.getSnapshotJson());
            tree.put("signaturePng", live.getSignaturePng());
            json = objectMapper.writeValueAsString(tree);
        } catch (Exception e) {
            throw new IllegalStateException("署名を足した快照を作れませんでした", e);
        }
        SlipPrintSnapshot next = SlipPrintSnapshot.builder()
                .slipId(slipId)
                .slipNo(latest.getSlipNo())
                .snapshotJson(json)
                .companySettingsJson(latest.getCompanySettingsJson())
                .version(latest.getVersion() + 1)
                .createdBy(operatorName)
                .createdAt(LocalDateTime.now())
                .build();
        snapshotMapper.insert(next);
        Slip slip = slipMapper.selectById(slipId);
        if (slip != null) slipAuditService.logAction(slip, "SIGNATURE_ADDED", null, operatorName);
        log.info("再印刷: 後から付いた署名を足した快照 slipNo={} version={} operator={}",
                latest.getSlipNo(), next.getVersion(), operatorName);
        return next;
    }

    private static boolean hasSignature(byte[] png) {
        return png != null && png.length > 0;
    }

    /**
     * 刷った紙と今の伝票が同じ中身か（番号・客名・車号・金額・税・品目の各行）。署名を足してよいかの門。
     * 客名・車号も見る —— 刷った後に客を替えていたら、旧い客名の紙に新しい署名を載せることになる（#401 査読 A）
     */
    static boolean samePaper(SlipPrintDTO a, SlipPrintDTO b) {
        if (!java.util.Objects.equals(a.getSlipNo(), b.getSlipNo())) return false;
        if (!java.util.Objects.equals(a.getCustomerName(), b.getCustomerName())
                || !java.util.Objects.equals(a.getTransactionAddress(), b.getTransactionAddress())
                || !java.util.Objects.equals(a.getPlateNo(), b.getPlateNo())) return false;
        if (!sameNumber(a.getTotalAmount(), b.getTotalAmount()) || !sameNumber(a.getTaxAmount(), b.getTaxAmount())) return false;
        List<SlipPrintDTO.SlipItemPrintDTO> x = a.getItems() == null ? List.of() : a.getItems();
        List<SlipPrintDTO.SlipItemPrintDTO> y = b.getItems() == null ? List.of() : b.getItems();
        if (x.size() != y.size()) return false;
        for (int i = 0; i < x.size(); i++) {
            SlipPrintDTO.SlipItemPrintDTO p = x.get(i), q = y.get(i);
            if (!java.util.Objects.equals(p.getProductName(), q.getProductName())
                    || !sameNumber(p.getNetWeight(), q.getNetWeight())
                    || !com.scrapmetalrecycling.util.PriceTaxMode.normalize(p.getPriceTaxMode())
                        .equals(com.scrapmetalrecycling.util.PriceTaxMode.normalize(q.getPriceTaxMode()))
                    || !sameNumber(p.getUnitPrice(), q.getUnitPrice())
                    || !sameNumber(p.getAmount(), q.getAmount())) return false;
        }
        return true;
    }

    private static boolean sameNumber(java.math.BigDecimal p, java.math.BigDecimal q) {
        if (p == null || q == null) return p == q;
        return p.compareTo(q) == 0;
    }

    private String toJson(Object value, String label) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException(label + "のシリアライズに失敗しました", e);
        }
    }

    // ========== 印刷結果の記録（ログ + タスクキュー） ==========

    /**
     * POST /slips/{id}/print-result
     * print_logs へ全件記録し、FAILED/MANUAL_FAILED は print_tasks へ積む
     * （未処理タスクがあれば更新 — 1伝票1件のdedupe）。SUCCESS は未処理タスクを
     * 自動 COMPLETED にする。SKIPPED（意図して印刷しなかった）はログのみ —
     * タスクにも自動完了にも触れない。
     */
    public Map<String, Object> recordPrintResult(Long slipId, PrintResultRequest request,
                                                 String operatorName) {
        String result = request != null ? request.getResult() : null;
        if (result == null || !VALID_RESULTS.contains(result)) {
            throw new IllegalArgumentException(
                    "result は SUCCESS/FAILED/MANUAL_FAILED/SKIPPED のいずれかを指定してください: " + result);
        }
        String printType = request.getPrintType();
        if (printType == null || !VALID_PRINT_TYPES.contains(printType)) {
            throw new IllegalArgumentException(
                    "printType は FIRST/REPRINT のいずれかを指定してください: " + printType);
        }

        Slip slip = slipMapper.selectById(slipId);
        if (slip == null) {
            throw new ResourceNotFoundException("伝票が見つかりません: " + slipId);
        }

        SlipPrintSnapshot latest = snapshotMapper.findLatestBySlipId(slipId);
        LocalDateTime now = LocalDateTime.now();

        printLogMapper.insert(PrintLog.builder()
                .slipId(slipId)
                .slipNo(slip.getSlipNo())
                .snapshotId(latest != null ? latest.getId() : null)
                .printType(printType)
                .result(result)
                .errorMessage(request.getErrorMessage())
                .operatorName(operatorName)
                .createdAt(now)
                .build());

        Long taskId = null;
        if ("SUCCESS".equals(result)) {
            // 未処理タスクがあれば自動完了
            PrintTask open = printTaskMapper.findOpenBySlipId(slipId);
            if (open != null) {
                open.setStatus("COMPLETED");
                open.setUpdatedAt(now);
                printTaskMapper.updateById(open);
                log.info("印刷タスク自動完了: taskId={} slipNo={}", open.getId(), slip.getSlipNo());
            }
        } else if ("SKIPPED".equals(result)) {
            // 意図して印刷しなかった記録（紙を出さない運用の痕跡）。
            // 失敗ではないので print_tasks には積まない。かといって成功でもないので
            // 未処理タスクの自動 COMPLETED にも触れない — ログだけを残す。
            log.info("印刷スキップを記録: slipNo={} operator={}", slip.getSlipNo(), operatorName);
        } else {
            // 失敗 → タスク積み上げ（dedupe: 未処理1件を更新）
            PrintTask open = printTaskMapper.findOpenBySlipId(slipId);
            if (open != null) {
                open.setFailureReason(request.getErrorMessage());
                open.setOperatorName(operatorName);
                open.setUpdatedAt(now);
                printTaskMapper.updateById(open);
                taskId = open.getId();
            } else {
                PrintTask task = PrintTask.builder()
                        .slipId(slipId)
                        .slipNo(slip.getSlipNo())
                        .status("FAILED")
                        .failureReason(request.getErrorMessage())
                        .operatorName(operatorName)
                        .createdAt(now)
                        .updatedAt(now)
                        .build();
                printTaskMapper.insert(task);
                taskId = task.getId();
            }
            log.info("印刷失敗を記録: slipNo={} result={} taskId={} operator={}",
                    slip.getSlipNo(), result, taskId, operatorName);
        }

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("logged", true);
        if (taskId != null) {
            response.put("taskId", taskId);
        }
        return response;
    }

    // ========== タスクキュー照会 / クローズ ==========

    @Transactional(readOnly = true)
    public List<PrintTaskDTO> listTasks(String status) {
        String target = status != null && !status.isBlank() ? status : "FAILED";
        List<PrintTask> tasks = printTaskMapper.selectList(new LambdaQueryWrapper<PrintTask>()
                .eq(PrintTask::getStatus, target)
                .orderByAsc(PrintTask::getCreatedAt)
                .orderByAsc(PrintTask::getId));


        return tasks.stream()
                .map(t -> PrintTaskDTO.builder()
                        .id(t.getId())
                        .slipId(t.getSlipId())
                        .slipNo(t.getSlipNo())
                        .status(t.getStatus())
                        .failureReason(t.getFailureReason())
                        .closedReason(t.getClosedReason())
                        .operatorName(t.getOperatorName())
                        .createdAt(t.getCreatedAt())
                        .build())
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public long countTasks(String status) {
        String target = status != null && !status.isBlank() ? status : "FAILED";
        Long count = printTaskMapper.selectCount(new LambdaQueryWrapper<PrintTask>()
                .eq(PrintTask::getStatus, target));
        return count != null ? count : 0L;
    }

    /** タスクの手動クローズ（理由必須。未処理 FAILED のみクローズ可能） */
    public PrintTaskDTO closeTask(Long taskId, String reason, String operatorName) {
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("クローズ理由（reason）は必須です");
        }
        PrintTask task = printTaskMapper.selectById(taskId);
        if (task == null) {
            throw new ResourceNotFoundException("印刷タスクが見つかりません: " + taskId);
        }
        if (!"FAILED".equals(task.getStatus())) {
            throw new IllegalStateException(
                    "未処理（FAILED）のタスクのみクローズできます（現状: " + task.getStatus() + "）");
        }
        task.setStatus("CLOSED");
        task.setClosedReason(reason);
        task.setOperatorName(operatorName);
        task.setUpdatedAt(LocalDateTime.now());
        printTaskMapper.updateById(task);
        log.info("印刷タスクをクローズ: taskId={} slipNo={} reason={} operator={}",
                taskId, task.getSlipNo(), reason, operatorName);

        return PrintTaskDTO.builder()
                .id(task.getId())
                .slipId(task.getSlipId())
                .slipNo(task.getSlipNo())
                .status(task.getStatus())
                .failureReason(task.getFailureReason())
                .closedReason(task.getClosedReason())
                .operatorName(task.getOperatorName())
                .createdAt(task.getCreatedAt())
                .build();
    }
}
