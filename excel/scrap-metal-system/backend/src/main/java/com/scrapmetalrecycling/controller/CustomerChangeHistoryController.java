package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CustomerChangeHistoryService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 顧客資料の変更履歴（読み取り専用）。客户資料面板の「変更履歴」折叠区が読む。
 * 氏名・住所・電話の旧→新を含むので ADMIN・OPERATOR のみ。
 */
@RestController
@RequestMapping("/customers/{customerId}/change-history")
@RequiredArgsConstructor
public class CustomerChangeHistoryController {

    private final CustomerChangeHistoryService service;

    @GetMapping
    @RequireRole({"ADMIN", "OPERATOR"})
    public List<CustomerChangeHistoryService.Entry> list(@PathVariable Long customerId,
                                                         @RequestParam(required = false) Integer limit) {
        return service.list(customerId, limit);
    }
}
