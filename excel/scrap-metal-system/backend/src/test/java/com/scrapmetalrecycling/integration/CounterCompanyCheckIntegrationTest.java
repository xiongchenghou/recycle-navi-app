package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.service.CounterCompanyCheckService.Action;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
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
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

/**
 * 🔴 法人の「会社名の確認」（大王 2026-10-18 問答卡・草稿 v2）—— 実 DB で主档・旧名・監査・受付の表示を読み戻す。
 *
 * <p>守りたいこと: ① 客が直した会社名は<b>その場で主档へ</b>（旧名は「以前の名前」・監査に来源）② PC の送り直しが旧名で
 * 上書きしない・確認の印を消せない ③「違います」→ 係員が応じる → OCR はもう一度確認 ④ 別の端末・署名後・会社の付け替えは効かない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("会社名の確認（実 DB）")
class CounterCompanyCheckIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("company_check_test").withUsername("test").withPassword("test");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String OLD = "架空商時株式会社";
    private static final String NEW = "架空商事株式会社";

    private static SqlSessionFactory factory;
    private SqlSession session;
    private JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private CounterCompanyCheckService checks;
    private CustomerService customers;
    private long companyId;
    private UUID device, visit;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("company-check", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void fixture() throws Exception {
        session = factory.openSession(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        customers = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class), new CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        checks = new CounterCompanyCheckService(jdbc, customers, sessions);
        LocalDateTime now = LocalDateTime.now();
        companyId = jdbc.queryForObject("INSERT INTO customers (plate_no, name, customer_kind, created_at, updated_at) "
                + "VALUES ('', ?, 'CORPORATE', ?, ?) RETURNING id", Long.class, OLD, now, now);
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, code_lookup, status, issued_at, issued_by) "
                + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
        visit = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,created_at,updated_at,expires_at) "
                + "VALUES (?,?,1,'架空担当','tab-1','9902','PROFILE','IN_PROGRESS',?,?,?,?)", visit, device, display(OLD), now, now, now.plusHours(2));
    }

    @AfterEach
    void rollback() {
        session.rollback(true);
        session.close();
    }

    private String display(String name) {
        return "{\"mode\":\"PURCHASE\",\"partyKind\":\"CORPORATE\",\"pcCustomerId\":" + companyId
                + ",\"company\":{\"name\":\"" + name + "\",\"phone\":\"03-1111-2222\"}}";
    }

    private JsonNode shown() throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, visit));
    }

    @Test
    @DisplayName("🔴 客が直した会社名はその場で主档へ: 旧名は以前の名前・監査は来源 OCR_COMPANY・平板の表示も新名・PC に札")
    void customerEditRenamesTheMasterAndLeavesTheOldName() throws Exception {
        AtomicInteger woken = new AtomicInteger();
        sessions.addWaiter(woken::incrementAndGet);

        checks.customerAction(visit, device, Action.EDIT, OLD, " " + NEW + " ");

        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, companyId)).isEqualTo(NEW);
        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?", String.class, companyId))
                .containsExactly(OLD);
        assertThat(jdbc.queryForList("SELECT event_content FROM customer_events WHERE customer_id = ? AND event_type = 'CONTACT_INFO_CHANGE'",
                String.class, companyId)).anySatisfy(c -> assertThat(c).contains("OCR_COMPANY").contains(OLD).contains(NEW));
        JsonNode d = shown();
        assertThat(d.path("company").path("name").asText()).isEqualTo(NEW);
        assertThat(d.path("company").path("phone").asText()).isEqualTo("03-1111-2222");
        assertThat(d.path("companyCheck").path("state").asText()).isEqualTo("CONFIRMED");
        assertThat(d.path("companyCheck").path("oldName").asText()).isEqualTo(OLD);
        assertThat(woken.get()).isPositive();
        var cues = checks.cuesOn(device);
        assertThat(cues).singleElement().satisfies(c -> {
            assertThat(c.editedByCustomer()).isTrue();
            assertThat(c.oldName()).isEqualTo(OLD);
            assertThat(c.name()).isEqualTo(NEW);
            assertThat(c.pcTabKey()).isEqualTo("tab-1");
        });
        // 送り直し（応答が届かなかった）は成功で返し、二重に書かない
        checks.customerAction(visit, device, Action.EDIT, OLD, NEW);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_former_identities WHERE customer_id = ?", Integer.class, companyId)).isEqualTo(1);
        // 閉じても主档は戻らず、札だけ閉じた印が付く
        checks.ackEdit(visit, "tab-1");
        assertThat(checks.cuesOn(device)).singleElement().satisfies(c -> assertThat(c.acked()).isTrue());
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, companyId)).isEqualTo(NEW);
    }

    @Test
    @DisplayName("🔴 PC が旧名のまま送り直しても新名は戻らない・確認の印は PC から消せも偽れもしない")
    void pcResendKeepsTheCorrectedNameAndTheCheck() throws Exception {
        sessions.updateDisplay(visit, display(OLD).replace("}}", "},\"companyCheck\":{\"state\":\"CONFIRMED\",\"companyId\":" + companyId + "}}"));
        assertThat(shown().has("companyCheck")).isFalse();      // 偽れない

        checks.customerAction(visit, device, Action.EDIT, OLD, NEW);
        sessions.updateDisplay(visit, display(OLD));
        JsonNode d = shown();
        assertThat(d.path("company").path("name").asText()).isEqualTo(NEW);
        assertThat(d.path("companyCheck").path("state").asText()).isEqualTo("CONFIRMED");
        // PC が別の名前を送ったら PC が正しい（旧名と一致するときだけ差し替える）
        sessions.updateDisplay(visit, display("別会社株式会社"));
        assertThat(shown().path("company").path("name").asText()).isEqualTo("別会社株式会社");
    }

    @Test
    @DisplayName("🔴「違います」→ PC に札 → 係員が直して戻す（主档へ・来源 STAFF）→ OCR はもう一度確認 → はい、次へ")
    void disputeThenStaffFixThenConfirm() throws Exception {
        checks.customerAction(visit, device, Action.DISPUTE, OLD, null);
        assertThat(shown().path("companyCheck").path("state").asText()).isEqualTo("DISPUTED");
        assertThat(checks.cuesOn(device)).singleElement().satisfies(c -> assertThat(c.state()).isEqualTo("DISPUTED"));
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.CONFIRM, OLD, null))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> checks.staffResolve(visit, "tab-other", NEW, "架空 操作員"))
                .isInstanceOf(IllegalStateException.class);

        checks.staffResolve(visit, "tab-1", NEW, "架空 操作員");

        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, companyId)).isEqualTo(NEW);
        assertThat(jdbc.queryForList("SELECT event_content FROM customer_events WHERE customer_id = ? AND event_type = 'CONTACT_INFO_CHANGE'",
                String.class, companyId)).anySatisfy(c -> assertThat(c).contains("OCR_COMPANY_STAFF"));
        JsonNode d = shown();
        assertThat(d.path("companyCheck").path("state").asText()).isEqualTo("PENDING");
        assertThat(d.path("companyCheck").path("staffFixed").asBoolean()).isTrue();
        assertThat(d.path("company").path("name").asText()).isEqualTo(NEW);
        assertThat(checks.cuesOn(device)).isEmpty();              // 札は役目を終える（客が直したのではない）

        checks.customerAction(visit, device, Action.CONFIRM, NEW, null);
        assertThat(shown().path("companyCheck").path("state").asText()).isEqualTo("CONFIRMED");
    }

    @Test
    @DisplayName("10 分以内に続けて直しても旧名は 1 つずつ必ず残す（畳み込まない）")
    void everyFormerNameIsKeptEvenWhenRenamedTwiceQuickly() {
        customers.renameCompanyFromCounter(companyId, OLD, NEW, "お客様（OCR）", CustomerService.SOURCE_OCR_COMPANY);
        customers.renameCompanyFromCounter(companyId, NEW, "架空商事合同会社", "架空 操作員", CustomerService.SOURCE_OCR_COMPANY_STAFF);
        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ? ORDER BY id",
                String.class, companyId)).containsExactly(OLD, NEW);
        assertThatThrownBy(() -> customers.renameCompanyFromCounter(companyId, OLD, "x株式会社", "x", CustomerService.SOURCE_OCR_COMPANY))
                .isInstanceOf(IllegalStateException.class);      // 他で直された（画面の旧名が主档と違う）
    }

    @Test
    @DisplayName("「このままで OK」は主档に触らず OCR へ戻す")
    void staffKeepsTheName() throws Exception {
        checks.customerAction(visit, device, Action.DISPUTE, OLD, null);
        checks.staffResolve(visit, "tab-1", null, "架空 操作員");
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, companyId)).isEqualTo(OLD);
        assertThat(shown().path("companyCheck").path("state").asText()).isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_former_identities WHERE customer_id = ?", Integer.class, companyId)).isZero();
    }

    @Test
    @DisplayName("別の端末・署名後の直し・画面と違う旧名は断る。会社を付け替えたら前の確認は効かない")
    void guards() throws Exception {
        assertThatThrownBy(() -> checks.customerAction(visit, UUID.randomUUID(), Action.CONFIRM, null, null))
                .isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.EDIT, "違う名前", NEW))
                .isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET signed_at = now() WHERE id = ?", visit);
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.EDIT, OLD, NEW))
                .isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, companyId)).isEqualTo(OLD);

        jdbc.update("UPDATE counter_sessions SET signed_at = NULL WHERE id = ?", visit);
        checks.customerAction(visit, device, Action.CONFIRM, OLD, null);
        long other = jdbc.queryForObject("INSERT INTO customers (plate_no, name, customer_kind, created_at, updated_at) "
                + "VALUES ('', '別会社株式会社', 'CORPORATE', now(), now()) RETURNING id", Long.class);
        jdbc.update("UPDATE counter_sessions SET display_json = replace(display_json, ?, ?) WHERE id = ?",
                "\"pcCustomerId\":" + companyId, "\"pcCustomerId\":" + other, visit);
        // 前の会社の「確認済み」は効かない —— 新しい会社について「違います」を押せる
        checks.customerAction(visit, device, Action.DISPUTE, OLD, null);
        assertThat(shown().path("companyCheck").path("state").asText()).isEqualTo("DISPUTED");
        assertThat(shown().path("companyCheck").path("companyId").asLong()).isEqualTo(other);
    }

    @Test
    @DisplayName("快速署名（CORPORATE_QUICK）は受付の顧客＝会社。PC の送り直しで確認の印が消えない")
    void quickReceptionUsesTheSessionCustomer() throws Exception {
        jdbc.update("UPDATE counter_sessions SET reception_mode = 'CORPORATE_QUICK', customer_id = ?, display_json = ? WHERE id = ?",
                companyId, "{\"mode\":\"PURCHASE\",\"receptionMode\":\"CORPORATE_QUICK\",\"partyKind\":\"CORPORATE\",\"company\":{\"name\":\"" + OLD + "\"}}", visit);
        checks.customerAction(visit, device, Action.EDIT, OLD, NEW);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, companyId)).isEqualTo(NEW);
        assertThat(shown().path("companyCheck").path("companyId").asLong()).isEqualTo(companyId);
    }

    @Test
    @DisplayName("🔴 客が見ていない名前を確認・違いますにしない: 押す前に PC が会社名を替えていたら断り、何も記録しない")
    void staleConfirmAndDisputeAreRejected() throws Exception {
        sessions.updateDisplay(visit, display("別会社株式会社"));
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.CONFIRM, OLD, null))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.DISPUTE, OLD, null))
                .isInstanceOf(IllegalStateException.class);
        assertThat(shown().has("companyCheck")).isFalse();
        checks.customerAction(visit, device, Action.CONFIRM, "別会社株式会社", null);
        assertThat(shown().path("companyCheck").path("name").asText()).isEqualTo("別会社株式会社");
        // 送り直し（確認済み）は成功で返す
        checks.customerAction(visit, device, Action.CONFIRM, OLD, null);
    }

    @Test
    @DisplayName("🔴 受付中に主档の会社名が他で直されたら、客の訂正も係員の訂正も上書きせず断る")
    void concurrentMasterEditIsNotOverwritten() throws Exception {
        jdbc.update("UPDATE customers SET name = ? WHERE id = ?", "他で直した株式会社", companyId);
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.EDIT, OLD, NEW))
                .isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, companyId)).isEqualTo("他で直した株式会社");

        checks.customerAction(visit, device, Action.DISPUTE, OLD, null);
        assertThatThrownBy(() -> checks.staffResolve(visit, "tab-1", NEW, "架空 操作員"))
                .isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, companyId)).isEqualTo("他で直した株式会社");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_former_identities WHERE customer_id = ?", Integer.class, companyId)).isZero();
    }

    private String masterName() {
        return jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, companyId);
    }

    private int formerNames(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM customer_former_identities WHERE customer_id = ?", Integer.class, id);
    }

    @Test
    @DisplayName("🔴 法人でない档案（個人）は会社名の直し経路から名前を書き換えられない —— 直接呼んでも、受付から客が直しても")
    void individualMasterIsNeverRenamedThroughTheCompanyPath() throws Exception {
        long person = jdbc.queryForObject("INSERT INTO customers (plate_no, name, customer_kind, created_at, updated_at) "
                + "VALUES ('9903', '架空 太郎', 'INDIVIDUAL', now(), now()) RETURNING id", Long.class);
        assertThatThrownBy(() -> customers.renameCompanyFromCounter(person, "架空 太郎", NEW, "x", CustomerService.SOURCE_OCR_COMPANY))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("法人ではない");
        // PC が個人の档案を「法人」として挂けてしまった受付でも、客の「自分で直す」で個人の名前は変わらない
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?",
                "{\"mode\":\"PURCHASE\",\"partyKind\":\"CORPORATE\",\"pcCustomerId\":" + person
                        + ",\"company\":{\"name\":\"架空 太郎\"}}", visit);
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.EDIT, "架空 太郎", NEW))
                .isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, person)).isEqualTo("架空 太郎");
        assertThat(formerNames(person)).isZero();
    }

    @Test
    @DisplayName("🔴 統合済み（不可撤销）の会社は直せない —— 直接呼んでも、受付から客が直しても")
    void mergedCompanyIsNeverRenamed() throws Exception {
        long survivor = jdbc.queryForObject("INSERT INTO customers (plate_no, name, customer_kind, created_at, updated_at) "
                + "VALUES ('', '残す側株式会社', 'CORPORATE', now(), now()) RETURNING id", Long.class);
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", survivor, companyId);
        assertThatThrownBy(() -> customers.renameCompanyFromCounter(companyId, OLD, NEW, "x", CustomerService.SOURCE_OCR_COMPANY))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("統合済み");
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.EDIT, OLD, NEW))
                .isInstanceOf(IllegalStateException.class);
        assertThat(masterName()).isEqualTo(OLD);
        assertThat(formerNames(companyId)).isZero();
    }

    @Test
    @DisplayName("🔴 客が「違います」を押していなければ係員の resolve は断り、主档も確認の状態も動かさない")
    void staffCannotResolveWithoutADispute() throws Exception {
        checks.customerAction(visit, device, Action.CONFIRM, OLD, null);
        assertThatThrownBy(() -> checks.staffResolve(visit, "tab-1", NEW, "架空 操作員"))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> checks.staffResolve(visit, "tab-1", null, "架空 操作員"))
                .isInstanceOf(IllegalStateException.class);
        assertThat(masterName()).isEqualTo(OLD);
        assertThat(formerNames(companyId)).isZero();
        assertThat(shown().path("companyCheck").path("state").asText()).isEqualTo("CONFIRMED");
        assertThat(shown().path("companyCheck").has("staffFixed")).isFalse();
    }

    @Test
    @DisplayName("係員が確認している間（違います）は客の「自分で直す」を断り、主档に触らない")
    void customerCannotEditWhileDisputed() throws Exception {
        checks.customerAction(visit, device, Action.DISPUTE, OLD, null);
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.EDIT, OLD, NEW))
                .isInstanceOf(IllegalStateException.class);
        assertThat(masterName()).isEqualTo(OLD);
        assertThat(shown().path("companyCheck").path("state").asText()).isEqualTo("DISPUTED");
    }

    @Test
    @DisplayName("確認済みの後の「違います」は断り、確認済みのまま（PC に札も出ない）")
    void disputeAfterConfirmIsRejected() throws Exception {
        checks.customerAction(visit, device, Action.CONFIRM, OLD, null);
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.DISPUTE, OLD, null))
                .isInstanceOf(IllegalStateException.class);
        assertThat(shown().path("companyCheck").path("state").asText()).isEqualTo("CONFIRMED");
        assertThat(checks.cuesOn(device)).isEmpty();
    }

    @Test
    @DisplayName("別のタブからは「客が直した」の札を閉じられない")
    void ackFromAnotherTabIsRejected() throws Exception {
        checks.customerAction(visit, device, Action.EDIT, OLD, NEW);
        assertThatThrownBy(() -> checks.ackEdit(visit, "tab-other")).isInstanceOf(IllegalStateException.class);
        assertThat(checks.cuesOn(device)).singleElement().satisfies(c -> assertThat(c.acked()).isFalse());
    }

    @Test
    @DisplayName("受付が終わったら「違います」の札は出さない（客が直した札だけは 12 時間残す）")
    void disputeCueDisappearsWhenTheReceptionIsCompleted() throws Exception {
        checks.customerAction(visit, device, Action.DISPUTE, OLD, null);
        assertThat(checks.cuesOn(device)).hasSize(1);
        jdbc.update("UPDATE counter_sessions SET status = 'COMPLETED', submitted_at = now(), submitted_json = '{}' WHERE id = ?", visit);
        assertThat(checks.cuesOn(device)).isEmpty();
    }

    @Test
    @DisplayName("法人でない受付（partyKind が個人）には会社が無い —— 確認を受け付けず何も記録しない")
    void individualReceptionHasNoCompany() throws Exception {
        jdbc.update("UPDATE counter_sessions SET display_json = replace(display_json, '\"partyKind\":\"CORPORATE\"', '\"partyKind\":\"INDIVIDUAL\"') WHERE id = ?", visit);
        assertThatThrownBy(() -> checks.customerAction(visit, device, Action.CONFIRM, OLD, null))
                .isInstanceOf(IllegalStateException.class);
        assertThat(shown().has("companyCheck")).isFalse();
    }

    @Test
    @DisplayName("種別が空の档案（社名で法人と判る）を直したら種別を法人に写す —— 名前から法人格が外れても会社のまま")
    void blankKindBecomesCorporateOnRename() {
        jdbc.update("UPDATE customers SET customer_kind = NULL WHERE id = ?", companyId);
        customers.renameCompanyFromCounter(companyId, OLD, "架空商事", "x", CustomerService.SOURCE_OCR_COMPANY);
        assertThat(jdbc.queryForObject("SELECT customer_kind FROM customers WHERE id = ?", String.class, companyId)).isEqualTo("CORPORATE");
    }
}
