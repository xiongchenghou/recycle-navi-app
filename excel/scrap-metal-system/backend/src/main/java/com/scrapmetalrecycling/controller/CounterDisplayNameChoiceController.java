package com.scrapmetalrecycling.controller;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterSeparateVisitorService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;
@RestController
@RequiredArgsConstructor
@RequestMapping("/counter/sessions/{sessionId}/display-name-choice")
public class CounterDisplayNameChoiceController {
    private final CounterSeparateVisitorService visitors;
    private final CurrentActorService actors;
    @PostMapping @RequireRole({"ADMIN","OPERATOR"})
    public ObjectNode choose(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody CounterSeparateVisitorService.NameChoice request) {
        return visitors.chooseName(sessionId,request,actors.requireActor(http));
    }
    /** 裁定 96 の「A に戻す」「B に替える」 */
    @PostMapping("/account-swap") @RequireRole({"ADMIN","OPERATOR"})
    public ObjectNode swap(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody CounterSeparateVisitorService.AccountSwap request) {
        return visitors.swapAccount(sessionId,request,actors.requireActor(http));
    }
}
