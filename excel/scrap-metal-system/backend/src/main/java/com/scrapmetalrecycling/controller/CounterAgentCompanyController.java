package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CompanyCandidateService;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.NtaLookupService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.UUID;

/**
 * 客の iPad（法人の「会社のこと」頁）から社名で国税庁の候補を探す（BOARD #55/#61・1.1 と取り決め）。
 * 設備資格 {@code X-Counter-Key} の通路。
 *
 * <ul>
 *   <li><b>生きている受付があるときだけ</b>（その端末の IN_PROGRESS の受付 id が要る）—— 資格を持つ端末でも
 *       接客していないときに国税庁を叩かせない</li>
 *   <li>返すのは<b>会社名と所在地だけ</b>。登録番号・法人番号は返さない（客の画面に出さない・PC 側で確定するとき写す）</li>
 *   <li>探し方は PC と同じ {@link CompanyCandidateService}（業務の車道・操作者は {@code counter:端末id}）</li>
 * </ul>
 * <p>別のクラスにした理由は {@link CounterAgentPostalController} と同じ（CounterAgentController は他窓が毎日触る）。
 * 端点を足したら {@code JwtAuthFilter.COUNTER_AGENT_PATHS} にフルパスを 1 行。</p>
 */
@Slf4j
@RestController
@RequestMapping("/counter-agent")
@RequiredArgsConstructor
public class CounterAgentCompanyController {

    private final CounterDeviceService devices;
    private final CompanyCandidateService candidates;
    private final JdbcTemplate jdbc;

    /** iPad に出してよい形（番号を含まない） */
    public record CompanyChoice(String name, String prefectureName, String cityName, String streetNumber,
                                String postCode, boolean closed) {}

    public record CompanyLookupResponse(List<CompanyChoice> candidates, List<CompanyCandidateService.Attempt> attempts) {}

    @GetMapping("/company-lookup")
    public CompanyLookupResponse lookup(HttpServletRequest http,
                                        @RequestParam("sessionId") UUID sessionId,
                                        @RequestParam("name") String name) {
        CounterDeviceService.VerifiedDevice device = devices.verify(http.getHeader("X-Counter-Key"))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です"));
        Integer live = jdbc.queryForObject(
                "SELECT COUNT(*) FROM counter_sessions WHERE id = ? AND device_id = ? AND status = 'IN_PROGRESS'",
                Integer.class, sessionId, device.id());
        if (live == null || live == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "この受付はすでに終了しています");
        }
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("会社名を入力してください");
        }
        var result = candidates.find(NtaLookupService.Caller.business("counter:" + device.id()), name, null, null, null);
        List<CompanyChoice> choices = result.candidates().stream()
                .limit(3)   // iPad は最大 3 件（草稿 ③）
                .map(c -> new CompanyChoice(c.name(), c.prefectureName(), c.cityName(), c.streetNumber(), c.postCode(), c.closed()))
                .toList();
        return new CompanyLookupResponse(choices, result.attempts());
    }
}
