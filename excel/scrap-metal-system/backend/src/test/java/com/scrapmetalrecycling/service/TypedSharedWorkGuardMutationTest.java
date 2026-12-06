package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * 外場の格・行の借りの書き込み（{@link TypedSharedWorkService}）の門で、変異を入れても緑のままだった所（11-18 変異第 3 弾 m13）。
 * 作業の状態・世代・消えた行・取り込み待ち・別の行の読取・送信済み・借りの期限／端末・借り中・更新の空振り・柵・同じ依頼の中身違い・合図。
 */
class TypedSharedWorkGuardMutationTest {
    final FieldBusinessCodec codec=new FieldBusinessCodec();
    final UUID work=UUID.randomUUID(),shift=UUID.randomUUID();
    final String device="fd_guard_"+UUID.randomUUID();
    final SharedWorkPrincipal me=new SharedWorkPrincipal("FIELD_TERMINAL",UUID.randomUUID().toString(),device,UUID.randomUUID(),shift,"TEST");
    static final String EXISTING="{\"itemId\":\"7\",\"unitCode\":\"kg\",\"weight\":\"10\"}";

    // 場面（各テストで書き換える）
    Map<String,Object> w=new HashMap<>(Map.of("id",UUID.randomUUID(),"seq",1L,"epoch",1L,"lifecycle","open"));
    Map<String,Object> line;
    Map<String,Object> reading=new HashMap<>(Map.of("line_id","line-1","inputs_json_text",EXISTING));
    String partStatus="weighing";
    int pending=0;
    List<Map<String,Object>> old=List.of();
    SharedWorkChangeHub hub;
    JdbcTemplate jdbc;

    { line=lease(me.kind(),me.id(),device,System.currentTimeMillis()+60000); }

    /** 版 3・柵 1。借りは引数どおり。 */
    static Map<String,Object> lease(String kind,String id,String dev,long expires){
        return new HashMap<>(Map.of("line_id","line-1","version",3L,"fence",1L,"lease_actor_kind",kind,"lease_actor_id_text",id,"lease_device_key",dev,"lease_holder_ref","現場","lease_expires_at_ms",expires));
    }

    JsonNode send(String kind,Map<String,Object> body,String bodyDevice){
        jdbc=mock(JdbcTemplate.class,inv->{
            String m=inv.getMethod().getName();
            if(m.equals("update"))return 0;
            String sql=inv.getArgument(0);
            if(m.equals("queryForList")){
                if(sql.startsWith("SELECT * FROM shared_works "))return List.of(w);
                if(sql.startsWith("SELECT * FROM shared_work_requests "))return old;
                if(sql.startsWith("SELECT * FROM shared_work_lines "))return line==null?List.of():List.of(line);
                if(sql.startsWith("SELECT inputs_json_text FROM shared_work_readings "))return List.of(Map.of("inputs_json_text",EXISTING));
                if(sql.startsWith("SELECT * FROM shared_work_readings "))return reading==null?List.of():List.of(reading);
                return List.of();
            }
            if(m.equals("queryForObject")){
                Class<?> t=inv.getArgument(1);
                if(t==String.class)return partStatus;
                if(t==Integer.class)return sql.startsWith("SELECT count(*) FROM shared_work_pending_revisions")?pending:0;
                return null;
            }
            return RETURNS_DEFAULTS.answer(inv);
        });
        var terminals=mock(FieldTerminalService.class);
        when(terminals.lockVerified("k")).thenReturn(new FieldTerminalService.Verified(me,1));
        var states=mock(FieldStateService.class);when(states.state(any(),any())).thenReturn(new HashMap<>(Map.of("sourceStates",List.of())));
        var service=new TypedSharedWorkService(jdbc,terminals,new FieldKernelWire(codec),codec,mock(SharedWorkRequestCoordinator.class),states);
        if(hub!=null)service.setChangeHub(hub);
        var envelope=new LinkedHashMap<String,Object>();envelope.put("wireVersion","sw-wire/1");envelope.put("deviceKey",bodyDevice);envelope.put("clientSessionKey","guard");envelope.putAll(body);
        return codec.parse(service.field("k",kind,codec.encode(envelope,65536)),65536).path("result");
    }

    Map<String,Object> inputChanged(long epoch){
        return Map.of("command",object("requestId","r-input","workId",work.toString(),"epoch",epoch,"lineId","line-1","readingId","reading-1","expectedVersion",3L,"fence",1L,"clientSeq",2L,"type","inputChanged","payload",object("field","weight","value","30")));
    }
    Map<String,Object> appendReading(){
        var inputs=new LinkedHashMap<String,Object>();inputs.put("itemId","7");inputs.put("unitCode","kg");inputs.put("weight","20");
        return Map.of("command",object("requestId","r-append","workId",work.toString(),"epoch",1L,"lineId","line-1","readingId","reading-2","expectedVersion",3L,"fence",1L,"clientSeq",2L,"type","appendReading","payload",object("inputs",inputs,"source","small","createLine",false)));
    }
    Map<String,Object> leaseCmd(String action,long expectedVersion){
        return object("requestId","r-lease","workId",work.toString(),"epoch",1L,"lineId","line-1","expectedVersion",expectedVersion,"fence",1L,"clientSeq",2L,"action",action);
    }
    String outcome(JsonNode r){return r.path("outcome").asText()+":"+r.path("reasonCode").asText();}
    String input(){return outcome(send("line",inputChanged(1),device));}

