package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PriceNotifyConsentService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

/**
 * 価格のお知らせ（SMS）の同意を PC の客の詳細から（裁定 306〔仮番〕第③便・D 稿 G7KHP25dkcCgZVZS3tAokd）。
 *
 * <p>店員にできるのは<b>止める</b>・<b>次回 iPad でもう一度聞く</b>・その取り消しだけ。ON にする口は無い
 * （同意は客本人が iPad で押したときだけ）。「誰が」は {@link CurrentActorService#requireActor} —— 書けないなら操作させない。</p>
 */
@RestController
@RequestMapping("/customers/{customerId}/price-notify")
@RequireRole({"ADMIN", "OPERATOR"})
public class PriceNotifyController {

    private final PriceNotifyConsentService consents;
    private final CurrentActorService actors;

    public PriceNotifyController(PriceNotifyConsentService consents, CurrentActorService actors) {
        this.consents = consents;
        this.actors = actors;
    }

    public record StopRequest(String reason) {}

    @GetMapping
    public PriceNotifyConsentService.CustomerConsent get(@PathVariable Long customerId) {
        return consents.forCustomer(customerId);
    }

    /** 止める（受け取っている客だけ・理由は任意の 3 択） */
    @PostMapping("/stop")
    public PriceNotifyConsentService.CustomerConsent stop(@PathVariable Long customerId,
                                                          @RequestBody(required = false) StopRequest body,
                                                          HttpServletRequest req) {
        return consents.stop(customerId, actors.requireActor(req).name(), body == null ? null : body.reason());
    }

    /** 次回 iPad でもう一度聞く（止まっている客だけ・同意ではない） */
    @PostMapping("/reask")
    public PriceNotifyConsentService.CustomerConsent reask(@PathVariable Long customerId, HttpServletRequest req) {
        return consents.reask(customerId, actors.requireActor(req).name());
    }

    /** 「もう一度聞く」の取り消し */
    @PostMapping("/reask-cancel")
    public PriceNotifyConsentService.CustomerConsent cancelReask(@PathVariable Long customerId, HttpServletRequest req) {
        return consents.cancelReask(customerId, actors.requireActor(req).name());
    }
}
