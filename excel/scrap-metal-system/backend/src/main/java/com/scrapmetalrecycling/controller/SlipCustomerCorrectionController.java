package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CustomerContactDTO;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.SlipCustomerCorrectionService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/**
 * 開単の客区（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN）: 「✎ 修正」と会社名義の車の黄帯。
 * 権限・印刷済みの門・推測しない判定は {@link SlipCustomerCorrectionService} が持つ。
 */
@RestController
@RequestMapping("/slip-customer")
@RequiredArgsConstructor
public class SlipCustomerCorrectionController {
    private final SlipCustomerCorrectionService service;
    private final CurrentActorService actors;

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/{customerId}/correction")
    public SlipCustomerCorrectionService.Preview preview(HttpServletRequest http, @PathVariable long customerId) {
        return service.preview(customerId, actors.requireActor(http));
    }

    /** 勾選した欄だけ主档へ（旧値は変更履歴へ・証件の原文は不変）。印刷済みの伝票なら 409 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/{customerId}/correction")
    public SlipCustomerCorrectionService.Result apply(HttpServletRequest http, @PathVariable long customerId,
                                                      @RequestBody SlipCustomerCorrectionService.Request body) {
        return service.apply(customerId, body, actors.requireActor(http));
    }

    /** 車号＋車牌詳細が全部一致する車の名義がただ 1 社の法人ならその会社。無ければ 204 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/plate-owner")
    public ResponseEntity<SlipCustomerCorrectionService.PlateOwner> plateOwner(HttpServletRequest http,
            @RequestParam String plateNo, @RequestParam(required = false) String region,
            @RequestParam(required = false) String plateClass, @RequestParam(required = false) String kana) {
        var owner = service.plateOwner(plateNo, region, plateClass, kana, actors.requireActor(http));
        return owner == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(owner);
    }

    /** 「この会社のドライバーとして」: 個人名をその会社の担当者へ（司机の個人档案は作らない・裁定 96 ③） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/attach-driver")
    public CustomerContactDTO attachDriver(HttpServletRequest http, @RequestBody SlipCustomerCorrectionService.DriverRequest body) {
        return service.attachDriver(body, actors.requireActor(http));
    }
}
