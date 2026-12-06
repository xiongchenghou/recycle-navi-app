package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * 11-09 外場 ② 同時編集（設計稿 v3 §1・A 審済）: 格の書き込み（inputChanged・既存行への appendReading・completeReading・correctReading）は
 * 行の借り（lease）と柵（fence）を見ない —— 版（expectedVersion）だけで「後から書いた方が勝つ」を判定する。
 * 行ごと消す・読取を消す・別の行へ移すは今までどおり借りと柵が要る（格単位で合わせられないため）。
 */
class FieldCoEditLeaseFreeTest {
    final FieldBusinessCodec codec=new FieldBusinessCodec();
    final UUID work=UUID.randomUUID(),shift=UUID.randomUUID();
    final String device="fd_coedit_"+UUID.randomUUID();
    final SharedWorkPrincipal principal=new SharedWorkPrincipal("FIELD_TERMINAL",UUID.randomUUID().toString(),device,UUID.randomUUID(),shift,"TEST");

    /** 行は内場（PC）が借りていて、柵は 5（端末が知っているのは 1）。 */
    Map<String,Object> lineHeldByOffice(long version){
        return new HashMap<>(Map.of("line_id","line-1","version",version,"fence",5L,"lease_actor_kind","STAFF","lease_actor_id_text","9","lease_device_key","pc-device","lease_holder_ref","PC","lease_expires_at_ms",System.currentTimeMillis()+60000));
    }

    String typed(String type,long lineVersion,long expected){
        var line=lineHeldByOffice(lineVersion);
        var w=new HashMap<String,Object>(Map.of("id",work,"seq",1L,"epoch",1L,"lifecycle","open"));
        String existing="{\"itemId\":\"7\",\"unitCode\":\"kg\",\"weight\":\"10\"}";
        JdbcTemplate jdbc=mock(JdbcTemplate.class,inv->{
            String m=inv.getMethod().getName();
            if(m.equals("update"))return 0;
            String sql=inv.getArgument(0);
            if(m.equals("queryForList")){
                if(sql.startsWith("SELECT * FROM shared_works "))return List.of(w);
                if(sql.startsWith("SELECT * FROM shared_work_lines "))return List.of(line);
                if(sql.startsWith("SELECT inputs_json_text FROM shared_work_readings "))return List.of(Map.of("inputs_json_text",existing));
                if(sql.startsWith("SELECT * FROM shared_work_readings ")&&type.equals("inputChanged"))return List.of(Map.of("line_id","line-1","inputs_json_text",existing));
                return List.of();
            }
            if(m.equals("queryForObject")){
                Class<?> t=inv.getArgument(1);
                if(t==String.class)return "weighing";
                if(t==Integer.class)return 0;
                return null;
            }
            return RETURNS_DEFAULTS.answer(inv);
        });
        var terminals=mock(FieldTerminalService.class);
        when(terminals.lockVerified("k")).thenReturn(new FieldTerminalService.Verified(principal,1));
        var states=mock(FieldStateService.class);when(states.state(any(),any())).thenReturn(new HashMap<>(Map.of("sourceStates",List.of())));
        var service=new TypedSharedWorkService(jdbc,terminals,new FieldKernelWire(codec),codec,mock(SharedWorkRequestCoordinator.class),states);
        Object payload;String reading;
        if(type.equals("inputChanged")){payload=object("field","weight","value","30");reading="reading-1";}
        else{var inputs=new LinkedHashMap<String,Object>();inputs.put("itemId","7");inputs.put("unitCode","kg");inputs.put("weight","20");payload=object("inputs",inputs,"source","small","createLine",false);reading="reading-2";}
        var command=object("requestId","r-"+type,"workId",work.toString(),"epoch",1L,"lineId","line-1","readingId",reading,"expectedVersion",expected,"fence",1L,"clientSeq",2L,"type",type,"payload",payload);
        byte[] out=service.field("k","line",codec.encode(object("wireVersion","sw-wire/1","deviceKey",device,"clientSessionKey","coedit","command",command),65536));
        var result=codec.parse(out,65536).path("result");
        return result.path("outcome").asText()+":"+result.path("reasonCode").asText();
    }

