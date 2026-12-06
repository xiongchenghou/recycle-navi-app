package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterStoredFrontDocumentService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

/**
 * 「OCR へ渡す」を押す前に、iPad で証明書を読ませるか・そのまま確認かを予告する（裁定349〔仮番〕・大王 2026-12-06）。
 * 受付を作る前なので受付の持ち主は無い。読むだけで何も書かない。
 */
@RestController
@RequestMapping("/counter/handoff-preview")
@RequireRole({"ADMIN","OPERATOR"})
@RequiredArgsConstructor
public class CounterHandoffPreviewController {
    private final CounterStoredFrontDocumentService documents;

    @GetMapping
    public ObjectNode preview(@RequestParam(required = false) Long customerId,
                              @RequestParam(defaultValue = "false") boolean testMode) {
        return documents.preview(customerId, testMode);
    }
}
