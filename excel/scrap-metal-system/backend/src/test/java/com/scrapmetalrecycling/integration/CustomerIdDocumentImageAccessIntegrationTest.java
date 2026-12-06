package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.controller.CustomerIdDocumentController;
import com.scrapmetalrecycling.controller.CustomerIdDocumentIntakeController;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.IdDocumentOcrService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.apache.ibatis.mapping.Environment;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.Base64;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Signed JWT + real current-actor mappers + transactional image/audit services on disposable PG15.
 * No application context, schedulers, OCR, browser, existing DB, or production writes.
 * The two unused OCR/customer/scan dependencies are mocks; image, actor and audit SQL are real. */
@Testcontainers(disabledWithoutDocker = true)
class CustomerIdDocumentImageAccessIntegrationTest {
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules();
    private static final JwtUtil JWT = new JwtUtil("image-access-test-only-0123456789abcdef0123456789", 3_600_000L);
    private static final byte[] IMAGE = new byte[]{1, 3, 5, 7};
    private static final String ENCODED_IMAGE = Base64.getEncoder().encodeToString(IMAGE);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("id_image_access_test").withUsername("test").withPassword("test");

    private static DataSource source;
    private static JdbcTemplate jdbc;
    private static SqlSessionTemplate sessions;
    private static DataSourceTransactionManager transactionManager;
    private static long sequence;
    private MockMvc mvc;
    private long customerId;
    private long documentId;
    private long intakeId;
    private long operatorId;
    private String currentLogin;
    private String currentName;

