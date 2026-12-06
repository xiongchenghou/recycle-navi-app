package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Actual Spring transactions/device API/afterCommit/PC attach/PDF; synthetic isolated PG, not device evidence. */
@Testcontainers(disabledWithoutDocker=true)
@AutoConfigureMockMvc
@SpringBootTest(properties={"app.auth.jwt-secret=corporate-closure-test-secret-only-20261002","app.auth.enabled=true",
    "app.counter.code-pepper=corporate-closure-synthetic-pepper","app.id-document.ocr.enabled=false",
    "app.sync-health.vba-enabled=false","app.public-price.scheduler.enabled=false","app.product-feed.scheduler.enabled=false",
    "app.excel-emergency.scheduler.enabled=false","app.id-document.scan-jobs.sweep.enabled=false"})
class CounterCorporateReceptionClosureIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",PG::getJdbcUrl);r.add("spring.datasource.username",PG::getUsername);r.add("spring.datasource.password",PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterDeviceService devices;
    @Autowired CounterSessionService sessions;
    @Autowired CounterSignatureService signatures;
    @Autowired SlipService slips;
    @Autowired SlipPrintService prints;
    @Autowired AuthService auth;
    @Autowired AuthTokenEpochService epochs;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    private static final String COMPANY="合成株式会社";
    private static final String PERSON="合成 運転手";
    private static final String PHONE="000-0000-0011";
    private static final String MANUAL_NAME="PC手入力 会社名";
    private static final String INVOICE="T1234567890123";

    @BeforeEach void resetOwnedDatabase() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
    }

    @ParameterizedTest @ValueSource(booleans={true,false})
    void corporateDriverCanConfirmSignCollectSaveAndPrintWithoutRegisteringAnotherCustomer(boolean companyHasPhone) throws Exception {
        UUID shift=UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)",shift);
        var issued=devices.issue("法人受付試験","PRIMARY","合成担当"); UUID device=issued.device().id();
        jdbc.update("UPDATE counter_devices SET last_seen_at=CURRENT_TIMESTAMP,shift_id=? WHERE id=?",shift,device);
        long company=jdbc.queryForObject("INSERT INTO customers(name,address,phone,plate_no,customer_kind) VALUES (?,'会社所在地',?,'1229','CORPORATE') RETURNING id",Long.class,COMPANY,companyHasPhone?"000-0000-9999":null);
        jdbc.update("UPDATE customers SET invoice_registration=? WHERE id=?",INVOICE,company);
        UUID id=sessions.request(device,1L,"合成担当","corporate-tab","1229",company,null,
            "{\"partyKind\":\"CORPORATE\",\"company\":{\"name\":\"合成株式会社\"}}",null);
        sessions.claimPending(device);
        String ocr="{\"name\":\"合成 運転手\",\"address\":\"司机所在地\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";
        long intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,'123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP) RETURNING id",Long.class,"0".repeat(64),new byte[]{1},ocr);
        sessions.attachIntake(id,device,intake);
        sessions.markStep(id,device,"PROFILE",null);
        var selected=mvc.perform(post("/counter-agent/registration/select").header("X-Counter-Key",issued.plainCode())
            .contentType("application/json").content(json.writeValueAsString(java.util.Map.of("sessionId",id,"selection",java.util.Map.of("kind","CORPORATE")))))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(json.readTree(selected).path("selection").path("companyId").asLong()).isEqualTo(company);
        assertThat(json.readTree(selected).path("selection").path("company").path("name").asText()).isEqualTo(COMPANY);
        if(companyHasPhone) assertThat(json.readTree(selected).path("selection").path("company").path("phone").asText()).isEqualTo("000-0000-9999");
        var declared=json.createObjectNode().put("name",PERSON).put("address","司机所在地").put("phone",PHONE);
        declared.put("companyPhoneEdited",true);
        declared.set("company",json.createObjectNode().put("phone",companyHasPhone?"000-0000-0088":""));
        mvc.perform(post("/counter-agent/registration/confirm").header("X-Counter-Key",issued.plainCode())
            .contentType("application/json").content(json.writeValueAsString(java.util.Map.of("sessionId",id,"declared",declared))))
            .andExpect(status().isOk());
        var envelope=json.writeValueAsString(java.util.Map.of("declared",declared));
        sessions.markStep(id,device,"SIGNATURE",envelope);
        assertThat(sessions.find(id).orElseThrow().partyConfirmedCustomerId()).isEqualTo(company);
        var image=new java.awt.image.BufferedImage(40,20,java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var graphics=image.createGraphics();graphics.setColor(java.awt.Color.BLACK);graphics.drawLine(2,10,30,5);graphics.dispose();
        var bytes=new java.io.ByteArrayOutputStream();javax.imageio.ImageIO.write(image,"png",bytes);byte[] png=bytes.toByteArray();
        signatures.save(new CounterSignatureService.SaveCommand(id,device,java.util.Base64.getEncoder().encodeToString(png),"[[{\"x\":2,\"y\":10},{\"x\":30,\"y\":5}]]",40,20,2,1,100,false,"TOUCH",null,sessions.currentForDevice(device).orElseThrow().displayJson(),"corporate-test-v1"));
        sessions.markStep(id,device,"DETAILS",envelope);
        var collected=sessions.collect(id); assertThat(collected.customerId()).isEqualTo(company);
        assertThat(json.readTree(collected.submittedJson()).path("declared").path("company").path("phone").asText()).isEqualTo(companyHasPhone?"000-0000-0088":"");
        var contact=json.readTree(collected.submittedJson()).path("declared").path("contact");
        assertThat(contact.path("id").asLong()).isPositive();assertThat(contact.path("phone").asText()).isEqualTo(PHONE);
        String displayName=companyHasPhone?MANUAL_NAME:COMPANY;
        var saved=slips.create(CreateSlipRequest.builder().customerId(company).customerName(displayName).plateNo("1229")
            .operatorName("合成担当").counterSessionId(id).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build());
        String token=auth.getJwtUtil().generateToken(1L,"合成担当","OPERATOR",epochs.currentFresh());
        mvc.perform(post("/counter/sessions/{id}/attach-slip",id).header("Authorization","Bearer "+token)
            .contentType("application/json").content("{\"slipId\":"+saved.getId()+"}"))
            .andExpect(status().isOk());
        mvc.perform(get("/id-document-intake/{intake}/ocr",intake).param("sessionId",id.toString()).header("Authorization","Bearer "+token))
            .andExpect(status().isOk()).andExpect(jsonPath("$.fields.name").value(PERSON));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,company)).isEqualTo(COMPANY);
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id=?",String.class,company)).isEqualTo("会社所在地");
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?",String.class,company)).isEqualTo(companyHasPhone?"000-0000-9999":null);
        assertThat(jdbc.queryForObject("SELECT contact_id FROM customer_id_documents WHERE customer_id=? AND side='FRONT'",Long.class,company)).isEqualTo(contact.path("id").asLong());
        assertThat(jdbc.queryForObject("SELECT name FROM customer_contacts WHERE id=?",String.class,contact.path("id").asLong())).isEqualTo(PERSON);
        assertThat(signatures.signatureForSlip(saved.getId())).contains(png);
        byte[] pdf=prints.renderPrintPdf(saved.getId(),false,"合成担当");
        try(var document=new com.itextpdf.kernel.pdf.PdfDocument(new com.itextpdf.kernel.pdf.PdfReader(new java.io.ByteArrayInputStream(pdf)))) {
            String pdfText=java.text.Normalizer.normalize(com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor.getTextFromPage(document.getPage(1)),java.text.Normalizer.Form.NFKC);
            assertThat(pdfText).contains(displayName,INVOICE).doesNotContain(PERSON);
            if(companyHasPhone) assertThat(pdfText).doesNotContain(COMPANY);
            var images=document.getPage(1).getResources().getResource(com.itextpdf.kernel.pdf.PdfName.XObject); assertThat(images).isNotNull();
            boolean embeddedInk=false;
            for(var key:images.keySet()) {
                var stream=images.getAsStream(key);
                if(stream==null || !com.itextpdf.kernel.pdf.PdfName.Image.equals(stream.getAsName(com.itextpdf.kernel.pdf.PdfName.Subtype))) continue;
                var ink=new com.itextpdf.kernel.pdf.xobject.PdfImageXObject(stream).getBufferedImage(); int blackPixels=0;
                for(int y=0;y<ink.getHeight();y++) for(int x=0;x<ink.getWidth();x++) if((ink.getRGB(x,y)&0xffffff)==0) blackPixels++;
                if(ink.getWidth()<=40 && ink.getHeight()<=20 && blackPixels==29) embeddedInk=true;
            }
            assertThat(embeddedInk).as("current synthetic signature actually embedded in PDF").isTrue();
        }
    }
}
