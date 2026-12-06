package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSlotService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;

/**
 * 受付 OCR 端末の明細待ちスロット（設備資格 {@code X-Counter-Key}・大王 2026-10-28）。
 * 抽選は<b>この端末の買取の受付だけ</b>・1 来場 1 回（再送は同じ結果）。来店記録も同じ応答で返す（金額は返さない）。
 */
@Slf4j
@RestController
@RequestMapping("/counter-agent")
@RequiredArgsConstructor
public class CounterAgentSlotController {

    private final CounterDeviceService devices;
    private final CounterSlotService slots;

    public record DrawIn(UUID sessionId) {}

    /** 明細待ち頁を開いた時: スロットを出すか（OFF・販売なら出さない）。抽かない・結果を返さない */
    @PostMapping("/perk-lottery/status")
    public CounterSlotService.StatusOut status(@RequestBody DrawIn in, HttpServletRequest http) {
        return slots.status(sessionOf(in), device(http).id());
    }

    @PostMapping("/perk-lottery/draw")
    public CounterSlotService.DrawOut draw(@RequestBody DrawIn in, HttpServletRequest http) {
        return slots.draw(sessionOf(in), device(http).id());
    }

    private CounterDeviceService.VerifiedDevice device(HttpServletRequest http) {
        return devices.verify(http.getHeader("X-Counter-Key")).orElseThrow(() -> {
            log.warn("counter slot rejected: invalid or revoked device credential");
            return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です");
        });
    }

    private static UUID sessionOf(DrawIn in) {
        if (in == null || in.sessionId() == null) throw new IllegalArgumentException("受付が指定されていません");
        return in.sessionId();
    }
}
