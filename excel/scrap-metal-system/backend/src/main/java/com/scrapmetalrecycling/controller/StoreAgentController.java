package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Registered;
import com.scrapmetalrecycling.service.StoreAgentSecretCipher;
import com.scrapmetalrecycling.service.StoreAgentService;
import com.scrapmetalrecycling.util.CounterJoinAttemptLimiter;
import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.function.LongSupplier;

/**
 * 店舗アプリ（店舗端の統一代理・V212〔仮番〕・大王 2026-11-11）が叩く口。JWT は持たない。
 *
 * <ul>
 *   <li>{@code POST /store-agent/enroll} … 資格なしで入れる口（{@code JwtAuthFilter.PUBLIC_PATHS}）。
 *       6 桁を自分で照合し、受付・外場と<b>同じ回数制限</b>（{@link CounterJoinAttemptLimiter}）に数える</li>
 *   <li>それ以外 … 頭 {@code X-Store-Agent-Key}（登録の時に 1 回だけ渡した鍵）。{@code JwtAuthFilter} は名乗ったかだけを見て、
 *       どの端末かはここが DB で確かめる（受付 iPad と同じ作り）。知らない鍵・作廃された鍵は 401</li>
 * </ul>
 *
 * <p>第 1 期はこの口を作るだけ。今の 4 代理（スキャナ・来場カメラ・監視カメラ・秤）の通路と共有鍵には触れない。</p>
 */
@Slf4j
@RestController
@RequestMapping("/store-agent")
public class StoreAgentController {

    static final String KEY_HEADER = "X-Store-Agent-Key";

    private final StoreAgentService service;
    private final CounterJoinAttemptLimiter attempts;
    private final LongSupplier clock;

    @Autowired
    public StoreAgentController(StoreAgentService service, CounterJoinAttemptLimiter attempts) {
        this(service, attempts, System::currentTimeMillis);
    }

    StoreAgentController(StoreAgentService service, CounterJoinAttemptLimiter attempts, LongSupplier clock) {
        this.service = service;
        this.attempts = attempts;
        this.clock = clock;
    }

    /** {@code name} は PC の名前（ホスト名など・32 字まで）。鍵の作り直しのコードなら見ない */
    public record EnrollRequest(String code, String name) {}

    public record HeartbeatRequest(String agentVersion, Map<String, StoreAgentService.ModuleStatus> modules) {}

    /**
     * 6 桁で登録する。鍵の作り直しのコード（「別の PC へ移す」）なら、前の PC の設定のまま新しい鍵を返す。
     * 🔴 違うコード・期限切れ・使用済みは同じ 404（言い分けない）。間違いが続けば正しいコードでも 429。
     */
    @PostMapping("/enroll")
    public StoreAgentService.EnrollResult enroll(@RequestBody(required = false) EnrollRequest body, HttpServletRequest http) {
        String source = CompanyLookupController.clientIp(http);
        long now = clock.getAsLong();
        if (!attempts.allowed(source, now)) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "間違いが続いたので、5 分ほど待ってからもう一度入れてください");
        }
        try {
            StoreAgentService.EnrollResult r = service.enroll(body == null ? null : body.code(), body == null ? null : body.name());
            attempts.recordSuccess(source);
            return r;
        } catch (RegisteredTerminalService.NoSuchCodeException e) {
            attempts.recordFailure(source, now);
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, e.getMessage());
        } catch (RegisteredTerminalService.DuplicateNameException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        } catch (RegisteredTerminalService.NotAllowedException e) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, e.getMessage());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        } catch (IllegalStateException e) {
            // 端末の鍵を作る塩（APP_COUNTER_CODE_PEPPER）が無い等
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, e.getMessage());
        }
    }

    /** 設定を取る（暗証番号は平文で入る —— この端末の鍵でしか取れない） */
    @AgentChannelOnly("storeAgentChannel")
    @GetMapping("/config")
    public StoreAgentService.AgentConfig config(HttpServletRequest http) {
        Registered t = requireTerminal(http);
        try {
            return service.config(t);
        } catch (RegisteredTerminalService.TerminalNotFoundException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, e.getMessage());
        } catch (StoreAgentSecretCipher.NotConfiguredException | IllegalStateException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, e.getMessage());
        }
    }

    /** 心跳。どのモジュールをこの PC が動かしてよいか（ACTIVE／STANDBY／OFF）を返す */
    @AgentChannelOnly("storeAgentChannel")
    @PostMapping("/heartbeat")
    public StoreAgentService.HeartbeatResult heartbeat(@RequestBody(required = false) HeartbeatRequest body,
                                                       HttpServletRequest http) {
        Registered t = requireTerminal(http);
        try {
            return service.heartbeat(t, body == null ? null : body.agentVersion(), body == null ? null : body.modules());
        } catch (RegisteredTerminalService.TerminalNotFoundException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, e.getMessage());
        }
    }

    private Registered requireTerminal(HttpServletRequest http) {
        return service.authenticate(http.getHeader(KEY_HEADER))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED,
                        "この PC は登録されていないか、登録が取り消されています"));
    }
}
