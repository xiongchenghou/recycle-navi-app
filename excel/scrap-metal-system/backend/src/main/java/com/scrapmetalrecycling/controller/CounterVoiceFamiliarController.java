package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterVoiceFamiliarService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * OCR の熟練モード（熟客には案内の声を黙る・大王 2026-10-28 草稿 v10・V186）。
 * PC の喇叭（その他の右）は操作員も押せる・熟客一覧は見るのは操作員も可・一括と門槛は管理者だけ。
 */
@RestController
@RequestMapping("/counter/voice-familiar")
@RequiredArgsConstructor
public class CounterVoiceFamiliarController {

    private final CounterVoiceFamiliarService familiar;
    private final CurrentActorService actors;

    @GetMapping("/person")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterVoiceFamiliarService.PersonOut person(@RequestParam(required = false) Long customerId,
                                                        @RequestParam(required = false) Long contactId) {
        return familiar.person(customerId, contactId);
    }

    @PutMapping("/person")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterVoiceFamiliarService.PersonOut setPerson(@RequestBody CounterVoiceFamiliarService.PersonIn body,
                                                           HttpServletRequest http) {
        CurrentActor actor = actors.requireActor(http);
        return familiar.setPerson(body, actor.loginCode());
    }

    /** 渡した後の受付で、証明書で認めない人を今回だけ黙らせる／戻す（大王 2026-11-08）。人には残らない */
    @PutMapping("/session")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterVoiceFamiliarService.SessionOnceOut setSessionOnce(@RequestBody CounterVoiceFamiliarService.SessionOnceIn body) {
        return familiar.setSessionOnce(body);
    }

    @GetMapping("/people")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterVoiceFamiliarService.PeopleOut people(@RequestParam(required = false) String mode,
                                                        @RequestParam(required = false) String q,
                                                        @RequestParam(defaultValue = "0") int page,
                                                        @RequestParam(defaultValue = "50") int size) {
        return familiar.people(mode, q, page, size);
    }

    @PutMapping("/people/bulk")
    @RequireRole("ADMIN")
    public Map<String, Integer> bulk(@RequestBody CounterVoiceFamiliarService.BulkIn body, HttpServletRequest http) {
        // @RequireRole は JWT に焼いた役割の写ししか見ない。降格された管理者を今の DB で止める
        CurrentActor admin = actors.requireAdmin(http);
        return Map.of("changed", familiar.bulk(body, admin.loginCode()));
    }

    @GetMapping("/settings")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterVoiceFamiliarService.Settings settings() {
        return familiar.settings();
    }

    @PutMapping("/settings")
    @RequireRole("ADMIN")
    public CounterVoiceFamiliarService.Settings changeSettings(@RequestBody CounterVoiceFamiliarService.SettingsIn body,
                                                               HttpServletRequest http) {
        CurrentActor admin = actors.requireAdmin(http);
        return familiar.changeSettings(body, admin.loginCode());
    }
}
