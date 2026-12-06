package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterQuickVisitService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;

/** 操作員だけが記録する本日の核验。設備資格では利用できない。 */
@RestController
@RequestMapping("/counter")
@RequiredArgsConstructor
public class CounterVisitVerificationController {
    private final JdbcTemplate jdbc;
    private final CurrentActorService actors;
    public record Recorded(UUID id) {}
    public record RequirementsRequest(Long customerId, java.util.List<CounterQuickVisitService.AssessmentLine> verificationItems) {}
    public record Requirements(String status,boolean theftApplicable,boolean antiqueApplicable) {}
    @PostMapping("/quick-requirements")
    @RequireRole({"ADMIN","OPERATOR"})
    @Transactional(readOnly=true)
    public Requirements requirements(HttpServletRequest http,@RequestBody RequirementsRequest body) {
        actors.requireActor(http);
        CounterQuickVisitService visit=new CounterQuickVisitService(jdbc);
        visit.company(body.customerId());
        var a=visit.assess(body.verificationItems());
        return new Requirements(!a.known()?"PENDING":a.required()?"REQUIRED":"NOT_REQUIRED",a.theft(),a.antique());
    }
    @PostMapping("/visit-verifications")
    @RequireRole({"ADMIN","OPERATOR"})
    @Transactional
    public Recorded record(HttpServletRequest http,@RequestBody CounterQuickVisitService.VerificationRequest body) {
        return new Recorded(new CounterQuickVisitService(jdbc).record(body,actors.requireActor(http)));
    }
}
