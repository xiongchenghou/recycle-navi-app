package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.UiPrefsService;
import com.scrapmetalrecycling.util.JstBusinessDate;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 操作員ごとの画面の好み（商品選択の外観・取引履歴の列順など）。🔴 <b>本人の分だけ</b>: 対象の操作員は
 * ログイン中の人から取り、パスにも body にも operatorId を受けない（他人の好みを読み書きできない）。
 * 受ける key は白名単（{@code UiPrefsService.ALLOWED_KEYS}）。
 */
@RestController
@RequestMapping("/ui-prefs")
@RequireRole({"ADMIN", "OPERATOR"})
@RequiredArgsConstructor
public class UiPrefsController {

    private final CurrentActorService actors;
    private final UiPrefsService service;

    /** 値があれば 200 {key,value,updatedAt}、無ければ 204 */
    @GetMapping("/{key}")
    public ResponseEntity<Map<String, Object>> get(@PathVariable String key, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        return service.get(actor.operatorId(), key)
                .map(p -> {
                    Map<String, Object> body = new LinkedHashMap<>();
                    body.put("key", p.key());
                    body.put("value", p.value());
                    body.put("updatedAt", wire(p.updatedAt()));
                    return ResponseEntity.ok(body);
                })
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    /** 後に書いたものが勝つ。body は {@code {value: {...}}}（value は JSON object・16KB まで） */
    @PutMapping("/{key}")
    public ResponseEntity<Map<String, Object>> put(@PathVariable String key,
                                                   @RequestBody Map<String, Object> body,
                                                   HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        java.time.LocalDateTime at = service.put(actor.operatorId(), key, body == null ? null : body.get("value"));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("updatedAt", wire(at));
        return ResponseEntity.ok(out);
    }

    @DeleteMapping("/{key}")
    public ResponseEntity<Void> delete(@PathVariable String key, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        service.delete(actor.operatorId(), key);
        return ResponseEntity.noContent().build();
    }

    private static String wire(java.time.LocalDateTime t) {
        return t.atZone(JstBusinessDate.ZONE).format(JstBusinessDate.WIRE_DATE_TIME);
    }
}
