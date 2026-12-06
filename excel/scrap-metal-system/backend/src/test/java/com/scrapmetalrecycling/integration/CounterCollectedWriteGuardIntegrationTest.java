package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.controller.CustomerController;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CustomerHistoryService;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.service.CustomerPhotoThumbService;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 🔴 <b>「受け取る」の書き戻しが、証件で確かめた人の申告を別の顧客の主档へ入れない</b>（2026-09-25 本地 E2E ①）。
 *
 * <h2>何が起きていたか</h2>
 *
 * <p>証件の氏名＋証件住所で A に一意に当たった受付（{@code identity_resolution} が ONE）のタブで、操作員が
 * 同じ車号の B を選んだまま「受け取る」を押すと、前端は伝票の顧客 B へ
 * {@code PATCH /customers/B/declared-fields} を送り、<b>A が iPad で申告した電話が B の主档の空欄へ入った</b>。
 * 続く保存は HOLD（#268）で止まるが、主档へ入った電話は戻らない。#268 以後は B が次に来て証件が B に当たると、
 * iPad が主档の電話 —— つまり <b>A の電話を B に見せる</b>。車牌の書き戻し（{@code /plate-details}）も同じ形。</p>
 *
 * <h2>なぜ HTTP から実 DB まで通すのか</h2>
 *
 * <p>門は「要求に受付の id が載っていること」に寄りかかる。欄の名前が前端と 1 字違うだけで、門は
 * <b>一度も走らないまま全部緑</b>になる（`last-hop-never-connected`）。だから JSON の形のまま入口から叩き、
 * 主档の列を読み戻す。取引は巻き戻し専用の 1 本の接続（MyBatis と JdbcTemplate で共有）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("受け取るの書き戻し: 証明書で確かめた人の申告を、選び違えた別の顧客の主档へ書かない（実 DB・HTTP）")
class CounterCollectedWriteGuardIntegrationTest {

    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .setSerializationInclusion(JsonInclude.Include.NON_NULL);
    private static final JwtUtil JWT = new JwtUtil("counter-collected-guard-test-only-0123456789abcdef", 3_600_000L);
    /** A が iPad で申告した電話（本番の値ではない） */
    private static final String DECLARED_PHONE = "090-1111-2224";

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("collected_guard_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private JdbcTemplate jdbc;
    private MockMvc mvc;
    /** A: 証件で一意に確かめた人 */
    private long verified;
    /** B: 操作員が選び違えた、同じ車号の別人（電話は空） */
    private long chosen;
    private UUID deviceId;
    private UUID visit;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("collected-guard", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void openRollbackOnlyFixture() throws Exception {
        session = factory.openSession(false);
        // 同じ接続を共有する —— 受付の FOR UPDATE・主档の UPDATE・事件の INSERT が 1 つの取引に乗り、後始末も効く
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        CustomerService service = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class),
                new CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(new CustomerController(service, mock(CustomerMergeService.class),
                        mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class)))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(JSON))
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        verified = customer("架空 太郎", "練馬", "500", "い");
        chosen = customer("架空 次郎", "品川", "300", "あ");
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        // 車号だけ打って送り、証件で A に一意に当たった受付（本番の binder が書く形そのまま）。署名済み・収下済み
        visit = collectedVisit(verified, one(verified));
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    /* ════════════════ 申告の連絡先（/declared-fields） ════════════════ */

    @Test
    @DisplayName("🔴 証明書で A と確かめた受付の申告電話を、選び違えた B の主档へ埋めない（409・B は空のまま・事件も残さない）")
    void theVerifiedPersonsPhoneIsNotFilledIntoAnotherCustomer() throws Exception {
        assertThat(phoneOf(chosen)).as("陽性対照: B の電話は本当に空（埋まる余地がある）").isNull();

        fill(chosen, declared(DECLARED_PHONE, visit))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("COUNTER_IDENTITY_MISMATCH"))
                .andExpect(jsonPath("$.verifiedCustomerId").value(verified))
                .andExpect(jsonPath("$.slipCustomerId").value(chosen));

