package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Real JWT/role/actor/API/PostgreSQL; only paid asynchronous OCR dispatch is mocked. */
@Testcontainers(disabledWithoutDocker=true)
@AutoConfigureMockMvc
@SpringBootTest(properties={"app.auth.jwt-secret=intake-api-test-only-secret-20261002","app.auth.enabled=true",
    "app.sync-health.vba-enabled=false","app.public-price.scheduler.enabled=false","app.product-feed.scheduler.enabled=false",
    "app.excel-emergency.scheduler.enabled=false","app.id-document.scan-jobs.sweep.enabled=false"})
class CounterIntakeOcrApiIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",PG::getJdbcUrl);r.add("spring.datasource.username",PG::getUsername);r.add("spring.datasource.password",PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired AuthService auth;
    @Autowired AuthTokenEpochService epochs;
    @Autowired MockMvc mvc;
    @MockitoBean IdDocumentOcrService ocr;
    private static final String SHA="0".repeat(64);
    UUID session;
    long intake;
    String token;
    @BeforeEach void setup() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_document_intake CASCADE");
        reset(ocr);session=UUID.randomUUID();UUID device=UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成受付','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成管理者')",device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-","")+"0".repeat(32));
        intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE','{\"name\":\"合成 運転手\",\"address\":\"架空住所\",\"docNo\":\"123456789012\"}',CURRENT_TIMESTAMP) RETURNING id",Long.class,SHA,new byte[]{1});
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,intake_id,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','1229','PROFILE','IN_PROGRESS','{}',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '1 hour')",session,device,intake);
        token=auth.getJwtUtil().generateToken(1L,"合成担当","OPERATOR",epochs.currentFresh());
    }
    @Test void doneResultIsCurrentReceiptOnlyAndDoesNotDispatchAgain() throws Exception {
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString()).header("Authorization","Bearer "+token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.intakeId").value(intake)).andExpect(jsonPath("$.sha256").value(SHA))
            .andExpect(jsonPath("$.fields.name").value("合成 運転手")).andExpect(jsonPath("$.rawText").doesNotExist());
        mvc.perform(post("/id-document-intake/{id}/ocr/retry",intake).header("Authorization","Bearer "+token).contentType("application/json").content(body(SHA)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.ocrStatus").value("DONE"));
        verifyNoInteractions(ocr);
    }
    @Test void failedRetryIsIdempotentAndPreservesManualDeclaration() throws Exception {
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='FAILED',ocr_error='合成错误' WHERE id=?",intake);
        jdbc.update("UPDATE counter_sessions SET submitted_json='{\"declared\":{\"name\":\"PC手入力\"}}' WHERE id=?",session);
        for(int n=0;n<2;n++) mvc.perform(post("/id-document-intake/{id}/ocr/retry",intake).header("Authorization","Bearer "+token).contentType("application/json").content(body(SHA)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.ocrStatus").value("PENDING")).andExpect(jsonPath("$.fields.name").doesNotExist());
        verify(ocr,times(1)).scheduleIntakeCopyAfterCommit(intake);
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,session)).contains("PC手入力");
    }
    @Test void unauthorizedStaleImageAndUnrelatedReceiptCannotReadOrStart() throws Exception {
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString())).andExpect(status().isUnauthorized());
        String field=auth.getJwtUtil().generateToken(1L,"合成担当","FIELD_OPERATOR",epochs.currentFresh());
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString()).header("Authorization","Bearer "+field)).andExpect(status().isForbidden());
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",UUID.randomUUID().toString()).header("Authorization","Bearer "+token)).andExpect(status().isNotFound());
        mvc.perform(post("/id-document-intake/{id}/ocr/retry",intake).header("Authorization","Bearer "+token).contentType("application/json").content(body("1".repeat(64)))).andExpect(status().isConflict());
        jdbc.update("UPDATE customer_id_document_intake SET is_test=true WHERE id=?",intake);
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString()).header("Authorization","Bearer "+token)).andExpect(status().isConflict());
        verifyNoInteractions(ocr);
    }
    private String body(String sha) {return "{\"sessionId\":\""+session+"\",\"expectedSha256\":\""+sha+"\"}";}
    @Test void corruptDoneJsonIsVisibleFailureAndAllowsOneExplicitRetry() throws Exception {
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json='{invalid' WHERE id=?",intake);
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString()).header("Authorization","Bearer "+token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.ocrStatus").value("FAILED"))
            .andExpect(jsonPath("$.error").isNotEmpty()).andExpect(jsonPath("$.fields.name").doesNotExist());
        mvc.perform(post("/id-document-intake/{id}/ocr/retry",intake).header("Authorization","Bearer "+token).contentType("application/json").content(body(SHA)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.ocrStatus").value("PENDING"));
        verify(ocr,times(1)).scheduleIntakeCopyAfterCommit(intake);
    }
    @Test void personalNumberIsNeverReturnedEvenInLegacyStoredJson() throws Exception {
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json='{\"name\":\"合成 運転手\",\"docType\":\"マイナンバーカード\",\"docNo\":\"123456789012\"}' WHERE id=?",intake);
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString()).header("Authorization","Bearer "+token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.fields.name").value("合成 運転手")).andExpect(jsonPath("$.fields.docNo").doesNotExist());
    }
    @Test void anotherRealOperatorCanReadButNotForeignOwnerOrPreviousIntake() throws Exception {
        long operator=jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) VALUES ('合成同僚',?,'OPERATOR',true) RETURNING id",Long.class,"ocr-copy-"+UUID.randomUUID());
        String colleague=auth.getJwtUtil().generateToken(operator,"合成同僚","OPERATOR",epochs.currentFresh());
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString()).header("Authorization","Bearer "+colleague)).andExpect(status().isOk());
        long company=jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('合成公司','11','CORPORATE') RETURNING id",Long.class);
        long foreign=jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('他方公司','22','CORPORATE') RETURNING id",Long.class);
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",company,session);
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=CURRENT_TIMESTAMP WHERE id=?",foreign,intake);
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString()).header("Authorization","Bearer "+colleague)).andExpect(status().isConflict());
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=? WHERE id=?",company,intake);
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString()).header("Authorization","Bearer "+colleague)).andExpect(status().isOk());
        long replacement=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','PENDING',CURRENT_TIMESTAMP) RETURNING id",Long.class,"1".repeat(64),new byte[]{2});
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",replacement,session);
        mvc.perform(get("/id-document-intake/{id}/ocr",intake).param("sessionId",session.toString()).header("Authorization","Bearer "+colleague)).andExpect(status().isNotFound());
        mvc.perform(post("/id-document-intake/{id}/ocr/retry",intake).header("Authorization","Bearer "+colleague).contentType("application/json").content(body(SHA))).andExpect(status().isNotFound());
        verifyNoInteractions(ocr);
    }
}
