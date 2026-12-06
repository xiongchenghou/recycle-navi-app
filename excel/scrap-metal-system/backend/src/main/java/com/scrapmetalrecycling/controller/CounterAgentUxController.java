package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterUxEventService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * 受付 OCR 端末が使用統計の事象を束で送る口（設備資格 {@code X-Counter-Key}・大王 2026-10-18）。
 * 別クラスにした理由は {@link CounterAgentScreenController} と同じ（CounterAgentController は他窓が毎日触る）。
 */
@Slf4j
@RestController
@RequestMapping("/counter-agent")
@RequiredArgsConstructor
public class CounterAgentUxController {

    private final CounterDeviceService devices;
    private final CounterUxEventService events;

    @PostMapping("/ux-events")
    public CounterUxEventService.Accepted append(HttpServletRequest http, @RequestBody CounterUxEventService.BatchIn body) {
        CounterDeviceService.VerifiedDevice device = devices.verify(http.getHeader("X-Counter-Key")).orElseThrow(() -> {
            log.warn("counter ux events rejected: invalid or revoked device credential");
            return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です");
        });
        if (body == null) return new CounterUxEventService.Accepted(0, 0);
        return events.append(device.id(), body.appVersion(), body.events());
    }
}