        assertThat(phoneOf(chosen)).as("A の電話が B の主档へ入っていない").isNull();
        assertThat(fillEvents(chosen)).isZero();
    }

    @Test
    @DisplayName("陽性対照: 証明書で確かめた本人（A）の空欄へは、これまでどおり埋まる")
    void theVerifiedPersonStillGetsTheirOwnDeclaration() throws Exception {
        fill(verified, declared(DECLARED_PHONE, visit))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.filled[0]").value("phone"));

        assertThat(phoneOf(verified)).isEqualTo(DECLARED_PHONE);
        assertThat(fillEvents(verified)).isEqualTo(1);
    }

    @Test
    @DisplayName("受付を名乗らない呼び出しは、これまでどおり（B の空欄へ埋まる）")
    void aCallWithoutAVisitBehavesAsBefore() throws Exception {
        fill(chosen, declared(DECLARED_PHONE, null)).andExpect(status().isOk());

        assertThat(phoneOf(chosen)).isEqualTo(DECLARED_PHONE);
    }

    /**
     * 別人の証拠にするのは ONE だけ（伝票の結び付けと同じ口径）。操作員が先に選んで送った受付
     * （引き当てを走らせない）・NOT_FOUND・AMBIGUOUS は、操作員の選んだ顧客へ書く。
     */
    @Test
    @DisplayName("証明書の裏付けが無い受付（先に選んで送った・NOT_FOUND・AMBIGUOUS）は、操作員の選んだ B へ埋まる")
    void visitsWithoutADocumentMatchFollowTheOperator() throws Exception {
        String[][] cases = {
                {"先に選んで送った（引き当てなし）", null},
                {"NOT_FOUND", "{\"outcome\":\"NOT_FOUND\",\"candidates\":[],\"hints\":[],\"reason\":\"一致なし\"}"},
                {"AMBIGUOUS", "{\"outcome\":\"AMBIGUOUS\",\"candidates\":[" + verified + "," + chosen
                        + "],\"hints\":[],\"reason\":\"複数\"}"},
        };
        for (String[] c : cases) {
            long target = customer("架空 三郎（" + c[0] + "）", "足立", "400", "う");
            UUID unverified = collectedVisit(c[1] == null ? target : null, c[1]);

            fill(target, declared(DECLARED_PHONE, unverified)).andExpect(status().isOk());

            assertThat(phoneOf(target)).as(c[0]).isEqualTo(DECLARED_PHONE);
        }
    }

    @Test
    @DisplayName("顧客統合で受付の客が統合先へ移った後も、統合先へは埋まる（JSON の id は旧いまま）")
    void aMergeThatMovedTheVisitStillFills() throws Exception {
        long survivor = customer("架空 太郎", "練馬", "500", "え");
        // 統合は counter_sessions.customer_id を統合先へ移すが、identity_resolution の JSON は書き換えない
        UUID merged = collectedVisit(survivor, one(verified));

        fill(survivor, declared(DECLARED_PHONE, merged)).andExpect(status().isOk());

        assertThat(phoneOf(survivor)).isEqualTo(DECLARED_PHONE);
        // 陽性対照: 同じ受付でも第三者 B へは断る
        fill(chosen, declared(DECLARED_PHONE, merged)).andExpect(status().isConflict());
        assertThat(phoneOf(chosen)).isNull();
    }

    @Test
    @DisplayName("名乗った受付が見つからなければ、別人の証拠にはしない（伝票の結び付けと同じ）")
    void anUnknownVisitIsNoEvidence() throws Exception {
        fill(chosen, declared(DECLARED_PHONE, UUID.randomUUID())).andExpect(status().isOk());

        assertThat(phoneOf(chosen)).isEqualTo(DECLARED_PHONE);
    }

    /* ════════════════ 車牌（/plate-details） ════════════════ */

    @Test
    @DisplayName("🔴 証明書で A と確かめた受付の車牌を、選び違えた B の主档へ書かない（409・B の車牌は元のまま）")
    void theVerifiedPersonsPlateIsNotWrittenIntoAnotherCustomer() throws Exception {
        plate(chosen, plateBody("品川", "300", "あ", "練馬", "500", "い", visit))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("COUNTER_IDENTITY_MISMATCH"))
                .andExpect(jsonPath("$.verifiedCustomerId").value(verified));

        assertThat(plateOf(chosen)).containsExactly("品川", "300", "あ");
        // 陽性対照: 同じ本文でも受付を名乗らなければ（開単中の車牌補完）これまでどおり書ける
        //           —— 上の 409 が「楽観錠の食い違い」ではなく受付の門から来た証拠
        plate(chosen, plateBody("品川", "300", "あ", "練馬", "500", "い", null)).andExpect(status().isOk());
        assertThat(plateOf(chosen)).containsExactly("練馬", "500", "い");
    }

    @Test
    @DisplayName("陽性対照: 証明書で確かめた本人（A）の車牌は、受付を名乗っても書ける")
    void theVerifiedPersonsOwnPlateStillUpdates() throws Exception {
        plate(verified, plateBody("練馬", "500", "い", "練馬", "501", "い", visit)).andExpect(status().isOk());

        assertThat(plateOf(verified)).containsExactly("練馬", "501", "い");
    }

    /* ───────── 下ごしらえ ───────── */

    private long customer(String name, String region, String plateClass, String kana) {
        LocalDateTime now = LocalDateTime.now();
        return jdbc.queryForObject("INSERT INTO customers (region, plate_region, plate_class, plate_kana, plate_no, "
                        + " name, created_at, updated_at) VALUES (?, ?, ?, ?, '1234', ?, ?, ?) RETURNING id",
                Long.class, region, region, plateClass, kana, name, now, now);
    }

    /** 本番の binder が書く形（{@code CounterIdentityBinder.toJson}） */
    private static String one(long customerId) {
        return "{\"outcome\":\"ONE\",\"customerId\":" + customerId
                + ",\"candidates\":[],\"hints\":[],\"reason\":\"証明書の氏名と住所が一致\"}";
    }

    /** 署名済み・収下済みの受付。同じ端末に進行中を 2 つ置けないので、終わった形（COMPLETED）で作る */
    private UUID collectedVisit(Long customerId, String resolution) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, plate_no, customer_id, "
                        + " identity_resolution, step, status, submitted_json, submitted_at, collected_at, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?,?,?,?,'1234',?,?,'DONE','COMPLETED',?,?,?,?,?,?)",
                id, deviceId, 3L, "受付 花子", customerId, resolution,
                "{\"declared\":{\"phone\":\"" + DECLARED_PHONE + "\"}}", now, now, now, now, now.plusHours(1));
        return id;
    }

    private String declared(String phone, UUID counterSessionId) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("phone", phone);
        body.put("counterSessionId", counterSessionId);
        return JSON.writeValueAsString(body);
    }

    private String plateBody(String expectedRegion, String expectedClass, String expectedKana,
                             String region, String plateClass, String kana, UUID counterSessionId) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("expectedPlateRegion", expectedRegion);
        body.put("expectedPlateClass", expectedClass);
        body.put("expectedPlateKana", expectedKana);
        body.put("plateRegion", region);
        body.put("plateClass", plateClass);
        body.put("plateKana", kana);
        body.put("counterSessionId", counterSessionId);
        return JSON.writeValueAsString(body);
    }

    private ResultActions fill(long customerId, String body) throws Exception {
        return send("/customers/" + customerId + "/declared-fields", body);
    }

    private ResultActions plate(long customerId, String body) throws Exception {
        return send("/customers/" + customerId + "/plate-details", body);
    }

    private ResultActions send(String path, String body) throws Exception {
        ResultActions result = mvc.perform(patch("/api" + path).contextPath("/api")
                .header("Authorization", "Bearer " + JWT.generateToken(7L, "受付 花子", "OPERATOR", 1L))
                .contentType(MediaType.APPLICATION_JSON).content(body));
        session.clearCache();
        return result;
    }

    private String phoneOf(long customerId) {
        return jdbc.queryForObject("SELECT phone FROM customers WHERE id = ?", String.class, customerId);
    }

    private String[] plateOf(long customerId) {
        return jdbc.queryForObject("SELECT plate_region, plate_class, plate_kana FROM customers WHERE id = ?",
                (rs, n) -> new String[] {rs.getString(1), rs.getString(2), rs.getString(3)}, customerId);
    }

    private int fillEvents(long customerId) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM customer_events WHERE customer_id = ? "
                + "AND event_type = 'DECLARED_FIELDS_FILL'", Integer.class, customerId);
    }
}
