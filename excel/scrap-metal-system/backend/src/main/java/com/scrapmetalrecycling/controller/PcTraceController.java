package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PcTraceService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/**
 * 事務所 PC の開単の軌跡（大王 2026-10-22）。送るのはログイン中の誰でも、読むのと設定を変えるのは ADMIN だけ。
 * 🔴 軌跡は客の資料を原样で持つので、読み出しの端点には必ず {@code @RequireRole("ADMIN")}。
 */
@RestController
@RequestMapping("/pc-trace")
@RequiredArgsConstructor
public class PcTraceController {

    private final PcTraceService traces;
    private final CurrentActorService actors;

    /** 記録を送る。操作員は JWT から引き直す（body の名乗りは受け取らない） */
    @PostMapping("/events")
    public PcTraceService.Accepted append(HttpServletRequest http, @RequestBody PcTraceService.BatchIn body) {
        CurrentActor actor = actors.requireActor(http);
        if (body == null) return new PcTraceService.Accepted(0, 0);
        return traces.append(actor, body.appVersion(), body.browserId(), body.events());
    }

    /** 前端が「記録が開いているか」を知るための読み出し（誰でも） */
    @GetMapping("/settings")
    public PcTraceService.SettingsOut settings() {
        return traces.settings();
    }

    @PutMapping("/settings")
    @RequireRole("ADMIN")
    public PcTraceService.SettingsOut updateSettings(HttpServletRequest http,
                                                     @RequestBody PcTraceService.SettingsIn body) {
        return traces.updateSettings(actors.requireAdmin(http), body);
    }

    @GetMapping("/traces/{traceId}")
    @RequireRole("ADMIN")
    public List<PcTraceService.EventOut> trace(@PathVariable UUID traceId) {
        return traces.trace(traceId);
    }
}