    @Test void 対照_普通の格の書き込みは通る(){ assertThat(input()).isEqualTo("accepted:null"); }

    @Test void 閉じた作業へは書けない(){ w.put("lifecycle","finalized"); assertThat(input()).isEqualTo("rejected:WORK_NOT_EDITABLE"); }

    @Test void 世代が違えば書けない(){ w.put("epoch",2L); assertThat(input()).isEqualTo("rejected:STALE_EPOCH"); }

    @Test void 消えた行の格へは書けない(){ line.put("deleted_seq",5L); assertThat(input()).isEqualTo("rejected:TARGET_DELETED"); }

    @Test void 内場が取り込み待ちの行は格でも止める(){ pending=1; assertThat(input()).isEqualTo("rejected:RECONCILIATION_REQUIRED"); }

    @Test void 別の行の読取は見つからない扱い(){ reading.put("line_id","line-2"); assertThat(input()).isEqualTo("rejected:TARGET_NOT_FOUND"); }

    @Test void 送信済みの作業へ外場は読取を足せない(){
        assertThat(outcome(send("line",appendReading(),device))).isEqualTo("accepted:null");     // 対照
        partStatus="complete";
        assertThat(outcome(send("line",appendReading(),device))).isEqualTo("rejected:RECONCILIATION_REQUIRED");
    }

    @Test void 期限の切れた借りは更新できない(){
        line=lease(me.kind(),me.id(),device,System.currentTimeMillis()-1000);
        assertThat(outcome(send("lease",leaseCmd("renew",3),device))).isEqualTo("rejected:LEASE_EXPIRED");
    }

    @Test void 同じ人でも別の端末の借りは更新できない(){
        line=lease(me.kind(),me.id(),"fd_other",System.currentTimeMillis()+30000);
        assertThat(outcome(send("lease",leaseCmd("renew",3),device))).isEqualTo("rejected:LEASE_REQUIRED");
    }

    @Test void 他人が借りている行は借りられない(){
        line=lease("STAFF","9","pc-device",System.currentTimeMillis()+30000);
        assertThat(outcome(send("lease",leaseCmd("acquire",3),device))).isEqualTo("rejected:LEASE_HELD");
    }

    @Test void 期限がまだ十分残る更新は何も書かない(){
        line=lease(me.kind(),me.id(),device,System.currentTimeMillis()+120000);
        assertThat(outcome(send("lease",leaseCmd("renew",3),device))).isEqualTo("accepted:null");
        verify(jdbc,never()).update(startsWith("UPDATE shared_work_lines"),any(Object[].class));
    }

    @Test void 更新は柵を進めず版だけ進める(){
        line=lease(me.kind(),me.id(),device,System.currentTimeMillis()+1000);
        var r=send("lease",leaseCmd("renew",3),device);
        assertThat(outcome(r)).isEqualTo("accepted:null");
        assertThat(r.path("lineVersion").asLong()).isEqualTo(4);
        assertThat(r.path("fence").asLong()).isEqualTo(1);
    }

    @Test void 借りの操作も版が違えば止める(){
        assertThat(outcome(send("lease",leaseCmd("renew",2),device))).isEqualTo("rejected:VERSION_CONFLICT");
    }

    @Test void 鍵の端末と本文の端末が違えば断る(){
        assertThatThrownBy(()->send("line",inputChanged(1),"fd_someone_else"))
            .isInstanceOf(FieldProtocolException.class).satisfies(e->assertThat(((FieldProtocolException)e).code()).isEqualTo("NOT_AUTHORIZED"));
    }

    @Test void 同じ依頼番号で中身が違えば前の返事を返さない(){
        old=List.of(object("wire_version","sw-wire/1","kind","line","digest","not-the-same-digest","work_id",null,"reply_utf8","{}".getBytes(StandardCharsets.UTF_8)));
        assertThatThrownBy(()->send("line",inputChanged(1),device))
            .isInstanceOf(FieldProtocolException.class).satisfies(e->assertThat(((FieldProtocolException)e).code()).isEqualTo("REQUEST_CONTENT_CONFLICT"));
    }

    @Test void 書いたら待っている画面へ合図する(){
        hub=mock(SharedWorkChangeHub.class);
        assertThat(input()).isEqualTo("accepted:null");
        verify(hub,atLeastOnce()).afterCommit(any(UUID.class));
    }
}
