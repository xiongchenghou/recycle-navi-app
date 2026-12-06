package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.SharedWorkPresenceService;
import com.scrapmetalrecycling.service.SharedWorkPresenceService.PresenceReply;
import com.scrapmetalrecycling.service.SharedWorkPresenceService.PresenceRequest;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.web.bind.annotation.*;

/**
 * 行の「いま触っている」札（11-09 外場 ② 同時編集）。版・柵・作業の番号を動かさない（{@link SharedWorkPresenceService}）。
 * 職員（PC）は JWT、外場端末は {@code X-Field-Key}。2 つの資格を共有させない（入口を分ける）。
 */
@ConditionalOnProperty(prefix = "app.field", name = "enabled", havingValue = "true")
@RestController
public class SharedWorkPresenceController {
    private final SharedWorkPresenceService presence;
    private final CurrentActorService actors;

    public SharedWorkPresenceController(SharedWorkPresenceService presence, CurrentActorService actors) {
        this.presence = presence;
        this.actors = actors;
    }

    @PostMapping("/shared-work/presence")
    @RequireRole({"ADMIN", "OPERATOR"})
    public PresenceReply staff(@RequestBody PresenceRequest body, HttpServletRequest req) {
        return presence.staff(actors.requireActor(req), body);
    }

    @PostMapping("/field-agent/shared-work/presence")
    public PresenceReply field(@RequestHeader("X-Field-Key") String key, @RequestBody PresenceRequest body) {
        return presence.field(key, body);
    }
}
