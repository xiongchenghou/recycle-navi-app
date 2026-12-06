package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.PaymentMethodReminderDTO;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PaymentMethodReminderService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/customers")
@RequiredArgsConstructor
public class PaymentMethodReminderController {
    private final PaymentMethodReminderService reminders;
    private final CurrentActorService actors;

    @GetMapping("/{id}/payment-method-reminder")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<PaymentMethodReminderDTO> get(@PathVariable long id, @RequestParam String slipType,
                                                       HttpServletRequest request) {
        var actor = actors.resolve(request).orElseThrow(() -> new ForbiddenOperationException("有効な操作員を確認できません"));
        if (!("ADMIN".equals(actor.role()) || "OPERATOR".equals(actor.role()))) {
            throw new ForbiddenOperationException("この情報を参照する権限がありません");
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(reminders.read(id, slipType));
    }
}
