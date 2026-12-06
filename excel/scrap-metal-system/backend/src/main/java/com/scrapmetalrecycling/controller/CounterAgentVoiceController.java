package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterVoiceCueService;
import com.scrapmetalrecycling.service.CounterVoiceSetService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

/**
 * 受付 OCR 端末が「どの句を黙るか」を聞く口（設備資格 {@code X-Counter-Key}・大王 2026-10-19）。
 * 返すのは切った句の名前と、いま選ばれている声の人（案内・スロット日本語・スロット英語）だけ。別クラスにした理由は {@link CounterAgentScreenController} と同じ。
 */
@Slf4j
@RestController
@RequestMapping("/counter-agent")
@RequiredArgsConstructor
public class CounterAgentVoiceController {

    private final CounterDeviceService devices;
    private final CounterVoiceCueService cues;
    private final CounterVoiceSetService voices;

    /** 旧端末は disabled だけ読む（足した欄は無視される） */
    public record VoiceCuesOut(List<String> disabled, String guideVoice, String slotVoice, String slotVoiceEn, List<String> credits) { }

    @GetMapping("/voice-cues")
    public VoiceCuesOut voiceCues(HttpServletRequest http) {
        devices.verify(http.getHeader("X-Counter-Key")).orElseThrow(() -> {
            log.warn("counter voice cues rejected: invalid or revoked device credential");
            return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です");
        });
        CounterVoiceSetService.AgentOut set = voices.forAgent();
        return new VoiceCuesOut(cues.forAgent().disabled(), set.guideVoice(), set.slotVoice(), set.slotVoiceEn(), set.credits());
    }
}
