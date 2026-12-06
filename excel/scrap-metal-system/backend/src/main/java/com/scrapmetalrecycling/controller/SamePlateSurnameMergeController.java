package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.SamePlateSurnameMergeService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;

/**
 * 同じ車号の「姓だけ」と「全名」の档案の合併（Q-20261008-14）。ADMIN 専用。
 * GET /plan は読み取りだけ。POST /execute は承認された組（残す老档案の番号）だけを、数え直したうえで実行する。
 */
@RestController
@RequestMapping("/customers/merge/same-plate-surname")
@RequiredArgsConstructor
@RequireRole("ADMIN")
public class SamePlateSurnameMergeController {

    private final SamePlateSurnameMergeService service;

    @GetMapping("/plan")
    public ResponseEntity<SamePlateSurnameMergeService.Plan> plan() {
        return ResponseEntity.ok(service.plan());
    }

    public record ExecuteRequest(List<Long> approvedTargetIds) {}

    @PostMapping("/execute")
    public ResponseEntity<SamePlateSurnameMergeService.ExecuteResult> execute(@RequestBody ExecuteRequest body, HttpServletRequest request) {
        return ResponseEntity.ok(service.execute(body.approvedTargetIds(), (String) request.getAttribute("operatorName")));
    }
}
