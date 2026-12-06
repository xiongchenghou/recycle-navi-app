package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CustomerContactDTO;
import com.scrapmetalrecycling.dto.CustomerContactUpsertRequest;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerContactService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/customers/{customerId}/contacts")
@RequireRole({"ADMIN", "OPERATOR"})
@RequiredArgsConstructor
public class CustomerContactController {
    private final CustomerContactService contacts;
    private final CurrentActorService actors;

    @GetMapping
    public ResponseEntity<List<CustomerContactDTO>> list(@PathVariable long customerId, HttpServletRequest request) {
        var actor = actors.requireActor(request);
        if (!actor.isAdmin() && !"OPERATOR".equals(actor.role())) {
            throw new ForbiddenOperationException("担当者の資料は有効な ADMIN・OPERATOR のみ閲覧できます");
        }
        return ResponseEntity.ok(contacts.list(customerId));
    }

    @PostMapping
    public ResponseEntity<CustomerContactDTO> create(@PathVariable long customerId,
                                                      @RequestBody CustomerContactUpsertRequest body,
                                                      HttpServletRequest request) {
        return ResponseEntity.ok(contacts.create(customerId, body, actors.requireActor(request)));
    }

    @PostMapping("/ocr-confirm")
    public ResponseEntity<CustomerContactDTO> confirmBusinessCard(
            @PathVariable long customerId, @RequestBody OcrConfirmRequest body,
            HttpServletRequest request) {
        return ResponseEntity.ok(contacts.confirmBusinessCard(customerId, body.side(),
                // ⚠️ 名刺 OCR は氏名と電話しか持たない。フリガナ・生年月日は名刺の項目ではないので渡さない
                new CustomerContactUpsertRequest(body.name(), body.phone(), null, null, body.primary()),
                actors.requireActor(request)));
    }

    @PutMapping("/{contactId}")
    public ResponseEntity<CustomerContactDTO> update(@PathVariable long customerId,
                                                      @PathVariable long contactId,
                                                      @RequestBody CustomerContactUpsertRequest body,
                                                      // 空にして保存したフリガナ・生年月日（例 ?clear=furigana,birthDate）。
                                                      // 名指しが無ければ従来どおり「送られない項目は今の値を保つ」
                                                      @RequestParam(required = false) java.util.Set<String> clear,
                                                      HttpServletRequest request) {
        return ResponseEntity.ok(contacts.update(customerId, contactId, body, clear, actors.requireActor(request)));
    }

    @DeleteMapping("/{contactId}")
    public ResponseEntity<Void> delete(@PathVariable long customerId, @PathVariable long contactId,
                                       HttpServletRequest request) {
        contacts.delete(customerId, contactId, actors.requireActor(request));
        return ResponseEntity.noContent().build();
    }

    /** 「不再来了，收起」（hidden=true）と戻す（false）。全ての操作員が押せる・誰が何時かは監査に残る（大王 2026-10-31） */
    @PutMapping("/{contactId}/hidden")
    public ResponseEntity<CustomerContactDTO> setHidden(@PathVariable long customerId, @PathVariable long contactId,
                                                         @RequestBody HiddenRequest body, HttpServletRequest request) {
        return ResponseEntity.ok(contacts.setHidden(customerId, contactId, body != null && body.hidden(),
                actors.requireActor(request)));
    }

    /** 重複の合併。{contactId} が残る方・body.sourceId が吸収される方（司機管理 V12 の Merge 画板） */
    @PostMapping("/{contactId}/merge")
    public ResponseEntity<CustomerContactDTO> merge(@PathVariable long customerId, @PathVariable long contactId,
                                                     @RequestBody CustomerContactService.MergeRequest body,
                                                     HttpServletRequest request) {
        return ResponseEntity.ok(contacts.merge(customerId, contactId, body, actors.requireActor(request)));
    }

    public record OcrConfirmRequest(String side, String name, String phone, Boolean primary) {}
    public record HiddenRequest(boolean hidden) {}
}
