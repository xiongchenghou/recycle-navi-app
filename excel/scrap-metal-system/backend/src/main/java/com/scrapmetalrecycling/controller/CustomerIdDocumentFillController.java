package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentFillService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * E「証件補全老档」（大王 2026-10-10）。空欄は直接補全、食い違う欄は左右に並べて勾選。
 * 🔴 客の同意（customerConsent）が無ければ 400。値は証件セットから後端が読む。詳細は {@link CustomerIdDocumentFillService}。
 */
@RestController
@RequestMapping("/customers/{customerId}/id-document")
@RequiredArgsConstructor
public class CustomerIdDocumentFillController {
    private final CustomerIdDocumentFillService fillService;
    private final CurrentActorService actors;

    /** 逐欄の「今の値／証件の読み／状態」。読み取り専用。 */
    @GetMapping("/fill-preview")
    @RequireRole({"ADMIN", "OPERATOR"})
    public List<CustomerIdDocumentFillService.FieldView> fillPreview(@PathVariable Long customerId) {
        return fillService.preview(customerId);
    }

    /** 書き込み。客の同意が無ければ 400。マイナンバーカードの番号は拒否。 */
    @PostMapping("/fill")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CustomerDTO fill(@PathVariable Long customerId,
                            @RequestBody CustomerIdDocumentFillService.FillRequest body,
                            HttpServletRequest request) {
        return fillService.fill(customerId, body, actors.requireActor(request));
    }
}
