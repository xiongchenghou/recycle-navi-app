package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.BusinessMonthlyTargetService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.util.Map;

/** 今月の仕入目標（設定画面・ADMIN だけ）。営業日報の「今月の仕入」の物差し。 */
@RestController
@RequestMapping("/company-settings/monthly-target")
@RequiredArgsConstructor
public class BusinessMonthlyTargetController {

    private final BusinessMonthlyTargetService service;
    private final CurrentActorService actors;

    public record SaveRequest(String month, BigDecimal purchaseAmount) {}

    @RequireRole("ADMIN")
    @GetMapping
    public ResponseEntity<Map<String, Object>> get(@RequestParam(required = false) String month) {
        return ResponseEntity.ok(service.get(month));
    }

    @RequireRole("ADMIN")
    @PutMapping
    public ResponseEntity<Map<String, Object>> save(@RequestBody SaveRequest request, HttpServletRequest http) {
        return ResponseEntity.ok(service.save(request.month(), request.purchaseAmount(), actors.requireAdmin(http)));
    }
}
