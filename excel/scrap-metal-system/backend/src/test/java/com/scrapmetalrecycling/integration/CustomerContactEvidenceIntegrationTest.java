package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.controller.CustomerContactController;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerContactUpsertRequest;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerContactService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.apache.ibatis.mapping.Environment;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Disposable PG15 + signed JWT, real filters and actor mappers through standalone MockMvc.
 * AuthService and token epoch are mocks: not a socket/full Spring application check.
 * No app schedulers or OCR provider. */
@Testcontainers(disabledWithoutDocker = true)
class CustomerContactEvidenceIntegrationTest {
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules()
            .setSerializationInclusion(JsonInclude.Include.NON_NULL)
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private static final JwtUtil JWT = new JwtUtil("contact-evidence-test-0123456789abcdef0123456789", 3_600_000L);
    @Container @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("contact_evidence_test").withUsername("test").withPassword("test");
    private static JdbcTemplate jdbc;
    private static DataSource source;
    private static SqlSessionTemplate sessions;
    private static long sequence;
    private CustomerContactService contacts;
    private MockMvc mvc;
    private long customerId;
    private long operatorId;
    private final CurrentActor creator = new CurrentActor(7L, "test", "架空担当", "OPERATOR", Set.of());

    @BeforeAll
    static void migrate() {
        source = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
        MybatisConfiguration config = new MybatisConfiguration();
        config.setMapUnderscoreToCamelCase(true);
        config.setEnvironment(new Environment("contact-evidence", new SpringManagedTransactionFactory(), source));
        config.addMapper(OperatorMapper.class);
        config.addMapper(OperatorCapabilityMapper.class);
        sessions = new SqlSessionTemplate(new MybatisSqlSessionFactoryBuilder().build(config));
    }

