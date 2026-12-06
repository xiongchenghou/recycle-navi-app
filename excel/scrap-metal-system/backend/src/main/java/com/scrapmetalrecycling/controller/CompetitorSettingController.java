package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.entity.CompetitorSetting;
import com.scrapmetalrecycling.service.CompetitorSettingService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** 競合先の「比較する／しない」。見るのは全員、切り替えは管理者だけ（大王 2026-12-03 問答卡） */
@RestController
@RequestMapping("/competitor-settings")
@RequiredArgsConstructor
@RequireRole({"ADMIN", "OPERATOR"})
public class CompetitorSettingController {

    private final CompetitorSettingService service;

    public record ToggleRequest(boolean enabled) {}

    @GetMapping
    public ResponseEntity<List<CompetitorSetting>> list() {
        return ResponseEntity.ok(service.list());
    }

    @PutMapping("/{code}")
    @RequireRole("ADMIN")
    public ResponseEntity<CompetitorSetting> toggle(@PathVariable String code, @RequestBody ToggleRequest body,
                                                    HttpServletRequest request) {
        return ResponseEntity.ok(service.setEnabled(code.toUpperCase(), body.enabled(),
                (String) request.getAttribute("operatorName")));
    }
}
