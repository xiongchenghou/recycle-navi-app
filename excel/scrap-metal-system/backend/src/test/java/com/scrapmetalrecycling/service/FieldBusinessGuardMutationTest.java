package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * 外場の業務書き込み（{@link FieldBusinessService#write}）の門で、変異を入れても緑のままだった所を釘で留める（11-18 変異第 3 弾 m11）。
 * 借りの期限・端末の鍵・消えた行・作る行の重なり・大秤の読取・車番が null・入力済みの再送・確定後の合図。
 */
class FieldBusinessGuardMutationTest {
    final FieldBusinessCodec codec=new FieldBusinessCodec();
    JdbcTemplate jdbc;

    /** line / reading は null なら「無い」。metadata は shared_works.metadata_json_text。 */
    String run(String action,Map<String,Object> line,Map<String,Object> reading,String metadata,String partStatus,SharedWorkChangeHub hub) throws Exception {
        var json=FieldBusinessCodecTest.JSON;var who=FieldBusinessCodecTest.P;
        ObjectNode body=((ObjectNode)FieldBusinessCodecTest.vectors().filter(v->v.path("action").asText().equals(action)).findFirst().orElseThrow().get("request")).deepCopy();
        var payload=body.path("command").path("payload");if(payload instanceof ObjectNode o&&o.has("pendingContext"))o.putNull("pendingContext");
        var c=codec.decode(json.writeValueAsBytes(body));
        jdbc=mock(JdbcTemplate.class);var terminals=mock(FieldTerminalService.class);var catalog=mock(FieldCatalogService.class);
        var service=new FieldBusinessService(jdbc,terminals,codec,catalog,mock(FieldStateService.class),mock(SharedWorkRequestCoordinator.class));
        if(hub!=null)service.setChangeHub(hub);
        when(terminals.lockStaff(isNull(),eq(who.deviceKey()))).thenReturn(who);
        when(catalog.current(anyString())).thenReturn(new FieldCatalogService.Product(7,"TEST",null,null,"kg","RESOLVED","0","9.0000",c.masterRevision(),null,null,null,null));
        var work=object("epoch",c.epoch(),"seq",c.expectedWorkSeq()==null?20L:c.expectedWorkSeq(),"lifecycle","open","metadata_json_text",metadata);
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenAnswer(inv->{String sql=inv.getArgument(0);
            if(sql.startsWith("SELECT * FROM shared_works"))return List.of(work);
            if(sql.startsWith("SELECT * FROM shared_work_lines"))return line==null?List.of():List.of(line);
            if(sql.startsWith("SELECT * FROM shared_work_readings"))return reading==null?List.of():List.of(reading);
            return List.of();});
        when(jdbc.queryForObject(anyString(),eq(Integer.class),any(Object[].class))).thenReturn(0);
        long nextVersion=c.expectedVersion()==null?2L:c.expectedVersion()+1;
        when(jdbc.queryForObject(anyString(),eq(Long.class),any(Object[].class))).thenReturn(nextVersion);
        when(jdbc.queryForMap(anyString(),any(Object[].class))).thenReturn(object("status",partStatus,"version",1L));
        var r=json.readTree(service.write((CurrentActor)null,json.writeValueAsBytes(body))).path("result");
        return r.path("outcome").asText()+":"+r.path("reasonCode").asText(null);
    }

    static final String PLATE="{\"plate\":{\"number\":\"123\"}}";

    /** 版 7・柵 3（vectors の値）で、借りは引数どおり。 */
    static Map<String,Object> line(String kind,String id,String device,long expiresAt){
        return object("line_id","line-1","version",7L,"fence",3L,"lease_actor_kind",kind,"lease_actor_id_text",id,"lease_device_key",device,"lease_holder_ref","現場","lease_expires_at_ms",expiresAt);
    }
    static Map<String,Object> mine(long expiresAt){var who=FieldBusinessCodecTest.P;return line(who.kind(),who.id(),who.deviceKey(),expiresAt);}
    static Map<String,Object> smallReading(){
        return object("line_id","line-1","source","small","inputs_json_text","{\"itemId\":\"7\",\"unitCode\":\"kg\",\"weight\":\"100.005\",\"deductionWeight\":\"1.001\"}");
    }

    @Test void theLeaseIsOnlyMineWhileItHasNotExpired() throws Exception {
        long future=System.currentTimeMillis()+600000;
        assertThat(run("removeReading",mine(future),smallReading(),PLATE,"weighing",null)).isEqualTo("accepted:null");     // 対照
        assertThat(run("removeReading",mine(System.currentTimeMillis()-1000),smallReading(),PLATE,"weighing",null)).isEqualTo("rejected:LEASE_EXPIRED");
    }

    @Test void theSamePersonOnAnotherDeviceDoesNotHoldTheLease() throws Exception {
        var who=FieldBusinessCodecTest.P;
        assertThat(run("removeReading",line(who.kind(),who.id(),"fd_other-device",System.currentTimeMillis()+600000),smallReading(),PLATE,"weighing",null))
            .isEqualTo("rejected:LEASE_REQUIRED");
    }

    @Test void aCellWriteOnADeletedLineIsRefused() throws Exception {
        var deleted=new HashMap<>(mine(System.currentTimeMillis()+600000));deleted.put("deleted_seq",9L);
        assertThat(run("completeReading",deleted,smallReading(),PLATE,"weighing",null)).isEqualTo("rejected:TARGET_DELETED");
    }

    @Test void creatingALineThatAlreadyExistsIsRefused() throws Exception {
        var existing=object("line_id","line-new","version",1L,"fence",1L);
        assertThat(run("reopenFieldPartOnNewGoods",existing,null,PLATE,"complete",null)).isEqualTo("rejected:TARGET_EXISTS");
        var deleted=new HashMap<>(existing);deleted.put("deleted_seq",4L);
        assertThat(run("reopenFieldPartOnNewGoods",deleted,null,PLATE,"complete",null)).isEqualTo("rejected:TARGET_DELETED");
    }

    @Test void completingAReadingFromTheBigScaleIsRefused() throws Exception {
        var big=new HashMap<>(smallReading());big.put("source","large");
        assertThat(run("completeReading",mine(System.currentTimeMillis()+600000),big,PLATE,"weighing",null)).isEqualTo("rejected:INVALID_READING");
    }

    /** 車番が「あとで」のまま（number が null）でも送らせない —— 空文字だけでなく null も空と数える。 */
    @Test void aNullPlateNumberIsStillBlank() throws Exception {
        assertThat(run("markFieldPartCompleted",null,null,PLATE,"weighing",null)).isEqualTo("accepted:null");     // 対照
        assertThat(run("markFieldPartCompleted",null,null,"{\"plate\":{\"number\":null}}","weighing",null)).isEqualTo("rejected:PLATE_REQUIRED");
        assertThat(run("markFieldPartCompleted",null,null,"{\"plate\":{}}","weighing",null)).isEqualTo("rejected:PLATE_REQUIRED");
    }

    /** 送信済み（complete）へもう一度「送信」が来たら何も書かない（版も進めない・合図も出さない）。 */
    @Test void resendingAnAlreadyCompletedPartWritesNothing() throws Exception {
        var hub=mock(SharedWorkChangeHub.class);
        assertThat(run("markFieldPartCompleted",null,null,PLATE,"complete",hub)).isEqualTo("accepted:null");
        verify(jdbc,never()).update(startsWith("UPDATE shared_work_field_part"),any(Object[].class));
        verify(jdbc,never()).update(startsWith("INSERT INTO shared_work_events"),any(Object[].class));
        verify(hub,never()).afterCommit(any(UUID.class));
    }

    /** 書いたら待っている PC／外場へ合図する（無いと内場の画面が長ポーリングの 25 秒まで古いまま）。 */
    @Test void anAcceptedWriteWakesTheWaiters() throws Exception {
        var hub=mock(SharedWorkChangeHub.class);
        assertThat(run("completeReading",mine(System.currentTimeMillis()+600000),smallReading(),PLATE,"weighing",hub)).isEqualTo("accepted:null");
        verify(hub).afterCommit(any(UUID.class));
    }
}
