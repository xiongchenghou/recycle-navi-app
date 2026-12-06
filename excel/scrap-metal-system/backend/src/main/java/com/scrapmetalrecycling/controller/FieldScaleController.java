package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

/**
 * 秤の自動読取 —— 外場 DT3 向け（{@code X-Field-Key}・{@link ScaleController} と同じ中身）。
 * 入口を分けるのは {@link SharedWorkWaitController} と同じ理由（2 つの資格を共有させない）。
 * 経路は {@code FieldDeviceFilter.PATHS} に完全一致で載せてある。
 */
@ConditionalOnProperty(prefix = "app.field", name = "enabled", havingValue = "true")
@RestController
@RequestMapping("/field-agent/scale")
public class FieldScaleController {
    private final ScaleReadingHub hub;
    private final ScaleSettingsService settings;
    private final ScaleTakeService takes;
    private final FieldTerminalService terminals;

    public FieldScaleController(ScaleReadingHub hub, ScaleSettingsService settings, ScaleTakeService takes,
                                FieldTerminalService terminals) {
        this.hub = hub;
        this.settings = settings;
        this.takes = takes;
        this.terminals = terminals;
    }

    @PostMapping("/wait")
    public DeferredResult<ResponseEntity<ScaleStatusView.Both>> await(
            @RequestHeader("X-Field-Key") String key, @RequestBody(required = false) ScaleController.WaitRequest body) {
        terminals.verify(key);
        return hub.await(body == null ? null : body.after(), () -> ScaleStatusView.both(hub, settings.get()));
    }

    @PostMapping("/take")
    public ScaleTakeService.TakeResult take(@RequestHeader("X-Field-Key") String key,
                                            @RequestBody ScaleController.TakeRequest req) {
        var who = terminals.verify(key).principal();
        if (req == null || req.seq() == null || !ScaleReadingHub.SOURCES.contains(req.source())) {
            throw new ResponseStatusException(BAD_REQUEST, "source / seq が必要です");
        }
        return takes.take(req.source(), req.seq(), ScaleTakeService.Channel.FIELD, "FIELD:" + who.id(), req.target());
    }

    /** 鍵盤を閉じた・別の欄へ移った後に返事が来て、表示へ入れなかった —— 同じ端末が取った行だけ印を付ける */
    @PostMapping("/discard")
    public ScaleTakeService.DiscardResult discard(@RequestHeader("X-Field-Key") String key,
                                                  @RequestBody ScaleController.DiscardRequest req) {
        var who = terminals.verify(key).principal();
        if (req == null || req.seq() == null || !ScaleReadingHub.SOURCES.contains(req.source())) {
            throw new ResponseStatusException(BAD_REQUEST, "source / seq が必要です");
        }
        return takes.discard(req.source(), req.seq(), ScaleTakeService.Channel.FIELD, "FIELD:" + who.id());
    }
}
