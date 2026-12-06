package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.CounterScreenRepository;
import com.scrapmetalrecycling.service.CounterScreenService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.async.DeferredResult;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * PC から受付 OCR 端末の画面を観る（大王 2026-10-16）。
 * 生中継は柜台に立つ操作員も観られる（客をその場で助けるため）。録画の回放は ADMIN だけ（大王裁定）。
 */
@RestController
@RequestMapping("/counter/screen")
@RequiredArgsConstructor
public class CounterScreenController {

    /** 長ポーリングで待つ上限。前段（nginx）の読み取り期限より十分短く */
    static final long MAX_LIVE_WAIT_MS = 20_000;

    private final CounterScreenService screens;
    private final CurrentActorService actors;

    @GetMapping("/devices")
    @RequireRole({"ADMIN", "OPERATOR"})
    public List<CounterScreenRepository.ActiveDevice> devices() {
        return screens.activeDevices();
    }

    @GetMapping("/live")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<CounterScreenService.LiveOut> live(@RequestParam UUID deviceId,
                                                             @RequestParam(required = false) Long afterId) {
        return noStore(screens.live(deviceId, afterId));
    }

    /**
     * 生中継の長ポーリング（大王 2026-10-18「有点滞后」）。{@code afterId} より後の束が在れば即座に、無ければ
     * 端末から束が届いた瞬間に返す。{@code waitMs}（上限 {@link #MAX_LIVE_WAIT_MS}）過ぎても来なければ空で返す。
     * PC が 1 秒ごとに聞き直していた分（平均 0.5 秒）の遅れが消える。旧い PC 画面は従来の {@code /live} を叩き続けてよい。
     *
     * <p>決着は gate の中でだけ動かす —— 起こすのは端末の送信スレッドなので、時間切れと同時に来ても二重に返さない。
     * 待ち手の登録の後に一度だけ自分で確かめる（登録の前に届いた束を取りこぼすと 20 秒待たせることになる）。</p>
     */
    @GetMapping("/live/next")
    @RequireRole({"ADMIN", "OPERATOR"})
    public DeferredResult<ResponseEntity<CounterScreenService.LiveOut>> liveNext(
            @RequestParam UUID deviceId, @RequestParam long afterId,
            @RequestParam(required = false, defaultValue = "15000") long waitMs) {
        long wait = Math.max(1_000, Math.min(waitMs, MAX_LIVE_WAIT_MS));
        DeferredResult<ResponseEntity<CounterScreenService.LiveOut>> deferred =
                new DeferredResult<>(wait, () -> noStore(new CounterScreenService.LiveOut(List.of(), null)));
        final Object gate = new Object();
        final boolean[] settled = { false };
        Runnable waiter = () -> {
            synchronized (gate) {
                if (settled[0]) return;
                CounterScreenService.LiveOut out = screens.live(deviceId, afterId);
                if (out.chunks().isEmpty()) return;
                settled[0] = true;
                deferred.setResult(noStore(out));
            }
        };
        deferred.onTimeout(() -> { synchronized (gate) { settled[0] = true; } });
        deferred.onError(e -> { synchronized (gate) { settled[0] = true; } });
        deferred.onCompletion(() -> screens.removeLiveWaiter(deviceId, waiter));
        screens.addLiveWaiter(deviceId, waiter);
        try {
            waiter.run();
        } catch (RuntimeException e) {
            // まだ MVC へ渡していないので onCompletion は走らない。外さないと待ち手が残り、上传のたびに回り続ける
            screens.removeLiveWaiter(deviceId, waiter);
            throw e;
        }
        return deferred;
    }

    /** PC の横幅（90% で警告・満杯/停止の説明）と設定画面が読む。操作員にも見せる（大王裁定: 操作員にも提示） */
    @GetMapping("/status")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterScreenService.StatusOut status() {
        return screens.status();
    }

    @PutMapping("/settings")
    @RequireRole("ADMIN")
    public CounterScreenService.StatusOut updateSettings(@RequestBody CounterScreenService.SettingsIn body,
                                                         HttpServletRequest http) {
        CurrentActor admin = actors.requireAdmin(http);
        return screens.updateSettings(body, admin.loginCode());
    }

    /** 過去の録画を一括で消す（直近 3 分は残す）。誰が・いつ・何バイトかを設定行へ控える */
    @PostMapping("/purge")
    @RequireRole("ADMIN")
    public CounterScreenService.PurgeOut purge(HttpServletRequest http) {
        CurrentActor admin = actors.requireAdmin(http);
        return screens.purgeNow(admin.loginCode());
    }

    @GetMapping("/recordings")
    @RequireRole("ADMIN")
    public ResponseEntity<List<CounterScreenRepository.PageSummary>> recordings(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date, HttpServletRequest http) {
        actors.requireAdmin(http);
        return noStore(screens.recordings(date));
    }

    @GetMapping("/recordings/{pageId}")
    @RequireRole("ADMIN")
    public ResponseEntity<List<CounterScreenService.ChunkOut>> recording(@PathVariable UUID pageId,
                                                                         @RequestParam long fromTs,
                                                                         @RequestParam long toTs,
                                                                         HttpServletRequest http) {
        // @RequireRole は JWT に焼いた役割の写し（最長 24 時間）しか見ない。降格・無効化された管理者を
        // ここで止め、控えに残すのも「今の」操作員にする
        CurrentActor viewer = actors.requireAdmin(http);
        return noStore(screens.recording(pageId, fromTs, toTs, viewer));
    }

    /** 画面には証件の氏名・住所・署名が映る。ブラウザに残さない（48 時間で消しても手元に残る・控えを素通りする） */
    private static <T> ResponseEntity<T> noStore(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
