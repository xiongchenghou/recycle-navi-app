package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkReply.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkSnapshot.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/** All authorization, public kernel and source/lease state come from one PostgreSQL snapshot. */
@Service
public class FieldReadService {
    private static final int SNAPSHOT_BUDGET=1048576,PAGE_BUDGET=262144;
    private final JdbcTemplate jdbc;private final FieldTerminalService terminals;private final FieldBusinessCodec json;
    private final FieldKernelWire wire;private final FieldStateService states;private final FieldCatalogService catalog;private final FieldPageTokens tokens;
    private final FieldReadingSourceSnapshotCodec sourceSnapshots=new FieldReadingSourceSnapshotCodec();
    private final SharedWorkProjectionService legacy=new SharedWorkProjectionService();private final ObjectMapper trusted=new ObjectMapper();
    public FieldReadService(JdbcTemplate jdbc,FieldTerminalService terminals,FieldBusinessCodec json,FieldKernelWire wire,FieldStateService states,FieldCatalogService catalog,FieldPageTokens tokens){this.jdbc=jdbc;this.terminals=terminals;this.json=json;this.wire=wire;this.states=states;this.catalog=catalog;this.tokens=tokens;}
    private Request decode(String kind,boolean profile,byte[] body){if(!profile)return wire.decode(kind,body);JsonNode n=json.parse(body,262144);if(!FieldBusinessCodec.PROFILE.equals(FieldBusinessCodec.text(n.get("wireVersion"))))throw new FieldProtocolException(400,"UNSUPPORTED_PROTOCOL");var copy=(ObjectNode)n.deepCopy();copy.put("wireVersion","sw-wire/1");return wire.decode(kind,json.encode(copy,262144));}
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] staff(CurrentActor actor,String kind,boolean profile,byte[] body){var r="list".equals(kind)?staffListRequest(body):decode(kind,profile,body);return read(terminals.readStaff(actor,r.context().deviceKey()),r,profile);}
    /** 新しい PC の一覧要求。作業一覧を見るだけでは「PC の標签を開いた」事実にならない（標签を開く時に別途登録する）。 */
    public static final String PC_LIST_PROFILE="field-pc-tab-list/1";
    /** 旧い PC の一覧要求（標签登録を知らない）。 */
    public static final String LEGACY_LIST_PROFILE="sw-wire/1";
    private Request staffListRequest(byte[] body) {
        // 過渡期: 新旧どちらの PC も一覧を読める（旧版を 400 にすると、画面を開いたままの柜台で外場の作業が出なくなり営業を止める）。
        // 旧版は標签登録を呼べないので、旧版に見せた作業は FieldPcTabService#afterStaffList が「PC 已見」として記録する。
        JsonNode n=json.parse(body,262144);FieldBusinessCodec.keys(n,"wireVersion","deviceKey","clientSessionKey","afterToken","limit");
        String version=FieldBusinessCodec.text(n.get("wireVersion"));
        FieldBusinessCodec.require(PC_LIST_PROFILE.equals(version)||LEGACY_LIST_PROFILE.equals(version),400,"UNSUPPORTED_PROTOCOL");
        if(LEGACY_LIST_PROFILE.equals(version))return wire.decode("list",body);
        var copy=(ObjectNode)n.deepCopy();copy.put("wireVersion",LEGACY_LIST_PROFILE);return wire.decode("list",json.encode(copy,262144));
    }
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] field(String credential,String kind,boolean profile,byte[] body){var r=decode(kind,profile,body);var p=terminals.verify(credential).principal();if(!p.deviceKey().equals(r.context().deviceKey()))throw new FieldProtocolException(403,"NOT_AUTHORIZED");return read(p,r,profile);}
    /** Separate public Spring-proxy entry: ACL, legacy projection and source JOIN share one MVCC cut. */
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] staffSnapshotV2(CurrentActor actor,byte[] body){
        var q=(SnapshotRequest)decode("snapshot",true,body);
        return snapshotV2(terminals.readStaff(actor,q.context().deviceKey()),q);
    }
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] fieldSnapshotV2(String credential,byte[] body){
        var q=(SnapshotRequest)decode("snapshot",true,body);
        var p=terminals.verify(credential).principal();
        if(!p.deviceKey().equals(q.context().deviceKey()))throw new FieldProtocolException(403,"NOT_AUTHORIZED");
        return snapshotV2(p,q);
    }
    private byte[] snapshotV2(SharedWorkPrincipal p,SnapshotRequest q){
        // Authorize the object before inspecting its sources. Preflight missing pointers before the
        // unchanged legacy dirty-state builder, whose successful path assumes its FK is intact.
        work(p,UUID.fromString(q.workId()));
        var rows=jdbc.queryForList("SELECT r.line_id,r.reading_id,r.current_source_version,r.recorded_value,l.version AS current_line_version,s.source_version,s.epoch AS source_epoch,s.line_id_snapshot,s.line_version_snapshot,s.product_id_snapshot,s.source,s.unit_code,s.master_revision,s.gross,s.deduction,s.tare,s.dust_rate,s.measurement_version FROM shared_work_readings r JOIN shared_work_lines l ON l.work_id=r.work_id AND l.line_id=r.line_id LEFT JOIN shared_work_recorded_sources s ON s.work_id=r.work_id AND s.reading_id=r.reading_id AND s.source_version=r.current_source_version WHERE r.work_id=? AND r.deleted_seq IS NULL AND l.deleted_seq IS NULL ORDER BY r.line_id,r.reading_id",UUID.fromString(q.workId()));
        var sources=new ArrayList<FieldReadingSourceSnapshot.ReadingSource>();
        for(var row:rows){
            FieldReadingSourceSnapshot.RecordedSource source=null;
            FieldReadingSourceSnapshot.SourceStatus status;
            if(row.get("current_source_version")==null)status=row.get("recorded_value")==null?FieldReadingSourceSnapshot.SourceStatus.UNRECORDED:FieldReadingSourceSnapshot.SourceStatus.UNAVAILABLE;
            else {
                available(row.get("source_version")!=null&&row.get("recorded_value")!=null&&n(row,"source_version")==n(row,"current_source_version"));
                status=FieldReadingSourceSnapshot.SourceStatus.AUTHORITATIVE;
                source=new FieldReadingSourceSnapshot.RecordedSource(n(row,"source_version"),n(row,"source_epoch"),(String)row.get("line_id_snapshot"),n(row,"line_version_snapshot"),productIdOf(row),(String)row.get("source"),(String)row.get("unit_code"),((String)row.get("master_revision")).trim(),((java.math.BigDecimal)row.get("gross")).toPlainString(),((java.math.BigDecimal)row.get("deduction")).toPlainString(),n(row,"measurement_version")==2?2:null,n(row,"measurement_version")==2?((java.math.BigDecimal)row.get("tare")).toPlainString():null,n(row,"measurement_version")==2?((java.math.BigDecimal)row.get("dust_rate")).toPlainString():null);
            }
            sources.add(new FieldReadingSourceSnapshot.ReadingSource((String)row.get("line_id"),(String)row.get("reading_id"),n(row,"current_line_version"),status,source));
        }
        ObjectNode v1=(ObjectNode)trustedJson(snapshot(p,q,true));
        sources.sort(Comparator.comparing(FieldReadingSourceSnapshot.ReadingSource::lineId).thenComparing(FieldReadingSourceSnapshot.ReadingSource::readingId));
        return sourceSnapshots.encode(v1,sources);
    }
    private byte[] read(SharedWorkPrincipal p,Request r,boolean profile){if(r instanceof SnapshotRequest q)return snapshot(p,q,profile);if(r instanceof EventsRequest q)return events(p,q,profile);return list(p,(ListRequest)r);}
    private long n(Map<String,Object> r,String k){return ((Number)r.get(k)).longValue();}
    private void available(boolean ok){if(!ok)throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");}
    private byte[] encode(Object value,int budget){byte[] bytes=json.encode(value,SNAPSHOT_BUDGET*4);available(bytes.length<=budget);return bytes;}
    private JsonNode trustedJson(byte[] body){try{return trusted.readTree(body);}catch(java.io.IOException e){throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");}}
    private Map<String,Object> work(SharedWorkPrincipal p,UUID id){var rows=jdbc.queryForList("SELECT * FROM shared_works WHERE id=? AND scope_shift_id=?",id,p.shiftId());if(rows.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");return rows.getFirst();}
    private SharedWorkSummary summary(Map<String,Object> w){JsonNode metadata=json.parse(((String)w.get("metadata_json_text")).getBytes(StandardCharsets.UTF_8),262144);FieldBusinessCodec.keys(metadata,"plate","vehicleHint");var plate=metadata.get("plate");FieldBusinessCodec.keys(plate,"number","region","class","kana");return new SharedWorkSummary(w.get("id").toString(),w.get("call_date").toString(),n(w,"call_number"),new Plate(FieldBusinessCodec.text(plate.get("number")),nullable(plate,"region"),nullable(plate,"class"),nullable(plate,"kana")),nullable(metadata,"vehicleHint"),(String)w.get("lifecycle"),n(w,"epoch"),n(w,"seq"));}
    private String nullable(JsonNode n,String k){return n.get(k).isNull()?null:FieldBusinessCodec.text(n.get(k));}
    private Map<String,String> inputs(Object raw){JsonNode n=json.parse(((String)raw).getBytes(StandardCharsets.UTF_8),262144);Map<String,String> m=new LinkedHashMap<>();n.fields().forEachRemaining(e->m.put(e.getKey(),FieldBusinessCodec.text(e.getValue())));return m;}
    private byte[] snapshot(SharedWorkPrincipal p,SnapshotRequest q,boolean profile){
        UUID id=UUID.fromString(q.workId());var w=work(p,id);Cursor cut=new Cursor(n(w,"epoch"),n(w,"seq"));available(q.minCursor()==null||(cut.epoch()>=q.minCursor().epoch()&&cut.seq()>=q.minCursor().seq()));
        Map<String,Line> live=new LinkedHashMap<>();List<String> deletedLines=new ArrayList<>(),deletedReadings=new ArrayList<>();List<LeaseSidecar> leases=new ArrayList<>();long asOf=System.currentTimeMillis();
        var readings=jdbc.queryForList("SELECT * FROM shared_work_readings WHERE work_id=? ORDER BY line_id,reading_id",id);Set<String> liveParents=new HashSet<>();
        Map<String,Long> createdSeq=new HashMap<>();
        for(var l:jdbc.queryForList("SELECT * FROM shared_work_lines WHERE work_id=? ORDER BY line_id",id)){
            String line=(String)l.get("line_id");createdSeq.put(line,n(l,"created_seq"));available(n(l,"created_seq")<=cut.seq()&&(l.get("deleted_seq")==null||n(l,"deleted_seq")<=cut.seq()));if(l.get("deleted_seq")!=null){deletedLines.add(line);continue;}
            liveParents.add(line);Map<String,Reading> values=new LinkedHashMap<>();for(var r:readings)if(line.equals(r.get("line_id"))&&r.get("deleted_seq")==null){available(n(r,"created_seq")<=cut.seq());Recorded recorded=r.get("recorded_value")==null?null:new Recorded((String)r.get("reading_id"),((Number)r.get("recorded_value")).doubleValue(),(String)r.get("recorded_unit_code"),(String)r.get("recorded_source"));values.put((String)r.get("reading_id"),new Reading(inputs(r.get("inputs_json_text")),recorded,(String)r.get("created_request_id")));}
            live.put(line,new Line(line,n(l,"version"),n(l,"fence"),values));boolean held=l.get("lease_expires_at_ms")!=null&&n(l,"lease_expires_at_ms")>asOf;
            // 11-09 ② 同時編集: 借りが無くても「いま触っている」札（presence）が立っていれば、同じ欄で誰かを知らせる（版・柵とは無関係・形は変えない＝旧端末も読める）
            boolean present=!held&&l.get("presence_expires_at_ms")!=null&&n(l,"presence_expires_at_ms")>asOf;
            leases.add(new LeaseSidecar(line,held||present,held?(String)l.get("lease_holder_ref"):present?(String)l.get("presence_holder_ref"):null,held?(Long)n(l,"lease_expires_at_ms"):present?(Long)n(l,"presence_expires_at_ms"):null));
        }
        // kernel の lines の鍵の並び＝外場で打った順（created_seq・同順は line_id の順のまま＝安定整列）。前端 enteredLineOrder がこれを行の順として読む。
        // 並べ替えるのは lines の鍵だけ：leases・deletedLineIds・sourceStates・readingSources の配列は line_id 順のまま（同じ cursor で配列の順が変わると端末の受信器が FIELD_SNAPSHOT_FAILED で拒む）
        live=enteredOrder(live,createdSeq);
        for(var r:readings){available(n(r,"created_seq")<=cut.seq());if(r.get("deleted_seq")!=null){available(n(r,"deleted_seq")<=cut.seq());deletedReadings.add((String)r.get("reading_id"));}else available(liveParents.contains(r.get("line_id")));}
        byte[] kernel;try{kernel=legacy.encodeSnapshot(q,new SnapshotResult(q.workId(),cut,new Kernel(q.workId(),cut.epoch(),cut.seq(),(String)w.get("lifecycle"),live,deletedLines,deletedReadings),summary(w),leases,asOf),new SharedWorkProjectionService.Limits(SNAPSHOT_BUDGET,PAGE_BUDGET));}catch(ProtocolFailure e){throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");}
        if(!profile)return kernel;var state=states.readState(id,w);var part=(Map<?,?>)state.get("fieldPart");var changed=(Map<?,?>)part.get("changedAtCursor");available(((Number)changed.get("epoch")).longValue()<=cut.epoch()&&((Number)changed.get("seq")).longValue()<=cut.seq());return encode(object("wireVersion",FieldBusinessCodec.PROFILE,"kind","snapshot","result",object("workId",q.workId(),"atCursor",object("epoch",cut.epoch(),"seq",cut.seq()),"kernel",trustedJson(kernel),"fieldState",state)),SNAPSHOT_BUDGET);
    }
    /** 行を created_seq の順へ並べ替える（安定整列＝同順は渡された順のまま） */
    static <V> Map<String,V> enteredOrder(Map<String,V> byLineId,Map<String,Long> createdSeq){
        Map<String,V> entered=new LinkedHashMap<>();byLineId.entrySet().stream().sorted(Comparator.comparingLong(e->createdSeq.get(e.getKey()))).forEachOrdered(e->entered.put(e.getKey(),e.getValue()));return entered;
    }
    private Cursor cursor(Map<String,Object> row){return new Cursor(n(row,"epoch"),n(row,"seq"));}
    private Object cursorObject(Cursor c){return object("epoch",c.epoch(),"seq",c.seq());}
    private SharedWorkEvent kernelEvent(Map<String,Object> r){String w=r.get("work_id").toString(),type=(String)r.get("event_type"),line=(String)r.get("line_id"),reading=(String)r.get("reading_id");long epoch=n(r,"epoch"),seq=n(r,"seq");JsonNode payload=trustedJson(((String)r.get("payload_json_text")).getBytes(StandardCharsets.UTF_8));
        return switch(type){
            case "inputChanged"->{FieldBusinessCodec.keys(payload,"field","value");yield new SharedWorkEvent.InputChanged(w,epoch,seq,line,n(r,"line_version"),reading,FieldBusinessCodec.text(payload.get("field")),FieldBusinessCodec.text(payload.get("value")));}
            case "leaseChanged"->{FieldBusinessCodec.keys(payload,"fence");yield new SharedWorkEvent.LeaseChanged(w,epoch,seq,line,n(r,"line_version"),payload.get("fence").longValue());}
            case "lifecycleChanged"->{FieldBusinessCodec.keys(payload,"lifecycle");yield new SharedWorkEvent.LifecycleChanged(w,epoch,seq,FieldBusinessCodec.text(payload.get("lifecycle")));}
            case "readingCommitted"->{FieldBusinessCodec.keys(payload,"recorded");JsonNode value=payload.get("recorded");FieldBusinessCodec.keys(value,"readingId","value","unitCode","source");available(value.get("value").isNumber());yield new SharedWorkEvent.ReadingCommitted(w,epoch,seq,line,n(r,"line_version"),reading,new Recorded(FieldBusinessCodec.text(value.get("readingId")),value.get("value").doubleValue(),FieldBusinessCodec.text(value.get("unitCode")),FieldBusinessCodec.text(value.get("source"))));}
            case "readingRemoved"->{FieldBusinessCodec.keys(payload);yield new SharedWorkEvent.ReadingRemoved(w,epoch,seq,line,n(r,"line_version"),reading);}
            case "lineRemoved"->{FieldBusinessCodec.keys(payload);yield new SharedWorkEvent.LineRemoved(w,epoch,seq,line,n(r,"line_version"));}
            default->throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");};
    }
    private Object profileEvent(Map<String,Object> row){Cursor c=cursor(row);String type=(String)row.get("event_type");UUID id=(UUID)row.get("work_id");
        if("checkpointRequired".equals(type)){JsonNode event=json.parse(((String)row.get("payload_json_text")).getBytes(StandardCharsets.UTF_8),262144);FieldBusinessCodec.keys(event,"type","cursor","action","fieldPartVersion","changedSourceIds","snapshotFloor");available(event.get("cursor").equals(event.get("snapshotFloor"))&&event.path("cursor").path("seq").asLong()==c.seq()&&event.path("cursor").path("epoch").asLong()==c.epoch());return event;}
        if("objectCreated".equals(type)){var previous=jdbc.queryForList("SELECT payload_json_text FROM shared_work_events WHERE work_id=? AND seq<=? AND event_type='checkpointRequired' ORDER BY seq DESC",id,c.seq());long part=1;for(var r:previous){JsonNode event=json.parse(((String)r.get("payload_json_text")).getBytes(StandardCharsets.UTF_8),262144);if(Set.of("markFieldPartCompleted","reopenFieldPartOnNewGoods","staffReturnToField","staffCancelReturn").contains(event.path("action").asText())){part=event.path("fieldPartVersion").asLong();break;}}String line=(String)row.get("line_id");return object("type","checkpointRequired","cursor",cursorObject(c),"action",line==null?"createWork":"appendReading","fieldPartVersion",part,"changedSourceIds",line==null?List.of():List.of(line),"snapshotFloor",cursorObject(c));}
        // Encode exactly one old event to reuse its closed shape and validation.
        var single=new EventsRequest(new Context("sw-wire/1","adapter","adapter"),id.toString(),new Cursor(c.epoch(),c.seq()-1),1);byte[] old;try{old=legacy.encodeEvents(single,List.of(kernelEvent(row)),false,new SharedWorkProjectionService.Limits(SNAPSHOT_BUDGET,PAGE_BUDGET));}catch(ProtocolFailure e){throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");}
        JsonNode patch=json.parse(((String)row.get("field_state_patch_json_text")).getBytes(StandardCharsets.UTF_8),262144);FieldBusinessCodec.keys(patch,"atCursor","fieldPart","sourceStates");available(patch.path("atCursor").path("seq").asLong()==c.seq()&&patch.path("atCursor").path("epoch").asLong()==c.epoch());return object("type","kernel","cursor",cursorObject(c),"kernelEvent",trustedJson(old).path("result").path("events").get(0),"fieldStatePatch",patch);
    }
    private byte[] events(SharedWorkPrincipal p,EventsRequest q,boolean profile){
        UUID id=UUID.fromString(q.workId());var w=work(p,id);Cursor after=q.afterCursor();boolean bootstrap=after.epoch()==0&&after.seq()==0;
        if(after.epoch()>n(w,"epoch")||after.seq()>n(w,"seq")||(!bootstrap&&(after.seq()==0||after.epoch()==0)))throw new FieldProtocolException(400,"INVALID_CURSOR");
        if(!profile&&Boolean.TRUE.equals(w.get("producer_checkpoint_seen")))throw new FieldProtocolException(400,"UNSUPPORTED_PROTOCOL");
        if(after.seq()<n(w,"events_retained_from_seq")){if(profile)throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");return legacy.encode(new Envelope("events",new SnapshotRequired(q.workId(),new Cursor(n(w,"epoch"),n(w,"seq")),"CURSOR_TOO_OLD"),null,null));}
        if(after.seq()>0){var anchor=jdbc.queryForList("SELECT epoch FROM shared_work_events WHERE work_id=? AND seq=?",Long.class,id,after.seq());available(anchor.size()==1);if(anchor.getFirst()!=after.epoch())throw new FieldProtocolException(400,"INVALID_CURSOR");}
        var rows=jdbc.queryForList("SELECT * FROM shared_work_events WHERE work_id=? AND seq>? ORDER BY seq LIMIT ?",id,after.seq(),q.limit()+1);available(rows.size()==Math.min(q.limit()+1,n(w,"seq")-after.seq()));long expected=after.seq(),epoch=after.epoch();for(var row:rows){available(n(row,"seq")==++expected&&n(row,"epoch")>=epoch);epoch=n(row,"epoch");}
        if(!profile){if(after.epoch()<n(w,"epoch")||rows.stream().anyMatch(r->"objectCreated".equals(r.get("event_type"))))return legacy.encode(new Envelope("events",new SnapshotRequired(q.workId(),new Cursor(n(w,"epoch"),n(w,"seq")),after.epoch()<n(w,"epoch")?"EPOCH_CHANGED":"OBJECT_CREATED"),null,null));try{return legacy.encodeEvents(q,rows.stream().map(this::kernelEvent).toList(),false,new SharedWorkProjectionService.Limits(SNAPSHOT_BUDGET,PAGE_BUDGET));}catch(ProtocolFailure e){throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");}}
        List<Object> events=new ArrayList<>();for(var row:rows)events.add(profileEvent(row));int count=0;long dataBytes=0;
        for(int i=0;i<Math.min(q.limit(),events.size());i++){dataBytes+=json.encode(events.get(i),SNAPSHOT_BUDGET).length;var header=eventPage(q,after,cursor(rows.get(i)),List.of(),i+1<events.size());long cost=json.encode(header,4096).length+dataBytes+i;if(cost>PAGE_BUDGET)break;count=i+1;}
        available(count>0||events.isEmpty());Cursor to=count==0?after:cursor(rows.get(count-1));return encode(eventPage(q,after,to,events.subList(0,count),count<events.size()),PAGE_BUDGET);
    }
    private Object eventPage(EventsRequest q,Cursor after,Cursor to,List<?> events,boolean more){return object("wireVersion",FieldBusinessCodec.PROFILE,"kind","events","result",object("workId",q.workId(),"fromExclusive",cursorObject(after),"toInclusive",cursorObject(to),"events",events,"hasMore",more));}
    private Object tuple(Map<String,Object> w){return object("date",w.get("call_date").toString(),"number",n(w,"call_number"),"work",w.get("id").toString());}
    private record Position(LocalDate date,long number,UUID work){}
    private Position position(JsonNode n){FieldBusinessCodec.keys(n,"date","number","work");return new Position(LocalDate.parse(FieldBusinessCodec.text(n.get("date"))),n.get("number").longValue(),FieldBusinessCodec.uuid(n.get("work")));}
    private byte[] list(SharedWorkPrincipal p,ListRequest q){
        Object high;Position after=null,upper;long expiry=tokens.expiry();if(q.afterToken()==null){var max=jdbc.queryForList("SELECT * FROM shared_works WHERE scope_shift_id=? AND lifecycle<>'final' ORDER BY call_date DESC,call_number DESC,id DESC LIMIT 1",p.shiftId());if(max.isEmpty())return legacy.encode(new Envelope("list",new ListResult(List.of(),null),null,null));high=tuple(max.getFirst());upper=position(json.parse(json.encode(high,1024),1024));}else{var page=tokens.read(p,"work-list/1",q.afterToken());high=page.high();upper=position(page.high());after=position(page.after());expiry=page.expires();}
        List<Map<String,Object>> rows=after==null?jdbc.queryForList("SELECT * FROM shared_works WHERE scope_shift_id=? AND lifecycle<>'final' AND (call_date,call_number,id)<=(?,?,?) ORDER BY call_date,call_number,id LIMIT ?",p.shiftId(),upper.date(),upper.number(),upper.work(),q.limit()+1):jdbc.queryForList("SELECT * FROM shared_works WHERE scope_shift_id=? AND lifecycle<>'final' AND (call_date,call_number,id)>(?,?,?) AND (call_date,call_number,id)<=(?,?,?) ORDER BY call_date,call_number,id LIMIT ?",p.shiftId(),after.date(),after.number(),after.work(),upper.date(),upper.number(),upper.work(),q.limit()+1);
        for(int count=(int)Math.min(q.limit(),rows.size());count>=0;count--){available(count>0||rows.isEmpty());String token=count<rows.size()?tokens.mint(p,"work-list/1",high,tuple(rows.get(count-1)),expiry):null;byte[] bytes=legacy.encode(new Envelope("list",new ListResult(rows.subList(0,count).stream().map(this::summary).toList(),token),null,null));if(bytes.length<=PAGE_BUDGET)return bytes;}throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");
    }
    /**
     * catalog の 1 件。🔴 多言語名（nameEn/nameVi/nameZh/namesRevision）は<b>外場が {@code names=1} と宣言したときだけ</b>付ける:
     * 現役の外場の解码器は item の鍵を厳密に比べる（`fieldCatalogReply.mjs` の exact）ので、黙って鍵を足すと商品目録が全部取れなくなる。
     */
    static Object catalogItem(FieldCatalogService.Product v,boolean names) {
        var item=object("productId",Long.toString(v.id()),"name",v.name(),"categoryId",v.categoryId(),"category",v.category(),"unitCode",v.unit(),"unitState",v.unitState(),"defaultWeightDeductionRaw",v.defaultDeduction(),"defaultDustRateRaw",v.defaultDustRate(),"masterRevision",v.revision());
        if(names){item.put("nameEn",v.nameEn());item.put("nameVi",v.nameVi());item.put("nameZh",v.nameZh());item.put("namesRevision",v.namesRevision());}
        return item;
    }
    // 🔴 両方に付ける: 3 引数は this 経由で 4 引数を呼ぶので、プロキシを通る側（外から呼ばれる側）が持たないと max(id)・ids・readCurrent が同じ snapshot を読まない
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] catalog(String credential,String afterToken,int limit){return catalog(credential,afterToken,limit,false);}
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] catalog(String credential,String afterToken,int limit,boolean names){
        if(limit<1||limit>100)throw new FieldProtocolException(400,"INVALID_LIMIT");var p=terminals.verify(credential).principal();long high,after=0,expiry=tokens.expiry();if(afterToken==null){Long max=jdbc.queryForObject("SELECT max(id) FROM products WHERE is_active=TRUE",Long.class);high=max==null?0:max;}else{var page=tokens.read(p,"catalog/1",afterToken);high=Long.parseLong(FieldBusinessCodec.text(page.high()));after=Long.parseLong(FieldBusinessCodec.text(page.after()));expiry=page.expires();}
        var ids=jdbc.queryForList("SELECT id FROM products WHERE is_active=TRUE AND id>? AND id<=? ORDER BY id LIMIT ?",Long.class,after,high,limit+1);List<Object> items=new ArrayList<>();for(long id:ids){var v=catalog.readCurrent(Long.toString(id));items.add(catalogItem(v,names));}
        for(int count=Math.min(limit,items.size());count>=0;count--){available(count>0||items.isEmpty());String token=count<items.size()?tokens.mint(p,"catalog/1",Long.toString(high),Long.toString(ids.get(count-1)),expiry):null;byte[] bytes=json.encode(object("wireVersion","field-catalog/1","kind","catalog","result",object("items",items.subList(0,count),"nextToken",token)),SNAPSHOT_BUDGET*4);if(bytes.length<=PAGE_BUDGET)return bytes;}throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");
    }
    /** 出所の品目 id。ゴミは "gomi"（品目の id を持たず masterRevision が GARBAGE_REVISION）・品名未入力は null */
    /** 記録源の productId: 品目は番号、ゴミ（product_id_snapshot NULL・GARBAGE_REVISION）は "gomi"、品名未入力は null */
    static String productIdOf(Map<String,Object> row){
        if(row.get("product_id_snapshot")!=null)return Long.toString(((Number)row.get("product_id_snapshot")).longValue());
        return FieldCatalogService.GARBAGE_REVISION.equals(((String)row.get("master_revision")).trim())?FieldCatalogService.GARBAGE_ID:null;
    }
}
