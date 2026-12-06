package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.controller.CameraAgentController;
import com.scrapmetalrecycling.controller.ScaleAgentController;
import com.scrapmetalrecycling.controller.ScannerAgentController;
import com.scrapmetalrecycling.controller.YardAgentController;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CameraRelayQueue;
import com.scrapmetalrecycling.service.YardPlateLookService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import com.scrapmetalrecycling.service.ScaleCommandQueue;
import com.scrapmetalrecycling.service.ScaleHistoryIngestService;
import com.scrapmetalrecycling.service.ScaleHistoryRecorder;
import com.scrapmetalrecycling.service.ScaleReadingHub;
import com.scrapmetalrecycling.service.ScannerAgentConfigurationService;
import com.scrapmetalrecycling.service.YardAgentHeartbeatService;
import com.scrapmetalrecycling.service.YardVehicleEventService;
import com.scrapmetalrecycling.service.YardVehicleReadService;
import com.scrapmetalrecycling.service.YardWaitingSnapshotService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * 常駐代理の通路（秤・来場カメラ・監視カメラ・スキャナ）は、<b>経路の書き方を変えても</b>鍵なしでハンドラへ届かない
 * （A 審 #1521 issuecomment-6783688180）。
 *
 * <p>{@link JwtAuthFilter} は {@code getRequestURI()} の文字列を完全一致で見るが、Spring MVC の照合は
 * {@code ;x} のセグメント引数などを外して照合する。だから変種は鍵の検査を通らず JWT の分岐へ落ち、
 * <b>ログイン済みの社員の JWT</b>でハンドラまで届き得た。ここではその社員の JWT を持たせて、
 * 変種のどれでもハンドラの後ろ（サービスの mock）に一度も触れないことを確かめる。</p>
 */
@DisplayName("代理の通路：経路の変種で鍵を迂回できない")
class AgentChannelPathVariantTest {
    private static final String SECRET = "test-secret-for-agent-channel-variants-0123456789abcdef";

    private CameraRelayQueue relay;
    private ScaleReadingHub hub;
    private ScaleCommandQueue scaleCommands;
    private ScaleHistoryRecorder scaleHistory;
    private ScaleHistoryIngestService scaleJournal;
    private YardAgentHeartbeatService yardHeartbeats;
    private YardVehicleEventService yardEvents;
    private YardWaitingSnapshotService yardWaiting;
    private YardVehicleReadService yardReads;
    private CustomerIdScanJobService scanJobs;
    private MockMvc mvc;
    private String operatorJwt;

    @BeforeEach
    void setUp() {
        relay = mock(CameraRelayQueue.class);
        hub = mock(ScaleReadingHub.class);
        scaleCommands = mock(ScaleCommandQueue.class);
        scaleHistory = mock(ScaleHistoryRecorder.class);
        scaleJournal = mock(ScaleHistoryIngestService.class);
        yardHeartbeats = mock(YardAgentHeartbeatService.class);
        yardEvents = mock(YardVehicleEventService.class);
        yardWaiting = mock(YardWaitingSnapshotService.class);
        yardReads = mock(YardVehicleReadService.class);
        scanJobs = mock(CustomerIdScanJobService.class);

        JwtUtil jwt = new JwtUtil(SECRET, 3_600_000L);
        AuthService auth = mock(AuthService.class);
        when(auth.getJwtUtil()).thenReturn(jwt);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(epoch.currentFresh()).thenReturn(1L);
        operatorJwt = jwt.generateToken(42L, "社員", "OPERATOR", 1L);

        var filter = new JwtAuthFilter(auth, epoch, true, "vba-key", true, "scanner-key-0123456789", "yard-key-0123456789");
        filter.setScaleAgentKey("scale-key-0123456789");
        filter.setCameraAgentKey("camera-key-0123456789");

        mvc = MockMvcBuilders.standaloneSetup(
                        new CameraAgentController(relay, mock(YardPlateLookService.class), mock(com.scrapmetalrecycling.service.YardLookFrameKeeper.class)),
                        new ScaleAgentController(hub, scaleCommands, scaleHistory, scaleJournal),
                        new YardAgentController(yardHeartbeats, yardEvents, yardWaiting, yardReads),
                        new ScannerAgentController(scanJobs, mock(ScannerAgentConfigurationService.class), 25_000L))
                .addInterceptors(filter, new RoleAuthInterceptor())
                .build();
    }

