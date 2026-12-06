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
 * 品名未入力の計量（10-26 晚 裁定 141〔仮番〕「发内场什么都不查」）: itemId ""・kg・masterRevision 0×64 なら
 * 品目マスタを引かずに記録し、product_id_snapshot は NULL。哨兵でない revision・kg 以外は今までどおり断る。
 */
class FieldBusinessUnassignedProductTest {
    private static final String ZERO="0".repeat(64);
    private record Run(JsonResult result,List<org.mockito.invocation.Invocation> writes,FieldCatalogService catalog){}
    private record JsonResult(String outcome,String reason){}

    private Run complete(String unit,String revision) throws Exception {
        var json=FieldBusinessCodecTest.JSON;var codec=new FieldBusinessCodec();var p=FieldBusinessCodecTest.P;
        ObjectNode body=((ObjectNode)FieldBusinessCodecTest.vectors().filter(v->v.path("action").asText().equals("completeReading")).findFirst().orElseThrow().get("request")).deepCopy();
        var payload=(ObjectNode)body.path("command").path("payload");payload.putNull("pendingContext");payload.put("masterRevision",revision);
        var c=codec.decode(json.writeValueAsBytes(body));
        var raw=new LinkedHashMap<String,String>(Map.of("itemId","","unitCode",unit,"weight","120.5","deductionWeight","0.5"));
        var jdbc=mock(JdbcTemplate.class);var terminals=mock(FieldTerminalService.class);var catalog=mock(FieldCatalogService.class);
        var service=new FieldBusinessService(jdbc,terminals,codec,catalog,mock(FieldStateService.class),mock(SharedWorkRequestCoordinator.class));
        when(terminals.lockStaff(isNull(),eq(p.deviceKey()))).thenReturn(p);
        var work=object("epoch",c.epoch(),"seq",20L,"lifecycle","open");
        var line=object("version",c.expectedVersion(),"fence",c.fence(),"lease_expires_at_ms",System.currentTimeMillis()+600000,"lease_actor_kind",p.kind(),"lease_actor_id_text",p.id(),"lease_device_key",p.deviceKey());
        var reading=object("line_id",c.lineId(),"source","small","inputs_json_text",json.writeValueAsString(raw),"created_actor_kind",p.kind(),"created_actor_id_text",p.id(),"created_device_key",p.deviceKey());
        // 同じ行に品目ありの計量が残っていても、品名未入力の計量は品名を比べない
        var other=object("reading_id","other","inputs_json_text",json.writeValueAsString(Map.of("itemId","7","unitCode","kg","weight","1","deductionWeight","0")));
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenAnswer(inv->{String sql=inv.getArgument(0);
            if(sql.startsWith("SELECT * FROM shared_works"))return List.of(work);
            if(sql.startsWith("SELECT * FROM shared_work_lines"))return List.of(line);
            if(sql.startsWith("SELECT * FROM shared_work_readings"))return List.of(reading);
            if(sql.startsWith("SELECT reading_id,inputs_json_text FROM shared_work_readings"))return List.of(other);
            return List.of();});
        when(jdbc.queryForObject(anyString(),eq(Integer.class),any(Object[].class))).thenReturn(0);
        when(jdbc.queryForObject(anyString(),eq(Long.class),any(Object[].class))).thenReturn(c.expectedVersion()+1);
        when(jdbc.queryForMap(anyString(),any(Object[].class))).thenReturn(object("status","weighing","version",1L));
        var r=json.readTree(service.write((CurrentActor)null,json.writeValueAsBytes(body))).path("result");
        return new Run(new JsonResult(r.path("outcome").asText(),r.path("reasonCode").isNull()?null:r.path("reasonCode").asText()),new ArrayList<>(mockingDetails(jdbc).getInvocations()),catalog);
    }

    @Test void productlessWeightIsRecordedWithNullProductAndZeroRevision() throws Exception {
        var run=complete("kg",ZERO);
        assertEquals(new JsonResult("accepted",null),run.result());
        var insert=run.writes().stream().filter(v->v.getMethod().getName().equals("update")&&((String)v.getArgument(0)).startsWith("INSERT INTO shared_work_recorded_sources")).findFirst().orElseThrow();
        Object[] args=(Object[])insert.getRawArguments()[1];
        assertNull(args[6]);assertNull(args[7]);assertEquals("kg",args[8]);assertEquals(ZERO,args[9]);
        assertEquals(new BigDecimal("120.5"),args[11]);assertEquals(new BigDecimal("0.5"),args[12]);
        verifyNoInteractions(run.catalog());
    }

    @Test void productlessWithARealRevisionIsMasterChanged() throws Exception {
        assertEquals(new JsonResult("rejected","MASTER_CHANGED"),complete("kg","a".repeat(64)).result());
    }

    @Test void productlessIsKgOnly() throws Exception {
        assertEquals(new JsonResult("rejected","INVALID_UNIT"),complete("本",ZERO).result());
    }
}
