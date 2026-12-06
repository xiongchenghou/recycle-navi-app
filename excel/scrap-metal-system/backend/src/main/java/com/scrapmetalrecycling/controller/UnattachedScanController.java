package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.UnattachedScanService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** データ健康ページ「証明書が顧客に紐付いていない受付」（大王 2026-10-12）。両ロールが当日処理する */
@RestController
@RequestMapping("/sync-health/unattached-scans")
@RequireRole({"ADMIN", "OPERATOR"})
@RequiredArgsConstructor
public class UnattachedScanController {

    private final UnattachedScanService service;
    private final CurrentActorService actors;

    @GetMapping
    public ResponseEntity<List<UnattachedScanService.Row>> list() {
        return ResponseEntity.ok(service.list());
    }

    @PostMapping("/{intakeId}/attach")
    public ResponseEntity<UnattachedScanService.Row> attach(@PathVariable long intakeId, HttpServletRequest request) {
        return ResponseEntity.ok(service.attach(intakeId, actors.requireActor(request)));
    }

    @PostMapping("/{intakeId}/dismiss")
    public ResponseEntity<Void> dismiss(@PathVariable long intakeId, HttpServletRequest request) {
        service.dismiss(intakeId, actors.requireActor(request));
        return ResponseEntity.noContent().build();
    }
}
