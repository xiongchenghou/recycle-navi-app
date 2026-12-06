package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.controller.ScannerAgentController;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import com.scrapmetalrecycling.service.ScannerAgentConfigurationService;
import com.scrapmetalrecycling.service.StoreAgentModule;
import com.scrapmetalrecycling.service.StoreAgentService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * 店舗アプリ 第 2 期: 店舗アプリが動かすスキャナ代理は、共有鍵ではなく端末の鍵（{@code X-Store-Agent-Key}）で
 * {@code /scanner-agent/*} を叩く。🔴 いま印刷・スキャンの租約を持つ PC だけ通す（裁定 34 をサーバーで止める）。
 * 共有鍵の旧代理の通路はそのまま。
 */
@DisplayName("スキャナ代理の通路: 店舗アプリの鍵は租約を持つ PC だけ")
class StoreAgentScannerChannelTest {
    private static final String SECRET = "test-secret-for-store-agent-scanner-0123456789abcdef";

    private StoreAgentService storeAgents;
    private CustomerIdScanJobService scanJobs;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        storeAgents = mock(StoreAgentService.class);
        scanJobs = mock(CustomerIdScanJobService.class);
        AuthService auth = mock(AuthService.class);
        when(auth.getJwtUtil()).thenReturn(new JwtUtil(SECRET, 3_600_000L));
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        var filter = new JwtAuthFilter(auth, epoch, true, "vba-key", true, "scanner-key-0123456789", "yard-key-0123456789");
        filter.setStoreAgents(storeAgents);
        when(storeAgents.holdsModule("term1.holder", StoreAgentModule.PRINT_SCAN)).thenReturn(true);
        when(storeAgents.holdsModule("term1.standby", StoreAgentModule.PRINT_SCAN)).thenReturn(false);
        mvc = MockMvcBuilders.standaloneSetup(
                        new ScannerAgentController(scanJobs, mock(ScannerAgentConfigurationService.class), 25_000L))
                .addInterceptors(filter, new RoleAuthInterceptor())
                .build();
    }

    private int poll(String header, String value) throws Exception {
        try {
            return mvc.perform(post("/scanner-agent/poll").header(header, value)
                    .contentType(MediaType.APPLICATION_JSON).content("{\"agentId\":\"PC\"}")).andReturn().getResponse().getStatus();
        } catch (jakarta.servlet.ServletException reached) {
            return 200;   // ハンドラの中で落ちた＝通路は通った
        }
    }

    @Test
    @DisplayName("租約を持つ PC の鍵は通る")
    void holderPasses() throws Exception {
        assertThat(poll("X-Store-Agent-Key", "term1.holder")).isNotIn(401, 403);
    }

    @Test
    @DisplayName("待機中の PC の鍵は 403・スキャナの仕事に触れない")
    void standbyIsRejected() throws Exception {
        assertThat(poll("X-Store-Agent-Key", "term1.standby")).isEqualTo(403);
        assertThat(mockingDetails(scanJobs).getInvocations()).isEmpty();
    }

    @Test
    @DisplayName("共有鍵の旧代理は今のまま通る・違う共有鍵は 403")
    void legacySharedKeyUnchanged() throws Exception {
        assertThat(poll("X-Scanner-Key", "scanner-key-0123456789")).isNotIn(401, 403);
        assertThat(poll("X-Scanner-Key", "wrong")).isEqualTo(403);
    }

    @Test
    @DisplayName("照合の仕組みが無ければ店舗アプリの鍵は通さない（fail-closed）")
    void withoutStoreAgentsFailsClosed() throws Exception {
        AuthService auth = mock(AuthService.class);
        when(auth.getJwtUtil()).thenReturn(new JwtUtil(SECRET, 3_600_000L));
        var filter = new JwtAuthFilter(auth, mock(AuthTokenEpochService.class), true, "vba-key", true, "scanner-key-0123456789", "yard-key-0123456789");
        mvc = MockMvcBuilders.standaloneSetup(
                        new ScannerAgentController(scanJobs, mock(ScannerAgentConfigurationService.class), 25_000L))
                .addInterceptors(filter, new RoleAuthInterceptor()).build();
        assertThat(poll("X-Store-Agent-Key", "term1.holder")).isEqualTo(403);
    }
}