    @ParameterizedTest @CsvSource({"inputChanged,3,3,accepted:null","appendReading,3,3,accepted:null","inputChanged,4,3,rejected:VERSION_CONFLICT","appendReading,4,3,rejected:VERSION_CONFLICT"})
    void cellWritesIgnoreOtherSidesLeaseAndFenceButNotVersion(String type,long lineVersion,long expected,String outcome){
        assertThat(typed(type,lineVersion,expected)).isEqualTo(outcome);
    }

    String business(String action,boolean otherHolds,long versionDelta) throws Exception {return business(action,otherHolds,versionDelta,false);}

    /** {@code moveToOtherLine}: correctReading に target（既存の別の行 line-2 へ移す）を付ける。 */
    String business(String action,boolean otherHolds,long versionDelta,boolean moveToOtherLine) throws Exception {
        var json=FieldBusinessCodecTest.JSON;var p=FieldBusinessCodecTest.P;
        ObjectNode body=((ObjectNode)FieldBusinessCodecTest.vectors().filter(v->v.path("action").asText().equals(action)).findFirst().orElseThrow().get("request")).deepCopy();
        var payload=body.path("command").path("payload");if(payload instanceof ObjectNode o&&o.has("pendingContext"))o.putNull("pendingContext");
        if(moveToOtherLine){var t=((ObjectNode)payload).putObject("target");long v=body.path("command").path("expectedVersion").asLong(),f=body.path("command").path("fence").asLong();
            t.put("lineId","line-2");t.put("expectedVersion",v);t.put("fence",f);t.put("createLine",false);t.putNull("pendingContext");}
        var c=codec.decode(json.writeValueAsBytes(body));
        var jdbc=mock(JdbcTemplate.class);var terminals=mock(FieldTerminalService.class);var catalog=mock(FieldCatalogService.class);
        var service=new FieldBusinessService(jdbc,terminals,codec,catalog,mock(FieldStateService.class),mock(SharedWorkRequestCoordinator.class));
        when(terminals.lockStaff(isNull(),eq(p.deviceKey()))).thenReturn(p);
        when(catalog.current(anyString())).thenReturn(new FieldCatalogService.Product(7,"TEST",null,null,"kg","RESOLVED","0","9.0000",c.masterRevision(),null,null,null,null));
        var work=object("epoch",c.epoch(),"seq",20L,"lifecycle","open");
        Map<String,Object> line=otherHolds
            ?object("version",c.expectedVersion()+versionDelta,"fence",c.fence()+4,"lease_expires_at_ms",System.currentTimeMillis()+600000,"lease_actor_kind","FIELD_TERMINAL","lease_actor_id_text","someone-else","lease_device_key","other-device","lease_holder_ref","現場")
            :object("version",c.expectedVersion()+versionDelta,"fence",c.fence());
        var raw=Map.of("itemId","7","unitCode","kg","weight","100.005","deductionWeight","1.001");
        var reading=object("line_id",c.lineId(),"source","small","inputs_json_text",json.writeValueAsString(raw));
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenAnswer(inv->{String sql=inv.getArgument(0);
            if(sql.startsWith("SELECT * FROM shared_works"))return List.of(work);
            if(sql.startsWith("SELECT * FROM shared_work_lines")){
                // 移す先 line-2 は自分（この PC）が借りている —— 移す元 line-1 の借りの有無だけが結果を分けるようにする
                Object[] args=inv.getArguments();if(moveToOtherLine&&"line-2".equals(args[args.length-1]))return List.of(object("version",c.expectedVersion(),"fence",c.fence(),"lease_expires_at_ms",System.currentTimeMillis()+600000,"lease_actor_kind",p.kind(),"lease_actor_id_text",p.id(),"lease_device_key",p.deviceKey(),"lease_holder_ref","PC"));
                return List.of(line);}
            if(sql.startsWith("SELECT * FROM shared_work_readings"))return List.of(reading);
            return List.of();});
        when(jdbc.queryForObject(anyString(),eq(Integer.class),any(Object[].class))).thenReturn(0);
        when(jdbc.queryForObject(anyString(),eq(Long.class),any(Object[].class))).thenReturn(c.expectedVersion()+1);
        when(jdbc.queryForMap(anyString(),any(Object[].class))).thenReturn(object("status","weighing","version",1L));
        var r=json.readTree(service.write((CurrentActor)null,json.writeValueAsBytes(body))).path("result");
        return r.path("outcome").asText()+":"+r.path("reasonCode").asText(null);
    }

