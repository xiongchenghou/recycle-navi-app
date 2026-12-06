package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import java.math.BigDecimal;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

/** Real producer/codec with a captured JDBC boundary; no database or application server is started. */
class FieldBusinessFivePersistenceTest {
    @ParameterizedTest @ValueSource(booleans={false,true})
    void completePersistsOriginalsAndReplaysExactOriginalReceipt(boolean five) throws Exception {
        var json=FieldBusinessCodecTest.JSON;var codec=new FieldBusinessCodec();var p=FieldBusinessCodecTest.P;
        ObjectNode body=((ObjectNode)FieldBusinessCodecTest.vectors().filter(v->v.path("action").asText().equals("completeReading")).findFirst().orElseThrow().get("request")).deepCopy();
        ((ObjectNode)body.path("command").path("payload")).putNull("pendingContext");
        var c=codec.decode(json.writeValueAsBytes(body));
        var raw=new LinkedHashMap<String,String>(Map.of("itemId","7","unitCode","kg","weight","100.005","deductionWeight","1.001"));
        if(five){raw.put("tareWeight","2.00");raw.put("dustRate","5.0000");}
        var jdbc=mock(JdbcTemplate.class);var terminals=mock(FieldTerminalService.class);var catalog=mock(FieldCatalogService.class);var states=mock(FieldStateService.class);
        var service=new FieldBusinessService(jdbc,terminals,codec,catalog,states,mock(SharedWorkRequestCoordinator.class));
        when(terminals.lockStaff(isNull(),eq(p.deviceKey()))).thenReturn(p);
        when(catalog.current("7")).thenReturn(new FieldCatalogService.Product(7,"TEST",null,null,"kg","RESOLVED","0","9.0000",c.masterRevision(),null,null,null,null));
        var work=object("epoch",c.epoch(),"seq",20L,"lifecycle","open");
        var line=object("version",c.expectedVersion(),"fence",c.fence(),"lease_expires_at_ms",System.currentTimeMillis()+600000,"lease_actor_kind",p.kind(),"lease_actor_id_text",p.id(),"lease_device_key",p.deviceKey());
        var reading=object("line_id",c.lineId(),"source","small","inputs_json_text",json.writeValueAsString(raw),"created_actor_kind",p.kind(),"created_actor_id_text",p.id(),"created_device_key",p.deviceKey());
        List<Map<String,Object>> receipt=new ArrayList<>();
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenAnswer(inv->{String sql=inv.getArgument(0);
            if(sql.startsWith("SELECT * FROM shared_work_requests"))return receipt;
            if(sql.startsWith("SELECT * FROM shared_works"))return List.of(work);
            if(sql.startsWith("SELECT * FROM shared_work_lines"))return List.of(line);
            if(sql.startsWith("SELECT * FROM shared_work_readings"))return List.of(reading);
            return List.of();});
        when(jdbc.queryForObject(anyString(),eq(Integer.class),any(Object[].class))).thenReturn(0);
        when(jdbc.queryForObject(anyString(),eq(Long.class),any(Object[].class))).thenReturn(c.expectedVersion()+1);
        when(jdbc.queryForMap(anyString(),any(Object[].class))).thenReturn(object("status","weighing","version",1L));
        byte[] result=service.write((CurrentActor)null,json.writeValueAsBytes(body));var response=json.readTree(result).path("result");assertEquals("accepted",response.path("outcome").asText());
        var src=response.path("recordedSources").get(0);assertEquals(five?8:5,src.size());
        if(five){assertEquals(2,src.path("measurementVersion").asInt());assertEquals("2.00",src.path("tareDecimal").asText());assertEquals("5.0000",src.path("dustRateDecimal").asText());}
        var writes=mockingDetails(jdbc).getInvocations();
        var insert=writes.stream().filter(v->v.getMethod().getName().equals("update")&&((String)v.getArgument(0)).startsWith("INSERT INTO shared_work_recorded_sources")).findFirst().orElseThrow();
        String sql=insert.getArgument(0);Object[] args=(Object[])insert.getRawArguments()[1];assertEquals(sql.chars().filter(ch->ch=='?').count(),args.length);
        assertEquals(raw,json.readValue((String)args[10],Map.class));assertEquals(new BigDecimal("100.005"),args[11]);assertEquals(new BigDecimal("1.001"),args[12]);
        assertEquals(five?new BigDecimal("2.00"):BigDecimal.ZERO,args[13]);assertEquals(five?new BigDecimal("5.0000"):BigDecimal.ZERO,args[14]);assertEquals(five?2:1,args[15]);
        var netUpdate=writes.stream().filter(v->v.getMethod().getName().equals("update")&&((String)v.getArgument(0)).startsWith("UPDATE shared_work_readings SET line_id")).findFirst().orElseThrow();
        assertEquals(five?92.10:99.004,((Object[])netUpdate.getRawArguments()[1])[2]);
        receipt.add(object("wire_version","field-producer/1","digest",FieldBusinessCodec.sha256(codec.canonical(c,p)),"reply_utf8",result));
        clearInvocations(jdbc);assertArrayEquals(result,service.write((CurrentActor)null,json.writeValueAsBytes(body)));
        assertTrue(mockingDetails(jdbc).getInvocations().stream().noneMatch(v->v.getMethod().getName().equals("update")));
        // A different request that confirms an unchanged reading must return its stored sidecar shape.
        receipt.clear();reading.put("current_source_version",21L);
        when(jdbc.queryForMap(anyString(),any(Object[].class))).thenAnswer(inv->((String)inv.getArgument(0)).contains("shared_work_recorded_sources")
            ?object("reading_id",c.readingId(),"source_version",21L,"master_revision",c.masterRevision(),"raw_inputs_json_text",json.writeValueAsString(raw),"gross",args[11],"deduction",args[12],"tare",args[13],"dust_rate",args[14],"measurement_version",args[15],"unit_code","kg")
            :object("status","weighing","version",1L));
        ((ObjectNode)body.get("command")).put("requestId","noop-five-test");clearInvocations(jdbc);
        var noop=json.readTree(service.write((CurrentActor)null,json.writeValueAsBytes(body))).path("result");
        assertEquals("accepted",noop.path("outcome").asText());assertFalse(noop.path("changed").asBoolean());assertEquals(src,noop.path("recordedSources").get(0));
        assertTrue(mockingDetails(jdbc).getInvocations().stream().noneMatch(v->v.getMethod().getName().equals("update")&&((String)v.getArgument(0)).startsWith("INSERT INTO shared_work_recorded_sources")));
    }
}
