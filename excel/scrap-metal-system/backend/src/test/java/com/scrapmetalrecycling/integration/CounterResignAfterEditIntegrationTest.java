package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 🔴 署名後・印刷前に客が資料を直したら、前の署名を控えへ移して無効にし、もう一度署名してもらう
 * （大王 2026-10-14 23:20 平板試験: 署名後に 2/4 へ戻って直すと「署名後の取引先は変更できません」＋「再試行」が回り続けた・A 審査 6 点）。
 *
 * <ul>
 *   <li>直した → 前の署名行は消え（PC が新しい申告に古い署名を付けて刷れない）、申告・同意・署名は控えに残る（#55）</li>
 *   <li>何も変えずに進む → 署名はそのまま（署名し直させない）・引き当てもやり直さない</li>
 *   <li>印刷済み（伝票へ結ばれた）→ 従来どおり変えさせない（#58）</li>
 *   <li>署名後の自動保存（打ちかけ）は署名した申告を上書きしない</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker=true)
@AutoConfigureMockMvc
@SpringBootTest(properties={"app.auth.jwt-secret=resign-after-edit-test-secret-only-20261014","app.auth.enabled=true",
    "app.counter.code-pepper=synthetic-resign-pepper","app.id-document.ocr.enabled=false","app.sync-health.vba-enabled=false","app.public-price.scheduler.enabled=false",
    "app.product-feed.scheduler.enabled=false","app.excel-emergency.scheduler.enabled=false","app.id-document.scan-jobs.sweep.enabled=false"})
class CounterResignAfterEditIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",PG::getJdbcUrl);r.add("spring.datasource.username",PG::getUsername);r.add("spring.datasource.password",PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterSessionService sessions;
    @Autowired CounterPartyRegistrationService registration;
    @Autowired CustomerService customers;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired CounterDeviceService devices;
    private static final String SHA="a".repeat(64);
    private static final String TAB="resign-tab";
    private static final String OCR="{\"name\":\"合成 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";
    record Visit(UUID id,UUID device,long intake,JsonNode declared,String key) {}

    @BeforeEach void reset() {
        jdbc.execute("TRUNCATE counter_sessions,counter_signatures,counter_signature_revisions,counter_session_slips,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        jdbc.update("UPDATE operators SET role='OPERATOR',active=true WHERE id=1");
    }

    private JsonNode revisionMark(Visit v) throws Exception {
        return json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.id)).path("signatureRevision");
    }

    @Test void anEditAfterSigningVoidsTheSignatureKeepsTheOldDeclarationAndLetsTheCustomerSignAgain() throws Exception {
        Visit v=visit(true);resolve(v,v.declared).andExpect(status().isOk());signAndCollect(v,v.declared);
        UUID oldSignature=jdbc.queryForObject("SELECT id FROM counter_signatures WHERE session_id=?",UUID.class,v.id);
        Object identityBefore=jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",Object.class,v.id);

        // PC が前の申告に対して選んだ「今回の表示資料」（無効化で外す。確定の後の UPDATE で戻ってはいけない）
        var before=(com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.id));
        before.putObject("transactionProfileChoice").put("source","SIGNED");
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",before.toString(),v.id);

        var edited=edited(v.declared,"000-0000-0022");
        var state=registration.confirm(v.id,v.device,edited);
        assertThat(state.signed()).isFalse();
        assertThat(json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.id))
                .has("transactionProfileChoice")).isFalse();
        // 前の署名行は消える（残すと PC が新しい申告に古い署名を付けて刷れる）
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isZero();
        var row=jdbc.queryForMap("SELECT signed_at,collected_at,consent_agreed_at,consent_agreed_version,submitted_at,step,identity_resolution,submitted_json FROM counter_sessions WHERE id=?",v.id);
        assertThat(row.get("signed_at")).isNull();assertThat(row.get("collected_at")).isNull();
        assertThat(row.get("consent_agreed_at")).isNull();assertThat(row.get("consent_agreed_version")).isNull();
        assertThat(row.get("step")).isEqualTo("PROFILE");
        assertThat(json.readTree((String)row.get("submitted_json")).path("declared").path("phone").asText()).isEqualTo("000-0000-0022");
        // 電話だけ直した ＝ 認人の結果は残す
        assertThat(row.get("identity_resolution")).isEqualTo(identityBefore);
        // 控え: 客が署名した申告・同意の文案版・署名そのもの（#55）
        var revision=jdbc.queryForMap("SELECT * FROM counter_signature_revisions WHERE session_id=?",v.id);
        assertThat(revision.get("signature_id")).isEqualTo(oldSignature);
        assertThat(json.readTree((String)revision.get("declared_json")).path("declared").path("phone").asText()).isEqualTo("000-0000-0011");
        assertThat(revision.get("consent_agreed_version")).isEqualTo("resign-v1");
        assertThat(revision.get("consent_agreed_at")).isNotNull();
        assertThat(revision.get("signed_at")).isNotNull();
        assertThat(revision.get("collected_at")).isNotNull();
        assertThat((byte[])revision.get("image_png")).isNotEmpty();
        assertThat(revision.get("reason")).isEqualTo("EDITED_AFTER_SIGN");
        // PC が署名し直しの収下で伝票名を換えるための印（A 審査 条件⑤）。PC の明細送信では消えない・偽れない
        assertThat(revisionMark(v).path("previousName").asText()).isEqualTo("合成 太郎");
        assertThat(revisionMark(v).path("voidedAt").asText()).isNotBlank();
        // PC が読む受付行（GET /counter/sessions/{id}）にも載る —— PC は display を受け取らない
        assertThat(sessions.find(v.id).orElseThrow().signatureRevision())
                .isEqualTo(new CounterSessionService.SignatureRevisionMark("合成 太郎",revisionMark(v).path("voidedAt").asText()));
        sessions.updateDisplay(v.id,"{\"signatureRevision\":{\"previousName\":\"偽\"}}");
        assertThat(revisionMark(v).path("previousName").asText()).isEqualTo("合成 太郎");

        // 平板はそのまま引き当て → 署名 → 明細へ進める（以前はここで永久に止まった）
        resolve(v,edited).andExpect(status().isOk());
        signAndCollect(v,edited);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT collected_at FROM counter_sessions WHERE id=?",Object.class,v.id)).isNotNull();
    }

    /** 受付の途中で PC が選んだ司機が合併された。署名し直しの控えには吸収された id ではなく残した方を書く（裁定 168・大王 11-01） */
    @Test void aResignAfterTheChosenDriverWasMergedRecordsTheSurvivor() throws Exception {
        Visit v=visit(true);resolve(v,v.declared).andExpect(status().isOk());signAndCollect(v,v.declared);
        long company=jdbc.queryForObject("INSERT INTO customers (region,plate_no,name,customer_kind,created_at,updated_at) "
                + "VALUES ('','9040','合成株式会社','CORPORATE',now(),now()) RETURNING id",Long.class);
        long kept=jdbc.queryForObject("INSERT INTO customer_contacts (customer_id,name,created_at,updated_at) VALUES (?,'合成 太郎',now(),now()) RETURNING id",Long.class,company);
        long gone=jdbc.queryForObject("INSERT INTO customer_contacts (customer_id,name,merged_into_contact_id,merged_at,created_at,updated_at) "
                + "VALUES (?,'合成 太郎',?,now(),now(),now()) RETURNING id",Long.class,company,kept);
        var display=(ObjectNode)json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.id));
        display.withObject("/partySelection").put("contactId",gone);
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",display.toString(),v.id);

        registration.confirm(v.id,v.device,edited(v.declared,"000-0000-0022"));

        assertThat(jdbc.queryForObject("SELECT contact_id FROM counter_signature_revisions WHERE session_id=?",Long.class,v.id)).isEqualTo(kept);
    }

    @Test void goingBackAndForwardWithoutChangingAnythingKeepsTheSignature() throws Exception {
        Visit v=visit(true);resolve(v,v.declared).andExpect(status().isOk());signAndCollect(v,v.declared);
        // 「とばした」時刻だけが違う申告でも内容は同じ
        var same=v.declared.deepCopy();((ObjectNode)same).putObject("skipped");
        var state=registration.confirm(v.id,v.device,same);
        assertThat(state.signed()).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signature_revisions",Integer.class)).isZero();
        assertThat(sessions.find(v.id).orElseThrow().signatureRevision()).isNull();
        assertThat(jdbc.queryForObject("SELECT signed_at FROM counter_sessions WHERE id=?",Object.class,v.id)).isNotNull();
        // 引き当てはやり直さない（平板はこの符号で明細へ戻る）
        resolve(v,state.declared()).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COUNTER_SIGNED_UNCHANGED"));
        sessions.markStep(v.id,v.device,"DETAILS",json.writeValueAsString(Map.of("declared",state.declared())));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
        // 同じ形式を押し直しても署名は消えない
        registration.select(v.id,v.device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
    }

    @Test void aPrintedVisitStillCannotBeEdited() throws Exception {
        Visit v=visit(true);resolve(v,v.declared).andExpect(status().isOk());signAndCollect(v,v.declared);
        jdbc.update("UPDATE counter_signatures SET slip_id=424242 WHERE session_id=?",v.id);
        assertThat(sessions.currentForDevice(v.device).orElseThrow().printed()).isTrue();
        assertThatThrownBy(()->registration.confirm(v.id,v.device,edited(v.declared,"000-0000-0033")))
            .hasMessageContaining("印刷済み");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signature_revisions",Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT signed_at FROM counter_sessions WHERE id=?",Object.class,v.id)).isNotNull();
        // 受付→伝票の結び（V124）だけが在っても同じ
        Visit w=visit(true,"7777");resolve(w,w.declared).andExpect(status().isOk());signAndCollect(w,w.declared);
        // 平板の長ポーリングに載る「印刷済み」（D 草稿 ③: 確認頁の修正を押させない）。結ぶ前は偽・結んだら真
        assertThat(sessions.currentForDevice(w.device).orElseThrow().printed()).isFalse();
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,424243,1,CURRENT_TIMESTAMP)",w.id);
        assertThat(sessions.currentForDevice(w.device).orElseThrow().printed()).isTrue();
        assertThatThrownBy(()->registration.confirm(w.id,w.device,edited(w.declared,"000-0000-0044"))).hasMessageContaining("印刷済み");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,w.id)).isEqualTo(1);
    }

    /** 申告経路（PC 指定なし・平板の確定を通らない）: 「進む」（markStep）で比べる。打ちかけの自動保存は署名した申告を上書きしない */
    @Test void theDeclarationRouteVoidsOnlyWhenTheCustomerMovesOnWithDifferentContent() throws Exception {
        Visit v=visit(false);
        String envelope=json.writeValueAsString(Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);sign(v);sessions.markStep(v.id,v.device,"DETAILS",envelope);
        String changed=json.writeValueAsString(Map.of("declared",edited(v.declared,"000-0000-0055")));
        sessions.saveDeclared(v.id,v.device,changed);
        assertThat(json.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.id))
            .path("declared").path("phone").asText()).isEqualTo("000-0000-0011");
        // 同じ内容で署名の頁へ戻っても署名は消えない
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isEqualTo(1);
        // 直して進むと署名は無効・控えに前の申告
        sessions.markStep(v.id,v.device,"SIGNATURE",changed);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,v.id)).isZero();
        assertThat(jdbc.queryForObject("SELECT signed_at FROM counter_sessions WHERE id=?",Object.class,v.id)).isNull();
        assertThat(json.readTree(jdbc.queryForObject("SELECT declared_json FROM counter_signature_revisions WHERE session_id=?",String.class,v.id))
            .path("declared").path("phone").asText()).isEqualTo("000-0000-0011");
        assertThat(json.readTree(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,v.id))
            .path("declared").path("phone").asText()).isEqualTo("000-0000-0055");
    }

    // ───────────── 小道具 ─────────────

    private JsonNode edited(JsonNode declared,String phone) {
        var copy=(ObjectNode)declared.deepCopy();copy.put("phone",phone);return copy;
    }
    private Visit visit(boolean confirmed) throws Exception {return visit(confirmed,"9639");}
    private Visit visit(boolean confirmed,String plate) throws Exception {
        UUID shift=UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)",shift);
        var issued=devices.issue("重署名試験","PRIMARY","検証");UUID device=issued.device().id();
        jdbc.update("UPDATE counter_devices SET last_seen_at=?,shift_id=? WHERE id=?",java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")),shift,device);
        long customer=customers.create(CustomerDTO.builder().name("合成 太郎").address("登録の住所").plateNo(plate).customerKind("INDIVIDUAL").build()).getId();
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE','合成 太郎','架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP)",
            customer,UUID.randomUUID().toString().replace("-","").repeat(2),new byte[]{1});
        UUID id=sessions.request(device,1L,"合成担当",TAB,plate,null,null,"{\"mode\":\"PURCHASE\",\"total\":1000,\"items\":[{\"productName\":\"合成鉄\",\"unitPrice\":100}]}",null);
        sessions.claimPending(device);
        long intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,'123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP) RETURNING id",Long.class,SHA,new byte[]{1},OCR);
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",intake,id);
        var declared=json.readTree("{\"name\":\"合成 太郎\",\"address\":\"今回の申告住所\",\"phone\":\"000-0000-0011\"}");
        sessions.markStep(id,device,"PROFILE",json.writeValueAsString(Map.of("declared",declared)));
        JsonNode stored=declared;
        if(confirmed) {
            registration.select(id,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
            stored=registration.confirm(id,device,declared).declared();
        }
        return new Visit(id,device,intake,stored,issued.plainCode());
    }
    private ResultActions resolve(Visit v,JsonNode declared) throws Exception {
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("currentVisitOnly",true);
        body.set("declared",declared);
        return mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json").content(body.toString()));
    }
    private void signAndCollect(Visit v,JsonNode declared) throws Exception {
        String envelope=json.writeValueAsString(Map.of("declared",declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        sign(v);
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.collect(v.id);
    }
    private void sign(Visit v) throws Exception {
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.id)).toString())).andExpect(status().isNoContent());
    }
    private ObjectNode signature(Visit v,String display) throws Exception {
        var image=new java.awt.image.BufferedImage(8,8,java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var ink=image.createGraphics();ink.setColor(java.awt.Color.BLACK);ink.drawLine(1,1,6,6);ink.dispose();
        var bytes=new java.io.ByteArrayOutputStream();javax.imageio.ImageIO.write(image,"png",bytes);
        return json.createObjectNode().put("sessionId",v.id.toString()).put("imagePngBase64",java.util.Base64.getEncoder().encodeToString(bytes.toByteArray()))
            .put("strokeJson","[[{\"x\":1,\"y\":1},{\"x\":6,\"y\":6}]]").put("imageWidth",8).put("imageHeight",8)
            .put("pointCount",2).put("strokeCount",1).put("durationMs",10).put("inputKind","TOUCH").put("displayJson",display).put("consentVersion","resign-v1");
    }
}
