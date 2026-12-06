package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationSearchResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationLookupResult;
import com.scrapmetalrecycling.exception.LookupDeviceException;
import com.scrapmetalrecycling.service.LookupDeviceService;
import com.scrapmetalrecycling.service.LookupDeviceService.Activation;
import com.scrapmetalrecycling.service.LookupDeviceService.LookupPrincipal;
import com.scrapmetalrecycling.service.NtaLookupService;
import com.scrapmetalrecycling.service.NtaLookupService.Caller;
import com.scrapmetalrecycling.service.NtaLookupService.Lane;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 会社しらべ（kaisha.recycle-navi.co.jp）の端末通路（V98）。
 *
 * <h2>{@code /nta/*} と何が違うか</h2>
 * <p>中継する先（{@link NtaLookupService}）も応答の形も同じ。違うのは<b>誰として入るか</b>だけ ——
 * こちらは JWT ではなく端末の令牌（{@code JwtAuthFilter} が Cookie / 頭から特定して
 * {@code lookupPrincipal} に置く）で、国税庁への出網は <b>LOOKUP 車道</b>で数える。
 * 業務員の車道（BUSINESS）とは互いに枠を食わない。</p>
 *
 * <h2>なぜ {@code @RequireRole} を付けないか</h2>
 * <p>端末はロールを持たない別系統の認証。白名単（{@code JwtAuthFilter.COMPANY_LOOKUP_PATHS}）は
 * <b>完全一致</b>なので、端点を足すときはあちらにもフルパスを 1 行足す
 * （{@code CompanyLookupControllerSecurityTest} が 1 対 1 を機械で固定している）。</p>
 *
 * <h2>令牌の渡し方</h2>
 * <p>登録に成功した令牌は <b>httpOnly Cookie</b> でだけ渡す（本文に出さない）。
 * {@code Path=/api/company-lookup} に絞るので他の端点には付いて行かず、{@code SameSite=Lax} なので
 * 他サイトからの副資源要求には乗らない。iPad Safari が 7 日で捨てるのはスクリプトが書いた保存領域で、
 * サーバが Set-Cookie した httpOnly Cookie はその対象外 —— localStorage ではなく Cookie にした理由。</p>
 */
@RestController
@RequestMapping("/company-lookup")
public class CompanyLookupController {

    static final String COOKIE_PATH = "/api/company-lookup";

    private final LookupDeviceService devices;
    private final NtaLookupService nta;
    /** 本番は https なので true。Vite の proxy 越し（http://localhost）で試すときだけ false にする */
    private final boolean cookieSecure;

    public CompanyLookupController(LookupDeviceService devices, NtaLookupService nta,
                                   @Value("${app.lookup.cookie-secure:true}") boolean cookieSecure) {
        this.devices = devices;
        this.nta = nta;
        this.cookieSecure = cookieSecure;
    }

    public record ActivateRequest(String code) {
    }

    public record ActivateResponse(long deviceId, String deviceLabel) {
    }

    public record SessionResponse(long deviceId, String deviceLabel, boolean ntaConfigured) {
    }

    /** 登録コード → 端末令牌。資格なしで入れる唯一の端点（{@code JwtAuthFilter} が素通しする） */
    @PostMapping("/activate")
    public ActivateResponse activate(@RequestBody(required = false) ActivateRequest body,
                                     HttpServletRequest request, HttpServletResponse response) {
        Activation activation = devices.activate(body == null ? null : body.code(), clientIp(request),
                request.getHeader("User-Agent"));
        ResponseCookie cookie = ResponseCookie.from(LookupDeviceService.COOKIE_NAME, activation.token())
                .httpOnly(true)
                .secure(cookieSecure)
                .sameSite("Lax")
                .path(COOKIE_PATH)
                .maxAge(LookupDeviceService.TOKEN_TTL)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
        return new ActivateResponse(activation.principal().deviceId(), activation.principal().label());
    }

    /** 開いた直後に「この端末は登録済みか」を確かめる。令牌もハッシュも返さない */
    @GetMapping("/session")
    public SessionResponse session(HttpServletRequest request) {
        LookupPrincipal principal = principalOf(request);
        return new SessionResponse(principal.deviceId(), principal.label(), nta.isConfigured());
    }

    /** 法人名 → 候補一覧。応答は {@code /nta/corporations} と同じ形 */
    @GetMapping("/corporations")
    public CorporationSearchResult corporations(
            @RequestParam("name") String name,
            @RequestParam(name = "prefecture", required = false) String prefecture,
            @RequestParam(name = "mode", required = false) String mode,
            HttpServletRequest request) {
        LookupPrincipal principal = principalOf(request);
        CorporationSearchResult result =
                nta.searchCorporationsAs(callerOf(principal), name, prefecture, NtaLookupService.parseMode(mode));
        // 誰が・どこから・何を調べたかを履歴へ（大王の裁定 2026-09-16。1 日 300 回の上限があるので量は増えない）
        devices.recordLookup(principal, "SEARCH", clientIp(request),
                name + (prefecture == null || prefecture.isBlank() ? "" : "（" + prefecture + "）")
                        + " → " + result.hits().size() + "件");
        return result;
    }

    /** 登録番号 → 登録状況（最大 10 件）。応答は {@code /nta/registrations} と同じ形 */
    @GetMapping("/registrations")
    public RegistrationLookupResult registrations(@RequestParam("numbers") String numbers,
                                                  HttpServletRequest request) {
        LookupPrincipal principal = principalOf(request);
        RegistrationLookupResult result = nta.lookupRegistrationsAs(callerOf(principal), List.of(numbers));
        long registered = result.results().stream().filter(r -> r.registered()).count();
        devices.recordLookup(principal, "REGISTRATION", clientIp(request),
                result.results().size() + "件の登録状況（登録あり " + registered + "）");
        return result;
    }

    private static Caller callerOf(LookupPrincipal principal) {
        return new Caller(principal.actor(), Lane.LOOKUP);
    }

    /**
     * {@code JwtAuthFilter} が置いた端末の身元。無ければ 401 —— フィルタを迂回した形
     * （AUTH_ENABLED=false のローカル等）を 500 にしない。
     */
    private static LookupPrincipal principalOf(HttpServletRequest request) {
        Object attr = request.getAttribute("lookupPrincipal");
        if (attr instanceof LookupPrincipal principal) {
            return principal;
        }
        throw new LookupDeviceException(HttpStatus.UNAUTHORIZED, "LOOKUP_DEVICE_REQUIRED",
                "この端末は登録されていません。登録コードを入力してください。");
    }

    /**
     * 登録の回数制限と監査に使う IP。nginx の後ろなので {@code X-Real-IP} → {@code X-Forwarded-For} の先頭 →
     * remoteAddr の順。頭は偽装できるが、ここで守っているのは総当たりの速度だけ
     * （コードは 40 bit・15 分・1 回限り）なので、それで足りる。
     */
    static String clientIp(HttpServletRequest request) {
        String real = request.getHeader("X-Real-IP");
        if (real != null && !real.isBlank()) return real.trim();
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            return forwarded.split(",")[0].trim();
        }
        return request.getRemoteAddr();
    }
}
