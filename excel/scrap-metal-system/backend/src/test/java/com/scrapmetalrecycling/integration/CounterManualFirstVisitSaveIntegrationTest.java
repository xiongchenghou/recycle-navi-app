package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;

/** 新客を先にSQLで作らず、本物の申告・署名・収下から通常の新客保存へ進む。 */
@Testcontainers(disabledWithoutDocker=true)
@SpringBootTest(properties={"app.auth.jwt-secret=manual-first-save-test-only-secret","app.id-document.ocr.enabled=false",
    "app.sync-health.vba-enabled=false","app.public-price.scheduler.enabled=false","app.product-feed.scheduler.enabled=false",
    "app.excel-emergency.scheduler.enabled=false","app.id-document.scan-jobs.sweep.enabled=false"})
class CounterManualFirstVisitSaveIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.migrated("postgres:15-alpine")
        .withDatabaseName("manual_first_save").withUsername("test").withPassword("test");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",PG::getJdbcUrl);r.add("spring.datasource.username",PG::getUsername);r.add("spring.datasource.password",PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterSessionService sessions;
    @Autowired CounterSignatureService signatures;
    @Autowired CustomerService customers;
    @Autowired SlipService slips;
    @Autowired SlipPrintService prints;
    @Autowired ObjectMapper json;

    @ParameterizedTest @ValueSource(booleans={false,true})
    void firstManualVisitCreatesBindsAndPrintsWithoutInventingDocumentVerification(boolean completed) throws Exception {
        String plate=completed?"0039":"0038";
        UUID device=UUID.randomUUID(),shift=UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)",shift);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) VALUES (?,'手入力試験','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'検証',CURRENT_TIMESTAMP,?)",device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-","")+"0".repeat(32),shift);
        UUID id=sessions.request(device,1L,"合成担当","manual-first-tab",plate,null,null,"{}",null);
        sessions.claimPending(device);sessions.updateDisplay(id,"{\"idExitRoute\":\"CUSTOMER_INPUT\"}");
        sessions.markStep(id,device,"PROFILE",null);
        assertThat(sessions.find(id).orElseThrow().identityConfirmedAt()).isNull();
        assertThat(sessions.find(id).orElseThrow().identityResolution()).isNull();
        String declared="{\"declared\":{\"name\":\"合成 手入力初来店\",\"address\":\"合成住所三丁目\",\"phone\":\"000-0000-0088\",\"age\":40,\"registrationKind\":\"INDIVIDUAL\",\"editedByCustomer\":{\"name\":true,\"address\":true}}}";
        sessions.markStep(id,device,"SIGNATURE",declared);
        byte[] png=java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z9SAAAAAASUVORK5CYII=");
        signatures.save(new CounterSignatureService.SaveCommand(id,device,java.util.Base64.getEncoder().encodeToString(png),"[[{\"x\":1,\"y\":1}]]",1,1,2,1,100,false,"TOUCH",null,sessions.currentForDevice(device).orElseThrow().displayJson(),"manual-test-v1"));
        sessions.markStep(id,device,"DETAILS",declared);
        if(completed) sessions.confirm(id,device,declared,"DETAILS");
        var collected=sessions.collect(id);
        assertThat(collected.customerId()).isNull();assertThat(collected.status()).isEqualTo(completed?"COMPLETED":"IN_PROGRESS");
        assertThat(collected.identityConfirmedAt()).isNull();assertThat(collected.identityResolution()).isNull();
        assertThat(collected.partyProfileConfirmed()).isFalse();assertThat(collected.partyConfirmedCustomerId()).isNull();
        assertThat(collected.profileConfirmedAt()).isNotNull();assertThat(collected.signedAt()).isNotNull();assertThat(collected.collectedAt()).isNotNull();
        var source=json.readTree(collected.submittedJson());
        assertThat(source.path("declarationSource").path("kind").asText()).isEqualTo("MANUAL");
        assertThat(source.has("idDocument")).isFalse();assertThat(source.has("identityConfirmed")).isFalse();

        var customer=customers.create(CustomerDTO.builder().name("合成 手入力初来店").plateNo(plate).region("").features("").build());
        var fill=new CustomerDeclaredFillRequest();fill.setCounterSessionId(id);fill.setAddress("合成住所三丁目");fill.setPhone("000-0000-0088");
        customers.fillDeclaredFields(customer.getId(),fill,"合成担当");
        var saved=slips.create(CreateSlipRequest.builder().customerId(customer.getId()).customerName(customer.getName()).plateNo(plate)
            .operatorName("合成担当").counterSessionId(id).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build());
        sessions.attachSlip(id,saved.getId());
        assertThat(prints.renderPrintPdf(saved.getId(),false,"合成担当")).startsWith("%PDF".getBytes());
        assertThat(signatures.signatureForSlip(saved.getId())).contains(png);
        assertThat(sessions.find(id).orElseThrow().customerId()).isEqualTo(customer.getId());
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?",String.class,customer.getId())).isEqualTo("000-0000-0088");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id=?",Integer.class,customer.getId())).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake",Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT identity_confirmed_at FROM counter_sessions WHERE id=?",java.time.LocalDateTime.class,id)).isNull();
        assertThat(jdbc.queryForObject("SELECT id_document_copied_at FROM customers WHERE id=?",java.time.LocalDateTime.class,customer.getId())).isNull();
        // 明示した場合だけ、合成サーバDTOを前端の実レンダー試験へ渡す。秘密・実客資料は含まない。
        String fixture=System.getProperty("counter.manual.session.fixture");
        if(completed && fixture!=null) java.nio.file.Files.writeString(java.nio.file.Path.of(fixture),
            json.writerWithDefaultPrettyPrinter().writeValueAsString(collected));
    }
}
