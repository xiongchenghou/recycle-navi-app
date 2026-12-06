package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationSearchResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationLookupResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.SearchMode;
import com.scrapmetalrecycling.exception.NtaLookupException;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.NtaLookupService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@code /nta/*} の HTTP 契約。
 *
 * <p>いちばん大事なのは<b>アプリケーションIDがまだ無い状態</b>の振る舞い ——
 * 500 でも 404 でもなく <b>503 と「未設定」の日本語</b>を返し、画面が
 * 「まだ使えません」と案内できること。申請に1〜1.5か月かかるので、
 * その間ずっとこの経路が通常運転になる。</p>
 */
@DisplayName("NtaLookupController: 国税庁照会の HTTP 契約")
class NtaLookupControllerTest {

    /** 本番の固定文言そのもの（宛先ホストも白名単も含まないことが要件） */
    private static final String MESSAGE = "国税庁 Web-API は現在利用できません（サーバ側の設定が未完了です）。";
    private static final String HINT = "アプリケーションIDの発行待ち、または接続設定の見直しが必要です。"
            + "設定が終わると使えるようになります。管理者にお問い合わせください"
            + "（原因の詳細はサーバのログに記録しています）。";

    private MockMvc mvc;
    private NtaLookupService service;
    private CurrentActorService actors;
    private com.scrapmetalrecycling.service.CompanyCandidateService candidates;
    private com.scrapmetalrecycling.service.CompanySearchService companySearch;

