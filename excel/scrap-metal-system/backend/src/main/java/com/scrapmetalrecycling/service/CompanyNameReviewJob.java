package com.scrapmetalrecycling.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 社名点検を 8 秒に 1 歩ずつ進める（草稿「每 8 秒 1 次」）。既定は止めてある
 * （{@code app.company-lookup.batch.enabled=false}）—— 国税庁への申請の利用量（1 日数件）を超えるので、
 * 大王が申請書を見てから開ける（BOARD #61「申请书大王看」）。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class CompanyNameReviewJob {

    private final CompanyNameReviewService service;

    @Scheduled(fixedDelayString = "${app.company-lookup.batch.delay-ms:8000}",
            initialDelayString = "${app.company-lookup.batch.initial-delay-ms:60000}")
    public void tick() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("会社しらべの点検")) return;
        if (!service.isEnabled()) return;
        try {
            CompanyNameReviewService.StepOutcome o = service.step();
            if (o == CompanyNameReviewService.StepOutcome.CHECKED) log.debug("社名点検: 1 社");
        } catch (RuntimeException e) {
            // ここで死ぬと次の tick が来ない形にはならない（fixedDelay は続く）が、理由は残す。本文は残さない
            log.warn("社名点検の 1 歩が失敗 type={}", e.getClass().getSimpleName());
        }
    }
}
