package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import java.math.BigDecimal;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

/**
 * 外場のゴミ（10-30 大王批 D 草稿 3DUeBkSRfLW89pU7cvmnpo 案 1・契約 field-gomi-contract §1）: itemId "gomi"・kg・masterRevision は
 * GARBAGE_REVISION なら品目マスタを引かずに記録し、product_id_snapshot は NULL。ダスト・重量引が 0 でない、正味（総重量−皮重）が 0 以下は断る。
 */
class FieldBusinessGarbageReadingTest {
    private static final String GARBAGE=FieldCatalogService.GARBAGE_REVISION;
    private record Run(JsonResult result,List<org.mockito.invocation.Invocation> writes,FieldCatalogService catalog){}
    private record JsonResult(String outcome,String reason){}

    private static Map<String,String> gomi(String gross,String tare){
        var raw=new LinkedHashMap<String,String>();raw.put("itemId","gomi");raw.put("unitCode","kg");raw.put("weight",gross);raw.put("deductionWeight","0");raw.put("tareWeight",tare);raw.put("dustRate","0");return raw;
    }

    private Run complete(Map<String,String> raw,String revision,Map<String,String> sameLine) throws Exception {
        var json=FieldBusinessCodecTest.JSON;var codec=new FieldBusinessCodec();var p=FieldBusinessCodecTest.P;
        ObjectNode body=((ObjectNode)FieldBusinessCodecTest.vectors().filter(v->v.path("action").asText().equals("completeReading")).findFirst().orElseThrow().get("request")).deepCopy();
        var payload=(ObjectNode)body.path("command").path("payload");payload.putNull("pendingContext");payload.put("masterRevision",revision);
        var c=codec.decode(json.writeValueAsBytes(body));
        var jdbc=mock(JdbcTemplate.class);var terminals=mock(FieldTerminalService.class);var catalog=mock(FieldCatalogService.class);
        var service=new FieldBusinessService(jdbc,terminals,codec,catalog,mock(FieldStateService.class),mock(SharedWorkRequestCoordinator.class));
        when(terminals.lockStaff(isNull(),eq(p.deviceKey()))).thenReturn(p);
        var work=object("epoch",c.epoch(),"seq",20L,"lifecycle","open");
        var line=object("version",c.expectedVersion(),"fence",c.fence(),"lease_expires_at_ms",System.currentTimeMillis()+600000,"lease_actor_kind",p.kind(),"lease_actor_id_text",p.id(),"lease_device_key",p.deviceKey());
        var reading=object("line_id",c.lineId(),"source","small","inputs_json_text",json.writeValueAsString(raw),"created_actor_kind",p.kind(),"created_actor_id_text",p.id(),"created_device_key",p.deviceKey());
        var other=sameLine==null?null:object("reading_id","other","inputs_json_text",json.writeValueAsString(sameLine));
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenAnswer(inv->{String sql=inv.getArgument(0);
            if(sql.startsWith("SELECT * FROM shared_works"))return List.of(work);
            if(sql.startsWith("SELECT * FROM shared_work_lines"))return List.of(line);
            if(sql.startsWith("SELECT * FROM shared_work_readings"))return List.of(reading);
            if(sql.startsWith("SELECT reading_id,inputs_json_text FROM shared_work_readings"))return other==null?List.of():List.of(other);
            return List.of();});
        when(jdbc.queryForObject(anyString(),eq(Integer.class),any(Object[].class))).thenReturn(0);
        when(jdbc.queryForObject(anyString(),eq(Long.class),any(Object[].class))).thenReturn(c.expectedVersion()+1);
        when(jdbc.queryForMap(anyString(),any(Object[].class))).thenReturn(object("status","weighing","version",1L));
        var r=json.readTree(service.write((CurrentActor)null,json.writeValueAsBytes(body))).path("result");
        return new Run(new JsonResult(r.path("outcome").asText(),r.path("reasonCode").isNull()?null:r.path("reasonCode").asText()),new ArrayList<>(mockingDetails(jdbc).getInvocations()),catalog);
    }
    private static final JsonResult INVALID=new JsonResult("rejected","INVALID_READING");

    @Test void ゴミは品目マスタを引かずに総重量と皮重で記録する() throws Exception {
        var run=complete(gomi("130.5","10"),GARBAGE,null);
        assertEquals(new JsonResult("accepted",null),run.result());
        var insert=run.writes().stream().filter(v->v.getMethod().getName().equals("update")&&((String)v.getArgument(0)).startsWith("INSERT INTO shared_work_recorded_sources")).findFirst().orElseThrow();
        Object[] args=(Object[])insert.getRawArguments()[1];
        assertNull(args[6]);assertNull(args[7]);assertEquals("kg",args[8]);assertEquals(GARBAGE,args[9]);
        assertEquals(new BigDecimal("130.5"),args[11]);assertEquals(new BigDecimal("0"),args[12]);assertEquals(new BigDecimal("10"),args[13]);
        verifyNoInteractions(run.catalog());
    }

    @Test void 皮重が無い_空_ならゴミは総重量がそのまま正味() throws Exception {
        var raw=gomi("40","");
        assertEquals(new JsonResult("accepted",null),complete(raw,GARBAGE,null).result());
    }

    @Test void 同じ行に別のゴミの計量があっても受ける() throws Exception {
        assertEquals(new JsonResult("accepted",null),complete(gomi("50","5"),GARBAGE,gomi("30","0")).result());
    }

    @Test void ゴミと品目を同じ行に混ぜない() throws Exception {
        assertEquals(INVALID,complete(gomi("50","5"),GARBAGE,Map.of("itemId","7","unitCode","kg","weight","1","deductionWeight","0")).result());
    }

    @Test void 正味が0以下のゴミは断る() throws Exception {
        assertEquals(INVALID,complete(gomi("10","10"),GARBAGE,null).result());
        assertEquals(INVALID,complete(gomi("10","10.5"),GARBAGE,null).result());
        assertEquals(INVALID,complete(gomi("0",""),GARBAGE,null).result());
    }

    @Test void ゴミにダストや重量引は付けられない() throws Exception {
        var dust=gomi("50","5");dust.put("dustRate","5");
        assertEquals(INVALID,complete(dust,GARBAGE,null).result());
        var deduction=gomi("50","5");deduction.put("deductionWeight","1");
        assertEquals(INVALID,complete(deduction,GARBAGE,null).result());
    }

    @Test void ゴミはkgだけ() throws Exception {
        var piece=gomi("50","0");piece.put("unitCode","本");
        assertEquals(new JsonResult("rejected","INVALID_UNIT"),complete(piece,GARBAGE,null).result());
    }

    @Test void ゴミの印でないrevisionはMASTER_CHANGED() throws Exception {
        assertEquals(new JsonResult("rejected","MASTER_CHANGED"),complete(gomi("50","5"),"0".repeat(64),null).result());
        assertEquals(new JsonResult("rejected","MASTER_CHANGED"),complete(gomi("50","5"),"a".repeat(64),null).result());
    }

    @Test void 品目の記録はゴミの印と取り違えない() {
        assertNull(FieldCatalogService.sentinel("7"));
        assertSame(FieldCatalogService.GARBAGE,FieldCatalogService.sentinel("gomi"));
        assertSame(FieldCatalogService.UNASSIGNED,FieldCatalogService.sentinel(""));
        assertNotEquals(FieldCatalogService.UNASSIGNED_REVISION,FieldCatalogService.GARBAGE_REVISION);
    }
}
