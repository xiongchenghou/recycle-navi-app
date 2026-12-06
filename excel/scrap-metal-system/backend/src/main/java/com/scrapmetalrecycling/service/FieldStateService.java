package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/** One authoritative sidecar builder shared by producer and server lease invalidation. */
@Service
public class FieldStateService {
    private final JdbcTemplate jdbc;
    private final FieldBusinessCodec codec;
    private final FieldCatalogService catalog;
    public FieldStateService(JdbcTemplate jdbc,FieldBusinessCodec codec,FieldCatalogService catalog){this.jdbc=jdbc;this.codec=codec;this.catalog=catalog;}
    private static long n(Map<String,Object> row,String key){return ((Number)row.get(key)).longValue();}
    private Map<String,String> inputs(String raw) {
        JsonNode j=codec.parse(raw.getBytes(StandardCharsets.UTF_8),262144);Map<String,String> m=new LinkedHashMap<>();j.fields().forEachRemaining(e->m.put(e.getKey(),FieldBusinessCodec.text(e.getValue())));return m;
    }
    public Map<String,Object> state(UUID work,Map<String,Object> w) {return state(work,w,false);}
    public Map<String,Object> readState(UUID work,Map<String,Object> w) {return state(work,w,true);}
    private Map<String,Object> state(UUID work,Map<String,Object> w,boolean readOnly) {
        Map<String,Object> part=jdbc.queryForMap("SELECT * FROM shared_work_field_part WHERE work_id=?",work);List<Object> sources=new ArrayList<>();
        for(Map<String,Object> line:jdbc.queryForList("SELECT * FROM shared_work_lines WHERE work_id=? ORDER BY line_id",work)) {
            String id=(String)line.get("line_id");Long latest=jdbc.queryForObject("SELECT max(source_version) FROM shared_work_recorded_sources WHERE work_id=? AND line_id_snapshot=?",Long.class,work,id);
            boolean dirty=false;
            for(Map<String,Object> r:jdbc.queryForList("SELECT r.inputs_json_text,r.deleted_seq,r.current_source_version,s.raw_inputs_json_text,s.master_revision,s.unit_code FROM shared_work_readings r LEFT JOIN shared_work_recorded_sources s ON s.work_id=r.work_id AND s.reading_id=r.reading_id AND s.source_version=r.current_source_version WHERE r.work_id=? AND r.line_id=?",work,id)) {
                if(r.get("deleted_seq")!=null || r.get("current_source_version")==null || !Objects.equals(codec.parse(((String)r.get("inputs_json_text")).getBytes(StandardCharsets.UTF_8),262144),codec.parse(((String)r.getOrDefault("raw_inputs_json_text","{}")).getBytes(StandardCharsets.UTF_8),262144)))dirty=true;
                else {
                    try {
                        String product=inputs((String)r.get("inputs_json_text")).get("itemId");var sentinel=FieldCatalogService.sentinel(product);var current=sentinel!=null?sentinel:readOnly?catalog.readCurrent(product):catalog.current(product);
                        if(current.unit()==null || !Objects.equals(current.unit(),r.get("unit_code")) || !current.revision().equals(((String)r.get("master_revision")).trim()))dirty=true;
                    } catch(FieldProtocolException e){dirty=true;}
                }
            }
            if(latest!=null) {
                Set<String> currentReadings=new HashSet<>(jdbc.queryForList("SELECT reading_id FROM shared_work_readings WHERE work_id=? AND line_id=? AND deleted_seq IS NULL",String.class,work,id));
                Set<String> committedReadings=new HashSet<>();
                // Reconstruct the set at this line's last committed source cursor, retaining
                // moved/deleted provenance without treating all historical readings as active forever.
                for(Map<String,Object> snapshot:jdbc.queryForList("SELECT DISTINCT ON (s.reading_id) s.reading_id,s.line_id_snapshot FROM shared_work_recorded_sources s JOIN shared_work_readings r ON r.work_id=s.work_id AND r.reading_id=s.reading_id WHERE s.work_id=? AND s.source_version<=? AND (r.deleted_seq IS NULL OR r.deleted_seq>?) ORDER BY s.reading_id,s.source_version DESC",work,latest,latest)) {
                    if(id.equals(snapshot.get("line_id_snapshot")))committedReadings.add((String)snapshot.get("reading_id"));
                }
                if(!currentReadings.equals(committedReadings))dirty=true;
            }
            List<Map<String,Object>> pending=jdbc.queryForList("SELECT * FROM shared_work_pending_revisions WHERE work_id=? AND source_line_id=? AND ended_seq IS NULL",work,id);
            Object context=null;String gate="UNADOPTED";
            if(!pending.isEmpty()) {Map<String,Object> p=pending.getFirst();context=object("sourceId",id,"activeAdoptionId",p.get("active_adoption_id").toString(),"pendingRevisionId",p.get("pending_revision_id").toString(),"pendingRawVersion",n(p,"pending_raw_version"),"baseCoreSlipVersion",n(p,"base_core_slip_version"),"bindingId",p.get("binding_id").toString(),"bindingVersion",n(p,"binding_version"));gate=(String)p.get("core_gate");}
            sources.add(object("lineId",id,"rawLineVersion",n(line,"version"),"latestSourceVersion",latest,"rawDirty",dirty,"pendingContext",context,"coreGate",gate));
        }
        return object("fieldPart",object("status",part.get("status"),"version",n(part,"version"),"changedAtCursor",object("epoch",n(part,"changed_epoch"),"seq",n(part,"changed_seq"))),"sourceStates",sources);
    }
}
