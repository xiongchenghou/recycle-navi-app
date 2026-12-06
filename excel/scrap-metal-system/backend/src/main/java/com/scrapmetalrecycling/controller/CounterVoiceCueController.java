package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterVoiceCueService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 会社設定 →「OCR・受付」→ OCR の音声案内（大王 2026-10-19 草稿 v1 承認）。
 * 見るのは操作員も可・変えるのは管理者だけ（大王裁定「只有管理员能改，其他人只能看」）。
 */
@RestController
@RequestMapping("/counter/voice-cues")
@RequiredArgsConstructor
public class CounterVoiceCueController {

    private final CounterVoiceCueService cues;
    private final CurrentActorService actors;

    @GetMapping
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterVoiceCueService.StateOut state() {
        return cues.state();
    }

    @PutMapping
    @RequireRole("ADMIN")
    public CounterVoiceCueService.StateOut change(@RequestBody CounterVoiceCueService.ChangesIn body, HttpServletRequest http) {
        // @RequireRole は JWT に焼いた役割の写ししか見ない。降格された管理者を今の DB で止める
        CurrentActor admin = actors.requireAdmin(http);
        return cues.change(body, admin.loginCode());
    }
}
