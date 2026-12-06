package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationSearchResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationLookupResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.SearchMode;
import com.scrapmetalrecycling.exception.LookupDeviceException;
import com.scrapmetalrecycling.exception.NtaLookupException;
import com.scrapmetalrecycling.service.LookupDeviceService;
import com.scrapmetalrecycling.service.LookupDeviceService.Activation;
import com.scrapmetalrecycling.service.LookupDeviceService.LookupPrincipal;
import com.scrapmetalrecycling.service.NtaLookupService;
import com.scrapmetalrecycling.service.NtaLookupService.Caller;
import com.scrapmetalrecycling.service.NtaLookupService.Lane;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@code /company-lookup/*} の HTTP 契約（会社しらべの端末通路）。
 *
 * <ul>
 *   <li>登録に成功したら令牌は <b>httpOnly の Cookie</b> でだけ渡す（本文には出さない）。
 *       Path を {@code /api/company-lookup} に絞り、他の端点へは付いて行かない</li>
 *   <li>照会は {@code NtaLookupService} の <b>LOOKUP 車道</b>を通る（actor = device:id）</li>
 *   <li>応答体は {@code /nta/*} と同じ形（前端が同じ型を使えるように）</li>
 * </ul>
 */
@DisplayName("CompanyLookupController: 端末通路の HTTP 契約")
class CompanyLookupControllerTest {

    private MockMvc mvc;
    private LookupDeviceService devices;
    private NtaLookupService nta;

    private static final LookupPrincipal PRINCIPAL = new LookupPrincipal(7L, "事務所のパソコン");

