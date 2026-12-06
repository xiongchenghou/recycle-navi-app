package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.dto.CustomerDeclaredFillRequest;
import com.scrapmetalrecycling.dto.CustomerDeclaredFillResult;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterPartyRegistrationService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.fasterxml.jackson.databind.ObjectMapper;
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
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * 受付の申告を顧客主档の空欄へ埋める経路（便6・2026-09-20）を<b>実 DB で</b>通す。
 *
 * <h2>🔴 なぜ実 DB なのか</h2>
 *
 * <p>V111 で足した 2 列（{@code postal_code} / {@code phone}）は、
 * <b>列を足した便が書き手を作らなかった</b>ため、ここまで一度も値が入ったことがない
 * （`last-hop-never-connected`）。文字列の護りは「同じ綴りが源码に在る」しか言えず、
 * 列名の綴り違い・型不一致・{@code customer_events} への INSERT が通るかは分からない。</p>
 *
 * <p>⚠️ 固定データは<b>申告と主档で違う値</b>にしてある。同じにすると
 * 「上書きしない」の断言が反証不能になる（`fixture-equal-to-fallback-kills-assertion`）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("受付の申告: 空欄だけ埋める・埋めたら事件を残す")
class CustomerDeclaredFillIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("declared_fill_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private JdbcTemplate jdbc;
    private CustomerService service;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("declared-fill-test", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void openRollbackOnlySession() throws Exception {
        session = factory.openSession(false);
        // 同じ接続を共有する —— そうしないと事件の INSERT が別トランザクションになり、
        // 読み戻しでも見えないし後始末も効かない
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        service = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class),
                new CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    private long customer(String name, String address, String phone) {
        return jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, address, phone, created_at, updated_at) "
                        + "VALUES ('申告試験', ?, ?, ?, ?, ?, ?) RETURNING id",
                Long.class, String.valueOf(System.nanoTime() % 9000), name, address, phone,
                LocalDateTime.now(), LocalDateTime.now());
    }

    private String column(long id, String name) {
        return jdbc.queryForObject("SELECT " + name + " FROM customers WHERE id = ?", String.class, id);
    }

    private int events(long id) {
        return jdbc.queryForObject(
                "SELECT COUNT(*) FROM customer_events WHERE customer_id = ? AND event_type = 'DECLARED_FIELDS_FILL'",
                Integer.class, id);
    }

    private static CustomerDeclaredFillRequest declare(String address, String phone) {
        CustomerDeclaredFillRequest request = new CustomerDeclaredFillRequest();
        request.setAddress(address);
        request.setPhone(phone);
        return request;
    }

    @Test
    @DisplayName("初回の電話申告を実 DB へ保存 → 新しい受付で同じ合成証明書を再読 → 個人電話を回填")
    void firstDeclaredPhoneSurvivesANewSessionWithTheSameDocument() throws Exception {
        String ocr = "{\"name\":\"合成再来 太郎\",\"address\":\"合成県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\"}";
        var first = personalVisit(ocr);
        var registration = new CounterPartyRegistrationService(jdbc);
        var counter = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        registration.select(first.sessionId(), first.deviceId(),
                new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        var declared = new ObjectMapper().readTree("{\"name\":\"合成再来 太郎\",\"address\":\"合成県一丁目\",\"phone\":\"000-0000-0031\"}");
        registration.confirm(first.sessionId(), first.deviceId(), declared);
        String png = java.util.Base64.getEncoder().encodeToString(new byte[]{(byte)137,80,78,71,13,10,26,10,1});
        new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(first.sessionId(), first.deviceId(),
                png, "[[1,2,3]]", 10, 10, 3, 1, 500, false, "TOUCH", 1000L, null, "test-v1"));
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED', submitted_at=?, signed_at=? WHERE id=?",
                LocalDateTime.now(), LocalDateTime.now(), first.sessionId());
        var collected = counter.collect(first.sessionId());
        assertThat(collected.submittedJson()).contains("000-0000-0031");
        long id = customer("合成再来 太郎", "合成県一丁目", null);
        var request = declare(null, declared.path("phone").asText());
        request.setCounterSessionId(first.sessionId());
        assertThat(service.fillDeclaredFields(id, request, "合成操作員").getFilled()).containsExactly("phone");
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) "
                + "VALUES (?,'FRONT','image/png',1,?,?,'UPLOAD','合成再来 太郎','合成県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',?)",
                id, "0".repeat(64), new byte[]{1}, LocalDateTime.now());
        var second = personalVisit(ocr);
        assertThat(counter.readingFor(second.sessionId(), second.deviceId()).returning().phone())
                .isEqualTo("000-0000-0031");
        assertThat(registration.select(second.sessionId(), second.deviceId(),
                new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null))
                .selection().path("returningPerson").path("phone").asText()).isEqualTo("000-0000-0031");
        // The delayed first-visit replay cannot overwrite a later operator edit.
        jdbc.update("UPDATE customers SET phone='000-0000-0099' WHERE id=?", id);
        assertThat(service.fillDeclaredFields(id, request, "合成操作員").getKept()).containsExactly("phone");
        assertThat(counter.readingFor(second.sessionId(), second.deviceId()).returning().phone())
                .isEqualTo("000-0000-0099");
    }

    private record Visit(UUID sessionId, UUID deviceId) {}

    private Visit personalVisit(String ocr) {
        UUID device = UUID.randomUUID(), counterSession = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成受付','PRIMARY',?, ?,?,'ACTIVE',?,'合成管理者')", device,
                "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
        long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) "
                + "VALUES ('FRONT','image/png',1,?,?,'UPLOAD','DONE',?,?) RETURNING id", Long.class,
                "0".repeat(64), new byte[]{1}, ocr, now);
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,created_at,updated_at,expires_at) "
                        + "VALUES (?,?,1,'合成操作員',?,'1234','PROFILE','IN_PROGRESS','{}',?,?,?,?)",
                counterSession, device, "tab-" + counterSession, intake, now, now, now.plusHours(2));
        return new Visit(counterSession, device);
    }

    @Test
    @DisplayName("空欄なら埋まる —— 列にも実際に入り、誰の受付だったかが事件に残る")
    void fillsBlankColumnsAndRecordsWhoTookIt() {
        long id = customer("空欄 太郎", null, null);
        assertThat(column(id, "phone")).isNull();   // 陽性対照: 埋める前は本当に空

        CustomerDeclaredFillResult result = service.fillDeclaredFields(
                id, declare("横浜市中区1-1", "090-1111-2222"), "受付 花子");

        assertThat(result.getFilled()).containsExactly("address", "phone");
        assertThat(result.getKept()).isEmpty();
        assertThat(column(id, "address")).isEqualTo("横浜市中区1-1");
        assertThat(column(id, "phone")).isEqualTo("090-1111-2222");
        assertThat(result.getCustomer().getPhone()).isEqualTo("090-1111-2222");
        assertThat(events(id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT operator_name FROM customer_events WHERE customer_id = ?",
                String.class, id)).isEqualTo("受付 花子");
    }

    @Test
    @DisplayName("値が入っていたら触らない —— 申告と違っても上書きしない・事件も残さない")
    void neverOverwritesWhatIsAlreadyThere() {
        long id = customer("既存 次郎", "川崎市幸区9-9", "045-000-0000");

        CustomerDeclaredFillResult result = service.fillDeclaredFields(
                id, declare("横浜市中区1-1", "090-1111-2222"), "受付 花子");

        assertThat(result.getFilled()).isEmpty();
        assertThat(result.getKept()).containsExactly("address", "phone");
        assertThat(column(id, "address")).isEqualTo("川崎市幸区9-9");
        assertThat(column(id, "phone")).isEqualTo("045-000-0000");
        // 何も書いていない便では事件も残さない（「毎回埋めている」ように見えてしまう）
        assertThat(events(id)).isZero();
    }

    @Test
    @DisplayName("申告が無い欄は「消せ」ではない —— 空文字でも既存値は残る")
    void blankDeclarationDoesNotClear() {
        long id = customer("無申告 三郎", "藤沢市2-2", "0466-00-0000");

        CustomerDeclaredFillResult result = service.fillDeclaredFields(id, declare("   ", null), "受付 花子");

        assertThat(result.getFilled()).isEmpty();
        assertThat(result.getKept()).isEmpty();   // 申告が無いのだから「残した」でもない
        assertThat(column(id, "address")).isEqualTo("藤沢市2-2");
        assertThat(column(id, "phone")).isEqualTo("0466-00-0000");
        assertThat(events(id)).isZero();
    }

    @Test
    @DisplayName("片方だけ空でも、空のほうだけが埋まる")
    void fillsOnlyTheBlankSide() {
        long id = customer("片側 四郎", "", "045-000-0000");   // 空文字も「空欄」

        CustomerDeclaredFillResult result = service.fillDeclaredFields(
                id, declare("横浜市中区1-1", "090-1111-2222"), "受付 花子");

        assertThat(result.getFilled()).containsExactly("address");
        assertThat(result.getKept()).containsExactly("phone");
        assertThat(column(id, "address")).isEqualTo("横浜市中区1-1");
        assertThat(column(id, "phone")).isEqualTo("045-000-0000");
    }

    /* ───────── 職業（V118・本人確認書 ②）: 空欄埋めではなく上書き ───────── */

    private static CustomerDeclaredFillRequest occupation(String value) {
        CustomerDeclaredFillRequest request = new CustomerDeclaredFillRequest();
        request.setOccupation(value);
        return request;
    }

    @Test
    @DisplayName("🔴 職業は初めてなら入り、客が答えを変えたら<b>上書き</b>する（大王「客人改了就更新档案」）")
    void occupationIsOverwrittenWhenTheCustomerChangesIt() {
        long id = customer("架空 太郎", null, null);

        var first = service.fillDeclaredFields(id, occupation("自営業"), "架空 操作員");
        assertThat(first.getFilled()).contains("occupation");
        assertThat(column(id, "occupation")).isEqualTo("自営業");

        var second = service.fillDeclaredFields(id, occupation("建設業"), "架空 操作員");
        assertThat(second.getFilled()).contains("occupation");
        assertThat(column(id, "occupation")).isEqualTo("建設業");
    }

    @Test
    @DisplayName("同じ職業なら書かない・事件も残さない")
    void sameOccupationIsANoop() {
        long id = customer("架空 太郎", null, null);
        service.fillDeclaredFields(id, occupation("自営業"), "架空 操作員");
        int before = events(id);

        var again = service.fillDeclaredFields(id, occupation("自営業"), "架空 操作員");

        assertThat(again.getFilled()).doesNotContain("occupation");
        assertThat(events(id)).isEqualTo(before);
    }

    @Test
    @DisplayName("🔴 法人の顧客には職業を書かない（来店者に聞かない・大王 12:0x）—— 本番の形: 区分は NULL・名称に法人格")
    void corporateCustomerNeverGetsAnOccupation() {
        // ⚠️ 顧客区分を立てない。本番は全顧客が customer_kind NULL（#314 実測 9,017 人）なので、
        //    区分だけを見る判定はここで素通りする（A の査読 2026-09-26）
        long id = customer("架空商事株式会社", null, null);
        assertThat(column(id, "customer_kind")).as("本番の形: 区分は空").isNull();

        var result = service.fillDeclaredFields(id, occupation("会社員"), "架空 操作員");

        assertThat(result.getFilled()).doesNotContain("occupation");
        assertThat(column(id, "occupation")).isNull();
    }

    @Test
    @DisplayName("陽性対照: 個人事業主の区分なら（名称に法人格が無い）職業を書く")
    void soleProprietorGetsAnOccupation() {
        long id = customer("架空 太郎", null, null);
        jdbc.update("UPDATE customers SET customer_kind = 'SOLE_PROPRIETOR' WHERE id = ?", id);
        assertThat(service.fillDeclaredFields(id, occupation("自営業"), "架空 操作員").getFilled()).contains("occupation");
    }
}
