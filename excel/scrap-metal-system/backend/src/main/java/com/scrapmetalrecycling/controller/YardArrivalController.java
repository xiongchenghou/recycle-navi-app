package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.YardArrivalHub;
import com.scrapmetalrecycling.service.YardArrivalService;
import com.scrapmetalrecycling.service.YardArrivalService.Snapshot;
import com.scrapmetalrecycling.util.YardScaleRules;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.web.server.ResponseStatusException;

import java.util.concurrent.TimeUnit;

import static org.springframework.http.HttpStatus.NOT_FOUND;

/**
 * 来場カメラが読んだ「まだ伝票になっていない来車」—— 開単の画面向け（JWT・大王 2026-11-10）。
 *
 * <p>⚠️ カメラ代理の通路 {@code /yard-agent}（共有鍵）とは別物。こちらへ代理用の端点を足さない・
 * あちらへ画面用の端点を足さない（{@code JwtAuthFilter.YARD_AGENT_PATHS} は完全一致の集合）。</p>
 *
 * <p>読み取りが切（既定）のあいだ、並びは常に空で {@code enabled:false} を返す。</p>
 */
@RestController
@RequestMapping("/yard/arrivals")
public class YardArrivalController {

    private final YardArrivalService arrivals;
    private final YardArrivalHub hub;
    private final CurrentActorService actors;

    public YardArrivalController(YardArrivalService arrivals, YardArrivalHub hub, CurrentActorService actors) {
        this.arrivals = arrivals;
        this.hub = hub;
        this.actors = actors;
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping
    public Snapshot list() {
        return arrivals.snapshot();
    }

    /**
     * いま大秤の上に居る車（開単の F8／F9 が押された瞬間に聞く・大王 2026-11-24 問答卡）。
     * 書くかどうかは画面が決める（車号が空か・手で打ったか・別のタブで開いているかは画面しか知らない）。
     *
     * @param trip   聞き直しのとき、初めの答えの {@code trip}（待っている間に次の車が乗っても押したときの車を聞く）
     * @param moving 秤が止まる前に押した（予約・揺れの値）。今の車の記録がまだ無いので、前の乗り降りを錨にしない
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/scale-now")
    public YardScaleRules.ScaleNow scaleNow(@RequestParam(required = false) Long trip,
                                            @RequestParam(defaultValue = "false") boolean moving) {
        return arrivals.scaleNow(trip, moving);
    }

    public record WaitRequest(String after) {}

    /** 並びが変わるまで待つ（最大 25 秒）。時間切れでも今の並びを返す。 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/wait")
    public DeferredResult<ResponseEntity<Snapshot>> await(@RequestBody(required = false) WaitRequest body) {
        return hub.await(body == null ? null : body.after(), arrivals::snapshot);
    }

    /** ナンバーの小図（操作員が「カメラは何と読んだか」を見比べる）。全景は返さない。 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/{id}/plate-image")
    public ResponseEntity<byte[]> plateImage(@PathVariable long id) {
        YardArrivalService.PlateImage image = arrivals.plateImage(id)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "ナンバーの画像はありません"));
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(image.mime()))
                // 1 件の読みの小図は書き換わらない。共有キャッシュには載せない
                .cacheControl(CacheControl.maxAge(10, TimeUnit.MINUTES).cachePrivate())
                .body(image.bytes());
    }

    /** 「この車は不要」—— 並びから外す。 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/{id}/dismiss")
    public Snapshot dismiss(HttpServletRequest http, @PathVariable long id) {
        return arrivals.dismiss(id, actors.requireActor(http).name())
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "その来車は見つかりません"));
    }

    /** 外したのを戻す。 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/{id}/restore")
    public Snapshot restore(HttpServletRequest http, @PathVariable long id) {
        actors.requireActor(http);
        return arrivals.restore(id)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "その来車は見つかりません"));
    }
}
