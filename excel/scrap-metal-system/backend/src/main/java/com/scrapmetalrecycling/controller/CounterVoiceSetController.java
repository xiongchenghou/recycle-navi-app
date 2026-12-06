package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterVoiceSetService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 会社設定 →「OCR・受付」→ 声の人（案内・スロット日本語・スロット英語）。
 * 見るのは操作員も可・変えるのは管理者だけ（{@link CounterVoiceCueController} と同じ）。
 */
@RestController
@RequestMapping("/counter/voice-set")
@RequiredArgsConstructor
public class CounterVoiceSetController {

    private final CounterVoiceSetService voices;
    private final CurrentActorService actors;

    @GetMapping
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterVoiceSetService.StateOut state() {
        return voices.state();
    }

    @GetMapping("/options")
    @RequireRole({"ADMIN", "OPERATOR"})
    public List<CounterVoiceSetService.OptionOut> options() {
        return voices.options();
    }

    @PutMapping
    @RequireRole("ADMIN")
    public CounterVoiceSetService.StateOut change(@RequestBody CounterVoiceSetService.ChangeIn body, HttpServletRequest http) {
        // @RequireRole は JWT に焼いた役割の写ししか見ない。降格された管理者を今の DB で止める
        CurrentActor admin = actors.requireAdmin(http);
        return voices.change(body, admin.loginCode());
    }
}