    @Test void completeAndCorrectAreLeaseFreeButVersionChecked() throws Exception {
        assertThat(business("completeReading",true,0)).isEqualTo("accepted:null");
        assertThat(business("completeReading",false,0)).isEqualTo("accepted:null");     // 誰も借りていなくても書ける
        assertThat(business("completeReading",true,1)).isEqualTo("rejected:VERSION_CONFLICT");
    }

    @Test void removalStillNeedsTheLease() throws Exception {
        assertThat(business("removeReading",false,0)).isEqualTo("rejected:LEASE_REQUIRED");
        assertThat(business("removeReading",true,0)).isEqualTo("rejected:STALE_FENCE");
    }

    /** A 査読 #1478 M1: 借りなしは「同じ行の格」だけ。別の行へ移す訂正と行ごと消すは今までどおり借りと柵が要る。 */
    @Test void moveToAnotherLineAndRemoveLineStillNeedTheLease() throws Exception {
        assertThat(business("correctReading",false,0,false)).isEqualTo("accepted:null");     // 対照: 同じ行の訂正は借り無しで通る
        assertThat(business("correctReading",false,0,true)).isEqualTo("rejected:LEASE_REQUIRED");
        assertThat(business("correctReading",true,0,true)).isEqualTo("rejected:STALE_FENCE");
        assertThat(business("removeLine",false,0)).isEqualTo("rejected:LEASE_REQUIRED");
        assertThat(business("removeLine",true,0)).isEqualTo("rejected:STALE_FENCE");
    }

    // ---- 【3】外場が作った行に借りを付けない（2.0 11-10 立項・大王 11-08「整行删除只能由内场做」「内外随时同时编辑」）----
    // 外場（leaseWrites=false）は借りを取りも返しもしない。作った時に付けた 60 秒の借りは誰も放さず、その間 PC の削除が LINE_BUSY で連続して断られた（11-10 08:54 実測 6 件）。
    // 「外場がいま入力中」は在場札（presence・鍵盤の開閉で enter/leave）が持つので、PC の削除の門は札で引き続き止まる。

    /** INSERT INTO shared_work_lines に渡った借りの 5 列（lease_actor_kind…lease_expires_at_ms）。 */
    static List<Object> leaseColumnsOf(JdbcTemplate jdbc){
        for(var inv:mockingDetails(jdbc).getInvocations()){
            if(!inv.getMethod().getName().equals("update"))continue;Object[] a=inv.getArguments();
            if(!(a[0] instanceof String q)||!q.startsWith("INSERT INTO shared_work_lines"))continue;
            Object[] v=a.length==2&&a[1] instanceof Object[] arr?arr:Arrays.copyOfRange(a,1,a.length);
            return Arrays.asList(v).subList(2,7);
        }
        throw new AssertionError("行を作っていない");
    }

