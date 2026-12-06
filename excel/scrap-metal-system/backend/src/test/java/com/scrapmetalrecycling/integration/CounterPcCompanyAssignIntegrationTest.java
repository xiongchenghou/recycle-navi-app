package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

/**
 * 🔴 受付の死路：PC が会社を挂けずに派単 → 客が OCR で「法人」を選ぶ → OCR は「係員が会社を指定するまで」待つが、
 * PC には何も出ず、PC の顧客欄で会社を選んでも受付へ届かない（pcCustomerId は派単時にしか書かれない）。
 * OCR の申告は毎秒 400 で拒まれ続け（生産 2,567 回）、出口は取消→再派単→証件の読み直しだけだった（2026-10-10 P0・生産副本で再現）。
 *
 * <p>出口: <b>会社がまだ無く、客が「法人」を選んだ受付だけ</b>、PC が会社を指定できる（A 審査の窄版）。
 * 既に会社が在る受付の付け替えはしない（別の取捨・大王の裁定待ち）。主档・証件の帰属は動かさない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("PC が「法人」を選んだ受付へ会社を指定して死路を抜ける（実 DB）")
class CounterPcCompanyAssignIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final ObjectMapper JSON = new ObjectMapper();
    CounterPartyRegistrationService registration;
    CounterSessionService sessions;
    UUID device, session;
    long intake;
    String plate;
    static final String OCR = "{\"name\":\"架空 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\"}";
    static final String PERSON = "{\"name\":\"架空 太郎\",\"address\":\"連絡先二丁目\",\"phone\":\"000-0000-0011\"}";

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void setup() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        registration = new CounterPartyRegistrationService(jdbc);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        device = UUID.randomUUID(); session = UUID.randomUUID(); plate = UUID.randomUUID().toString().substring(0, 8);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成受付','PRIMARY',?,?,?,'ACTIVE',?,'合成管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) VALUES ('FRONT','image/png',1,?,?,'UPLOAD','DONE',?,?) RETURNING id",
                Long.class, "0".repeat(64), new byte[]{1}, OCR, LocalDateTime.now());
        // 生産の形：PC は会社を挂けずに派単（display に pcCustomerId:null、customer_id なし）
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,created_at,updated_at,expires_at) "
                        + "VALUES (?,?,1,'合成操作員','tab-1',?,'PROFILE','IN_PROGRESS','{\"pcCustomerId\":null}',?,?,?,?)",
                session, device, plate, intake, LocalDateTime.now(), LocalDateTime.now(), LocalDateTime.now().plusHours(2));
    }

    long company(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name,address,phone,plate_no,customer_kind) VALUES (?,'会社住所','000-0000-9999',?,'CORPORATE') RETURNING id", Long.class, name, plate);
    }
    long individual() {
        return jdbc.queryForObject("INSERT INTO customers(name,address,plate_no,customer_kind) VALUES ('架空 次郎','個人住所',?,'INDIVIDUAL') RETURNING id", Long.class, plate);
    }
    /** 会社の名簿に居て、この証件の控えを持つ担当者（既存 IT の documentedContact と同じ形） */
    long contact(long company, String name) {
        long contact = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,phone,birth_date,is_primary,created_at,updated_at) VALUES (?,?,'000-0000-0055','1990-01-02',false,?,?) RETURNING id",
                Long.class, company, name, LocalDateTime.now(), LocalDateTime.now());
        jdbc.update("INSERT INTO customer_id_documents(customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) "
                        + "VALUES (?,?,'FRONT','image/png',1,?,?,'UPLOAD',?,'架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',?)",
                company, contact, "0".repeat(64), new byte[]{1}, name, LocalDateTime.now());
        return contact;
    }
    JsonNode display() throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, session));
    }
    /** OCR 上で客が「法人」を選ぶ（会社なし → companySelectionRequired） */
    void tabletChoosesCorporate() {
        var state = registration.select(session, device, new CounterPartyRegistrationService.Selection("CORPORATE", null, null, null, null));
        assertThat(state.selection().path("companySelectionRequired").asBoolean()).isTrue();
    }
    String codeOf(Throwable t) {
        return t instanceof CustomerIdDocumentService.IdDocumentException e ? e.code() : null;
    }

    @Test @DisplayName("🔴 再現→出口: 会社なしで「法人」→申告は COMPANY_SELECTION_REQUIRED で拒否 → PC が会社を指定 → OCR は読み直さずに先へ進める")
    void pcAssignsCompanyAndTheTabletCanContinueWithoutRescan() throws Exception {
        long acme = company("合成運送（株）");
        tabletChoosesCorporate();
        assertThatThrownBy(() -> sessions.saveDeclared(session, device, "{\"declared\":{\"party\":\"CORPORATE\",\"name\":\"架空 太郎\"}}"))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(CounterPartyRegistrationService.COMPANY_SELECTION_REQUIRED));

        // PC は display を受け取らない。会社待ちは受付の行で明示する（PC の提示条の元）
        assertThat(sessions.find(session).orElseThrow().awaitingPcCompany()).isTrue();

        var assigned = registration.assignPcCompany(session, "tab-1", acme, "合成操作員");

        assertThat(sessions.find(session).orElseThrow().awaitingPcCompany()).isFalse();
        assertThat(assigned.selection().path("companySelectionRequired").asBoolean()).isFalse();
        assertThat(assigned.selection().path("companyId").asLong()).isEqualTo(acme);
        assertThat(display().path("pcCustomerId").asLong()).isEqualTo(acme);
        assertThat(display().path("pcCompanyAssignment").path("companyId").asLong()).isEqualTo(acme);
        assertThat(display().path("pcCompanyAssignment").path("by").asText()).isEqualTo("合成操作員");
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?", Long.class, session)).isEqualTo(intake);
        // 同じ受付・同じ証件のまま、申告の保存と本人の確認が通る
        assertThatCode(() -> sessions.saveDeclared(session, device, "{\"declared\":{\"party\":\"CORPORATE\",\"name\":\"架空 太郎\"}}")).doesNotThrowAnyException();
        var confirmed = registration.confirm(session, device, JSON.readTree(PERSON));
        assertThat(confirmed.declared().path("company").path("id").asLong()).isEqualTo(acme);
    }

    /** 開単頁の「顧客登録」で作った直後の会社（住所・電話なし）。区分は前端が会社待ちのとき CORPORATE を付けて送る */
    long registeredOnPc(String name, String kind, String invoice) {
        return jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind,invoice_registration) VALUES (?,?,?,?) RETURNING id",
                Long.class, name, plate, kind, invoice);
    }

    @Test @DisplayName("🔴 2026-10-10 10:25 Q 報告（車号 4392 株式会社平野産業）: PC が「顧客登録」で作ったばかりの会社を指定でき、OCR は申告→本人確認まで進める")
    void aCompanyJustRegisteredOnThePcCanBeAssignedAndTheTabletContinues() throws Exception {
        long kuno = registeredOnPc("株式会社平野産業", "CORPORATE", "T1234567890123");
        tabletChoosesCorporate();
        registration.assignPcCompany(session, "tab-1", kuno, "合成操作員");
        assertThat(sessions.find(session).orElseThrow().awaitingPcCompany()).isFalse();
        assertThatCode(() -> sessions.saveDeclared(session, device, "{\"declared\":{\"party\":\"CORPORATE\",\"name\":\"架空 太郎\"}}")).doesNotThrowAnyException();
        assertThat(registration.confirm(session, device, JSON.readTree(PERSON)).declared().path("company").path("id").asLong()).isEqualTo(kuno);
    }

    @Test @DisplayName("法人格の表記が無い社名（山田商店）: 区分 CORPORATE で作れば指定できる・区分が空なら統一の判定で弾かれる（前端が区分を付けて作る理由）")
    void aPlainShopNameNeedsTheCorporateKindToBeAssignable() {
        tabletChoosesCorporate();
        long unknownKind = registeredOnPc("山田商店", null, null);
        assertNotAssignable(unknownKind, "tab-1");
        long corporate = registeredOnPc("山田商店", "CORPORATE", null);
        registration.assignPcCompany(session, "tab-1", corporate, "合成操作員");
        assertThat(sessions.find(session).orElseThrow().awaitingPcCompany()).isFalse();
    }

    // ===== 🔴 大王 2026-10-10: 会社待ちで PC に手で入った会社名から自動で決める（同じ会社が在れば指定・無ければ NONE） =====
    CounterPartyRegistrationService.AutoAssignResult auto(String name, String invoice) {
        return registration.autoAssignPcCompany(session, "tab-1", name, invoice, "合成操作員");
    }
    long customer(String name, String kind, String invoice) {
        return jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind,invoice_registration) VALUES (?,?,?,?) RETURNING id",
                Long.class, name, UUID.randomUUID().toString().substring(0, 6), kind, invoice);
    }
    String displayText() { return jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, session); }

    @Test @DisplayName("自動: 同じ会社が無ければ NONE（何も書かない）・在れば指定（半角括弧の表記ゆれも同じ会社）・監査は AUTO_MATCHED と操作員")
    void autoAssignsAnExistingCompanyByNormalizedNameAndWritesNothingWhenNoneExists() throws Exception {
        tabletChoosesCorporate();
        String before = displayText();
        var none = auto("株式会社平野産業", null);
        assertThat(none.outcome()).isEqualTo("NONE");
        assertThat(displayText()).isEqualTo(before);

        long kuno = customer("合成 産業（株）", "CORPORATE", null);
        var hit = auto("合成産業(株)", null);
        assertThat(hit.outcome()).isEqualTo("ASSIGNED");
        assertThat(hit.customerId()).isEqualTo(kuno);
        assertThat(display().path("pcCustomerId").asLong()).isEqualTo(kuno);
        assertThat(display().path("pcCompanyAssignment").path("source").asText()).isEqualTo("AUTO_MATCHED");
        assertThat(display().path("pcCompanyAssignment").path("by").asText()).isEqualTo("合成操作員");
        assertThat(sessions.find(session).orElseThrow().awaitingPcCompany()).isFalse();
    }

    @Test @DisplayName("自動: 空白（半角・全角）の差は同じ会社として引く")
    void matchesAcrossHalfAndFullWidthSpaces() throws Exception {
        tabletChoosesCorporate();
        long target = customer("株式会社　合成　商事", "CORPORATE", null);
        assertThat(auto(" 株式会社 合成商事 ", null).customerId()).isEqualTo(target);
    }

    @Test @DisplayName("自動: 同名が複数なら番号の最小・監査に同名件数／法人格は外さない（平野産業 ≠ 平野産業株式会社）")
    void picksTheSmallestIdAmongSameNamesAndNeverStripsTheLegalSuffix() throws Exception {
        tabletChoosesCorporate();
        customer("平野産業株式会社", "CORPORATE", null);
        assertThat(auto("平野産業", null).outcome()).isEqualTo("NONE");
        long first = customer("山田商店", "CORPORATE", null);
        customer("山田商店", "CORPORATE", null);
        var hit = auto("山田商店", null);
        assertThat(hit.customerId()).isEqualTo(first);
        assertThat(hit.sameNameCount()).isEqualTo(2);
        assertThat(display().path("pcCompanyAssignment").path("sameNameCount").asInt()).isEqualTo(2);
    }

    @Test @DisplayName("自動: 法人でない同名・統合済み・（営業の受付では）テストの顧客は候補にしない／同じ登録番号の法人は名前が違っても同じ会社")
    void skipsNonCorporateMergedAndTestCustomersAndMatchesTheSameRegistration() throws Exception {
        tabletChoosesCorporate();
        customer("山田商店", "INDIVIDUAL", null);
        long target = customer("合成ホールディングス（株）", "CORPORATE", null);
        long merged = customer("山田商店", "CORPORATE", null);
        jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?", target, merged);
        long test = customer("山田商店", "CORPORATE", null);
        jdbc.update("UPDATE customers SET is_test=true WHERE id=?", test);
        assertThat(auto("山田商店", null).outcome()).isEqualTo("NONE");

        long registered = customer("合成物流（株）", "CORPORATE", "T1234567890123");
        var hit = auto("ゴウセイ物流", "Ｔ1234567890123");
        assertThat(hit.customerId()).isEqualTo(registered);
    }

    @Test @DisplayName("自動: 会社待ちでない受付（客が法人を選んでいない）では探しも建てもしない・冪等（2 回目は ALREADY で書き換えない）")
    void doesNothingUnlessAwaitingAndIsIdempotent() throws Exception {
        long acme = company("合成運送（株）");
        assertThatThrownBy(() -> auto("合成運送（株）", null))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(CounterPartyRegistrationService.PC_COMPANY_NOT_ASSIGNABLE));
        // 同じ会社が無い場合も NONE（＝PC が作る合図）を返さない —— 会社待ちでない受付で主档を作らせない
        assertThatThrownBy(() -> auto("まだ無い新会社（株）", null))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(CounterPartyRegistrationService.PC_COMPANY_NOT_ASSIGNABLE));
        assertThat(display().has("pcCompanyAssignment")).isFalse();

        tabletChoosesCorporate();
        assertThat(auto("合成運送（株）", null).customerId()).isEqualTo(acme);
        String afterFirst = displayText();
        var again = auto("合成運送（株）", null);
        assertThat(again.outcome()).isEqualTo("ALREADY");
        assertThat(again.customerId()).isEqualTo(acme);
        assertThat(displayText()).isEqualTo(afterFirst);
    }

    @Test @DisplayName("自動で決めた同名の会社は、署名前なら操作員が別の会社へ選び直せる（監査に元の指定）・手で選んだ指定と署名後は従来どおり不可")
    void anAutoMatchedCompanyCanBeReplacedBeforeSignatureOnly() throws Exception {
        tabletChoosesCorporate();
        long a = customer("山田商店", "CORPORATE", null);
        customer("山田商店", "CORPORATE", null);
        auto("山田商店", null);
        long right = customer("山田商店本店", "CORPORATE", null);
        registration.assignPcCompany(session, "tab-1", right, "合成操作員");
        assertThat(display().path("pcCustomerId").asLong()).isEqualTo(right);
        assertThat(display().path("pcCompanyAssignment").path("replaced").path("companyId").asLong()).isEqualTo(a);
        // 手で選んだ指定はこれまでどおり付け替え不可
        assertNotAssignable(a, "tab-1");
    }

    @Test @DisplayName("自動で決めた同名の会社でも、署名後は選び直せない")
    void anAutoMatchedCompanyCannotBeReplacedAfterSignature() throws Exception {
        tabletChoosesCorporate();
        customer("山田商店", "CORPORATE", null);
        auto("山田商店", null);
        long other = customer("山田商店本店", "CORPORATE", null);
        jdbc.update("UPDATE counter_sessions SET signed_at=? WHERE id=?", LocalDateTime.now(), session);
        assertNotAssignable(other, "tab-1");
    }

    @Test @DisplayName("PC が新しい会社を自動建档して指定した印（AUTO_CREATED）を監査に残す")
    void recordsAutoCreatedSource() throws Exception {
        tabletChoosesCorporate();
        long created = customer("株式会社新設", "CORPORATE", null);
        registration.assignPcCompany(session, "tab-1", created, "合成操作員", CounterPartyRegistrationService.SOURCE_AUTO_CREATED);
        assertThat(display().path("pcCompanyAssignment").path("source").asText()).isEqualTo("AUTO_CREATED");
        assertThat(sessions.find(session).orElseThrow().awaitingPcCompany()).isFalse();
    }

    @Test @DisplayName("担当者は指定した会社の名簿で引き当てる・主档と証明書の帰属は動かさない")
    void contactIsMatchedWithinTheAssignedCompanyAndNoMasterOrIntakeOwnershipChanges() throws Exception {
        long other = company("別運送（株）"); contact(other, "架空 太郎");
        long acme = company("合成運送（株）"); long mine = contact(acme, "架空 太郎");
        String before = jdbc.queryForObject("SELECT string_agg(id||':'||name||':'||coalesce(address,'')||':'||coalesce(phone,''), '|' ORDER BY id) FROM customers", String.class);
        long contactsBefore = jdbc.queryForObject("SELECT count(*) FROM customer_contacts", Long.class);
        tabletChoosesCorporate();

        var assigned = registration.assignPcCompany(session, "tab-1", acme, "合成操作員");

        assertThat(assigned.selection().path("matchedContactId").asLong()).isEqualTo(mine);
        assertThat(jdbc.queryForObject("SELECT string_agg(id||':'||name||':'||coalesce(address,'')||':'||coalesce(phone,''), '|' ORDER BY id) FROM customers", String.class)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_contacts", Long.class)).isEqualTo(contactsBefore);
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?", Long.class, intake)).isNull();
    }

    @Test @DisplayName("🔴 誰がいつ会社を指定したかは、PC の明細送信で消えず・偽れない（A 審査 P1）")
    void assignmentAuditSurvivesAndCannotBeForgedByPcDisplayPushes() throws Exception {
        long acme = company("合成運送（株）");
        tabletChoosesCorporate();
        registration.assignPcCompany(session, "tab-1", acme, "合成操作員");
        JsonNode audit = display().path("pcCompanyAssignment");
        assertThat(audit.path("by").asText()).isEqualTo("合成操作員");

        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"items\":[]}");
        assertThat(display().path("pcCompanyAssignment")).isEqualTo(audit);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"items\":[],\"pcCompanyAssignment\":{\"companyId\":1,\"by\":\"偽者\",\"at\":\"2000-01-01T00:00\"}}");
        assertThat(display().path("pcCompanyAssignment")).isEqualTo(audit);
        assertThat(display().path("pcCustomerId").asLong()).isEqualTo(acme);
    }

    @Test @DisplayName("PC は会社の指定を持たない受付へ監査を偽って足せない")
    void pcCannotInjectAnAssignmentAuditIntoAnUnassignedVisit() throws Exception {
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"items\":[],\"pcCompanyAssignment\":{\"companyId\":1,\"by\":\"偽者\"}}");
        assertThat(display().has("pcCompanyAssignment")).isFalse();
    }

    @Test @DisplayName("🔴 既に会社が在る受付は付け替えない（窄版）")
    void doesNotReplaceAnAlreadyAssignedCompany() throws Exception {
        long first = company("先の会社（株）"), second = company("後の会社（株）");
        jdbc.update("UPDATE counter_sessions SET customer_id=?, display_json=? WHERE id=?", first, "{\"pcCustomerId\":" + first + "}", session);
        registration.select(session, device, new CounterPartyRegistrationService.Selection("CORPORATE", null, null, null, null));
        assertThatThrownBy(() -> registration.assignPcCompany(session, "tab-1", second, "合成操作員"))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(CounterPartyRegistrationService.PC_COMPANY_NOT_ASSIGNABLE));
        assertThat(display().path("pcCustomerId").asLong()).isEqualTo(first);
    }

    @Test @DisplayName("PC が個人を挂けていた受付も、会社の新規指定はしない（付け替えの一種）")
    void doesNotAssignWhenThePcAlreadyPickedSomeone() throws Exception {
        long person = individual(), acme = company("合成運送（株）");
        jdbc.update("UPDATE counter_sessions SET customer_id=?, display_json=? WHERE id=?", person, "{\"pcCustomerId\":" + person + "}", session);
        registration.select(session, device, new CounterPartyRegistrationService.Selection("CORPORATE", null, null, null, null));
        assertThatThrownBy(() -> registration.assignPcCompany(session, "tab-1", acme, "合成操作員"))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(CounterPartyRegistrationService.PC_COMPANY_NOT_ASSIGNABLE));
    }

    @Test @DisplayName("拒否: 客が法人を選んでいない・別タブ・署名後・収下後・法人でない・統合済み・テスト区分違い")
    void rejectsEveryUnsafeShape() {
        long acme = company("合成運送（株）");
        // 客がまだ法人を選んでいない
        assertNotAssignable(acme, "tab-1");
        tabletChoosesCorporate();
        // 別の開単タブ
        assertNotAssignable(acme, "tab-other");
        // 個人の顧客は会社として指定できない（統一の法人判定）
        assertNotAssignable(individual(), "tab-1");
        // 統合済みの会社
        long merged = company("統合元（株）");
        jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?", acme, merged);
        assertNotAssignable(merged, "tab-1");
        // テストの顧客を営業の受付へ
        long test = company("テスト会社（株）");
        jdbc.update("UPDATE customers SET is_test=true WHERE id=?", test);
        assertNotAssignable(test, "tab-1");
        // 署名後
        jdbc.update("UPDATE counter_sessions SET signed_at=? WHERE id=?", LocalDateTime.now(), session);
        assertNotAssignable(acme, "tab-1");
        jdbc.update("UPDATE counter_sessions SET signed_at=NULL, collected_at=? WHERE id=?", LocalDateTime.now(), session);
        assertNotAssignable(acme, "tab-1");
        // 終わった受付
        jdbc.update("UPDATE counter_sessions SET collected_at=NULL, status='CANCELLED' WHERE id=?", session);
        assertNotAssignable(acme, "tab-1");
    }

    void assertNotAssignable(long companyId, String tab) {
        assertThatThrownBy(() -> registration.assignPcCompany(session, tab, companyId, "合成操作員"))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(CounterPartyRegistrationService.PC_COMPANY_NOT_ASSIGNABLE));
    }
}
