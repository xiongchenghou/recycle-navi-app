package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.Map;
import java.util.UUID;

import static org.springframework.http.HttpStatus.*;

/**
 * 秤の自動読取 —— 内場 PC 向け（JWT・2.5 方案 v1・大王 2026-10-24）。
 *
 * <p>画面（「↓」・F9・秤の帯）は D 草稿 v6 を大王が確かめてから作る。この口は先に置いておくだけで、
 * <b>開関（{@code scale_settings}・既定 OFF）が閉じている間は値を返さず、取り入れも {@code DISABLED} で断る</b>。</p>
 */
@RestController
@RequestMapping("/scale")
public class ScaleController {
    private final ScaleReadingHub hub;
    private final ScaleSettingsService settings;
    private final ScaleTakeService takes;
    private final ScaleCommandQueue commands;
    private final CurrentActorService actors;

    public ScaleController(ScaleReadingHub hub, ScaleSettingsService settings, ScaleTakeService takes,
                           ScaleCommandQueue commands, CurrentActorService actors) {
        this.hub = hub;
        this.settings = settings;
        this.takes = takes;
        this.commands = commands;
        this.actors = actors;
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/status")
    public ScaleStatusView.Both status() {
        return ScaleStatusView.both(hub, settings.get());
    }

    public record WaitRequest(String after) {}

    /** 変わるまで待つ（最大 25 秒）。返すのは今の姿そのもの（読数は客の資料を含まない） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/wait")
    public DeferredResult<ResponseEntity<ScaleStatusView.Both>> await(@RequestBody(required = false) WaitRequest body) {
        return hub.await(body == null ? null : body.after(), () -> ScaleStatusView.both(hub, settings.get()));
    }

    /**
     * {@code targetRef}（開単タブ）・{@code targetSlipId}（伝票が在るとき）・{@code targetRow}・{@code targetField}（gross/tare）は任意 —— 入れた先の記録だけ（{@link ScaleTakeService.Target}）。
     * {@code mode}（任意・大秤だけ）: 空＝今までどおり／JUST_LEFT＝直前の安定値（{@code seq} はその値の番号）／
     * UNSTABLE＝揺れの値（{@code value} に画面が見た「一番長く出ていた値」・{@code seq} は不要）。
     */
    public record TakeRequest(String source, Long seq, String targetRef, Long targetSlipId, Integer targetRow, String targetField,
                              String mode, BigDecimal value) {
        public TakeRequest(String source, Long seq, String targetRef, Long targetSlipId, Integer targetRow, String targetField) {
            this(source, seq, targetRef, targetSlipId, targetRow, targetField, null, null);
        }

        ScaleTakeService.Target target() { return ScaleTakeService.Target.of(targetRef, targetSlipId, targetRow, targetField); }
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/take")
    public ScaleTakeService.TakeResult take(HttpServletRequest http, @RequestBody TakeRequest req) {
        ScaleTakeService.Mode mode = mode(req);
        if (mode != ScaleTakeService.Mode.STABLE) {
            // 直前・揺れは大秤だけ（小秤は今までどおり）
            if (!"truck".equals(req.source())) throw new ResponseStatusException(BAD_REQUEST, "mode は大秤（truck）だけです");
            if (mode == ScaleTakeService.Mode.JUST_LEFT && req.seq() == null) throw new ResponseStatusException(BAD_REQUEST, "seq が必要です");
            if (mode == ScaleTakeService.Mode.UNSTABLE && req.value() == null) throw new ResponseStatusException(BAD_REQUEST, "value が必要です");
            CurrentActor a = actors.requireActor(http);
            return takes.takeRecent(mode, req.seq(), req.value(), ScaleTakeService.Channel.PC, a.name(), req.target());
        }
        if (req == null || req.seq() == null || !ScaleReadingHub.SOURCES.contains(req.source())) {
            throw new ResponseStatusException(BAD_REQUEST, "source / seq が必要です");
        }
        CurrentActor a = actors.requireActor(http);
        return takes.take(req.source(), req.seq(), ScaleTakeService.Channel.PC, a.name(), req.target());
    }

    private static ScaleTakeService.Mode mode(TakeRequest req) {
        if (req == null || req.mode() == null || req.mode().isBlank()) return ScaleTakeService.Mode.STABLE;
        try {
            return ScaleTakeService.Mode.valueOf(req.mode());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(BAD_REQUEST, "mode は JUST_LEFT / UNSTABLE だけです");
        }
    }

    public record DiscardRequest(String source, Long seq) {}

    /** 取り入れた値を画面が捨てた（返事を待つ間に行・欄が変わった）—— 「未反映」の印を付け、同じ読数を取り直せるようにする */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/discard")
    public ScaleTakeService.DiscardResult discard(HttpServletRequest http, @RequestBody DiscardRequest req) {
        if (req == null || req.seq() == null || !ScaleReadingHub.SOURCES.contains(req.source())) {
            throw new ResponseStatusException(BAD_REQUEST, "source / seq が必要です");
        }
        CurrentActor a = actors.requireActor(http);
        return takes.discard(req.source(), req.seq(), ScaleTakeService.Channel.PC, a.name());
    }

    public record LinkSlipRequest(String targetRef, Long slipId) {}

    /** 伝票を初めて保存した —— 保存前に取り入れた行へ伝票の番号を書く。画面は返事を待たない（営業を止めない） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/link-slip")
    public Map<String, Integer> linkSlip(@RequestBody LinkSlipRequest req) {
        if (req == null || req.targetRef() == null || req.targetRef().isBlank() || req.targetRef().length() > 64
                || req.slipId() == null || req.slipId() <= 0) {
            throw new ResponseStatusException(BAD_REQUEST, "targetRef / slipId が必要です");
        }
        return Map.of("linked", takes.linkSlip(req.targetRef(), req.slipId()));
    }

    public record CommandRequest(String source, String command) {}

    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/command")
    public ScaleCommandQueue.Command command(HttpServletRequest http, @RequestBody CommandRequest req) {
        if (req == null || !ScaleReadingHub.SOURCES.contains(req.source()) || !ScaleCommandQueue.COMMANDS.contains(req.command())) {
            throw new ResponseStatusException(BAD_REQUEST, "source / command（T・Z）が必要です");
        }
        if (!settings.get().enabled(req.source())) throw new ResponseStatusException(CONFLICT, "DISABLED");
        if (!ScaleReadingHub.connected(hub.current(req.source()), hub.now())) throw new ResponseStatusException(CONFLICT, "OFFLINE");
        CurrentActor a = actors.requireActor(http);
        try {
            return commands.issue(req.source(), req.command(), a.name());
        } catch (ScaleCommandQueue.BusyException e) {
            throw new ResponseStatusException(CONFLICT, "BUSY");
        }
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/command/{id}")
    public ScaleCommandQueue.Command commandStatus(@PathVariable UUID id) {
        return commands.status(id).orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "命令が見つかりません"));
    }

    /** null の項目は変えない。単位（kg）は 0 より大きく 1000 以下・小数 1 桁まで */
    public record SettingsRequest(Boolean smallEnabled, Boolean truckEnabled, BigDecimal smallStep, BigDecimal truckStep) {}

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/settings")
    public ScaleSettingsService.Settings getSettings() {
        return settings.get();
    }

    /** 開関・単位の切替は ADMIN だけ（方案 §1-2） */
    @RequireRole({"ADMIN"})
    @PutMapping("/settings")
    public ScaleSettingsService.Settings putSettings(HttpServletRequest http, @RequestBody SettingsRequest req) {
        if (req == null || (req.smallEnabled() == null && req.truckEnabled() == null
                && req.smallStep() == null && req.truckStep() == null)) {
            throw new ResponseStatusException(BAD_REQUEST, "変える項目がありません");
        }
        if ((req.smallStep() != null && !ScaleSettingsService.validStep(req.smallStep()))
                || (req.truckStep() != null && !ScaleSettingsService.validStep(req.truckStep()))) {
            throw new ResponseStatusException(BAD_REQUEST, "単位は 0 より大きく 1000 以下・小数 1 桁までです");
        }
        CurrentActor a = actors.requireActor(http);
        return settings.update(req.smallEnabled(), req.truckEnabled(), req.smallStep(), req.truckStep(), a.name());
    }
}