    @Test void aLineTheFieldCreatesWithAppendReadingCarriesNoLease(){
        var w=new HashMap<String,Object>(Map.of("id",work,"seq",1L,"epoch",1L,"lifecycle","open"));
        JdbcTemplate jdbc=mock(JdbcTemplate.class,inv->{
            String m=inv.getMethod().getName();
            if(m.equals("update"))return 0;
            if(m.equals("queryForList")){String sql=inv.getArgument(0);return sql.startsWith("SELECT * FROM shared_works ")?List.of(w):List.of();}
            if(m.equals("queryForObject")){Class<?> t=inv.getArgument(1);return t==String.class?"weighing":t==Integer.class?0:null;}
            return RETURNS_DEFAULTS.answer(inv);
        });
        var terminals=mock(FieldTerminalService.class);
        when(terminals.lockVerified("k")).thenReturn(new FieldTerminalService.Verified(principal,1));
        var states=mock(FieldStateService.class);when(states.state(any(),any())).thenReturn(new HashMap<>(Map.of("sourceStates",List.of())));
        var service=new TypedSharedWorkService(jdbc,terminals,new FieldKernelWire(codec),codec,mock(SharedWorkRequestCoordinator.class),states);
        var inputs=new LinkedHashMap<String,Object>();inputs.put("itemId","7");inputs.put("unitCode","kg");inputs.put("weight","20");
        var command=object("requestId","r-create","workId",work.toString(),"epoch",1L,"lineId","line-new","readingId","reading-new","expectedVersion",null,"fence",null,"clientSeq",2L,"type","appendReading",
            "payload",object("inputs",inputs,"source","small","createLine",true));
        var result=codec.parse(service.field("k","line",codec.encode(object("wireVersion","sw-wire/1","deviceKey",device,"clientSessionKey","coedit","command",command),65536)),65536).path("result");
        assertThat(result.path("outcome").asText()).isEqualTo("accepted");
        assertThat(leaseColumnsOf(jdbc)).containsOnlyNulls();
    }

    @Test void aLineTheFieldCreatesOnReopenCarriesNoLease() throws Exception {
        var json=FieldBusinessCodecTest.JSON;var p=FieldBusinessCodecTest.P;
        ObjectNode body=((ObjectNode)FieldBusinessCodecTest.vectors().filter(v->v.path("action").asText().equals("reopenFieldPartOnNewGoods")).findFirst().orElseThrow().get("request")).deepCopy();
        var payload=body.path("command").path("payload");if(payload instanceof ObjectNode o&&o.has("pendingContext"))o.putNull("pendingContext");
        var c=codec.decode(json.writeValueAsBytes(body));
        var jdbc=mock(JdbcTemplate.class);var terminals=mock(FieldTerminalService.class);var catalog=mock(FieldCatalogService.class);
        var service=new FieldBusinessService(jdbc,terminals,codec,catalog,mock(FieldStateService.class),mock(SharedWorkRequestCoordinator.class));
        when(terminals.lockStaff(isNull(),eq(p.deviceKey()))).thenReturn(p);
        when(catalog.current(anyString())).thenReturn(new FieldCatalogService.Product(7,"TEST",null,null,"kg","RESOLVED","0","9.0000",c.masterRevision(),null,null,null,null));
        var work=object("epoch",c.epoch(),"seq",c.expectedWorkSeq(),"lifecycle","open");
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenAnswer(inv->((String)inv.getArgument(0)).startsWith("SELECT * FROM shared_works")?List.of(work):List.of());
        when(jdbc.queryForObject(anyString(),eq(Integer.class),any(Object[].class))).thenReturn(0);
        when(jdbc.queryForMap(anyString(),any(Object[].class))).thenReturn(object("status","complete","version",1L));
        when(jdbc.queryForObject(anyString(),eq(Long.class),any(Object[].class))).thenReturn(2L);
        var r=json.readTree(service.write((CurrentActor)null,json.writeValueAsBytes(body))).path("result");
        assertThat(r.path("outcome").asText()).as(r.toString()).isEqualTo("accepted");
        assertThat(leaseColumnsOf(jdbc)).containsOnlyNulls();
    }

    /** 対照: PC（STAFF）が作る行は今までどおり借りを付ける —— 外場だけを外す。 */
    @Test void onlyTheFieldTerminalIsLeftWithoutTheCreationLease(){
        var pc=new SharedWorkPrincipal("STAFF","9","pc-device",null,shift,"TEST");
        assertThat(TypedSharedWorkService.lessee(pc,"PC")).isEqualTo("PC");
        assertThat(TypedSharedWorkService.lessee(pc,123L)).isEqualTo(123L);
        assertThat(TypedSharedWorkService.lessee(principal,"現場")).isNull();
    }
}
