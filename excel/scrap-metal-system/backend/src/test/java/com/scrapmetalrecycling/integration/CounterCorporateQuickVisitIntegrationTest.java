package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import javax.sql.DataSource;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** V131候補・実PostgreSQL。受付の法定時刻と保存資格を替え玉ではなくDBで検査する。 */
@Testcontainers(disabledWithoutDocker=true)
class CounterCorporateQuickVisitIntegrationTest {
    @Container static final PostgreSQLContainer<?> POSTGRES=SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("quick_visit_test").withUsername("test").withPassword("test");
    static JdbcTemplate jdbc; static DataSource ds; static UUID shift,old;
    final ZoneId JST=ZoneId.of("Asia/Tokyo");
    UUID device; Long company,product; CounterSessionService sessions; TransactionTemplate tx;
    @BeforeAll static void upgrade() {
        ds=new SimpleDriverDataSource(new org.postgresql.Driver(),POSTGRES.getJdbcUrl(),POSTGRES.getUsername(),POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").target("128").load().migrate();
        jdbc=new JdbcTemplate(ds); UUID device=UUID.randomUUID(); old=UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'試験旧端末','PRIMARY',?, ?, ?,'ACTIVE',?,'試験')",device,"s".repeat(32),"h".repeat(64),"x".repeat(64),LocalDateTime.now());
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,plate_no,step,status,created_at,updated_at,expires_at) VALUES (?,?,1,'試験','1234','PROFILE','CANCELLED',?,?,?)",old,device,LocalDateTime.now(),LocalDateTime.now(),LocalDateTime.now().plusHours(1));
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        shift=UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'TEST','123456','試験',1,?)",shift,LocalDateTime.now());
    }
    @BeforeEach void fixture() {
        tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
        device=UUID.randomUUID();LocalDateTime now=LocalDateTime.now(JST);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) VALUES (?,'試験端末','PRIMARY',?,?,?,'ACTIVE',?,'試験',?,?)",device,"s".repeat(32),"h".repeat(64),UUID.randomUUID().toString().replace("-","")+"a".repeat(32),now,now,shift);
        company=jdbc.queryForObject("INSERT INTO customers(name,customer_kind,plate_no) VALUES ('試験株式会社','CORPORATE','9999') RETURNING id",Long.class);
        product=jdbc.queryForObject("INSERT INTO products(name,category,unit_price) VALUES ('試験鉄','鉄類',100) ON CONFLICT(name) DO UPDATE SET category=EXCLUDED.category RETURNING id",Long.class);
        sessions=new CounterSessionService(jdbc,new CorporateContactRecorder(jdbc),new CounterIdentityBinder(jdbc,new CounterIdentityService(jdbc)),10,40);
    }
    UUID quick(Long amount,UUID previous) {
        return tx.execute(t->sessions.request(device,1L,"試験操作員","tab","1234",company,null,
                "{\"name\":\"旧客\",\"contact\":{\"id\":9},\"plateNo\":\"1234\",\"items\":[{\"productName\":\"試験鉄\",\"amount\":9999}],\"detailsRev\":\"r1\",\"detailsTotalYen\":9999}","old",
                "CORPORATE_QUICK",null,List.of(new CounterQuickVisitService.AssessmentLine(product,amount)),previous));
    }
    void signature(UUID session) {
        // この試験は署名の画素検査とは独立。受付の署名行と法定時刻の関係を検査する。
        jdbc.update("INSERT INTO counter_signatures(id,session_id,stroke_json,image_png,image_width,image_height,point_count,stroke_count,duration_ms,has_pressure,input_kind,device_id,captured_at,created_at) VALUES (?,?,'[[1]]',?,700,240,1,1,1,false,'TOUCH',?,?,?)",UUID.randomUUID(),session,new byte[]{1},device,LocalDateTime.now(JST),LocalDateTime.now(JST));
    }
    @Test void upgradeDefaultsHistoricalRowsToStandardAndRejectsUnknownMode() {
        assertThat(jdbc.queryForObject("SELECT reception_mode FROM counter_sessions WHERE id=?",String.class,old)).isEqualTo("STANDARD");
        assertThatThrownBy(()->jdbc.update("UPDATE counter_sessions SET reception_mode='UNKNOWN' WHERE id=?",old)).hasMessageContaining("ck_counter_reception_mode");
    }
    @Test void nonApplicableQuickStartsOnSignatureAndNeverCreatesIdentityTimestampsOrDriver() {
        UUID id=quick(9999L,null);var claimed=sessions.claimPending(device).orElseThrow();
        assertThat(claimed.id()).isEqualTo(id);assertThat(claimed.step()).isEqualTo("SIGNATURE");
        assertThat(claimed.receptionMode()).isEqualTo("CORPORATE_QUICK");
        assertThat(claimed.displayJson()).doesNotContain("旧客","contact").contains("\"plateNo\":\"1234\"");
        assertThat(sessions.find(id).orElseThrow().plateNo()).isEqualTo("1234");
        var row=jdbc.queryForMap("SELECT identity_confirmed_at,profile_confirmed_at,intake_id FROM counter_sessions WHERE id=?",id);
        assertThat(row.values()).allMatch(Objects::isNull);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_contacts WHERE customer_id=?",Integer.class,company)).isZero();
    }
    @Test void applicableOrMissingItemsCannotPretendExemption() {
        assertThatThrownBy(()->quick(10000L,null)).hasMessageContaining("本人確認の対象");
        assertThatThrownBy(()->tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{}","v","CORPORATE_QUICK",null,null,null)))
                .hasMessageContaining("明細が未確定");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_sessions WHERE device_id=?",Integer.class,device)).isZero();
    }
    @Test void personalEndpointsAndProfileStepsFailBeforeWrites() {
        UUID id=quick(9999L,null);sessions.claimPending(device);
        assertThatThrownBy(()->sessions.liveContext(id,device)).hasMessageContaining("個人情報");
        assertThatThrownBy(()->sessions.saveDeclared(id,device,"{\"name\":\"wrong\"}")).hasMessageContaining("個人情報");
        assertThatThrownBy(()->sessions.markStep(id,device,"PROFILE",null)).hasMessageContaining("本人情報");
        assertThatThrownBy(()->new CounterPartyRegistrationService(jdbc).state(id,device)).hasMessageContaining("本人情報");
        assertThatThrownBy(()->sessions.markStep(id,device,"DETAILS",null)).hasMessageContaining("署名がまだ");
    }
    @Test void signatureSetsOnlyRealSignedTimeAndDetailsMustMatchViewedRevision() {
        UUID id=quick(9999L,null);sessions.claimPending(device);signature(id);
        tx.executeWithoutResult(t->sessions.markStep(id,device,"DETAILS",null));
        var row=jdbc.queryForMap("SELECT identity_confirmed_at,profile_confirmed_at,signed_at FROM counter_sessions WHERE id=?",id);
        assertThat(row.get("signed_at")).isNotNull();assertThat(row.get("profile_confirmed_at")).isNull();assertThat(row.get("identity_confirmed_at")).isNull();
        tx.executeWithoutResult(t->sessions.updateDisplay(id,"{\"plateNo\":\"1234\",\"items\":[{\"productName\":\"試験鉄\",\"amount\":9999}],\"detailsRev\":\"r1\",\"detailsTotalYen\":9999}",List.of(new CounterQuickVisitService.AssessmentLine(product,9999L))));
        assertThatThrownBy(()->tx.executeWithoutResult(t->sessions.confirm(id,device,"{\"detailsConfirmed\":false,\"details\":{\"rev\":\"r1\",\"total\":9999}}","DETAILS"))).hasMessageContaining("明細確認");
        assertThatThrownBy(()->tx.executeWithoutResult(t->sessions.confirm(id,device,"{\"detailsConfirmed\":true,\"details\":{\"rev\":\"old\",\"total\":9999}}","DETAILS"))).hasMessageContaining("明細が更新");
        tx.executeWithoutResult(t->sessions.confirm(id,device,"{\"name\":\"fake\",\"detailsConfirmed\":true,\"details\":{\"rev\":\"r1\",\"total\":9999}}","DETAILS"));
        var done=sessions.find(id).orElseThrow();assertThat(done.detailsConfirmedAt()).isNotNull();
        assertThat(done.submittedJson()).doesNotContain("fake","name");assertThat(done.profileConfirmedAt()).isNull();
    }
    @Test void unsignedStandardReplacementIsAtomicAndSignedCannotBeReplaced() {
        UUID oldSession=tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{\"partyKind\":\"CORPORATE\"}","v"));
        UUID replacement=quick(9999L,oldSession);
        assertThat(replacement).isNotEqualTo(oldSession);
        assertThat(sessions.find(oldSession).orElseThrow().status()).isEqualTo("CANCELLED");
        assertThat(sessions.find(replacement).orElseThrow().step()).isEqualTo("SIGNATURE");
    }
    @Test void signatureArrivalPreventsReplacementWithoutCancellingReceipt() {
        UUID oldSession=tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{\"partyKind\":\"CORPORATE\"}","v"));
        sessions.claimPending(device); signature(oldSession);
        assertThatThrownBy(()->quick(9999L,oldSession)).hasMessageContaining("署名済み");
        assertThat(sessions.find(oldSession).orElseThrow().status()).isEqualTo("IN_PROGRESS");
    }
    /* ── 大王 2026-12-21「换客人不用取消重来」: 署名の前なら通常の受付どうしも、取り消さずに別の客へ渡し替えられる ── */
    UUID standard(Long customer,UUID previous,String tab,UUID on) {
        return tx.execute(t->sessions.request(on,1L,"試験",tab,"1234",customer,null,"{\"name\":\"渡し替え\"}","v",
                "STANDARD",null,null,previous));
    }
    Long person(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name,customer_kind,plate_no) VALUES (?,'INDIVIDUAL','8888') RETURNING id",Long.class,name);
    }
    @Test void unsignedReceptionSwitchesToAnotherCustomerInOneStepAndDropsThePreviousDeclaration() {
        UUID first=standard(person("前の人"),null,"tab",device);sessions.claimPending(device);
        jdbc.update("UPDATE counter_sessions SET submitted_json='{\"name\":\"前の人\"}' WHERE id=?",first);
        Long next=person("次の人");
        UUID second=standard(next,first,"tab",device);
        var closed=jdbc.queryForMap("SELECT status,cancel_reason,submitted_json FROM counter_sessions WHERE id=?",first);
        assertThat(closed).containsEntry("status","CANCELLED").containsEntry("cancel_reason","REPLACED_BY_PC").containsEntry("submitted_json",null);
        assertThat(sessions.outcomeOf(first,device)).as("客に「取り消されました」と言わない").contains("REPLACED");
        var claimed=sessions.claimPending(device).orElseThrow();
        assertThat(claimed.id()).isEqualTo(second);assertThat(claimed.step()).as("最初の頁から").isEqualTo("PROFILE");
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,second)).isEqualTo(next);
    }
    @Test void switchingCustomersIsRefusedOnceASignatureOrCollectionExists() {
        UUID first=standard(person("署名した人"),null,"tab",device);sessions.claimPending(device);signature(first);
        assertThatThrownBy(()->standard(person("別人"),first,"tab",device)).hasMessageContaining("署名済み");
        assertThat(sessions.find(first).orElseThrow().status()).isEqualTo("IN_PROGRESS");
        jdbc.update("DELETE FROM counter_signatures WHERE session_id=?",first);
        jdbc.update("UPDATE counter_sessions SET collected_at=? WHERE id=?",LocalDateTime.now(JST),first);
        assertThatThrownBy(()->standard(person("別人二"),first,"tab",device)).hasMessageContaining("署名済み");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_sessions WHERE device_id=?",Integer.class,device)).isEqualTo(1);
    }
    @Test void switchingCustomersNeverTouchesAnotherTabOrAnotherIpad() {
        UUID first=standard(person("隣のタブの人"),null,"tab",device);
        assertThatThrownBy(()->standard(person("別人"),first,"other-tab",device)).hasMessageContaining("別の受付");
        UUID here=device; fixture();
        assertThatThrownBy(()->standard(person("別の端末の人"),first,"tab",device)).hasMessageContaining("別の受付");
        assertThat(sessions.find(first).orElseThrow().status()).isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_sessions WHERE device_id IN (?,?)",Integer.class,here,device)).isEqualTo(1);
    }
    @Test void failedSwitchLeavesThePreviousReceptionAlive() {
        // 中断した受付を渡し替えようとしたら、iPad は隣のタブの客が使っていた —— 畳んだことも一緒に巻き戻る
        UUID first=standard(person("中断した人"),null,"tab",device);sessions.claimPending(device);
        jdbc.update("UPDATE counter_sessions SET status='SUSPENDED' WHERE id=?",first);
        UUID neighbor=standard(person("隣の客"),null,"other-tab",device);
        assertThatThrownBy(()->standard(person("別人"),first,"tab",device)).hasMessageContaining("接客中");
        assertThat(sessions.find(first).orElseThrow().status()).isEqualTo("SUSPENDED");
        assertThat(jdbc.queryForObject("SELECT cancel_reason FROM counter_sessions WHERE id=?",String.class,first)).isNull();
        assertThat(sessions.find(neighbor).orElseThrow().status()).isEqualTo("PENDING");
    }
    @Test void receptionBoundToASlipSwitchesOnlyForThatSameSlip() {
        long slip=ordinarySlip(); Long next=person("次の人");
        long other=jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_amount,tax_amount,slip_type,status,payment_method) "
                + "SELECT slip_no+500000,transaction_date,customer_id,customer_name,plate_no,operator_name,total_amount,tax_amount,slip_type,status,payment_method FROM slips WHERE id=? RETURNING id",Long.class,slip);
        UUID first=standard(person("前の人"),null,"tab",device);
        jdbc.update("UPDATE counter_sessions SET slip_id=? WHERE id=?",slip,first);
        for (Long wrong : new Long[]{null,other})
            assertThatThrownBy(()->tx.execute(t->sessions.request(device,1L,"試験","tab","1234",next,wrong,"{}","v","STANDARD",null,null,first)))
                    .as("伝票 %s では切り替えない",wrong).hasMessageContaining("別の受付");
        assertThat(sessions.find(first).orElseThrow().status()).isEqualTo("PENDING");
        UUID second=tx.execute(t->sessions.request(device,1L,"試験","tab","1234",next,slip,"{}","v","STANDARD",null,null,first));
        assertThat(sessions.find(first).orElseThrow().status()).isEqualTo("CANCELLED");
        assertThat(sessions.find(second).orElseThrow().status()).isEqualTo("PENDING");
    }
    @Test void saleReceptionIsNeverSwitched() {
        UUID sale=tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{\"mode\":\"SALE\"}","v"));
        assertThatThrownBy(()->standard(person("買取の人"),sale,"tab",device)).hasMessageContaining("別の受付");
        UUID other=sale;
        assertThatThrownBy(()->tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{\"mode\":\"SALE\"}","v","STANDARD",null,null,other)))
                .hasMessageContaining("販売");
        assertThat(sessions.find(sale).orElseThrow().status()).isIn("PENDING","IN_PROGRESS");
    }
    @Test void sameVisitPaperVerificationFreezesLedgerAndSurvivesSessionCleanup() {
        var visit=new CounterQuickVisitService(jdbc);var now=LocalDateTime.now(JST);
        var paper=new CounterQuickVisitService.Evidence("PAPER_RECORD_REF",null,null,"試験保管庫","TEST-001",true);
        var companyFact=new CounterQuickVisitService.Fact("試験株式会社","試験会社住所","PAPER_RECORD","CONFIRMED",now,"試験確認者",null,false,paper);
        var recipientFact=new CounterQuickVisitService.Fact("試験来店者","試験本人住所","PAPER_RECORD","CONFIRMED",now,"試験確認者",null,false,paper);
        UUID verification=tx.execute(t->visit.record(new CounterQuickVisitService.VerificationRequest(company,"tab","1234",companyFact,recipientFact),new CurrentActor(1L,null,"試験記録者",null,Set.of())));
        UUID id=tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{}","v","CORPORATE_QUICK",verification,List.of(new CounterQuickVisitService.AssessmentLine(product,10000L)),null));
        long slip=jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_amount,tax_amount,slip_type,status,payment_method) VALUES (?, ?,?,'試験株式会社','1234','試験',10000,909,'PURCHASE','SAVED','CASH') RETURNING id",Long.class,90000L+company,now,company);
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_name,category,net_weight,unit_price,amount) VALUES (?,1,'試験鉄','鉄類',100,100,10000)",slip);
        tx.executeWithoutResult(t->visit.snapshot(id,slip,false));
        String frozen=jdbc.queryForObject("SELECT snapshot_json::text FROM slip_visit_verifications WHERE slip_id=?",String.class,slip);
        assertThat(frozen).contains("試験会社住所","試験来店者","TEST-001");
        new SlipLegalLedgerService(jdbc).upsertFor(slip,SlipLegalLedgerService.Origin.WEB);
        var ledger=jdbc.queryForMap("SELECT counterparty_name,counterparty_address,antique_check_method,id_front_intake_id,counterparty_occupation FROM slip_legal_ledger WHERE slip_id=?",slip);
        assertThat(ledger.get("counterparty_name")).isEqualTo("試験株式会社");
        assertThat(ledger.get("counterparty_address")).isEqualTo("試験会社住所");
        assertThat(ledger.get("antique_check_method")).isEqualTo("PC_VISIT_VERIFIED");
        assertThat(ledger.get("id_front_intake_id")).isNull();assertThat(ledger.get("counterparty_occupation")).isNull();
        tx.executeWithoutResult(t->visit.snapshot(id,slip,false));
        assertThat(jdbc.queryForObject("SELECT snapshot_json::text FROM slip_visit_verifications WHERE slip_id=?",String.class,slip)).isEqualTo(frozen);
        var criteria=new LegalLedgerPdfService.Criteria(null,null,Math.toIntExact(90000L+company),null,null,null,null);
        var export=new LegalLedgerExportService(jdbc);
        assertThat(new String(export.csv(criteria),java.nio.charset.StandardCharsets.UTF_8)).contains("対象・確認済");
        // 短期受付の削除後も、実在する当日確認snapshotだけで出力判定を維持する。
        jdbc.update("DELETE FROM counter_sessions WHERE id=?",id);
        assertThat(new String(export.csv(criteria),java.nio.charset.StandardCharsets.UTF_8)).contains("対象・確認済");
        tx.executeWithoutResult(t->{
            // 旧台帳のPC確認ラベルだけが残っても、実際の確認根拠が欠ければ昇格しない。
            jdbc.update("UPDATE slip_visit_verifications SET snapshot_json=jsonb_set(snapshot_json,'{facts,recipient,outcome}','\"MISSING\"') WHERE slip_id=?",slip);
            assertThat(new String(export.csv(criteria),java.nio.charset.StandardCharsets.UTF_8))
                    .contains("対象・要対応").doesNotContain("対象・確認済");
            t.setRollbackOnly();
        });
        var item=new com.scrapmetalrecycling.entity.SlipItem();item.setProductName("試験鉄");item.setCategory("鉄類");
        visit.requireSaved(id,company,"1234","PURCHASE",List.of(item),10000);
        assertThat(jdbc.queryForObject("SELECT snapshot_json::text FROM slip_visit_verifications WHERE slip_id=?",String.class,slip)).isEqualTo(frozen);
    }
    @Test void replacementRequiresExplicitConfirmationAndAppendsPreviousEvidence() {
        var visit=new CounterQuickVisitService(jdbc); UUID first=quick(9999L,null);
        long slip=jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_amount,tax_amount,slip_type,status,payment_method) VALUES (?, ?,?,'試験株式会社','1234','試験',9999,909,'PURCHASE','SAVED','CASH') RETURNING id",Long.class,100000L+company,LocalDateTime.now(JST),company);
        tx.executeWithoutResult(t->visit.snapshot(first,slip,false));
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?",first);
        UUID next=quick(9999L,null);
        assertThatThrownBy(()->tx.executeWithoutResult(t->visit.snapshot(next,slip,false)))
                .isInstanceOf(CounterQuickVisitService.VisitVerificationReplacementRequiredException.class).hasMessageContaining("明示確認");
        assertThat(jdbc.queryForObject("SELECT session_id FROM slip_visit_verifications WHERE slip_id=?",UUID.class,slip)).isEqualTo(first);
        tx.executeWithoutResult(t->visit.snapshot(next,slip,true,new CurrentActor(1L,null,"試験差替者",null,Set.of())));
        assertThat(jdbc.queryForObject("SELECT recorded_by_name FROM slip_visit_verification_audit WHERE slip_id=?",String.class,slip)).isEqualTo("試験差替者");
        assertThat(jdbc.queryForObject("SELECT previous_session_id FROM slip_visit_verification_audit WHERE slip_id=?",UUID.class,slip)).isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT session_id FROM slip_visit_verifications WHERE slip_id=?",UUID.class,slip)).isEqualTo(next);
    }

    UUID verification() {
        var now=LocalDateTime.now(JST);
        var paper=new CounterQuickVisitService.Evidence("PAPER_RECORD_REF",null,null,"試験棚","試験記録",true);
        var companyFact=new CounterQuickVisitService.Fact("試験株式会社","試験会社住所","PAPER_RECORD","CONFIRMED",now,"試験確認者",null,false,paper);
        var recipientFact=new CounterQuickVisitService.Fact("試験受領者","試験本人住所","PAPER_RECORD","CONFIRMED",now,"試験確認者",null,false,paper);
        return tx.execute(t->new CounterQuickVisitService(jdbc).record(new CounterQuickVisitService.VerificationRequest(company,"tab","1234",companyFact,recipientFact),new CurrentActor(1L,null,"試験記録者",null,Set.of())));
    }
    @Test void sameDayVerificationCannotBeUsedForAnotherVisitAndFailedRequestKeepsOldReceipt() {
        UUID proof=verification();
        UUID first=tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{}","v","CORPORATE_QUICK",proof,List.of(new CounterQuickVisitService.AssessmentLine(product,10000L)),null));
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?",first);
        UUID ordinary=tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{}","v"));
        assertThatThrownBy(()->tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{}","v","CORPORATE_QUICK",proof,List.of(new CounterQuickVisitService.AssessmentLine(product,10000L)),ordinary)))
                .hasMessageContaining("別の受付に使用済み");
        assertThat(sessions.find(ordinary).orElseThrow().status()).isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("SELECT claimed_session_id FROM counter_visit_verifications WHERE id=?",UUID.class,proof)).isEqualTo(first);
        new CounterQuickVisitService(jdbc).requireClaim(proof,first);
        assertThatThrownBy(()->new CounterQuickVisitService(jdbc).requireClaim(proof,ordinary)).hasMessageContaining("本次核验");
    }
    @Test void schemaMirrorCanRunTwiceWithoutChangingVerificationOrClaim() throws Exception {
        UUID proof=verification();
        UUID receipt=tx.execute(t->sessions.request(device,1L,"試験","tab","1234",company,null,"{}","v","CORPORATE_QUICK",proof,List.of(new CounterQuickVisitService.AssessmentLine(product,10000L)),null));
        String facts=jdbc.queryForObject("SELECT facts_json::text FROM counter_visit_verifications WHERE id=?",String.class,proof);
        int records=jdbc.queryForObject("SELECT count(*) FROM counter_visit_verifications",Integer.class);
        String schema;
        try(var input=getClass().getResourceAsStream("/schema.sql")) {
            assertThat(input).isNotNull();
            schema=new String(input.readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
        }
        int start=schema.indexOf("CREATE TABLE IF NOT EXISTS counter_visit_verifications (");
        assertThat(start).as("schema mirror の核验テーブルDDL起点が在る").isGreaterThanOrEqualTo(0);
        int end=schema.indexOf("-- V60: THREE-ACCOUNT",start);
        assertThat(end).as("schema mirror のDDL終端が起点より後に在る").isGreaterThan(start);
        String mirror=schema.substring(start,end);
        // 移行済みDBへのミラー再適用。DOブロックも含めPostgreSQL自身に解釈させる。
        jdbc.execute(mirror);
        jdbc.execute(mirror);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_visit_verifications",Integer.class)).isEqualTo(records);
        assertThat(jdbc.queryForObject("SELECT facts_json::text FROM counter_visit_verifications WHERE id=?",String.class,proof)).isEqualTo(facts);
        assertThat(jdbc.queryForObject("SELECT claimed_session_id FROM counter_visit_verifications WHERE id=?",UUID.class,proof)).isEqualTo(receipt);
        assertThat(jdbc.queryForObject("SELECT reception_mode FROM counter_sessions WHERE id=?",String.class,receipt)).isEqualTo("CORPORATE_QUICK");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM pg_constraint WHERE conrelid='counter_sessions'::regclass AND conname='ck_counter_reception_mode'",Integer.class)).isEqualTo(1);
    }

    @Test void concurrentClaimsHaveExactlyOneWinnerAndSameSessionCanRecover() throws Exception {
        UUID proof=verification(),a=UUID.randomUUID(),b=UUID.randomUUID();
        var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
        var start=new java.util.concurrent.CountDownLatch(1);
        try {
            java.util.function.Function<UUID,java.util.concurrent.Callable<Boolean>> contender=id->()->{
                start.await();
                try {tx.executeWithoutResult(t->new CounterQuickVisitService(jdbc).claim(proof,id));return true;}
                catch(IllegalStateException ex){return false;}
            };
            var first=pool.submit(contender.apply(a));var second=pool.submit(contender.apply(b));start.countDown();
            assertThat(List.of(first.get(10,java.util.concurrent.TimeUnit.SECONDS),second.get(10,java.util.concurrent.TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(true,false);
            UUID winner=jdbc.queryForObject("SELECT claimed_session_id FROM counter_visit_verifications WHERE id=?",UUID.class,proof);
            tx.executeWithoutResult(t->new CounterQuickVisitService(jdbc).claim(proof,winner));
            new CounterQuickVisitService(jdbc).requireClaim(proof,winner);
            assertThat(winner).isIn(a,b);
        } finally {start.countDown();pool.shutdownNow();}
    }

    long ordinarySlip() {
        long slip=jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_amount,tax_amount,slip_type,status,payment_method) VALUES (?, ?,?,'試験株式会社','1234','試験',9999,909,'PURCHASE','SAVED','CASH') RETURNING id",Long.class,110000L+company,LocalDateTime.now(JST),company);
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_name,category,net_weight,unit_price,amount) VALUES (?,1,'試験鉄','鉄類',100,100,9999)",slip);return slip;
    }
    UUID collectedQuick() {
        UUID id=quick(9999L,null);sessions.claimPending(device);signature(id);
        tx.executeWithoutResult(t->sessions.markStep(id,device,"DETAILS",null));
        tx.executeWithoutResult(t->sessions.collect(id));return id;
    }
    @Test void firstAttachCommitIsVisibleToCompetingUpdateBeforeObjectItemChange() throws Exception {
        UUID receipt=collectedQuick();long slipId=ordinarySlip();
        var attached=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);var updating=new java.util.concurrent.CountDownLatch(1);
        var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var attaching=pool.submit(()->tx.executeWithoutResult(t->{sessions.attachSlip(receipt,slipId);attached.countDown();await(release);}));
            assertThat(attached.await(5,java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            var changing=pool.submit(()->tx.executeWithoutResult(t->{
                updating.countDown();jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE",slipId);
                // SlipService.updateの共同行ロック後、実際のassertQuickVisitを呼ぶ。要求に受付IDが無くても新しい結び付けを引く。
                var service=org.mockito.Mockito.mock(SlipService.class,org.mockito.Mockito.CALLS_REAL_METHODS);
                org.springframework.test.util.ReflectionTestUtils.setField(service,"counterJdbc",jdbc);
                var request=new com.scrapmetalrecycling.dto.CreateSlipRequest();
                var slip=new com.scrapmetalrecycling.entity.Slip();slip.setId(slipId);slip.setCustomerId(company);slip.setPlateNo("1234");slip.setSlipType("PURCHASE");slip.setTotalAmount(java.math.BigDecimal.valueOf(9999));
                var copper=new com.scrapmetalrecycling.entity.SlipItem();copper.setProductName("試験銅");copper.setCategory("銅類");
                org.springframework.test.util.ReflectionTestUtils.invokeMethod(service,"assertQuickVisit",request,slip,List.of(copper));
                jdbc.update("UPDATE slip_items SET category='銅類' WHERE slip_id=?",slipId);
            }));
            assertThat(updating.await(5,java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(()->changing.get(150,java.util.concurrent.TimeUnit.MILLISECONDS)).isInstanceOf(java.util.concurrent.TimeoutException.class);
            release.countDown();attaching.get(5,java.util.concurrent.TimeUnit.SECONDS);
            assertThatThrownBy(()->changing.get(5,java.util.concurrent.TimeUnit.SECONDS)).hasRootCauseMessage("この明細は本人確認の対象です。PCで会社と本日の受領者を確認してください");
            assertThat(jdbc.queryForObject("SELECT category FROM slip_items WHERE slip_id=?",String.class,slipId)).isEqualTo("鉄類");
            assertThat(jdbc.queryForObject("SELECT session_id FROM slip_visit_verifications WHERE slip_id=?",UUID.class,slipId)).isEqualTo(receipt);
        } finally {release.countDown();pool.shutdownNow();}
    }
    @Test void itemChangeCommitIsSeenByCompetingFirstAttachAndCannotUseOldExemption() throws Exception {
        UUID receipt=collectedQuick();long slipId=ordinarySlip();
        var changed=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);var attaching=new java.util.concurrent.CountDownLatch(1);
        var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var mutation=pool.submit(()->tx.executeWithoutResult(t->{jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE",slipId);jdbc.update("UPDATE slip_items SET category='銅類',product_name='試験銅',amount=10000 WHERE slip_id=?",slipId);jdbc.update("UPDATE slips SET total_amount=10000 WHERE id=?",slipId);changed.countDown();await(release);}));
            assertThat(changed.await(5,java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            var attach=pool.submit(()->tx.executeWithoutResult(t->{attaching.countDown();sessions.attachSlip(receipt,slipId);}));
            assertThat(attaching.await(5,java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(()->attach.get(150,java.util.concurrent.TimeUnit.MILLISECONDS)).isInstanceOf(java.util.concurrent.TimeoutException.class);
            release.countDown();mutation.get(5,java.util.concurrent.TimeUnit.SECONDS);
            assertThatThrownBy(()->attach.get(5,java.util.concurrent.TimeUnit.SECONDS)).hasRootCauseMessage("この明細は本人確認の対象です。PCで会社と本日の受領者を確認してください");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_visit_verifications WHERE slip_id=?",Integer.class,slipId)).isZero();
            assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_sessions WHERE id=?",Long.class,receipt)).isNull();
        } finally {release.countDown();pool.shutdownNow();}
    }
    void await(java.util.concurrent.CountDownLatch latch) {
        try {if(!latch.await(5,java.util.concurrent.TimeUnit.SECONDS))throw new IllegalStateException("試験同期timeout");}
        catch(InterruptedException ex){Thread.currentThread().interrupt();throw new IllegalStateException(ex);}
    }

}
