package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterDocumentCustomerChoiceService;
import com.scrapmetalrecycling.service.CounterPartyRegistrationService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;

/** JWT-only PC choice; never exposed through the shared counter-device namespace. */
@RestController
@RequestMapping("/counter/sessions/{sessionId}/document-customer-choice")
@RequiredArgsConstructor
public class CounterDocumentCustomerChoiceController {
    private final CounterDocumentCustomerChoiceService choices;
    private final CounterPartyRegistrationService registration;
    private final CurrentActorService actors;
    private final ObjectMapper json;
    @RequireRole({"ADMIN","OPERATOR"})
    @GetMapping
    public CounterDocumentCustomerChoiceService.Context context(HttpServletRequest http,@PathVariable UUID sessionId,@RequestParam String pcTabKey) {
        return choices.context(sessionId,pcTabKey,actors.requireActor(http));
    }
    @RequireRole({"ADMIN","OPERATOR"})
    @PostMapping
    public CounterDocumentCustomerChoiceService.Context choose(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody ObjectNode body) {
        if(!body.has("expectedPcCustomerId") || !(body.get("expectedPcCustomerId").isNull()
                || body.get("expectedPcCustomerId").isIntegralNumber() && body.get("expectedPcCustomerId").canConvertToLong())
                || !body.path("intakeId").isIntegralNumber() || !body.path("intakeId").canConvertToLong()
                || !body.path("chosenCustomerId").isIntegralNumber() || !body.path("chosenCustomerId").canConvertToLong()
                || !body.path("pcTabKey").isTextual() || !body.path("intakeSha256").isTextual())
            throw new IllegalArgumentException("現在のPC指定を空の場合も明示し、受付と証明書を指定してください");
        return choices.choose(sessionId,json.convertValue(body,CounterDocumentCustomerChoiceService.Choice.class),actors.requireActor(http));
    }
    /**
     * 🔴 客が OCR で「法人」を選んで会社を待っている受付へ、PC が会社を指定する（2026-10-10 P0・死路の出口）。
     * 会社がまだ無い受付だけ。判定は {@link CounterPartyRegistrationService#assignPcCompany}。
     */
    @RequireRole({"ADMIN","OPERATOR"})
    @PostMapping("/pc-company")
    public CounterPartyRegistrationService.State assignPcCompany(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody ObjectNode body) {
        if(!body.path("pcTabKey").isTextual() || !body.path("customerId").isIntegralNumber() || !body.path("customerId").canConvertToLong())
            throw new IllegalArgumentException("受付の開単タブと会社を指定してください");
        // 出どころは「受付が会社待ちのとき PC が新しい会社を自動建档した」だけ受け付ける（それ以外は従来の手選び）
        String source = CounterPartyRegistrationService.SOURCE_AUTO_CREATED.equals(body.path("source").asText(null))
                ? CounterPartyRegistrationService.SOURCE_AUTO_CREATED : null;
        return registration.assignPcCompany(sessionId,body.path("pcTabKey").asText(),body.path("customerId").asLong(),
                actors.requireActor(http).name(), source);
    }
    /**
     * 🔴 会社待ちの受付で、PC の顧客欄に手で入った会社名から会社を自動で決める（大王 2026-10-10）。
     * 同じ会社（同名・同じ登録番号の法人）が在れば指定、無ければ NONE（PC が通常の顧客作成で作って AUTO_CREATED で指定）。冪等。
     */
    @RequireRole({"ADMIN","OPERATOR"})
    @PostMapping("/pc-company/auto")
    public CounterPartyRegistrationService.AutoAssignResult autoAssignPcCompany(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody ObjectNode body) {
        if(!body.path("pcTabKey").isTextual() || !body.path("name").isTextual())
            throw new IllegalArgumentException("受付の開単タブと会社名を指定してください");
        return registration.autoAssignPcCompany(sessionId,body.path("pcTabKey").asText(),body.path("name").asText(),
                body.path("invoiceRegistration").asText(null), actors.requireActor(http).name());
    }
    /** 「別の人」: 車号＋姓の自動認定を取り消して選択頁へ戻す（PC の操作員だけ・JWT）。署名・受け取り前のみ。 */
    @RequireRole({"ADMIN","OPERATOR"})
    @PostMapping("/undo-auto-recognition")
    public CounterDocumentCustomerChoiceService.UndoResult undoAutoRecognition(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody ObjectNode body) {
        if(!body.path("intakeId").isIntegralNumber() || !body.path("intakeId").canConvertToLong()
                || !body.path("expectedCustomerId").isIntegralNumber() || !body.path("expectedCustomerId").canConvertToLong()
                || !body.path("pcTabKey").isTextual() || !body.path("intakeSha256").isTextual())
            throw new IllegalArgumentException("受付・証明書・認定されたお客様を指定してください");
        return choices.undoAutoRecognition(sessionId,json.convertValue(body,CounterDocumentCustomerChoiceService.Undo.class),actors.requireActor(http));
    }
}
