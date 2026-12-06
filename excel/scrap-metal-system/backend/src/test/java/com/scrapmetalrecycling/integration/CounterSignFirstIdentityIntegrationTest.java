package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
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

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 🔴 P0 A（大王 2026-10-10 08:19 Q 窓で直答・handoff/P0-COUNTER-ONE-PAGER-20261010.md 末節）:
 * 「客人先签字，打印前在电脑上认人（老客○○／新客），没认的单不让打印」。09-19 段序（IDENTITY→PROFILE→SIGNATURE）の裁定済み例外。
 *
 * <p>証件の認人が決まらない（NEEDS_CHOICE）・PC が誰も選んでいない受付は、客の確認が済めば<b>署名へ進める</b>（待認＝PENDING_PC_IDENTITY）。
 * 誰かは PC が印刷前に決める（SAME＝この方／NEW＝新しいお客様）。決まるまで正式保存は 409 COUNTER_IDENTITY_PENDING —— 出口は三択で必ず在る。
 * 取消（私ではありません・強制終了を含む）の受付は「無かった」扱いで門を掛けない。期限切れは待認を残す（A 審 P1-②）。
 * SAME は本次の証件と硬く食い違う客（控えの生年月日・同種の番号が違う）を選べない（虚偽記載を作らない・A 審 P1-①）。</p>
 */
@Testcontainers(disabledWithoutDocker=true)
@AutoConfigureMockMvc
@SpringBootTest(properties={"app.auth.jwt-secret=sign-first-identity-test-secret-only-20261010","app.auth.enabled=true",
    "app.counter.code-pepper=synthetic-sign-first-pepper","app.id-document.ocr.enabled=false","app.sync-health.vba-enabled=false","app.public-price.scheduler.enabled=false",
    "app.product-feed.scheduler.enabled=false","app.excel-emergency.scheduler.enabled=false","app.id-document.scan-jobs.sweep.enabled=false"})
class CounterSignFirstIdentityIntegrationTest {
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
    @Autowired SlipPrintService prints;
    @Autowired com.scrapmetalrecycling.service.CounterIdAutoTranscribeService autoTranscribe;
    private static final String SHA="a".repeat(64);
    private static final String TAB="sign-first-tab";
    private static final String OCR="{\"name\":\"合成 太郎\",\"address\":\"架空県一丁目\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";
    /** first/second: 同じ証件の控えを持つ 2 人（＝証件が 2 人に当たる → 認人が決まらない）。PC は誰も選んでいない */
    record Visit(UUID id,UUID device,long intake,long first,long second,JsonNode declared,String key) {}

