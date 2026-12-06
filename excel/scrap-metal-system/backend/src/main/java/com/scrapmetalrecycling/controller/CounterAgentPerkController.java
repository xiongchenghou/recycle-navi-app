package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterPerkChoiceService;
import com.scrapmetalrecycling.service.CounterPerkService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;

/**
 * 受付 OCR 端末の特典の口（設備資格 {@code X-Counter-Key}・大王 2026-10-25）。
 * 盆に並べる品（写真は data URL で同梱 —— 端末は {@code <img src>} に鍵を付けられない）と、客が選んだものの写し戻し。
 * 写し戻しは<b>この端末の受付だけ</b>（{@link CounterPerkChoiceService#customerChoice}）。
 */
@Slf4j
@RestController
@RequestMapping("/counter-agent")
@RequiredArgsConstructor
public class CounterAgentPerkController {

    private final CounterDeviceService devices;
    private final CounterPerkService perks;
    private final CounterPerkChoiceService choices;

    /** {@code choice} = 品の id（文字列）／OMAKASE／DECLINED／null（時間切れ） */
    public record ChoiceIn(UUID sessionId, String choice) {}

    @GetMapping("/perks")
    public CounterPerkService.Tray tray(HttpServletRequest http) {
        requireDevice(http);
        return perks.tray();
    }

    @PostMapping("/perk-choice")
    public ResponseEntity<Void> choice(@RequestBody ChoiceIn in, HttpServletRequest http) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        if (in == null || in.sessionId() == null) throw new IllegalArgumentException("受付が指定されていません");
        choices.customerChoice(in.sessionId(), device.id(), in.choice());
        return ResponseEntity.noContent().build();
    }

    private CounterDeviceService.VerifiedDevice requireDevice(HttpServletRequest http) {
        return devices.verify(http.getHeader("X-Counter-Key")).orElseThrow(() -> {
            log.warn("counter perk rejected: invalid or revoked device credential");
            return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です");
        });
    }
}
