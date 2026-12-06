package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterScreenService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * 受付 OCR 端末が自分の画面の束を送る口（設備資格 {@code X-Counter-Key}）。
 * 別クラスにした理由は {@link CounterAgentPostalController} と同じ（CounterAgentController は他窓が毎日触る）。
 */
@Slf4j
@RestController
@RequestMapping("/counter-agent")
@RequiredArgsConstructor
public class CounterAgentScreenController {

    private final CounterDeviceService devices;
    private final CounterScreenService screens;

    /** 束を受け取る。答えの record=false は「送るのをやめよ」。録画を止めた・容量の上限でも生中継は続くので今は常に true */
    @PostMapping("/screen")
    public CounterScreenService.AgentDirective screen(HttpServletRequest http, @RequestBody CounterScreenService.ChunkIn body) {
        CounterDeviceService.VerifiedDevice device = verify(http);
        return screens.append(device.id(), device.deviceName(), body);
    }

    /** 録り始める前・止まっている間に端末が聞く。束を持たないので軽い */
    @GetMapping("/screen/config")
    public CounterScreenService.AgentDirective config(HttpServletRequest http) {
        verify(http);
        return screens.directive();
    }

    private CounterDeviceService.VerifiedDevice verify(HttpServletRequest http) {
        return devices.verify(http.getHeader("X-Counter-Key")).orElseThrow(() -> {
            log.warn("counter screen rejected: invalid or revoked device credential");
            return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です");
        });
    }
}
