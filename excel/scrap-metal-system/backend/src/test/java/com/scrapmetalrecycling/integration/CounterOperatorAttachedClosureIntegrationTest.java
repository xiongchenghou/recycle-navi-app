package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;

/** Real Spring transactions/afterCommit binder, authenticated PC attach, collect/save/PDF. */
@Testcontainers(disabledWithoutDocker=true)
@AutoConfigureMockMvc
@SpringBootTest(properties={"app.auth.jwt-secret=automatic-choice-closure-test-secret-only-20261002","app.auth.enabled=true",
    "app.id-document.ocr.enabled=false","app.sync-health.vba-enabled=false","app.public-price.scheduler.enabled=false",
    "app.product-feed.scheduler.enabled=false","app.excel-emergency.scheduler.enabled=false","app.id-document.scan-jobs.sweep.enabled=false"})
class CounterOperatorAttachedClosureIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",PG::getJdbcUrl);r.add("spring.datasource.username",PG::getUsername);r.add("spring.datasource.password",PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterSessionService sessions;
    @Autowired CounterSignatureService signatures;
    @Autowired CustomerService customers;
    @Autowired CounterPartyRegistrationService registration;
    @Autowired SlipService slips;
    @Autowired SlipPrintService prints;
    @Autowired AuthService auth;
    @Autowired AuthTokenEpochService epochs;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    private static final String SHA="0".repeat(64);
    private static final String OCR="{\"name\":\"合成 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";

    @BeforeEach void resetOwnedDatabase() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
    }

    @ParameterizedTest(name="{index}: source={0}")
    @ValueSource(strings={"CURRENT","RECHECK_THEN_CURRENT","LEGACY_AMBIGUOUS","STALE_SHA","MISSING_AUDIT","UNCONFIRMED","WRONG_SCOPE","UNREADABLE","CHANGED_PERSON","FOREIGN_OWNER","UNATTRIBUTED_AUDIT","CHANGED_INTAKE",
        "STALE_SHA_AT_SAVE","MISSING_AUDIT_AT_SAVE","UNCONFIRMED_AT_SAVE","WRONG_SCOPE_AT_SAVE","UNREADABLE_AT_SAVE","CHANGED_PERSON_AT_SAVE","FOREIGN_OWNER_AT_SAVE","UNATTRIBUTED_AUDIT_AT_SAVE","CHANGED_INTAKE_AT_SAVE","MISSING_AUDIT_UNIQUE_AT_SAVE"})
    void actualAfterCommitCannotEraseTheExplicitChoiceBeforeCollectFormalSaveAndPdf(String source) throws Exception {
        UUID device=UUID.randomUUID(),shift=UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)",shift);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) VALUES (?,'選択試験','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'検証',CURRENT_TIMESTAMP,?)",device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-","")+"0".repeat(32),shift);
        long first=customers.create(CustomerDTO.builder().name("合成").plateNo("8888").customerKind("INDIVIDUAL").build()).getId();
        long chosen=customers.create(CustomerDTO.builder().name("合成 太郎").plateNo("7777").customerKind("INDIVIDUAL").build()).getId();
        for(long customer:List.of(first,chosen)) jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE','合成 太郎','架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP)",customer,SHA,new byte[]{1});
        UUID id=sessions.request(device,1L,"合成担当","auto-choice-tab","9999",null,null,"{}",null);
        sessions.claimPending(device);
        long intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,'123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP) RETURNING id",Long.class,SHA,new byte[]{1},OCR);
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",intake,id);
        var declared=json.readTree("{\"name\":\"合成 太郎\",\"address\":\"現在の申告住所\",\"phone\":\"000-0000-0011\"}");
        sessions.markStep(id,device,"PROFILE",json.writeValueAsString(java.util.Map.of("declared",declared)));
        registration.select(id,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        registration.confirm(id,device,declared);
        var request=new CustomerDocumentResolution.Request(id,intake,SHA,declared);
        assertThat(registration.resolveDocument(device,request).state()).isEqualTo(CustomerDocumentResolution.State.NEEDS_CHOICE);
        String token=auth.getJwtUtil().generateToken(1L,"合成担当","OPERATOR",epochs.currentFresh());
        mvc.perform(post("/customers/{id}/id-document/attach",chosen).header("Authorization","Bearer "+token)
            .contentType("application/json").content("{\"intakeId\":"+intake+"}")).andExpect(status().isOk());
        assertThat(registration.resolveDocument(device,request).basis()).isEqualTo("OPERATOR_ATTACHED");
        boolean late=source.endsWith("_AT_SAVE");
        boolean allowed=List.of("CURRENT","RECHECK_THEN_CURRENT","LEGACY_AMBIGUOUS").contains(source);
        String invalidSource="RECHECK_THEN_CURRENT".equals(source) ? "UNCONFIRMED" : source.replace("_AT_SAVE","");
        Runnable invalidateSource=()->{ switch(invalidSource) {
            case "LEGACY_AMBIGUOUS" -> jdbc.update("UPDATE counter_sessions SET identity_resolution='{\"outcome\":\"AMBIGUOUS\"}' WHERE id=?",id);
            case "STALE_SHA" -> jdbc.update("UPDATE customer_id_document_intake SET sha256=? WHERE id=?","1".repeat(64),intake);
            case "MISSING_AUDIT" -> jdbc.update("DELETE FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",intake);
            case "MISSING_AUDIT_UNIQUE" -> {
                jdbc.update("DELETE FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH'",intake);
                jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?",first);
            }
            case "UNCONFIRMED" -> jdbc.update("UPDATE counter_sessions SET display_json=jsonb_set(display_json::jsonb,'{partySelection,confirmed}','false')::text WHERE id=?",id);
            case "WRONG_SCOPE" -> jdbc.update("UPDATE customer_id_document_intake SET is_test=true WHERE id=?",intake);
            case "UNREADABLE" -> jdbc.update("UPDATE customer_id_document_intake SET ocr_json=jsonb_set(ocr_json::jsonb,'{isReadable}','false')::text WHERE id=?",intake);
            case "CHANGED_PERSON" -> jdbc.update("UPDATE counter_sessions SET submitted_json=jsonb_set(submitted_json::jsonb,'{declared,name}','\"別の申告者\"')::text WHERE id=?",id);
            case "FOREIGN_OWNER" -> jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=? WHERE id=?",first,intake);
            case "UNATTRIBUTED_AUDIT" -> jdbc.update("UPDATE customer_id_document_audit SET actor_role=NULL WHERE intake_id=? AND action='ATTACH'",intake);
            case "CHANGED_INTAKE" -> {
                long replacement=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at) SELECT side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at FROM customer_id_document_intake WHERE id=? RETURNING id",Long.class,intake);
                jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",replacement,id);
            }
            default -> { }
        } };
        if(!late) invalidateSource.run();
        String envelope=json.writeValueAsString(java.util.Map.of("declared",declared));
        if("CHANGED_PERSON".equals(source)) envelope=null; // preserve the actual contradictory persisted source, not an incoming repair
        sessions.markStep(id,device,"SIGNATURE",envelope);
        var afterStep=sessions.find(id).orElseThrow();
        if(!allowed && !late) {
            assertThat(afterStep.identityResolution()).contains("AMBIGUOUS").doesNotContain("OPERATOR_ATTACHED","documentResolution");
            assertThat(afterStep.customerId()).isEqualTo(chosen);
        }
        if("RECHECK_THEN_CURRENT".equals(source)) {
            assertThat(afterStep.identityResolution()).contains("AMBIGUOUS");
            // The authenticated ATTACH audit is still valid. Explicitly confirming
            // the current profile again plus the resolver repairs this source before
            // signing; an idempotent attach cannot fabricate a missing audit.
            registration.confirm(id,device,declared);
            assertThat(registration.resolveDocument(device,request).basis()).isEqualTo("OPERATOR_ATTACHED");
        }
        var image=new java.awt.image.BufferedImage(40,20,java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var graphics=image.createGraphics();graphics.setColor(java.awt.Color.BLACK);graphics.drawLine(2,10,30,5);graphics.dispose();
        var pngOutput=new java.io.ByteArrayOutputStream();javax.imageio.ImageIO.write(image,"png",pngOutput);byte[] png=pngOutput.toByteArray();
        var saveRequest=CreateSlipRequest.builder().customerId(chosen).customerName("合成 太郎").plateNo("9999")
            .operatorName("合成担当").counterSessionId(id).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
        var signatureCommand=new CounterSignatureService.SaveCommand(id,device,java.util.Base64.getEncoder().encodeToString(png),"[[{\"x\":2,\"y\":10},{\"x\":30,\"y\":5}]]",40,20,2,1,100,false,"TOUCH",null,sessions.currentForDevice(device).orElseThrow().displayJson(),"auto-choice-test-v1");
        if(!allowed && !late) {
            // The real afterCommit binder already found a broken source. P0 must
            // reject it before recording consent/ink, not only at formal save.
            assertThat(json.readTree(afterStep.identityResolution()).path("operatorChoiceRecheckRequired").asBoolean()).isTrue();
            var beforeRejectedSignature=jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id=?",id);
            assertThatThrownBy(()->signatures.save(signatureCommand))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,error->{
                    assertThat(error.status()).isEqualTo(org.springframework.http.HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("COUNTER_DOCUMENT_CHOICE_CHANGED");
                });
            assertThat(jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id=?",id)).isEqualTo(beforeRejectedSignature);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,id)).isZero();
            assertThat(beforeRejectedSignature).containsEntry("signed_at",null).containsEntry("consent_agreed_at",null)
                .containsEntry("submitted_at",null).containsEntry("collected_at",null).containsEntry("slip_id",null);
            assertFormalSaveRejectedWithoutWrites(token,saveRequest,id);
            return;
        }
        signatures.save(signatureCommand);
        sessions.markStep(id,device,"DETAILS",envelope);
        var collected=sessions.collect(id);
        String fixture=System.getProperty("autoChoiceFixture");
        if(fixture!=null) java.nio.file.Files.writeString(java.nio.file.Path.of(fixture),json.writeValueAsString(collected));
        if(late) invalidateSource.run(); // no afterCommit binder runs between this source change and formal save
        if(!allowed) {
            assertThat(collected.signedAt()).isNotNull();
            assertThat(collected.collectedAt()).isNotNull();
            assertFormalSaveRejectedWithoutWrites(token,saveRequest,id);
            return;
        }
        var saved=slips.create(saveRequest);
        sessions.attachSlip(id,saved.getId());
        byte[] pdf=prints.renderPrintPdf(saved.getId(),false,"合成担当");
        assertThat(pdf).startsWith("%PDF".getBytes());assertThat(signatures.signatureForSlip(saved.getId())).contains(png);
        try(var document=new com.itextpdf.kernel.pdf.PdfDocument(new com.itextpdf.kernel.pdf.PdfReader(new java.io.ByteArrayInputStream(pdf)))) {
            var images=document.getPage(1).getResources().getResource(com.itextpdf.kernel.pdf.PdfName.XObject);
            assertThat(images).isNotNull();
            boolean embeddedInk=false;
            for(var key:images.keySet()) {
                var stream=images.getAsStream(key);
                if(stream==null || !com.itextpdf.kernel.pdf.PdfName.Image.equals(stream.getAsName(com.itextpdf.kernel.pdf.PdfName.Subtype))) continue;
                var ink=new com.itextpdf.kernel.pdf.xobject.PdfImageXObject(stream).getBufferedImage();
                // The existing print pipeline crops blank margins and converts to opaque black ink.
                int blackPixels=0;
                for(int y=0;y<ink.getHeight();y++) for(int x=0;x<ink.getWidth();x++) if((ink.getRGB(x,y)&0xffffff)==0) blackPixels++;
                if(ink.getWidth()<=40 && ink.getHeight()<=20 && blackPixels==29) embeddedInk=true;
            }
            assertThat(embeddedInk).as("actual synthetic 29-pixel ink is embedded, not silently dropped").isTrue();
            assertThat(com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor.getTextFromPage(document.getPage(1))).contains("合成 太郎");
        }
        org.assertj.core.api.SoftAssertions.assertSoftly(soft->{
            if("LEGACY_AMBIGUOUS".equals(source)) {
                soft.assertThat(collected.identityResolution()).contains("AMBIGUOUS").doesNotContain("OPERATOR_ATTACHED");
            } else {
                if(!"RECHECK_THEN_CURRENT".equals(source)) {
                    soft.assertThat(afterStep.identityResolution()).as("real afterCommit binder retains current operator choice")
                        .contains("documentResolution","OPERATOR_ATTACHED",SHA);
                }
                soft.assertThat(collected.identityResolution()).as("collected PC DTO retains choice, not AMBIGUOUS")
                    .contains("documentResolution","OPERATOR_ATTACHED",SHA).doesNotContain("AMBIGUOUS");
            }
            soft.assertThat(collected.customerId()).isEqualTo(chosen);
            soft.assertThat(collected.signedAt()).isNotNull();soft.assertThat(collected.collectedAt()).isNotNull();
        });
    }

    private void assertFormalSaveRejectedWithoutWrites(String token,CreateSlipRequest saveRequest,UUID id) throws Exception {
        mvc.perform(post("/slips").header("Authorization","Bearer "+token)
            .contentType("application/json").content(json.writeValueAsString(saveRequest)))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value("COUNTER_DOCUMENT_CHOICE_RECHECK_REQUIRED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips",Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_items",Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger",Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE session_id=?",Integer.class,id)).isZero();
        assertThat(sessions.find(id).orElseThrow().slipId()).isNull();
    }

}
