package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

/**
 * 外場で記録済みの 1 行の品目を、その場（target なし）の訂正で別の品目へ替えられること。
 * PC の開単と同じく「選び直し」は普通の操作 —— 2026-10-13 DT3 で品目の訂正が毎回 INVALID_READING になり、
 * 端末側の保留キューごとその車が固まった。同じ行に別の計量が残っているときだけ従来どおり拒む（lineProductGuard）。
 */
class FieldCorrectionProductChangeTest {
    @ParameterizedTest @ValueSource(booleans={false,true})
    void inPlaceCorrectionMayChangeTheItemUnlessAnotherReadingOnTheLineKeepsTheOldOne(boolean sibling) throws Exception {
        var json=FieldBusinessCodecTest.JSON;var codec=new FieldBusinessCodec();var p=FieldBusinessCodecTest.P;
        ObjectNode body=((ObjectNode)FieldBusinessCodecTest.vectors().filter(v->v.path("action").asText().equals("correctReading")).findFirst().orElseThrow().get("request")).deepCopy();
        ((ObjectNode)body.path("command").path("payload")).putNull("pendingContext");
        var c=codec.decode(json.writeValueAsBytes(body));
        var stored=Map.of("itemId","7","unitCode","kg","weight","55","deductionWeight","3");
        var jdbc=mock(JdbcTemplate.class);var terminals=mock(FieldTerminalService.class);var catalog=mock(FieldCatalogService.class);var states=mock(FieldStateService.class);
        var service=new FieldBusinessService(jdbc,terminals,codec,catalog,states,mock(SharedWorkRequestCoordinator.class));
        when(terminals.lockStaff(isNull(),eq(p.deviceKey()))).thenReturn(p);
        when(catalog.current("101")).thenReturn(new FieldCatalogService.Product(101,"TEST101",null,null,"kg","RESOLVED","0","9.0000",c.masterRevision(),null,null,null,null));
        var work=object("epoch",c.epoch(),"seq",20L,"lifecycle","open");
        var line=object("version",c.expectedVersion(),"fence",c.fence(),"lease_expires_at_ms",System.currentTimeMillis()+600000,"lease_actor_kind",p.kind(),"lease_actor_id_text",p.id(),"lease_device_key",p.deviceKey());
        var reading=object("line_id",c.lineId(),"source","small","inputs_json_text",json.writeValueAsString(stored),"created_actor_kind",p.kind(),"created_actor_id_text",p.id(),"created_device_key",p.deviceKey());
        var other=object("reading_id","reading-2","inputs_json_text",json.writeValueAsString(stored));
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenAnswer(inv->{String sql=inv.getArgument(0);
            if(sql.startsWith("SELECT * FROM shared_works"))return List.of(work);
            if(sql.startsWith("SELECT * FROM shared_work_lines"))return List.of(line);
            if(sql.startsWith("SELECT * FROM shared_work_readings"))return List.of(reading);
            if(sql.startsWith("SELECT reading_id,inputs_json_text FROM shared_work_readings"))return sibling?List.of(other):List.of();
            return List.of();});
        when(jdbc.queryForObject(anyString(),eq(Integer.class),any(Object[].class))).thenReturn(0);
        when(jdbc.queryForObject(anyString(),eq(Long.class),any(Object[].class))).thenReturn(c.expectedVersion()+1);
        when(jdbc.queryForMap(anyString(),any(Object[].class))).thenReturn(object("status","weighing","version",1L));
        var response=json.readTree(service.write((CurrentActor)null,json.writeValueAsBytes(body))).path("result");
        if(sibling){assertEquals("rejected",response.path("outcome").asText());assertEquals("INVALID_READING",response.path("reasonCode").asText());return;}
        assertEquals("accepted",response.path("outcome").asText(),response.toString());
        var insert=mockingDetails(jdbc).getInvocations().stream().filter(v->v.getMethod().getName().equals("update")&&((String)v.getArgument(0)).startsWith("INSERT INTO shared_work_recorded_sources")).findFirst().orElseThrow();
        assertEquals("101",json.readValue((String)((Object[])insert.getRawArguments()[1])[10],Map.class).get("itemId"));
    }
}
