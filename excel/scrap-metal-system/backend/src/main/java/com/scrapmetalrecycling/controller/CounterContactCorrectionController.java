package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.CounterContactCorrectionService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

/**
 * 受付の「客户资料」弹窗（大王 2026-10-08 晩・⑦）。権限・所有者・状態は service が持つ。
 * 客が署名した申告は書き換えず、操作員の訂正は別の層に置く（{@link CounterContactCorrectionService}）。
 */
@RestController
@RequestMapping("/counter")
@RequiredArgsConstructor
public class CounterContactCorrectionController {
    private final CounterContactCorrectionService corrections;
    private final CurrentActorService actors;
    private final CounterSessionService sessions;

    public record ContactCorrectionBody(String expectedName, String expectedAddress, String expectedPhone,
                                        String name, String address, String phone) {}
    /** {@code field} = {@code PHONE} | {@code ADDRESS} | {@code NAME}。{@code name} は NAME だけ（係員が証明書と目視で同じと確かめた氏名） */
    public record ContactWaiverBody(String field, String name) {}

    /** 弹窗の初期表示（客の申告・訂正層・主档の今の値）。 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/sessions/{sessionId}/contact-info")
    public CounterContactCorrectionService.View contactInfo(HttpServletRequest http, @PathVariable UUID sessionId) {
        return corrections.view(sessionId, actors.requireActor(http));
    }

    /** 弹窗の<b>押した保存</b>: 主档（氏名・住所・電話）と受付の訂正層へ。 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/contact-correction")
    public CounterContactCorrectionService.Result correct(HttpServletRequest http, @PathVariable UUID sessionId,
                                                          @RequestBody ContactCorrectionBody body) {
        return corrections.apply(sessionId, body == null ? null : new CounterContactCorrectionService.Request(
                body.expectedName(), body.expectedAddress(), body.expectedPhone(),
                body.name(), body.address(), body.phone()), actors.requireActor(http));
    }

    /** OCR 平板 v3.2 T3a ⑥: 客が書いた住所を、主档に住所の無い個人へ押した保存で登録する（上書きしない） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/register-declared-address")
    public CustomerDTO registerDeclaredAddress(HttpServletRequest http, @PathVariable UUID sessionId) {
        return corrections.registerDeclaredAddress(sessionId, actors.requireActor(http));
    }

    /**
     * 🔴 OCR 平板の確認頁（大王 2026-10-11）: 客が本当に電話／住所を持たないとき、係員が PC で放行する（「無電話」「無住所」）。
     * 客は平板では飛ばせない。誰が・いつは受付に残り、確定した申告へ写る。既に押してあれば最初の印のまま成功。
     * {@code NAME}: OCR が氏名を読み違えたとき、係員が証明書の実物を見て申告の氏名（{@code name}）が同じと確かめる。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/contact-waiver")
    public CounterSessionService.ContactWaiverMark contactWaiver(HttpServletRequest http, @PathVariable UUID sessionId,
                                                                 @RequestBody ContactWaiverBody body) {
        return sessions.recordContactWaiver(sessionId, body == null ? null : body.field(), body == null ? null : body.name(),
                actors.requireActor(http));
    }
}
