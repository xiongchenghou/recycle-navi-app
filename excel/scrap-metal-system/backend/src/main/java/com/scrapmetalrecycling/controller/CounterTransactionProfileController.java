package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterTransactionProfileService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/counter/sessions/{sessionId}/transaction-profile-choice")
@RequireRole({"ADMIN","OPERATOR"})
public class CounterTransactionProfileController {
    private final CounterTransactionProfileService profiles;
    private final CurrentActorService actors;
    @GetMapping
    public ObjectNode context(HttpServletRequest http,@PathVariable UUID sessionId,@RequestParam String pcTabKey,@RequestParam(required=false) Long slipId) {
        return profiles.context(sessionId,pcTabKey,slipId,actors.requireActor(http));
    }
    /** 署名済みで通常の選択ができない受付の出口（大王 10-12 A）: 登録の氏名・住所で保存し、署名は伝票へ結ぶ */
    @PostMapping("/registered-fallback")
    public ObjectNode registeredFallback(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody CounterTransactionProfileService.RegisteredFallback request) {
        return profiles.registeredFallback(sessionId,request,actors.requireActor(http));
    }
    @PostMapping
    public ObjectNode choose(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody CounterTransactionProfileService.ProfileChoice request) {
        return profiles.choose(sessionId,request,actors.requireActor(http));
    }
}
