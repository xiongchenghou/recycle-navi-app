package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import com.scrapmetalrecycling.service.RegisteredTerminalService.CodeKind;
import com.scrapmetalrecycling.service.StoreAgentSecretCipher;
import com.scrapmetalrecycling.service.StoreAgentService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * 設定 → 店舗アプリ（V212〔仮番〕・大王 2026-11-11 設計草稿 v1）。<b>全部 ADMIN だけ</b>
 * （メニュー {@code navConfig.ts}・ルート {@code RequireRole}・この注解の三層一致）。
 *
 * <p>同じ線を {@link StoreAgentService} / {@link RegisteredTerminalService} も持つ（注解を外されても後ろで止まる）。
 * 🔴 暗証番号の値はどの応答にも載らない —— {@code secretsSet} は「設定済みの名前」だけ。</p>
 */
@RestController
@RequestMapping("/store-agents")
@RequiredArgsConstructor
@RequireRole({"ADMIN"})
public class StoreAgentAdminController {

    private final StoreAgentService service;
    private final RegisteredTerminalService registry;
    private final CurrentActorService actors;

    public record ModulesBody(Map<String, StoreAgentService.ModuleConfig> modules) {}
    public record SecretBody(String module, String name, String value) {}
    public record NameBody(String name) {}
    public record RevokeBody(String reason) {}

    @GetMapping
    public StoreAgentService.AdminOverview overview() {
        return guard(service::overview);
    }

    /** 「＋ この PC を追加」の 6 桁（10 分・1 回きり） */
    @PostMapping("/register-code")
    public RegisteredTerminalService.IssuedCode registerCode(HttpServletRequest http) {
        CurrentActor a = actors.requireActor(http);
        return guard(() -> registry.issueCode(RegisteredTerminalService.STORE, CodeKind.REGISTER, null, a.name(), a.role()));
    }

    /** 「別の PC へ移す」の 6 桁 —— 新しい PC で打てば、この行の設定のまま鍵が替わり、古い PC は止まる */
    @PostMapping("/{terminalId}/move-code")
    public RegisteredTerminalService.IssuedCode moveCode(HttpServletRequest http, @PathVariable UUID terminalId) {
        CurrentActor a = actors.requireActor(http);
        return guard(() -> registry.issueCode(RegisteredTerminalService.STORE, CodeKind.REKEY, terminalId, a.name(), a.role()));
    }

    @PostMapping("/codes/{codeId}/cancel")
    public ResponseEntity<Void> cancelCode(HttpServletRequest http, @PathVariable UUID codeId) {
        CurrentActor a = actors.requireActor(http);
        boolean done = guard(() -> registry.cancelCode(codeId, a.name(), a.role()));
        return done ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }

    @PutMapping("/{terminalId}/modules")
    public ResponseEntity<Void> modules(HttpServletRequest http, @PathVariable UUID terminalId,
                                        @RequestBody(required = false) ModulesBody body) {
        CurrentActor a = actors.requireActor(http);
        guard(() -> { service.updateModules(terminalId, body == null ? null : body.modules(), a.name(), a.role()); return true; });
        return ResponseEntity.noContent().build();
    }

    /** 暗証番号を入れる（{@code value} が空なら消す）。応答は 204 だけ —— 値を返さない */
    @PutMapping("/{terminalId}/secret")
    public ResponseEntity<Void> secret(HttpServletRequest http, @PathVariable UUID terminalId,
                                       @RequestBody(required = false) SecretBody body) {
        CurrentActor a = actors.requireActor(http);
        if (body == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "中身がありません");
        guard(() -> { service.setSecret(terminalId, body.module(), body.name(), body.value(), a.name(), a.role()); return true; });
        return ResponseEntity.noContent().build();
    }

    /** 壊れた PC（作廃済みでよい）の設定を、新しく登録した PC へ写す */
    @PostMapping("/{terminalId}/copy-from/{sourceId}")
    public ResponseEntity<Void> copyFrom(HttpServletRequest http, @PathVariable UUID terminalId, @PathVariable UUID sourceId) {
        CurrentActor a = actors.requireActor(http);
        guard(() -> { service.copyFrom(terminalId, sourceId, a.name(), a.role()); return true; });
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{terminalId}/rename")
    public ResponseEntity<Void> rename(HttpServletRequest http, @PathVariable UUID terminalId,
                                       @RequestBody(required = false) NameBody body) {
        CurrentActor a = actors.requireActor(http);
        guard(() -> { service.requireStoreTerminal(terminalId); registry.rename(terminalId, body == null ? null : body.name(), a.name(), a.role()); return true; });
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{terminalId}/revoke")
    public ResponseEntity<Void> revoke(HttpServletRequest http, @PathVariable UUID terminalId,
                                       @RequestBody(required = false) RevokeBody body) {
        CurrentActor a = actors.requireActor(http);
        guard(() -> { service.requireStoreTerminal(terminalId); registry.revoke(terminalId, body == null ? null : body.reason(), a.name(), a.role()); return true; });
        return ResponseEntity.noContent().build();
    }

    private static <T> T guard(Supplier<T> action) {
        try {
            return action.get();
        } catch (RegisteredTerminalService.NotAllowedException e) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, e.getMessage());
        } catch (RegisteredTerminalService.DuplicateNameException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        } catch (RegisteredTerminalService.TerminalNotFoundException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, e.getMessage());
        } catch (StoreAgentSecretCipher.NotConfiguredException e) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, e.getMessage());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
    }
}
