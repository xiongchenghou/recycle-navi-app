package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.ExcelSyncService;
import com.scrapmetalrecycling.service.SlipService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.Data;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Excel v4 双方向同期（設計 DESIGN-excel-v4-bidirectional-2026-11-17 §3.2）。
 *
 * <p><b>認証は Web と同じ JWT</b>（Excel 起動時に本人の login_code＋パスワードで {@code /auth/login}。
 * 裁定 5）。旧 VBA の共有鍵 {@code X-Vba-Key} は使わない —— 誰が書いたかを本人で残すため。
 * 旧 {@code /slips/vba-*} には触れない。</p>
 */
@RestController
@RequestMapping("/excel")
@RequiredArgsConstructor
@Slf4j
public class ExcelSyncController {

    private final ExcelSyncService excelSyncService;
    private final SlipService slipService;
    private final CurrentActorService currentActorService;
    private final com.fasterxml.jackson.databind.ObjectMapper objectMapper;

    @GetMapping("/changes")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ExcelSyncService.ChangesPage changes(@RequestParam(required = false) String cursor,
                                                HttpServletRequest http) {
        currentActorService.requireActor(http);
        return excelSyncService.changesSince(cursor);
    }

    /** 手元名簿の「伝票で使った車号」（档案の車号以外の車でも断網中に客が引けるように）。読むだけ */
    @GetMapping("/plate-roster")
    @RequireRole({"ADMIN", "OPERATOR"})
    public List<ExcelSyncService.PlateUse> plateRoster(HttpServletRequest http) {
        currentActorService.requireActor(http);
        return excelSyncService.plateRoster();
    }

    @GetMapping("/slips/{slipNo}")
    @RequireRole({"ADMIN", "OPERATOR"})
    public SlipDTO getSlip(@PathVariable Integer slipNo, HttpServletRequest http) {
        currentActorService.requireActor(http);
        return excelSyncService.getSlip(slipNo);
    }

    /** Excel の新規伝票の要求。{@code notify} は Web の開単画面の通知の選択と同じ形（email/line/slack） */
    @Data
    public static class CreateBody {
        private String clientId;
        private CreateSlipRequest slip;
        private Map<String, Object> notify;
        /** 断網中に開いた伝票の仮番（slip.slipNo は null）。来網後の補発で正式番号をサーバーが振る */
        private String provisionalNo;
        /** 仮番を付けた端末 */
        private String deviceId;
        /** 受けない（番号はサーバーだけが振る）。旧い面板が送って来たら黙って捨てずに 400 */
        private List<Integer> slipNos;
        /** 断線中に店の Excel で既に刷った伝票の補発なら true（全枚を印刷済にする）。省略は SAVED */
        private Boolean printedLocally;
        /** 本地で刷った時刻（JST・yyyy-MM-ddTHH:mm:ss）。printedLocally=true のとき必須 */
        private String localPrintedAt;
    }

    @PostMapping("/slips")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<Map<String, Object>> createSlip(@RequestBody CreateBody body, HttpServletRequest http) {
        CurrentActor actor = currentActorService.requireActor(http);
        rejectSlipNos(body.getSlipNos());
        ExcelSyncService.CreateResult r = excelSyncService.createSlip(
                body.getClientId(), body.getSlip(), actor.name(), body.getProvisionalNo(), body.getDeviceId(),
                body.getPrintedLocally(), parseLocalPrintedAt(body.getLocalPrintedAt()));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("slip", r.slip());
        out.put("slips", sheets(r.slips()));
        out.put("duplicate", r.duplicate());
        // 撞号（同じ仮番で clientId の違う伝票が先に在った）。伝票は作った・要確認
        if (!r.provisionalConflict().isEmpty()) out.put("provisionalConflict", r.provisionalConflict());
        // 通知はサーバーだけが送る（裁定 7）。伝票の commit が済んでから送り、失敗しても伝票は戻さない。
        // 再送（duplicate）では送らない —— 補発のたびに同じ通知が飛ぶのを防ぐ
        if (!r.duplicate() && body.getNotify() != null && !body.getNotify().isEmpty()) {
            out.put("notify", sendNotifications(r.slip().getId(), body.getNotify()));
        }
        return ResponseEntity.status(r.duplicate() ? HttpStatus.OK : HttpStatus.CREATED).body(out);
    }

    /** 仮番で引く（完全一致・大小と前後の空白は無視）。撞号なら複数枚・無ければ空。読むだけ */
    @GetMapping("/slips/by-provisional/{provisionalNo}")
    @RequireRole({"ADMIN", "OPERATOR"})
    public Map<String, Object> byProvisional(@PathVariable String provisionalNo, HttpServletRequest http) {
        currentActorService.requireActor(http);
        return Map.of("matches", excelSyncService.findByProvisionalNo(provisionalNo));
    }

    @Data
    public static class UpdateBody {
        private Integer baseVersion;
        private boolean force;
        private CreateSlipRequest slip;
        /** 受けない（枚が増えたら番号はサーバーが振る）。送って来たら 400 */
        private List<Integer> slipNos;
    }

