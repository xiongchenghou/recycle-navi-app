package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.SlipCustomerReassignService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** 伝票の「お客様を付け替える」（大王 2026-10-15 草稿 v2）。両ロールが当日処理する（未紐付け証件と同じ） */
@RestController
@RequestMapping("/slips/{id}/customer-reassign")
@RequireRole({"ADMIN", "OPERATOR"})
@RequiredArgsConstructor
public class SlipCustomerReassignController {

    private final SlipCustomerReassignService service;
    private final CurrentActorService actors;

    public record Body(Long targetCustomerId, Integer version) {}

    @GetMapping
    public ResponseEntity<SlipCustomerReassignService.Context> context(@PathVariable Long id) {
        return ResponseEntity.ok(service.context(id));
    }

    @PostMapping
    public ResponseEntity<SlipCustomerReassignService.Result> reassign(@PathVariable Long id, @RequestBody Body body,
                                                                       HttpServletRequest request) {
        return ResponseEntity.ok(service.reassign(id, body.targetCustomerId(), body.version(),
                actors.requireActor(request)));
    }
}
