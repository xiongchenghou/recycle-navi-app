package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.controller.CounterAgentController;
import com.scrapmetalrecycling.controller.CounterController;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.util.JwtUtil;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.Base64;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** 明細の確認（V134）を<b>本物の JWT 門・設備資格の白名単・例外ハンドラ</b>を通して、HTTP で一周させる（実 PG）。 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("明細の確認: HTTP の一周（iPad の確認 → PC の状態 → PC が閉じる）")
class CounterDetailConfirmationHttpIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final JwtUtil JWT = new JwtUtil("detail-confirm-test-secret-0123456789abcdef", 3_600_000L);
    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID device, session;
    private MockMvc agentMvc, pcMvc;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void prepare() throws Exception {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices CASCADE");
        device = UUID.randomUUID(); session = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DETAILS','IN_PROGRESS',?,"
                + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '3 minutes')", session, device,
                "{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":65562}}");
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 3, 40);
        var devices = mock(CounterDeviceService.class);
        when(devices.verify("device-test")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(device, "合成端末", "PRIMARY")));
        var actors = mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenReturn(new CurrentActor(1L, "owner", "担当", "OPERATOR", Set.of()));
        agentMvc = mvc(new CounterAgentController(devices, sessions, new CounterSignatureService(jdbc),
                mock(CustomerIdDocumentIntakeService.class), mock(CounterShiftService.class), mock(CounterTestScanService.class), 0L));
        pcMvc = mvc(new CounterController(sessions, null, mock(CounterShiftService.class), mock(CustomerIdDocumentIntakeService.class),
                mock(CounterSignatureService.class), mock(SlipLegalLedgerService.class), mock(CounterIdAutoTranscribeService.class),
                mock(CounterDeviceService.class), mock(CounterCodeHasher.class), actors));
    }

    private MockMvc mvc(Object controller) {
        var auth = mock(AuthService.class); var epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT); when(epoch.currentFresh()).thenReturn(1L);
        return MockMvcBuilders.standaloneSetup(controller)
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }
    private static String token() { return "Bearer " + JWT.generateToken(1L, "owner", "OPERATOR", 1L); }
    private String body(String rev, long total) {
        String png = Base64.getEncoder().encodeToString(new byte[]{(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 1, 2, 3});
        return "{\"sessionId\":\"" + session + "\",\"rev\":\"" + rev + "\",\"total\":" + total + ",\"imagePngBase64\":\"" + png
                + "\",\"imageWidth\":700,\"imageHeight\":240,\"pointCount\":30,\"strokeCount\":2}";
    }

    @Test @DisplayName("設備資格だけが確認を送れる。JWT だけ・資格なしは通らない")
    void deviceKeyIsRequired() throws Exception {
        agentMvc.perform(post("/counter-agent/detail-confirmation").contentType("application/json").content(body("r1", 65562)))
                .andExpect(status().isForbidden());
        agentMvc.perform(post("/counter-agent/detail-confirmation").header("Authorization", token())
                .contentType("application/json").content(body("r1", 65562))).andExpect(status().is4xxClientError());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_detail_confirmations", Integer.class)).isZero();
    }

    @Test @DisplayName("iPad の確認（204）→ PC は 済・署名あり・iPad 表示中 → 古い版は 409 → PC が閉じる（204・二度押しも 204）→ 閉じた状態")
    void roundTrip() throws Exception {
        agentMvc.perform(post("/counter-agent/detail-confirmation").header("X-Counter-Key", "device-test")
                .contentType("application/json").content(body("OLD", 65562))).andExpect(status().isConflict());
        agentMvc.perform(post("/counter-agent/detail-confirmation").header("X-Counter-Key", "device-test")
                .contentType("application/json").content(body("r1", 65562))).andExpect(status().isNoContent());

        pcMvc.perform(get("/counter/sessions/" + session + "/detail-confirmation")).andExpect(status().isUnauthorized());
        var view = JSON.readTree(pcMvc.perform(get("/counter/sessions/" + session + "/detail-confirmation").header("Authorization", token()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(view.path("kind").asText()).isEqualTo("SALE");
        assertThat(view.path("hasSignature").asBoolean()).isTrue();
        assertThat(view.path("ipadShowing").asBoolean()).isTrue();
        assertThat(view.path("confirmedTotal").asLong()).isEqualTo(65562);
        // 署名画像は PNG のまま
        byte[] png = pcMvc.perform(get("/counter/sessions/" + session + "/detail-confirmation/signature").header("Authorization", token()))
                .andExpect(status().isOk()).andExpect(content().contentType("image/png")).andReturn().getResponse().getContentAsByteArray();
        assertThat(png[1]).isEqualTo((byte) 'P');

        pcMvc.perform(post("/counter/sessions/" + session + "/close-ipad")).andExpect(status().isUnauthorized());
        pcMvc.perform(post("/counter/sessions/" + session + "/close-ipad").header("Authorization", token())).andExpect(status().isNoContent());
        pcMvc.perform(post("/counter/sessions/" + session + "/close-ipad").header("Authorization", token())).andExpect(status().isNoContent());
        var closed = JSON.readTree(pcMvc.perform(get("/counter/sessions/" + session + "/detail-confirmation").header("Authorization", token()))
                .andReturn().getResponse().getContentAsString());
        assertThat(closed.path("ipadShowing").asBoolean()).isFalse();
        assertThat(closed.path("closedReason").asText()).isEqualTo("PC_CLOSED");
    }

    @Test @DisplayName("裁定 253〔仮番〕: 印刷を出した合図・再表示は PC のログインが要る。秒読み→印刷成功で閉じる→再表示→自分で閉じたら 409")
    void printSentAndReshow() throws Exception {
        agentMvc.perform(post("/counter-agent/detail-confirmation").header("X-Counter-Key", "device-test")
                .contentType("application/json").content(body("r1", 65562))).andExpect(status().isNoContent());
        String base = "/counter/sessions/" + session;
        pcMvc.perform(post(base + "/print-sent")).andExpect(status().isUnauthorized());
        pcMvc.perform(post(base + "/reshow-ipad")).andExpect(status().isUnauthorized());
        pcMvc.perform(post(base + "/print-sent").header("Authorization", token())).andExpect(status().isNoContent());
        var counting = JSON.readTree(pcMvc.perform(get(base + "/detail-confirmation").header("Authorization", token()))
                .andReturn().getResponse().getContentAsString());
        assertThat(counting.path("autoCloseInMs").asLong()).isBetween(20_000L, 30_000L);
        assertThat(counting.path("reshowable").asBoolean()).isFalse();

        pcMvc.perform(post(base + "/close-ipad").param("printed", "true").header("Authorization", token())).andExpect(status().isNoContent());
        var closed = JSON.readTree(pcMvc.perform(get(base + "/detail-confirmation").header("Authorization", token()))
                .andReturn().getResponse().getContentAsString());
        assertThat(closed.path("closedReason").asText()).isEqualTo("PRINTED");
        assertThat(closed.path("reshowable").asBoolean()).isTrue();
        assertThat(closed.path("ipadBusy").asBoolean()).isFalse();

        pcMvc.perform(post(base + "/reshow-ipad").header("Authorization", token())).andExpect(status().isNoContent());
        var again = JSON.readTree(pcMvc.perform(get(base + "/detail-confirmation").header("Authorization", token()))
                .andReturn().getResponse().getContentAsString());
        assertThat(again.path("ipadShowing").asBoolean()).isTrue();
        assertThat(again.path("autoCloseInMs").asLong()).isBetween(20_000L, 30_000L);

        pcMvc.perform(post(base + "/close-ipad").header("Authorization", token())).andExpect(status().isNoContent());
        pcMvc.perform(post(base + "/reshow-ipad").header("Authorization", token())).andExpect(status().isConflict());
    }

    @Test @DisplayName("裁定 253〔仮番〕: 確認済みの買取（COMPLETED・AWAITING_PC）にも、印刷を出したら iPad へ秒読みが届き版が変わる")
    void purchaseResidentGetsCountdownOnAgent() throws Exception {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
        UUID p = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "submitted_json,submitted_at,collected_at,details_confirmed_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DONE',"
                + "'COMPLETED','{\"mode\":\"PURCHASE\",\"detailsSync\":{\"rev\":\"r1\",\"confirmedRev\":\"r1\"}}','{\"x\":1}',CURRENT_TIMESTAMP,"
                + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP + interval '3 minutes')", p, device);
        com.scrapmetalrecycling.service.CounterDetailConfirmations.recordPurchase(jdbc, p, device, "r1", 1000L, java.time.LocalDateTime.now());
        String ask = "{\"sessionId\":\"" + p + "\"}";

        var before = agentSession(ask);
        assertThat(before.path("ended").asText()).isEqualTo("AWAITING_PC");
        assertThat(before.path("autoCloseInMs").isMissingNode() || before.path("autoCloseInMs").isNull()).as("印刷前は秒読みなし").isTrue();

        pcMvc.perform(post("/counter/sessions/" + p + "/print-sent").header("Authorization", token())).andExpect(status().isNoContent());
        var counting = agentSession(ask);
        assertThat(counting.path("ended").asText()).isEqualTo("AWAITING_PC");
        assertThat(counting.path("autoCloseInMs").asLong()).isBetween(20_000L, 30_000L);
        assertThat(counting.path("version").asText()).as("長ポーリングが起きる").isNotEqualTo(before.path("version").asText());
    }

    private com.fasterxml.jackson.databind.JsonNode agentSession(String body) throws Exception {
        var res = agentMvc.perform(post("/counter-agent/session").header("X-Counter-Key", "device-test")
                .contentType("application/json").content(body)).andReturn();
        return JSON.readTree(agentMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch(res))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    @Test @DisplayName("確認が無ければ 204（＝お客様確認：未）。確認の有無で伝票の印刷は止まらない（門の呼び出しが無い）")
    void noConfirmationIsNoContent() throws Exception {
        pcMvc.perform(get("/counter/sessions/" + session + "/detail-confirmation").header("Authorization", token()))
                .andExpect(status().isNoContent());
    }
}