    @BeforeEach void reset() {
        jdbc.execute("TRUNCATE counter_sessions,counter_signatures,counter_session_slips,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        jdbc.update("UPDATE operators SET role='OPERATOR',active=true WHERE id=1");
    }

    // ───────────── 署名は止めない ─────────────

    @Test void anUndecidedVisitWithoutAPcChoiceGoesOnToSignatureAndKeepsTheCustomerOpen() throws Exception {
        Visit v=visit();
        resolve(v).andExpect(status().isOk()).andExpect(jsonPath("$.state").value("VISIT_PENDING"));
        var row=jdbc.queryForMap("SELECT customer_id,identity_resolution FROM counter_sessions WHERE id=?",v.id);
        assertThat(row.get("customer_id")).isNull();
        var identity=json.readTree((String)row.get("identity_resolution"));
        assertThat(identity.path("outcome").asText()).isEqualTo("PENDING_PC_IDENTITY");
        assertThat(identity.path("operatorChoiceRecheckRequired").asBoolean()).isFalse();
        assertThat(identity.path("candidates")).extracting(JsonNode::asLong).containsExactlyInAnyOrder(v.first,v.second);
        // 証件はまだ誰にも挂けない（PC が決めてから）
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isNull();
        signAndCollect(v);
        assertThat(jdbc.queryForObject("SELECT signed_at FROM counter_sessions WHERE id=?",Object.class,v.id)).isNotNull();
    }

    @Test void aPendingVisitCannotBeSavedAsASlipUntilThePcDecides() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        save(v,v.second).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COUNTER_IDENTITY_PENDING"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips",Integer.class)).isZero();
    }

    /**
     * 🔴 署名なしで強制印刷（大王 2026-10-14「如果因为不知道什么原因不让打印，你得让我强制打印不带签字的…绝对强制，别再挡营业」）。
     * 待認の受付（保存も初回印刷も 409）でも保存・再保存・初回の印刷を通し、印 FORCED_PRINT と押した人を残す。主档・受付・署名は動かさない。
     */
    @Test void aForcedPrintGoesThroughAPendingVisitAndLeavesTheVisitAndTheMasterAlone() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        var master=demographics(v.second);
        save(v,v.second).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COUNTER_IDENTITY_PENDING")); // 対照: ふつうは止まる
        var body=json.readTree(mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(forced(v,v.second)))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        long slip=body.path("id").asLong();
        assertThat(body.path("transactionProfileChoice").path("generatedBy").asText()).isEqualTo("FORCED_PRINT");
        assertThat(body.path("transactionProfileChoice").path("forcedBy").asText()).isEqualTo("合成担当"); // 画面で選んだ担当（「画面の担当」）ではなく、ログインの人（token の name）
        assertThat(body.path("transactionProfileChoice").path("name").path("value").asText()).isEqualTo("合成 太郎");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE slip_id=?",Integer.class,slip)).isZero();
        assertThat(demographics(v.second)).isEqualTo(master);
        assertThat(jdbc.queryForObject("SELECT signed_at FROM counter_sessions WHERE id=?",Object.class,v.id)).isNotNull();
        // 受付に結ばれた伝票（前に受付から保存していた形）でも、再保存と初回の印刷を止めない
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,CURRENT_TIMESTAMP)",v.id,slip);
        int version=jdbc.queryForObject("SELECT version FROM slips WHERE id=?",Integer.class,slip);
        var resave=forced(v,v.second);resave.setVersion(version);resave.setForcePrint(null);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/slips/"+slip).header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.writeValueAsString(resave))).andExpect(status().isConflict()); // 対照: 旗なしの再保存は止まる
        resave.setForcePrint(true);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/slips/"+slip).header("Authorization",token("OPERATOR"))
            .contentType("application/json").content(json.writeValueAsString(resave))).andExpect(status().isOk())
            .andExpect(jsonPath("$.transactionProfileChoice.generatedBy").value("FORCED_PRINT"));
        assertThat(prints.renderPrintPdf(slip,false,"合成担当")).isNotEmpty();
        assertThat(demographics(v.second)).isEqualTo(master);
    }
    /** 強制印刷の依頼。受付を名乗る欄も付けたまま送る（後端が全部消すこと自体を見る） */
    private CreateSlipRequest forced(Visit v,long customer) {
        return CreateSlipRequest.builder().customerId(customer).customerName("合成 太郎").counterPcTabKey(TAB).plateNo("9639")
            .operatorName("画面の担当").counterSessionId(v.id).forcePrint(true).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
    }
    @Test void aSlipCannotBeAttachedToAPendingVisitNorPrintedFirstTimeUntilDecided() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        // 受付を名乗らずに保存した伝票（受付とは未結合）
        var request=CreateSlipRequest.builder().customerId(v.second).customerName("合成 太郎").plateNo("9639")
            .operatorName("合成担当").slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
        long slip=json.readTree(mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json")
            .content(json.writeValueAsString(request))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asLong();
        mvc.perform(post("/counter/sessions/{id}/attach-slip",v.id).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content("{\"slipId\":"+slip+"}")).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COUNTER_IDENTITY_PENDING"));
        // 印刷の門: 待認の受付に結ばれた伝票は、控えが無いうちは刷らない（reprint の旗でも同じ）
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,CURRENT_TIMESTAMP)",v.id,slip);
        for(boolean reprint:new boolean[]{false,true})
            org.assertj.core.api.Assertions.assertThatThrownBy(()->prints.renderPrintPdf(slip,reprint,"合成担当"))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,e->assertThat(e.code()).isEqualTo("COUNTER_IDENTITY_PENDING"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_print_snapshots WHERE slip_id=?",Integer.class,slip)).isZero();
        // 決めた後は刷れる
        jdbc.update("DELETE FROM counter_session_slips WHERE session_id=?",v.id);
        decide(v,"SAME",v.second).andExpect(status().isOk());
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,CURRENT_TIMESTAMP)",v.id,slip);
        assertThat(prints.renderPrintPdf(slip,false,"合成担当")).isNotEmpty();
    }

    // ───────────── PC が決める ─────────────

    @Test void samePersonAttachesTheDocumentToTheChosenCustomerAndTheSlipCanBeSaved() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        var master=demographics(v.second);
        decide(v,"SAME",v.second).andExpect(status().isOk()).andExpect(jsonPath("$.customerId").value(v.second));
        var row=jdbc.queryForMap("SELECT customer_id,identity_resolution FROM counter_sessions WHERE id=?",v.id);
        assertThat(((Number)row.get("customer_id")).longValue()).isEqualTo(v.second);
        var identity=json.readTree((String)row.get("identity_resolution"));
        assertThat(identity.path("outcome").asText()).isEqualTo("ONE");
        assertThat(identity.path("decidedAfterSignature").asBoolean()).isTrue();
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isEqualTo(v.second);
        // 主档は書き換えない（10-04 裁定 A。補完は E の按钮）
        assertThat(demographics(v.second)).isEqualTo(master);
        // 監査: 誰が・何を選んだか
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE intake_id=? AND action='ATTACH' AND actor_operator_id=1",Integer.class,v.intake)).isEqualTo(1);
        long slip=json.readTree(save(v,v.second).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asLong();
        mvc.perform(post("/counter/sessions/{id}/attach-slip",v.id).header("Authorization",token("OPERATOR")).contentType("application/json")
            .content("{\"slipId\":"+slip+"}")).andExpect(status().isOk());
        // 台帳: 取引の相手は PC が決めた客・本日読んだ証件なので「証件提示」・その証件を凍結
        var ledger=jdbc.queryForMap("SELECT customer_id,antique_check_method,id_doc_presented_on,id_front_intake_id FROM slip_legal_ledger WHERE slip_id=?",slip);
        assertThat(((Number)ledger.get("customer_id")).longValue()).isEqualTo(v.second);
        assertThat(ledger.get("antique_check_method")).isEqualTo("ID_PRESENTED");
        assertThat(ledger.get("id_doc_presented_on")).isNotNull();
        assertThat(((Number)ledger.get("id_front_intake_id")).longValue()).isEqualTo(v.intake);
    }

    @Test void aNewCustomerIsCreatedFromTheConfirmedDeclarationAndTheDocument() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        int before=jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class);
        var out=json.readTree(decide(v,"NEW",null).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        long created=out.path("customerId").asLong();
        assertThat(created).isNotIn(v.first,v.second);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers",Integer.class)).isEqualTo(before+1);
        var master=demographics(created);
        assertThat(master.get("name")).isEqualTo("合成 太郎");
        assertThat(master.get("address")).isEqualTo(v.declared.path("address").asText());
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isEqualTo(created);
        // 同じ車号・同じ氏名の客（一人目）が居ても NEW は止まらない: 新しい客の主档には車号を持たせず、車号は伝票に残る
        assertThat(master.get("plate_no")).isNull();
        save(v,created).andExpect(status().isCreated()).andExpect(jsonPath("$.plateNo").value("9639"));
    }

    @Test void samePersonIsRefusedForACustomerWhoseDocumentShowsSomeoneElse() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        // 第 3 の客: 控えの生年月日が本次の証件と違う（＝明らかな別人）
        long other=customers.create(CustomerDTO.builder().name("合成 次郎").plateNo("9639").customerKind("INDIVIDUAL").build()).getId();
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_birth_date,doc_no,doc_type,created_at) "
            + "VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE','合成 次郎','1970-05-05','999999999999','DRIVERS_LICENSE',CURRENT_TIMESTAMP)",other,"b".repeat(64),new byte[]{2});
        decide(v,"SAME",other).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COUNTER_IDENTITY_SAME_CONFLICT"));
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.id)).isNull();
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isNull();
    }

    @Test void anOperatorCannotDecideFromAnotherTab() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        var body=decideBody(v,"SAME",v.second).put("pcTabKey","another-tab");
        mvc.perform(post(route(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(body.toString()))
            .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.id)).isNull();
    }

    /**
     * 🔴 大王 10-04 問答卡 Q-20261004-MASTER-BOUNDARY（A を選択）: PC が署名後に「この方です」で<b>既存の客を明示</b>したら、
     * 伝票保存の後の証件の自動転記（09-27・09-29）は主档を書き換えない。主档を補うのは客户资料の明示保存だけ（総司令 10-10）。
     */
    @Test void choosingThisPersonAfterSignatureNeverAutoTranscribesTheMaster() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        var master=demographics(v.second);
        decide(v,"SAME",v.second).andExpect(status().isOk());
        long slip=json.readTree(save(v,v.second).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asLong();
        var actor=new com.scrapmetalrecycling.dto.CurrentActor(1L,"sign-first","合成担当","OPERATOR",java.util.Set.of());
        assertThat(autoTranscribe.transcribe(v.id,slip,actor,true)).isEmpty();
        assertThat(autoTranscribe.transcribe(v.id,slip,actor,false)).isEmpty();
        assertThat(demographics(v.second)).isEqualTo(master);
    }

    // ───────────── 出口を塞がない（A 審 Q2・宁可错也不能挡营业） ─────────────

    /** 交代: 同じ PC の同じ開単タブで、別の操作員がログインし直しても決められ、保存・初回印刷まで通る */
    @Test void anotherOperatorOnTheSameTabCanDecideSaveAndPrintAfterAShiftChange() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        String next=tokenFor(operator("交代操作員","OPERATOR"),"OPERATOR");
        decideAs(v,next,TAB,"SAME",v.second).andExpect(status().isOk());
        long slip=json.readTree(save(v,v.second).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asLong();
        assertThat(prints.renderPrintPdf(slip,false,"交代操作員")).isNotEmpty();
    }

    /** 期限切れで元の操作員も居ない: 同じタブの別の操作員が決めて、保存・初回印刷まで通る */
    @Test void anExpiredVisitWhoseOperatorLeftCanStillBeDecidedOnTheSameTab() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        jdbc.update("UPDATE counter_sessions SET status='EXPIRED' WHERE id=?",v.id);
        String next=tokenFor(operator("遅番操作員","OPERATOR"),"OPERATOR");
        decideAs(v,next,TAB,"NEW",null).andExpect(status().isOk());
        long created=jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.id);
        long slip=json.readTree(save(v,created).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asLong();
        assertThat(prints.renderPrintPdf(slip,false,"遅番操作員")).isNotEmpty();
    }

    /** 管理者は別のタブ（タブを開き直した・別の PC）からでも決められる */
    @Test void anAdministratorCanDecideFromAnyTab() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        String admin=tokenFor(operator("合成管理者","ADMIN"),"ADMIN");
        decideAs(v,admin,"reopened-tab","SAME",v.second).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.id)).isEqualTo(v.second);
    }

    // ───────────── 取消・期限切れ（A 審 P1-②） ─────────────

    @Test void aCancelledVisitIsTreatedAsNoReceptionAndCannotBeDecided() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        String version=decideBody(v,"SAME",v.second).path("version").asText();
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?",v.id);
        mvc.perform(get(route(v)).header("Authorization",token("OPERATOR")).param("pcTabKey",TAB))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COUNTER_IDENTITY_NOT_PENDING"));
        var body=json.createObjectNode().put("pcTabKey",TAB).put("version",version).put("choice","SAME").put("customerId",v.second);
        mvc.perform(post(route(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(body.toString()))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COUNTER_IDENTITY_NOT_PENDING"));
        assertThat(jdbc.queryForObject("SELECT attached_customer_id FROM customer_id_document_intake WHERE id=?",Long.class,v.intake)).isNull();
        // 受付の無い伝票として保存できる（待認の門を掛けない）
        save(v,v.second).andExpect(r->assertThat(r.getResponse().getContentAsString()).doesNotContain("COUNTER_IDENTITY_PENDING"));
    }

    @Test void anExpiredVisitKeepsThePendingIdentityAndCanStillBeDecidedThenSaved() throws Exception {
        Visit v=visit();resolve(v);signAndCollect(v);
        jdbc.update("UPDATE counter_sessions SET status='EXPIRED' WHERE id=?",v.id);
        save(v,v.second).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("COUNTER_IDENTITY_PENDING"));
        decide(v,"SAME",v.second).andExpect(status().isOk());
        // 三択の後は保存・結び付け・初回印刷まで通る（期限切れでも営業を止めない）
        long slip=json.readTree(save(v,v.second).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).path("id").asLong();
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING",v.id,slip);
        assertThat(prints.renderPrintPdf(slip,false,"合成担当")).isNotEmpty();
    }

    // ───────────── 会社の担当者として控えた証件は、個人の認人を迷わせない（大王 2026-10-18 問答卡・B 報告の問題 1） ─────────────
    /*
     * 本番で起きた形: 以前は個人で来ていた A さんが、ある日 新しい会社の運転手として来て、その会社の担当者の行に証件の控えが付いた。
     * 次に A さんが個人で来ると、控えが 2 つ（個人の A・会社の担当者）当たり、「不確かな候補」になって自動で認められず、
     * 電話・住所・車牌の回填も出なかった。会社の担当者の控えは、個人の受付では候補に数えない。法人の受付は従来どおりその会社の担当者だけを見る。
     */

    /** (a) 一度 新しい会社の担当者として控えられた元の個人客 A が、個人で再来店 → 自動で A。電話・住所・車牌も今までどおり回填 */
    @Test void anIndividualWhoOnceCameAsANewCompanysDriverIsStillRecognisedAsThemselves() throws Exception {
        long[] seeded=personWhoIsAlsoADriver();long a=seeded[0];
        Visit v=openVisit(a,0);
        var returning=display(v).path("partySelection").path("returningPerson");
        assertThat(returning.path("customerId").asLong()).isEqualTo(a);
        assertThat(returning.path("phone").asText()).isEqualTo("000-0000-0055");
        var profile=new CounterIdentityService(jdbc).returningProfile(IdDocumentOcrJsonProbe.of(OCR),null,null,false);
        assertThat(profile).isPresent();
        assertThat(profile.get().customerId()).isEqualTo(a);
        assertThat(profile.get().address()).isEqualTo("Aの住所");
        assertThat(profile.get().plateNo()).isEqualTo("9639");
        resolve(v).andExpect(status().isOk()).andExpect(jsonPath("$.state").value("EXISTING")).andExpect(jsonPath("$.customerId").value(a));
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.id)).isEqualTo(a);
    }

    /** (b) 同じ人が その新しい会社の運転手としてまた来たら、今までどおりその会社の担当者として当たる（個人の控えに邪魔されない） */
    @Test void theSamePersonComingAgainForTheNewCompanyIsStillThatCompanysContact() {
        long[] seeded=personWhoIsAlsoADriver();long company=seeded[1],driver=seeded[2];
        var identities=new CounterIdentityService(jdbc);var probe=IdDocumentOcrJsonProbe.of(OCR);
        assertThat(identities.companyContact(probe,company)).map(CounterIdentityService.CompanyContact::id).contains(driver);
        var profile=identities.returningProfile(probe,company,driver,true);
        assertThat(profile).isPresent();
        assertThat(profile.get().contactId()).isEqualTo(driver);
        assertThat(profile.get().phone()).isEqualTo("000-0000-0077");
        assertThat(profile.get().address()).isNull();   // 会社の受付では本人の住所を出さない（従来どおり）
        var resolution=identities.resolveDocument(probe,driver,true);
        assertThat(resolution.outcome()).isEqualTo(com.scrapmetalrecycling.util.CounterIdentityMatch.Outcome.ONE);
        assertThat(resolution.customerId()).isEqualTo(company);
        // 個人の控えの A は、会社の受付の担当者には決してならない
        assertThat(identities.companyContact(probe,seeded[0])).isEmpty();
    }

    /** (b2) 同じ人が 2 つの会社の担当者として控えられている: 片方の会社の受付では、選ばれたその会社の担当者だけで一意に決まる（もう一方の会社の控えは数えない・A 審査 #931） */
    @Test void aDriverForTwoCompaniesIsOnlyThatCompanysContactWhenOneOfThemIsChosen() {
        long x=company("合成運送株式会社");long dx=contact(x,"000-0000-0077");contactDocument(x,dx,"4".repeat(64));
        long y=company("合成物流株式会社");long dy=contact(y,"000-0000-0088");contactDocument(y,dy,"5".repeat(64));
        var identities=new CounterIdentityService(jdbc);var probe=IdDocumentOcrJsonProbe.of(OCR);
        var resolution=identities.resolveDocument(probe,dx,true);
        assertThat(resolution.outcome()).isEqualTo(com.scrapmetalrecycling.util.CounterIdentityMatch.Outcome.ONE);
        assertThat(resolution.customerId()).isEqualTo(x);
        var profile=identities.returningProfile(probe,x,dx,true);
        assertThat(profile).isPresent();
        assertThat(profile.get().contactId()).isEqualTo(dx);
        assertThat(profile.get().phone()).isEqualTo("000-0000-0077");
        // もう一方の会社の受付でも、その会社の担当者だけで決まる
        assertThat(identities.resolveDocument(probe,dy,true).customerId()).isEqualTo(y);
        assertThat(identities.returningProfile(probe,y,dy,true).map(CounterIdentityService.ReturningProfile::phone)).contains("000-0000-0088");
    }

    /** 🔴 客は OCR で車号を入れない（大王 2026-10-18）—— 後端でも守る。端末の資格で車牌の格を書く口は無く、送っても受付の車牌は変わらない */
    @Test void theOcrTerminalCannotWriteThePlateEvenWithItsOwnKey() throws Exception {
        Visit v=openVisit(0,0);
        String before=display(v).path("plateKana").asText("");
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString());
        body.putObject("fields").put("plateKana","ぬ").put("plateRegion","合成");
        int code=mvc.perform(post("/counter-agent/plate").header("X-Counter-Key",v.key).contentType("application/json").content(body.toString()))
            .andReturn().getResponse().getStatus();
        assertThat(code).as("端末の資格では車牌を書けない").isBetween(400,499);
        assertThat(display(v).path("plateKana").asText("")).isEqualTo(before);
        assertThat(display(v).path("plateRegion").asText("")).isNotEqualTo("合成");
    }

    /** (c) 会社 X の元運転手（控えは X の担当者の行だけ）が個人で来る: X を候補に出さない（出しても「この方」は法人なので押せなかった）。X の側は今までどおり */
    @Test void aFormerDriverOfCompanyXComingAloneIsNotOfferedTheCompanyAndXIsUntouched() throws Exception {
        long x=company("合成運送株式会社");long driver=contact(x,"000-0000-0077");contactDocument(x,driver,"3".repeat(64));
        Visit v=openVisit(0,0);
        // 個人の回填に会社の担当者の電話を出さない（従来どおり）
        assertThat(display(v).path("partySelection").path("returningPerson").isMissingNode()).isTrue();
        assertThat(new CounterIdentityService(jdbc).returningProfile(IdDocumentOcrJsonProbe.of(OCR),null,null,false)).isEmpty();
        resolve(v).andExpect(status().isOk());
        var identity=json.readTree(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,v.id));
        assertThat(identity.path("candidates")).extracting(JsonNode::asLong).doesNotContain(x);
        assertThat(identity.path("operatorChoiceCandidateIds")).extracting(JsonNode::asLong).doesNotContain(x);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,v.id)).isNotEqualTo(x);
        // X の主档・担当者は動かない。X の受付では今までどおりこの運転手に当たる
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,x)).isEqualTo("合成運送株式会社");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_contacts WHERE customer_id=?",Integer.class,x)).isEqualTo(1);
        assertThat(new CounterIdentityService(jdbc).companyContact(IdDocumentOcrJsonProbe.of(OCR),x)).map(CounterIdentityService.CompanyContact::id).contains(driver);
    }

    /** 車号の補助（Codex #931 P2）: 控えの無い元の個人客 A は車号＋氏名＋住所で電話を回填する。同じ人の控えが会社の担当者の行に在っても、それで補助を止めない */
    @Test void plateAssistStillPrefillsAnIndividualWhoseOnlyDocumentIsUnderACompany() throws Exception {
        long a=customers.create(CustomerDTO.builder().name("合成 太郎").address("架空県一丁目").plateNo("9639").phone("000-0000-0055").customerKind("INDIVIDUAL").build()).getId();
        long firm=company("合成商事株式会社");long driver=contact(firm,"000-0000-0077");contactDocument(firm,driver,"2".repeat(64));
        var assisted=new CounterIdentityService(jdbc).plateAssistProfile(IdDocumentOcrJsonProbe.of(OCR),"9639");
        assertThat(assisted).map(CounterIdentityService.ReturningProfile::customerId).contains(a);
        Visit v=openVisit(0,0);
        var returning=display(v).path("partySelection").path("returningPerson");
        assertThat(returning.path("customerId").asLong()).isEqualTo(a);
        assertThat(returning.path("source").asText()).isEqualTo("PLATE_ASSIST");
        assertThat(returning.path("phone").asText()).isEqualTo("000-0000-0055");
    }

    /** 署名後の「どなたですか」: 個人 2 人で決まらないとき、同じ証件を控えた会社は候補に並べない */
    @Test void theWhoIsThisChoiceAfterSigningNeverListsACompany() throws Exception {
        long firm=company("合成商事株式会社");long driver=contact(firm,"000-0000-0077");contactDocument(firm,driver,"2".repeat(64));
        Visit v=visit();
        resolve(v).andExpect(status().isOk()).andExpect(jsonPath("$.state").value("VISIT_PENDING"));
        var identity=json.readTree(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,v.id));
        assertThat(identity.path("candidates")).extracting(JsonNode::asLong).containsExactlyInAnyOrder(v.first,v.second);
        assertThat(contextCandidates(v)).containsExactlyInAnyOrder(v.first,v.second);
    }

    /** 直す前に保存された受付（候補に会社が入っている）でも、PC の「どなたですか」には会社を並べない */
    @Test void aPendingVisitSavedBeforeTheFixStillDoesNotShowTheCompanyAsACandidate() throws Exception {
        long firm=company("合成商事株式会社");
        Visit v=visit();resolve(v);
        var identity=(ObjectNode)json.readTree(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,v.id));
        ((com.fasterxml.jackson.databind.node.ArrayNode)identity.withArray("candidates")).add(firm);
        jdbc.update("UPDATE counter_sessions SET identity_resolution=? WHERE id=?",identity.toString(),v.id);
        assertThat(contextCandidates(v)).containsExactlyInAnyOrder(v.first,v.second);
    }

    // ───────────── 小道具 ─────────────

    private Visit visit() throws Exception {
        long first=customers.create(CustomerDTO.builder().name("合成 太郎").address("一人目の住所").plateNo("9639").customerKind("INDIVIDUAL").build()).getId();
        long second=customers.create(CustomerDTO.builder().name("合成 太郎").address("二人目の住所").plateNo("7777").phone("000-0000-0099").customerKind("INDIVIDUAL").build()).getId();
        document(first,"0".repeat(64));document(second,"1".repeat(64));
        return openVisit(first,second);
    }
    /** 控えは呼び出し側が先に入れておく。first/second は記録用（0 なら居ない） */
    private Visit openVisit(long first,long second) throws Exception {
        UUID shift=UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)",shift);
        var issued=devices.issue("先署名試験","PRIMARY","検証");UUID device=issued.device().id();
        jdbc.update("UPDATE counter_devices SET last_seen_at=?,shift_id=? WHERE id=?",java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")),shift,device);
        UUID id=sessions.request(device,1L,"合成担当",TAB,"9639",null,null,"{\"mode\":\"PURCHASE\",\"total\":1000,\"items\":[{\"productName\":\"合成鉄\",\"unitPrice\":100}]}",null);
        sessions.claimPending(device);
        long intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?,'123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP) RETURNING id",Long.class,SHA,new byte[]{1},OCR);
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?",intake,id);
        var declared=json.readTree("{\"name\":\"合成 太郎\",\"address\":\"今回の申告住所\",\"phone\":\"000-0000-0011\"}");
        sessions.markStep(id,device,"PROFILE",json.writeValueAsString(Map.of("declared",declared)));
        registration.select(id,device,new CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        registration.confirm(id,device,declared);
        return new Visit(id,device,intake,first,second,declared,issued.plainCode());
    }
    /** 個人の A（控えあり）＋ 新しい会社とその担当者（同じ人の控え）。{A, 会社, 担当者} */
    private long[] personWhoIsAlsoADriver() {
        long a=customers.create(CustomerDTO.builder().name("合成 太郎").address("Aの住所").plateNo("9639").phone("000-0000-0055").customerKind("INDIVIDUAL").build()).getId();
        document(a,"0".repeat(64));
        long firm=company("合成商事株式会社");long driver=contact(firm,"000-0000-0077");contactDocument(firm,driver,"2".repeat(64));
        return new long[]{a,firm,driver};
    }
    private long company(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name,customer_kind,phone) VALUES (?,'CORPORATE','000-0000-9999') RETURNING id",Long.class,name);
    }
    private long contact(long company,String phone) {
        return jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,phone,created_at,updated_at) VALUES (?,'合成 太郎',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id",Long.class,company,phone);
    }
    private void contactDocument(long company,long contact,String sha) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,?,'FRONT','image/png',1,?,?,'COUNTER','DONE','合成 太郎','架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP)",company,contact,sha,new byte[]{1});
    }
    private List<Long> contextCandidates(Visit v) throws Exception {
        var context=json.readTree(mvc.perform(get(route(v)).header("Authorization",token("OPERATOR")).param("pcTabKey",TAB))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        var ids=new java.util.ArrayList<Long>();
        context.path("candidates").forEach(c->ids.add(c.path("customerId").asLong()));
        return ids;
    }
    /** 本番と同じ読み方（受付の OCR JSON → 照合の材料） */
    private static final class IdDocumentOcrJsonProbe {
        static com.scrapmetalrecycling.util.CounterDocumentMatch.Probe of(String ocr) {return com.scrapmetalrecycling.util.IdDocumentOcrJson.probe(ocr,null);}
    }
    private void document(long customer,String sha) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,id_name,id_address,id_birth_date,doc_no,doc_type,created_at) VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE','合成 太郎','架空県一丁目','1990-01-02','123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP)",customer,sha,new byte[]{1});
    }
    private ResultActions resolve(Visit v) throws Exception {
        ObjectNode body=json.createObjectNode().put("sessionId",v.id.toString()).put("intakeId",v.intake).put("intakeSha256",SHA).put("currentVisitOnly",true);
        body.set("declared",v.declared);
        return mvc.perform(post("/counter-agent/registration/resolve-document").header("X-Counter-Key",v.key).contentType("application/json").content(body.toString()));
    }
    private void signAndCollect(Visit v) throws Exception {
        String envelope=json.writeValueAsString(Map.of("declared",v.declared));
        sessions.markStep(v.id,v.device,"SIGNATURE",envelope);
        mvc.perform(post("/counter-agent/signature").header("X-Counter-Key",v.key).contentType("application/json")
            .content(signature(v,display(v).toString()).toString())).andExpect(status().isNoContent());
        sessions.markStep(v.id,v.device,"DETAILS",envelope);sessions.confirm(v.id,v.device,envelope,"DETAILS");sessions.collect(v.id);
    }
    private ObjectNode signature(Visit v,String display) throws Exception {
        var image=new java.awt.image.BufferedImage(8,8,java.awt.image.BufferedImage.TYPE_INT_ARGB);
        var ink=image.createGraphics();ink.setColor(java.awt.Color.BLACK);ink.drawLine(1,1,6,6);ink.dispose();
        var bytes=new java.io.ByteArrayOutputStream();javax.imageio.ImageIO.write(image,"png",bytes);
        return json.createObjectNode().put("sessionId",v.id.toString()).put("imagePngBase64",java.util.Base64.getEncoder().encodeToString(bytes.toByteArray()))
            .put("strokeJson","[[{\"x\":1,\"y\":1},{\"x\":6,\"y\":6}]]").put("imageWidth",8).put("imageHeight",8)
            .put("pointCount",2).put("strokeCount",1).put("durationMs",10).put("inputKind","TOUCH").put("displayJson",display).put("consentVersion","sign-first-v1");
    }
    private String route(Visit v) {return "/counter/sessions/"+v.id+"/identity";}
    private String token(String role) {return "Bearer "+auth.getJwtUtil().generateToken(1L,"合成担当",role,epochs.currentFresh());}
    private long operator(String name,String role) {
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) VALUES (?,?,?,true) RETURNING id",Long.class,
            name,"q2-"+java.util.UUID.randomUUID().toString().substring(0,8),role);
    }
    private String tokenFor(long operatorId,String role) {return "Bearer "+auth.getJwtUtil().generateToken(operatorId,"交代",role,epochs.currentFresh());}
    private ResultActions decideAs(Visit v,String token,String tab,String choice,Long customerId) throws Exception {
        var context=json.readTree(mvc.perform(get(route(v)).header("Authorization",token).param("pcTabKey",tab))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        var body=json.createObjectNode().put("pcTabKey",tab).put("version",context.path("version").asText()).put("choice",choice);
        if(customerId!=null) body.put("customerId",customerId);
        return mvc.perform(post(route(v)).header("Authorization",token).contentType("application/json").content(body.toString()));
    }
    private ObjectNode decideBody(Visit v,String choice,Long customerId) throws Exception {
        var context=json.readTree(mvc.perform(get(route(v)).header("Authorization",token("OPERATOR")).param("pcTabKey",TAB))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        var body=json.createObjectNode().put("pcTabKey",TAB).put("version",context.path("version").asText()).put("choice",choice);
        if(customerId!=null) body.put("customerId",customerId);
        return body;
    }
    private ResultActions decide(Visit v,String choice,Long customerId) throws Exception {
        return mvc.perform(post(route(v)).header("Authorization",token("OPERATOR")).contentType("application/json").content(decideBody(v,choice,customerId).toString()));
    }
    private ResultActions save(Visit v,long customer) throws Exception {
        var request=CreateSlipRequest.builder().customerId(customer).customerName("合成 太郎").counterPcTabKey(TAB).plateNo("9639")
            .operatorName("合成担当").counterSessionId(v.id).slipType("PURCHASE").paymentMethod("CASH").skipNotification(true)
            .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder().productName("合成鉄").grossWeight(BigDecimal.TEN)
                .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO).weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("100")).build())).build();
        return mvc.perform(post("/slips").header("Authorization",token("OPERATOR")).contentType("application/json").content(json.writeValueAsString(request)));
    }
    private JsonNode display(Visit v) throws Exception {return json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,v.id));}
    private Map<String,Object> demographics(long customer) {return jdbc.queryForMap("SELECT name,address,birth_date,phone,plate_no,customer_kind FROM customers WHERE id=?",customer);}
}