    @BeforeEach
    void setUp() {
        service = Mockito.mock(NtaLookupService.class);
        actors = Mockito.mock(CurrentActorService.class);
        candidates = Mockito.mock(com.scrapmetalrecycling.service.CompanyCandidateService.class);
        companySearch = Mockito.mock(com.scrapmetalrecycling.service.CompanySearchService.class);
        mvc = MockMvcBuilders.standaloneSetup(new NtaLookupController(service, actors, candidates,
                Mockito.mock(com.scrapmetalrecycling.service.CompanyNameReviewService.class), companySearch))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    @DisplayName("未設定なら 503 と NTA_NOT_CONFIGURED と日本語の hint")
    void unconfiguredReturns503WithHint() throws Exception {
        Mockito.when(service.searchCorporations(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any()))
                .thenThrow(new NtaLookupException(HttpStatus.SERVICE_UNAVAILABLE, "NTA_NOT_CONFIGURED",
                        MESSAGE, HINT));

        mvc.perform(get("/nta/corporations").param("name", "仁和商事"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value(503))
                .andExpect(jsonPath("$.code").value("NTA_NOT_CONFIGURED"))
                .andExpect(jsonPath("$.error").value(MESSAGE))
                .andExpect(jsonPath("$.hint").value(HINT))
                .andExpect(jsonPath("$.timestamp").exists());
    }

    @Test
    @DisplayName("例外の status がそのまま HTTP に出る（429 も 422 も 500 に丸めない）")
    void exceptionStatusIsPreserved() throws Exception {
        Mockito.when(service.lookupRegistrations(Mockito.any(), Mockito.any()))
                .thenThrow(new NtaLookupException(HttpStatus.TOO_MANY_REQUESTS, "NTA_RATE_LIMITED",
                        "国税庁 Web-API のアクセス制限中です。", "時間をおいてからお試しください。"));

        mvc.perform(get("/nta/registrations").param("numbers", "T1234567890123"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("NTA_RATE_LIMITED"));

        Mockito.when(service.searchCorporations(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any()))
                .thenThrow(new NtaLookupException(HttpStatus.UNPROCESSABLE_ENTITY, "NTA_TOO_MANY_RESULTS",
                        "該当する法人が多すぎます。", "都道府県で絞り込んでください。"));
        mvc.perform(get("/nta/corporations").param("name", "商事"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("NTA_TOO_MANY_RESULTS"));
    }

    @Test
    @DisplayName("会社候補: 名前も番号も無ければ 400（国税庁へ出ない）・あれば業務の車道で渡す（BOARD #55/#61）")
    void companyCandidates() throws Exception {
        mvc.perform(get("/nta/company-candidates"))
                .andExpect(status().isBadRequest());
        Mockito.verifyNoInteractions(candidates);

        Mockito.when(candidates.find(Mockito.any(), Mockito.eq("ｸｰﾙｽﾞ㈱"), Mockito.isNull(), Mockito.isNull(), Mockito.eq("横浜")))
                .thenReturn(new com.scrapmetalrecycling.service.CompanyCandidateService.Result(java.util.List.of(), java.util.List.of(), false));
        mvc.perform(get("/nta/company-candidates").param("name", "ｸｰﾙｽﾞ㈱").param("region", "横浜"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.candidates").isArray());
        Mockito.verify(candidates).find(Mockito.argThat(c -> c.lane() == NtaLookupService.Lane.BUSINESS),
                Mockito.eq("ｸｰﾙｽﾞ㈱"), Mockito.isNull(), Mockito.isNull(), Mockito.eq("横浜"));
    }

    @Test
    @DisplayName("name が無ければ 400 と日本語（サービスは呼ばない）")
    void missingNameIsRejectedInJapanese() throws Exception {
        mvc.perform(get("/nta/corporations"))
                .andExpect(status().isBadRequest())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("必須パラメータ")));

        Mockito.verify(service, Mockito.never())
                .searchCorporations(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any());
    }

    @Test
    @DisplayName("mode が知らない語なら 400（既定は部分一致）")
    void unknownModeIsRejected() throws Exception {
        mvc.perform(get("/nta/corporations").param("name", "仁和商事").param("mode", "sideways"))
                .andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("操作者の loginCode がサービスへ渡る")
    void passesLoginCodeToService() throws Exception {
        Mockito.when(actors.resolve(Mockito.any())).thenReturn(Optional.of(
                new CurrentActor(7L, "makoto", "誠", "OPERATOR", Set.of())));
        Mockito.when(service.searchCorporations(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any()))
                .thenReturn(new CorporationSearchResult(List.of(), 0, false, "2026-09-01"));

        mvc.perform(get("/nta/corporations")
                        .param("name", "仁和商事").param("prefecture", "14").param("mode", "prefix"))
                .andExpect(status().isOk());

        ArgumentCaptor<String> name = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> prefecture = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<SearchMode> mode = ArgumentCaptor.forClass(SearchMode.class);
        ArgumentCaptor<String> operator = ArgumentCaptor.forClass(String.class);
        Mockito.verify(service).searchCorporations(
                name.capture(), prefecture.capture(), mode.capture(), operator.capture());

        assertThat(name.getValue()).isEqualTo("仁和商事");
        assertThat(prefecture.getValue()).isEqualTo("14");
        assertThat(mode.getValue()).isEqualTo(SearchMode.PREFIX);
        assertThat(operator.getValue()).isEqualTo("makoto");
    }

    @Test
    @DisplayName("未認証（AUTH_ENABLED=false のローカル）は操作者が \"-\"")
    void unauthenticatedOperatorIsDash() throws Exception {
        Mockito.when(actors.resolve(Mockito.any())).thenReturn(Optional.empty());
        Mockito.when(service.lookupRegistrations(Mockito.any(), Mockito.any()))
                .thenReturn(new RegistrationLookupResult(List.of(), "2026-09-01"));

        mvc.perform(get("/nta/registrations").param("numbers", "T1234567890123"))
                .andExpect(status().isOk());

        ArgumentCaptor<List<String>> numbers = ArgumentCaptor.forClass(List.class);
        ArgumentCaptor<String> operator = ArgumentCaptor.forClass(String.class);
        Mockito.verify(service).lookupRegistrations(numbers.capture(), operator.capture());

        assertThat(numbers.getValue()).containsExactly("T1234567890123");
        assertThat(operator.getValue()).isEqualTo("-");
    }

    @Test
    @DisplayName("/nta/status は configured と readiness を返す（IDそのものは返さない）")
    void statusShape() throws Exception {
        Mockito.when(service.isConfigured()).thenReturn(false);
        Mockito.when(service.readiness()).thenReturn(
                "NOT_CONFIGURED: app.nta.app-id が未設定（国税庁へ申請中）。/nta/* は 503 を返します");

        mvc.perform(get("/nta/status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.configured").value(false))
                .andExpect(jsonPath("$.readiness").value(
                        "NOT_CONFIGURED: app.nta.app-id が未設定（国税庁へ申請中）。/nta/* は 503 を返します"));
    }

    @Test
    @DisplayName("登録番号しらべ: 打ったままの名前・県・閉鎖・旧名称・地域をそのまま渡す（既定は 閉鎖を含めない・旧名称を含める）")
    void companySearchPassesParams() throws Exception {
        Mockito.when(companySearch.search(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.anyBoolean(),
                Mockito.anyBoolean(), Mockito.any())).thenReturn(new com.scrapmetalrecycling.service.CompanySearchService.Result(
                new com.scrapmetalrecycling.service.CompanySearchService.Query("株式会社ソレイユ", "KK", "PRE", "ソレイユ", null),
                java.util.List.of(), 0, false, java.util.List.of(), com.scrapmetalrecycling.util.LegalForm.TYPES));
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/nta/company-search")
                        .param("q", "株式会社ソレイユ").param("prefecture", "23").param("region", "愛知県大府市"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.query.core").value("ソレイユ"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.legalForms[0].full").value("株式会社"));
        Mockito.verify(companySearch).search(Mockito.any(), Mockito.eq("株式会社ソレイユ"), Mockito.eq("23"),
                Mockito.eq(false), Mockito.eq(true), Mockito.eq("愛知県大府市"));
    }
}
