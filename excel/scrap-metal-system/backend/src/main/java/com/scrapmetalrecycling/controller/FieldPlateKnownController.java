package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.FieldPlateCandidateService;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/**
 * PC の開単頁: 外場から来た車牌が系統に既に在るか（「外場新建」橙標・大王 11-08 卡答・D 稿 QRctRcYn）。読むだけ・車牌の有無だけ返す（客の資料は返さない）。
 * 外場の協議（field-agent）は変えない —— PC だけが引く。
 */
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(prefix = "app.field", name = "enabled", havingValue = "true")
@RestController
@RequestMapping("/field/plate-known")
@RequireRole({"ADMIN", "OPERATOR"})
public class FieldPlateKnownController {
    private final FieldPlateCandidateService plates;

    public FieldPlateKnownController(FieldPlateCandidateService plates) { this.plates = plates; }

    @GetMapping
    public Map<String, Object> known(@RequestParam(required = false) String number, @RequestParam(required = false) String region,
                                     @RequestParam(name = "class", required = false) String klass, @RequestParam(required = false) String kana) {
        return Map.of("known", plates.known(number, region, klass, kana));
    }
}
