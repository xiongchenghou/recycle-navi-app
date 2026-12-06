package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.junit.jupiter.api.*;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import java.nio.file.*;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * 外場上線前の 4 件（V162・大王 2026-10-18 内場草稿 v1）。合成 PostgreSQL に V147＋V162 を当て、本物の producer（送信）と並べて確かめる。
 * 外場メモ／付帯事実／内場の「戻す」「戻すを取り消す」「初回印刷で閉じる」／按日期の履歴。
 */
@Testcontainers(disabledWithoutDocker = true)
class FieldLaunchServiceTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.empty("postgres:15-alpine");
    JdbcTemplate jdbc; TransactionTemplate tx; FieldBusinessCodec codec; FieldBusinessService producer; FieldPcTabService pcTabs; FieldLaunchService launch;FieldCatalogService catalog;FieldHandoverService handover;
    FieldTerminalService terminals; SharedWorkPrincipal principal; UUID work,shift; String device; long clientSeq;
    static final String RAW="{\"itemId\":\"7\",\"unitCode\":\"kg\",\"weight\":\"85.00\",\"deductionWeight\":\"2.00\",\"tareWeight\":\"5.00\",\"dustRate\":\"10.0000\"}";
    @BeforeEach void setup() throws Exception {
        var ds=new DriverManagerDataSource(PG.getJdbcUrl(),PG.getUsername(),PG.getPassword());
        jdbc=new JdbcTemplate(ds);tx=new TransactionTemplate(new DataSourceTransactionManager(ds));codec=new FieldBusinessCodec();
        jdbc.execute("DROP SCHEMA public CASCADE");jdbc.execute("CREATE SCHEMA public");
        for(String sql:List.of(
            "CREATE TABLE sw_device_bindings(actor_kind TEXT,actor_id_text TEXT,device_key TEXT,PRIMARY KEY(actor_kind,actor_id_text,device_key))",
            "CREATE TABLE shared_works(id UUID PRIMARY KEY,scope_shift_id UUID,call_date DATE,call_number BIGINT,epoch BIGINT,seq BIGINT,lifecycle TEXT CHECK(lifecycle IN ('open','reviewing','final')),metadata_json_text TEXT,events_retained_from_seq BIGINT DEFAULT 0,created_actor_kind TEXT,created_actor_id_text TEXT,created_device_key TEXT,updated_at_ms BIGINT,producer_checkpoint_seen BOOLEAN)",
            "CREATE TABLE shared_work_field_part(work_id UUID PRIMARY KEY REFERENCES shared_works(id),status TEXT,version BIGINT,changed_epoch BIGINT,changed_seq BIGINT)",
            "CREATE TABLE shared_work_lines(work_id UUID REFERENCES shared_works(id),line_id TEXT,original TEXT,version BIGINT DEFAULT 1,fence BIGINT DEFAULT 1,created_seq BIGINT DEFAULT 1,deleted_seq BIGINT,lease_expires_at_ms BIGINT,lease_holder_ref TEXT)",
            "CREATE TABLE shared_work_readings(work_id UUID REFERENCES shared_works(id),reading_id TEXT,original TEXT,line_id TEXT DEFAULT 'line-1',created_seq BIGINT DEFAULT 1,deleted_seq BIGINT,recorded_value DOUBLE PRECISION,recorded_unit_code TEXT,recorded_source TEXT,created_request_id TEXT DEFAULT 'original-create',inputs_json_text TEXT,current_source_version BIGINT)",
            "CREATE TABLE shared_work_recorded_sources(work_id UUID,reading_id TEXT,source_version BIGINT,epoch BIGINT,line_id_snapshot TEXT,line_version_snapshot BIGINT,product_id_snapshot BIGINT,source TEXT,unit_code TEXT,master_revision TEXT,gross NUMERIC,deduction NUMERIC,tare NUMERIC,dust_rate NUMERIC,measurement_version INTEGER,raw_inputs_json_text TEXT)",
            "CREATE TABLE shared_work_requests(actor_kind TEXT,actor_id_text TEXT,device_key TEXT,request_id TEXT,wire_version TEXT,kind TEXT,action TEXT,work_id UUID REFERENCES shared_works(id),client_seq BIGINT,sequence_claimed BOOLEAN,digest_version TEXT,digest TEXT,outcome TEXT,reason_code TEXT,reply_utf8 BYTEA,originating_client_session TEXT,created_at_ms BIGINT,PRIMARY KEY(actor_kind,actor_id_text,device_key,request_id),CONSTRAINT original_producer_actions CHECK(kind<>'producer' OR (wire_version='field-producer/1' AND digest_version='sw-digest/2' AND action IN ('completeReading','correctReading','removeReading','removeLine','markFieldPartCompleted','reopenFieldPartOnNewGoods'))))",
            "CREATE UNIQUE INDEX request_seq ON shared_work_requests(actor_kind,actor_id_text,device_key,work_id,client_seq) WHERE sequence_claimed",
            "CREATE TABLE shared_work_mutations(mutation_id UUID,work_id UUID REFERENCES shared_works(id),cursor_epoch BIGINT,cursor_seq BIGINT,action TEXT,reading_id TEXT,before_line_id TEXT,after_line_id TEXT,before_json_text TEXT,after_json_text TEXT,reason_json_text TEXT,actor_kind TEXT,actor_id_text TEXT,device_key TEXT,request_id TEXT,at_ms BIGINT)",
            "CREATE TABLE shared_work_events(work_id UUID REFERENCES shared_works(id),epoch BIGINT,seq BIGINT,event_type TEXT,line_id TEXT,line_version BIGINT,reading_id TEXT,payload_json_text TEXT,field_state_patch_json_text TEXT,actor_kind TEXT,actor_id_text TEXT,device_key TEXT,request_id TEXT,at_ms BIGINT,PRIMARY KEY(work_id,seq))")) jdbc.execute(sql);
        for(String table:List.of("shared_work_core_bindings","shared_work_binding_heads","shared_work_adoptions","shared_work_adoption_sources","shared_work_core_targets","shared_work_pending_revisions"))jdbc.execute("CREATE TABLE "+table+"(work_id UUID REFERENCES shared_works(id))");
        jdbc.execute(Files.readString(Path.of("src/main/resources/db/migration/V147__field_discard_work.sql")));
        jdbc.execute(Files.readString(Path.of("src/main/resources/db/migration/V162__field_launch_extras.sql")));
        jdbc.execute(Files.readString(Path.of("src/main/resources/db/migration/V164__field_return_printed_seen.sql")));
        jdbc.execute(Files.readString(Path.of("src/main/resources/db/migration/V206__shared_work_customer_labels.sql")));   // 外場に見せる客の名（〔仮番〕）
        jdbc.execute("ALTER TABLE shared_works ADD COLUMN created_at_ms BIGINT DEFAULT 5");
        jdbc.execute("ALTER TABLE shared_work_lines ADD COLUMN lease_actor_kind TEXT");   // 外場がいま行を借りているか（V134 の列）
        jdbc.execute("ALTER TABLE shared_work_lines ADD COLUMN presence_actor_kind TEXT, ADD COLUMN presence_actor_id_text TEXT, ADD COLUMN presence_device_key TEXT, ADD COLUMN presence_expires_at_ms BIGINT");   // 「いま触っている」札（11-09 ② 同時編集の仮番移行）
        jdbc.execute("CREATE TABLE counter_shifts(id UUID PRIMARY KEY,mode VARCHAR(8))");
        jdbc.execute("CREATE TABLE slips(id BIGINT PRIMARY KEY,slip_no BIGINT,transaction_profile_choice TEXT)");   // 控え: 強制印刷の刷った時刻を外場へ
        jdbc.execute("ALTER TABLE slips ADD COLUMN status TEXT, ADD COLUMN printed_at TIMESTAMP");   // 「同じ荷 → 閉じる」は印刷済み・作廃でない伝票だけ
        // …しかも黄帯と同じ条件（同じ車番・今日・テストでない・Excel 由来でない・続きの 2 枚目以降でない・#1000 Codex P2）
        jdbc.execute("ALTER TABLE slips ADD COLUMN plate_no VARCHAR(20), ADD COLUMN transaction_date TIMESTAMP, ADD COLUMN is_test BOOLEAN, ADD COLUMN continuation_of_slip_id BIGINT");
        jdbc.execute("CREATE TABLE vba_sync_logs(slip_no BIGINT,status VARCHAR(20))");
        // 誰が消したか（D 草稿 v5）: 外場の端末名（登録名→配対時の名）・管理者の名
        jdbc.execute("CREATE TABLE registered_terminals(id UUID PRIMARY KEY,name TEXT)");
        jdbc.execute("CREATE TABLE field_terminals(id UUID PRIMARY KEY,terminal_label TEXT,registered_terminal_id UUID)");
        jdbc.execute("CREATE TABLE sw_principals(actor_kind TEXT,actor_id_text TEXT,staff_id_snapshot BIGINT)");
        jdbc.execute("CREATE TABLE operators(id BIGINT PRIMARY KEY,name TEXT)");
        jdbc.execute(Files.readString(Path.of("src/main/resources/db/migration/V182__shared_work_slip_links.sql")));   // 来場 ↔ 1 枚目の伝票（裁定 145〔仮番〕）
        // 「外場へ回す」（PC の単を外場の来場にする）が書く列（V134 の実列）
        jdbc.execute("ALTER TABLE shared_works ADD COLUMN created_request_id TEXT");
        jdbc.execute("CREATE TABLE shared_work_call_counters(call_date DATE PRIMARY KEY,last_number BIGINT)");
        jdbc.execute("ALTER TABLE shared_work_lines ADD COLUMN lease_actor_id_text TEXT, ADD COLUMN lease_device_key TEXT, ADD COLUMN created_actor_kind TEXT, ADD COLUMN created_actor_id_text TEXT, ADD COLUMN created_device_key TEXT, ADD COLUMN created_request_id TEXT, ADD COLUMN created_at_ms BIGINT, ADD COLUMN updated_at_ms BIGINT");
        jdbc.execute("ALTER TABLE shared_work_readings ADD COLUMN source TEXT, ADD COLUMN created_actor_kind TEXT, ADD COLUMN created_actor_id_text TEXT, ADD COLUMN created_device_key TEXT, ADD COLUMN created_at_ms BIGINT, ADD COLUMN updated_at_ms BIGINT");
        jdbc.execute("ALTER TABLE shared_work_recorded_sources ADD COLUMN product_live_id BIGINT, ADD COLUMN original_actor_kind TEXT, ADD COLUMN original_actor_id_text TEXT, ADD COLUMN original_device_key TEXT, ADD COLUMN committed_actor_kind TEXT, ADD COLUMN committed_actor_id_text TEXT, ADD COLUMN committed_device_key TEXT, ADD COLUMN committed_request_id TEXT, ADD COLUMN committed_at_ms BIGINT");
        shift=UUID.randomUUID();work=UUID.randomUUID();device="fd_launch_"+UUID.randomUUID();clientSeq=1;
        jdbc.update("INSERT INTO counter_shifts VALUES (?,'TEST')",shift);
        principal=new SharedWorkPrincipal("FIELD_TERMINAL",UUID.randomUUID().toString(),device,UUID.randomUUID(),shift,"TEST");
        jdbc.update("INSERT INTO sw_device_bindings VALUES ('FIELD_TERMINAL',?,?)",principal.id(),device);
        terminals=mock(FieldTerminalService.class);qualify(principal);
        var states=mock(FieldStateService.class);var state=object("fieldPart",object("status","weighing","version",1L,"changedAtCursor",object("epoch",1L,"seq",1L)),"sourceStates",List.of());
        when(states.state(any(),any())).thenReturn(state);when(states.readState(any(),any())).thenReturn(state);
        producer=new FieldBusinessService(jdbc,terminals,codec,mock(FieldCatalogService.class),states,new SharedWorkRequestCoordinator(jdbc));
        pcTabs=new FieldPcTabService(jdbc,terminals,codec);launch=new FieldLaunchService(jdbc,terminals,codec);
        catalog=mock(FieldCatalogService.class);handover=new FieldHandoverService(jdbc,terminals,codec,catalog,new SharedWorkRequestCoordinator(jdbc));
        when(catalog.current("7")).thenReturn(new FieldCatalogService.Product(7,"アルミ缶","c1","アルミ","kg","ACTIVE","0","0","a".repeat(64),null,null,null,null));
        when(catalog.current("8")).thenReturn(new FieldCatalogService.Product(8,"雑線","c2","線","kg","ACTIVE","0","0","b".repeat(64),null,null,null,null));
        seedWork(work,shift,1);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original) VALUES (?,'line-1','original line')",work);
        jdbc.update("INSERT INTO shared_work_readings(work_id,reading_id,original,inputs_json_text,current_source_version,recorded_value,recorded_unit_code,recorded_source) VALUES (?,'reading-1','original raw',?,1,70,'kg','small')",work,RAW);
        jdbc.update("INSERT INTO slips VALUES (900,101500)");
    }
    void seedWork(UUID id,UUID shiftId,long number){
        jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,created_actor_kind,created_actor_id_text,created_device_key,updated_at_ms,producer_checkpoint_seen) VALUES (?,?,DATE '2026-10-18',?,1,1,'open',?,'FIELD_TERMINAL',?,?,1,FALSE)",id,shiftId,number,"{\"plate\":{\"number\":\"1234\",\"region\":null,\"class\":null,\"kana\":null},\"vehicleHint\":null}",principal.id(),device);
        jdbc.update("INSERT INTO shared_work_field_part VALUES (?,'weighing',1,1,1)",id);
    }
    void qualify(SharedWorkPrincipal p){when(terminals.lockVerified("synthetic")).thenReturn(new FieldTerminalService.Verified(p,1));when(terminals.verify("synthetic")).thenReturn(new FieldTerminalService.Verified(p,1));}
    CurrentActor staff(long id,String pcDevice){var actor=new CurrentActor(id,"synthetic","synthetic","OPERATOR",Set.of());var p=new SharedWorkPrincipal("STAFF",Long.toString(id),pcDevice,null,shift,"TEST");when(terminals.lockStaff(actor,pcDevice)).thenReturn(p);when(terminals.readStaff(actor,pcDevice)).thenReturn(p);jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF',?,?)",p.id(),p.deviceKey());return actor;}
    JsonNode parse(byte[] b){return codec.parse(b,4*1024*1024);}
    byte[] enc(Object o){return codec.encode(o,65536);}
    long seq(){return jdbc.queryForObject("SELECT seq FROM shared_works WHERE id=?",Long.class,work);}
    String lifecycle(){return jdbc.queryForObject("SELECT lifecycle FROM shared_works WHERE id=?",String.class,work);}
    String part(){return jdbc.queryForObject("SELECT status FROM shared_work_field_part WHERE work_id=?",String.class,work);}
    // 外場の送信（本物の producer）
    JsonNode submit(){
        byte[] body=enc(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","synthetic-launch","command",object("type","markFieldPartCompleted","requestId","submit-"+UUID.randomUUID(),"workId",work.toString(),"epoch",1L,"clientSeq",clientSeq++,"expectedWorkSeq",seq(),"payload",object("pendingContext",null))));
        return parse(tx.execute(s->producer.write("synthetic",body))).path("result");
    }
    JsonNode remark(String text){return parse(tx.execute(s->launch.remark("synthetic",enc(object("wireVersion","field-launch/1","deviceKey",device,"workId",work.toString(),"text",text))))).path("result");}
    byte[] staffBody(String pc){return enc(object("wireVersion","field-launch/1","deviceKey",pc,"workId",work.toString()));}
    JsonNode returnToField(CurrentActor a,String pc){return parse(tx.execute(s->launch.returnToField(a,staffBody(pc)))).path("result");}
    JsonNode cancelReturn(CurrentActor a,String pc){return parse(tx.execute(s->launch.cancelReturn(a,staffBody(pc)))).path("result");}
    JsonNode markPrinted(CurrentActor a,String pc,long slip){return parse(tx.execute(s->launch.markPrinted(a,enc(object("wireVersion","field-launch/1","deviceKey",pc,"workId",work.toString(),"slipId",slip))))).path("result");}
    JsonNode officeClose(CurrentActor a,String pc){return parse(tx.execute(s->launch.officeClose(a,staffBody(pc)))).path("result");}
    /** 戻していない普通の札から（open=true・裁定 145〔仮番〕） */
    JsonNode officeCloseOpen(CurrentActor a,String pc){return parse(tx.execute(s->launch.officeClose(a,enc(object("wireVersion","field-launch/1","deviceKey",pc,"workId",work.toString(),"open",true))))).path("result");}
    JsonNode closeSameLoad(CurrentActor a,String pc,long slip){return parse(tx.execute(s->launch.closeSameLoad(a,enc(object("wireVersion","field-launch/1","deviceKey",pc,"workId",work.toString(),"slipId",slip))))).path("result");}
    /** この作業（車番 1234）と同じ車番で、今日（JST）の伝票 */
    void printSlip(long id,long no,String status){jdbc.update("INSERT INTO slips(id,slip_no,status,printed_at,plate_no,transaction_date) VALUES (?,?,?,TIMESTAMP '2026-10-18 10:05','1234',?)",id,no,status,JstBusinessDate.today().atTime(10,5));}
    JsonNode fieldExtras(UUID... ids){return parse(launch.fieldExtras("synthetic",enc(object("wireVersion","field-launch/1","deviceKey",device,"workIds",Arrays.stream(ids).map(UUID::toString).toList())))).path("result");}
    JsonNode history(String date){return parse(launch.history("synthetic",enc(object("wireVersion","field-launch/1","deviceKey",device,"date",date)))).path("result");}
    JsonNode historyAfter(String date,String after){return parse(launch.history("synthetic",enc(object("wireVersion","field-launch/1","deviceKey",device,"date",date,"after",after)))).path("result");}
    JsonNode lastEvent(){var r=jdbc.queryForMap("SELECT event_type,payload_json_text,field_state_patch_json_text FROM shared_work_events WHERE work_id=? ORDER BY seq DESC LIMIT 1",work);return parse(enc(object("type",r.get("event_type"),"payload",parse(((String)r.get("payload_json_text")).getBytes()),"patch",parse(((String)r.get("field_state_patch_json_text")).getBytes()))));}

    // ---- 外場メモ ----
    @Test void remarkIsSavedVersionedAndUnchangedTextDoesNotBumpTheVersion() {
        var r=remark("ナゲット混じり\n2 袋は別");
        assertThat(r.path("remark").path("text").asText()).isEqualTo("ナゲット混じり\n2 袋は別");assertThat(r.path("remark").path("version").asLong()).isEqualTo(1);
        assertThat(remark("ナゲット混じり\n2 袋は別").path("remark").path("version").asLong()).isEqualTo(1);
        assertThat(remark("書き直し").path("remark").path("version").asLong()).isEqualTo(2);
        assertThat(remark("").path("remark").path("text").asText()).isEmpty();                    // 空にもできる（消す）
        assertThat(seq()).isEqualTo(1);                                                         // メモは作業の seq を進めない（外場の再送や競合を起こさない）
        var staffView=parse(launch.staffExtras(staff(31,"pc_remark"),enc(object("wireVersion","field-launch/1","deviceKey","pc_remark","workIds",List.of(work.toString()))))).path("result").path("items");
        assertThat(staffView).hasSize(1);assertThat(staffView.get(0).path("remark").path("version").asLong()).isEqualTo(3);
    }
    @Test void remarkRejectsTooLongControlCharactersFinalWorkAndForeignDevices() {
        assertThat(remark("あ".repeat(500)).path("remark").path("text").asText()).hasSize(500);
        assertThatThrownBy(()->remark("あ".repeat(501))).hasMessage("INPUT_TOO_LONG");
        assertThatThrownBy(()->remark("tab\there")).hasMessage("INVALID_SCHEMA");
        assertThatThrownBy(()->tx.execute(s->launch.remark("synthetic",enc(object("wireVersion","field-launch/1","deviceKey","other_device","workId",work.toString(),"text","x"))))).hasMessage("NOT_AUTHORIZED");
        assertThatThrownBy(()->tx.execute(s->launch.remark("synthetic",enc(object("wireVersion","field-launch/9","deviceKey",device,"workId",work.toString(),"text","x"))))).hasMessage("UNSUPPORTED_PROTOCOL");
        jdbc.update("UPDATE shared_works SET lifecycle='final'");assertThatThrownBy(()->remark("x")).hasMessage("WORK_NOT_EDITABLE");
        qualify(new SharedWorkPrincipal("FIELD_TERMINAL",principal.id(),device,UUID.randomUUID(),UUID.randomUUID(),"TEST"));
        jdbc.update("UPDATE shared_works SET lifecycle='open'");assertThatThrownBy(()->remark("x")).hasMessage("NOT_AUTHORIZED");   // 別シフトの作業は見えない
    }
    @Test void extrasOnlyReturnsWorksInTheSameShift() {
        UUID other=UUID.randomUUID(),otherShift=UUID.randomUUID();jdbc.update("INSERT INTO counter_shifts VALUES (?,'TEST')",otherShift);seedWork(other,otherShift,2);
        var items=fieldExtras(work,other).path("items");
        assertThat(items).hasSize(1);assertThat(items.get(0).path("workId").asText()).isEqualTo(work.toString());
        assertThat(items.get(0).path("returned").isNull()).isTrue();assertThat(items.get(0).path("printed").isNull()).isTrue();assertThat(items.get(0).path("fieldStatus").asText()).isEqualTo("weighing");
        assertThatThrownBy(()->launch.fieldExtras("synthetic",enc(object("wireVersion","field-launch/1","deviceKey",device,"workIds",List.of())))).hasMessage("INVALID_SCHEMA");
    }

    // 同時編集の「誰が」（大王 11-10 卡答 A）: 外場の端末がした分だけを並べる。内場（STAFF）・切れた借り・借りに隠れた札は入れない
    @Test void extrasTellWhichReadingsRowsAndDeletionsCameFromAFieldTerminal() {
        long now=System.currentTimeMillis();
        jdbc.update("INSERT INTO shared_work_readings(work_id,reading_id,original,current_source_version) VALUES (?,'reading-2','o',1),(?,'reading-3','o',1),(?,'reading-4','o',1)",work,work,work);
        jdbc.update("INSERT INTO shared_work_recorded_sources(work_id,reading_id,source_version,committed_actor_kind) VALUES (?,'reading-1',1,'STAFF'),(?,'reading-1',2,'FIELD_TERMINAL'),(?,'reading-2',1,'STAFF')",work,work,work);
        jdbc.update("UPDATE shared_work_readings SET current_source_version=2 WHERE work_id=? AND reading_id='reading-1'",work);   // 内場が書いた後に外場が書き直した＝外場
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,actor_kind) VALUES (?,1,5,'readingDeleted','FIELD_TERMINAL'),(?,1,6,'pcEdit','STAFF')",work,work);
        jdbc.update("UPDATE shared_work_readings SET deleted_seq=5 WHERE work_id=? AND reading_id='reading-3'",work);
        jdbc.update("UPDATE shared_work_readings SET deleted_seq=6 WHERE work_id=? AND reading_id='reading-4'",work);
        jdbc.update("UPDATE shared_work_lines SET lease_actor_kind='FIELD_TERMINAL',lease_expires_at_ms=? WHERE work_id=? AND line_id='line-1'",now+60_000,work);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,presence_actor_kind,presence_expires_at_ms) VALUES (?,'line-2','o','FIELD_TERMINAL',?)",work,now+60_000);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,lease_actor_kind,lease_expires_at_ms,presence_actor_kind,presence_expires_at_ms) VALUES (?,'line-3','o','STAFF',?,'FIELD_TERMINAL',?)",work,now+60_000,now+60_000);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,lease_actor_kind,lease_expires_at_ms,presence_actor_kind,presence_expires_at_ms) VALUES (?,'line-4','o','FIELD_TERMINAL',?,'STAFF',?)",work,now-1,now+60_000);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,presence_actor_kind,presence_expires_at_ms) VALUES (?,'line-5','o','FIELD_TERMINAL',?)",work,now-1);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,presence_actor_kind,presence_expires_at_ms,deleted_seq) VALUES (?,'line-6','o','FIELD_TERMINAL',?,5)",work,now+60_000);
        // 読んでいる本人（同じ端末×同じ装置）の借り・札は「別の外場端末」ではない（#1494 Codex: 外場はどれも holderRef が「現場」で前端が見分けられない）
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,lease_actor_kind,lease_actor_id_text,lease_device_key,lease_expires_at_ms) VALUES (?,'line-7','o','FIELD_TERMINAL',?,?,?)",work,principal.id(),device,now+60_000);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,presence_actor_kind,presence_actor_id_text,presence_device_key,presence_expires_at_ms) VALUES (?,'line-8','o','FIELD_TERMINAL',?,?,?)",work,principal.id(),device,now+60_000);
        // 同じ端末 id でも別の装置なら別の平板
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,original,lease_actor_kind,lease_actor_id_text,lease_device_key,lease_expires_at_ms) VALUES (?,'line-9','o','FIELD_TERMINAL',?,'fd_other',?)",work,principal.id(),now+60_000);
        UUID other=UUID.randomUUID();seedWork(other,shift,2);
        var items=fieldExtras(work,other).path("items");
        var by=items.get(0).path("byField");
        assertThat(by.path("written").toString()).isEqualTo("[\"reading-1\"]");
        assertThat(by.path("busyLines").toString()).isEqualTo("[\"line-1\",\"line-2\",\"line-9\"]");
        // 内場（PC）が読むときは本人が外場ではないので、外場の借り・札は全部出る
        var staffBy=parse(launch.staffExtras(staff(31,"pc_byfield"),enc(object("wireVersion","field-launch/1","deviceKey","pc_byfield","workIds",List.of(work.toString()))))).path("result").path("items").get(0).path("byField");
        assertThat(staffBy.path("busyLines").toString()).isEqualTo("[\"line-1\",\"line-2\",\"line-7\",\"line-8\",\"line-9\"]");
        assertThat(by.path("deleted").toString()).isEqualTo("[\"reading-3\"]");
        var none=items.get(1).path("byField");
        assertThat(none.path("written").toString()+none.path("busyLines")+none.path("deleted")).isEqualTo("[][][]");
    }

    // ---- 戻す／戻すを取り消す／送り直し ----
    @Test void returnCancelAndResendFollowTheApprovedDraft() {
        var pc=staff(41,"pc_return");
        assertThatThrownBy(()->returnToField(pc,"pc_return")).hasMessage("NOT_SUBMITTED");      // 送っていない作業は戻せない
        assertThat(submit().path("outcome").asText()).isEqualTo("accepted");assertThat(part()).isEqualTo("complete");
        long before=seq();var r=returnToField(pc,"pc_return");
        assertThat(part()).isEqualTo("weighing");assertThat(seq()).isEqualTo(before+1);assertThat(r.path("returned").path("returnId").asText()).isNotBlank();
        var e=lastEvent();assertThat(e.path("type").asText()).isEqualTo("checkpointRequired");
        assertThat(e.path("payload").path("action").asText()).isEqualTo("staffReturnToField");
        assertThat(e.path("payload").path("fieldPartVersion").asLong()).isEqualTo(jdbc.queryForObject("SELECT version FROM shared_work_field_part WHERE work_id=?",Long.class,work));
        assertThat(jdbc.queryForObject("SELECT originating_client_session FROM shared_work_requests WHERE action='staffReturnToField'",String.class)).isEqualTo("field-launch");
        // 再試行で 2 本作らない
        assertThat(returnToField(pc,"pc_return").path("returned").path("returnId").asText()).isEqualTo(r.path("returned").path("returnId").asText());assertThat(seq()).isEqualTo(before+1);
        // 戻すを取り消す → 送信済みへ
        var c=cancelReturn(pc,"pc_return");
        assertThat(part()).isEqualTo("complete");assertThat(c.path("returned").isNull()).isTrue();assertThat(c.path("lastReturn").path("endedKind").asText()).isEqualTo("CANCELLED");
        assertThat(lastEvent().path("payload").path("action").asText()).isEqualTo("staffCancelReturn");
        long afterCancel=seq();assertThat(cancelReturn(pc,"pc_return").path("lastReturn").path("endedKind").asText()).isEqualTo("CANCELLED");assertThat(seq()).isEqualTo(afterCancel);  // 二度押しは何もしない
        // もう一度戻す → 外場が送り直す → その戻しは RESENT で終わる
        returnToField(pc,"pc_return");assertThat(fieldExtras(work).path("items").get(0).path("returned").isNull()).isFalse();
        assertThat(submit().path("outcome").asText()).isEqualTo("accepted");
        var x=fieldExtras(work).path("items").get(0);
        assertThat(x.path("returned").isNull()).isTrue();assertThat(x.path("lastReturn").path("endedKind").asText()).isEqualTo("RESENT");assertThat(x.path("fieldStatus").asText()).isEqualTo("complete");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_field_returns WHERE work_id=?",Long.class,work)).isEqualTo(2);
        assertThat(cancelReturn(pc,"pc_return").path("fieldStatus").asText()).isEqualTo("complete");   // 送り直された後の取消は何もしない
    }
    // 補録後は取り消せない（大王 2026-10-22 問答卡「补录后不能取消」）: 戻した後に外場が保存した変更がある、または外場がいま行を借りている
    void fieldChangedAfterReturn(String actorKind){
        long next=seq()+1;jdbc.update("UPDATE shared_works SET seq=? WHERE id=?",next,work);
        jdbc.update("INSERT INTO shared_work_mutations(mutation_id,work_id,cursor_epoch,cursor_seq,action,actor_kind,at_ms) VALUES (?,?,1,?,'correctReading',?,1)",UUID.randomUUID(),work,next,actorKind);
    }
    @Test void cancelReturnIsRefusedOnceTheFieldSavedAChangeAfterTheReturn() {
        var pc=staff(43,"pc_touched");submit();returnToField(pc,"pc_touched");
        assertThat(fieldExtras(work).path("items").get(0).path("returned").path("fieldTouched").asBoolean()).isFalse();
        fieldChangedAfterReturn("STAFF");                                                       // 内場の変更は数えない
        assertThat(fieldExtras(work).path("items").get(0).path("returned").path("fieldTouched").asBoolean()).isFalse();
        fieldChangedAfterReturn("FIELD_TERMINAL");long before=seq();
        assertThat(fieldExtras(work).path("items").get(0).path("returned").path("fieldTouched").asBoolean()).isTrue();
        assertThatThrownBy(()->cancelReturn(pc,"pc_touched")).hasMessage("FIELD_EDITING");
        assertThat(part()).isEqualTo("weighing");assertThat(seq()).isEqualTo(before);       // 何も進めない（外場の直しを送信済みへ戻さない）
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_field_returns WHERE work_id=? AND ended_kind IS NULL",Long.class,work)).isEqualTo(1);
        assertThat(submit().path("outcome").asText()).isEqualTo("accepted");                  // 出口は外場の再送信
        assertThat(fieldExtras(work).path("items").get(0).path("lastReturn").path("endedKind").asText()).isEqualTo("RESENT");
    }
    /** 外場の読取の追加・行の借り（AppendReading／lease）は mutations を書かず events だけを書く（#1037 A 査読） */
    void fieldEventAfterReturn(String actorKind,String type){
        long next=seq()+1;jdbc.update("UPDATE shared_works SET seq=? WHERE id=?",next,work);
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,payload_json_text,field_state_patch_json_text,actor_kind) VALUES (?,1,?,?,'line-1','{}','null',?)",work,next,type,actorKind);
    }
    @Test void aReadingTheFieldAddedAfterTheReturnBlocksTheCancelEvenAfterItLetTheRowGo() {
        var pc=staff(46,"pc_reading");submit();returnToField(pc,"pc_reading");
        fieldEventAfterReturn("STAFF","objectCreated");                                         // 内場の追加は数えない
        assertThat(fieldExtras(work).path("items").get(0).path("returned").path("fieldTouched").asBoolean()).isFalse();
        fieldEventAfterReturn("FIELD_TERMINAL","objectCreated");                                // 借りはもう返した（lease なし）
        assertThat(fieldExtras(work).path("items").get(0).path("returned").path("fieldTouched").asBoolean()).isTrue();
        assertThatThrownBy(()->cancelReturn(pc,"pc_reading")).hasMessage("FIELD_EDITING");
    }
    @Test void takingARowAfterTheReturnCountsAsStartedEditing() {
        var pc=staff(47,"pc_took");submit();returnToField(pc,"pc_took");
        fieldEventAfterReturn("FIELD_TERMINAL","leaseChanged");
        assertThatThrownBy(()->cancelReturn(pc,"pc_took")).hasMessage("FIELD_EDITING");
    }
    @Test void fieldEventsBeforeTheReturnDoNotBlockTheCancel() {
        var pc=staff(48,"pc_ev_before");fieldEventAfterReturn("FIELD_TERMINAL","objectCreated");submit();returnToField(pc,"pc_ev_before");
        assertThat(cancelReturn(pc,"pc_ev_before").path("lastReturn").path("endedKind").asText()).isEqualTo("CANCELLED");
    }
    @Test void aFieldChangeBeforeTheReturnDoesNotBlockTheCancel() {
        var pc=staff(44,"pc_before");fieldChangedAfterReturn("FIELD_TERMINAL");submit();returnToField(pc,"pc_before");
        assertThat(cancelReturn(pc,"pc_before").path("lastReturn").path("endedKind").asText()).isEqualTo("CANCELLED");
    }
    @Test void cancelReturnIsRefusedWhileTheFieldHoldsARowButNotAfterTheLeaseRanOut() {
        var pc=staff(45,"pc_lease");submit();returnToField(pc,"pc_lease");
        jdbc.update("UPDATE shared_work_lines SET lease_actor_kind='FIELD_TERMINAL',lease_holder_ref='h',lease_expires_at_ms=? WHERE work_id=?",System.currentTimeMillis()+60_000,work);
        assertThat(fieldExtras(work).path("items").get(0).path("returned").path("fieldTouched").asBoolean()).isTrue();
        assertThatThrownBy(()->cancelReturn(pc,"pc_lease")).hasMessage("FIELD_EDITING");
        jdbc.update("UPDATE shared_work_lines SET lease_expires_at_ms=? WHERE work_id=?",System.currentTimeMillis()-1,work);   // 借りは時刻で切れる（保存せずに離れた）
        assertThat(cancelReturn(pc,"pc_lease").path("lastReturn").path("endedKind").asText()).isEqualTo("CANCELLED");
    }
    // 11-09 ② 同時編集: 外場は行を借りず「触っている」札だけ立てる。札が生きている間も「外場が直し始めた」に数える
    @Test void cancelReturnIsRefusedWhileTheFieldIsPresentOnARow() {
        var pc=staff(46,"pc_presence");submit();returnToField(pc,"pc_presence");
        jdbc.update("UPDATE shared_work_lines SET presence_actor_kind='FIELD_TERMINAL',presence_expires_at_ms=? WHERE work_id=?",System.currentTimeMillis()+60_000,work);
        assertThatThrownBy(()->cancelReturn(pc,"pc_presence")).hasMessage("FIELD_EDITING");
        jdbc.update("UPDATE shared_work_lines SET presence_actor_kind='STAFF' WHERE work_id=?",work);   // 内場の札は数えない
        assertThat(cancelReturn(pc,"pc_presence").path("lastReturn").path("endedKind").asText()).isEqualTo("CANCELLED");
    }
    // 戻す・戻すを取り消すの後に外場が読取を足すと、合成する checkpoint の fieldPartVersion はその戻し（取消）後の版（#947 A 査読: readset）。
    // 古い送信の版を名乗ると、外場は自分の送信状態を古い版で上書きする
    @Test void aReadingAddedAfterAReturnCarriesTheReturnedFieldPartVersion() {
        var pc=staff(42,"pc_readset");
        var reads=new FieldReadService(jdbc,terminals,codec,new FieldKernelWire(codec),mock(FieldStateService.class),mock(FieldCatalogService.class),new FieldPageTokens(codec,"synthetic-readset-only"));
        submit();long submitted=partVersion();
        returnToField(pc,"pc_readset");long returned=partVersion();assertThat(returned).isGreaterThan(submitted);
        assertThat(appendedReadingEvent(reads).path("fieldPartVersion").asLong()).isEqualTo(returned);
        cancelReturn(pc,"pc_readset");long cancelled=partVersion();assertThat(cancelled).isGreaterThan(returned);
        assertThat(appendedReadingEvent(reads).path("fieldPartVersion").asLong()).isEqualTo(cancelled);
    }
    long partVersion(){return jdbc.queryForObject("SELECT version FROM shared_work_field_part WHERE work_id=?",Long.class,work);}
    /** 外場が line-1 に読取を足した（objectCreated）として 1 件置き、その 1 件だけを events で読む */
    JsonNode appendedReadingEvent(FieldReadService reads){
        long at=seq();
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,payload_json_text,field_state_patch_json_text) VALUES (?,1,?,'objectCreated','line-1',?,'null')",work,at+1,"{\"objectType\":\"reading\",\"lineId\":\"line-1\",\"readingId\":\"reading-x"+at+"\"}");
        jdbc.update("UPDATE shared_works SET seq=? WHERE id=?",at+1,work);
        var page=parse(reads.field("synthetic","events",true,enc(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","readset","workId",work.toString(),"afterCursor",object("epoch",1L,"seq",at),"limit",10L)))).path("result");
        assertThat(page.path("events")).hasSize(1);var e=page.path("events").get(0);
        assertThat(e.path("type").asText()).isEqualTo("checkpointRequired");assertThat(e.path("action").asText()).isEqualTo("appendReading");
        return e;
    }
    @Test void onlyStaffOnTheirOwnDeviceCanReturn() {
        submit();var pc=staff(42,"pc_owner");
        assertThatThrownBy(()->returnToField(pc,"pc_other")).isInstanceOf(Exception.class);       // 別の PC 端末鍵では通らない
        when(terminals.lockStaff(pc,"pc_owner")).thenReturn(principal);assertThatThrownBy(()->returnToField(pc,"pc_owner")).hasMessage("NOT_AUTHORIZED");   // 外場の主体は内場の操作をできない
        assertThat(part()).isEqualTo("complete");
    }

    // ---- 外場に見せる客の名（2.0 11-12・大王 11-08「外场显示姓名或公司名，不显示电话、住所」） ----
    JsonNode customerLabel(CurrentActor a,String pc,Object label){
        var body=new LinkedHashMap<String,Object>();body.put("wireVersion","field-launch/1");body.put("deviceKey",pc);body.put("workId",work.toString());body.put("label",label);
        return parse(tx.execute(s->launch.customerLabel(a,enc(body)))).path("result");
    }
    String storedLabel(){var r=jdbc.queryForList("SELECT label_text FROM shared_work_customer_labels WHERE work_id=?",String.class,work);return r.isEmpty()?null:r.getFirst();}
    @Test void thePcWritesTheCustomerNameAndTheFieldReadsOnlyThatNameInExtras() {
        var pc=staff(51,"pc_label");
        assertThat(fieldExtras(work).path("items").get(0).path("customerLabel").isNull()).isTrue();   // まだ客が無い
        var r=customerLabel(pc,"pc_label","  株式会社 山田商店  ");
        assertThat(r.path("customerLabel").asText()).isEqualTo("株式会社 山田商店");                   // 前後の空白は落とす
        var item=fieldExtras(work).path("items").get(0);
        assertThat(item.path("customerLabel").asText()).isEqualTo("株式会社 山田商店");
        // 電話・住所・顧客 id は出さない（客の名だけ）
        List<String> keys=new ArrayList<>();item.fieldNames().forEachRemaining(keys::add);
        assertThat(keys).noneMatch(k->k.toLowerCase().matches(".*(phone|tel|address|customerid).*"));
        assertThat(seq()).isEqualTo(1);                                                              // 作業の seq は進めない
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_events WHERE work_id=?",Long.class,work)).isZero();
    }
    @Test void theSameNameDoesNotBumpTheVersionAChangeDoesAndClearingDeletesTheRow() {
        var pc=staff(52,"pc_label2");
        customerLabel(pc,"pc_label2","山田");customerLabel(pc,"pc_label2","山田");
        assertThat(jdbc.queryForObject("SELECT version FROM shared_work_customer_labels WHERE work_id=?",Long.class,work)).isEqualTo(1);
        customerLabel(pc,"pc_label2","山田 太郎");
        assertThat(jdbc.queryForObject("SELECT version FROM shared_work_customer_labels WHERE work_id=?",Long.class,work)).isEqualTo(2);
        assertThat(customerLabel(pc,"pc_label2","   ").path("customerLabel").isNull()).isTrue();   // 空白だけ＝客を外した
        assertThat(storedLabel()).isNull();
        customerLabel(pc,"pc_label2","鈴木");assertThat(customerLabel(pc,"pc_label2",null).path("customerLabel").isNull()).isTrue();
        assertThat(storedLabel()).isNull();
        assertThat(fieldExtras(work).path("items").get(0).path("customerLabel").isNull()).isTrue();
    }
    @Test void aRealChangeWakesTheWaitersOnceButTheSameNameOrClearingNothingDoesNot() {
        // 長ポーリング（/shared-work/wait・外場の待ち）を起こさないと、PC と外場が最大 25 秒ずつ旧い名を出し続ける（Codex #1567 P2）。seq は進めない
        var hub=mock(SharedWorkChangeHub.class);launch.setChangeHub(hub);
        var pc=staff(57,"pc_label7");
        customerLabel(pc,"pc_label7",null);                       // 何も無いのを消す: 変わっていない
        verify(hub,never()).afterCommit(work);
        customerLabel(pc,"pc_label7","山田");
        verify(hub,times(1)).afterCommit(work);
        customerLabel(pc,"pc_label7"," 山田 ");                   // 同じ名
        verify(hub,times(1)).afterCommit(work);
        customerLabel(pc,"pc_label7","佐藤");
        verify(hub,times(2)).afterCommit(work);
        customerLabel(pc,"pc_label7",null);
        verify(hub,times(3)).afterCommit(work);
        assertThat(seq()).isEqualTo(1);
    }
    @Test void aLongNameIsCutAt64CodePointsWithoutSplittingASurrogatePair() {
        var pc=staff(53,"pc_label3");
        String name="𠮷".repeat(70);                                                                  // 代理対（UTF-16 で 2 単位）
        String stored=customerLabel(pc,"pc_label3",name).path("customerLabel").asText();
        assertThat(stored.codePointCount(0,stored.length())).isEqualTo(64);
        assertThat(stored).isEqualTo("𠮷".repeat(64));                                              // 半分に割った字が無い
        assertThat(jdbc.queryForObject("SELECT char_length(label_text) FROM shared_work_customer_labels WHERE work_id=?",Integer.class,work)).isEqualTo(64);
        assertThat(customerLabel(pc,"pc_label3","あ".repeat(64)).path("customerLabel").asText()).hasSize(64);
    }
    @Test void controlCharactersOrANonTextLabelAreRefused() {
        var pc=staff(54,"pc_label4");
        assertThatThrownBy(()->customerLabel(pc,"pc_label4","山田\n太郎")).hasMessage("INVALID_SCHEMA");
        assertThatThrownBy(()->customerLabel(pc,"pc_label4",12)).hasMessage("INVALID_SCHEMA");
        assertThat(storedLabel()).isNull();
    }
    @Test void onlyStaffOnTheirOwnDeviceAndShiftCanWriteTheName() {
        var pc=staff(55,"pc_label5");
        assertThatThrownBy(()->customerLabel(pc,"pc_other","山田")).isInstanceOf(Exception.class);     // 別の PC 端末鍵では通らない
        when(terminals.lockStaff(pc,"pc_label5")).thenReturn(principal);
        assertThatThrownBy(()->customerLabel(pc,"pc_label5","山田")).hasMessage("NOT_AUTHORIZED");   // 外場の主体（外場の鍵）は書けない
        var other=new SharedWorkPrincipal("STAFF","56","pc_label6",null,UUID.randomUUID(),"TEST");var a=new CurrentActor(56L,"synthetic","synthetic","OPERATOR",Set.of());
        jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF','56','pc_label6')");when(terminals.lockStaff(a,"pc_label6")).thenReturn(other);
        assertThatThrownBy(()->customerLabel(a,"pc_label6","山田")).hasMessage("NOT_AUTHORIZED");      // 別のシフトの作業は見えない（404）
        assertThat(storedLabel()).isNull();
    }

    // ---- 初回印刷で閉じる ----
    @Test void firstPrintFinalizesTheWorkEndsAnOpenReturnAndKeepsThePcTabRegistered() {
        var pc=staff(51,"pc_print");submit();returnToField(pc,"pc_print");
        var r=markPrinted(pc,"pc_print",900);
        assertThat(lifecycle()).isEqualTo("final");assertThat(r.path("printed").path("slipId").asLong()).isEqualTo(900);assertThat(r.path("printed").path("slipNo").asLong()).isEqualTo(101500);
        assertThat(r.path("printed").path("voided").asBoolean()).isFalse();
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=900");   // 履歴の「作廃（内場）」（D 草稿 v5）
        assertThat(fieldExtras(work).path("items").get(0).path("printed").path("voided").asBoolean()).isTrue();
        jdbc.update("UPDATE slips SET status=NULL WHERE id=900");
        assertThat(r.path("returned").isNull()).isTrue();assertThat(r.path("lastReturn").path("endedKind").asText()).isEqualTo("PRINTED");   // 戻したままでも印刷は止めない
        var e=lastEvent();assertThat(e.path("type").asText()).isEqualTo("lifecycleChanged");assertThat(e.path("payload").path("lifecycle").asText()).isEqualTo("final");
        assertThat(e.path("patch").path("atCursor").path("seq").asLong()).isEqualTo(seq());
        long after=seq();assertThat(markPrinted(pc,"pc_print",900).path("printed").path("slipId").asLong()).isEqualTo(900);assertThat(seq()).isEqualTo(after);  // 再印刷は何もしない
        // PC の 3 秒輪詢が「外場で削除」と誤らない
        byte[] reg=enc(object("wireVersion","field-producer/1","deviceKey","pc_print","clientSessionKey","synthetic-pc","workId",work.toString()));
        assertThat(parse(tx.execute(s->pcTabs.register(pc,reg))).path("registered").asBoolean()).isTrue();
        assertThatThrownBy(()->returnToField(pc,"pc_print")).hasMessage("WORK_NOT_EDITABLE");    // 印刷後は戻せない
        assertThatThrownBy(()->remark("x")).hasMessage("WORK_NOT_EDITABLE");
    }
    @Test void printOfADiscardedWorkOrUnknownSlipIsRefused() {
        var pc=staff(52,"pc_print2");
        assertThatThrownBy(()->markPrinted(pc,"pc_print2",999)).hasMessage("SLIP_NOT_FOUND");assertThat(lifecycle()).isEqualTo("open");
        jdbc.update("UPDATE shared_works SET lifecycle='final'");
        assertThatThrownBy(()->markPrinted(pc,"pc_print2",900)).hasMessage("ALREADY_FINAL");
        byte[] reg=enc(object("wireVersion","field-producer/1","deviceKey","pc_print2","clientSessionKey","synthetic-pc","workId",work.toString()));
        assertThatThrownBy(()->tx.execute(s->pcTabs.register(pc,reg))).hasMessage("WORK_NOT_EDITABLE");   // 印刷で閉じたのでない final は従来どおり
    }

    // ---- 「同じ荷 → この外場の作業を閉じる」（D 草稿 2uR4VHGv・大王 10-20） ----
    @Test void closingAsTheSameLoadFinalizesWithoutASlipEndsAnOpenReturnAndHistoryNamesTheSlip() {
        var pc=staff(71,"pc_same");submit();returnToField(pc,"pc_same");printSlip(910,101510,"PRINTED");
        var r=closeSameLoad(pc,"pc_same",910);
        assertThat(lifecycle()).isEqualTo("final");
        assertThat(r.path("printed").isNull()).isTrue();                                            // 伝票にはしない（印刷の記録を作らない）
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_print_finals",Long.class)).isZero();
        assertThat(r.path("returned").isNull()).isTrue();assertThat(r.path("lastReturn").path("endedKind").asText()).isEqualTo("CANCELLED");
        var e=lastEvent();assertThat(e.path("type").asText()).isEqualTo("lifecycleChanged");assertThat(e.path("payload").path("lifecycle").asText()).isEqualTo("final");
        String why=jdbc.queryForObject("SELECT reason_json_text FROM shared_work_mutations WHERE work_id=? AND action='discardWork'",String.class,work);
        assertThat(parse(why.getBytes()).path("kind").asText()).isEqualTo("OFFICE_SAME_LOAD");assertThat(parse(why.getBytes()).path("slipNo").asLong()).isEqualTo(101510);
        var item=history("2026-10-18").path("items").get(0);
        assertThat(item.path("outcome").asText()).isEqualTo("closedSameLoad");assertThat(item.path("closedSlipNo").asLong()).isEqualTo(101510);
        long after=seq();closeSameLoad(pc,"pc_same",910);assertThat(seq()).isEqualTo(after);          // 再試行は何もしない
        assertThatThrownBy(()->markPrinted(pc,"pc_same",900)).hasMessage("ALREADY_FINAL");          // 閉じた後は伝票にならない
        assertThatThrownBy(()->remark("x")).hasMessage("WORK_NOT_EDITABLE");
    }
    @Test void closingAsTheSameLoadNeedsAPrintedLiveSlipAndAnOpenWork() {
        var pc=staff(72,"pc_same2");submit();
        assertThatThrownBy(()->closeSameLoad(pc,"pc_same2",999)).hasMessage("SLIP_NOT_FOUND");
        assertThatThrownBy(()->closeSameLoad(pc,"pc_same2",900)).hasMessage("SLIP_NOT_PRINTED");     // 未印刷（下書き）
        printSlip(911,101511,"VOID");assertThatThrownBy(()->closeSameLoad(pc,"pc_same2",911)).hasMessage("SLIP_NOT_PRINTED");   // 作廃
        assertThat(lifecycle()).isEqualTo("open");
        when(terminals.lockStaff(pc,"pc_same2")).thenReturn(principal);printSlip(912,101512,"PRINTED");
        assertThatThrownBy(()->closeSameLoad(pc,"pc_same2",912)).hasMessage("NOT_AUTHORIZED");      // 外場の主体は内場の操作をできない
        assertThat(lifecycle()).isEqualTo("open");
    }
    // 帯が古い・手で作った要求の伝票 id でも、取り返しのつかない final にしない（#1000 Codex P2）: 後端が黄帯と同じ条件で確かめ直す
    @Test void closingAsTheSameLoadRechecksTheBandConditionsOnTheServer() {
        var pc=staff(75,"pc_same5");submit();
        printSlip(920,101520,"PRINTED");jdbc.update("UPDATE slips SET plate_no='4321' WHERE id=920");                    // 伝票の車番が直された
        printSlip(921,101521,"PRINTED");jdbc.update("UPDATE slips SET transaction_date=? WHERE id=921",JstBusinessDate.today().minusDays(1).atTime(23,59));   // 昨日
        printSlip(922,101522,"PRINTED");jdbc.update("UPDATE slips SET is_test=TRUE WHERE id=922");                         // テストの回
        printSlip(923,101523,"PRINTED");jdbc.update("UPDATE slips SET continuation_of_slip_id=920 WHERE id=923");          // 続きの 2 枚目
        printSlip(924,101524,"PRINTED");jdbc.update("INSERT INTO vba_sync_logs VALUES (101524,'CREATED')");               // Excel 由来
        printSlip(925,101525,"PRINTED");jdbc.update("UPDATE slips SET transaction_date=? WHERE id=925",JstBusinessDate.today().plusDays(1).atStartOfDay());   // 明日の 0 時
        for(long id:List.of(920L,921L,922L,923L,924L,925L))
            assertThatThrownBy(()->closeSameLoad(pc,"pc_same5",id)).as("slip %d",id).hasMessage("SLIP_NOT_SAME_PLATE_TODAY");
        assertThat(lifecycle()).isEqualTo("open");
        printSlip(926,101526,"PRINTED");jdbc.update("UPDATE slips SET transaction_date=? WHERE id=926",JstBusinessDate.today().atStartOfDay());   // 今日の 0 時ちょうどは今日
        jdbc.update("UPDATE slips SET plate_no='0' WHERE id=926");jdbc.update("UPDATE shared_works SET metadata_json_text=? WHERE id=?","{\"plate\":{\"number\":\"0\",\"region\":null,\"class\":null,\"kana\":null},\"vehicleHint\":null}",work);
        assertThatThrownBy(()->closeSameLoad(pc,"pc_same5",926)).hasMessage("SLIP_NOT_SAME_PLATE_TODAY");     // 車なしの 0 は車番ではない
        jdbc.update("UPDATE slips SET plate_no='1234' WHERE id=926");jdbc.update("UPDATE shared_works SET metadata_json_text=? WHERE id=?","{\"plate\":{\"number\":\" 1234 \",\"region\":null,\"class\":null,\"kana\":null},\"vehicleHint\":null}",work);
        closeSameLoad(pc,"pc_same5",926);assertThat(lifecycle()).isEqualTo("final");
    }
    // 印刷の記録（shared_work_print_finals）が在れば、作業がまだ final に見えても「同じ荷」では閉じない（#990 A 存活変異 b_printfinal）:
    // lifecycle だけを見ると、印刷済みの作業に OFFICE_SAME_LOAD の理由を上書きし、履歴が「閉じた」と「印刷した」の二つを言う。
    @Test void aWorkWithAPrintRecordIsNotClosedAsTheSameLoadEvenIfItStillLooksOpen() {
        var pc=staff(74,"pc_same4");submit();printSlip(914,101514,"PRINTED");markPrinted(pc,"pc_same4",900);
        jdbc.update("UPDATE shared_works SET lifecycle='open' WHERE id=?",work);long before=seq();
        assertThatThrownBy(()->closeSameLoad(pc,"pc_same4",914)).hasMessage("ALREADY_FINAL");
        assertThat(seq()).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_mutations WHERE work_id=? AND action='discardWork'",Long.class,work)).isZero();
    }
    @Test void aPrintedOrFieldDiscardedWorkCannotBeClosedAsTheSameLoad() {
        var pc=staff(73,"pc_same3");submit();printSlip(913,101513,"PRINTED");markPrinted(pc,"pc_same3",900);
        assertThatThrownBy(()->closeSameLoad(pc,"pc_same3",913)).hasMessage("ALREADY_FINAL");
        assertThat(history("2026-10-18").path("items").get(0).path("outcome").asText()).isEqualTo("printed");
        UUID other=UUID.randomUUID();seedWork(other,shift,2);jdbc.update("UPDATE shared_works SET lifecycle='final' WHERE id=?",other);   // 外場が削除した
        byte[] body=enc(object("wireVersion","field-launch/1","deviceKey","pc_same3","workId",other.toString(),"slipId",913L));
        assertThatThrownBy(()->tx.execute(s->launch.closeSameLoad(pc,body))).hasMessage("ALREADY_FINAL");
        assertThat(history("2026-10-18").path("items").get(1).path("outcome").asText()).isEqualTo("discarded");
        assertThat(history("2026-10-18").path("items").get(1).path("closedSlipNo").isNull()).isTrue();
    }

    // ---- 戻し中に強制印刷（伝票の mark-printed に乗せる・D 草稿 v2・大王 10-19） ----
    @Test void forcedPrintWhileReturnedFinalizesFromTheSlipWithoutThePcKey() {
        var pc=staff(71,"pc_forced");submit();returnToField(pc,"pc_forced");
        // PC は鍵を失っている（ブラウザを閉じた）—— 後端がこの操作員の鍵をその班次から取る
        var p=new SharedWorkPrincipal("STAFF","71","pc_forced",null,shift,"TEST");when(terminals.staffForShift(pc,shift)).thenReturn(p);
        var r=parse(tx.execute(s->launch.markPrintedFromSlip(pc,work,900))).path("result");
        assertThat(lifecycle()).isEqualTo("final");assertThat(r.path("printed").path("slipNo").asLong()).isEqualTo(101500);
        assertThat(r.path("returned").isNull()).isTrue();assertThat(r.path("lastReturn").path("endedKind").asText()).isEqualTo("PRINTED");   // 外場はこれで「強制印刷」と分かる
        assertThat(r.path("lastReturn").path("printedSeen").isNull()).isTrue();   // 位置を送らない PC（旧版）—— 外場は戻した後の直しを全部数える
        assertThat(lastEvent().path("type").asText()).isEqualTo("lifecycleChanged");
        assertThat(jdbc.queryForObject("SELECT device_key FROM shared_work_print_finals WHERE work_id=?",String.class,work)).isEqualTo("pc_forced");
        long after=seq();parse(tx.execute(s->launch.markPrintedFromSlip(pc,work,900)));assertThat(seq()).isEqualTo(after);   // 再印刷・PC の取り直しは何もしない
        // 外場が読む付帯事実: 印刷の記録＋最後の戻しが PRINTED（＝戻したまま内場が強制印刷した）
        var x=fieldExtras(work).path("items").get(0);
        assertThat(x.path("printed").path("slipId").asLong()).isEqualTo(900);assertThat(x.path("lastReturn").path("endedKind").asText()).isEqualTo("PRINTED");
        assertThat(x.path("printed").path("forcedAtMs").isNull()).isTrue();   // 控えに強制印刷の印が無い伝票 —— 外場は届いた時刻で出す
    }
    // ---- 外場の「強制印刷されました（12:42）」は紙・PC の帯と同じ刷った時刻（総司令 P3・T 実測 10-19） ----
    @Test void theFieldIsToldWhenThePaperWasForcePrintedNotWhenTheMarkArrived() {
        jdbc.update("UPDATE slips SET transaction_profile_choice=? WHERE id=900","{\"generatedBy\":\"FORCED_PRINT\",\"forcedAt\":\"2026-10-19T12:42:05.123456\",\"forcedBy\":\"x\"}");
        var pc=staff(76,"pc_at");submit();returnToField(pc,"pc_at");
        when(terminals.staffForShift(pc,shift)).thenReturn(new SharedWorkPrincipal("STAFF","76","pc_at",null,shift,"TEST"));
        parse(tx.execute(s->launch.markPrintedFromSlip(pc,work,900)));
        var printed=fieldExtras(work).path("items").get(0).path("printed");
        long paper=java.time.LocalDateTime.of(2026,10,19,12,42,5,123_000_000).atZone(java.time.ZoneId.of("Asia/Tokyo")).toInstant().toEpochMilli();
        assertThat(printed.path("forcedAtMs").asLong()).isEqualTo(paper);
        assertThat(printed.path("printedAtMs").asLong()).isNotEqualTo(paper);   // 届いた時刻は別に残す
    }
    @Test void onlyAReadableForcedPrintTimeIsPassedOn() {
        assertThat(CounterTransactionProfileService.forcedAtMs(null)).isNull();
        assertThat(CounterTransactionProfileService.forcedAtMs("{\"generatedBy\":\"PC\",\"forcedAt\":\"2026-10-19T12:42\"}")).isNull();
        assertThat(CounterTransactionProfileService.forcedAtMs("{\"generatedBy\":\"FORCED_PRINT\",\"forcedAt\":\"昨日\"}")).isNull();
        assertThat(CounterTransactionProfileService.forcedAtMs("{\"generatedBy\":\"FORCED_PRINT\"}")).isNull();
        assertThat(CounterTransactionProfileService.forcedAtMs("{\"note\":\"FORCED_PRINT\",\"forcedAt\":\"2026-10-19T12:42\"}")).isNull();   // 印が別の欄にあるだけ
        assertThat(CounterTransactionProfileService.forcedAtMs("{\"generatedBy\":\"FORCED_PRINT\",\"forcedAt\":\"2026-10-19T12:42\"}"))
            .isEqualTo(java.time.Instant.parse("2026-10-19T03:42:00Z").toEpochMilli());   // JST
    }
    // ---- 強制印刷の時点で PC が取り込んでいた外場の位置（V164・T 実測 10-19 A） ----
    @Test void forcedPrintKeepsWhereThePcHadReadTheFieldSoTheFieldCountsOnlyLaterEdits() {
        var pc=staff(73,"pc_seen");submit();returnToField(pc,"pc_seen");
        when(terminals.staffForShift(pc,shift)).thenReturn(new SharedWorkPrincipal("STAFF","73","pc_seen",null,shift,"TEST"));
        long at=seq();
        var r=parse(tx.execute(s->launch.markPrintedFromSlip(pc,work,900,new FieldLaunchService.SeenCursor(1,at)))).path("result");
        assertThat(r.path("lastReturn").path("printedSeen").path("epoch").asLong()).isEqualTo(1);
        assertThat(r.path("lastReturn").path("printedSeen").path("seq").asLong()).isEqualTo(at);
        var x=fieldExtras(work).path("items").get(0).path("lastReturn");
        assertThat(x.path("endedKind").asText()).isEqualTo("PRINTED");assertThat(x.path("printedSeen").path("seq").asLong()).isEqualTo(at);
    }
    @Test void aSeenPositionAheadOfTheWorkOrMissingIsNotKeptSoTheFieldCountsEveryEdit() {
        var pc=staff(74,"pc_seen2");submit();returnToField(pc,"pc_seen2");
        when(terminals.staffForShift(pc,shift)).thenReturn(new SharedWorkPrincipal("STAFF","74","pc_seen2",null,shift,"TEST"));
        long at=seq();
        var r=parse(tx.execute(s->launch.markPrintedFromSlip(pc,work,900,new FieldLaunchService.SeenCursor(1,at+1)))).path("result");   // 後端より先＝取り違え
        assertThat(r.path("lastReturn").path("endedKind").asText()).isEqualTo("PRINTED");
        assertThat(r.path("lastReturn").has("printedSeen")).isTrue();assertThat(r.path("lastReturn").path("printedSeen").isNull()).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_field_returns WHERE work_id=? AND printed_seen_seq IS NOT NULL",Integer.class,work)).isZero();
    }
    @Test void aSeenPositionFromAnotherEpochAheadOrNegativeIsNotKept() {
        var pc=staff(75,"pc_seen3");submit();returnToField(pc,"pc_seen3");
        when(terminals.staffForShift(pc,shift)).thenReturn(new SharedWorkPrincipal("STAFF","75","pc_seen3",null,shift,"TEST"));
        parse(tx.execute(s->launch.markPrintedFromSlip(pc,work,900,new FieldLaunchService.SeenCursor(2,0))));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_field_returns WHERE work_id=? AND printed_seen_seq IS NOT NULL",Integer.class,work)).isZero();
    }
    @Test void aNegativeSeenIsNotKeptAndDoesNotStopThePrint() {
        var pc=staff(77,"pc_seen5");submit();returnToField(pc,"pc_seen5");
        when(terminals.staffForShift(pc,shift)).thenReturn(new SharedWorkPrincipal("STAFF","77","pc_seen5",null,shift,"TEST"));
        parse(tx.execute(s->launch.markPrintedFromSlip(pc,work,900,new FieldLaunchService.SeenCursor(1,-1))));   // 列の CHECK に当てて印刷の記録ごと落とさない
        assertThat(lifecycle()).isEqualTo("final");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_field_returns WHERE work_id=? AND ended_kind='PRINTED' AND printed_seen_seq IS NULL",Integer.class,work)).isEqualTo(1);
    }
    @Test void anOlderEpochSeenIsKept() {
        var pc=staff(76,"pc_seen4");submit();returnToField(pc,"pc_seen4");
        jdbc.update("UPDATE shared_works SET epoch=3 WHERE id=?",work);
        when(terminals.staffForShift(pc,shift)).thenReturn(new SharedWorkPrincipal("STAFF","76","pc_seen4",null,shift,"TEST"));
        parse(tx.execute(s->launch.markPrintedFromSlip(pc,work,900,new FieldLaunchService.SeenCursor(2,999))));
        assertThat(jdbc.queryForObject("SELECT printed_seen_epoch FROM shared_work_field_returns WHERE work_id=? AND ended_kind='PRINTED'",Long.class,work)).isEqualTo(2);
    }
    @Test void forcedPrintFromTheSlipRefusesUnknownWorksFieldPrincipalsAndEndedWorks() {
        var pc=staff(72,"pc_forced2");
        assertThatThrownBy(()->tx.execute(s->launch.markPrintedFromSlip(pc,UUID.randomUUID(),900))).hasMessage("NOT_AUTHORIZED");
        when(terminals.staffForShift(pc,shift)).thenReturn(principal);   // 外場の主体は内場の印刷を名乗れない
        assertThatThrownBy(()->tx.execute(s->launch.markPrintedFromSlip(pc,work,900))).hasMessage("NOT_AUTHORIZED");
        when(terminals.staffForShift(pc,shift)).thenReturn(new SharedWorkPrincipal("STAFF","72","pc_forced2",null,shift,"TEST"));
        assertThatThrownBy(()->tx.execute(s->launch.markPrintedFromSlip(pc,work,999))).hasMessage("SLIP_NOT_FOUND");assertThat(lifecycle()).isEqualTo("open");
        jdbc.update("UPDATE shared_works SET lifecycle='final'");
        assertThatThrownBy(()->tx.execute(s->launch.markPrintedFromSlip(pc,work,900))).hasMessage("ALREADY_FINAL");
    }

    // ---- 按日期の履歴 ----
    @Test void historyListsTheDayIncludingPrintedAndDiscardedButNotOtherModesOrDays() {
        var pc=staff(61,"pc_hist");remark("メモ");submit();markPrinted(pc,"pc_hist",900);
        UUID discarded=UUID.randomUUID(),live=UUID.randomUUID(),liveShift=UUID.randomUUID(),yesterday=UUID.randomUUID();
        seedWork(discarded,shift,2);jdbc.update("UPDATE shared_works SET lifecycle='final' WHERE id=?",discarded);
        jdbc.update("INSERT INTO counter_shifts VALUES (?,'LIVE')",liveShift);seedWork(live,liveShift,3);
        seedWork(yesterday,shift,4);jdbc.update("UPDATE shared_works SET call_date=DATE '2026-10-17' WHERE id=?",yesterday);
        var h=history("2026-10-18");
        assertThat(h.path("date").asText()).isEqualTo("2026-10-18");assertThat(h.path("truncated").asBoolean()).isFalse();
        var items=h.path("items");assertThat(items).hasSize(2);
        var first=items.get(0);assertThat(first.path("workId").asText()).isEqualTo(work.toString());assertThat(first.path("outcome").asText()).isEqualTo("printed");
        assertThat(first.path("callNumber").asLong()).isEqualTo(1);assertThat(first.path("plate").path("number").asText()).isEqualTo("1234");
        assertThat(first.path("remark").path("text").asText()).isEqualTo("メモ");assertThat(first.path("sentAtMs").isNumber()).isTrue();
        assertThat(first.path("lines")).hasSize(1);assertThat(first.path("lines").get(0).path("readings").get(0).path("readingId").asText()).isEqualTo("reading-1");assertThat(first.path("lines").get(0).path("readings").get(0).path("recordedDecimal").asText()).isEqualTo("70");
        assertThat(items.get(1).path("outcome").asText()).isEqualTo("discarded");assertThat(items.get(1).path("sentAtMs").isNull()).isTrue();
        assertThat(history("2026-10-17").path("items")).hasSize(1);
        assertThatThrownBy(()->history("2026-13-40")).hasMessage("INVALID_SCHEMA");assertThatThrownBy(()->history("20261018")).hasMessage("INVALID_SCHEMA");
    }
    @Test void historyPagesWithANextCursorSoEveryWorkOfTheDayCanBeRead() {
        // 同じ呼出番号が別のシフトにあっても、呼出番号＋id の順で切るので飛ばさない・重ねない（Codex 査読 P2：301 件目以降が読めなかった）
        UUID other=UUID.randomUUID(),a=UUID.randomUUID(),b=UUID.randomUUID(),c=UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts VALUES (?,'TEST')",other);
        seedWork(a,shift,2);seedWork(b,other,2);seedWork(c,other,1);
        launch.historyPage=1;
        try {
            List<String> seen=new ArrayList<>();
            var page=history("2026-10-18");int pages=1;
            while(pages<10) {   // 札が壊れて同じ頁を返し続けても試験は止まる
                page.path("items").forEach(i->seen.add(i.path("workId").asText()));
                if(page.path("next").isNull()) {assertThat(page.path("truncated").asBoolean()).isFalse();break;}
                assertThat(page.path("truncated").asBoolean()).isTrue();
                page=historyAfter("2026-10-18",page.path("next").asText());pages++;
            }
            assertThat(pages).isEqualTo(4);
            assertThat(seen).hasSize(4).doesNotHaveDuplicates().containsExactlyInAnyOrder(work.toString(),a.toString(),b.toString(),c.toString());
            assertThat(seen.subList(0,2)).containsExactlyInAnyOrder(work.toString(),c.toString());   // 呼出番号 1 の 2 件が先
        } finally {launch.historyPage=FieldLaunchService.HISTORY_MAX;}
        assertThat(history("2026-10-18").path("next").isNull()).isTrue();
        assertThatThrownBy(()->historyAfter("2026-10-18","x")).hasMessage("INVALID_SCHEMA");
        assertThatThrownBy(()->historyAfter("2026-10-18","1:"+UUID.randomUUID().toString().toUpperCase())).hasMessage("INVALID_SCHEMA");
    }
    JsonNode discardByField(){
        byte[] body=enc(object("wireVersion","field-producer/1","deviceKey",device,"clientSessionKey","synthetic-launch","command",object("type","discardWork","requestId","discard-"+UUID.randomUUID(),"workId",work.toString(),"epoch",1L,"clientSeq",clientSeq++,"expectedWorkSeq",seq(),"payload",object("pendingContext",null))));
        return parse(tx.execute(s->producer.write("synthetic",body))).path("result");
    }
    @Test void extrasTellTheFieldWhetherThePcHasOpenedTheWork() {   // 削除の確認「内場で開いています」（D 草稿 v5）
        submit();assertThat(fieldExtras(work).path("items").get(0).path("pcOpened").asBoolean()).isFalse();
        var pc=staff(52,"pc_open");
        byte[] reg=enc(object("wireVersion","field-producer/1","deviceKey","pc_open","clientSessionKey","synthetic-pc","workId",work.toString()));
        tx.execute(s->pcTabs.register(pc,reg));
        assertThat(fieldExtras(work).path("items").get(0).path("pcOpened").asBoolean()).isTrue();
    }
    @Test void aFieldDeletionNamesTheTerminalAndTheTimeInExtrasAndHistory() {
        UUID reg=UUID.randomUUID();jdbc.update("INSERT INTO registered_terminals VALUES (?,'DT3-1')",reg);
        jdbc.update("INSERT INTO field_terminals VALUES (?,'旧い名',?)",UUID.fromString(principal.id()),reg);
        submit();
        var before=fieldExtras(work).path("items").get(0);
        assertThat(before.path("sentAtMs").isNumber()).isTrue();assertThat(before.path("deleted").isNull()).isTrue();
        assertThat(discardByField().path("outcome").asText()).isEqualTo("accepted");
        var deleted=fieldExtras(work).path("items").get(0).path("deleted");
        assertThat(deleted.path("kind").asText()).isEqualTo("FIELD");assertThat(deleted.path("by").asText()).isEqualTo("DT3-1");assertThat(deleted.path("atMs").isNumber()).isTrue();
        var item=history("2026-10-18").path("items").get(0);
        assertThat(item.path("outcome").asText()).isEqualTo("discarded");assertThat(item.path("deleted").path("by").asText()).isEqualTo("DT3-1");
        assertThat(item.path("sentAtMs").isNumber()).isTrue();
        // 登録名が無い端末は配対時の名
        jdbc.update("UPDATE field_terminals SET registered_terminal_id=NULL");
        assertThat(fieldExtras(work).path("items").get(0).path("deleted").path("by").asText()).isEqualTo("旧い名");
    }
    @Test void aDiscardRecordOnAWorkThatIsNotFinalIsNotADeletion() {   // 消した事実は lifecycle='final' のときだけ（A #1067 変異 deletedOf）
        submit();
        assertThat(discardByField().path("outcome").asText()).isEqualTo("accepted");
        assertThat(fieldExtras(work).path("items").get(0).path("deleted").isNull()).isFalse();
        jdbc.update("UPDATE shared_works SET lifecycle='open' WHERE id=?",work);
        assertThat(fieldExtras(work).path("items").get(0).path("deleted").isNull()).isTrue();
    }
    @Test void anAdminForceEndNamesTheOperatorAndASameLoadCloseIsNotADeletion() {
        var admin=new CurrentActor(81L,"synthetic","synthetic","ADMIN",Set.of());var p=new SharedWorkPrincipal("STAFF","81","pc_admin",null,shift,"TEST");
        when(terminals.lockStaff(admin,"pc_admin")).thenReturn(p);jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF','81','pc_admin')");
        jdbc.update("INSERT INTO sw_principals VALUES ('STAFF','81',81)");jdbc.update("INSERT INTO operators VALUES (81,'鈴木')");
        tx.execute(s->pcTabs.adminForceEnd(admin,enc(object("wireVersion","field-producer/1","deviceKey","pc_admin","workId",work.toString()))));
        var deleted=history("2026-10-18").path("items").get(0).path("deleted");
        assertThat(deleted.path("kind").asText()).isEqualTo("ADMIN");assertThat(deleted.path("by").asText()).isEqualTo("鈴木");
        UUID other=UUID.randomUUID();seedWork(other,shift,2);work=other;
        var pc=staff(74,"pc_same4");submit();printSlip(914,101514,"PRINTED");closeSameLoad(pc,"pc_same4",914);
        var same=history("2026-10-18").path("items").get(1);
        assertThat(same.path("outcome").asText()).isEqualTo("closedSameLoad");assertThat(same.path("deleted").isNull()).isTrue();
    }
    @Test void historyOutcomeShowsReturnedAndWeighing() {
        var pc=staff(62,"pc_hist2");
        assertThat(history("2026-10-18").path("items").get(0).path("outcome").asText()).isEqualTo("weighing");
        submit();assertThat(history("2026-10-18").path("items").get(0).path("outcome").asText()).isEqualTo("sent");
        returnToField(pc,"pc_hist2");assertThat(history("2026-10-18").path("items").get(0).path("outcome").asText()).isEqualTo("returned");
    }

    // ---- 戻した札を内場で閉じる「この来場を終わらせる」（大王 2026-10-24 問答卡「关时问一句」） ----
    @Test void officeCloseEndsAReturnedWorkAndTheFieldSeesAnOfficeDeletionByName() {
        var pc=staff(91,"pc_office");jdbc.update("INSERT INTO sw_principals VALUES ('STAFF','91',91)");jdbc.update("INSERT INTO operators VALUES (91,'佐藤')");
        submit();returnToField(pc,"pc_office");
        var r=officeClose(pc,"pc_office");
        assertThat(lifecycle()).isEqualTo("final");
        assertThat(r.path("returned").isNull()).isTrue();assertThat(r.path("lastReturn").path("endedKind").asText()).isEqualTo("CANCELLED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_print_finals",Long.class)).isZero();   // 伝票にはしない
        var e=lastEvent();assertThat(e.path("type").asText()).isEqualTo("lifecycleChanged");assertThat(e.path("payload").path("lifecycle").asText()).isEqualTo("final");
        String why=jdbc.queryForObject("SELECT reason_json_text FROM shared_work_mutations WHERE work_id=? AND action='discardWork'",String.class,work);
        assertThat(parse(why.getBytes()).path("kind").asText()).isEqualTo("OFFICE_CLOSE");
        var deleted=fieldExtras(work).path("items").get(0).path("deleted");
        assertThat(deleted.path("kind").asText()).isEqualTo("OFFICE");assertThat(deleted.path("by").asText()).isEqualTo("佐藤");
        assertThat(history("2026-10-18").path("items").get(0).path("outcome").asText()).isEqualTo("ended");
        long after=seq();officeClose(pc,"pc_office");assertThat(seq()).isEqualTo(after);                 // 再試行は何もしない
        assertThatThrownBy(()->markPrinted(pc,"pc_office",900)).hasMessage("ALREADY_FINAL");
    }
    @Test void officeCloseFromAReturnedTabStillNeedsAnOpenReturnSoAResendIsNotEndedUnseen() {
        var pc=staff(96,"pc_office6");
        assertThatThrownBy(()->officeClose(pc,"pc_office6")).hasMessage("NOT_RETURNED");                 // 戻した札の口は戻しが要る
        submit();returnToField(pc,"pc_office6");submit();                                                 // 一問の間に外場が直して送り直した
        assertThatThrownBy(()->officeClose(pc,"pc_office6")).hasMessage("NOT_RETURNED");                 // 送り直した中身を見ずに終わらせない
        assertThat(lifecycle()).isEqualTo("open");
        assertThatThrownBy(()->tx.execute(t->launch.officeClose(pc,enc(object("wireVersion","field-launch/1","deviceKey","pc_office6","workId",work.toString(),"open",false)))))
            .hasMessage("INVALID_SCHEMA");
    }
    @Test void officeCloseRefusesWorkWithASlipButNoLongerNeedsAReturn() {
        var pc=staff(92,"pc_office2");
        submit();returnToField(pc,"pc_office2");
        jdbc.update("INSERT INTO shared_work_core_bindings(work_id) VALUES (?)",work);
        assertThatThrownBy(()->officeClose(pc,"pc_office2")).hasMessage("WORK_HAS_ASSOCIATIONS");        // 伝票へ結び付いた痕
        jdbc.update("DELETE FROM shared_work_core_bindings");
        when(terminals.lockStaff(pc,"pc_office2")).thenReturn(principal);
        assertThatThrownBy(()->officeClose(pc,"pc_office2")).hasMessage("NOT_AUTHORIZED");               // 外場の主体は内場の操作をできない
        assertThat(lifecycle()).isEqualTo("open");
    }
    // ---- 普通の外場の標签を閉じるときも「この来場を終わらせる」（裁定 145〔仮番〕・大王 2026-10-26「关闭时问一句」） ----
    @Test void officeCloseEndsANormalTabThatWasNeverReturned() {
        var pc=staff(94,"pc_office4");jdbc.update("INSERT INTO sw_principals VALUES ('STAFF','94',94)");jdbc.update("INSERT INTO operators VALUES (94,'鈴木')");
        officeCloseOpen(pc,"pc_office4");                                                                    // 未送信・戻していない
        assertThat(lifecycle()).isEqualTo("final");
        var deleted=fieldExtras(work).path("items").get(0).path("deleted");
        assertThat(deleted.path("kind").asText()).isEqualTo("OFFICE");assertThat(deleted.path("by").asText()).isEqualTo("鈴木");   // 外場は「内場で N を閉じました」
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_field_returns",Long.class)).isZero();
        UUID other=UUID.randomUUID();seedWork(other,shift,2);work=other;submit();                         // 送信済み（戻していない）も同じ
        officeCloseOpen(pc,"pc_office4");assertThat(lifecycle()).isEqualTo("final");
    }
    @Test void officeCloseRefusesWhileALiveSlipIsLinkedButNotAfterItWasVoided() {
        var pc=staff(95,"pc_office5");
        jdbc.update("INSERT INTO slips(id,slip_no,status) VALUES (901,101501,'SAVED')");
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),null,901);
        assertThatThrownBy(()->officeCloseOpen(pc,"pc_office5")).hasMessage("WORK_HAS_ASSOCIATIONS");        // 保存した伝票がまだ生きている
        assertThat(lifecycle()).isEqualTo("open");
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=901");
        officeCloseOpen(pc,"pc_office5");assertThat(lifecycle()).isEqualTo("final");
    }
    // ---- PC が fieldWorkId を付けない普通の印刷・記入でも来場を閉じる（裁定 116・大王 2026-10-30「内场印完记完，外场还能改」） ----
    boolean markLinked(CurrentActor a,long slip){return Boolean.TRUE.equals(tx.execute(s->launch.markPrintedFromLinkedSlip(a,slip)));}
    @Test void printingTheLinkedFirstSlipClosesTheWorkWithoutAFieldWorkId() {
        var pc=voidActor(110);
        jdbc.update("INSERT INTO slips(id,slip_no,status) VALUES (910,101510,'SAVED')");
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),null,910);
        assertThat(markLinked(pc,910)).isFalse();assertThat(lifecycle()).isEqualTo("open");              // 保存しただけ（未印刷）では閉じない
        jdbc.update("UPDATE slips SET status='PRINTED' WHERE id=910");
        assertThat(markLinked(pc,910)).isTrue();
        assertThat(lifecycle()).isEqualTo("final");
        assertThat(jdbc.queryForObject("SELECT slip_no FROM shared_work_print_finals WHERE work_id=?",Long.class,work)).isEqualTo(101510L);
        assertThat(lastEvent().path("type").asText()).isEqualTo("lifecycleChanged");
        long after=seq();jdbc.update("UPDATE slips SET status='LEDGER_CONFIRMED' WHERE id=910");
        assertThat(markLinked(pc,910)).isFalse();assertThat(seq()).isEqualTo(after);                    // 続く記入（二度目）は何もしない
    }
    @Test void recordingTheLinkedSlipClosesAWorkThePrintLeftOpenEvenWhileReturned() {
        var pc=voidActor(111);
        submit();returnToField(staff(112,"pc_office12"),"pc_office12");
        jdbc.update("INSERT INTO slips(id,slip_no,status) VALUES (911,101511,'LEDGER_CONFIRMED')");
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),null,911);
        assertThat(markLinked(pc,911)).isTrue();
        assertThat(lifecycle()).isEqualTo("final");
        assertThat(jdbc.queryForObject("SELECT ended_kind FROM shared_work_field_returns WHERE work_id=?",String.class,work)).isEqualTo("PRINTED");
    }
    @Test void anUnlinkedContinuationOrAVoidedSlipDoesNotCloseTheWork() {
        var pc=voidActor(113);
        jdbc.update("INSERT INTO slips(id,slip_no,status) VALUES (913,101513,'PRINTED'),(914,101514,'PRINTED')");
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),913L,914);                                    // 続き伝票は結ばれない
        assertThat(markLinked(pc,914)).isFalse();assertThat(markLinked(pc,999)).isFalse();assertThat(lifecycle()).isEqualTo("open");
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),null,913);
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=913");
        assertThat(markLinked(pc,913)).isFalse();assertThat(lifecycle()).isEqualTo("open");              // 作廃は 145 の側
    }
    // ---- 交易履歴の作廃で来場も終わらせる（裁定 145〔仮番〕・大王 2026-10-26「关闭就是作废的话，同时关闭外场订单，同意」） ----
    CurrentActor voidActor(long id){var actor=new CurrentActor(id,"synthetic","synthetic","OPERATOR",Set.of());when(terminals.staffForShift(actor,shift)).thenReturn(new SharedWorkPrincipal("STAFF",Long.toString(id),"pc_void"+id,null,shift,"TEST"));jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF',?,?)",Long.toString(id),"pc_void"+id);return actor;}
    boolean endFromVoid(CurrentActor a,long slip){return Boolean.TRUE.equals(tx.execute(s->launch.endFromVoidedSlip(a,slip)));}
    @Test void voidingTheFirstSlipOfAnOpenWorkEndsTheWorkLikeAnOfficeClose() {
        var pc=voidActor(96);jdbc.update("INSERT INTO sw_principals VALUES ('STAFF','96',96)");jdbc.update("INSERT INTO operators VALUES (96,'高橋')");
        submit();returnToField(staff(97,"pc_office7"),"pc_office7");                                    // 戻し中でも終わらせる（戻しは CANCELLED）
        jdbc.update("INSERT INTO slips(id,slip_no,status) VALUES (902,101502,'SAVED')");
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),null,902);
        assertThat(endFromVoid(pc,902)).isFalse();assertThat(lifecycle()).isEqualTo("open");             // 作廃していない伝票では何もしない
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=902");
        assertThat(endFromVoid(pc,902)).isTrue();
        assertThat(lifecycle()).isEqualTo("final");
        assertThat(jdbc.queryForObject("SELECT ended_kind FROM shared_work_field_returns WHERE work_id=?",String.class,work)).isEqualTo("CANCELLED");
        var why=parse(jdbc.queryForObject("SELECT reason_json_text FROM shared_work_mutations WHERE work_id=? AND action='discardWork'",String.class,work).getBytes());
        assertThat(why.path("kind").asText()).isEqualTo("OFFICE_CLOSE");assertThat(why.path("voided").asBoolean()).isTrue();
        assertThat(why.path("slipId").asLong()).isEqualTo(902);assertThat(why.path("slipNo").asLong()).isEqualTo(101502);
        var e=lastEvent();assertThat(e.path("type").asText()).isEqualTo("lifecycleChanged");
        var deleted=fieldExtras(work).path("items").get(0).path("deleted");
        assertThat(deleted.path("kind").asText()).isEqualTo("OFFICE");assertThat(deleted.path("by").asText()).isEqualTo("高橋");
        long after=seq();assertThat(endFromVoid(pc,902)).isFalse();assertThat(seq()).isEqualTo(after);   // 二度目（一括の再送など）は何もしない
    }
    @Test void voidingAnUnlinkedContinuationOrAPrintedOrFinalWorkDoesNothing() {
        var pc=voidActor(98);
        jdbc.update("INSERT INTO slips(id,slip_no,status) VALUES (903,101503,'VOID'),(904,101504,'VOID')");
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),903L,904);                                    // 続き伝票は結ばない
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_slip_links",Long.class)).isZero();
        assertThat(endFromVoid(pc,904)).isFalse();assertThat(endFromVoid(pc,999)).isFalse();assertThat(lifecycle()).isEqualTo("open");
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),null,903);
        jdbc.update("INSERT INTO shared_work_print_finals(work_id,slip_id,slip_no,finalized_seq,actor_kind,actor_id_text,device_key,printed_at_ms) VALUES (?,903,101503,1,'STAFF','98','pc_void98',1)",work);
        long before=seq();assertThat(endFromVoid(pc,903)).isFalse();assertThat(seq()).isEqualTo(before);  // 印刷の記録がある来場は触らない
        jdbc.update("DELETE FROM shared_work_print_finals");jdbc.update("UPDATE shared_works SET lifecycle='final' WHERE id=?",work);
        assertThat(endFromVoid(pc,903)).isFalse();assertThat(seq()).isEqualTo(before);                    // もう終わった来場は触らない
    }
    @Test void linkingKeepsOnlyTheFirstSlipAndNeverThrows() {
        jdbc.update("INSERT INTO slips(id,slip_no,status) VALUES (905,101505,'SAVED'),(906,101506,'SAVED')");
        FieldSlipLinks.linkFirstSlip(jdbc,"not-a-uuid",null,905);                                         // 形が合わない
        FieldSlipLinks.linkFirstSlip(jdbc,UUID.randomUUID().toString(),null,905);                         // 無い来場
        FieldSlipLinks.linkFirstSlip(jdbc," ",null,905);FieldSlipLinks.linkFirstSlip(null,work.toString(),null,905);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_slip_links",Long.class)).isZero();
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),null,905);
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),null,906);                                     // 同じ来場の 2 枚目は書かない（例外も投げない）
        FieldSlipLinks.linkFirstSlip(jdbc,work.toString(),null,905);
        assertThat(jdbc.queryForList("SELECT slip_id FROM shared_work_slip_links WHERE work_id=?",Long.class,work)).containsExactly(905L);
    }
    @Test void officeCloseDoesNotOverwriteAFieldDeletionOrAPrint() {
        var pc=staff(93,"pc_office3");submit();returnToField(pc,"pc_office3");
        assertThat(discardByField().path("outcome").asText()).isEqualTo("accepted");long before=seq();
        assertThatThrownBy(()->officeClose(pc,"pc_office3")).hasMessage("ALREADY_FINAL");                 // 外場が先に消した
        assertThat(seq()).isEqualTo(before);assertThat(fieldExtras(work).path("items").get(0).path("deleted").path("kind").asText()).isEqualTo("FIELD");
        UUID other=UUID.randomUUID();seedWork(other,shift,2);work=other;
        submit();returnToField(pc,"pc_office3");jdbc.update("INSERT INTO shared_work_print_finals(work_id,slip_id,slip_no,finalized_seq,actor_kind,actor_id_text,device_key,printed_at_ms) VALUES (?,900,101500,1,'STAFF','93','pc_office3',1)",work);
        assertThatThrownBy(()->officeClose(pc,"pc_office3")).hasMessage("ALREADY_FINAL");                 // 印刷の記録がある
        assertThat(lifecycle()).isEqualTo("open");
    }

    // ---- 外場へ回す（PC の単を外場の来場にする・D 草稿 7ZMZzo7fqxi1DYqiDz9zd4 v2） ----
    static Object pcLine(String item,String gross,String tare,String dust,String deduction){return object("itemId",item,"weight",gross,"tareWeight",tare,"dustRate",dust,"deductionWeight",deduction);}
    byte[] handoverBody(String pc,String request,List<Object> lines){return enc(object("wireVersion","field-launch/1","deviceKey",pc,"requestId",request,"plate",object("number","4260","region","練馬","class","400","kana","た"),"lines",lines));}
    JsonNode handover(CurrentActor a,String pc,String request,List<Object> lines){return parse(tx.execute(s->handover.handoverFromPc(a,handoverBody(pc,request,lines)))).path("result");}
    @Test void handoverFromPcCreatesAnOpenFieldWorkWithTheRowsAlreadyMeasured() {
        var pc=staff(61,"pc_hand");
        var r=handover(pc,"pc_hand","hand-1",List.of(pcLine("7","120","20","5","1"),pcLine("8","0","0","0","0")));
        UUID id=UUID.fromString(r.path("workId").asText());
        var w=jdbc.queryForMap("SELECT * FROM shared_works WHERE id=?",id);
        assertThat(w.get("created_actor_kind")).isEqualTo("STAFF");assertThat(w.get("created_actor_id_text")).isEqualTo("61");assertThat(w.get("lifecycle")).isEqualTo("open");
        assertThat((String)w.get("metadata_json_text")).contains("\"number\":\"4260\"").contains("練馬");
        assertThat(r.path("callNumber").asLong()).isEqualTo(1);assertThat(r.path("shiftId").asText()).isEqualTo(shift.toString());
        assertThat(jdbc.queryForObject("SELECT status FROM shared_work_field_part WHERE work_id=?",String.class,id)).isEqualTo("weighing");   // 外場はまだ量っていない
        var rows=r.path("readings");assertThat(rows).hasSize(2);
        assertThat(rows.get(0).path("index").asInt()).isEqualTo(0);assertThat(rows.get(1).path("index").asInt()).isEqualTo(1);
        // 外場の表に出る形（記録済みの小計量・行は誰も借りていない）
        var first=jdbc.queryForMap("SELECT * FROM shared_work_readings WHERE work_id=? AND reading_id=?",id,rows.get(0).path("readingId").asText());
        assertThat(first.get("recorded_source")).isEqualTo("small");assertThat(((Number)first.get("recorded_value")).doubleValue()).isEqualTo(94.0);   // (120-20)×5%=5 → 100-5-1
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_recorded_sources WHERE work_id=? AND source_version=?",Long.class,id,first.get("current_source_version"))).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_lines WHERE work_id=? AND lease_actor_kind IS NULL AND lease_holder_ref IS NULL",Long.class,id)).isEqualTo(2);
        var second=jdbc.queryForMap("SELECT * FROM shared_work_readings WHERE work_id=? AND reading_id=?",id,rows.get(1).path("readingId").asText());
        assertThat(((Number)second.get("recorded_value")).doubleValue()).isZero();   // 品名だけの行も外場に出る（総重量 0 から量る）
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_events WHERE work_id=?",Long.class,id)).isEqualTo(2);
        // PC から回した来場は origin=PC（外場で消されても伝票は PC に残る）。外場で作った来場は FIELD
        var staffItem=parse(launch.staffExtras(pc,enc(object("wireVersion","field-launch/1","deviceKey","pc_hand","workIds",List.of(id.toString(),work.toString()))))).path("result").path("items");
        Map<String,String> origins=new HashMap<>();staffItem.forEach(x->origins.put(x.path("workId").asText(),x.path("origin").asText()));
        assertThat(origins).containsEntry(id.toString(),"PC").containsEntry(work.toString(),"FIELD");
        assertThat(fieldExtras(id).path("items").get(0).path("origin").asText()).isEqualTo("PC");
    }
    @Test void handoverFromPcIsIdempotentPerRequestAndRejectsADifferentBodyUnderTheSameRequest() {
        var pc=staff(62,"pc_again");
        var a=handover(pc,"pc_again","hand-2",List.of(pcLine("7","50","0","0","0")));
        var b=handover(pc,"pc_again","hand-2",List.of(pcLine("7","50","0","0","0")));
        assertThat(b.path("workId").asText()).isEqualTo(a.path("workId").asText());
        assertThat(b.path("readings").get(0).path("readingId").asText()).isEqualTo(a.path("readings").get(0).path("readingId").asText());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_works WHERE created_actor_kind='STAFF'",Long.class)).isEqualTo(1);
        assertThatThrownBy(()->handover(pc,"pc_again","hand-2",List.of(pcLine("7","51","0","0","0")))).hasMessage("REQUEST_CONTENT_CONFLICT");
    }
    @Test void handoverFromPcNeedsAnOpenFieldShiftAndValidRows() {
        var pc=staff(63,"pc_bad");
        doThrow(new FieldProtocolException(401,"NOT_AUTHORIZED")).when(terminals).requireOpenForCreate(argThat(p->"63".equals(p.id())));
        assertThatThrownBy(()->handover(pc,"pc_bad","hand-3",List.of())).hasMessage("NOT_AUTHORIZED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_works WHERE created_actor_kind='STAFF'",Long.class)).isZero();
        reset(terminals);qualify(principal);var pc2=staff(64,"pc_bad2");
        var eight=new ArrayList<Object>();for(int i=0;i<8;i++)eight.add(pcLine("7","1","0","0","0"));
        assertThatThrownBy(()->handover(pc2,"pc_bad2","hand-4",eight)).hasMessage("INVALID_SCHEMA");                     // 1 枚 7 行まで
        assertThatThrownBy(()->handover(pc2,"pc_bad2","hand-5",List.of(pcLine("7","10","20","0","0")))).hasMessage("INVALID_READING");   // 正味が負
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_works WHERE created_actor_kind='STAFF'",Long.class)).isZero();
    }
    @Test void aFieldDeletionOfAHandedOverWorkIsReportedWithOriginPc() {
        var pc=staff(65,"pc_del");
        work=UUID.fromString(handover(pc,"pc_del","hand-6",List.of(pcLine("7","30","0","0","0"))).path("workId").asText());
        assertThat(discardByField().path("outcome").asText()).isEqualTo("accepted");
        var item=parse(launch.staffExtras(pc,enc(object("wireVersion","field-launch/1","deviceKey","pc_del","workIds",List.of(work.toString()))))).path("result").path("items").get(0);
        assertThat(item.path("deleted").path("kind").asText()).isEqualTo("FIELD");assertThat(item.path("origin").asText()).isEqualTo("PC");
    }

    // ---- 回した後の PC の行の出入り・車番（双向実時間・大王 10-30「我在pc上修改…外场没有任何变化」） ----
    static Object addLine(String reading,String item,String gross){return object("readingId",reading,"itemId",item,"weight",gross,"tareWeight","0","dustRate","0","deductionWeight","0");}
    JsonNode pcEdit(CurrentActor a,String pc,String request,UUID id,List<Object> add,List<Object> remove,Object plate){
        return parse(tx.execute(s->handover.pcEdit(a,enc(object("wireVersion","field-launch/1","deviceKey",pc,"requestId",request,"workId",id.toString(),"add",add,"remove",remove,"plate",plate))))).path("result");
    }
    static Object plate(String number){return object("number",number,"region","練馬","class","400","kana","た");}
    long seqOf(UUID id){return jdbc.queryForObject("SELECT seq FROM shared_works WHERE id=?",Long.class,id);}
    @Test void pcEditAddsARowRemovesARowAndChangesThePlateOfAHandedOverWork() {
        var pc=staff(71,"pc_edit");
        var h=handover(pc,"pc_edit","hand-e1",List.of(pcLine("7","120","20","5","1")));
        UUID id=UUID.fromString(h.path("workId").asText());String first=h.path("readings").get(0).path("readingId").asText();long before=seqOf(id);
        var r=pcEdit(pc,"pc_edit","edit-1",id,List.of(addLine("pc-new-1","7","300")),List.of(first),plate("5678"));
        assertThat(r.path("added").get(0).asText()).isEqualTo("pc-new-1");assertThat(r.path("removed").get(0).asText()).isEqualTo(first);assertThat(r.path("plateChanged").asBoolean()).isTrue();
        assertThat(seqOf(id)).isEqualTo(before+1);
        // 足した行は回したときと同じ形（記録済みの小計量・鍵は PC が決めた物・誰も借りていない）
        var added=jdbc.queryForMap("SELECT * FROM shared_work_readings WHERE work_id=? AND reading_id='pc-new-1'",id);
        assertThat(added.get("line_id")).isEqualTo("pc-new-1");assertThat(added.get("recorded_source")).isEqualTo("small");assertThat(((Number)added.get("recorded_value")).doubleValue()).isEqualTo(300.0);
        assertThat(added.get("deleted_seq")).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_recorded_sources WHERE work_id=? AND reading_id='pc-new-1' AND source_version=?",Long.class,id,before+1)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_lines WHERE work_id=? AND line_id='pc-new-1' AND lease_actor_kind IS NULL",Long.class,id)).isEqualTo(1);
        // 消した行は読取だけ消える（外場の removeReading と同じ）
        assertThat(jdbc.queryForObject("SELECT deleted_seq FROM shared_work_readings WHERE work_id=? AND reading_id=?",Long.class,id,first)).isEqualTo(before+1);
        assertThat((String)jdbc.queryForObject("SELECT metadata_json_text FROM shared_works WHERE id=?",String.class,id)).contains("\"number\":\"5678\"").doesNotContain("4260");
        // 外場の状態は変えない（PC 自身の直し）・外場へ「読み直せ」
        assertThat(jdbc.queryForObject("SELECT status FROM shared_work_field_part WHERE work_id=?",String.class,id)).isEqualTo("weighing");
        var event=jdbc.queryForMap("SELECT * FROM shared_work_events WHERE work_id=? AND seq=?",id,before+1);
        assertThat(event.get("event_type")).isEqualTo("checkpointRequired");assertThat((String)event.get("payload_json_text")).contains("\"action\":\"pcEdit\"").contains("pc-new-1").contains(first);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_mutations WHERE work_id=? AND action='pcEdit'",Long.class,id)).isEqualTo(1);
    }
    @Test void pcEditRetriesGiveTheSameAnswerAndNothingChangedDoesNotAdvance() {
        var pc=staff(72,"pc_edit2");
        UUID id=UUID.fromString(handover(pc,"pc_edit2","hand-e2",List.of(pcLine("7","50","0","0","0"))).path("workId").asText());
        pcEdit(pc,"pc_edit2","edit-2",id,List.of(addLine("pc-new-2","7","10")),List.of(),null);long after=seqOf(id);
        assertThat(pcEdit(pc,"pc_edit2","edit-2",id,List.of(addLine("pc-new-2","7","10")),List.of(),null).path("added").get(0).asText()).isEqualTo("pc-new-2");
        assertThat(seqOf(id)).isEqualTo(after);assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_readings WHERE work_id=? AND reading_id='pc-new-2'",Long.class,id)).isEqualTo(1);
        assertThatThrownBy(()->pcEdit(pc,"pc_edit2","edit-2",id,List.of(addLine("pc-new-2","7","11")),List.of(),null)).hasMessage("REQUEST_CONTENT_CONFLICT");
        var same=pcEdit(pc,"pc_edit2","edit-3",id,List.of(),List.of("gone-already"),plate("4260"));   // 同じ車番・無い読取 → 何もしない
        assertThat(same.path("plateChanged").asBoolean()).isFalse();assertThat(same.path("removed")).isEmpty();assertThat(seqOf(id)).isEqualTo(after);
        assertThatThrownBy(()->pcEdit(pc,"pc_edit2","edit-4",id,List.of(addLine("pc-new-2","7","10")),List.of(),null)).hasMessage("TARGET_EXISTS");   // 同じ鍵を 2 度足さない
    }
    @Test void pcEditLeavesAReturnedAFinalOrAFieldHeldLineAlone() {
        var pc=staff(73,"pc_edit3");
        UUID id=UUID.fromString(handover(pc,"pc_edit3","hand-e3",List.of(pcLine("7","50","0","0","0"))).path("workId").asText());
        String line=jdbc.queryForObject("SELECT line_id FROM shared_work_lines WHERE work_id=?",String.class,id);
        jdbc.update("UPDATE shared_work_lines SET lease_actor_kind='FIELD_TERMINAL',lease_expires_at_ms=? WHERE work_id=? AND line_id=?",System.currentTimeMillis()+60000,id,line);
        assertThatThrownBy(()->pcEdit(pc,"pc_edit3","edit-5",id,List.of(),List.of(line),null)).hasMessage("LINE_BUSY");   // 外場が量っている行は消さない
        jdbc.update("UPDATE shared_work_lines SET lease_actor_kind=NULL,lease_expires_at_ms=NULL,presence_actor_kind='FIELD_TERMINAL',presence_expires_at_ms=? WHERE work_id=? AND line_id=?",System.currentTimeMillis()+60000,id,line);
        assertThatThrownBy(()->pcEdit(pc,"pc_edit3","edit-5b",id,List.of(),List.of(line),null)).hasMessage("LINE_BUSY");   // 借りが無くても札が立っていれば同じ（11-09 ② 同時編集）
        jdbc.update("UPDATE shared_work_lines SET lease_actor_kind='FIELD_TERMINAL',lease_expires_at_ms=?,presence_actor_kind=NULL,presence_expires_at_ms=NULL WHERE work_id=? AND line_id=?",System.currentTimeMillis()+60000,id,line);
        assertThat(jdbc.queryForObject("SELECT deleted_seq FROM shared_work_readings WHERE work_id=? AND reading_id=?",Long.class,id,line)).isNull();
        jdbc.update("UPDATE shared_works SET lifecycle='final' WHERE id=?",id);long fin=seqOf(id);
        assertThatThrownBy(()->pcEdit(pc,"pc_edit3","edit-6",id,List.of(),List.of(),plate("9999"))).hasMessage("WORK_NOT_EDITABLE");   // 印刷後（裁定 116）
        assertThat(seqOf(id)).isEqualTo(fin);
        // 外場へ戻している間は外場の量り直しが正
        submit();returnToField(pc,"pc_edit3");
        assertThatThrownBy(()->pcEdit(pc,"pc_edit3","edit-7",work,List.of(addLine("pc-new-3","7","10")),List.of(),null)).hasMessage("FIELD_RETURNED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_readings WHERE reading_id='pc-new-3'",Long.class)).isZero();
    }
}
