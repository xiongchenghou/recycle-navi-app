package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.OffSlipChargeStatRow;
import com.scrapmetalrecycling.dto.OffSlipChargeTypeRequest;
import com.scrapmetalrecycling.entity.OffSlipChargeType;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.OffSlipChargeService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;

/**
 * 別収費用（ゴミ代など・大王 2026-10-26）。種類の一覧は開単でも使うので全員、足す・直すは管理者だけ。
 * 数えは「当日は全員・他の日と CSV は管理者」で、日付による判定はサービスが持つ（前端で隠すだけにしない）。
 */
@RestController
@RequestMapping("/off-slip-charges")
@RequiredArgsConstructor
public class OffSlipChargeController {

    private final OffSlipChargeService service;
    private final CurrentActorService actors;

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/types")
    public ResponseEntity<List<OffSlipChargeType>> types() {
        return ResponseEntity.ok(service.listTypes());
    }

    /** ゴミの種類（1 種類・1 単価・裁定 151）。開単の「＋ ゴミ」が使うので全員。無ければ作って返す */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/gomi")
    public ResponseEntity<OffSlipChargeType> gomi() {
        return ResponseEntity.ok(service.ensureGomiType());
    }

    /** ゴミの単価だけを直す（管理者） */
    @RequireRole("ADMIN")
    @PutMapping("/gomi/price")
    public ResponseEntity<OffSlipChargeType> gomiPrice(@Valid @RequestBody GomiPriceRequest body,
                                                       HttpServletRequest request) {
        return ResponseEntity.ok(service.updateGomiPrice(body.defaultPrice(), actors.requireAdmin(request)));
    }

    public record GomiPriceRequest(
            @NotNull(message = "単価を入れてください")
            @Min(value = 0, message = "単価は 0〜999999 円です")
            @Max(value = 999999, message = "単価は 0〜999999 円です")
            Integer defaultPrice) {
    }

    @RequireRole("ADMIN")
    @PostMapping("/types")
    public ResponseEntity<OffSlipChargeType> createType(@Valid @RequestBody OffSlipChargeTypeRequest body,
                                                        HttpServletRequest request) {
        return ResponseEntity.ok(service.createType(body, actors.requireAdmin(request)));
    }

    @RequireRole("ADMIN")
    @PutMapping("/types/{id}")
    public ResponseEntity<OffSlipChargeType> updateType(@PathVariable Long id,
                                                        @Valid @RequestBody OffSlipChargeTypeRequest body,
                                                        HttpServletRequest request) {
        return ResponseEntity.ok(service.updateType(id, body, actors.requireAdmin(request)));
    }

    /** 期間の行（当日だけなら全員・それ以外は管理者） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping
    public ResponseEntity<List<OffSlipChargeStatRow>> rows(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            HttpServletRequest request) {
        return ResponseEntity.ok(service.rows(from, to, actors.requireActor(request)));
    }

    /** CSV（管理者だけ・UTF-8 BOM・CRLF。Excel でそのまま開ける） */
    @RequireRole("ADMIN")
    @GetMapping(value = "/export.csv", produces = "text/csv")
    public ResponseEntity<byte[]> exportCsv(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            HttpServletRequest request) {
        String csv = service.csv(from, to, actors.requireAdmin(request));
        byte[] bom = {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};
        byte[] text = csv.getBytes(StandardCharsets.UTF_8);
        byte[] body = new byte[bom.length + text.length];
        System.arraycopy(bom, 0, body, 0, bom.length);
        System.arraycopy(text, 0, body, bom.length, text.length);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"off-slip-charges-" + from + "_" + to + ".csv\"")
                .body(body);
    }
}