    @BeforeEach
    void setup() {
        customerId = company("架空会社");
        operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) "
                + "VALUES ('現在担当',?,'OPERATOR',true) RETURNING id", Long.class, "evidence-" + (++sequence));
        contacts = new CustomerContactService(jdbc, JSON);
        var actors = new CurrentActorService(sessions.getMapper(OperatorMapper.class),
                sessions.getMapper(OperatorCapabilityMapper.class));
        var auth = mock(AuthService.class);
        var epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(new CustomerContactController(contacts, actors))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(JSON))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @ParameterizedTest @ValueSource(strings = {"ADMIN", "OPERATOR"})
    void authorizedReadersGetScopedMaterialAndUnchangedLegacyFieldsWithoutWrites(String role) throws Exception {
        jdbc.update("UPDATE operators SET role=? WHERE id=?", role, operatorId);
        var legacy = contacts.create(customerId,
                new CustomerContactUpsertRequest("架空運転手", "000-1111", null, null, true), creator);
        long driver = legacy.id();
        document(customerId, driver, "FRONT", "DONE", "{}", false);
        document(customerId, driver, "BACK", "FAILED", null, false);
        Map<String, String> before = snapshot();
        JsonNode row = read(customerId, role).getFirst();
        assertThat(row.path("id").asLong()).isEqualTo(driver);
        assertThat(row.path("customerId").asLong()).isEqualTo(customerId);
        assertThat(row.path("name").asText()).isEqualTo("架空運転手");
        assertThat(row.path("phone").asText()).isEqualTo("000-1111");
        assertThat(row.path("primary").asBoolean()).isTrue();
        assertThat(row.path("hasIdDocument").asBoolean()).isTrue();
        assertThat(row.has("ocrDocumentId")).isFalse();
        var oldFields = (com.fasterxml.jackson.databind.node.ObjectNode) row.deepCopy();
        oldFields.remove("counterEvidence");
        oldFields.remove("manage");   // V189 で足した管理用の欄（下で中身を見る）。旧い欄は 1 つも変えない
        var expectedOldFields = (com.fasterxml.jackson.databind.node.ObjectNode) JSON.readTree(JSON.writeValueAsString(legacy));
        // The fixture saved a document after creating the contact: the existing flag must reflect it.
        expectedOldFields.put("hasIdDocument", true);
        assertThat(oldFields).isEqualTo(expectedOldFields);
        JsonNode manage = row.path("manage");
        assertThat(manage.path("idDocumentCount").asInt()).isEqualTo(2);
        assertThat(manage.path("slipCount").asInt()).isZero();
        assertThat(manage.path("deletable").asBoolean()).as("写しのある司機は消せない").isFalse();
        JsonNode evidence = row.path("counterEvidence");
        assertThat(evidence.path("hasFrontImage").asBoolean()).isTrue();
        assertThat(evidence.path("hasBackImage").asBoolean()).isTrue();
        assertThat(evidence.path("frontOcrStatus").asText()).isEqualTo("DONE");
        assertThat(evidence.path("frontOcrJsonPresent").asBoolean()).isTrue();
        assertThat(evidence.path("frontIsTest").asBoolean()).isFalse();
        assertThat(evidence.path("phonePresent").asBoolean()).isTrue();
        assertThat(evidence.path("frontMaterialLive").asBoolean()).isTrue();
        assertThat(evidence.path("frontMaterialTest").asBoolean()).isTrue();
        // 証件の氏名と登録名との関係だけは意図して出す（大王 2026-10-13「证件全名改司机名」・PC 職員だけが読む一覧）。
        // それ以外の証件の中身（番号・住所・生年月日・画像）は今までどおり出さない —— 2 つを外してから同じ禁止を当てる
        var withoutIdName = ((com.fasterxml.jackson.databind.node.ObjectNode) row.deepCopy());
        withoutIdName.remove(java.util.List.of("idDocumentName", "idNameRelation"));
        assertThat(withoutIdName.toString()).doesNotContain("doc_no", "docNo", "documentName", "DocumentName", "imageBase64", "image_bytes", "id_address", "証明書住所", "1980-01-02", "123456789012");
        assertThat(snapshot()).isEqualTo(before);
    }

    @Test
    void driverCarriesTheStoredFrontNameAndItsRelationToTheRegisteredName() throws Exception {
        // 🔴 大王 2026-10-13: 法人の候補で運転手の「証明書：全名」を見せ、押せば運転手の名前を直す。本人の写しの氏名だけ（会社の写し・他の運転手は借りない）
        long driver = contact("渡辺", null, false);
        long other = contact("別の運転手", null, false);
        document(customerId, driver, "FRONT", "DONE", "{\"name\":\"渡邊 四郎\"}", false);
        document(customerId, null, "FRONT", "DONE", "{\"name\":\"会社の写し\"}", false);
        var rows = read(customerId, "OPERATOR");
        JsonNode mine = rows.stream().filter(r -> r.path("id").asLong() == driver).findFirst().orElseThrow();
        assertThat(mine.path("idDocumentName").asText()).isEqualTo("渡邊 四郎");
        assertThat(mine.path("idNameRelation").asText()).isEqualTo("EXPANDS");
        JsonNode theirs = rows.stream().filter(r -> r.path("id").asLong() == other).findFirst().orElseThrow();
        assertThat(theirs.path("idDocumentName").isMissingNode() || theirs.path("idDocumentName").isNull()).isTrue();
    }

    @Test
    void driverBirthConflictWithTheStoredFrontBlocksTheRename() throws Exception {
        // 🔴 写しの生年月日と運転手の生年月日が両方あって違う → BIRTH_MISMATCH（直す釦なし）。片方が空なら EXPANDS のまま
        long driver = contact("渡辺", null, false);
        jdbc.update("UPDATE customer_contacts SET birth_date = DATE '1980-01-02' WHERE id = ?", driver);
        document(customerId, driver, "FRONT", "DONE", "{\"name\":\"渡邊 四郎\"}", false);
        jdbc.update("UPDATE customer_id_documents SET id_birth_date = DATE '1975-05-06' WHERE contact_id = ?", driver);
        JsonNode mine = read(customerId, "OPERATOR").stream().filter(r -> r.path("id").asLong() == driver).findFirst().orElseThrow();
        assertThat(mine.path("idNameRelation").asText()).isEqualTo("BIRTH_MISMATCH");
        jdbc.update("UPDATE customer_contacts SET birth_date = NULL WHERE id = ?", driver);
        JsonNode again = read(customerId, "OPERATOR").stream().filter(r -> r.path("id").asLong() == driver).findFirst().orElseThrow();
        assertThat(again.path("idNameRelation").asText()).isEqualTo("EXPANDS");
    }

    @Test
    void driverLegacyOcrBirthDateIsCheckedWhenTheConfirmedDateIsEmpty() throws Exception {
        // 🔴 V96 以前の写し: id_birth_date が空で OCR の birthDate だけ → それと運転手の生年月日を比べる
        long driver = contact("渡辺", null, false);
        jdbc.update("UPDATE customer_contacts SET birth_date = DATE '1980-01-02' WHERE id = ?", driver);
        document(customerId, driver, "FRONT", "DONE", "{\"name\":\"渡邊 四郎\",\"birthDate\":\"1975-05-06\"}", false);
        jdbc.update("UPDATE customer_id_documents SET id_birth_date = NULL WHERE contact_id = ?", driver);
        JsonNode mine = read(customerId, "OPERATOR").stream().filter(r -> r.path("id").asLong() == driver).findFirst().orElseThrow();
        assertThat(mine.path("idNameRelation").asText()).isEqualTo("BIRTH_MISMATCH");
    }

    @Test
    void knownFalseIsNotOmittedButUnknownFrontDetailsAreOmitted() throws Exception {
        contact("保存資料なし", null, false);
        JsonNode evidence = read(customerId, "OPERATOR").getFirst().path("counterEvidence");
        assertThat(evidence).isEqualTo(JSON.readTree("""
                {"hasFrontImage":false,"hasBackImage":false,"phonePresent":false,
                 "frontMaterialLive":false,"frontMaterialTest":false}
                """));
    }

    @Test
    void neverBorrowsCompanyPrimaryOrOtherCustomerDocumentsAndPhone() throws Exception {
        long primary = contact("既定担当", "000-1111", true);
        long current = contact("別の運転手", "  ", false);
        document(customerId, primary, "FRONT", "DONE", "{}", false);
        document(customerId, null, "FRONT", "DONE", "{}", false);
        document(company("別会社"), current, "FRONT", "DONE", "{}", false);
        jdbc.update("UPDATE customers SET phone='000-company',id_document_copied_at=? WHERE id=?", LocalDateTime.now(), customerId);
        JsonNode row = read(customerId, "OPERATOR").get(1);
        assertThat(row.path("id").asLong()).isEqualTo(current);
        assertThat(row.path("hasIdDocument").asBoolean()).isFalse();
        assertThat(row.path("counterEvidence").path("hasFrontImage").asBoolean()).isFalse();
        assertThat(row.path("counterEvidence").path("phonePresent").asBoolean()).isFalse();
        assertThat(row.path("counterEvidence").path("frontMaterialLive").asBoolean()).isFalse();
        assertThat(row.path("counterEvidence").has("frontOcrStatus")).isFalse();
        assertThat(row.path("counterEvidence").has("frontIsTest")).isFalse();
        assertThat(row.path("counterEvidence").has("frontOcrJsonPresent")).isFalse();
    }

    @Test
    void testFrontIsNotLiveMaterialAndBackOnlyIsNotFrontMaterial() throws Exception {
        long test = contact("テスト担当", null, false);
        long backOnly = contact("裏だけ担当", null, false);
        document(customerId, test, "FRONT", "DONE", "{}", true);
        document(customerId, backOnly, "BACK", "DONE", "{}", false);
        var rows = read(customerId, "OPERATOR");
        JsonNode e = rows.getFirst().path("counterEvidence");
        assertThat(e.path("frontIsTest").asBoolean()).isTrue();
        assertThat(e.path("frontMaterialLive").asBoolean()).isFalse();
        assertThat(e.path("frontMaterialTest").asBoolean()).isTrue();
        JsonNode back = rows.get(1).path("counterEvidence");
        assertThat(rows.get(1).path("hasIdDocument").asBoolean()).isTrue();
        assertThat(back.path("hasBackImage").asBoolean()).isTrue();
        assertThat(back.path("hasFrontImage").asBoolean()).isFalse();
        assertThat(back.path("frontMaterialTest").asBoolean()).isFalse();
        assertThat(back.has("frontIsTest")).isFalse();
    }

    @ParameterizedTest @ValueSource(strings = {"FRONT", "BACK"})
    void emptyStoredBytesAreNeitherAnImageNorReadyMaterialButKeepTheLegacyRecordFlag(String side) throws Exception {
        long driver = contact("空画像の架空担当", null, false);
        document(customerId, driver, side, "DONE", "{}", false);
        // Legacy rows can disagree with byte_size: V74 only forbids NULL image_bytes, not empty bytea.
        jdbc.update("UPDATE customer_id_documents SET image_bytes=? WHERE customer_id=? AND contact_id=? AND side=?",
                new byte[0], customerId, driver, side);
        assertThat(jdbc.queryForObject("SELECT OCTET_LENGTH(image_bytes) FROM customer_id_documents "
                + "WHERE customer_id=? AND contact_id=? AND side=?", Integer.class, customerId, driver, side)).isZero();
        Map<String, String> before = snapshot();
        JsonNode row = read(customerId, "OPERATOR").getFirst();
        assertThat(row.path("hasIdDocument").asBoolean()).isTrue(); // unchanged: a stored row exists
        JsonNode evidence = row.path("counterEvidence");
        assertThat(List.of(evidence.path("hasFrontImage").asBoolean(), evidence.path("hasBackImage").asBoolean(),
                evidence.path("frontMaterialLive").asBoolean(), evidence.path("frontMaterialTest").asBoolean()))
                .containsExactly(false, false, false, false);
        if ("FRONT".equals(side)) {
            assertThat(evidence.path("frontOcrStatus").asText()).isEqualTo("DONE");
            assertThat(evidence.path("frontOcrJsonPresent").asBoolean()).isTrue();
        }
        assertThat(snapshot()).isEqualTo(before);
    }

    @ParameterizedTest @CsvSource({"DONE,false", "PENDING,true", "FAILED,true", "SKIPPED,true"})
    void incompleteFrontIsStoredButNotReadyMaterial(String ocrStatus, boolean hasJson) throws Exception {
        long driver = contact("未完了担当", null, false);
        document(customerId, driver, "FRONT", ocrStatus, hasJson ? "{}" : null, false);
        JsonNode e = read(customerId, "OPERATOR").getFirst().path("counterEvidence");
        assertThat(e.path("hasFrontImage").asBoolean()).isTrue();
        assertThat(e.path("frontOcrStatus").asText()).isEqualTo(ocrStatus);
        assertThat(e.path("frontOcrJsonPresent").asBoolean()).isEqualTo(hasJson);
        assertThat(e.path("frontMaterialLive").asBoolean()).isFalse();
        assertThat(e.path("frontMaterialTest").asBoolean()).isFalse();
    }

    @Test
    void mergedCustomerKeepsLegacyRosterButEvidenceIsUnknown() throws Exception {
        long driver = contact("統合済み担当", "000-1111", false);
        document(customerId, driver, "FRONT", "DONE", "{}", false);
        jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?", company("統合先"), customerId);
        JsonNode row = read(customerId, "OPERATOR").getFirst();
        assertThat(row.path("hasIdDocument").asBoolean()).isTrue();
        assertThat(row.has("counterEvidence")).isFalse();
    }

    @Test
    void missingCustomerIs404AndEmptyRosterRemainsAnEmptyArray() throws Exception {
        assertThat(read(customerId, "OPERATOR")).isEmpty();
        mvc.perform(get(path(8_888_888_888L)).contextPath("/api").header("Authorization", "Bearer " + token(operatorId, "OPERATOR")))
                .andExpect(status().isNotFound());
    }

    @ParameterizedTest @CsvSource({"false,ADMIN,ADMIN", "false,OPERATOR,OPERATOR", "true,FIELD_OPERATOR,ADMIN", "true,FIELD_OPERATOR,OPERATOR"})
    void staleClaimsCannotReadAfterDatabaseRoleOrActiveStateChanges(boolean active, String currentRole, String claim) throws Exception {
        jdbc.update("UPDATE operators SET active=?,role=? WHERE id=?", active, currentRole, operatorId);
        mvc.perform(get(path(customerId)).contextPath("/api").header("Authorization", "Bearer " + token(operatorId, claim)))
                .andExpect(status().isForbidden());
    }

    @Test
    void missingActorAndUnauthenticatedRequestsCannotRead() throws Exception {
        mvc.perform(get(path(customerId)).contextPath("/api")).andExpect(status().isUnauthorized());
        mvc.perform(get(path(customerId)).contextPath("/api").header("Authorization", "Bearer forged"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get(path(customerId)).contextPath("/api").header("Authorization", "Bearer " + token(8_888_888_888L, "ADMIN")))
                .andExpect(status().isForbidden());
        mvc.perform(get(path(customerId)).contextPath("/api").header("Authorization", "Bearer " + token(operatorId, "FIELD_OPERATOR")))
                .andExpect(status().isForbidden());
    }

    @Test
    void oneBatchedProjectionHandlesManyContactsWithoutPerContactQueries() {
        for (int i = 0; i < 20; i++) contact("架空担当" + i, null, false);
        CountingJdbcTemplate counted = new CountingJdbcTemplate(source);
        assertThat(new CustomerContactService(counted, JSON).list(customerId)).hasSize(20);
        assertThat(counted.queries).isEqualTo(2); // customer existence + one contact/evidence SELECT
    }

    private long company(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name,customer_kind) VALUES (?,'CORPORATE') RETURNING id", Long.class, name);
    }

    private long contact(String name, String phone, boolean primary) {
        return contacts.create(customerId, new CustomerContactUpsertRequest(name, phone, null, null, primary), creator).id();
    }

    private void document(long owner, Long contactId, String side, String ocrStatus, String json, boolean test) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,contact_id,side,doc_type,mime,byte_size,sha256,image_bytes,source,created_at,ocr_status,ocr_json,is_test,doc_no,id_address,id_birth_date) "
                + "VALUES (?,?,?,'運転免許証','image/png',1,repeat('0',64),?,'UPLOAD',?,?,?,?, '123456789012','証明書住所','1980-01-02')",
                owner, contactId, side, new byte[]{1}, LocalDateTime.now(), ocrStatus, json, test);
    }

    private List<JsonNode> read(long owner, String role) throws Exception {
        String body = mvc.perform(get(path(owner)).contextPath("/api").header("Authorization", "Bearer " + token(operatorId, role)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JSON.readerForListOf(JsonNode.class).readValue(body);
    }

    private String path(long owner) { return "/api/customers/" + owner + "/contacts"; }
    private String token(long actor, String role) { return JWT.generateToken(actor, "古いトークン名", role, 1L); }

    private Map<String, String> snapshot() {
        Map<String, String> result = new LinkedHashMap<>();
        for (String table : List.of("customers", "customer_contacts", "customer_id_documents", "customer_contact_audit",
                "customer_id_document_audit", "counter_sessions", "counter_signatures", "slips")) {
            result.put(table, jdbc.queryForObject("SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY id),'[]'::jsonb)::text FROM " + table + " t", String.class));
        }
        return result;
    }

    private static final class CountingJdbcTemplate extends JdbcTemplate {
        int queries;
        CountingJdbcTemplate(DataSource source) { super(source); }
        @Override public <T> List<T> query(String sql, RowMapper<T> mapper, Object... args) {
            queries++;
            return super.query(sql, mapper, args);
        }
    }
}
