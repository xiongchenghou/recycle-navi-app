package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.ScaleHistoryAdminService;
import com.scrapmetalrecycling.service.ScaleHistoryQueryService;
import com.scrapmetalrecycling.service.ScaleTakeService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

/** 大秤履歴。見るのは全員、消すのと保存期限は管理者だけ（裁定 229〔仮番〕）。 */
@RestController
@RequestMapping("/scale/history")
public class ScaleHistoryController {
    private final ScaleHistoryQueryService query;
    private final ScaleHistoryAdminService admin;
    private final CurrentActorService actors;
    private final ScaleTakeService takes;

    public ScaleHistoryController(ScaleHistoryQueryService query, ScaleHistoryAdminService admin, CurrentActorService actors,
                                  ScaleTakeService takes) {
        this.query = query;
        this.admin = admin;
        this.actors = actors;
        this.takes = takes;
    }

    private static final long MAX_RANGE_DAYS = 36_600;

    private static void checkRange(LocalDate from, LocalDate to) {
        if (from == null || to == null || from.isAfter(to) || ChronoUnit.DAYS.between(from, to) > MAX_RANGE_DAYS) {
            throw new ResponseStatusException(BAD_REQUEST, "日付の範囲が正しくありません");
        }
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/search")
    public ScaleHistoryQueryService.SearchResult search(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(required = false) BigDecimal min, @RequestParam(required = false) BigDecimal max,
            @RequestParam(required = false) BigDecimal exact,
            @RequestParam(required = false) Integer hourFrom, @RequestParam(required = false) Integer hourTo,
            @RequestParam(required = false) String filter,
            @RequestParam(defaultValue = "200") int limit, @RequestParam(defaultValue = "0") int offset) {
        checkRange(from, to);
        return query.search(new ScaleHistoryQueryService.Query(from, to, min, max, exact, hourFrom, hourTo, filter, limit, offset));
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/day")
    public List<ScaleHistoryQueryService.Row> day(@RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate day) {
        return query.day(day);
    }

    /** 按车看: 一車一趟一行・对不上・空車偏軽（裁定 247〔仮番〕） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/trucks")
    public ScaleHistoryQueryService.TruckDay trucks(@RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate day) {
        return query.trucks(day);
    }

    /** 按车看を日付の範囲で（裁定 248〔仮番〕: 7 日・指定の範囲でも並べ替え・絞り込みが効く）。長すぎる範囲は終わりの 31 日 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/trucks-range")
    public ScaleHistoryQueryService.TruckRange trucksRange(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return query.trucksRange(from, to);
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/by-plate")
    public ScaleHistoryQueryService.SlipSearchResult byPlate(
            @RequestParam String plate,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(defaultValue = "200") int limit) {
        checkRange(from, to);
        return query.byPlate(plate, from, to, limit);
    }

    /** カメラがこの 4 桁の車を秤の上に見た読数（伝票の車番では引けない車も出る・V231〔仮番〕） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/by-cam-plate")
    public List<ScaleHistoryQueryService.Row> byCamPlate(
            @RequestParam String plate,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(defaultValue = "200") int limit) {
        checkRange(from, to);
        return query.byCamPlate(plate.strip(), from, to, limit);
    }

    /** 開単頁の総重量・皮重の格の取り入れごとに、称った時に秤の上に居た車（V231・読むだけ）。50 件まで */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/take-plates")
    public List<ScaleHistoryQueryService.TakePlate> takePlates(@RequestParam List<Long> ids) {
        return query.takePlates(ids);
    }

    /** この車番のふだんの空車（直近 10 趟の幅と中位数・3 趟未満は 204）。開単頁の皮重の提示だけに使う */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/usual-tare")
    public org.springframework.http.ResponseEntity<ScaleHistoryQueryService.UsualTare> usualTare(
            @RequestParam String plate, @RequestParam(required = false) Long excludeSlipId) {
        ScaleHistoryQueryService.UsualTare u = query.usualTareOf(plate.strip(), excludeSlipId);
        return u == null ? org.springframework.http.ResponseEntity.noContent().build() : org.springframework.http.ResponseEntity.ok(u);
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/by-slip")
    public ScaleHistoryQueryService.SlipDetail bySlip(@RequestParam int no) {
        return query.bySlipNo(no);
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/trust")
    public ScaleHistoryQueryService.Trust trust() {
        return query.trust(7);
    }

    /** この読数の重さの動き（V239〔仮番〕）。無ければ 204 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/curve")
    public org.springframework.http.ResponseEntity<ScaleHistoryQueryService.Curve> curve(@RequestParam long id) {
        ScaleHistoryQueryService.Curve c = query.curve(id);
        return c == null ? org.springframework.http.ResponseEntity.noContent().build() : org.springframework.http.ResponseEntity.ok(c);
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/gaps")
    public Map<LocalDate, List<ScaleHistoryQueryService.Gap>> gaps(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        checkRange(from, to);
        return query.gaps(from, to);
    }

    public record UseRequest(Long readingId, String targetRef, Long targetSlipId, Integer targetRow, String targetField) {}

    /** 開単の履歴から「ここに入れる」。値を書くのは画面（押した人の操作）、ここは記録と 2 行入れの関門 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/use")
    public ScaleTakeService.TakeResult use(@RequestBody UseRequest req, HttpServletRequest http) {
        if (req == null || req.readingId() == null) throw new ResponseStatusException(BAD_REQUEST, "readingId が必要です");
        return takes.takeFromHistory(req.readingId(), actors.requireActor(http).name(),
                ScaleTakeService.Target.of(req.targetRef(), req.targetSlipId(), req.targetRow(), req.targetField()));
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/use-undo")
    public Map<String, Boolean> useUndo(@RequestBody UseRequest req, HttpServletRequest http) {
        if (req == null || req.readingId() == null) throw new ResponseStatusException(BAD_REQUEST, "readingId が必要です");
        return Map.of("ok", takes.undoFromHistory(req.readingId(), actors.requireActor(http).name()));
    }

    // ── 管理者 ──

    public record PurgeRequest(LocalDate from, LocalDate to, Integer count) {}
    public record RetentionRequest(Integer months) {}

    @RequireRole({"ADMIN"})
    @GetMapping("/settings")
    public ScaleHistoryAdminService.Settings settings() {
        return admin.settings();
    }

    /** いま消える件数（確認画面用）。{@code months} が無ければ永久 */
    @RequireRole({"ADMIN"})
    @GetMapping("/retention-preview")
    public Map<String, Integer> retentionPreview(@RequestParam(required = false) Integer months) {
        return Map.of("count", admin.countOverRetention(months));
    }

    @RequireRole({"ADMIN"})
    @PutMapping("/settings")
    public ScaleHistoryAdminService.Settings setRetention(@RequestBody RetentionRequest req, HttpServletRequest http) {
        Integer months = req == null ? null : req.months();
        if (months != null && (months < 1 || months > 1200)) throw new ResponseStatusException(BAD_REQUEST, "保存期限が正しくありません");
        return admin.setRetention(months, actors.requireActor(http).name());
    }

    @RequireRole({"ADMIN"})
    @GetMapping("/purge-preview")
    public Map<String, Integer> purgePreview(@RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                             @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        checkRange(from, to);
        return Map.of("count", admin.count(from, to));
    }

    @RequireRole({"ADMIN"})
    @PostMapping("/purge")
    public ScaleHistoryAdminService.PurgeResult purge(@RequestBody PurgeRequest req, HttpServletRequest http) {
        if (req == null) throw new ResponseStatusException(BAD_REQUEST, "日付の範囲が必要です");
        checkRange(req.from(), req.to());
        if (req.count() == null) throw new ResponseStatusException(BAD_REQUEST, "確かめた件数が必要です");
        return admin.purge(req.from(), req.to(), req.count(), actors.requireActor(http).name());
    }

    @RequireRole({"ADMIN"})
    @GetMapping("/purges")
    public List<ScaleHistoryAdminService.PurgeLog> purges() {
        return admin.logs();
    }
}
