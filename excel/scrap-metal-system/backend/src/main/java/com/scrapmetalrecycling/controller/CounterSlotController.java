package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterSlotService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 明細待ちスロットの PC 側（JWT）。草稿合計を送る・この受付の結果・今日まだ渡していない当たり・「渡した」・設定（管理者）。
 * 平板の抽選は {@link CounterAgentSlotController}（端末の資格）。
 */
@RestController
@RequiredArgsConstructor
public class CounterSlotController {

    private final CounterSlotService slots;
    private final CurrentActorService actors;

    public record DraftTotalIn(String pcTabKey, Long totalYen) {}

    /** PC が 1 秒おきに送る録っている途中の合計。抽いた後は {@code accepted:false}（錠・エラーにしない） */
    @PutMapping("/counter/sessions/{sessionId}/draft-total")
    @RequireRole({"ADMIN", "OPERATOR"})
    public Map<String, Boolean> draftTotal(@PathVariable UUID sessionId, @RequestBody DraftTotalIn body, HttpServletRequest http) {
        if (body == null || body.totalYen() == null) throw new IllegalArgumentException("合計がありません");
        boolean accepted = slots.putDraftTotal(sessionId, body.pcTabKey(), body.totalYen(), actors.requireActor(http).name());
        return Map.of("accepted", accepted);
    }

    @GetMapping("/counter/sessions/{sessionId}/perk-lottery")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<CounterSlotService.SessionDraw> sessionDraw(@PathVariable UUID sessionId) {
        CounterSlotService.SessionDraw draw = slots.sessionDraw(sessionId);
        return draw == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(draw);
    }

    @GetMapping("/counter/perk-lottery/pending")
    @RequireRole({"ADMIN", "OPERATOR"})
    public List<CounterSlotService.PendingCue> pending() {
        return slots.pending();
    }

    @PostMapping("/counter/perk-lottery/{drawId}/handed")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterSlotService.SessionDraw handed(@PathVariable long drawId, HttpServletRequest http) {
        return slots.handed(drawId, actors.requireActor(http).name());
    }

    @GetMapping("/company-settings/counter-perk-lottery")
    @RequireRole("ADMIN")
    public CounterSlotService.Settings settings() {
        return slots.settings();
    }

    @PutMapping("/company-settings/counter-perk-lottery")
    @RequireRole("ADMIN")
    public CounterSlotService.Settings change(@RequestBody CounterSlotService.SettingsIn body, HttpServletRequest http) {
        // @RequireRole は JWT に焼いた役割の写ししか見ない。降格された管理者を今の DB で止める
        CurrentActor admin = actors.requireAdmin(http);
        return slots.change(body, admin.loginCode());
    }
}
