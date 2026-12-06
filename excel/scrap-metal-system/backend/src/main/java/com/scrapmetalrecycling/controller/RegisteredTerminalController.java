package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.FieldTerminalStatusService;
import com.scrapmetalrecycling.service.OcrTerminalStatusService;
import com.scrapmetalrecycling.service.RegisteredTerminalPurpose;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import com.scrapmetalrecycling.service.RegisteredTerminalService.CodeKind;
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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * 固定端末の登録の管理（V166・大王 2026-10-19 Q 窓の問答卡・最終草稿 v2「会社設定 › OCR・受付 › 登録済み端末」）。
 *
 * <p>🔴 権限は後端で決める（前端で釦を隠すのは数えない）:</p>
 * <ul>
 *   <li>ADMIN だけ: 登録のコード・鍵の作り直しのコード・名前の変更・作廃・「未登録の端末を通さない」の切替</li>
 *   <li>ADMIN と操作員: 一覧を見る・今日だけのコードを出す／取り消す・今日だけの端末を今すぐ切る</li>
 * </ul>
 * 同じ線を {@link RegisteredTerminalService} も持つ（注釈を外されても後ろで止まる）。
 */
@RestController
@RequestMapping("/counter/terminals")
@RequiredArgsConstructor
public class RegisteredTerminalController {

    private final RegisteredTerminalService registry;
    private final CurrentActorService actors;
    private final OcrTerminalStatusService ocrStatus;
    private final FieldTerminalStatusService fieldStatus;

    /** 登録端末 1 台。{@code connected} はいま営業の回でつながっているか（最後の応答が 90 秒以内） */
    public record TerminalView(UUID id, String purpose, String name, String status, boolean connected,
                               LocalDateTime registeredAt, String registeredBy, LocalDateTime rekeyedAt,
                               LocalDateTime lastSeenAt, LocalDateTime revokedAt, String revokedBy, String revokedReason,
                               /** 最後に名乗った前端の版（外場だけ・覚えていなければ null＝JSON から消える） */
                               String appVersion) {}

    public record Overview(String purpose, boolean requireRegistered, List<TerminalView> terminals,
                           List<RegisteredTerminalPurpose.TodayOnly> todayOnly,
                           List<RegisteredTerminalService.OpenCode> openCodes) {}

    public record RekeyBody(String purpose) {}
    public record NameBody(String name) {}
    public record RevokeBody(String reason) {}
    public record SettingsBody(Boolean requireRegistered) {}

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping
    public Overview overview(@RequestParam(defaultValue = "OCR") String purpose) {
        return guard(() -> {
            var hook = registry.purposeOf(purpose);
            Set<UUID> connected = hook.map(RegisteredTerminalPurpose::connected).orElse(Set.of());
            Map<UUID, String> versions = hook.map(RegisteredTerminalPurpose::appVersions).orElse(Map.of());
            List<TerminalView> rows = registry.list(purpose).stream()
                    .map(t -> new TerminalView(t.id(), t.purpose(), t.name(), t.status(),
                            "ACTIVE".equals(t.status()) && connected.contains(t.id()),
                            t.registeredAt(), t.registeredBy(), t.rekeyedAt(), t.lastSeenAt(), t.revokedAt(), t.revokedBy(),
                            t.revokedReason(), versions.get(t.id())))
                    .toList();
            return new Overview(purpose, registry.requireRegistered(), rows,
                    hook.map(RegisteredTerminalPurpose::todayOnly).orElse(List.of()), registry.openCodes(purpose));
        });
    }

