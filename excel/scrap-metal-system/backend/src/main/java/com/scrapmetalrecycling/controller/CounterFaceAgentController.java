package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.scrapmetalrecycling.service.face.CounterFaceLookupService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.web.server.ResponseStatusException;

import java.util.Base64;
import java.util.Map;
import java.util.UUID;

/**
 * 受付 iPad の「顔で探す」頁（大王 2026-11-23）。資格は {@code X-Counter-Key}。
 * 🔴 端点は全部 {@code JwtAuthFilter.COUNTER_AGENT_PATHS} に完全一致で登録してある。
 *
 * <p>操作員が PC で始めた時だけ、iPad が専用の頁を出してお客様に撮ってもらう（{@link CounterFaceLookupService}）。
 * iPad へ返すのは段と「どう直すか」だけ —— 候補・人数・氏名は返さない。</p>
 *
 * <p>🔴 受付の途中でこっそり撮る旧い道（V216 の A・隠形版）は 11-23 に収めた。
 * {@code face-enabled} はいつも false、{@code face-probe / face-reference / face-report} は受け取って捨てる
 * —— まだ読み込み直していない iPad が古い画面のまま送ってきても、撮った物をどこにも渡さないため。</p>
 */
@Slf4j
@RestController
@AgentChannelOnly("counterAgentChannel")
@RequestMapping("/counter-agent")
@RequiredArgsConstructor
public class CounterFaceAgentController {
    private final CounterDeviceService devices;
    private final CounterSessionService sessions;
    private final CounterFaceLookupService lookups;

    /** 長い poll の上限（iPad 側のタイムアウト 35 秒より短く） */
    static final long LOOKUP_POLL_MS = 25_000;

    public record FaceShot(UUID sessionId, String imageJpegBase64) {}

    public record FaceReport(UUID sessionId, String stage, String detail) {}

    /** iPad がいま出している探索と段（無ければ null） */
    /** knownTag＝最後に受け取った LookupState.tag（名前が引っ込んだ・答えが入ったのも待たずに返す・古い iPad は送らない） */
    public record LookupPoll(UUID knownId, String knownStage, String knownTag) {}

    /** action は BEGIN / DECLINE / GIVE_UP / CAMERA_FAILED / CONFIRM / DENY。detail は例外名だけ（顔・個人情報は送らない） */
    public record LookupSignal(UUID lookupId, String action, String detail) {}

    public record LookupFrame(UUID lookupId, String imageJpegBase64) {}

    /** null の欄も消さずに返す（iPad は「探索が無い」を id=null で読む）。cameraSide＝前面カメラの縁（AUTO/LEFT/RIGHT/TOP） */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    /** result＝ONE/MANY/NONE、greeting＝1 人に絞れた時だけ（名字・前回の日・回数・車番の下 2 桁）、answer＝お客様の答え（YES/NO） */
    public record LookupState(boolean off, UUID id, String stage, int alignSeconds, String cameraSide,
                              String result, CounterFaceLookupService.Greeting greeting, String answer, String tag) {
        static LookupState of(CounterFaceLookupService.AgentView v) {
            return new LookupState(v.off(), v.id(), v.stage(), v.alignSeconds(), v.cameraSide(), v.result(), v.greeting(), v.answer(), v.tag());
        }
    }

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record LookupVerdict(String stage, String verdict, Boolean one, Boolean distance, Boolean front, Boolean light, Boolean whole) {
        static LookupVerdict of(CounterFaceLookupService.FrameResult r) {
            var c = r.checks();
            return new LookupVerdict(r.stage(), r.verdict(), c == null ? null : c.one(), c == null ? null : c.distance(),
                    c == null ? null : c.front(), c == null ? null : c.light(), c == null ? null : c.whole());
        }
    }

    // ── 顔で探す頁 ────────────────────────────────────────

