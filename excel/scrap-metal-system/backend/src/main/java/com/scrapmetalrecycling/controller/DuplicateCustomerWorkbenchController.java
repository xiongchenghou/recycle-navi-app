package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.DuplicateCustomerWorkbenchService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 重複客户工作台（大王 2026-10-10）。ADMIN 専用。
 * GET /plan は読み取りだけ。POST /execute は承認された組（groupKey つき）だけを、サーバーが数え直したうえで実行する。
 * 合併は取り消せない。生産での実行は管理員が自分のアカウントで画面から行う。
 */
@RestController
@RequestMapping("/customers/duplicates")
@RequiredArgsConstructor
@RequireRole("ADMIN")
public class DuplicateCustomerWorkbenchController {

    private final DuplicateCustomerWorkbenchService service;

    @GetMapping("/plan")
    public ResponseEntity<DuplicateCustomerWorkbenchService.Plan> plan() {
        return ResponseEntity.ok(service.plan());
    }

    public record ExecuteRequest(List<DuplicateCustomerWorkbenchService.Approval> approvals) {}

    @PostMapping("/execute")
    public ResponseEntity<DuplicateCustomerWorkbenchService.ExecuteResult> execute(@RequestBody ExecuteRequest body, HttpServletRequest request) {
        return ResponseEntity.ok(service.execute(body.approvals(), (String) request.getAttribute("operatorName")));
    }
}
