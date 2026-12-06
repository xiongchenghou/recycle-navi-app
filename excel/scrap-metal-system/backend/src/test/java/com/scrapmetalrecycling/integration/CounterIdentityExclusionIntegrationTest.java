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

import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 🔴 P0 B（大王 2026-10-10 08:19「「別の方」要跨来店记住（扫描图片・生日・证件号等）」）。
 *
 * <p>PC が「新しいお客様」を選んだら、その時の不確かな候補（姓だけの旧い記録など）を「この証件の人ではない」と記録し、
 * 次の来店では候補から外す —— 新しく作った客は証件で確かに当たるので、自動で認められ、もう聞かない。</p>
 * <ul>
 *   <li>外すのは不確かな候補（possibleIds）だけ。証件で確かに当たる客（matches）は外さない（A 審 P2-4）</li>
 *   <li>証件番号は鍵付き HMAC（裸のハッシュは番号の少なさから総当たりで戻せる・A 審 P1-③）。マイナンバーカードは番号を使わず
 *       生年月日＋氏名の鍵だけ</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker=true)
@AutoConfigureMockMvc
@SpringBootTest(properties={"app.auth.jwt-secret=identity-exclusion-test-secret-only-20261010","app.auth.enabled=true",
    "app.counter.code-pepper=synthetic-exclusion-pepper","app.identity-exclusion.pepper=synthetic-identity-exclusion-pepper",
    "app.id-document.ocr.enabled=false","app.sync-health.vba-enabled=false","app.public-price.scheduler.enabled=false",
    "app.product-feed.scheduler.enabled=false","app.excel-emergency.scheduler.enabled=false","app.id-document.scan-jobs.sweep.enabled=false"})
class CounterIdentityExclusionIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",PG::getJdbcUrl);r.add("spring.datasource.username",PG::getUsername);r.add("spring.datasource.password",PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterSessionService sessions;
    @Autowired CounterPartyRegistrationService registration;
    @Autowired CustomerService customers;
    @Autowired AuthService auth;
    @Autowired AuthTokenEpochService epochs;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired CounterDeviceService devices;
    private static final String TAB="exclusion-tab";
    private static final String DOC_NO="123456789012";
    record Visit(UUID id,UUID device,long intake,String sha,JsonNode declared,String key) {}

    @BeforeEach void reset() {
        jdbc.execute("TRUNCATE customer_identity_exclusions,counter_sessions,counter_signatures,counter_session_slips,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        jdbc.update("UPDATE operators SET role='OPERATOR',active=true WHERE id=1");
    }

    /** 同じ車号に姓だけの旧い記録が 2 つ（区別は車番のかな）。証件の人を決められない形。
        🔴 大王 2026-10-22「没扫过证件、没证件图片的人登记时不要再弹出来干扰」から、証件の控えが無い記録は不確かな候補に数えない。
        だから 2 つとも生年月日の読めない旧い控え（氏名は姓だけ）を持たせ、「控えのある不確かな候補」として残す */
    private long[] legacyRecords() {
        long a=customers.create(CustomerDTO.builder().name("合成").plateNo("9639").plateKana("あ").customerKind("INDIVIDUAL").build()).getId();
        long b=customers.create(CustomerDTO.builder().name("合成").plateNo("9639").plateKana("い").customerKind("INDIVIDUAL").build()).getId();
        for (long id:new long[]{a,b})
            jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_birth_date,created_at) "
                + "VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE','合成',NULL,CURRENT_TIMESTAMP)",id,(id==a?"d":"e").repeat(64),new byte[]{2});
        return new long[]{a,b};
    }

    @Test void afterAnotherPersonIsChosenTheNextVisitIsRecognisedWithoutAsking() throws Exception {
        long[] legacy=legacyRecords();
        Visit first=visit("DRIVERS_LICENSE",DOC_NO,"a");
        resolve(first).andExpect(jsonPath("$.state").value("VISIT_PENDING"));
        signAndCollect(first);
        long created=json.readTree(decide(first,"NEW",null).andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("customerId").asLong();
        // 外した 2 つが記録された（証件番号は鍵付き HMAC・明文でも裸の SHA-256 でもない）
        var rows=jdbc.queryForList("SELECT excluded_customer_id,chosen_customer_id,id_key_hmac,birth_date,name_key FROM customer_identity_exclusions WHERE revoked_at IS NULL");
        assertThat(rows).extracting(r->((Number)r.get("excluded_customer_id")).longValue()).containsExactlyInAnyOrder(legacy[0],legacy[1]);
        assertThat(rows).allSatisfy(r->{
            assertThat(((Number)r.get("chosen_customer_id")).longValue()).isEqualTo(created);
            assertThat((String)r.get("id_key_hmac")).hasSize(64).isNotEqualTo(DOC_NO).isNotEqualTo(sha256(DOC_NO)).isNotEqualTo(sha256(DOC_NO.substring(0,11)));
            assertThat(r.get("birth_date")).isNotNull();
        });
        // 次の来店: 同じ証件 → 作った客に自動で当たる（もう聞かない・待認にもならない）
        Visit second=visit("DRIVERS_LICENSE",DOC_NO,"b");
        resolve(second).andExpect(jsonPath("$.state").value("EXISTING")).andExpect(jsonPath("$.customerId").value(created));
    }

    @Test void withoutTheExclusionTheSameSecondVisitWouldStillBeUndecided() throws Exception {
        legacyRecords();
        Visit first=visit("DRIVERS_LICENSE",DOC_NO,"a");
        resolve(first);signAndCollect(first);decide(first,"NEW",null).andExpect(status().isOk());
        jdbc.update("UPDATE customer_identity_exclusions SET revoked_at=CURRENT_TIMESTAMP,revoked_reason='試験'");
        Visit second=visit("DRIVERS_LICENSE",DOC_NO,"b");
        resolve(second).andExpect(jsonPath("$.state").value("VISIT_PENDING"));
    }

    @Test void anExclusionNeverRemovesACustomerWhoseDocumentStronglyMatches() throws Exception {
        long[] legacy=legacyRecords();
        Visit first=visit("DRIVERS_LICENSE",DOC_NO,"a");
        resolve(first);signAndCollect(first);
        long created=json.readTree(decide(first,"NEW",null).andReturn().getResponse().getContentAsString()).path("customerId").asLong();
        // 作った客そのものを「別人」とする記録が紛れ込んでも、証件で確かに当たる客は外さない
        jdbc.update("INSERT INTO customer_identity_exclusions(excluded_customer_id,chosen_customer_id,id_key_hmac,birth_date,name_key,created_at) "
            + "SELECT ?,?,id_key_hmac,birth_date,name_key,CURRENT_TIMESTAMP FROM customer_identity_exclusions LIMIT 1",created,legacy[0]);
        Visit second=visit("DRIVERS_LICENSE",DOC_NO,"b");
        resolve(second).andExpect(jsonPath("$.state").value("EXISTING")).andExpect(jsonPath("$.customerId").value(created));
    }

    @Test void aMyNumberCardNeverUsesItsNumberAndFallsBackToBirthAndName() throws Exception {
        legacyRecords();
        Visit first=visit("マイナンバーカード",DOC_NO,"a");
        resolve(first).andExpect(jsonPath("$.state").value("VISIT_PENDING"));
        signAndCollect(first);decide(first,"NEW",null).andExpect(status().isOk());
        var rows=jdbc.queryForList("SELECT id_key_hmac,birth_date,name_key FROM customer_identity_exclusions");
        assertThat(rows).isNotEmpty().allSatisfy(r->{
            assertThat(r.get("id_key_hmac")).isNull();
            assertThat(r.get("birth_date")).isNotNull();
            assertThat((String)r.get("name_key")).isNotBlank();
        });
    }

    @Test void choosingTheSamePersonLaterRevokesTheExclusion() throws Exception {
        long[] legacy=legacyRecords();
        Visit first=visit("DRIVERS_LICENSE",DOC_NO,"a");
        resolve(first);signAndCollect(first);decide(first,"NEW",null);
        // 後で旧い記録 a の控えが同じ証件に撮り直された（＝a も確かな候補）→ 次の来店は決まらない（作った客と a の 2 人）
        jdbc.update("UPDATE customer_id_documents SET sha256=?,image_bytes=?,id_name='合成 太郎',id_birth_date='1990-01-02',doc_no=?,doc_type='DRIVERS_LICENSE' "
            + "WHERE customer_id=? AND side='FRONT'","c".repeat(64),new byte[]{3},DOC_NO,legacy[0]);
        Visit second=visit("DRIVERS_LICENSE",DOC_NO,"b");
        resolve(second).andExpect(jsonPath("$.state").value("VISIT_PENDING"));
        signAndCollect(second);
        // 操作員が a を「この方」と選んだ ＝ a は別人ではなかった → a を外す記録は取り消す（履歴は残す）
        decide(second,"SAME",legacy[0]).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_identity_exclusions WHERE excluded_customer_id=? AND revoked_at IS NOT NULL",Integer.class,legacy[0])).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_identity_exclusions WHERE excluded_customer_id=? AND revoked_at IS NULL",Integer.class,legacy[0])).isZero();
    }

    // ───────────── 小道具 ─────────────

    private Visit visit(String docType,String docNo,String salt) throws Exception {
        UUID shift=UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED' WHERE status IN ('PENDING','IN_PROGRESS')");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)",shift);
        var issued=devices.issue("除外試験"+salt,"PRIMARY","検証");UUID device=issued.device().id();
        jdbc.update("UPDATE counter_devices SET last_seen_at=?,shift_id=? WHERE id=?",java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")),shift,device);
        UUID id=sessions.request(device,1L,"合成担当",TAB+salt,"9639",null,null,"{\"mode\":\"PURCHASE\",\"total\":1000,\"items\":[{\"productName\":\"合成鉄\",\"unitPrice\":100}]}",null);
        sessions.claimPending(device);
        String sha=salt.repeat(64);
        String ocr="{\"name\":\"合成 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\""+docNo+"\",\"docType\":\""+docType+"\",\"isReadable\":true}";
        long intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,?,?,CURRENT_TIMESTAMP) RETURNING id",
            Long.class,sha,new byte[]{1},ocr,"マイナンバーカード".equals(docType)?null:docNo,docType);
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",intake,id);
        var declared=json.readTree("{\"name\":\"合成 太郎\",\"address\":\"今回の申告住所\",\"phone\":\"000-0000-0011\"}");
        sessions.markStep(id,device,"PROFILE",json.writeValueAsString(Map.of("declared",declared)));
        registration.select(id,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        registration.confirm(id,device,declared);
        return new Visit(id,device,intake,sha,declared,issued.plainCode());
    }
    private ResultActions resolve(Visit v) throws Exception {
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",v.sha).put("currentVisitOnly",true);
        body.set("declared",v.declared);
        return mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json").content(body.toString()));
    }
    private void signAndCollect(Visit v) throws Exception {
        String envelope=json.writeValueAsString(Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        var image=new java.awt.image.BufferedImage(8,8,java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var ink=image.createGraphics();ink.setColor(java.awt.Color.BLACK);ink.drawLine(1,1,6,6);ink.dispose();
        var bytes=new java.io.ByteArrayOutputStream();javax.imageio.ImageIO.write(image,"png",bytes);
        var sig=json.createObjectNode().put("sessionId",v.id.toString()).put("imagePngBase64",java.util.Base64.getEncoder().encodeToString(bytes.toByteArray()))
            .put("strokeJson","[[{\"x\":1,\"y\":1},{\"x\":6,\"y\":6}]]").put("imageWidth",8).put("imageHeight",8)
            .put("pointCount",2).put("strokeCount",1).put("durationMs",10).put("inputKind","TOUCH")
            .put("displayJson",jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.id)).put("consentVersion","exclusion-v1");
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json").content(sig.toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
    }
    private String tab(Visit v) {return jdbc.queryForObject("SELECT pc_tab_key FROM counter_sessions WHERE id=?",String.class,v.id);}
    private String token() {return "Bearer "+auth.getJwtUtil().generateToken(1L,"合成担当","OPERATOR",epochs.currentFresh());}
    private ResultActions decide(Visit v,String choice,Long customerId) throws Exception {
        String route="/counter/sessions/"+v.id+"/identity";
        var context=json.readTree(mvc.perform(get(route).header("Authorization",token()).param("pcTabKey",tab(v)))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        var body=json.createObjectNode().put("pcTabKey",tab(v)).put("version",context.path("version").asText()).put("choice",choice);
        if(customerId!=null) body.put("customerId",customerId);
        return mvc.perform(post(route).header("Authorization",token()).contentType("application/json").content(body.toString()));
    }
    private static String sha256(String s) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }
}
