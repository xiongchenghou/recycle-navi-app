package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.FieldTerminalService;
import com.scrapmetalrecycling.service.SharedWorkChangeHub;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;

/**
 * 外場の共有作業が変わるまで待つ口（長ポーリング・大王 10-17「こちらで直せば向こうがすぐ変わる」）。
 *
 * <p>応答は番号と「どの作業が変わったか」（作業 id だけ・11-09 外場実時同期 ①）で、作業の中身は返さない ——
 * 中身は今までどおり一覧・snapshot・events（それぞれ自分の資格で絞られる）で取りに行く。🔴 外場端末には
 * <b>自分の班次の作業だけ</b>を答える（他の班次の変化では起こさず、作業 id も出さない）。合図を取りこぼしても
 * 待ちの期限で必ず読み直す（正しさは游標が守る）。</p>
 *
 * <p>職員（PC）は JWT、外場端末は {@code X-Field-Key}。2 つの資格を共有させない（入口を分ける）。</p>
 */
@ConditionalOnProperty(prefix = "app.field", name = "enabled", havingValue = "true")
@RestController
public class SharedWorkWaitController {
    private final SharedWorkChangeHub changes;
    private final FieldTerminalService terminals;

    public SharedWorkWaitController(SharedWorkChangeHub changes, FieldTerminalService terminals) {
        this.changes = changes;
        this.terminals = terminals;
    }

    /** {@code after}: 前回受け取った番号（初回は null ＝即答で今の番号を返す）。 */
    public record WaitRequest(String after) {}

    @PostMapping("/shared-work/wait")
    @RequireRole({"ADMIN", "OPERATOR"})
    public DeferredResult<ResponseEntity<SharedWorkChangeHub.WaitReply>> staff(@RequestBody(required = false) WaitRequest body) {
        return changes.await(body == null ? null : body.after());
    }

    @PostMapping("/field-agent/shared-work/wait")
    public DeferredResult<ResponseEntity<SharedWorkChangeHub.WaitReply>> field(
            @RequestHeader("X-Field-Key") String key, @RequestBody(required = false) WaitRequest body) {
        // FieldDeviceFilter が許可リストで検証済みだが、他の外場の口と同じくここでも鍵を確かめる（失効した端末を待たせない）
        var verified = terminals.verify(key);
        return changes.await(body == null ? null : body.after(), verified.principal().shiftId());
    }
}
