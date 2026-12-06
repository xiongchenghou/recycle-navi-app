package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Dedicated synthetic PostgreSQL. Real producer/codec/list/events/transaction; qualification and sidecar are fixtures. */
@Testcontainers(disabledWithoutDocker = true)
class FieldWorkDiscardTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.empty("postgres:15-alpine");
    JdbcTemplate jdbc; TransactionTemplate tx; FieldBusinessCodec codec; FieldBusinessService service;
    FieldReadService reads; FieldPcTabService pcTabs; FieldTerminalService terminals; SharedWorkPrincipal principal; UUID work,shift; String device;
    long refusalSequence;
    static final String RAW="{\"itemId\":\"7\",\"unitCode\":\"kg\",\"weight\":\"85.00\",\"deductionWeight\":\"2.00\",\"tareWeight\":\"5.00\",\"dustRate\":\"10.0000\"}";
    @BeforeEach void setup() throws Exception {
        var ds=new DriverManagerDataSource(PG.getJdbcUrl(),PG.getUsername(),PG.getPassword());
        jdbc=new JdbcTemplate(ds);tx=new TransactionTemplate(new DataSourceTransactionManager(ds));codec=new FieldBusinessCodec();
        jdbc.execute("DROP SCHEMA public CASCADE");jdbc.execute("CREATE SCHEMA public");
        for(String sql:List.of(
            "CREATE TABLE sw_device_bindings(actor_kind TEXT,actor_id_text TEXT,device_key TEXT,PRIMARY KEY(actor_kind,actor_id_text,device_key))",
            "CREATE TABLE shared_works(id UUID PRIMARY KEY,scope_shift_id UUID,call_date DATE,call_number BIGINT,epoch BIGINT,seq BIGINT,lifecycle TEXT CHECK(lifecycle IN ('open','reviewing','final')),metadata_json_text TEXT,events_retained_from_seq BIGINT DEFAULT 0,created_actor_kind TEXT,created_actor_id_text TEXT,created_device_key TEXT,updated_at_ms BIGINT,producer_checkpoint_seen BOOLEAN)",
            "CREATE TABLE shared_work_field_part(work_id UUID PRIMARY KEY REFERENCES shared_works(id),status TEXT,version BIGINT,changed_epoch BIGINT,changed_seq BIGINT)",
            "CREATE TABLE shared_work_lines(work_id UUID REFERENCES shared_works(id),line_id TEXT,original TEXT,version BIGINT DEFAULT 1,fence BIGINT DEFAULT 1,created_seq BIGINT DEFAULT 1,deleted_seq BIGINT,lease_expires_at_ms BIGINT,lease_holder_ref TEXT,presence_holder_ref TEXT,presence_expires_at_ms BIGINT)",
            "CREATE TABLE shared_work_readings(work_id UUID REFERENCES shared_works(id),reading_id TEXT,original TEXT,line_id TEXT DEFAULT 'line-1',created_seq BIGINT DEFAULT 1,deleted_seq BIGINT,recorded_value DOUBLE PRECISION,recorded_unit_code TEXT,recorded_source TEXT,created_request_id TEXT DEFAULT 'original-create',inputs_json_text TEXT,current_source_version BIGINT)",
            "CREATE TABLE shared_work_recorded_sources(work_id UUID,reading_id TEXT,source_version BIGINT,epoch BIGINT,line_id_snapshot TEXT,line_version_snapshot BIGINT,product_id_snapshot BIGINT,source TEXT,unit_code TEXT,master_revision TEXT,gross NUMERIC,deduction NUMERIC,tare NUMERIC,dust_rate NUMERIC,measurement_version INTEGER,raw_inputs_json_text TEXT)",
            "CREATE TABLE shared_work_requests(actor_kind TEXT,actor_id_text TEXT,device_key TEXT,request_id TEXT,wire_version TEXT,kind TEXT,action TEXT,work_id UUID REFERENCES shared_works(id),client_seq BIGINT,sequence_claimed BOOLEAN,digest_version TEXT,digest TEXT,outcome TEXT,reason_code TEXT,reply_utf8 BYTEA,originating_client_session TEXT,created_at_ms BIGINT,PRIMARY KEY(actor_kind,actor_id_text,device_key,request_id),CONSTRAINT original_producer_actions CHECK(kind<>'producer' OR (wire_version='field-producer/1' AND digest_version='sw-digest/2' AND action IN ('completeReading','correctReading','removeReading','removeLine','markFieldPartCompleted','reopenFieldPartOnNewGoods'))))",
            "CREATE UNIQUE INDEX request_seq ON shared_work_requests(actor_kind,actor_id_text,device_key,work_id,client_seq) WHERE sequence_claimed",
            "CREATE TABLE shared_work_mutations(mutation_id UUID,work_id UUID REFERENCES shared_works(id),cursor_epoch BIGINT,cursor_seq BIGINT,action TEXT,reading_id TEXT,before_line_id TEXT,after_line_id TEXT,before_json_text TEXT,after_json_text TEXT,reason_json_text TEXT,actor_kind TEXT,actor_id_text TEXT,device_key TEXT,request_id TEXT,at_ms BIGINT)",
            "CREATE TABLE shared_work_events(work_id UUID REFERENCES shared_works(id),epoch BIGINT,seq BIGINT,event_type TEXT,line_id TEXT,line_version BIGINT,reading_id TEXT,payload_json_text TEXT,field_state_patch_json_text TEXT,actor_kind TEXT,actor_id_text TEXT,device_key TEXT,request_id TEXT,at_ms BIGINT,PRIMARY KEY(work_id,seq))")) jdbc.execute(sql);
        for(String table:List.of("shared_work_core_bindings","shared_work_binding_heads","shared_work_adoptions","shared_work_adoption_sources","shared_work_core_targets","shared_work_pending_revisions"))jdbc.execute("CREATE TABLE "+table+"(work_id UUID REFERENCES shared_works(id))");
        jdbc.execute("CREATE TABLE shared_work_slip_links(slip_id BIGINT PRIMARY KEY,work_id UUID NOT NULL UNIQUE REFERENCES shared_works(id),created_at_ms BIGINT NOT NULL)");   // V182 から slips への FK を除いた形
        jdbc.execute(Files.readString(Path.of("src/main/resources/db/migration/V147__field_discard_work.sql")));
        jdbc.execute(Files.readString(Path.of("src/main/resources/db/migration/V162__field_launch_extras.sql")));   // 送信で「戻し」を閉じる・印刷済みの登録（V161）
        jdbc.execute(Files.readString(Path.of("src/main/resources/db/migration/V164__field_return_printed_seen.sql")));   // printed() が書く 2 列
        shift=UUID.randomUUID();work=UUID.randomUUID();device="fd_discard_"+UUID.randomUUID();refusalSequence=10;
        principal=new SharedWorkPrincipal("FIELD_TERMINAL",UUID.randomUUID().toString(),device,UUID.randomUUID(),shift,"TEST");
        terminals=mock(FieldTerminalService.class);qualify(principal);
        var states=mock(FieldStateService.class);var state=object("fieldPart",object("status","weighing","version",1L,"changedAtCursor",object("epoch",1L,"seq",1L)),"sourceStates",List.of(object("lineId","line-1","rawLineVersion",1L,"latestSourceVersion",1L,"rawDirty",false,"pendingContext",null,"coreGate","UNADOPTED")));
        when(states.state(any(),any())).thenReturn(state);when(states.readState(any(),any())).thenReturn(state);
        service=new FieldBusinessService(jdbc,terminals,codec,mock(FieldCatalogService.class),states,new SharedWorkRequestCoordinator(jdbc));
        pcTabs=new FieldPcTabService(jdbc,terminals,codec);
        reads=new FieldReadService(jdbc,terminals,codec,new FieldKernelWire(codec),states,mock(FieldCatalogService.class),new FieldPageTokens(codec,"synthetic-discard-only"));
        jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,created_actor_kind,created_actor_id_text,created_device_key,updated_at_ms,producer_checkpoint_seen) VALUES (?,?,CURRENT_DATE,1,1,1,'open',?,'FIELD_TERMINAL',?,?,1,FALSE)",work,shift,"{\"plate\":{\"number\":\"1234\",\"region\":null,\"class\":null,\"kana\":null},\"vehicleHint\":null}",principal.id(),device);
        jdbc.update("INSERT INTO shared_work_field_part VALUES (?,'weighing',1,1,1)",work);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original) VALUES (?,'line-1','original line')",work);
        jdbc.update("INSERT INTO shared_work_readings(work_id,reading_id,original,inputs_json_text,current_source_version,recorded_value,recorded_unit_code,recorded_source) VALUES (?,'reading-1','original raw',?,1,70,'kg','small')",work,RAW);
        jdbc.update("INSERT INTO shared_work_recorded_sources VALUES (?,'reading-1',1,1,'line-1',1,7,'small','kg',?,85.00,2.00,5.00,10.0000,2,?)",work,"a".repeat(64),RAW);
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,payload_json_text,field_state_patch_json_text) VALUES (?,1,1,'objectCreated',null,?,'null')",work,"{\"objectType\":\"work\",\"lineId\":null,\"readingId\":null}");
    }
    void qualify(SharedWorkPrincipal p){when(terminals.lockVerified("synthetic")).thenReturn(new FieldTerminalService.Verified(p,1));when(terminals.verify("synthetic")).thenReturn(new FieldTerminalService.Verified(p,1));}
    byte[] command(String id,long clientSeq,long expected){return codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","synthetic-discard","command",object("type","discardWork","requestId",id,"workId",work.toString(),"epoch",1L,"clientSeq",clientSeq,"expectedWorkSeq",expected,"payload",object("pendingContext",null))),65536);}
    byte[] writeBytes(byte[] body){return tx.execute(status->service.write("synthetic",body));}
    JsonNode write(byte[] body){return codec.parse(writeBytes(body),65536);}
    JsonNode result(JsonNode reply){return reply.get("result");}
    String lifecycle(){return jdbc.queryForObject("SELECT lifecycle FROM shared_works WHERE id=?",String.class,work);}
    void refused(String reason){var r=result(write(command(UUID.randomUUID().toString(),refusalSequence++,1)));assertThat(r.path("outcome").asText()).isEqualTo("rejected");assertThat(r.path("reasonCode").asText()).isEqualTo(reason);assertThat(lifecycle()).isEqualTo("open");assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_mutations WHERE action='discardWork'",Long.class)).isZero();}
    /** 消せた：accepted・final・読取の原本はそのまま（大王 10-23「只要没成伝票都能删」） */
    void discarded(){var r=result(write(command(UUID.randomUUID().toString(),refusalSequence++,n())));assertThat(r.path("outcome").asText()).isEqualTo("accepted");assertThat(lifecycle()).isEqualTo("final");assertThat(jdbc.queryForObject("SELECT raw_inputs_json_text FROM shared_work_recorded_sources",String.class)).isEqualTo(RAW);}
    long n(){return jdbc.queryForObject("SELECT seq FROM shared_works WHERE id=?",Long.class,work);}
    JsonNode list(long limit,String token){return codec.parse(reads.field("synthetic","list",false,codec.encode(object("wireVersion","sw-wire/1","deviceKey",device,"clientSessionKey","synthetic-discard","afterToken",token,"limit",limit),65536)),65536);}
    byte[] eligibilityRequest(){return codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","synthetic-discard","workId",work.toString()),65536);}
    JsonNode eligibility(){return codec.parse(tx.execute(status->pcTabs.eligibility("synthetic",eligibilityRequest())),65536);}
    CurrentActor staff(long id,String pcDevice){var actor=new CurrentActor(id,"synthetic","synthetic","OPERATOR",Set.of());var p=new SharedWorkPrincipal("STAFF",Long.toString(id),pcDevice,null,shift,"TEST");when(terminals.lockStaff(actor,pcDevice)).thenReturn(p);when(terminals.readStaff(actor,pcDevice)).thenReturn(p);jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF',?,?)",p.id(),p.deviceKey());return actor;}
    byte[] registrationRequest(String pcDevice){return codec.encode(object("wireVersion","field-producer/1","deviceKey",pcDevice,"clientSessionKey","synthetic-pc","workId",work.toString()),65536);}
    byte[] register(CurrentActor actor,String pcDevice){return tx.execute(status->pcTabs.register(actor,registrationRequest(pcDevice)));}
    // ---- 過渡期: 旧い PC 画面（標签登録を知らない sw-wire/1 の一覧）を 400 にしない。見せた作業は「PC 已見」＝削除不可 ----
    byte[] pcList(String version){return codec.encode(object("wireVersion",version,"deviceKey","pc_list","clientSessionKey","synthetic-pc","afterToken",null,"limit",100L),65536);}
    int marked(CurrentActor a,byte[] b,byte[] o){Integer r=tx.execute(status->pcTabs.afterStaffList(a,b,o));return r==null?0:r;}
    byte[] staffList(CurrentActor actor,String version){return reads.staff(actor,"list",false,pcList(version));}
    @Test void legacyPcListStillWorksAndMarksTheWorkAsSeenButFieldCanStillDeleteIt() {
        var actor=staff(41,"pc_list");
        byte[] body=pcList("sw-wire/1"),out=reads.staff(actor,"list",false,body);
        assertThat(codec.parse(out,out.length).path("result").path("items")).hasSize(1);   // 400 にならず、外場の作業が出る
        assertThat(eligibility().path("eligible").asBoolean()).isTrue();                     // 一覧を返しただけでは何も記録しない
        assertThat(marked(actor,body,out)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_pc_tab_registrations WHERE work_id=?",Long.class,work)).isEqualTo(1);
        assertThat(marked(actor,body,out)).isZero();     // 2 回目は何もしない（再記録・上書きなし）
        assertThat(eligibility().path("eligible").asBoolean()).isTrue();                     // PC 已見でも伝票でなければ消せる（大王 10-23）
        discarded();
    }
    @Test void newPcListProfileIsAcceptedAndDoesNotMarkAnything() {
        var actor=staff(42,"pc_list");
        byte[] body=pcList("field-pc-tab-list/1"),out=reads.staff(actor,"list",false,body);
        assertThat(codec.parse(out,out.length).path("result").path("items")).hasSize(1);
        assertThat(marked(actor,body,out)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_pc_tab_registrations",Long.class)).isZero();
        assertThat(eligibility().path("eligible").asBoolean()).isTrue();                     // 一覧を見ただけでは削除可のまま
    }
    @Test void anyOtherListProfileIsStillRejected() {
        var actor=staff(43,"pc_list");
        assertThatThrownBy(()->staffList(actor,"field-producer/1")).isInstanceOf(FieldProtocolException.class).hasMessage("UNSUPPORTED_PROTOCOL");
        assertThatThrownBy(()->staffList(actor,"sw-wire/9")).isInstanceOf(FieldProtocolException.class).hasMessage("UNSUPPORTED_PROTOCOL");
    }
    @Test void legacyListNeverRegistersAFinalWorkOrAnotherShiftsWork() {
        var actor=staff(44,"pc_list");
        byte[] body=pcList("sw-wire/1"),out=reads.staff(actor,"list",false,body);
        jdbc.update("UPDATE shared_works SET lifecycle='final'");
        assertThat(marked(actor,body,out)).isZero();      // 一覧を取った後で削除された作業は登録しない
        jdbc.update("UPDATE shared_works SET lifecycle='open',scope_shift_id=?",UUID.randomUUID());
        assertThat(marked(actor,body,out)).isZero();      // 他のシフトの作業は触れない
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_pc_tab_registrations",Long.class)).isZero();
    }
    // ---- 補改車牌（amendPlate・批 3）----
    byte[] amend(String id,long clientSeq,long expected,String number,String region,String cls,String kana){
        return codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","synthetic-discard","command",object("type","amendPlate","requestId",id,"workId",work.toString(),"epoch",1L,"clientSeq",clientSeq,"expectedWorkSeq",expected,"payload",object("plate",object("number",number,"region",region,"class",cls,"kana",kana)))),65536);
    }
    JsonNode plateNow(){return codec.parse(jdbc.queryForObject("SELECT metadata_json_text FROM shared_works WHERE id=?",String.class,work).getBytes(java.nio.charset.StandardCharsets.UTF_8),65536).path("plate");}
    long seqNow(){return jdbc.queryForObject("SELECT seq FROM shared_works WHERE id=?",Long.class,work);}
    String refusedAmend(String id,long clientSeq,long expected){var r=result(write(amend(id,clientSeq,expected,"5678","横浜","500","あ")));assertThat(r.path("outcome").asText()).isEqualTo("rejected");assertThat(plateNow().path("number").asText()).isEqualTo("1234");return r.path("reasonCode").asText();}
    @Test void amendPlateUpdatesOnlyThePlateWithBeforeAfterAuditAndAReadableEvent() {
        var r=result(write(amend("amend-1",20,1,"5678","横浜","500","あ")));
        assertThat(r.path("outcome").asText()).isEqualTo("accepted");assertThat(r.path("changed").asBoolean()).isTrue();assertThat(r.path("cursor").path("seq").asLong()).isEqualTo(2);
        assertThat(plateNow().toString()).isEqualTo("{\"number\":\"5678\",\"region\":\"横浜\",\"class\":\"500\",\"kana\":\"あ\"}");
        assertThat(codec.parse(jdbc.queryForObject("SELECT metadata_json_text FROM shared_works WHERE id=?",String.class,work).getBytes(java.nio.charset.StandardCharsets.UTF_8),65536).has("vehicleHint")).isTrue();   // 他の metadata は消さない
        assertThat(jdbc.queryForObject("SELECT before_json_text||'>'||after_json_text FROM shared_work_mutations WHERE action='amendPlate'",String.class)).contains("\"number\":\"1234\"").contains("\"number\":\"5678\"");
        assertThat(jdbc.queryForObject("SELECT event_type FROM shared_work_events WHERE seq=2",String.class)).isEqualTo("checkpointRequired");
        assertThat(lifecycle()).isEqualTo("open");assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_readings",Long.class)).isEqualTo(1);   // 明細・来源は触らない
    }
    @Test void amendPlateOnASubmittedWorkReturnsTheFieldPartToWeighingThroughTheExistingVersionBump() {
        jdbc.update("UPDATE shared_work_field_part SET status='complete',version=2");
        assertThat(result(write(amend("amend-sent",20,1,"4321","","",""))).path("changed").asBoolean()).isTrue();
        assertThat(jdbc.queryForMap("SELECT status,version FROM shared_work_field_part")).containsEntry("status","weighing").containsEntry("version",3L);
        assertThat(plateNow().path("region").isNull()).isTrue();   // 空は null で保存（建てるときと同じ形）
    }
    @Test void amendPlateWithTheSameValuesIsAcceptedAsNoChangeAndAdvancesNothing() {
        var r=result(write(amend("amend-same",20,1,"1234","","","")));
        assertThat(r.path("outcome").asText()).isEqualTo("accepted");assertThat(r.path("changed").asBoolean()).isFalse();assertThat(seqNow()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_mutations WHERE action='amendPlate'",Long.class)).isZero();
    }
    @ParameterizedTest @ValueSource(strings={"10000","12a","12345"})
    void amendPlateRejectsAnInvalidNumber(String number) {
        assertThatThrownBy(()->write(amend("bad-number",20,1,number,"","",""))).isInstanceOf(FieldProtocolException.class).hasMessage("INVALID_PLATE");assertThat(seqNow()).isEqualTo(1);
    }
    // ---- 10-26 裁定 140「車番はあとで（先に量る）」: 空の車番＝未入力。11-08 大王「至少得有一个车号吧」で、車番が入るまで内場へ送れない（141 の「空でも送れる」を覆す） ----
    byte[] submit(String id,long clientSeq,long expected){return codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","synthetic-discard","command",object("type","markFieldPartCompleted","requestId",id,"workId",work.toString(),"epoch",1L,"clientSeq",clientSeq,"expectedWorkSeq",expected,"payload",object("pendingContext",null))),65536);}
    @Test void blankPlateNumberIsAcceptedAsNotYetEnteredButSubmitIsRefusedUntilItIsEntered() {
        assertThat(result(write(amend("later",20,1,"","姫路","","あ"))).path("changed").asBoolean()).isTrue();
        assertThat(plateNow().path("number").asText()).isEmpty();
        var refused=result(write(submit("send-blank",21,2)));
        assertThat(refused.path("outcome").asText()).isEqualTo("rejected");assertThat(refused.path("reasonCode").asText()).isEqualTo("PLATE_REQUIRED");
        assertThat(jdbc.queryForObject("SELECT status FROM shared_work_field_part",String.class)).isEqualTo("weighing");
        assertThat(result(write(amend("entered",22,2,"812","姫路","","あ"))).path("changed").asBoolean()).isTrue();
        assertThat(result(write(submit("send-ok",23,3))).path("outcome").asText()).isEqualTo("accepted");
        assertThat(jdbc.queryForObject("SELECT status FROM shared_work_field_part",String.class)).isEqualTo("complete");
    }
    @Test void zeroIsNoPlateAndCanBeSubmitted() {
        assertThat(result(write(amend("zero",20,1,"0","","",""))).path("changed").asBoolean()).isTrue();
        assertThat(result(write(submit("send-zero",21,2))).path("outcome").asText()).isEqualTo("accepted");
        assertThat(jdbc.queryForObject("SELECT status FROM shared_work_field_part",String.class)).isEqualTo("complete");
    }
    @Test void aPlateWithoutAnyRowCanBeSubmitted() {
        jdbc.update("UPDATE shared_work_readings SET deleted_seq=1");jdbc.update("UPDATE shared_work_lines SET deleted_seq=1");
        assertThat(result(write(submit("send-empty",20,1))).path("outcome").asText()).isEqualTo("accepted");
        assertThat(jdbc.queryForObject("SELECT status FROM shared_work_field_part",String.class)).isEqualTo("complete");
    }
    @Test void amendPlateRejectsAnInvalidClassKanaOrRegionWithThePcRules() {
        for(String[] bad:new String[][]{{"1","","A12",""},{"1","","1234",""},{"1","","3Z0",""},{"1","","","ん"},{"1","","","ああ"},{"1","品川東京西多摩一二三四五六七","",""},{"1","a b","",""}})
            assertThatThrownBy(()->write(amend("bad-"+String.join("|",bad),20,1,bad[0],bad[1],bad[2],bad[3]))).isInstanceOf(FieldProtocolException.class).hasMessage("INVALID_PLATE");
        assertThat(result(write(amend("good-class",20,1,"1","","3A0","わ"))).path("outcome").asText()).isEqualTo("accepted");   // 合法: 数字＋英字（A）
    }
    @Test void amendPlateIsRefusedWhenNotOpenOrFromAnotherActor() {
        jdbc.update("UPDATE shared_works SET lifecycle='reviewing'");assertThat(refusedAmend("a-lock",20,1)).isEqualTo("WORK_NOT_EDITABLE");jdbc.update("UPDATE shared_works SET lifecycle='open'");
        assertThat(refusedAmend("a-stale",21,5)).isEqualTo("VERSION_CONFLICT");
        qualify(new SharedWorkPrincipal("STAFF","17",device,null,shift,"TEST"));assertThat(refusedAmend("a-staff",23,1)).isEqualTo("FIELD_TERMINAL_REQUIRED");
    }
    // 大王 11-01 ①（総司令 承認）: 内場が取った後も車番を直せる。再送信は求めず（complete のまま）、旧・新・時刻・端末を mutation に残す
    @ParameterizedTest @ValueSource(strings={"shared_work_core_bindings","shared_work_binding_heads","shared_work_adoptions","shared_work_adoption_sources","shared_work_core_targets","shared_work_pending_revisions"})
    void amendPlateAfterTheOfficeTookTheWorkIsAcceptedWithoutAskingForAResend(String table) {
        jdbc.update("UPDATE shared_work_field_part SET status='complete',version=2");
        jdbc.update("INSERT INTO "+table+" VALUES (?)",work);
        var r=result(write(amend("taken-"+table,20,1,"58","横浜","500","あ")));
        assertThat(r.path("outcome").asText()).isEqualTo("accepted");assertThat(r.path("changed").asBoolean()).isTrue();
        assertThat(plateNow().path("number").asText()).isEqualTo("58");
        assertThat(jdbc.queryForMap("SELECT status,version FROM shared_work_field_part")).containsEntry("status","complete").containsEntry("version",2L);
        var m=jdbc.queryForMap("SELECT before_json_text,after_json_text,device_key,actor_kind,at_ms FROM shared_work_mutations WHERE action='amendPlate'");
        assertThat((String)m.get("before_json_text")).contains("\"number\":\"1234\"");assertThat((String)m.get("after_json_text")).contains("\"number\":\"58\"");
        assertThat(m.get("device_key")).isEqualTo(device);assertThat(m.get("actor_kind")).isEqualTo("FIELD_TERMINAL");assertThat(((Number)m.get("at_ms")).longValue()).isPositive();
    }
    @Test void amendPlateAfterPrintingIsStillRefused() {
        jdbc.update("INSERT INTO shared_work_core_bindings VALUES (?)",work);jdbc.update("UPDATE shared_works SET lifecycle='final'");
        assertThat(refusedAmend("a-final",20,1)).isEqualTo("WORK_NOT_EDITABLE");
    }
    @Test void amendPlateIsNotBlockedByAPcTabAndReplaysTheOriginalReply() {
        jdbc.update("UPDATE shared_work_field_part SET status='complete',version=2");
        var actor=staff(51,"pc_amend");register(actor,"pc_amend");
        byte[] body=amend("amend-pc",20,1,"2222","相模","300","さ"),first=writeBytes(body);
        assertThat(codec.parse(first,65536).path("result").path("outcome").asText()).isEqualTo("accepted");
        assertThat(writeBytes(body)).isEqualTo(first);                       // 同じ key は元の応答
        assertThatThrownBy(()->write(amend("amend-pc",21,1,"3333","相模","300","さ"))).isInstanceOf(FieldProtocolException.class).hasMessage("REQUEST_CONTENT_CONFLICT");
        assertThat(plateNow().path("number").asText()).isEqualTo("2222");
        assertThat(jdbc.queryForMap("SELECT status,version FROM shared_work_field_part")).containsEntry("status","complete").containsEntry("version",2L);   // PC が取った後は再送信を求めない（176 ①）
    }
    // 裁定 176 ①「取った後は再送信を求めない」: 実際の内場の痕は PC タブの登録と伝票の紐付け。旧い 6 表は本番で書かれていないので、それだけ見ると常に「未取得」に落ちる
    @Test void amendPlateAfterARealPcTabRegistrationDoesNotReturnTheFieldPartToWeighing() {
        jdbc.update("UPDATE shared_work_field_part SET status='complete',version=2");
        var actor=staff(52,"pc_taken");register(actor,"pc_taken");
        long seq=seqNow();
        var r=result(write(amend("taken-by-pc",20,1,"58","横浜","500","あ")));
        assertThat(r.path("outcome").asText()).isEqualTo("accepted");assertThat(r.path("changed").asBoolean()).isTrue();
        assertThat(jdbc.queryForMap("SELECT status,version FROM shared_work_field_part")).containsEntry("status","complete").containsEntry("version",2L);
        assertThat(plateNow().path("number").asText()).isEqualTo("58");
        assertThat(seqNow()).isEqualTo(seq+1);                                // PC の一覧は seq で更新を知る。version は動かなくても追える
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_mutations WHERE action='amendPlate'",Long.class)).isEqualTo(1);
    }
    @Test void amendPlateAfterASlipIsLinkedDoesNotReturnTheFieldPartToWeighing() {
        jdbc.update("UPDATE shared_work_field_part SET status='complete',version=2");
        jdbc.update("INSERT INTO shared_work_slip_links(slip_id,work_id,created_at_ms) VALUES (?,?,?)",9001L,work,1L);   // PC タブを閉じた後でも伝票の紐付けは残る
        var r=result(write(amend("taken-by-slip",20,1,"58","横浜","500","あ")));
        assertThat(r.path("outcome").asText()).isEqualTo("accepted");
        assertThat(jdbc.queryForMap("SELECT status,version FROM shared_work_field_part")).containsEntry("status","complete").containsEntry("version",2L);
    }
    @Test void creatorDiscardsAndPreservesFiveOriginalsAuditAndReply() {
        var r=result(write(command("discard-original",7,1)));assertThat(r.path("outcome").asText()).isEqualTo("accepted");assertThat(r.path("cursor").path("seq").asLong()).isEqualTo(2);assertThat(lifecycle()).isEqualTo("final");
        assertThat(jdbc.queryForObject("SELECT inputs_json_text FROM shared_work_readings",String.class)).isEqualTo(RAW);assertThat(jdbc.queryForObject("SELECT raw_inputs_json_text FROM shared_work_recorded_sources",String.class)).isEqualTo(RAW);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_lines",Long.class)).isEqualTo(1);assertThat(jdbc.queryForObject("SELECT reason_json_text FROM shared_work_mutations WHERE action='discardWork'",String.class)).isEqualTo("\"USER_DISCARDED\"");assertThat(list(100,null).path("result").path("items")).isEmpty();
    }
    @Test void sameKeyReturnsOriginalBytesAndQueriesAreReadOnlyUnknownStaysUnknown() {
        byte[] body=command("discard-original",7,1),first=writeBytes(body);assertThat(writeBytes(body)).isEqualTo(first);
        byte[] query=codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","after-refresh","workId",work.toString(),"requestId","discard-original"),65536);
        assertThat(codec.parse(service.query("synthetic",query),65536).path("result").path("reply")).isEqualTo(codec.parse(first,65536));
        query=codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","after-refresh","workId",work.toString(),"requestId","missing-original"),65536);
        assertThat(codec.parse(service.query("synthetic",query),65536).path("result").path("reply").path("outcome").asText()).isEqualTo("unknown");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_requests",Long.class)).isEqualTo(1);assertThatThrownBy(()->write(command("discard-original",8,1))).isInstanceOf(FieldProtocolException.class).hasMessage("REQUEST_CONTENT_CONFLICT");
    }
    @Test void anotherQualifiedFieldTerminalInSameShiftCanDiscard() {
        device="fd_other_terminal";qualify(new SharedWorkPrincipal("FIELD_TERMINAL",UUID.randomUUID().toString(),device,UUID.randomUUID(),shift,"TEST"));
        assertThat(result(write(command("other-qualified",7,1))).path("outcome").asText()).isEqualTo("accepted");
    }
    @Test void staffOtherShiftAndUnqualifiedTerminalCannotDiscard() {
        qualify(new SharedWorkPrincipal("STAFF","17",device,null,shift,"TEST"));refused("FIELD_TERMINAL_REQUIRED");
        qualify(new SharedWorkPrincipal("FIELD_TERMINAL",principal.id(),device,UUID.randomUUID(),UUID.randomUUID(),"TEST"));assertThatThrownBy(()->write(command("other-shift",7,1))).isInstanceOf(FieldProtocolException.class).hasMessage("NOT_AUTHORIZED");
        when(terminals.lockVerified("synthetic")).thenThrow(new FieldProtocolException(401,"NOT_AUTHORIZED"));assertThatThrownBy(()->write(command("unqualified",8,1))).isInstanceOf(FieldProtocolException.class).hasMessage("NOT_AUTHORIZED");assertThat(lifecycle()).isEqualTo("open");
    }
    // 🔴 大王 10-23（DT3 で 15 号が消せなかった）：送信済み・戻された後でも、伝票になっていなければ外場で消せる
    @Test void submittedWorkCanBeDeleted() {
        jdbc.update("INSERT INTO shared_work_mutations(mutation_id,work_id,action) VALUES (?,?,'markFieldPartCompleted')",UUID.randomUUID(),work);jdbc.update("UPDATE shared_work_field_part SET status='complete',version=2");
        assertThat(eligibility().path("eligible").asBoolean()).isTrue();discarded();
    }
    @Test void acceptedSubmissionRequestDoesNotBlock() {
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,client_seq,sequence_claimed,digest_version,outcome) VALUES (?,?,?,'submitted','field-producer/1','producer','markFieldPartCompleted',?,1,TRUE,'sw-digest/2','accepted')",principal.kind(),principal.id(),device,work);discarded();
    }
    @Test void reopenedWorkCanBeDeleted(){jdbc.update("UPDATE shared_work_field_part SET version=3");discarded();}
    @ParameterizedTest @ValueSource(strings={"shared_work_core_bindings","shared_work_binding_heads","shared_work_adoptions","shared_work_adoption_sources","shared_work_core_targets","shared_work_pending_revisions"})
    void everyHistoricalAssociationBlocks(String table){jdbc.update("INSERT INTO "+table+" VALUES (?)",work);refused("WORK_HAS_ASSOCIATIONS");}
    @Test void staleEpochWorkCutAndClaimedSequenceCannotDiscard() {
        assertThat(result(write(command("stale",1,2))).path("reasonCode").asText()).isEqualTo("VERSION_CONFLICT");assertThat(result(write(command("seq-used",1,1))).path("reasonCode").asText()).isEqualTo("CLIENT_SEQUENCE_CONFLICT");
        jdbc.update("UPDATE shared_works SET epoch=2");assertThat(result(write(command("epoch",2,1))).path("reasonCode").asText()).isEqualTo("STALE_EPOCH");assertThat(lifecycle()).isEqualTo("open");
    }
    @Test void finalSnapshotStillReadsFiveOriginalsAndAuthoritativeSource() throws Exception {
        // Kernel snapshots include the legacy recorded numeric value; command parsing intentionally forbids floating JSON tokens.
        write(command("discard-original",7,1));var snap=new com.fasterxml.jackson.databind.ObjectMapper().readTree(reads.fieldSnapshotV2("synthetic",codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","after-discard","workId",work.toString(),"minCursor",object("epoch",1L,"seq",2L)),65536))).path("result");
        assertThat(snap.path("kernel").path("result").path("state").path("lifecycle").asText()).isEqualTo("final");assertThat(snap.path("kernel").path("result").path("state").path("lines").path("line-1").path("readings").path("reading-1").path("inputs")).isEqualTo(codec.parse(RAW.getBytes(java.nio.charset.StandardCharsets.UTF_8),65536));
        assertThat(snap.path("readingSources").get(0).path("recordedSource").path("measurementVersion").asInt()).isEqualTo(2);
    }
    /** 快照の kernel の lines の鍵は打った順（created_seq）・leases は line_id 順のまま（2026-10-31 宣伝片・PR #1240）。enteredOrder を外すと赤 */
    @Test void snapshotLinesKeysFollowTypedOrderWhileLeasesStayInLineIdOrder() throws Exception {
        jdbc.update("UPDATE shared_works SET seq=3");
        // line-1 → f3a1 → 0e45 の順に打った。line_id の字の順は 0e45 < f3a1 < line-1 で食い違う
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,created_seq) VALUES (?,'0e45-line','typed third',3)",work);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,created_seq) VALUES (?,'f3a1-line','typed second',2)",work);
        var snap=new com.fasterxml.jackson.databind.ObjectMapper().readTree(reads.fieldSnapshotV2("synthetic",codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","typed-order","workId",work.toString(),"minCursor",object("epoch",1L,"seq",3L)),65536))).path("result");
        var kernel=snap.path("kernel").path("result");
        assertThat(kernel.path("state").path("lines").fieldNames()).toIterable().containsExactly("line-1","f3a1-line","0e45-line");
        assertThat(kernel.path("leases").findValuesAsText("lineId")).containsExactly("0e45-line","f3a1-line","line-1");
    }
    /** 11-09 ② 同時編集: 借りの無い行でも「触っている」札が生きていれば、leases の同じ欄で誰かを知らせる（形は変えない）。借りがあれば借りが勝つ・切れた札は出さない */
    @Test void snapshotLeasesCarryLivePresenceWithoutChangingTheShape() throws Exception {
        long later=System.currentTimeMillis()+60_000;
        jdbc.update("UPDATE shared_work_lines SET presence_holder_ref='PC',presence_expires_at_ms=? WHERE work_id=?",later,work);
        java.util.function.Function<String,com.fasterxml.jackson.databind.JsonNode> lease=key->{try{return new com.fasterxml.jackson.databind.ObjectMapper().readTree(reads.fieldSnapshotV2("synthetic",codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey",key,"workId",work.toString(),"minCursor",object("epoch",1L,"seq",1L)),65536))).path("result").path("kernel").path("result").path("leases").get(0);}catch(Exception e){throw new RuntimeException(e);}};
        var present=lease.apply("presence-1");
        assertThat(present.path("held").asBoolean()).isTrue();assertThat(present.path("holderRef").asText()).isEqualTo("PC");assertThat(present.path("expiresAtMs").asLong()).isEqualTo(later);
        assertThat(present.size()).isEqualTo(4);   // lineId・held・holderRef・expiresAtMs の 4 鍵のまま（旧端末の解読器が鍵を完全一致で見る）
        jdbc.update("UPDATE shared_work_lines SET lease_holder_ref='現場',lease_expires_at_ms=? WHERE work_id=?",later+5,work);
        assertThat(lease.apply("presence-2").path("holderRef").asText()).isEqualTo("現場");
        jdbc.update("UPDATE shared_work_lines SET lease_holder_ref=NULL,lease_expires_at_ms=NULL,presence_expires_at_ms=? WHERE work_id=?",System.currentTimeMillis()-1,work);
        assertThat(lease.apply("presence-3").path("held").asBoolean()).isFalse();
    }
    /** 品名なしの行（10-26 裁定 141）：記録元の product_id_snapshot が NULL でも快照は読め、productId は null・単位 kg・番兵の版で返る */
    @Test void snapshotReadsProductlessSourceWithNullProductId() throws Exception {
        jdbc.update("UPDATE shared_work_recorded_sources SET product_id_snapshot=NULL,master_revision=?","0".repeat(64));
        var snap=new com.fasterxml.jackson.databind.ObjectMapper().readTree(reads.fieldSnapshotV2("synthetic",codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","productless","workId",work.toString(),"minCursor",object("epoch",1L,"seq",1L)),65536))).path("result");
        var src=snap.path("readingSources").get(0).path("recordedSource");
        assertThat(src.has("productId")).isTrue();assertThat(src.path("productId").isNull()).isTrue();
        assertThat(src.path("unitCode").asText()).isEqualTo("kg");assertThat(src.path("masterRevision").asText()).isEqualTo("0".repeat(64));
    }
    /** 品名なしの行は商品マスタを引かずに番兵（kg・0×64）と比べる：同じ値なら汚れていない（10-26 裁定 141） */
    @Test void productlessReadingIsCleanWithoutAskingTheCatalog() {
        String raw=RAW.replace("\"itemId\":\"7\"","\"itemId\":\"\"");
        jdbc.execute("ALTER TABLE shared_work_pending_revisions ADD COLUMN source_line_id TEXT,ADD COLUMN ended_seq BIGINT");
        jdbc.update("UPDATE shared_work_readings SET inputs_json_text=?",raw);
        jdbc.update("UPDATE shared_work_recorded_sources SET raw_inputs_json_text=?,product_id_snapshot=NULL,master_revision=?",raw,"0".repeat(64));
        var catalog=mock(FieldCatalogService.class);
        @SuppressWarnings("unchecked") var src=(Map<String,Object>)((List<Object>)new FieldStateService(jdbc,codec,catalog).readState(work,null).get("sourceStates")).get(0);
        assertThat(src.get("rawDirty")).isEqualTo(false);
        verifyNoInteractions(catalog);
    }
    @Test void producerEventsCarryValidLifecycleKernelPatchAfterDiscard() {
        write(command("discard-original",7,1));var page=codec.parse(reads.field("synthetic","events",true,codec.encode(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","after-discard","workId",work.toString(),"afterCursor",object("epoch",1L,"seq",1L),"limit",10L),65536)),65536).path("result");
        assertThat(page.path("events")).hasSize(1);var event=page.path("events").get(0);assertThat(event.path("type").asText()).isEqualTo("kernel");assertThat(event.path("kernelEvent").path("type").asText()).isEqualTo("lifecycleChanged");assertThat(event.path("kernelEvent").path("payload").path("lifecycle").asText()).isEqualTo("final");
        assertThat(event.path("fieldStatePatch").path("atCursor").path("seq").asLong()).isEqualTo(2);assertThat(event.path("fieldStatePatch").path("fieldPart").isNull()).isTrue();assertThat(event.path("fieldStatePatch").path("sourceStates")).isEmpty();
    }
    @Test void rollbackLeavesAllOriginalsNoRequestAndNoFinalState() {
        tx.executeWithoutResult(s->{service.write("synthetic",command("rollback",1,1));s.setRollbackOnly();});assertThat(lifecycle()).isEqualTo("open");assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_requests",Long.class)).isZero();assertThat(jdbc.queryForObject("SELECT inputs_json_text FROM shared_work_readings",String.class)).isEqualTo(RAW);
    }
    @Test void concurrentDiscardCommandsSerializeOnTheSameWork() throws Exception {
        var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        try {var a=pool.submit(()->{start.await();return result(write(command("concurrent-a",7,1)));});var b=pool.submit(()->{start.await();return result(write(command("concurrent-b",8,1)));});start.countDown();var replies=List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS));assertThat(replies.stream().map(x->x.path("outcome").asText())).containsExactlyInAnyOrder("accepted","rejected");assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_mutations WHERE action='discardWork'",Long.class)).isEqualTo(1);}finally{pool.shutdownNow();}
    }
    @Test void listPaginationSkipsFinalAndSurvivesUpperBoundRemoval() {
        UUID middle=UUID.randomUUID(),last=UUID.randomUUID();
        for(var entry:Map.of(middle,2,last,3).entrySet())jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,events_retained_from_seq,created_actor_kind,created_actor_id_text,created_device_key,updated_at_ms,producer_checkpoint_seen) SELECT ?,scope_shift_id,call_date,?,epoch,seq,'open',metadata_json_text,events_retained_from_seq,created_actor_kind,created_actor_id_text,created_device_key,updated_at_ms,producer_checkpoint_seen FROM shared_works WHERE id=?",entry.getKey(),entry.getValue(),work);
        var first=list(1,null);assertThat(first.path("result").path("items").get(0).path("callNumber").asLong()).isEqualTo(1);String token=first.path("result").path("nextToken").asText();jdbc.update("UPDATE shared_works SET lifecycle='final' WHERE id IN (?,?)",work,last);
        var second=list(1,token);assertThat(second.path("result").path("items")).hasSize(1);assertThat(second.path("result").path("items").get(0).path("callNumber").asLong()).isEqualTo(2);assertThat(second.path("result").path("nextToken").isNull()).isTrue();assertThat(list(100,null).path("result").path("items")).hasSize(1);
    }
    @Test void pcTabDoesNotBlockDeletionAndKeepsFirstAudit() {
        assertThat(eligibility().path("eligible").asBoolean()).isTrue();var first=staff(17,"pc_first");var other=staff(18,"pc_other");
        var receipt=codec.parse(register(first,"pc_first"),65536);assertThat(receipt).isEqualTo(codec.parse(codec.encode(object("wireVersion","field-pc-tab/1","workId",work.toString(),"registered",true),65536),65536));
        var original=jdbc.queryForMap("SELECT * FROM shared_work_pc_tab_registrations WHERE work_id=?",work);
        assertThat(codec.parse(register(other,"pc_other"),65536)).isEqualTo(receipt);assertThat(jdbc.queryForMap("SELECT * FROM shared_work_pc_tab_registrations WHERE work_id=?",work)).isEqualTo(original);
        assertThat(original.get("actor_id_text")).isEqualTo("17");assertThat(original.get("device_key")).isEqualTo("pc_first");
        assertThat(eligibility().path("eligible").asBoolean()).isTrue();discarded();   // PC が標签を開いていても消せる（PC の札は「外場で削除」へ）
        assertThat(jdbc.queryForMap("SELECT * FROM shared_work_pc_tab_registrations WHERE work_id=?",work)).isEqualTo(original);
    }
    @Test void pcRegistrationChecksStaffScopeShiftFinalAndSchema() {
        var actor=staff(17,"pc_first");var request=registrationRequest("pc_first");
        when(terminals.lockStaff(actor,"pc_first")).thenThrow(new FieldProtocolException(403,"NOT_AUTHORIZED"));assertThatThrownBy(()->register(actor,"pc_first")).hasMessage("NOT_AUTHORIZED");
        doReturn(new SharedWorkPrincipal("STAFF","17","pc_first",null,UUID.randomUUID(),"TEST")).when(terminals).lockStaff(actor,"pc_first");assertThatThrownBy(()->register(actor,"pc_first")).hasMessage("NOT_AUTHORIZED");
        doReturn(new SharedWorkPrincipal("STAFF","17","pc_first",null,shift,"TEST")).when(terminals).lockStaff(actor,"pc_first");doThrow(new FieldProtocolException(401,"NOT_AUTHORIZED")).when(terminals).requireOpenForCreate(any());assertThatThrownBy(()->register(actor,"pc_first")).hasMessage("NOT_AUTHORIZED");doNothing().when(terminals).requireOpenForCreate(any());
        var extra=(com.fasterxml.jackson.databind.node.ObjectNode)codec.parse(request,65536);extra.put("actorId","fake");assertThatThrownBy(()->pcTabs.register(actor,codec.encode(extra,65536))).hasMessage("INVALID_SCHEMA");
        write(command("final-before-pc",7,1));assertThatThrownBy(()->register(actor,"pc_first")).hasMessage("WORK_NOT_EDITABLE");assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_pc_tab_registrations",Long.class)).isZero();
    }
    @Test void eligibilityIsReadOnlyAndRejectsWrongDeviceScopeOrKind() {
        assertThat(eligibility().path("atCursor").path("seq").asLong()).isEqualTo(1);assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_requests",Long.class)).isZero();
        var wrong=(com.fasterxml.jackson.databind.node.ObjectNode)codec.parse(eligibilityRequest(),65536);wrong.put("deviceKey","other-device");assertThatThrownBy(()->pcTabs.eligibility("synthetic",codec.encode(wrong,65536))).hasMessage("NOT_AUTHORIZED");
        qualify(new SharedWorkPrincipal("FIELD_TERMINAL",principal.id(),device,UUID.randomUUID(),UUID.randomUUID(),"TEST"));assertThatThrownBy(this::eligibility).hasMessage("NOT_AUTHORIZED");qualify(new SharedWorkPrincipal("STAFF","17",device,null,shift,"TEST"));assertThatThrownBy(this::eligibility).hasMessage("NOT_AUTHORIZED");
    }
    @Test void finalNeverAuthorizesANewPcTabAndKeepsExistingFact() {
        var actor=staff(17,"pc_first");register(actor,"pc_first");var original=jdbc.queryForMap("SELECT * FROM shared_work_pc_tab_registrations WHERE work_id=?",work);jdbc.update("UPDATE shared_works SET lifecycle='final' WHERE id=?",work);
        assertThatThrownBy(()->register(actor,"pc_first")).hasMessage("WORK_NOT_EDITABLE");assertThat(jdbc.queryForMap("SELECT * FROM shared_work_pc_tab_registrations WHERE work_id=?",work)).isEqualTo(original);assertThat(eligibility().path("eligible").asBoolean()).isFalse();assertThat(eligibility().path("reasonCode").asText()).isEqualTo("WORK_NOT_EDITABLE");
    }
    @Test void concurrentPcTabAndDiscardAlwaysEndsFinal() throws Exception {
        var actor=staff(17,"pc_first");var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        try {
            var deletion=pool.submit(()->{start.await();return result(write(command("race-discard",7,1)));});
            var claim=pool.submit(()->{start.await();try{return register(actor,"pc_first");}catch(FieldProtocolException e){assertThat(e.code()).isEqualTo("WORK_NOT_EDITABLE");return null;}});start.countDown();
            var deleted=deletion.get(10,TimeUnit.SECONDS);var registered=claim.get(10,TimeUnit.SECONDS);
            assertThat(deleted.path("outcome").asText()).isEqualTo("accepted");assertThat(lifecycle()).isEqualTo("final");   // 標签が先でも削除は通る
            assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_pc_tab_registrations",Long.class)).isEqualTo(registered==null?0:1);assertThat(jdbc.queryForObject("SELECT raw_inputs_json_text FROM shared_work_recorded_sources",String.class)).isEqualTo(RAW);
        } finally {pool.shutdownNow();}
    }
    // 10-06〜10-11 の旧い来場（discard_protocol_version なし）が外場に残り続けた（大王 10-23）。伝票の痕が無ければ消せる
    @Test void legacyWorkWithoutSlipCanBeDeleted() {
        jdbc.update("UPDATE shared_works SET discard_protocol_version=NULL WHERE id=?",work);assertThat(eligibility().path("eligible").asBoolean()).isTrue();discarded();
    }
    @Test void legacyWorkWithASlipStillCannotBeDeleted() {
        jdbc.update("UPDATE shared_works SET discard_protocol_version=NULL WHERE id=?",work);jdbc.update("INSERT INTO shared_work_core_bindings VALUES (?)",work);refused("WORK_HAS_ASSOCIATIONS");
    }
    @Test void bothStaffListProfilesAreAcceptedAndFieldListRemainsAvailable() {
        var actor=staff(17,"pc_first");assertThat(jdbc.queryForObject("SELECT discard_protocol_version FROM shared_works WHERE id=?",Integer.class,work)).isEqualTo(1);
        var request=object("wireVersion","sw-wire/1","deviceKey","pc_first","clientSessionKey","synthetic-pc","afterToken",null,"limit",100L);
        // 契約変更（2026-10-12）: 旧 sw-wire/1 を 400 にしない（柜台の開きっぱなしの旧画面が止まる）。代わりに afterStaffList が「PC 已見」を記録する
        var legacy=codec.parse(reads.staff(actor,"list",false,codec.encode(request,65536)),65536);assertThat(legacy.path("result").path("items")).hasSize(1);
        request.put("wireVersion","field-pc-tab-list/1");var page=codec.parse(reads.staff(actor,"list",false,codec.encode(request,65536)),65536);assertThat(page.path("wireVersion").asText()).isEqualTo("sw-wire/1");assertThat(page.path("kind").asText()).isEqualTo("list");assertThat(page.path("result").path("items")).hasSize(1);assertThat(list(100,null).path("result").path("items")).hasSize(1);
    }

    // ---- 管理者による強制終了（大王 2026-10-12）----
    CurrentActor admin(long id,String pcDevice){var actor=new CurrentActor(id,"synthetic","synthetic","ADMIN",Set.of());var p=new SharedWorkPrincipal("STAFF",Long.toString(id),pcDevice,null,shift,"TEST");when(terminals.lockStaff(actor,pcDevice)).thenReturn(p);jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF',?,?) ON CONFLICT DO NOTHING",p.id(),p.deviceKey());return actor;}
    byte[] endRequest(String pcDevice){return codec.encode(object("wireVersion","field-producer/1","deviceKey",pcDevice,"workId",work.toString()),65536);}
    JsonNode forceEnd(CurrentActor a,String pcDevice){return codec.parse(tx.execute(status->pcTabs.adminForceEnd(a,endRequest(pcDevice))),65536);}
    long count(String sql){return jdbc.queryForObject(sql,Long.class,work);}
    @Test void operatorCannotForceEndEvenWithAValidRequest() {
        var actor=staff(51,"pc_op");
        assertThatThrownBy(()->forceEnd(actor,"pc_op")).isInstanceOfSatisfying(FieldProtocolException.class,e->{assertThat(e.status()).isEqualTo(403);});
        assertThat(lifecycle()).isEqualTo("open");
    }
    @Test void adminEndpointIsAdminOnlyAtTheControllerToo() throws Exception {
        var m=com.scrapmetalrecycling.controller.FieldPcTabController.class.getMethod("adminEnd",byte[].class,jakarta.servlet.http.HttpServletRequest.class);
        assertThat(m.getAnnotation(com.scrapmetalrecycling.config.RequireRole.class).value()).containsExactly("ADMIN");
    }
    @Test void noReasonIsNeededAndTheAuditRecordsWhoAndWhen() {
        var a=admin(52,"pc_admin");long before=System.currentTimeMillis();
        assertThat(forceEnd(a,"pc_admin").path("ended").asBoolean()).isTrue();
        var why=codec.parse(jdbc.queryForObject("SELECT reason_json_text FROM shared_work_mutations WHERE work_id=? AND action='discardWork'",String.class,work).getBytes(java.nio.charset.StandardCharsets.UTF_8),24000);
        assertThat(why.path("kind").asText()).isEqualTo("ADMIN_FORCE");assertThat(why.path("actor").asText()).isEqualTo("52");assertThat(why.path("at").asLong()).isBetween(before,System.currentTimeMillis());
    }
    @Test void adminEndsASubmittedWorkWithAPcTabAndAPcSeenFactAndKeepsEveryRow() {
        var operator=staff(53,"pc_tab");register(operator,"pc_tab");                       // PC 標签あり
        jdbc.update("UPDATE shared_work_field_part SET status='complete',version=2 WHERE work_id=?",work);   // 送信済み
        assertThat(eligibility().path("eligible").asBoolean()).isTrue();                   // 10-23 以降は外場でも消せる（管理者の強制終了も引き続き通る）
        long readings=count("SELECT count(*) FROM shared_work_readings WHERE work_id=?"),sources=count("SELECT count(*) FROM shared_work_recorded_sources WHERE work_id=?"),regs=count("SELECT count(*) FROM shared_work_pc_tab_registrations WHERE work_id=?"),seq=jdbc.queryForObject("SELECT seq FROM shared_works WHERE id=?",Long.class,work);
        var a=admin(54,"pc_admin");
        assertThat(forceEnd(a,"pc_admin").path("ended").asBoolean()).isTrue();
        assertThat(lifecycle()).isEqualTo("final");assertThat(jdbc.queryForObject("SELECT seq FROM shared_works WHERE id=?",Long.class,work)).isEqualTo(seq+1);
        assertThat(count("SELECT count(*) FROM shared_work_readings WHERE work_id=?")).isEqualTo(readings);assertThat(count("SELECT count(*) FROM shared_work_recorded_sources WHERE work_id=?")).isEqualTo(sources);assertThat(count("SELECT count(*) FROM shared_work_pc_tab_registrations WHERE work_id=?")).isEqualTo(regs);
        var audit=jdbc.queryForMap("SELECT action,reason_json_text,actor_kind,actor_id_text FROM shared_work_mutations WHERE work_id=? AND action='discardWork'",work);
        var why=codec.parse(((String)audit.get("reason_json_text")).getBytes(java.nio.charset.StandardCharsets.UTF_8),24000);
        assertThat(why.path("kind").asText()).isEqualTo("ADMIN_FORCE");assertThat(why.path("actor").asText()).isEqualTo("54");
        assertThat(count("SELECT count(*) FROM shared_work_events WHERE work_id=? AND event_type='lifecycleChanged' AND seq="+(seq+1))).isEqualTo(1);
        // 外場の来場一覧からは消え、PC の登録は新しい標签を許さない（既存の 409）
        assertThat(codec.parse(reads.field("synthetic","list",false,codec.encode(object("wireVersion","sw-wire/1","deviceKey",device,"clientSessionKey","synthetic-discard","afterToken",null,"limit",100L),65536)),65536).path("result").path("items")).isEmpty();
        assertThatThrownBy(()->register(operator,"pc_tab")).isInstanceOfSatisfying(FieldProtocolException.class,e->assertThat(e.code()).isEqualTo("WORK_NOT_EDITABLE"));
    }
    @Test void adminCannotEndAWorkAlreadyAttachedToAFormalSlip() {
        for(String table:List.of("shared_work_core_bindings","shared_work_binding_heads","shared_work_adoptions","shared_work_adoption_sources","shared_work_core_targets","shared_work_pending_revisions")) {
            jdbc.update("INSERT INTO "+table+"(work_id) VALUES (?)",work);
            var a=admin(55,"pc_admin");
            assertThatThrownBy(()->forceEnd(a,"pc_admin")).isInstanceOfSatisfying(FieldProtocolException.class,e->assertThat(e.code()).isEqualTo("WORK_HAS_ASSOCIATIONS"));
            assertThat(lifecycle()).isEqualTo("open");jdbc.update("DELETE FROM "+table+" WHERE work_id=?",work);
        }
    }
    @Test void forceEndingTwiceIsRefusedAndWritesNothingNew() {
        var a=admin(56,"pc_admin");forceEnd(a,"pc_admin");long seq=jdbc.queryForObject("SELECT seq FROM shared_works WHERE id=?",Long.class,work);
        assertThatThrownBy(()->forceEnd(a,"pc_admin")).isInstanceOfSatisfying(FieldProtocolException.class,e->assertThat(e.code()).isEqualTo("ALREADY_FINAL"));
        assertThat(jdbc.queryForObject("SELECT seq FROM shared_works WHERE id=?",Long.class,work)).isEqualTo(seq);
    }
}