    /**
     * 開単頁の帯（大王 2026-10-20）: 営業中か・つながっている OCR 端末・つながっていない登録端末。
     * つながっている端末が 0 台なら、この PC の権限のコード（ADMIN は登録、操作員は今日だけ）を同じ番号で返す。
     * PC は 10 秒ごとに訊く。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/ocr-status")
    public OcrTerminalStatusService.Status ocrStatus(HttpServletRequest http) {
        CurrentActor a = actors.requireActor(http);
        return guard(() -> ocrStatus.status(a.name(), a.role()));
    }

    /**
     * 開単頁の外場の帯（D 窓 草稿 v1・大王 2026-10-20）: 外場の開関・外場の営業の班・つながっている外場端末・
     * 「今日は外場を使わない」の記録。つながっている端末が 0 台で押されていなければ、この PC の権限の外場のコードを返す。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/field-status")
    public FieldTerminalStatusService.FieldStatus fieldStatus(HttpServletRequest http) {
        CurrentActor a = actors.requireActor(http);
        return guard(() -> fieldStatus.status(a.name(), a.role()));
    }

    /** 「今日は外場を使わない」—— この営業の班のあいだ外場の帯を出さない（誰が・いつを班に残す） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/field-banner/dismiss")
    public FieldTerminalStatusService.FieldStatus dismissFieldBanner(HttpServletRequest http) {
        CurrentActor a = actors.requireActor(http);
        try {
            return guard(() -> fieldStatus.dismiss(a.name(), a.role()));
        } catch (IllegalStateException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, e.getMessage());
        }
    }

    /** 「＋ 端末を登録する（6 桁コードを出す）」—— ADMIN だけ */
    @RequireRole({"ADMIN"})
    @PostMapping("/register-code")
    public RegisteredTerminalService.IssuedCode registerCode(HttpServletRequest http,
                                                             @RequestParam(defaultValue = "OCR") String purpose) {
        CurrentActor a = actors.requireActor(http);
        return guard(() -> registry.issueCode(purpose, CodeKind.REGISTER, null, a.name(), a.role()));
    }

    /** 今日だけのコード —— ADMIN と操作員 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/today-code")
    public RegisteredTerminalService.IssuedCode todayCode(HttpServletRequest http,
                                                          @RequestParam(defaultValue = "OCR") String purpose) {
        CurrentActor a = actors.requireActor(http);
        return guard(() -> registry.issueCode(purpose, CodeKind.TODAY, null, a.name(), a.role()));
    }

    /** 鍵を作り直す（この端末だけに効く 6 桁）—— ADMIN だけ */
    @RequireRole({"ADMIN"})
    @PostMapping("/{terminalId}/rekey-code")
    public RegisteredTerminalService.IssuedCode rekeyCode(HttpServletRequest http, @PathVariable UUID terminalId,
                                                          @RequestParam(defaultValue = "OCR") String purpose) {
        CurrentActor a = actors.requireActor(http);
        return guard(() -> registry.issueCode(purpose, CodeKind.REKEY, terminalId, a.name(), a.role()));
    }

    /** 出したコードを取り消す（登録・鍵の作り直しのコードは後ろで ADMIN に絞る） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/codes/{codeId}/cancel")
    public ResponseEntity<Void> cancelCode(HttpServletRequest http, @PathVariable UUID codeId) {
        CurrentActor a = actors.requireActor(http);
        boolean done = guard(() -> registry.cancelCode(codeId, a.name(), a.role()));
        return done ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }

    @RequireRole({"ADMIN"})
    @PostMapping("/{terminalId}/rename")
    public ResponseEntity<Void> rename(HttpServletRequest http, @PathVariable UUID terminalId,
                                       @RequestBody NameBody body) {
        CurrentActor a = actors.requireActor(http);
        guard(() -> { registry.rename(terminalId, body == null ? null : body.name(), a.name(), a.role()); return true; });
        return ResponseEntity.noContent().build();
    }

    @RequireRole({"ADMIN"})
    @PostMapping("/{terminalId}/revoke")
    public ResponseEntity<Void> revoke(HttpServletRequest http, @PathVariable UUID terminalId,
                                       @RequestBody(required = false) RevokeBody body) {
        CurrentActor a = actors.requireActor(http);
        guard(() -> { registry.revoke(terminalId, body == null ? null : body.reason(), a.name(), a.role()); return true; });
        return ResponseEntity.noContent().build();
    }

    /** 今日だけの端末を今すぐ切る —— ADMIN と操作員（今日だけのコードを出せる人が止められないと、出しっぱなしになる） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/today/{todayId}/cut")
    public ResponseEntity<Void> cutToday(HttpServletRequest http, @PathVariable UUID todayId,
                                         @RequestParam(defaultValue = "OCR") String purpose) {
        CurrentActor a = actors.requireActor(http);
        boolean done = guard(() -> registry.purposeOf(purpose)
                .map(h -> h.cutToday(todayId, a.name()))
                .orElse(false));
        return done ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }

    /** 会社設定「未登録の端末を通さない」（二段の上線の第 2 段）—— ADMIN だけ */
    @RequireRole({"ADMIN"})
    @PutMapping("/settings")
    public ResponseEntity<Void> settings(HttpServletRequest http, @RequestBody SettingsBody body) {
        CurrentActor a = actors.requireActor(http);
        if (body == null || body.requireRegistered() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "requireRegistered がありません");
        }
        guard(() -> { registry.setRequireRegistered(body.requireRegistered(), a.name(), a.role()); return true; });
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
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
        }
    }
}