    /**
     * 1 枚目の番号へ束の全行を送る（Web の続き伝票と同じく切り直す）。応答は 1 枚目の伝票そのもの（従来の形）に
     * {@code slips}（束の全枚・seq は 1 から）と {@code voided}（行が減って作廃した番号）を足したもの
     */
    @PutMapping("/slips/{slipNo}")
    @RequireRole({"ADMIN", "OPERATOR"})
    public Map<String, Object> updateSlip(@PathVariable Integer slipNo, @RequestBody UpdateBody body, HttpServletRequest http) {
        CurrentActor actor = currentActorService.requireActor(http);
        rejectSlipNos(body.getSlipNos());
        ExcelSyncService.UpdateResult r = excelSyncService.updateGroup(slipNo, body.getBaseVersion(), body.isForce(),
                body.getSlip(), actor.name());
        Map<String, Object> out = new LinkedHashMap<>(toMap(r.slip()));
        out.put("slips", sheets(r.slips()));
        out.put("voided", r.voided());
        return out;
    }

    /** 大王 11-18「断网一律用临时号」: Excel は番号を持たない。番号の列を送って来たら何も作らずに 400 */
    private static void rejectSlipNos(List<Integer> slipNos) {
        if (slipNos != null && !slipNos.isEmpty()) {
            throw new ExcelSyncService.ExcelBadRequestException("SLIP_NOS_NOT_ALLOWED",
                    "伝票番号はサーバーが枚ごとに振ります。slipNos を送らないでください");
        }
    }

    private static LocalDateTime parseLocalPrintedAt(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return LocalDateTime.parse(raw.trim());
        } catch (java.time.format.DateTimeParseException e) {
            throw new ExcelSyncService.ExcelBadRequestException("LOCAL_PRINTED_AT_INVALID",
                    "localPrintedAt の形式が不正です（yyyy-MM-ddTHH:mm:ss・JST）: " + raw);
        }
    }

    private Map<String, Object> toMap(SlipDTO slip) {
        return objectMapper.convertValue(slip, new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
    }

    /** 枚ごと（続き伝票なら 2 枚以上・seq は 1 から）。束でなければ 1 枚 */
    private List<Map<String, Object>> sheets(List<SlipDTO> slips) {
        List<Map<String, Object>> out = new java.util.ArrayList<>();
        for (int i = 0; i < slips.size(); i++) {
            Map<String, Object> sheet = new LinkedHashMap<>(toMap(slips.get(i)));
            sheet.put("seq", i + 1);
            out.add(sheet);
        }
        return out;
    }

    @ExceptionHandler(ExcelSyncService.ContinuationPrintedException.class)
    public ResponseEntity<Map<String, Object>> onContinuationPrinted(ExcelSyncService.ContinuationPrintedException e) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("error", "CONTINUATION_PRINTED");
        out.put("message", e.getMessage());
        out.put("slipNos", e.getSlipNos());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(out);
    }

    @Data
    public static class LookupBody {
        private List<Integer> slipNos;
    }

    /** 変更の頁 1 つ分の番号を 1 回で伝票にする（拉回）。読むだけ */
    @PostMapping("/slips/lookup")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ExcelSyncService.LookupResult lookupSlips(@RequestBody LookupBody body, HttpServletRequest http) {
        currentActorService.requireActor(http);
        return excelSyncService.lookupSlips(body == null ? null : body.getSlipNos());
    }

    /** 初回・取り直しの全量（既定は今日を含む 7 日）。返る cursor から changes を続ける。読むだけ */
    @GetMapping("/snapshot")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ExcelSyncService.Snapshot snapshot(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            HttpServletRequest http) {
        currentActorService.requireActor(http);
        LocalDate today = LocalDate.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE);
        LocalDate t = to == null ? today : to;
        return excelSyncService.snapshot(from == null ? t.minusDays(6) : from, t);
    }

    /** Web の {@code /stats/daily} と同じ集計（ADMIN だけ —— Web と同じ権限） */
    @GetMapping("/stats/daily")
    @RequireRole("ADMIN")
    public List<Map<String, Object>> dailyStats(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            HttpServletRequest http) {
        currentActorService.requireActor(http);
        return excelSyncService.dailyStats(date == null ? LocalDate.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE) : date);
    }

    @ExceptionHandler(ExcelSyncService.ExcelSlipConflictException.class)
    public ResponseEntity<Map<String, Object>> onConflict(ExcelSyncService.ExcelSlipConflictException e) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("error", "VERSION_CONFLICT");
        out.put("message", e.getMessage());
        out.put("server", e.getServer());
        out.put("diff", e.getDiff());
        out.put("changedBy", e.getChangedBy());
        out.put("changedAt", e.getChangedAt());
        out.put("changedVia", e.getChangedVia());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(out);
    }

    @ExceptionHandler(ExcelSyncService.ExcelBadRequestException.class)
    public ResponseEntity<Map<String, Object>> onBadRequest(ExcelSyncService.ExcelBadRequestException e) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("error", e.getCode());
        out.put("message", e.getMessage());
        if (e.getExpected() != null) out.put("expected", e.getExpected());
        return ResponseEntity.badRequest().body(out);
    }

    private Map<String, Object> sendNotifications(Long slipId, Map<String, Object> notify) {
        Map<String, Object> actions = new LinkedHashMap<>();
        for (String k : List.of("email", "line", "slack")) {
            if (Boolean.TRUE.equals(notify.get(k))) actions.put(k, true);
        }
        if (actions.isEmpty()) return Map.of();
        try {
            return slipService.executeActions(slipId, actions);
        } catch (RuntimeException ex) {
            log.warn("Excel v4: 伝票 id={} の通知に失敗（伝票は保存済み）: {}", slipId, ex.getMessage());
            return Map.of("error", "通知に失敗しました（伝票は保存済み）");
        }
    }
}
