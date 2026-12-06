package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

/**
 * 🔴 OCR 平板の確認頁を本人確認が要る受付で厳しくする（大王 2026-10-11・B1）の後端の門。合成データ・隔離した PG15。
 *
 * <ul>
 *   <li>identityCheck（FULL / NAME_SIGN）はサーバだけが書く。判定は快速署名と同じ assess だけ</li>
 *   <li>係員の放行（contactWaiver）: 担当者か管理者・生きている買取の普通の受付だけ・冪等・PC の更新を跨いで残る</li>
 *   <li>放行の写し（skipReleasedBy）は確定・署名・明細確認・完了のどこでも消えない</li>
 *   <li>証件なしの申告の便も署名へ入る時に電話・住所を断る（NAME_SIGN は今までどおり）</li>
 *   <li>平板が「お店に登録があります」と出した老客の住所はサーバも断らない（PC に放行の口が出ないので、断ると行き止まる）</li>
 *   <li>平板の自動保存だけが載せる contactPending は、確定・署名・完了の申告に残らない</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterOcrStrictContactIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static TransactionTemplate tx;
    static final ObjectMapper JSON = new ObjectMapper();
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    static final String OCR = "{\"name\":\"架空 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\"}";
    static final String PERSON = "{\"name\":\"架空 太郎\",\"address\":\"連絡先二丁目\",\"phone\":\"000-0000-0011\",\"occupation\":\"会社員\"}";
    static final String TABLET_STAMP = "2026-10-11T10:00:00.000Z";
    static final CurrentActor OPERATOR = new CurrentActor(1L, null, "合成操作員", "OPERATOR", Set.of());
    static final CurrentActor OTHER = new CurrentActor(2L, null, "別の操作員", "OPERATOR", Set.of());
    static final CurrentActor ADMIN = new CurrentActor(9L, null, "合成管理者", "ADMIN", Set.of());

    CounterPartyRegistrationService registration;
    CounterSessionService sessions;
    UUID shift;
    UUID device;
    UUID session;
    long intake;
    String plate;
    long iron;
    long copper;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
    }

    @BeforeEach void setup() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,counter_shifts,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        registration = new CounterPartyRegistrationService(jdbc);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','246810','合成管理者',1,?)",
                shift, LocalDateTime.now(JST));
        device = newDevice();
        session = UUID.randomUUID();
        plate = UUID.randomUUID().toString().substring(0, 8);
        intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) VALUES ('FRONT','image/png',1,?,?,'UPLOAD','DONE',?,?) RETURNING id",
                Long.class, "0".repeat(64), new byte[]{1}, OCR, LocalDateTime.now());
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,created_at,updated_at,expires_at) VALUES (?,?,1,'合成操作員','tab-1',?,'PROFILE','IN_PROGRESS','{}',?,?,?,?)",
                session, device, plate, intake, LocalDateTime.now(), LocalDateTime.now(), LocalDateTime.now().plusHours(2));
        iron = product("合成鉄B1", "鉄類");
        copper = product("合成電線B1", "線類");
    }

    UUID newDevice() {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) VALUES (?,'合成受付','PRIMARY',?,?,?,'ACTIVE',?,'合成管理者',?,?)",
                id, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now, now, shift);
        return id;
    }
    long product(String name, String category) {
        return jdbc.queryForObject("INSERT INTO products(name,category,unit_price) VALUES (?,?,100) ON CONFLICT(name) DO UPDATE SET category=EXCLUDED.category RETURNING id",
                Long.class, name, category);
    }
    static List<CounterQuickVisitService.AssessmentLine> items(long productId, long amount) {
        return List.of(new CounterQuickVisitService.AssessmentLine(productId, amount));
    }
    JsonNode display() throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, session));
    }
    JsonNode displayOf(UUID id) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, id));
    }
    String submitted() {
        return jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?", String.class, session);
    }
    JsonNode submittedDeclared() throws Exception {
        return JSON.readTree(submitted()).path("declared");
    }
    ObjectNode person() throws Exception {
        return (ObjectNode) JSON.readTree(PERSON);
    }
    /** 平板が送る申告（電話が空・平板自身の「とばした」印つき） */
    ObjectNode phoneBlankWithTabletStamp() throws Exception {
        ObjectNode d = person();
        d.put("phone", "");
        d.putObject("skipped").put("phone", TABLET_STAMP);
        return d;
    }
    static String envelope(JsonNode declared) {
        return JSON.createObjectNode().set("declared", declared).toString();
    }
    static org.assertj.core.api.ThrowingConsumer<CustomerIdDocumentService.IdDocumentException> code(String expected) {
        return e -> {
            assertThat(e.code()).isEqualTo(expected);
            assertThat(e.status().value()).isEqualTo(400);
        };
    }
    void sign() {
        String png = java.util.Base64.getEncoder().encodeToString(new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 1});
        new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(session, device, png, "[[1,2,3]]", 10, 10, 3, 1, 500, false, "TOUCH", 1000L, null, "test-v1"));
    }

    // ── identityCheck: サーバだけが書く・判定は assess だけ ─────────────────────────────────────────

    @Test void aSmallIronVisitIsStrictTooAndTheTabletCannotSkipThePhone() throws Exception {
        // 🔴 大王 2026-10-12／10-14「不管多少钱…都要扫描…没电话的补电话」: 銅なし 1 万円未満でも FULL（以前は NAME_SIGN）
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        registration.select(session, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        assertThatThrownBy(() -> registration.confirm(session, device, phoneBlankWithTabletStamp()))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_PHONE_REQUIRED"));
    }

    @Test void aLineWithoutAnAmountYetIsNotASmallVisit() throws Exception {
        // 2026-10-12 本番: 品目を選んだだけで重量未入力（金額 0）の行で受付を出すと NAME_SIGN になり、電話・住所が緩い側へ倒れた
        sessions.updateDisplay(session, "{}", items(iron, 0));
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        sessions.updateDisplay(session, "{}", List.of(new CounterQuickVisitService.AssessmentLine(iron, 500L),
                new CounterQuickVisitService.AssessmentLine(iron, 0L)));
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        sessions.updateDisplay(session, "{}", items(iron, 500));   // 打ち終わっても厳しい側（2026-10-14〜）
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        // 新規受付の側も同じ判定
        UUID fresh = tx.execute(t -> sessions.request(newDevice(), 1L, "合成操作員", "tab-z", "5555", null, null,
                null, "v", "STANDARD", null, items(iron, 0), null));
        assertThat(displayOf(fresh).path("identityCheck").asText()).isEqualTo("FULL");
    }

    @Test void aZeroAmountLineDoesNotBlockTheCorporateQuickSignAssessment() {
        // 🔴 A 審 #763 P1: 金額 0 を「明細未確定」とするのは identityCheck だけ。共用の assess を変えると
        //    法人快速署名が requireEligible で「明細が未確定です」と断られて送れなくなる（保存時は assessSaved で再判定）
        var assessment = new CounterQuickVisitService(jdbc).assess(items(iron, 0));
        assertThat(assessment.known()).isTrue();
        assertThat(assessment.required()).isFalse();
    }

    @Test void copperTenThousandUnknownOrEmptyDetailsAreFull() throws Exception {
        sessions.updateDisplay(session, "{}", items(copper, 1));
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        sessions.updateDisplay(session, "{}", items(iron, 10_000));
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        sessions.updateDisplay(session, "{}", items(987_654_321L, 1));
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        // 前端は無効な行を productId=0 で送る
        sessions.updateDisplay(session, "{}", items(0, 1));
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        sessions.updateDisplay(session, "{}", List.of());
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        assertThat(sessions.find(session).orElseThrow().identityCheck()).isEqualTo("FULL");
        // 厳しい側では平板の「とばす」は効かない
        registration.select(session, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        assertThatThrownBy(() -> registration.confirm(session, device, phoneBlankWithTabletStamp()))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_PHONE_REQUIRED"));
    }

    @Test void anUpdateWithoutDetailsKeepsThePreviousJudgementAndTheClientCannotForgeIt() throws Exception {
        // 明細を添えていない受付に客側が NAME_SIGN を混ぜても鍵は書かれない（厳しい側のまま）
        sessions.updateDisplay(session, "{\"identityCheck\":\"NAME_SIGN\",\"plateNo\":\"12\"}", null);
        assertThat(display().has("identityCheck")).isFalse();
        assertThat(sessions.find(session).orElseThrow().identityCheck()).isNull();
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        sessions.updateDisplay(session, "{\"identityCheck\":\"NAME_SIGN\",\"plateNo\":\"34\"}", null);
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        sessions.updateDisplay(session, "{\"identityCheck\":\"NAME_SIGN\"}", items(copper, 1));
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
        sessions.updateDisplay(session, "{\"identityCheck\":\"NAME_SIGN\"}", null);
        assertThat(display().path("identityCheck").asText()).isEqualTo("FULL");
    }

    @Test void aSaleSessionNeverGetsAJudgement() throws Exception {
        jdbc.update("UPDATE counter_sessions SET display_json='{\"mode\":\"SALE\"}' WHERE id=?", session);
        sessions.updateDisplay(session, "{\"mode\":\"SALE\",\"identityCheck\":\"NAME_SIGN\"}", items(iron, 9_999));
        assertThat(display().has("identityCheck")).isFalse();
    }

    @Test void aNewReceptionWritesTheJudgementOnlyForAStandardPurchaseWithDetails() throws Exception {
        String forged = "{\"identityCheck\":\"NAME_SIGN\",\"contactWaiver\":{\"phone\":{\"at\":\"2000-01-01T00:00\",\"by\":\"偽\"}}}";
        UUID small = tx.execute(t -> sessions.request(newDevice(), 1L, "合成操作員", "tab-a", "1111", null, null,
                "{\"contactWaiver\":{\"phone\":{\"at\":\"2000-01-01T00:00\"}}}", "v", "STANDARD", null, items(iron, 9_999), null));
        assertThat(displayOf(small).path("identityCheck").asText()).isEqualTo("FULL");
        assertThat(displayOf(small).has("contactWaiver")).isFalse();
        UUID big = tx.execute(t -> sessions.request(newDevice(), 1L, "合成操作員", "tab-b", "2222", null, null,
                forged, "v", "STANDARD", null, items(copper, 1), null));
        assertThat(displayOf(big).path("identityCheck").asText()).isEqualTo("FULL");
        assertThat(displayOf(big).has("contactWaiver")).isFalse();
        UUID none = tx.execute(t -> sessions.request(newDevice(), 1L, "合成操作員", "tab-c", "3333", null, null,
                forged, "v", "STANDARD", null, null, null));
        assertThat(displayOf(none).has("identityCheck")).isFalse();
        assertThat(displayOf(none).has("contactWaiver")).isFalse();
        UUID sale = tx.execute(t -> sessions.request(newDevice(), 1L, "合成操作員", "tab-d", "4444", null, null,
                "{\"mode\":\"SALE\",\"identityCheck\":\"NAME_SIGN\"}", "v", "STANDARD", null, items(iron, 9_999), null));
        assertThat(displayOf(sale).has("identityCheck")).isFalse();
    }

    // ── 係員の放行（POST /counter/sessions/{id}/contact-waiver） ─────────────────────────────────

    @Test void onlyTheSessionsOperatorOrAnAdminMayReleaseAndOnlyPhoneOrAddress() throws Exception {
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "PHONE", OTHER)).isInstanceOf(ForbiddenOperationException.class);
        assertThat(display().has("contactWaiver")).isFalse();
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "EMAIL", OPERATOR)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, null, OPERATOR)).isInstanceOf(IllegalArgumentException.class);
        var byAdmin = sessions.recordContactWaiver(session, "ADDRESS", ADMIN);
        assertThat(byAdmin.address().by()).isEqualTo("合成管理者");
        assertThat(display().path("contactWaiver").path("address").path("operatorId").asLong()).isEqualTo(9L);
        assertThat(display().path("contactWaiver").has("phone")).isFalse();
    }

    @Test void aRepeatedWaiverKeepsTheFirstStamp() throws Exception {
        var first = sessions.recordContactWaiver(session, "PHONE", OPERATOR);
        var again = sessions.recordContactWaiver(session, "PHONE", ADMIN);
        assertThat(again.phone().at()).isEqualTo(first.phone().at());
        assertThat(again.phone().by()).isEqualTo("合成操作員");
        assertThat(display().path("contactWaiver").path("phone").path("by").asText()).isEqualTo("合成操作員");
    }

    @Test void aWaiverIsRefusedForSaleQuickSignedExpiredOrEndedSessions() throws Exception {
        jdbc.update("UPDATE counter_sessions SET display_json='{\"mode\":\"SALE\"}' WHERE id=?", session);
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "PHONE", OPERATOR)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET display_json='{}', reception_mode='CORPORATE_QUICK' WHERE id=?", session);
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "PHONE", OPERATOR)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET reception_mode='STANDARD', signed_at=? WHERE id=?", LocalDateTime.now(), session);
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "PHONE", OPERATOR)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET signed_at=NULL, expires_at=? WHERE id=?", LocalDateTime.now(JST).minusMinutes(1), session);
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "PHONE", OPERATOR)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET expires_at=?, status='CANCELLED', cancel_reason='RECOVERY_END' WHERE id=?", LocalDateTime.now(JST).plusHours(1), session);
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "PHONE", OPERATOR)).isInstanceOf(IllegalStateException.class);
        assertThat(display().has("contactWaiver")).isFalse();
        // 対照: 同じ受付を生きた普通の買取へ戻せば通る
        jdbc.update("UPDATE counter_sessions SET status='IN_PROGRESS', cancel_reason=NULL WHERE id=?", session);
        assertThat(sessions.recordContactWaiver(session, "PHONE", OPERATOR).phone()).isNotNull();
    }

    @Test void aWaiverSurvivesPcUpdatesAndAClientCopyIsDropped() throws Exception {
        var mark = sessions.recordContactWaiver(session, "PHONE", OPERATOR);
        sessions.updateDisplay(session, "{\"plateNo\":\"56\"}", items(iron, 9_999));
        assertThat(display().path("contactWaiver").path("phone").path("at").asText()).isEqualTo(mark.phone().at());
        sessions.updateDisplay(session, "{\"contactWaiver\":{\"address\":{\"at\":\"2000-01-01T00:00\",\"by\":\"偽\"}}}", null);
        assertThat(display().path("contactWaiver").path("phone").path("at").asText()).isEqualTo(mark.phone().at());
        assertThat(display().path("contactWaiver").has("address")).isFalse();
    }

    @Test void theSessionRowCarriesTheJudgementAndTheWaiver() throws Exception {
        var row = sessions.find(session).orElseThrow();
        assertThat(row.identityCheck()).isNull();
        assertThat(row.contactWaiver()).isNull();
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        var mark = sessions.recordContactWaiver(session, "PHONE", OPERATOR);
        row = sessions.find(session).orElseThrow();
        assertThat(row.identityCheck()).isEqualTo("FULL");
        assertThat(row.contactWaiver().phone().by()).isEqualTo("合成操作員");
        assertThat(row.contactWaiver().phone().at()).isEqualTo(mark.phone().at());
        assertThat(row.contactWaiver().address()).isNull();
        // 知らない値は出さない（厳しい側）
        ObjectNode d = (ObjectNode) display();
        d.put("identityCheck", "SOMETHING");
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?", d.toString(), session);
        assertThat(sessions.find(session).orElseThrow().identityCheck()).isNull();
    }

    // ── 放行の写し（skipReleasedBy）は署名・明細・完了で消えない ───────────────────────────────

    @Test void aConfirmedReleaseSurvivesSigningDetailsAndTheFinalConfirm() throws Exception {
        registration.select(session, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        var mark = sessions.recordContactWaiver(session, "PHONE", OPERATOR);
        ObjectNode blank = person();
        blank.put("phone", "");
        blank.putObject("skipped").put("phone", mark.phone().at());
        var state = registration.confirm(session, device, blank);
        assertThat(state.declared().path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成操作員");
        // 平板は確定済みの申告を載せて署名へ入る（CounterTabletPage: advance('SIGNATURE', declarationEnvelope(state.declared))）
        sessions.markStep(session, device, "SIGNATURE", envelope(state.declared()));
        assertThat(submittedDeclared().path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成操作員");
        assertThat(submittedDeclared().path("skipReleasedBy").path("phone").path("operatorId").asLong()).isEqualTo(1L);
        assertThat(submittedDeclared().path("skipped").path("phone").asText()).isEqualTo(mark.phone().at());
        sign();
        // 明細・完了の便は平板の今の申告（放行の写しを持たない）を載せてくる
        sessions.markStep(session, device, "DETAILS", envelope(blank));
        assertThat(submittedDeclared().path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成操作員");
        sessions.confirm(session, device, envelope(blank), "DETAILS");
        assertThat(submittedDeclared().path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成操作員");
    }

    // ── 証件なしの申告の便（確認頁を通らずに署名へ入る） ────────────────────────────────────

    @Test void aStrictDeclarationCannotSignWithABlankPhoneOrAddressUnlessTheOperatorReleasedIt() throws Exception {
        assertThatThrownBy(() -> sessions.markStep(session, device, "SIGNATURE", envelope(phoneBlankWithTabletStamp())))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_PHONE_REQUIRED"));
        ObjectNode noAddress = person();
        noAddress.put("address", "");
        noAddress.putObject("skipped").put("address", TABLET_STAMP);
        assertThatThrownBy(() -> sessions.markStep(session, device, "SIGNATURE", envelope(noAddress)))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_ADDRESS_REQUIRED"));
        assertThat(submitted()).isNull();
        assertThat(jdbc.queryForObject("SELECT step FROM counter_sessions WHERE id=?", String.class, session)).isEqualTo("PROFILE");

        var mark = sessions.recordContactWaiver(session, "PHONE", OPERATOR);
        ObjectNode released = phoneBlankWithTabletStamp();
        released.putObject("skipReleasedBy").putObject("phone").put("by", "偽の係員");
        sessions.markStep(session, device, "SIGNATURE", envelope(released));
        assertThat(submittedDeclared().path("skipped").path("phone").asText()).isEqualTo(mark.phone().at());
        assertThat(submittedDeclared().path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成操作員");
        sign();
        // 平板が段ごとに送り直す申告（放行の時刻の印だけ・写しは無い）でも写しは残る
        ObjectNode tablet = person();
        tablet.put("phone", "");
        tablet.putObject("skipped").put("phone", mark.phone().at());
        sessions.markStep(session, device, "DETAILS", envelope(tablet));
        assertThat(submittedDeclared().path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成操作員");
        sessions.confirm(session, device, envelope(tablet), "DETAILS");
        assertThat(submittedDeclared().path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成操作員");
    }

    @Test void aSmallIronDeclarationCannotSignWithTheTabletsOwnSkip() throws Exception {
        // 🔴 2026-10-14〜 銅なし 1 万円未満も厳しい側（以前は NAME_SIGN で平板の「とばす」が通った）
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        assertThatThrownBy(() -> sessions.markStep(session, device, "SIGNATURE", envelope(phoneBlankWithTabletStamp())))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_PHONE_REQUIRED"));
    }

    // ── 平板が「お店に登録があります」と出した老客の住所 ─────────────────────────────────────

    long documentedCustomer(String address) {
        long id = jdbc.queryForObject("INSERT INTO customers(name,address,phone,customer_kind) VALUES ('架空 太郎',?,'000-0000-0077','INDIVIDUAL') RETURNING id",
                Long.class, address);
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE','架空 太郎','架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',now())",
                id, "2".repeat(64), new byte[]{1});
        return id;
    }

    @Test void aDocumentMatchedReturningCustomerWithAnAddressOnFileMayLeaveTheAddressBlankLikeTheTabletSays() throws Exception {
        documentedCustomer("主档の住所");
        registration.select(session, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        // PC は客を挂けていない ＝ 確定の時点で personalCustomerId はまだ無い（証件の照合は confirm の後）
        assertThat(display().path("partySelection").has("personalCustomerId")).isFalse();
        assertThat(sessions.readingFor(session, device).returning().addressOnFile()).isTrue();
        ObjectNode blank = person();
        blank.put("address", "");
        blank.putObject("skipped").put("address", TABLET_STAMP);
        var confirmed = registration.confirm(session, device, blank);
        assertThat(confirmed.declared().path("address").asText()).isEmpty();
        assertThat(confirmed.declared().path("skipped").path("address").asText()).isEqualTo(TABLET_STAMP);
    }

    @Test void withoutAnAddressOnFileTheTabletAsksAndTheServerRefusesTheBlankAddress() throws Exception {
        documentedCustomer(null);
        registration.select(session, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        assertThat(sessions.readingFor(session, device).returning().addressOnFile()).isFalse();
        ObjectNode blank = person();
        blank.put("address", "");
        blank.putObject("skipped").put("address", TABLET_STAMP);
        assertThatThrownBy(() -> registration.confirm(session, device, blank))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_ADDRESS_REQUIRED"));
    }

    @Test void aPcAttachedCustomerWithAnAddressOnFileLetsTheDeclarationSignWithABlankAddress() throws Exception {
        // 証件が読めなかった（申告の便）。平板は PC が挂けた客の主档から回填し「お店に登録があります」と出す
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='FAILED', ocr_json=NULL WHERE id=?", intake);
        long attached = jdbc.queryForObject("INSERT INTO customers(name,address,phone,customer_kind) VALUES ('挂け 太郎','主档の住所','000-0000-0066','INDIVIDUAL') RETURNING id", Long.class);
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?", attached, session);
        assertThat(sessions.readingFor(session, device).returning().addressOnFile()).isTrue();
        ObjectNode blank = person();
        blank.put("address", "");
        blank.putObject("skipped").put("address", TABLET_STAMP);
        sessions.markStep(session, device, "SIGNATURE", envelope(blank));
        assertThat(submittedDeclared().path("skipped").path("address").asText()).isEqualTo(TABLET_STAMP);
        // 対照: 主档に住所が無ければ断る
        jdbc.update("UPDATE counter_sessions SET step='PROFILE', submitted_json=NULL WHERE id=?", session);
        jdbc.update("UPDATE customers SET address=NULL WHERE id=?", attached);
        assertThatThrownBy(() -> sessions.markStep(session, device, "SIGNATURE", envelope(blank)))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_ADDRESS_REQUIRED"));
    }

    // ── contactPending は自動保存だけ ──────────────────────────────────────────────────

    @Test void contactPendingIsKeptForTheAutosaveButNeverFrozenIntoConfirmedOrSignedDeclarations() throws Exception {
        ObjectNode pending = person();
        pending.putArray("contactPending").add("phone").add("address");
        sessions.saveDeclared(session, device, envelope(pending));
        assertThat(submittedDeclared().path("contactPending").isArray()).isTrue();
        // 証件なしの申告の便で署名へ入る
        sessions.markStep(session, device, "SIGNATURE", envelope(pending));
        assertThat(submittedDeclared().has("contactPending")).isFalse();
        sign();
        sessions.markStep(session, device, "DETAILS", envelope(pending));
        assertThat(submittedDeclared().has("contactPending")).isFalse();
        sessions.confirm(session, device, envelope(pending), "DETAILS");
        assertThat(submittedDeclared().has("contactPending")).isFalse();
    }

    @Test void theAutosaveDropsForgedReleasesButKeepsTheTabletsPendingMark() throws Exception {
        // A 審 #740 P3: 平板が自動保存に「係員が放行した」写しを混ぜても残さない（server だけが書く）。止まっている印は残す
        ObjectNode d = person();
        d.put("phone", "");
        d.putArray("contactPending").add("phone");
        d.putObject("skipReleasedBy").putObject("phone").put("by", "偽の係員").put("at", "2000-01-01T00:00");
        d.putObject("nameReleasedBy").put("by", "偽の係員").put("name", "架空 太郎");
        sessions.saveDeclared(session, device, envelope(d));
        JsonNode saved = submittedDeclared();
        assertThat(saved.has("skipReleasedBy")).isFalse();
        assertThat(saved.has("nameReleasedBy")).isFalse();
        assertThat(saved.path("contactPending").get(0).asText()).isEqualTo("phone");
        assertThat(saved.path("name").asText()).isEqualTo("架空 太郎");
    }

    @Test void contactPendingNeverReachesARegistrationConfirmInEitherJudgement() throws Exception {
        registration.select(session, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        ObjectNode pending = person();
        pending.putArray("contactPending").add("phone");
        assertThat(registration.confirm(session, device, pending).declared().has("contactPending")).isFalse();
        assertThat(submittedDeclared().has("contactPending")).isFalse();
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        pending.put("phone", "000-0000-0099");
        assertThat(registration.confirm(session, device, pending).declared().has("contactPending")).isFalse();
    }

    // ── 放行は「その時の証件の人」に押した物（2026-10-11 審査 P2） ──────────────────────────────

    long anotherDocument(String name) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) VALUES ('FRONT','image/png',1,?,?,'UPLOAD','DONE',?,?) RETURNING id",
                Long.class, "3".repeat(64), new byte[]{3}, OCR.replace("架空 太郎", name), LocalDateTime.now());
    }

    @Test void aRescanOfAnotherDocumentDropsTheWaiversButResendingTheSameDocumentKeepsThem() throws Exception {
        var mark = sessions.recordContactWaiver(session, "PHONE", OPERATOR);
        sessions.recordContactWaiver(session, "NAME", "架空 太郎", OPERATOR);
        sessions.attachIntake(session, device, intake);   // 同じ写しの再送
        assertThat(display().path("contactWaiver").path("phone").path("at").asText()).isEqualTo(mark.phone().at());
        assertThat(display().path("contactWaiver").path("name").path("name").asText()).isEqualTo("架空 太郎");
        sessions.attachIntake(session, device, anotherDocument("別人 花子"));   // 別の証件へ読み直し
        assertThat(display().has("contactWaiver")).isFalse();
        assertThat(sessions.find(session).orElseThrow().contactWaiver()).isNull();
        registration.select(session, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        ObjectNode blank = person();
        blank.put("name", "別人 花子");
        blank.put("phone", "");
        blank.putObject("skipped").put("phone", mark.phone().at());   // 平板が前の人の放行の時刻を持ったまま送ってきても
        assertThatThrownBy(() -> registration.confirm(session, device, blank))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_PHONE_REQUIRED"));
        assertThat(display().path("partySelection").path("confirmed").asBoolean()).isFalse();
        // 出口は残る: 係員がこの人に押し直せば通り、写しは押し直した人・時刻
        var again = sessions.recordContactWaiver(session, "PHONE", ADMIN);
        var confirmed = registration.confirm(session, device, blank);
        assertThat(confirmed.declared().path("skipReleasedBy").path("phone").path("by").asText()).isEqualTo("合成管理者");
        assertThat(confirmed.declared().path("skipped").path("phone").asText()).isEqualTo(again.phone().at());
    }

    // ── OCR が氏名を読み違えたときの出口: 係員が証明書の実物と目視で照らす（2026-10-11 審査 P1） ──────

    @Test void aMisreadIdNameBlocksUntilTheOperatorEyeChecksTheDeclaredNameAndTheReleaseIsFrozen() throws Exception {
        // 本番 2026-09-25: OCR が氏名を「ムヒ」と読んだ。客は正しい全名を書いている
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json=? WHERE id=?", OCR.replace("架空 太郎", "ムヒ"), intake);
        registration.select(session, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        ObjectNode declared = person();
        declared.putObject("nameReleasedBy").put("by", "偽の係員").put("at", "2000-01-01T00:00");   // 平板の偽の写しは効かない
        assertThatThrownBy(() -> registration.confirm(session, device, declared))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_NAME_NOT_ID_NAME"));
        // 別の氏名を確かめた印では通らない（客が書き換えた氏名には効かない）
        sessions.recordContactWaiver(session, "NAME", "架空 次郎", OPERATOR);
        assertThatThrownBy(() -> registration.confirm(session, device, declared))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class, code("COUNTER_NAME_NOT_ID_NAME"));
        assertThat(display().path("partySelection").path("confirmed").asBoolean()).isFalse();
        // 申告の氏名で押し直す（空白・異体字は同じと見る）→ 前の印に替わり、確定でき、誰が・いつが申告に写る
        var mark = sessions.recordContactWaiver(session, "NAME", "架空太郎", OPERATOR);
        assertThat(mark.name().name()).isEqualTo("架空太郎");
        var confirmed = registration.confirm(session, device, declared);
        assertThat(confirmed.declared().path("name").asText()).isEqualTo("架空 太郎");
        assertThat(confirmed.declared().path("nameReleasedBy").path("by").asText()).isEqualTo("合成操作員");
        assertThat(confirmed.declared().path("nameReleasedBy").path("operatorId").asLong()).isEqualTo(1L);
        assertThat(confirmed.declared().path("nameReleasedBy").path("at").asText()).isEqualTo(mark.name().at());
        // 署名・明細・完了でも写しは残る（平板が後から送る申告は写しを持たない）
        sessions.markStep(session, device, "SIGNATURE", envelope(confirmed.declared()));
        assertThat(submittedDeclared().path("nameReleasedBy").path("by").asText()).isEqualTo("合成操作員");
        sign();
        sessions.markStep(session, device, "DETAILS", envelope(person()));
        sessions.confirm(session, device, envelope(person()), "DETAILS");
        assertThat(submittedDeclared().path("nameReleasedBy").path("by").asText()).isEqualTo("合成操作員");
    }

    @Test void aCorrectlyReadNameNeedsNoReleaseAndCarriesNoReleaseCopy() throws Exception {
        registration.select(session, device, new CounterPartyRegistrationService.Selection("INDIVIDUAL", null, null, null, null));
        sessions.recordContactWaiver(session, "NAME", "架空 太郎", OPERATOR);
        assertThat(registration.confirm(session, device, person()).declared().has("nameReleasedBy")).isFalse();
    }

    @Test void theNameReleaseNeedsANameKeepsTheFirstStampForTheSameNameAndIsRefusedWhereTheOthersAre() throws Exception {
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "NAME", null, OPERATOR)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "NAME", " 123 ", OPERATOR)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "NAME", "架空 太郎", OTHER)).isInstanceOf(ForbiddenOperationException.class);
        assertThat(display().has("contactWaiver")).isFalse();
        var first = sessions.recordContactWaiver(session, "NAME", "架空 太郎", OPERATOR);
        var again = sessions.recordContactWaiver(session, "NAME", "架空　太郎", ADMIN);
        assertThat(again.name().at()).isEqualTo(first.name().at());
        assertThat(again.name().by()).isEqualTo("合成操作員");
        assertThat(sessions.find(session).orElseThrow().contactWaiver().name().name()).isEqualTo("架空 太郎");
        jdbc.update("UPDATE counter_sessions SET display_json='{\"mode\":\"SALE\"}' WHERE id=?", session);
        assertThatThrownBy(() -> sessions.recordContactWaiver(session, "NAME", "架空 太郎", OPERATOR)).isInstanceOf(IllegalStateException.class);
    }

    @Test void aForgedNameReleaseNeverReachesASignedDeclaration() throws Exception {
        ObjectNode forged = person();
        forged.putObject("nameReleasedBy").put("by", "偽の係員");
        sessions.markStep(session, device, "SIGNATURE", envelope(forged));
        assertThat(submittedDeclared().has("nameReleasedBy")).isFalse();
        // NAME_SIGN の受付でも同じ
        jdbc.update("UPDATE counter_sessions SET step='PROFILE', submitted_json=NULL WHERE id=?", session);
        sessions.updateDisplay(session, "{}", items(iron, 9_999));
        sessions.markStep(session, device, "SIGNATURE", envelope(forged));
        assertThat(submittedDeclared().has("nameReleasedBy")).isFalse();
    }
}
