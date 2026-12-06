package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterPrintSettingsService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 受付端末の画面「印刷の時機」（V230 仮番・大王 2026-11-24）。見るのは全員、変えるのは ADMIN だけ。
 */
@RestController
@RequestMapping("/counter-print-settings")
@RequiredArgsConstructor
public class CounterPrintSettingsController {

    private final CounterPrintSettingsService settings;
    private final CurrentActorService actors;

    public record TriggerIn(String printTrigger) {}

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping
    public CounterPrintSettingsService.State state() {
        return settings.state();
    }

    @RequireRole("ADMIN")
    @PutMapping
    public CounterPrintSettingsService.State update(@RequestBody TriggerIn in, HttpServletRequest http) {
        return settings.update(in == null ? null : in.printTrigger(), actors.requireAdmin(http).loginCode());
    }
}
