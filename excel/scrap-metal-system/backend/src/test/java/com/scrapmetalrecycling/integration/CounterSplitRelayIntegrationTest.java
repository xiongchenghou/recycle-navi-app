package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 拆単 B2-3「同じ方でした」「元へ戻す」（規格第三節 12・20 条・大王 11-04 問答卡 ⑦⑨）。
 * 2 人目の証明書で同じ人か判定し、同じなら 1 人目の署名を控えへ移して受付を開き直す。
 */
@Testcontainers(disabledWithoutDocker=true)
@AutoConfigureMockMvc
@SpringBootTest(properties={"app.auth.jwt-secret=split-relay-test-secret-only-20261105","app.auth.enabled=true",
    "app.counter.code-pepper=synthetic-split-pepper","app.id-document.ocr.enabled=false","app.sync-health.vba-enabled=false","app.public-price.scheduler.enabled=false",
    "app.product-feed.scheduler.enabled=false","app.excel-emergency.scheduler.enabled=false","app.id-document.scan-jobs.sweep.enabled=false"})
class CounterSplitRelayIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",PG::getJdbcUrl);r.add("spring.datasource.username",PG::getUsername);r.add("spring.datasource.password",PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterSessionService sessions;
    @Autowired CounterSplitRelayService relay;
    @Autowired SlipService slipService;
    @Autowired SlipPrintService slipPrint;
    @Autowired CounterSplitReturnService splitReturn;
    @Autowired org.springframework.transaction.PlatformTransactionManager txManager;
    @Autowired CustomerService customers;
    @Autowired CounterDeviceService devices;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    private static final String OCR_A="{\"name\":\"合成 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\"}";
    private static final String OCR_OTHER="{\"name\":\"別人 花子\",\"address\":\"架空県二丁目\",\"birthDate\":\"1985-05-05\",\"docNo\":\"999999999999\",\"docType\":\"DRIVERS_LICENSE\"}";
    private static final CurrentActor OWNER=new CurrentActor(1L,"owner","合成担当","OPERATOR",java.util.Set.of());
    private UUID device;private String key;

    @BeforeEach void reset() {
        jdbc.execute("TRUNCATE counter_sessions,counter_signatures,counter_signature_revisions,counter_session_slips,counter_devices,counter_shifts,customer_id_document_intake CASCADE");
        jdbc.update("UPDATE operators SET role='OPERATOR',active=true WHERE id=1");
        UUID shift=UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)",shift);
        var issued=devices.issue("拆単試験","PRIMARY","検証");device=issued.device().id();key=issued.plainCode();
        jdbc.update("UPDATE counter_devices SET last_seen_at=?,shift_id=? WHERE id=?",java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")),shift,device);
    }

    private long intake(String ocr,String status) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) "
                + "VALUES ('FRONT','image/png',1,?,?,'COUNTER',?,?,CURRENT_TIMESTAMP) RETURNING id",Long.class,UUID.randomUUID().toString().replace("-","").repeat(2),new byte[]{1},status,ocr);
    }
    /** 1 人目: 署名まで終えて受付が完了している（PC が iPad を閉じた後の形） */
    private UUID signedFirst() throws Exception {
        UUID id=sessions.request(device,1L,"合成担当","tab-1","9639",null,null,"{\"mode\":\"PURCHASE\",\"total\":1000,\"splitTurn\":{\"no\":1,\"of\":2},\"items\":[]}",null);
        sessions.claimPending(device);
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",intake(OCR_A,"DONE"),id);
        String envelope=json.writeValueAsString(Map.of("declared",Map.of("name","合成 太郎")));
        // 申告の検査は本題ではないので段は直接置く（署名の口だけ本物を通す）
        jdbc.update("UPDATE counter_sessions SET step='SIGNATURE',submitted_json=? WHERE id=?",envelope,id);
        sign(id);
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED',step='DETAILS',submitted_at=CURRENT_TIMESTAMP WHERE id=?",id);
        return id;
    }
    /** 2 人目: 読み取りが始まった受付 */
    private UUID second(String ocr,String status) {
        UUID id=sessions.request(device,1L,"合成担当","tab-2","9639",null,null,"{\"mode\":\"PURCHASE\",\"total\":500,\"splitTurn\":{\"no\":2,\"of\":2},\"items\":[]}",null);
        sessions.claimPending(device);
        if(ocr!=null) jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",intake(ocr,status),id);
        return id;
    }
    private void sign(UUID id) throws Exception {
        signing(id).andExpect(status().isNoContent());
    }
    private org.springframework.test.web.servlet.ResultActions signing(UUID id) throws Exception {
        var image=new java.awt.image.BufferedImage(8,8,java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var ink=image.createGraphics();ink.setColor(java.awt.Color.BLACK);ink.drawLine(1,1,6,6);ink.dispose();
        var bytes=new java.io.ByteArrayOutputStream();javax.imageio.ImageIO.write(image,"png",bytes);
        String display=jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,id);
        ObjectNode body=json.createObjectNode().put("sessionId",id.toString()).put("imagePngBase64",java.util.Base64.getEncoder().encodeToString(bytes.toByteArray()))
            .put("strokeJson","[[{\"x\":1,\"y\":1},{\"x\":6,\"y\":6}]]").put("imageWidth",8).put("imageHeight",8)
            .put("pointCount",2).put("strokeCount",1).put("durationMs",10).put("inputKind","TOUCH").put("displayJson",display).put("consentVersion","split-v1");
        return mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",key).contentType("application/json").content(body.toString()));
    }
    /** 取引先が同じでも証明書が別なら別の方・読む前は決めない（別の来店者は取引先を残す） */
    @Test void theSameAccountIsNotProofOfTheSamePerson() throws Exception {
        UUID first=signedFirst();
        long account=customers.create(CustomerDTO.builder().name("合成 口座").plateNo("9639").customerKind("INDIVIDUAL").build()).getId();
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",account,first);
        UUID unread=second(null,null);
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",account,unread);
        assertThat(relay.samePerson(first,unread,OWNER)).isEqualTo(new CounterSplitRelayService.SamePerson(false,false));
        sessions.cancel(unread,"T");
        UUID other=second(OCR_OTHER,"DONE");
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",account,other);
        assertThat(relay.samePerson(first,other,OWNER)).isEqualTo(new CounterSplitRelayService.SamePerson(true,false));
    }

    private JsonNode display(UUID id) throws Exception {
        return json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,id));
    }

    @Test void theSameDocumentIsTheSamePersonAndAnotherIsNot() throws Exception {
        UUID first=signedFirst();
        UUID same=second(OCR_A,"DONE");
        assertThat(relay.samePerson(first,same,OWNER)).isEqualTo(new CounterSplitRelayService.SamePerson(true,true));
        sessions.cancel(same,"T");
        UUID other=second(OCR_OTHER,"DONE");
        assertThat(relay.samePerson(first,other,OWNER)).isEqualTo(new CounterSplitRelayService.SamePerson(true,false));
    }

    /** 氏名と住所が同じでも、生年月日か証明書番号が違えば別の方（A 審 #1323 変異 B5・B6） */
    @Test void theSameNameWithAnotherBirthDateOrDocumentNumberIsAnotherPerson() throws Exception {
        UUID first=signedFirst();
        UUID birth=second(OCR_A.replace("1990-01-02","1991-03-04"),"DONE");
        assertThat(relay.samePerson(first,birth,OWNER)).isEqualTo(new CounterSplitRelayService.SamePerson(true,false));
        sessions.cancel(birth,"T");
        UUID number=second(OCR_A.replace("123456789012","888888888888"),"DONE");
        assertThat(relay.samePerson(first,number,OWNER)).isEqualTo(new CounterSplitRelayService.SamePerson(true,false));
    }

    @Test void stillReadingAsksAgainAndNoDocumentCannotBeJudged() throws Exception {
        UUID first=signedFirst();
        UUID reading=second(OCR_A,"PENDING");
        assertThat(relay.samePerson(first,reading,OWNER).ready()).isFalse();
        sessions.cancel(reading,"T");
        UUID none=second(null,null);
        assertThat(relay.samePerson(first,none,OWNER).same()).isFalse();
        sessions.cancel(none,"T");
        UUID failed=second(OCR_A,"FAILED");
        assertThat(relay.samePerson(first,failed,OWNER)).isEqualTo(new CounterSplitRelayService.SamePerson(true,false));
    }

    /** ⑦ 会社の名義は同じ運転手でも併せない */
    @Test void aCompanyIsNeverMergedEvenWithTheSameDriver() throws Exception {
        UUID first=signedFirst();
        UUID same=second(OCR_A,"DONE");
        long company=customers.create(CustomerDTO.builder().name("合成株式会社").plateNo("9639").customerKind("CORPORATE").build()).getId();
        jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?",company,same);
        assertThat(relay.samePerson(first,same,OWNER).same()).isFalse();
    }

    /** 12 条: 前の署名は控えへ。受付は署名の段から続く（資料は入れ直さない）。iPad はそのまま引き取って署名できる */
    @Test void reopeningKeepsTheOldSignatureOnRecordAndLetsTheCustomerSignAgain() throws Exception {
        UUID first=signedFirst();
        UUID oldSignature=jdbc.queryForObject("SELECT id FROM counter_signatures WHERE session_id=?",UUID.class,first);
        UUID same=second(OCR_A,"DONE");

        ObjectNode sent=(ObjectNode)display(first);
        sent.put("detailsRev","before").put("detailsTotalYen",1000);
        sent.putObject("detailsSync").put("rev","before").put("total",1000);
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",sent.toString(),first);

        relay.reopenForResign(first,same,"same",OWNER);

        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,same)).isEqualTo("CANCELLED");
        var row=jdbc.queryForMap("SELECT status,step,signed_at,submitted_json FROM counter_sessions WHERE id=?",first);
        assertThat(row.get("status")).isEqualTo("IN_PROGRESS");
        assertThat(row.get("step")).isEqualTo("SIGNATURE");
        assertThat(row.get("signed_at")).isNull();
        assertThat(json.readTree((String)row.get("submitted_json")).path("declared").path("name").asText()).isEqualTo("合成 太郎");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,first)).isZero();
        var revision=jdbc.queryForMap("SELECT signature_id,reason,image_png FROM counter_signature_revisions WHERE session_id=?",first);
        assertThat(revision.get("signature_id")).isEqualTo(oldSignature);
        assertThat(revision.get("reason")).isEqualTo("SPLIT_CHANGED");
        assertThat((byte[])revision.get("image_png")).isNotEmpty();
        assertThat(display(first).path("splitResign").asText()).isEqualTo("same");
        assertThat(display(first).has("splitTurn")).isFalse();

        assertThat(sessions.claimPending(device)).map(CounterSessionService.ClaimedSession::id).contains(first);
        // 🔴 まとめ直した明細が届くまでは署名を受けない
        assertThat(display(first).has("detailsRev")).isFalse();
        assertThat(display(first).path("detailsSync").has("rev")).isFalse();
        signing(first).andExpect(status().is4xxClientError());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,first)).isZero();
        sessions.updateDisplay(first,"{\"mode\":\"PURCHASE\",\"total\":1500,\"detailsRev\":\"merged\",\"detailsTotalYen\":1500,\"items\":[]}");
        // 🔴 明細が届いても、署名し直すまでは確定できない（裁定 194・A 審 #1323 F1）
        String envelope=(String)row.get("submitted_json");
        assertThatThrownBy(()->sessions.confirm(first,device,envelope,"DETAILS"))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("署名が済んでいません");
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,first)).isEqualTo("IN_PROGRESS");
        sign(first);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,first)).isEqualTo(1);
    }

    /** 印刷済みは開き直せない。2 人目の受付を巻き添えで止めない（同じ取引） */
    @Test void printedRefusesAndLeavesTheSecondCustomerRunning() throws Exception {
        UUID first=signedFirst();
        UUID same=second(OCR_A,"DONE");
        long slip=jdbc.queryForObject("INSERT INTO slips (slip_no,transaction_date,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,created_at) "
                + "VALUES (900001,now(),'合成 太郎','9639','合成担当',1,100,9,'PURCHASE','PRINTED','CASH',now()) RETURNING id",Long.class);
        jdbc.update("UPDATE counter_sessions SET slip_id=? WHERE id=?",slip,first);
        assertThatThrownBy(()->relay.reopenForResign(first,same,"same",OWNER)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,same)).isEqualTo("IN_PROGRESS");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,first)).isEqualTo(1);
    }

    private long slip(int no,String status) {
        return jdbc.queryForObject("INSERT INTO slips (slip_no,transaction_date,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,created_at) "
                + "VALUES (?,now(),'合成 太郎','9639','合成担当',1,100,9,'PURCHASE',?,'CASH',now()) RETURNING id",Long.class,no,status);
    }
    /** 署名が伝票へ結ばれた形（attachSlip が書く 3 か所） */
    private void bind(UUID session,long... slips) {
        int seq=0;
        for(long id:slips) {
            jdbc.update("UPDATE counter_sessions SET slip_id=COALESCE(slip_id,?) WHERE id=?",id,session);
            jdbc.update("INSERT INTO counter_session_slips (session_id,slip_id,seq,attached_at) VALUES (?,?,?,now())",session,id,++seq);
        }
        jdbc.update("UPDATE counter_signatures SET slip_id=? WHERE session_id=?",slips[0],session);
    }
    private int boundCount(UUID session) {
        return jdbc.queryForObject("SELECT (SELECT count(*) FROM counter_session_slips WHERE session_id=?)"
                + "+(SELECT count(*) FROM counter_sessions WHERE id=? AND slip_id IS NOT NULL)"
                + "+(SELECT count(*) FROM counter_signatures WHERE session_id=? AND slip_id IS NOT NULL)",Integer.class,session,session,session);
    }

    /** 保存しただけの伝票なら解いて開き直す（束の全枚）。署名は控えへ移り、署名し直せる */
    @Test void savedButUnprintedSlipsAreReleasedAndCanBeSignedAgain() throws Exception {
        UUID first=signedFirst();
        bind(first,slip(900011,"SAVED"),slip(900012,"SAVED"));
        assertThat(boundCount(first)).isEqualTo(4);
        relay.reopenForResign(first,null,"return",OWNER);
        assertThat(boundCount(first)).isZero();
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,first)).isEqualTo("IN_PROGRESS");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,first)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signature_revisions WHERE session_id=?",Integer.class,first)).isEqualTo(1);
        sessions.claimPending(device);
        sessions.updateDisplay(first,"{\"mode\":\"PURCHASE\",\"total\":1500,\"detailsRev\":\"merged\",\"detailsTotalYen\":1500,\"items\":[]}");
        sign(first);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=? AND slip_id IS NULL",Integer.class,first)).isEqualTo(1);
    }

    /** 束の 1 枚でも紙が出ていれば何も解かない（続きの枚の状態だけが PRINTED） */
    @Test void oneOfTheBundlePrintedRefusesAndReleasesNothing() throws Exception {
        UUID first=signedFirst();
        bind(first,slip(900021,"SAVED"),slip(900022,"PRINTED"));
        assertThatThrownBy(()->relay.reopenForResign(first,null,"return",OWNER))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("印刷済み");
        assertThat(boundCount(first)).isEqualTo(4);
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,first)).isEqualTo("COMPLETED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,first)).isEqualTo(1);
    }

    /** 状態が SAVED へ戻されていても、印刷の控えがあれば紙は出ている（状態は後から書き換えられる） */
    @Test void aPrintSnapshotRefusesEvenWhenTheStatusSaysSaved() throws Exception {
        UUID first=signedFirst();
        long id=slip(900031,"SAVED");
        bind(first,id);
        jdbc.update("INSERT INTO slip_print_snapshots (slip_id,version,snapshot_json,created_at) VALUES (?,1,'{}',now())",id);
        assertThatThrownBy(()->relay.reopenForResign(first,null,"return",OWNER))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("印刷済み");
        assertThat(boundCount(first)).isEqualTo(3);
    }

    /** 走っている 2 人目は iPad の席を塞ぐ: 取り消さずに開けば断られて何も動かず、同じ取引で取り消せば開ける（元へ戻すで先に開く理由） */
    @Test void reopeningFirstNeedsTheSecondCancelledInTheSameTransaction() throws Exception {
        UUID first=signedFirst();
        long saved=slip(900061,"SAVED");
        bind(first,saved);
        UUID live=second(null,null);
        assertThatThrownBy(()->relay.reopenForResign(first,null,"return",OWNER))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("iPad は次のお客様");
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,live)).isEqualTo("IN_PROGRESS");
        relay.reopenForResign(first,live,"return",OWNER);
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,first)).isEqualTo("IN_PROGRESS");
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,live)).isEqualTo("CANCELLED");
    }

    private String slipStatus(long id) { return jdbc.queryForObject("SELECT status FROM slips WHERE id=?",String.class,id); }

    /** 元へ戻すときの自動の作廃: 紙が出た枚は作廃しない（タブの状態ではなく、サーバの状態と控えを見る・大王 11-06） */
    @Test void returnVoidRefusesAPrintedSlipButTheManualVoidStillWorks() {
        long printed=slip(900041,"PRINTED");
        long snapshotted=slip(900042,"SAVED");
        long ledger=slip(900043,"LEDGER_CONFIRMED");
        jdbc.update("INSERT INTO slip_print_snapshots (slip_id,version,snapshot_json,created_at) VALUES (?,1,'{}',now())",snapshotted);
        for(long id:new long[]{printed,snapshotted,ledger}) {
            String before=slipStatus(id);
            assertThatThrownBy(()->slipService.deleteUnprinted(id,"元へ戻す","合成担当"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("印刷済み").hasMessageContaining("No.9000");
            assertThat(slipStatus(id)).isEqualTo(before);
        }
        long clean=slip(900044,"SAVED");
        slipService.deleteUnprinted(clean,"元へ戻す","合成担当");
        assertThat(slipStatus(clean)).isEqualTo("VOID");
        // 店員が画面から紙の出た枚を作廃する道は今までどおり
        slipService.delete(printed,"書き損じ","合成担当");
        assertThat(slipStatus(printed)).isEqualTo("VOID");
    }

    private String sessionStatus(UUID id) { return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,id); }
    private int signatures(UUID id) { return jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,id); }

    /** 元へ戻す本体: 開き直し・2 人目の取り消し・枚の作廃が 1 つの取引で全部進む（大王 11-06） */
    @Test void reopenAndVoidMovesEverythingTogether() throws Exception {
        UUID first=signedFirst();
        long origin=slip(900071,"SAVED");
        bind(first,origin);
        UUID live=second(null,null);
        long child=slip(900072,"SAVED");
        long continuation=slip(900073,"SAVED");
        splitReturn.reopenAndVoid(first,live,List.of(continuation,child),"元へ戻す","合成担当",OWNER);
        assertThat(sessionStatus(first)).isEqualTo("IN_PROGRESS");
        assertThat(sessionStatus(live)).isEqualTo("CANCELLED");
        assertThat(boundCount(first)).isZero();
        assertThat(slipStatus(child)).isEqualTo("VOID");
        assertThat(slipStatus(continuation)).isEqualTo("VOID");
        assertThat(slipStatus(origin)).isEqualTo("SAVED");
    }

    /** 🔴 作廃を断られたら何も動かない: 署名も 2 人目も、先に作廃できた枚も戻る（紙が理由でも、紙以外が理由でも・A 審 #1344 意見 3） */
    @Test void aRefusedVoidLeavesTheSignatureTheSecondAndTheOtherSlipsUntouched() throws Exception {
        UUID first=signedFirst();
        long origin=slip(900081,"SAVED");
        bind(first,origin);
        UUID live=second(null,null);
        long clean=slip(900082,"SAVED");
        long printed=slip(900083,"PRINTED");
        Runnable untouched=()->{
            assertThat(sessionStatus(first)).isEqualTo("COMPLETED");
            assertThat(sessionStatus(live)).isEqualTo("IN_PROGRESS");
            assertThat(signatures(first)).isEqualTo(1);
            assertThat(boundCount(first)).isEqualTo(3);
            assertThat(slipStatus(clean)).isEqualTo("SAVED");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signature_revisions WHERE session_id=?",Integer.class,first)).isZero();
        };
        assertThatThrownBy(()->splitReturn.reopenAndVoid(first,live,List.of(clean,printed),"元へ戻す","合成担当",OWNER))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("900083");
        untouched.run();
        assertThatThrownBy(()->splitReturn.reopenAndVoid(first,live,List.of(clean,9_999_999L),"元へ戻す","合成担当",OWNER))
            .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("伝票が見つかりません");
        untouched.run();
        // 開けない側で断られても同じ（紙が出た元）
        long printedOrigin=slip(900084,"PRINTED");
        jdbc.update("INSERT INTO counter_session_slips (session_id,slip_id,seq,attached_at) VALUES (?,?,2,now())",first,printedOrigin);
        assertThatThrownBy(()->splitReturn.reopenAndVoid(first,live,List.of(clean),"元へ戻す","合成担当",OWNER))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("印刷済み");
        assertThat(slipStatus(clean)).isEqualTo("SAVED");
        assertThat(sessionStatus(live)).isEqualTo("IN_PROGRESS");
    }

    /** 他の端末で作廃済みの枚は飛ばす（望んだ状態なので止めない）・他の操作員の受付は断る */
    @Test void anAlreadyVoidedSlipIsSkippedAndAnotherOperatorIsRefused() throws Exception {
        UUID first=signedFirst();
        bind(first,slip(900091,"SAVED"));
        long voided=slip(900092,"VOID");
        long clean=slip(900093,"SAVED");
        CurrentActor other=new CurrentActor(2L,"other","他の担当","OPERATOR",java.util.Set.of());
        assertThatThrownBy(()->splitReturn.reopenAndVoid(first,null,List.of(clean),"元へ戻す","他の担当",other)).isInstanceOf(ForbiddenOperationException.class);
        assertThat(slipStatus(clean)).isEqualTo("SAVED");
        splitReturn.reopenAndVoid(first,null,List.of(voided,clean),"元へ戻す","合成担当",OWNER);
        assertThat(slipStatus(clean)).isEqualTo("VOID");
        assertThat(sessionStatus(first)).isEqualTo("IN_PROGRESS");
    }

    /** 🔴 先に印刷されてから作廃された枚は、作廃済みでも飛ばさず断る: 紙が出ている枚の明細を元へ合回させない（Codex 審 #1402） */
    @Test void aSlipPrintedAndThenVoidedIsStillRefused() throws Exception {
        UUID first=signedFirst();
        bind(first,slip(900131,"SAVED"));
        UUID live=second(null,null);
        long printedThenVoided=slip(900132,"VOID");
        jdbc.update("INSERT INTO slip_print_snapshots (slip_id,version,snapshot_json,created_at) VALUES (?,1,'{}',now())",printedThenVoided);
        long clean=slip(900133,"SAVED");
        assertThatThrownBy(()->splitReturn.reopenAndVoid(first,live,List.of(printedThenVoided,clean),"元へ戻す","合成担当",OWNER))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("No.900132");
        assertThat(sessionStatus(first)).isEqualTo("COMPLETED");
        assertThat(sessionStatus(live)).isEqualTo("IN_PROGRESS");
        assertThat(slipStatus(clean)).isEqualTo("SAVED");
    }

    /** 開き直した受付は「受け取り済み」でなくなる: 12 時間より前に受け取った受付でも、再読込した PC のタブの一覧へ戻る（A 審 #1344 意見 5・6 の確かめ） */
    @Test void aReopenedSessionComesBackToTheTabEvenWhenCollectedLongAgo() throws Exception {
        UUID first=signedFirst();
        bind(first,slip(900101,"SAVED"));
        jdbc.update("UPDATE counter_sessions SET collected_at=? WHERE id=?",java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")).minusHours(13),first);
        assertThat(sessions.findLiveByTab("tab-1")).isEmpty();
        relay.reopenForResign(first,null,"return",OWNER);
        var listed=sessions.findLiveByTab("tab-1");
        assertThat(listed).extracting(CounterSessionService.SessionRow::id).containsExactly(first);
        assertThat(listed.getFirst().collectedAt()).isNull();
        assertThat(listed.getFirst().slipId()).isNull();
    }

    /** 🔴 印刷の途中（控えが未コミット）の枚を作廃しない: 作廃は印刷を待ってから断る（A 審 #1344 意見 1） */
    @Test void aVoidWaitsForAPrintInProgressAndThenRefuses() throws Exception {
        long id=slip(900111,"SAVED");
        var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var printed=new java.util.concurrent.CountDownLatch(1);
            var finish=new java.util.concurrent.CountDownLatch(1);
            var print=pool.submit(()->new org.springframework.transaction.support.TransactionTemplate(txManager).executeWithoutResult(tx->{
                slipPrint.renderPrintPdf(id,false,"合成担当");
                printed.countDown();
                try { finish.await(30,java.util.concurrent.TimeUnit.SECONDS); } catch(InterruptedException e) { throw new IllegalStateException(e); }
            }));
            assertThat(printed.await(30,java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            var voiding=pool.submit(()->slipService.deleteUnprinted(id,"元へ戻す","合成担当"));
            Thread.sleep(700);
            assertThat(voiding.isDone()).as("印刷がコミットするまで作廃は待つ").isFalse();
            finish.countDown();
            print.get(30,java.util.concurrent.TimeUnit.SECONDS);
            assertThatThrownBy(()->voiding.get(30,java.util.concurrent.TimeUnit.SECONDS)).hasCauseInstanceOf(IllegalStateException.class).hasMessageContaining("印刷済み");
            assertThat(slipStatus(id)).isEqualTo("SAVED");
        } finally { pool.shutdownNow(); }
    }

    /** 🔴 作廃の途中の枚を紙にしない: 印刷は作廃を待ってから断る（紙も控えも出ない） */
    @Test void aPrintWaitsForAVoidInProgressAndThenRefuses() throws Exception {
        long id=slip(900121,"SAVED");
        var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var voided=new java.util.concurrent.CountDownLatch(1);
            var finish=new java.util.concurrent.CountDownLatch(1);
            var voiding=pool.submit(()->new org.springframework.transaction.support.TransactionTemplate(txManager).executeWithoutResult(tx->{
                slipService.deleteUnprinted(id,"元へ戻す","合成担当");
                voided.countDown();
                try { finish.await(30,java.util.concurrent.TimeUnit.SECONDS); } catch(InterruptedException e) { throw new IllegalStateException(e); }
            }));
            assertThat(voided.await(30,java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            var print=pool.submit(()->slipPrint.renderPrintPdf(id,false,"合成担当"));
            Thread.sleep(700);
            assertThat(print.isDone()).as("作廃がコミットするまで印刷は待つ").isFalse();
            finish.countDown();
            voiding.get(30,java.util.concurrent.TimeUnit.SECONDS);
            assertThatThrownBy(()->print.get(30,java.util.concurrent.TimeUnit.SECONDS)).hasCauseInstanceOf(IllegalStateException.class).hasMessageContaining("作廃済み");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_print_snapshots WHERE slip_id=?",Integer.class,id)).isZero();
        } finally { pool.shutdownNow(); }
    }

    /** 札を出す前の確認: 紙が出た枚の番号を全部言う・出ていなければ黙って通す */
    @Test void assertUnprintedNamesEveryPrintedSlip() {
        long clean=slip(900051,"SAVED");
        long printed=slip(900052,"PRINTED");
        long snapshotted=slip(900053,"SAVED");
        long voided=slip(900054,"VOID");
        jdbc.update("INSERT INTO slip_print_snapshots (slip_id,version,snapshot_json,created_at) VALUES (?,1,'{}',now())",snapshotted);
        slipService.assertUnprinted(List.of(clean,voided));
        assertThatThrownBy(()->slipService.assertUnprinted(List.of(clean,printed,snapshotted)))
            .isInstanceOf(IllegalStateException.class).hasMessageContaining("900052").hasMessageContaining("900053").hasMessageNotContaining("900051");
    }

    @Test void anotherOperatorCannotJudgeOrReopen() throws Exception {
        UUID first=signedFirst();
        UUID same=second(OCR_A,"DONE");
        CurrentActor stranger=new CurrentActor(99L,"stranger","別の担当","OPERATOR",java.util.Set.of());
        assertThatThrownBy(()->relay.samePerson(first,same,stranger)).isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(()->relay.reopenForResign(first,same,"same",stranger)).isInstanceOf(ForbiddenOperationException.class);
    }

    /** ⑨ 「違います」は PC へ知らせるだけ。受付は動かない・PC の明細送信で消えない・偽れない */
    @Test void notSameOnlyNotifiesThePc() throws Exception {
        UUID first=signedFirst();
        UUID same=second(OCR_A,"DONE");
        relay.reopenForResign(first,same,"same",OWNER);
        sessions.claimPending(device);
        mvc.perform(post("/counter-agent/split-not-same").header("X-Counter-Key",key).contentType("application/json")
            .content("{\"sessionId\":\""+first+"\"}")).andExpect(status().isNoContent());
        var row=sessions.find(first).orElseThrow();
        assertThat(row.splitNotSameAt()).isNotBlank();
        assertThat(row.status()).isEqualTo("IN_PROGRESS");
        assertThat(row.step()).isEqualTo("SIGNATURE");
        sessions.updateDisplay(first,"{\"mode\":\"PURCHASE\",\"total\":1500,\"items\":[],\"splitNotSameAt\":\"偽\",\"splitResign\":\"return\"}");
        assertThat(display(first).path("splitResign").asText()).isEqualTo("same");
        assertThat(sessions.find(first).orElseThrow().splitNotSameAt()).isEqualTo(row.splitNotSameAt());
    }
}