    private boolean anyServiceTouched() {
        for (Object m : new Object[]{relay, hub, scaleCommands, scaleHistory, scaleJournal,
                yardHeartbeats, yardEvents, yardWaiting, yardReads, scanJobs}) {
            if (!mockingDetails(m).getInvocations().isEmpty()) return true;
        }
        return false;
    }

    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {
            // セグメント引数（Spring は照合で外す）
            "/camera-agent/commands;x", "/camera-agent/command-result;x", "/camera-agent;x/commands",
            "/scale-agent/reading;x", "/scale-agent/commands;x", "/scale-agent/command-result;jsessionid=1",
            "/yard-agent/heartbeat;x", "/yard-agent/events;x", "/yard-agent/waiting;x",
            "/scanner-agent/poll;x",
            // 結尾の斜線・二重斜線・大小文字・%エンコード
            "/camera-agent/commands/", "//camera-agent/commands", "/camera-agent//commands",
            "/Camera-Agent/commands", "/camera-agent/%63ommands", "/scale-agent/%72eading",
            "/yard-agent/%65vents", "/scanner-agent/%70oll",
    })
    void variantsWithAnOperatorJwtNeverReachTheAgentHandler(String path) throws Exception {
        MvcResult r;
        try {
            r = mvc.perform(post(path)
                            .header("Authorization", "Bearer " + operatorJwt)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"id\":\"00000000-0000-0000-0000-000000000001\",\"ok\":true}"))
                    .andReturn();
        } catch (jakarta.servlet.ServletException e) {
            // ハンドラの中で落ちた＝届いている（空の mock の戻り値で NPE など）
            throw new AssertionError(path + " がハンドラまで届いた（中で例外: " + e.getCause() + "）", e);
        }
        assertThat(anyServiceTouched()).as("%s がハンドラの後ろへ届いた（status=%d）", path, r.getResponse().getStatus()).isFalse();
        assertThat(r.getResponse().getStatus()).as(path).isIn(400, 401, 403, 404, 405);
    }

    @org.junit.jupiter.api.Test
    void theRealKeyOnTheRealPathStillReachesTheHandler() throws Exception {
        when(relay.complete(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.anyBoolean(),
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any())).thenReturn(true);
        MvcResult r = mvc.perform(post("/camera-agent/command-result")
                        .header("X-Camera-Key", "camera-key-0123456789")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"00000000-0000-0000-0000-000000000001\",\"ok\":true}"))
                .andReturn();
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        assertThat(anyServiceTouched()).isTrue();
    }

    @org.junit.jupiter.api.Test
    void theScreensStatusEndpointStillOpensWithAJwt() throws Exception {
        MvcResult r = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/scanner-agent/status")
                        .header("Authorization", "Bearer " + operatorJwt))
                .andReturn();
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
    }

    // ── 注解の守衛（A 審 #1526 意見①）──────────────────────────────────────────
    // スキャナは方法ごとに注解を付けたので、1 本外しても上の変種の試験は緑のままだった。
    // 両方向で縛る: (1) 代理の端点は全部注解を持つ（画面が JWT で読む /status だけ除く）
    //               (2) 注解を持つ端点は、正しい鍵で本物の経路を叩けばハンドラまで届く（鍵の表から漏れていない）

    private static final java.util.Map<Class<?>, String> CHANNEL_OF = java.util.Map.of(
            CameraAgentController.class, "cameraAgentChannel",
            ScaleAgentController.class, "scaleAgentChannel",
            YardAgentController.class, "yardAgentChannel",
            ScannerAgentController.class, "scannerAgentChannel");
    private static final java.util.Map<String, String[]> KEY_OF = java.util.Map.of(
            "cameraAgentChannel", new String[]{"X-Camera-Key", "camera-key-0123456789"},
            "scaleAgentChannel", new String[]{"X-Scale-Key", "scale-key-0123456789"},
            "yardAgentChannel", new String[]{"X-Yard-Key", "yard-key-0123456789"},
            "scannerAgentChannel", new String[]{"X-Scanner-Key", "scanner-key-0123456789"});
    /** 画面が JWT で読む端点。注解を付けてはいけない。 */
    private static final java.util.Set<String> SCREEN_ENDPOINTS = java.util.Set.of("GET /scanner-agent/status");

    private record Endpoint(String channel, org.springframework.web.bind.annotation.RequestMethod verb, String path) {
        String label() { return verb + " " + path; }
    }

    /** 代理の 4 つの controller の端点を全部（注解の有無を問わず）。channel は注解が無ければ null。 */
    private static java.util.List<Endpoint> endpoints() {
        var out = new java.util.ArrayList<Endpoint>();
        for (var e : CHANNEL_OF.entrySet()) {
            Class<?> type = e.getKey();
            var classMapping = org.springframework.core.annotation.AnnotatedElementUtils.findMergedAnnotation(
                    type, org.springframework.web.bind.annotation.RequestMapping.class);
            String base = classMapping == null || classMapping.path().length == 0 ? "" : classMapping.path()[0];
            for (var m : type.getDeclaredMethods()) {
                var mapping = org.springframework.core.annotation.AnnotatedElementUtils.findMergedAnnotation(
                        m, org.springframework.web.bind.annotation.RequestMapping.class);
                if (mapping == null) continue;
                // 動詞を書かない @RequestMapping は全動詞を受けるのに、下の for では 1 件も数えられず
                // 守衛から黙って消える（A 審 #1528 意見）。数えられない形は赤で止める
                if (mapping.method().length == 0) {
                    throw new AssertionError(type.getSimpleName() + "." + m.getName()
                            + " の @RequestMapping に動詞が無い（守衛が数えられない）。@GetMapping 等で動詞を明示すること");
                }
                // 門番と同じ読み方（合成注解も読む）。別の読み方をすると守衛だけ緑になる
                AgentChannelOnly a = RoleAuthInterceptor.agentChannelOf(m, type);
                for (String sub : mapping.path().length == 0 ? new String[]{""} : mapping.path()) {
                    for (var verb : mapping.method()) {
                        out.add(new Endpoint(a == null ? null : a.value(), verb, base + sub));
                    }
                }
            }
        }
        return out;
    }

    @org.junit.jupiter.api.Test
    void everyAgentEndpointCarriesItsChannelAnnotationExceptTheScreensStatus() {
        var all = endpoints();
        // 母数（空振りの緑を防ぐ）: 4 つの controller で 19 本以上
        assertThat(all).hasSizeGreaterThanOrEqualTo(19);
        for (Endpoint e : all) {
            if (SCREEN_ENDPOINTS.contains(e.label())) {
                assertThat(e.channel()).as("%s は画面が JWT で読む。注解を付けると画面が 403 になる", e.label()).isNull();
                continue;
            }
            Class<?> owner = CHANNEL_OF.keySet().stream()
                    .filter(c -> e.path().startsWith(c.getAnnotation(org.springframework.web.bind.annotation.RequestMapping.class).value()[0]))
                    .findFirst().orElseThrow();
            assertThat(e.channel()).as("%s に @AgentChannelOnly が無い（鍵なしで JWT から届く）", e.label())
                    .isEqualTo(CHANNEL_OF.get(owner));
        }
        assertThat(all.stream().map(Endpoint::label)).containsAll(SCREEN_ENDPOINTS);
    }

    @org.junit.jupiter.api.Test
    void everyAnnotatedEndpointStillOpensWithItsOwnKey() throws Exception {
        var annotated = endpoints().stream().filter(e -> e.channel() != null).toList();
        assertThat(annotated).hasSizeGreaterThanOrEqualTo(18);
        for (Endpoint e : annotated) {
            // 伝票印刷の jobId は数字だけを鍵の通路に入れる（JwtAuthFilter.isScannerAgentPath）。数字ならどの端点でも形が通る
            String path = e.path().replaceAll("\\{[^}]+}", "1");
            String[] key = KEY_OF.get(e.channel());
            var req = org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                    .request(org.springframework.http.HttpMethod.valueOf(e.verb().name()), path)
                    .header(key[0], key[1])
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{}");
            int status;
            try {
                status = mvc.perform(req).andReturn().getResponse().getStatus();
            } catch (jakarta.servlet.ServletException reached) {
                continue; // ハンドラの中で落ちた＝届いている
            }
            assertThat(status).as("%s を正しい鍵で叩いて %d（鍵の経路表から漏れている？）", e.label(), status)
                    .isNotIn(401, 403, 404, 405);
        }
    }
}
