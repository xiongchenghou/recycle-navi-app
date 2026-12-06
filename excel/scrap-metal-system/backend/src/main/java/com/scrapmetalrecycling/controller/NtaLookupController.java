package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationSearchResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationLookupResult;
import com.scrapmetalrecycling.service.CompanyCandidateService;
import com.scrapmetalrecycling.service.CompanySearchService;
import com.scrapmetalrecycling.service.CompanyNameReviewService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.NtaLookupService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 国税庁 Web-API の中継口。
 *
 * <h2>なぜ {@code @RequireRole} を付けないのか</h2>
 * <p>この経路は<b>操作員が伝票を入力している最中に使う</b> —— 相手の登録番号が
 * 生きているかを、その場で確かめるための道具である。ADMIN 限定にすると
 * 現場が使えず、機能そのものが成立しない。{@code RoleAuthInterceptor} は
 * 注解が無いエンドポイントを「JWT があれば通す」と解釈するので、
 * <b>注解を付けないことが仕様</b>（書き忘れではない）。
 * {@code NtaLookupControllerSecurityTest} がこれを機械で固定している。</p>
 *
 * <p>匿名には開かない。国税庁のアプリケーションIDは<b>こちらの資格</b>で、
 * 割当を消費されると全社が止まる。だから {@code JwtAuthFilter} の
 * PUBLIC_PATHS にも VBA 経路にも載せない。</p>
 */
@RestController
@RequestMapping("/nta")
@RequiredArgsConstructor
public class NtaLookupController {

    private final NtaLookupService ntaLookupService;
    private final CurrentActorService currentActorService;
    private final CompanyCandidateService companyCandidateService;
    private final CompanyNameReviewService companyNameReviewService;
    private final CompanySearchService companySearchService;

    /**
     * 使える状態かどうか。アプリケーションIDの発行待ち（1〜1.5か月）の間、
     * 画面がボタンを出すかどうかをこれで決められるようにしてある。
     * <b>IDの値は返さない</b> —— {@code readiness} は接続先の scheme://host だけ。
     */
    @GetMapping("/status")
    public NtaStatus status() {
        return new NtaStatus(ntaLookupService.isConfigured(), ntaLookupService.readiness());
    }

    /** 法人名から法人番号の候補を引く（法人番号システム Web-API v4） */
    @GetMapping("/corporations")
    public CorporationSearchResult corporations(
            @RequestParam("name") String name,
            @RequestParam(name = "prefecture", required = false) String prefecture,
            @RequestParam(name = "mode", required = false) String mode,
            HttpServletRequest request) {
        return ntaLookupService.searchCorporations(
                name, prefecture, NtaLookupService.parseMode(mode), operatorOf(request));
    }

    /**
     * 社名（または番号）から候補を探す（BOARD #55/#61）。番号 → 名前そのまま → 会社の種類を外す →
     * 簡体字を直す → 英語表記、の順に当たるまで試し、似ている順に最大 5 件・登録状況つきで返す。
     * 手順と上限は {@link CompanyCandidateService}。
     *
     * @param region 並べる順の手掛かり（顧客の住所・ナンバーの地名など。国税庁へは送らない）
     */
    @GetMapping("/company-candidates")
    public CompanyCandidateService.Result companyCandidates(
            @RequestParam(name = "name", required = false) String name,
            @RequestParam(name = "number", required = false) String number,
            @RequestParam(name = "prefecture", required = false) String prefecture,
            @RequestParam(name = "region", required = false) String region,
            HttpServletRequest request) {
        if ((name == null || name.isBlank()) && (number == null || number.isBlank())) {
            throw new IllegalArgumentException("会社名か番号を入力してください");
        }
        return companyCandidateService.find(NtaLookupService.Caller.business(operatorOf(request)),
                name, number, prefecture, region);
    }

    /**
     * 開単画面の「登録番号を調べる」全画面（大王 2026-10-15 草稿 v3）。打ったままの名前を種類・前後・核に読み、
     * 国税庁へは 1 回だけ引いて全件（最大 2,000）を一致の強さ順に返す。登録番号（T＋13 桁）ならその番号で引く。
     * 手順は {@link CompanySearchService}。
     *
     * @param closed  閉鎖した法人も含める
     * @param history 旧い名前（変更履歴）でも当てる
     * @param region  並べる順の手掛かり（顧客の住所。国税庁へは送らない）
     */
    @GetMapping("/company-search")
    public CompanySearchService.Result companySearch(
            @RequestParam("q") String q,
            @RequestParam(name = "prefecture", required = false) String prefecture,
            @RequestParam(name = "closed", required = false, defaultValue = "false") boolean closed,
            @RequestParam(name = "history", required = false, defaultValue = "true") boolean history,
            @RequestParam(name = "region", required = false) String region,
            HttpServletRequest request) {
        return companySearchService.search(NtaLookupService.Caller.business(operatorOf(request)),
                q, prefecture, closed, history, region);
    }

    /**
     * 既存の法人客の社名を国税庁で点検した一覧（BOARD #55/#61 ④）。<b>読むだけ</b> —— 顧客は書き換えない。
     * 国税庁へは出網しない（裏のジョブが貯めた控えを返すだけ）。権限はこのコントローラの約束どおり付けない。
     */
    @GetMapping("/company-name-reviews")
    public java.util.Map<String, Object> companyNameReviews() {
        return companyNameReviewService.list();
    }

    /**
     * 登録番号の登録状況を引く（適格請求書発行事業者公表システム Web-API v1）。
     * カンマ・空白・読点区切りで最大10件。分割と正規化はサービス側で行う。
     */
    @GetMapping("/registrations")
    public RegistrationLookupResult registrations(
            @RequestParam("numbers") String numbers,
            HttpServletRequest request) {
        return ntaLookupService.lookupRegistrations(List.of(numbers), operatorOf(request));
    }

    /**
     * 監査ログに残す操作者。国税庁への申請書で「利用者をログで把握できる」と申告するので、
     * ここが空欄になるのは {@code AUTH_ENABLED=false} のローカルだけ（そのときは "-"）。
     */
    private String operatorOf(HttpServletRequest request) {
        return currentActorService.resolve(request)
                .map(CurrentActor::loginCode)
                .filter(code -> code != null && !code.isBlank())
                .orElse("-");
    }

    public record NtaStatus(boolean configured, String readiness) {
    }
}