    /**
     * いまこの iPad が出すべき探索。iPad の知っている物と同じ間は {@link #LOOKUP_POLL_MS} まで待つ
     * ＝PC が押した瞬間に頁が出る（数秒おきに聞きに来る作りだと、押してから出るまで待たされる）
     */
    @PostMapping("/face-lookup-poll")
    public DeferredResult<LookupState> lookupPoll(HttpServletRequest http, @RequestBody(required = false) LookupPoll body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        UUID knownId = body == null ? null : body.knownId();
        String knownStage = body == null ? null : body.knownStage();
        String knownTag = body == null ? null : body.knownTag();
        long waitMs = Math.min(LOOKUP_POLL_MS, sessions.maxLongPollMillis());
        DeferredResult<LookupState> deferred = new DeferredResult<>(waitMs, () -> LookupState.of(lookups.deliver(device.id())));
        if (!lookups.active() || lookups.changedFor(device.id(), knownId, knownStage, knownTag)) {
            deferred.setResult(LookupState.of(lookups.deliver(device.id())));
            return deferred;
        }
        final Object gate = new Object();
        final boolean[] settled = { false };
        Runnable waiter = () -> {
            synchronized (gate) {
                if (settled[0] || !lookups.changedFor(device.id(), knownId, knownStage, knownTag)) return;
                settled[0] = true;
                deferred.setResult(LookupState.of(lookups.deliver(device.id())));
            }
        };
        deferred.onTimeout(() -> { synchronized (gate) { settled[0] = true; } });
        deferred.onError(e -> { synchronized (gate) { settled[0] = true; } });
        deferred.onCompletion(() -> lookups.removeWaiter(waiter));
        lookups.addWaiter(waiter);
        waiter.run(); // 登録までの隙に PC が押した分を取りこぼさない
        return deferred;
    }

    /** お客様が押した（はじめる・使わない・やめる・もう一度）／カメラが開かなかった */
    @PostMapping("/face-lookup-signal")
    public LookupState lookupSignal(HttpServletRequest http, @RequestBody LookupSignal body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        try {
            return LookupState.of(lookups.signal(device.id(), body.lookupId(), body.action(), body.detail()));
        } catch (CounterFaceLookupService.LookupGoneException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        }
    }

    /** 顔を合わせている間の 1 枚。合格かどうかと、どう直すかだけ返す */
    @PostMapping("/face-lookup-frame")
    public LookupVerdict lookupFrame(HttpServletRequest http, @RequestBody LookupFrame body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        byte[] jpeg = decode(body.imageJpegBase64());
        try {
            return LookupVerdict.of(lookups.frame(device.id(), body.lookupId(), jpeg));
        } catch (CounterFaceLookupService.LookupGoneException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        }
    }

    // ── 収めた旧い道（古い画面のままの iPad 向け） ────────────

    /** 🔴 いつも false ＝受付の途中ではカメラを開けない */
    @GetMapping("/face-enabled")
    public Map<String, Boolean> enabled(HttpServletRequest http) {
        requireDevice(http);
        return Map.of("enabled", false);
    }

    /** 受け取って捨てる（照合しない・探さない・保存しない） */
    @PostMapping("/face-probe")
    public ResponseEntity<Void> probe(HttpServletRequest http, @RequestBody(required = false) FaceShot body) {
        requireDevice(http);
        return ResponseEntity.noContent().build();
    }

    /** 受け取って捨てる（顧客の顔として保存しない） */
    @PostMapping("/face-reference")
    public ResponseEntity<Void> reference(HttpServletRequest http, @RequestBody(required = false) FaceShot body) {
        requireDevice(http);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/face-report")
    public ResponseEntity<Void> report(HttpServletRequest http, @RequestBody(required = false) FaceReport body) {
        requireDevice(http);
        return ResponseEntity.noContent().build();
    }

    private static byte[] decode(String b64) {
        if (b64 == null || b64.isBlank()) throw new IllegalArgumentException("写真が空です");
        String s = b64.startsWith("data:") ? b64.substring(b64.indexOf(',') + 1) : b64;
        if (s.length() > CounterFaceLookupService.MAX_BYTES * 4 / 3 + 8) throw new IllegalArgumentException("写真が大きすぎます");
        try {
            return Base64.getDecoder().decode(s);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("写真の形式が不正です");
        }
    }

    private CounterDeviceService.VerifiedDevice requireDevice(HttpServletRequest http) {
        return devices.verify(http.getHeader("X-Counter-Key")).orElseThrow(() -> {
            log.warn("counter face agent rejected: invalid or revoked device credential");
            return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です");
        });
    }
}
