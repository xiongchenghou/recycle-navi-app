package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterSplitRelayService;
import com.scrapmetalrecycling.service.CounterSplitReturnService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.FieldSlipPrintMarker;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

/** 拆単 B2-3 の PC の口（同じ方の判定・署名し直しのための受付の開き直し）。担当者か管理者だけ（サービス側で確かめる） */
@RestController
@RequestMapping("/counter")
@RequireRole({"ADMIN", "OPERATOR"})
@Slf4j
@RequiredArgsConstructor
public class CounterSplitController {
    private final CounterSplitRelayService relay;
    private final CurrentActorService actors;
    private final CounterSplitReturnService splitReturn;
    private final FieldSlipPrintMarker fieldSlipPrintMarker;

    @GetMapping("/sessions/{sessionId}/split-same-person")
    public CounterSplitRelayService.SamePerson samePerson(HttpServletRequest http, @PathVariable UUID sessionId, @RequestParam UUID other) {
        return relay.samePerson(sessionId, other, actors.requireActor(http));
    }

    @PostMapping("/sessions/{sessionId}/split-resign")
    public ResponseEntity<Void> resign(HttpServletRequest http, @PathVariable UUID sessionId, @RequestBody ResignRequest body) {
        relay.reopenForResign(sessionId, body.cancelSessionId(), body.kind(), actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    /** 拆単を元へ戻す: 元の受付を開き直し、保存した枚を作廃する。同じ取引なので、どちらかが断られたら何も動かない */
    @PostMapping("/sessions/{sessionId}/split-return-void")
    public ResponseEntity<Void> reopenAndVoid(HttpServletRequest http, @PathVariable UUID sessionId, @RequestBody ReturnVoidRequest body) {
        if (body.reason() == null || body.reason().isBlank()) throw new IllegalArgumentException("作廃の理由は必須です");
        if (body.voidSlipIds() == null || body.voidSlipIds().isEmpty()) throw new IllegalArgumentException("作廃する伝票を確認してください");
        splitReturn.reopenAndVoid(sessionId, body.cancelSessionId(), body.voidSlipIds(), body.reason().trim(), body.operator(), actors.requireActor(http));
        // 外場の来場から作った伝票なら来場も終わらせる（裁定 145〔仮番〕）。作廃は確定済みなので、何で落ちても返事は変えない
        try {
            fieldSlipPrintMarker.endVoided(body.voidSlipIds(), http);
        } catch (RuntimeException e) {
            // endVoided は 1 枚ずつ記録して握る。ここへ来るのは想定外 —— だから黙らない（監査 08-swallow P2）。
            // 本文は書かない（客の資料が混ざり得る）。外場の来場が終わらず残ったら、この行で伝票を辿れる
            log.warn("split-return-void: field visit not ended slip_ids={} where={}", body.voidSlipIds(),
                    com.scrapmetalrecycling.util.ThrowableWhere.of(e));
        }
        return ResponseEntity.noContent().build();
    }

    public record ResignRequest(UUID cancelSessionId, String kind) {}
    public record ReturnVoidRequest(UUID cancelSessionId, List<Long> voidSlipIds, String reason, String operator) {}
}
