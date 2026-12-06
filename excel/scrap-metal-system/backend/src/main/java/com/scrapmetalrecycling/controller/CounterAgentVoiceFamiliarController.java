package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterVoiceFamiliarService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * 熟練モードの改版の保護（V186・設備資格 {@code X-Counter-Key}）: この受付の人がその頁の案内を聞き終えた。
 * 人は受付の display から取る（端末が送る人を信じない）・自分の端末の受付だけ。客の資料は受け取らない。
 */
@Slf4j
@RestController
@RequestMapping("/counter-agent/voice-familiar")
@RequiredArgsConstructor
public class CounterAgentVoiceFamiliarController {

    private final CounterDeviceService devices;
    private final CounterVoiceFamiliarService familiar;

    @PostMapping("/page-seen")
    public ResponseEntity<Void> pageSeen(HttpServletRequest http, @RequestBody CounterVoiceFamiliarService.PageSeenIn body) {
        CounterDeviceService.VerifiedDevice device = devices.verify(http.getHeader("X-Counter-Key")).orElseThrow(() -> {
            log.warn("counter voice page-seen rejected: invalid or revoked device credential");
            return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です");
        });
        familiar.pageSeen(device.id(), body);
        return ResponseEntity.noContent().build();
    }

    /**
     * 客が右上の札で声を切った／戻した（大王 2026-11-24）。自分の端末の受付だけ。人は受付から取る（端末が送る人を信じない）。
     * 返すのは向きと「人に記録したか」だけ（客の資料は返さない）。
     */
    @PostMapping("/customer")
    public CounterVoiceFamiliarService.CustomerToggleOut customer(HttpServletRequest http,
                                                                  @RequestBody CounterVoiceFamiliarService.CustomerToggleIn body) {
        CounterDeviceService.VerifiedDevice device = devices.verify(http.getHeader("X-Counter-Key")).orElseThrow(() -> {
            log.warn("counter voice customer toggle rejected: invalid or revoked device credential");
            return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です");
        });
        return familiar.customerToggle(device.id(), body);
    }
}
