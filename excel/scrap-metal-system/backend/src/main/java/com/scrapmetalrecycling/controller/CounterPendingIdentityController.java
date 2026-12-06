package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterPendingIdentityService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

/** P0 A（大王 2026-10-10）: 署名後に PC が「このお客様は誰か」を決める。元の操作員・元のタブだけ */
@RestController
@RequestMapping("/counter/sessions/{sessionId}/identity")
@RequireRole({"ADMIN", "OPERATOR"})
@RequiredArgsConstructor
public class CounterPendingIdentityController {
    private final CounterPendingIdentityService pending;
    private final CurrentActorService actors;

    @GetMapping
    public ObjectNode context(HttpServletRequest http, @PathVariable UUID sessionId, @RequestParam String pcTabKey) {
        return pending.context(sessionId, pcTabKey, actors.requireActor(http));
    }

    @PostMapping
    public ObjectNode decide(HttpServletRequest http, @PathVariable UUID sessionId, @RequestBody CounterPendingIdentityService.Decision body) {
        return pending.decide(sessionId, body, actors.requireActor(http));
    }
}
