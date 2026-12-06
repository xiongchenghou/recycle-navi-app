package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.mapper.CounterUxEventRepository;
import com.scrapmetalrecycling.service.CounterUxEventService;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.List;

/** OCR 平板の使用統計の看板（ADMIN だけ・大王 2026-10-18）。数字だけを返し、客の資料は持たない */
@RestController
@RequestMapping("/counter/ux-stats")
@RequiredArgsConstructor
public class CounterUxStatsController {

    private final CounterUxEventService events;

    @GetMapping
    @RequireRole("ADMIN")
    public CounterUxEventService.StatsOut stats(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(defaultValue = "false") boolean includeTest) {
        return events.stats(from, to, includeTest);
    }

    @GetMapping("/versions")
    @RequireRole("ADMIN")
    public List<CounterUxEventRepository.VersionSeen> versions() {
        return events.versions();
    }
}