    @BeforeEach
    void setUp() {
        devices = Mockito.mock(LookupDeviceService.class);
        nta = Mockito.mock(NtaLookupService.class);
        mvc = MockMvcBuilders.standaloneSetup(new CompanyLookupController(devices, nta, true))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    @DisplayName("登録成功: 令牌は httpOnly/Secure/SameSite=Lax/Path=/api/company-lookup/180日 の Cookie でだけ渡す")
    void activateSetsCookieOnly() throws Exception {
        Mockito.when(devices.activate(Mockito.eq("KAISHA-ABCD-EFGH"), Mockito.any(), Mockito.any()))
                .thenReturn(new Activation("tok_secret_value_0123456789", PRINCIPAL));

        MvcResult result = mvc.perform(post("/company-lookup/activate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"KAISHA-ABCD-EFGH\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deviceLabel").value("事務所のパソコン"))
                .andExpect(jsonPath("$.deviceId").value(7))
                .andReturn();

        String setCookie = result.getResponse().getHeader("Set-Cookie");
        assertThat(setCookie).isNotNull()
                .startsWith("lookup_device=tok_secret_value_0123456789")
                .contains("Path=/api/company-lookup")
                .contains("Max-Age=15552000")
                .contains("HttpOnly")
                .contains("Secure")
                .contains("SameSite=Lax");
        assertThat(result.getResponse().getContentAsString())
                .as("令牌は本文に出さない").doesNotContain("tok_secret_value");
    }

    @Test
    @DisplayName("登録失敗: 401 と code=LOOKUP_CODE_INVALID の固定文（Cookie は付かない）")
    void activateRejectedIs401() throws Exception {
        Mockito.when(devices.activate(Mockito.any(), Mockito.any(), Mockito.any()))
                .thenThrow(new LookupDeviceException(HttpStatus.UNAUTHORIZED, "LOOKUP_CODE_INVALID",
                        "登録コードが違うか、期限切れです。"));

        MvcResult result = mvc.perform(post("/company-lookup/activate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"KAISHA-ZZZZ-ZZZZ\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.error").value("LOOKUP_CODE_INVALID"))
                .andExpect(jsonPath("$.message").value("登録コードが違うか、期限切れです。"))
                .andReturn();
        assertThat(result.getResponse().getHeader("Set-Cookie")).isNull();
    }

    @Test
    @DisplayName("登録の回数制限は 429 のまま出る（500 に丸めない）")
    void activateThrottledIs429() throws Exception {
        Mockito.when(devices.activate(Mockito.any(), Mockito.any(), Mockito.any()))
                .thenThrow(new LookupDeviceException(HttpStatus.TOO_MANY_REQUESTS, "LOOKUP_ACTIVATE_THROTTLED", "しばらく待ってください。"));

        mvc.perform(post("/company-lookup/activate")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"code\":\"x\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.error").value("LOOKUP_ACTIVATE_THROTTLED"));
    }

    @Test
    @DisplayName("登録の IP は X-Real-IP → X-Forwarded-For の先頭 → remoteAddr の順で取る")
    void activateUsesClientIpBehindProxy() throws Exception {
        Mockito.when(devices.activate(Mockito.any(), Mockito.any(), Mockito.any()))
                .thenReturn(new Activation("t", PRINCIPAL));

        mvc.perform(post("/company-lookup/activate")
                        .header("X-Forwarded-For", "203.0.113.5, 10.0.0.1")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"code\":\"KAISHA-ABCD-EFGH\"}"))
                .andExpect(status().isOk());
        ArgumentCaptor<String> ip = ArgumentCaptor.forClass(String.class);
        Mockito.verify(devices).activate(Mockito.any(), ip.capture(), Mockito.any());
        assertThat(ip.getValue()).isEqualTo("203.0.113.5");
    }

    @Test
    @DisplayName("/session は端末名と国税庁の設定状態を返す（令牌もハッシュも返さない）")
    void sessionShape() throws Exception {
        Mockito.when(nta.isConfigured()).thenReturn(true);

        mvc.perform(get("/company-lookup/session").requestAttr("lookupPrincipal", PRINCIPAL))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deviceId").value(7))
                .andExpect(jsonPath("$.deviceLabel").value("事務所のパソコン"))
                .andExpect(jsonPath("$.ntaConfigured").value(true));
    }

    @Test
    @DisplayName("端末の身元が request に無ければ 401（フィルタを迂回した形を 500 にしない）")
    void missingPrincipalIs401() throws Exception {
        mvc.perform(get("/company-lookup/session"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("LOOKUP_DEVICE_REQUIRED"));
        Mockito.verifyNoInteractions(nta);
    }

    @Test
    @DisplayName("法人名検索は LOOKUP 車道・actor=device:<id> で NtaLookupService へ渡る")
    void corporationsGoThroughLookupLane() throws Exception {
        Mockito.when(nta.searchCorporationsAs(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any()))
                .thenReturn(new CorporationSearchResult(List.of(), 0, false, "2026-09-01"));

        mvc.perform(get("/company-lookup/corporations")
                        .requestAttr("lookupPrincipal", PRINCIPAL)
                        .param("name", "鈴木工業").param("prefecture", "14203").param("mode", "prefix"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hits").isArray())
                .andExpect(jsonPath("$.truncated").value(false));

        ArgumentCaptor<Caller> caller = ArgumentCaptor.forClass(Caller.class);
        ArgumentCaptor<String> name = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> prefecture = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<SearchMode> mode = ArgumentCaptor.forClass(SearchMode.class);
        Mockito.verify(nta).searchCorporationsAs(caller.capture(), name.capture(), prefecture.capture(), mode.capture());
        assertThat(caller.getValue()).isEqualTo(new Caller("device:7", Lane.LOOKUP));
        assertThat(name.getValue()).isEqualTo("鈴木工業");
        assertThat(prefecture.getValue()).isEqualTo("14203");
        assertThat(mode.getValue()).isEqualTo(SearchMode.PREFIX);
    }

    @Test
    @DisplayName("登録番号の照会も LOOKUP 車道で渡る。NtaLookupException の status はそのまま出る")
    void registrationsGoThroughLookupLane() throws Exception {
        Mockito.when(nta.lookupRegistrationsAs(Mockito.any(), Mockito.any()))
                .thenReturn(new RegistrationLookupResult(List.of(), "2026-09-01"));

        mvc.perform(get("/company-lookup/registrations")
                        .requestAttr("lookupPrincipal", PRINCIPAL).param("numbers", "T1234567890123"))
                .andExpect(status().isOk());

        ArgumentCaptor<Caller> caller = ArgumentCaptor.forClass(Caller.class);
        ArgumentCaptor<List<String>> numbers = ArgumentCaptor.forClass(List.class);
        Mockito.verify(nta).lookupRegistrationsAs(caller.capture(), numbers.capture());
        assertThat(caller.getValue()).isEqualTo(new Caller("device:7", Lane.LOOKUP));
        assertThat(numbers.getValue()).containsExactly("T1234567890123");

        Mockito.when(nta.lookupRegistrationsAs(Mockito.any(), Mockito.any()))
                .thenThrow(new NtaLookupException(HttpStatus.TOO_MANY_REQUESTS, "NTA_LOCAL_RATE_LIMITED",
                        "短時間に照会しすぎています。", "1分ほど待ってください。"));
        mvc.perform(get("/company-lookup/registrations")
                        .requestAttr("lookupPrincipal", PRINCIPAL).param("numbers", "T1234567890123"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("NTA_LOCAL_RATE_LIMITED"))
                .andExpect(jsonPath("$.hint").value("1分ほど待ってください。"));
    }

    @Test
    @DisplayName("name が無い・mode が知らない語なら 400（サービスは呼ばない）")
    void badQueryIs400() throws Exception {
        mvc.perform(get("/company-lookup/corporations").requestAttr("lookupPrincipal", PRINCIPAL))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/company-lookup/corporations").requestAttr("lookupPrincipal", PRINCIPAL)
                        .param("name", "鈴木").param("mode", "sideways"))
                .andExpect(status().isBadRequest());
        Mockito.verifyNoInteractions(nta);
    }
}