    @BeforeAll
    static void migrate() throws Exception {
        source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
        transactionManager = new DataSourceTransactionManager(source);
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("id-image-access", new SpringManagedTransactionFactory(), source));
        configuration.addMapper(OperatorMapper.class);
        configuration.addMapper(OperatorCapabilityMapper.class);
        sessions = new SqlSessionTemplate(new MybatisSqlSessionFactoryBuilder().build(configuration));
    }

    @BeforeEach
    void fixturesAndHttp() {
        // Only this test class's disposable database. Keep all application migrations unchanged.
        jdbc.execute("DROP TRIGGER IF EXISTS test_audit_failure ON customer_id_document_audit");
        jdbc.execute("DROP TRIGGER IF EXISTS test_image_read_failure ON customer_id_document_audit");
        jdbc.execute("DROP FUNCTION IF EXISTS test_audit_failure()");
        jdbc.execute("DROP FUNCTION IF EXISTS test_image_read_failure()");
        jdbc.update("DELETE FROM customer_id_document_audit");
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM customer_id_document_intake");
        customerId = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('画像権限PG・架空顧客') RETURNING id", Long.class);
        documentId = jdbc.queryForObject("INSERT INTO customer_id_documents "
                        + "(customer_id,side,mime,byte_size,sha256,image_bytes,source,created_at) "
                        + "VALUES (?,'FRONT','image/png',4,repeat('0',64),?,'UPLOAD','2026-09-06 10:00') RETURNING id",
                Long.class, customerId, IMAGE);
        intakeId = jdbc.queryForObject("INSERT INTO customer_id_document_intake "
                        + "(side,mime,byte_size,sha256,image_bytes,source,created_at) "
                        + "VALUES ('BACK','image/png',4,repeat('1',64),?,'UPLOAD','2026-09-06 10:00') RETURNING id",
                Long.class, IMAGE);
        currentLogin = "image-pg-" + (++sequence);
        currentName = "現在DB名・" + sequence;
        operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) "
                + "VALUES (?,?,'OPERATOR',true) RETURNING id", Long.class, currentName, currentLogin);

        var audit = transactional(new CustomerIdDocumentAuditService(jdbc));
        var ocr = mock(IdDocumentOcrService.class);
        var documents = transactional(new CustomerIdDocumentService(jdbc, audit, ocr, mock(CustomerService.class)));
        var intake = transactional(new CustomerIdDocumentIntakeService(jdbc, audit, ocr));
        var actors = new CurrentActorService(sessions.getMapper(OperatorMapper.class), sessions.getMapper(OperatorCapabilityMapper.class));
        var scans = mock(CustomerIdScanJobService.class);
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(
                        new CustomerIdDocumentController(documents, scans, intake, actors),
                        new CustomerIdDocumentIntakeController(intake, scans, actors, mock(com.scrapmetalrecycling.service.CounterIntakeOcrViewService.class),
                                mock(com.scrapmetalrecycling.service.IdDocumentIntakeTriageService.class)))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(JSON))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @ParameterizedTest
    @CsvSource({"false,ADMIN", "false,OPERATOR", "true,ADMIN", "true,OPERATOR"})
    void bothRolesReadActualBytesAndAuditCurrentDatabaseIdentity(boolean unassigned, String role) throws Exception {
        setRole(role);
        String token = token(operatorId, role);
        // The signed name is deliberately stale. The audited identity must come from current DB.
        MvcResult result = mvc.perform(bearer(get(imagePath(unassigned)), token)).andExpect(status().isOk()).andReturn();
        JsonNode body = JSON.readTree(result.getResponse().getContentAsString());
        assertThat(body.path("mime").asText()).isEqualTo("image/png");
        assertThat(body.path("imageBase64").asText()).isEqualTo(ENCODED_IMAGE);
        Map<String,Object> row = onlyAudit();
        assertThat(row.get("actor_operator_id")).isEqualTo(operatorId);
        assertThat(row.get("actor_login_code")).isEqualTo(currentLogin);
        assertThat(row.get("actor_name")).isEqualTo(currentName);
        assertThat(row.get("actor_role")).isEqualTo(role);
        assertThat(row.get("action")).isEqualTo(unassigned ? "INTAKE_VIEW" : "VIEW");
        assertThat(row.get("document_side")).isEqualTo(unassigned ? "BACK" : "FRONT");
        assertThat(row.get(unassigned ? "intake_id" : "document_id")).isEqualTo(unassigned ? intakeId : documentId);
        assertThat(row.get("customer_id")).isEqualTo(unassigned ? null : customerId);
        assertImagesUnchanged();
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void demotedAdminMayReadButAuditUsesCurrentOperatorRole(boolean unassigned) throws Exception {
        mvc.perform(bearer(get(imagePath(unassigned)), token(operatorId, "ADMIN"))).andExpect(status().isOk());
        assertThat(onlyAudit().get("actor_role")).isEqualTo("OPERATOR");
        assertThat(onlyAudit().get("actor_name")).isEqualTo(currentName);
    }

    @ParameterizedTest
    @CsvSource({"false,ADMIN", "false,OPERATOR", "true,ADMIN", "true,OPERATOR"})
    void inactiveDatabaseActorWithValidSignedJwtCannotRead(boolean unassigned, String role) throws Exception {
        setRole(role);
        jdbc.update("UPDATE operators SET active=false WHERE id=?", operatorId);
        assertNoImage(mvc.perform(bearer(get(imagePath(unassigned)), token(operatorId, role)))
                .andExpect(status().isForbidden()).andReturn());
        assertNoAudit();
        assertImagesUnchanged();
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void absentActorAndMissingInvalidOrOldEpochJwtNeverExposeImage(boolean unassigned) throws Exception {
        mvc.perform(get(imagePath(unassigned)).contextPath("/api")).andExpect(status().isUnauthorized());
        mvc.perform(bearer(get(imagePath(unassigned)), "forged")).andExpect(status().isUnauthorized());
        mvc.perform(bearer(get(imagePath(unassigned)), JWT.generateToken(operatorId, "old", "ADMIN", 0L)))
                .andExpect(status().isUnauthorized());
        mvc.perform(bearer(get(imagePath(unassigned)), token(8_888_888_888L, "ADMIN"))).andExpect(status().isForbidden());
        assertNoAudit();
        assertImagesUnchanged();
    }

    @ParameterizedTest
    @CsvSource({"false,ADMIN", "false,OPERATOR", "true,ADMIN", "true,OPERATOR"})
    void operatorIncludingStaleAdminClaimCannotDelete(boolean unassigned, String claimedRole) throws Exception {
        // DB role remains OPERATOR; the ADMIN claim exercises the second, current-DB gate.
        mvc.perform(bearer(delete(deletePath(unassigned)), token(operatorId, claimedRole)))
                .andExpect(status().isForbidden());
        assertNoAudit();
        assertImagesUnchanged();
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void currentAdminDeletionStillWorksAndLeavesItsAudit(boolean unassigned) throws Exception {
        setRole("ADMIN");
        mvc.perform(bearer(delete(deletePath(unassigned)), token(operatorId, "ADMIN"))).andExpect(status().isNoContent());
        assertThat(onlyAudit().get("action")).isEqualTo(unassigned ? "INTAKE_DELETE" : "DELETE");
        assertThat(onlyAudit().get("actor_name")).isEqualTo(currentName);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM " + imageTable(unassigned) + " WHERE id=?", Long.class,
                unassigned ? intakeId : documentId)).isZero();
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void realAuditInsertFailureReturnsNoImageAndPersistsNoAudit(boolean unassigned) throws Exception {
        rejectAuditInDatabase();
        MvcResult result = mvc.perform(bearer(get(imagePath(unassigned)), token(operatorId, "OPERATOR")))
                .andExpect(status().isInternalServerError()).andReturn();
        assertNoImage(result);
        assertThat(result.getResolvedException()).isInstanceOf(org.springframework.dao.DataAccessException.class);
        assertNoAudit();
        assertImagesUnchanged();
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void auditFailureAlsoPreventsAdminDeletion(boolean unassigned) throws Exception {
        setRole("ADMIN");
        rejectAuditInDatabase();
        mvc.perform(bearer(delete(deletePath(unassigned)), token(operatorId, "ADMIN")))
                .andExpect(status().isInternalServerError());
        assertNoAudit();
        assertImagesUnchanged();
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void failureAfterSuccessfulAuditRollsBackAuditAndDatabaseSideEffect(boolean unassigned) throws Exception {
        // Disposable DB trigger removes the image immediately after auditing. The subsequent real
        // byte SELECT fails, proving the actual @Transactional service proxy rolls BOTH writes back.
        jdbc.execute("""
                CREATE FUNCTION test_image_read_failure() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN
                  IF NEW.action='VIEW' THEN
                    DELETE FROM customer_id_documents WHERE id=NEW.document_id;
                  ELSIF NEW.action='INTAKE_VIEW' THEN
                    DELETE FROM customer_id_document_intake WHERE id=NEW.intake_id;
                  END IF;
                  RETURN NEW;
                END $$
                """);
        jdbc.execute("CREATE TRIGGER test_image_read_failure AFTER INSERT ON customer_id_document_audit "
                + "FOR EACH ROW EXECUTE FUNCTION test_image_read_failure()");
        MvcResult result = mvc.perform(bearer(get(imagePath(unassigned)), token(operatorId, "OPERATOR")))
                .andExpect(status().isInternalServerError()).andReturn();
        assertNoImage(result);
        assertThat(result.getResolvedException()).isInstanceOf(org.springframework.dao.EmptyResultDataAccessException.class);
        assertNoAudit();
        assertImagesUnchanged();
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void successfulRepeatedReadsAreEachAudited(boolean unassigned) throws Exception {
        for (int i=0; i<2; i++) mvc.perform(bearer(get(imagePath(unassigned)), token(operatorId, "OPERATOR")))
                .andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_audit", Long.class)).isEqualTo(2L);
        assertImagesUnchanged();
    }

    private void rejectAuditInDatabase() {
        jdbc.execute("CREATE FUNCTION test_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ "
                + "BEGIN RAISE EXCEPTION 'test-only audit storage unavailable'; END $$");
        jdbc.execute("CREATE TRIGGER test_audit_failure BEFORE INSERT ON customer_id_document_audit "
                + "FOR EACH ROW EXECUTE FUNCTION test_audit_failure()");
    }

    @SuppressWarnings("unchecked")
    private static <T> T transactional(T target) {
        ProxyFactory proxy = new ProxyFactory(target);
        proxy.setProxyTargetClass(true);
        TransactionInterceptor advice = new TransactionInterceptor();
        advice.setTransactionManager(transactionManager);
        advice.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.addAdvice(advice);
        return (T) proxy.getProxy();
    }

    private void setRole(String role) { jdbc.update("UPDATE operators SET role=? WHERE id=?", role, operatorId); }
    private String token(long id, String role) { return JWT.generateToken(id, "stale JWT display name", role, 1L); }
    private MockHttpServletRequestBuilder bearer(MockHttpServletRequestBuilder request, String token) {
        return request.contextPath("/api").header("Authorization", "Bearer " + token);
    }
    private String imagePath(boolean intake) { return "/api" + (intake ? "/id-document-intake/" + intakeId + "/image"
            : "/customers/" + customerId + "/id-document/FRONT/image"); }
    private String deletePath(boolean intake) { return "/api" + (intake ? "/id-document-intake/" + intakeId
            : "/customers/" + customerId + "/id-document/FRONT"); }
    private String imageTable(boolean intake) { return intake ? "customer_id_document_intake" : "customer_id_documents"; }
    private Map<String,Object> onlyAudit() {
        var rows=jdbc.queryForList("SELECT * FROM customer_id_document_audit ORDER BY id");
        assertThat(rows).hasSize(1);
        return rows.getFirst();
    }
    private void assertNoAudit() {
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_audit", Long.class)).isZero();
    }
    private void assertImagesUnchanged() {
        assertThat(jdbc.queryForObject("SELECT image_bytes FROM customer_id_documents WHERE id=?", byte[].class, documentId)).isEqualTo(IMAGE);
        assertThat(jdbc.queryForObject("SELECT image_bytes FROM customer_id_document_intake WHERE id=?", byte[].class, intakeId)).isEqualTo(IMAGE);
    }
    private void assertNoImage(MvcResult result) throws Exception {
        JsonNode body=JSON.readTree(result.getResponse().getContentAsString());
        assertThat(body.has("imageBase64")).isFalse();
        assertThat(result.getResponse().getContentAsString()).doesNotContain(ENCODED_IMAGE);
    }
}
