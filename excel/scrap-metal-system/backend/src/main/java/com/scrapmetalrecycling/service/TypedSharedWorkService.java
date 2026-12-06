package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkReply.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/** Typed V134 kernel transactions. No formal slip, customer or session writes. */
@Service
public class TypedSharedWorkService {
    private final JdbcTemplate jdbc;private final FieldTerminalService terminals;private final FieldKernelWire wire;
    private final FieldBusinessCodec json;private final SharedWorkRequestCoordinator coordinator;private final FieldStateService states;
    public TypedSharedWorkService(JdbcTemplate jdbc,FieldTerminalService terminals,FieldKernelWire wire,FieldBusinessCodec json,SharedWorkRequestCoordinator coordinator,FieldStateService states){this.jdbc=jdbc;this.terminals=terminals;this.wire=wire;this.json=json;this.coordinator=coordinator;this.states=states;}
    /** 共有作業の変化を待っている PC／外場へ確定後に知らせる（{@link SharedWorkChangeHub}）。直接 new する試験では null。 */
    private SharedWorkChangeHub changes;
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setChangeHub(SharedWorkChangeHub changes){this.changes=changes;}
    private void changed(java.util.UUID work){if(changes!=null)changes.afterCommit(work);}
    private record Info(String kind,String action,String request,UUID work,Long clientSeq,long epoch){}
    private Info info(Request r){
        if(r instanceof SharedWorkCreateCommand c)return new Info("createWork","createWork",c.requestId(),null,null,1);
        if(r instanceof LineRequest c){var v=c.command();return new Info("line",v instanceof InputChanged?"inputChanged":"appendReading",v.requestId(),UUID.fromString(v.workId()),v.clientSeq(),v.epoch());}
        var c=(SharedWorkLeaseCommand)r;return new Info("lease",c.action(),c.requestId(),UUID.fromString(c.workId()),c.clientSeq(),c.epoch());
    }
    private long n(Map<String,Object> r,String k){return ((Number)r.get(k)).longValue();}
    private String document(Object value){return new String(json.encode(value,262144),StandardCharsets.UTF_8);}
    private Map<String,Object> work(SharedWorkPrincipal p,UUID id,boolean lock){var rows=jdbc.queryForList("SELECT * FROM shared_works WHERE id=? AND scope_shift_id=?"+(lock?" FOR UPDATE":""),id,p.shiftId());if(rows.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");return rows.getFirst();}
    private List<Map<String,Object>> record(SharedWorkPrincipal p,String request){return jdbc.queryForList("SELECT * FROM shared_work_requests WHERE actor_kind=? AND actor_id_text=? AND device_key=? AND request_id=? AND kind<>'internalLeaseCleanup'",p.kind(),p.id(),p.deviceKey(),request);}
    @Transactional public byte[] staff(CurrentActor actor,String kind,byte[] body){Request r=wire.decode(kind,body);return dispatch(actor,terminals.lockStaff(actor,r.context().deviceKey()),r);}
    @Transactional public byte[] field(String key,String kind,byte[] body){Request r=wire.decode(kind,body);var p=terminals.lockVerified(key).principal();if(!p.deviceKey().equals(r.context().deviceKey()))throw new FieldProtocolException(403,"NOT_AUTHORIZED");return dispatch(null,p,r);}
    private byte[] dispatch(CurrentActor actor,SharedWorkPrincipal p,Request r){
        if(r instanceof QueryRequest q)return query(p,q);
        if("FIELD_TERMINAL".equals(p.kind())&&r instanceof SharedWorkLeaseCommand c&&"takeover".equals(c.action()))throw new FieldProtocolException(403,"NOT_AUTHORIZED");
        if("FIELD_TERMINAL".equals(p.kind())&&r instanceof LineRequest c&&c.command() instanceof AppendReading a&&!"small".equals(a.source()))throw new FieldProtocolException(403,"NOT_AUTHORIZED");
        Info i=info(r);String digest=wire.digest(r,actor,p);coordinator.lock(p,i.request());var old=record(p,i.request());
        if(!old.isEmpty()){var row=old.getFirst();if(!"sw-wire/1".equals(row.get("wire_version"))||!i.kind().equals(row.get("kind"))||!digest.equals(((String)row.get("digest")).trim()))throw new FieldProtocolException(409,"REQUEST_CONTENT_CONFLICT");if(row.get("work_id")!=null)work(p,(UUID)row.get("work_id"),false);return (byte[])row.get("reply_utf8");}
        if(r instanceof SharedWorkCreateCommand c)return create(p,c,i,digest);
        var w=work(p,i.work(),true);boolean claimed=jdbc.queryForObject("SELECT count(*) FROM shared_work_requests WHERE actor_kind=? AND actor_id_text=? AND device_key=? AND work_id=? AND client_seq=? AND sequence_claimed",Integer.class,p.kind(),p.id(),p.deviceKey(),i.work(),i.clientSeq())==0;
        if(!claimed)return reject(p,r,i,digest,"CLIENT_SEQUENCE_CONFLICT",false);
        String why=!"open".equals(w.get("lifecycle"))?"WORK_NOT_EDITABLE":n(w,"epoch")!=i.epoch()?"STALE_EPOCH":null;
        String line=r instanceof LineRequest c?c.command().lineId():((SharedWorkLeaseCommand)r).lineId();var rows=jdbc.queryForList("SELECT * FROM shared_work_lines WHERE work_id=? AND line_id=? FOR UPDATE",i.work(),line);Map<String,Object> l=rows.isEmpty()?null:rows.getFirst();
        if(r instanceof LineRequest c && c.command() instanceof AppendReading a)return append(p,r,i,digest,w,l,a,why);
        if(r instanceof LineRequest c)return input(p,r,i,digest,w,l,(InputChanged)c.command(),why);
        if("FIELD_TERMINAL".equals(p.kind())&&"takeover".equals(((SharedWorkLeaseCommand)r).action()))throw new FieldProtocolException(403,"NOT_AUTHORIZED");
        return lease(p,r,i,digest,w,l,(SharedWorkLeaseCommand)r,why);
    }
    private byte[] create(SharedWorkPrincipal p,SharedWorkCreateCommand c,Info i,String digest){
        terminals.requireOpenForCreate(p);long now=System.currentTimeMillis();var date=Instant.ofEpochMilli(now).atZone(ZoneId.of("Asia/Tokyo")).toLocalDate();
        var numbers=jdbc.queryForList("INSERT INTO shared_work_call_counters(call_date,last_number) VALUES (?,1) ON CONFLICT(call_date) DO UPDATE SET last_number=shared_work_call_counters.last_number+1 WHERE shared_work_call_counters.last_number<? RETURNING last_number",Long.class,date,FieldBusinessCodec.MAX);
        if(numbers.isEmpty())return reject(p,c,i,digest,"COUNTER_EXHAUSTED",false);UUID id=UUID.randomUUID();var plate=c.plate();
        jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,events_retained_from_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES (?,?,?,?,1,1,'open',?,0,?,?,?,?,?,?)",id,p.shiftId(),date,numbers.getFirst(),document(object("plate",object("number",plate.number(),"region",plate.region(),"class",plate.classification(),"kana",plate.kana()),"vehicleHint",c.vehicleHint())),p.kind(),p.id(),p.deviceKey(),i.request(),now,now);
        jdbc.update("INSERT INTO shared_work_field_part(work_id,status,version,changed_epoch,changed_seq) VALUES (?,'weighing',1,1,1)",id);
        Info saved=new Info(i.kind(),i.action(),i.request(),id,null,1);var w=work(p,id,false);event(p,saved,w,1,"objectCreated",null,null,null,object("objectType","work","lineId",null,"readingId",null));
        return save(p,c,saved,digest,new CreateResult(i.request(),id.toString(),"accepted",null,new Cursor(1,1),null,null),false);
    }
    private byte[] save(SharedWorkPrincipal p,Request r,Info i,String digest,Result result,boolean claimed){
        String version=wire.digestVersion(p);byte[] bytes=wire.encode(i.kind(),result,version,digest);String outcome,reason;
        if(result instanceof CreateResult x){outcome=x.outcome();reason=x.reasonCode();}else if(result instanceof LineResult x){outcome=x.outcome();reason=x.reasonCode();}else{var x=(LeaseResult)result;outcome=x.outcome();reason=x.reasonCode();}
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,client_seq,sequence_claimed,digest_version,digest,outcome,reason_code,reply_utf8,originating_client_session,created_at_ms) VALUES (?,?,?,?,'sw-wire/1',?,?,?,?,?,?,?,?,?,?,?,?)",p.kind(),p.id(),p.deviceKey(),i.request(),i.kind(),i.action(),i.work(),i.clientSeq(),claimed,version,digest,outcome,reason,bytes,r.context().clientSessionKey(),System.currentTimeMillis());return bytes;
    }
    private byte[] reject(SharedWorkPrincipal p,Request r,Info i,String digest,String why,boolean claimed){
        Result result=switch(i.kind()){case "createWork"->new CreateResult(i.request(),null,"rejected",why,null,null,null);case "line"->new LineResult(i.work().toString(),i.request(),"rejected",why,null,null,null);default->new LeaseResult(i.work().toString(),i.request(),"rejected",why,null,null,null,null);};return save(p,r,i,digest,result,claimed);
    }
    private String lineGuard(Map<String,Object> l,Long version,Long fence){if(l==null)return "TARGET_NOT_FOUND";if(l.get("deleted_seq")!=null)return "TARGET_DELETED";if(!Objects.equals(version,n(l,"version")))return "VERSION_CONFLICT";return Objects.equals(fence,n(l,"fence"))?null:"STALE_FENCE";}
    /** 格の書き込み（11-09 ② 同時編集・設計稿 v3 §1）: 借りと柵は見ず、版だけで「後から書いた方が勝つ」。消す・移すは {@link #lineGuard}＋{@link #writable} のまま。 */
    private String cellGuard(Map<String,Object> l,Long version){if(l==null)return "TARGET_NOT_FOUND";if(l.get("deleted_seq")!=null)return "TARGET_DELETED";return Objects.equals(version,n(l,"version"))?null:"VERSION_CONFLICT";}
    private boolean mine(SharedWorkPrincipal p,Map<String,Object> l){return p.kind().equals(l.get("lease_actor_kind"))&&p.id().equals(l.get("lease_actor_id_text"))&&p.deviceKey().equals(l.get("lease_device_key"));}
    private boolean held(Map<String,Object> l){return l.get("lease_expires_at_ms")!=null&&n(l,"lease_expires_at_ms")>System.currentTimeMillis();}
    private String writable(SharedWorkPrincipal p,Map<String,Object> l){return l.get("lease_actor_kind")==null?"LEASE_REQUIRED":!held(l)?"LEASE_EXPIRED":!mine(p,l)?"LEASE_REQUIRED":null;}
    private String unadopted(Info i,String line){int count=jdbc.queryForObject("SELECT count(*) FROM shared_work_pending_revisions WHERE work_id=? AND source_line_id=? AND ended_seq IS NULL",Integer.class,i.work(),line);count+=jdbc.queryForObject("SELECT count(*) FROM shared_work_adoption_sources WHERE work_id=? AND line_id_snapshot=? AND active",Integer.class,i.work(),line);return count==0?null:"RECONCILIATION_REQUIRED";}
    private Map<String,String> raw(String value){JsonNode n=json.parse(value.getBytes(StandardCharsets.UTF_8),262144);Map<String,String> m=new LinkedHashMap<>();n.fields().forEachRemaining(e->m.put(e.getKey(),FieldBusinessCodec.text(e.getValue())));return m;}
    private byte[] input(SharedWorkPrincipal p,Request r,Info i,String digest,Map<String,Object> w,Map<String,Object> l,InputChanged c,String why){
        if(why==null)why=cellGuard(l,c.expectedVersion());if(why==null)why=unadopted(i,c.lineId());
        var rows=jdbc.queryForList("SELECT * FROM shared_work_readings WHERE work_id=? AND reading_id=?",i.work(),c.readingId());var reading=rows.isEmpty()?null:rows.getFirst();
        if(why==null)why=reading==null||!c.lineId().equals(reading.get("line_id"))?"TARGET_NOT_FOUND":reading.get("deleted_seq")!=null?"TARGET_DELETED":null;
        if(why==null&&(n(w,"seq")==FieldBusinessCodec.MAX||n(l,"version")==FieldBusinessCodec.MAX))why="COUNTER_EXHAUSTED";
        if(why!=null)return reject(p,r,i,digest,why,true);
        var values=raw((String)reading.get("inputs_json_text"));values.put(c.field(),c.value());long next=n(w,"seq")+1,version=n(l,"version")+1;
        jdbc.update("UPDATE shared_work_readings SET inputs_json_text=?,updated_at_ms=? WHERE work_id=? AND reading_id=?",document(values),System.currentTimeMillis(),i.work(),c.readingId());bumpLine(i.work(),c.lineId(),version);advance(w,next);
        event(p,i,w,next,"inputChanged",c.lineId(),version,c.readingId(),object("field",c.field(),"value",c.value()));return save(p,r,i,digest,new LineResult(i.work().toString(),i.request(),"accepted",null,new Cursor(i.epoch(),next),version,n(l,"fence")),true);
    }
    /** 作った行に付ける借りの値。外場の端末は付けない（null）—— 外場は借りを取りも返しもしない（同時編集・leaseWrites=false）ので、付けた 60 秒の借りは誰も放さず、その間 PC の削除が LINE_BUSY で断られ続けた（2.0 11-10 立項【3】）。「いま入力中」は在場札が持つ。 */
    static <T> T lessee(SharedWorkPrincipal p,T value){return "FIELD_TERMINAL".equals(p.kind())?null:value;}
    private byte[] append(SharedWorkPrincipal p,Request r,Info i,String digest,Map<String,Object> w,Map<String,Object> l,AppendReading c,String why){
        if("FIELD_TERMINAL".equals(p.kind())&&!"small".equals(c.source()))throw new FieldProtocolException(403,"NOT_AUTHORIZED");
        if(why==null)why=c.createLine()?(l==null?null:l.get("deleted_seq")==null?"TARGET_EXISTS":"TARGET_DELETED"):cellGuard(l,c.expectedVersion());if(why==null)why=unadopted(i,c.lineId());
        if(why==null&&"FIELD_TERMINAL".equals(p.kind())&&"complete".equals(jdbc.queryForObject("SELECT status FROM shared_work_field_part WHERE work_id=?",String.class,i.work())))why="RECONCILIATION_REQUIRED";
        var previous=jdbc.queryForList("SELECT deleted_seq FROM shared_work_readings WHERE work_id=? AND reading_id=?",i.work(),c.readingId());if(why==null&&!previous.isEmpty())why=previous.getFirst().get("deleted_seq")==null?"TARGET_EXISTS":"TARGET_DELETED";
        if(why==null)for(var row:jdbc.queryForList("SELECT inputs_json_text FROM shared_work_readings WHERE work_id=? AND line_id=? AND deleted_seq IS NULL",i.work(),c.lineId())){var other=raw((String)row.get("inputs_json_text"));if(FieldCatalogService.unassigned(other.get("itemId"))||FieldCatalogService.unassigned(c.inputs().get("itemId")))continue;if(!Objects.equals(other.get("itemId"),c.inputs().get("itemId"))||!Objects.equals(other.get("unitCode"),c.inputs().get("unitCode"))){why="RECONCILIATION_REQUIRED";break;}}
        if(why==null&&(n(w,"seq")==FieldBusinessCodec.MAX||(!c.createLine()&&n(l,"version")==FieldBusinessCodec.MAX)))why="COUNTER_EXHAUSTED";if(why!=null)return reject(p,r,i,digest,why,true);
        long next=n(w,"seq")+1,version=c.createLine()?1:n(l,"version")+1,fence=c.createLine()?1:n(l,"fence"),now=System.currentTimeMillis();
        if(c.createLine())jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,version,fence,lease_actor_kind,lease_actor_id_text,lease_device_key,lease_holder_ref,lease_expires_at_ms,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES (?,?,1,1,?,?,?,?,?,?,?,?,?,?,?,?)",i.work(),c.lineId(),lessee(p,p.kind()),lessee(p,p.id()),lessee(p,p.deviceKey()),lessee(p,"STAFF".equals(p.kind())?"PC":"現場"),lessee(p,now+60000),next,p.kind(),p.id(),p.deviceKey(),i.request(),now,now);else bumpLine(i.work(),c.lineId(),version);
        jdbc.update("INSERT INTO shared_work_readings(work_id,reading_id,line_id,inputs_json_text,source,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",i.work(),c.readingId(),c.lineId(),document(c.inputs()),c.source(),next,p.kind(),p.id(),p.deviceKey(),i.request(),now,now);advance(w,next);
        event(p,i,w,next,"objectCreated",c.lineId(),version,c.readingId(),object("objectType",c.createLine()?"line":"reading","lineId",c.lineId(),"readingId",c.readingId()));return save(p,r,i,digest,new LineResult(i.work().toString(),i.request(),"accepted",null,new Cursor(i.epoch(),next),version,fence),true);
    }
    private byte[] lease(SharedWorkPrincipal p,Request r,Info i,String digest,Map<String,Object> w,Map<String,Object> l,SharedWorkLeaseCommand c,String why){
        if(why==null)why=lineGuard(l,c.expectedVersion(),c.fence());boolean noOp=false;long now=System.currentTimeMillis(),expires=now+60000;
        if(why==null)switch(c.action()){case "renew","release"->why=writable(p,l);case "acquire"->{if(held(l)&&!mine(p,l))why="LEASE_HELD";else noOp=held(l)&&mine(p,l);}case "takeover"->noOp=held(l)&&mine(p,l);default->throw new FieldProtocolException(400,"INVALID_SCHEMA");}
        if(why==null&&"renew".equals(c.action())&&expires<=n(l,"lease_expires_at_ms"))noOp=true;
        if(why==null&&!noOp&&(n(w,"seq")==FieldBusinessCodec.MAX||n(l,"version")==FieldBusinessCodec.MAX||(!"renew".equals(c.action())&&n(l,"fence")==FieldBusinessCodec.MAX)))why="COUNTER_EXHAUSTED";if(why!=null)return reject(p,r,i,digest,why,true);
        long seq=n(w,"seq"),version=n(l,"version"),fence=n(l,"fence");if(!noOp){seq++;version++;if(!c.action().equals("renew"))fence++;boolean release=c.action().equals("release");
            jdbc.update("UPDATE shared_work_lines SET version=?,fence=?,lease_actor_kind=?,lease_actor_id_text=?,lease_device_key=?,lease_holder_ref=?,lease_expires_at_ms=?,updated_at_ms=? WHERE work_id=? AND line_id=?",version,fence,release?null:p.kind(),release?null:p.id(),release?null:p.deviceKey(),release?null:"renew".equals(c.action())?l.get("lease_holder_ref"):"STAFF".equals(p.kind())?"PC":"現場",release?null:expires,now,i.work(),c.lineId());syncPending(i.work(),c.lineId(),version);advance(w,seq);event(p,i,w,seq,"leaseChanged",c.lineId(),version,null,object("fence",fence));
        }
        boolean active=noOp?held(l):!c.action().equals("release");Lease side=new Lease(active,active?(noOp||"renew".equals(c.action())?(String)l.get("lease_holder_ref"):"STAFF".equals(p.kind())?"PC":"現場"):null,active?(noOp?n(l,"lease_expires_at_ms"):expires):null);
        return save(p,r,i,digest,new LeaseResult(i.work().toString(),i.request(),"accepted",null,new Cursor(i.epoch(),seq),version,fence,side),true);
    }
    private void bumpLine(UUID work,String line,long version){jdbc.update("UPDATE shared_work_lines SET version=?,updated_at_ms=? WHERE work_id=? AND line_id=?",version,System.currentTimeMillis(),work,line);syncPending(work,line,version);}
    private void syncPending(UUID work,String line,long version){jdbc.update("UPDATE shared_work_pending_revisions SET pending_raw_version=?,active_line_version=? WHERE work_id=? AND source_line_id=? AND ended_seq IS NULL",version,version,work,line);}
    private void advance(Map<String,Object> w,long seq){jdbc.update("UPDATE shared_works SET seq=?,updated_at_ms=? WHERE id=?",seq,System.currentTimeMillis(),w.get("id"));w.put("seq",seq);}
    private void event(SharedWorkPrincipal p,Info i,Map<String,Object> w,long seq,String type,String line,Long version,String reading,Object payload){
        Object patch=null;if(!"objectCreated".equals(type)){var state=states.state(i.work(),w);var sources=(List<?>)state.get("sourceStates");patch=object("atCursor",object("epoch",i.epoch(),"seq",seq),"fieldPart",null,"sourceStates",sources.stream().filter(x->line.equals(((Map<?,?>)x).get("lineId"))).toList());}
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,line_version,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",i.work(),i.epoch(),seq,type,line,version,reading,document(payload),document(patch),p.kind(),p.id(),p.deviceKey(),i.request(),System.currentTimeMillis());
        changed(i.work());
    }
    private byte[] query(SharedWorkPrincipal p,QueryRequest q){
        if(q.workId()!=null)work(p,UUID.fromString(q.workId()),false);var rows=record(p,q.requestId());String version=null,digest=null;JsonNode reply;
        if(rows.isEmpty()){
            Result unknown=switch(q.requestKind()){case "createWork"->new CreateResult(q.requestId(),q.workId(),"unknown","RESULT_UNKNOWN",null,null,null);case "line"->new LineResult(q.workId(),q.requestId(),"unknown","RESULT_UNKNOWN",null,null,null);default->new LeaseResult(q.workId(),q.requestId(),"unknown","RESULT_UNKNOWN",null,null,null,null);};return wire.encode("query",new QueryResult(q.requestKind(),unknown),null,null);
        }
        var row=rows.getFirst();if(!"sw-wire/1".equals(row.get("wire_version"))||!q.requestKind().equals(row.get("kind"))||(q.workId()!=null&&!UUID.fromString(q.workId()).equals(row.get("work_id"))))throw new FieldProtocolException(409,"REQUEST_CONTENT_CONFLICT");if(row.get("work_id")!=null)work(p,(UUID)row.get("work_id"),false);
        reply=json.parse((byte[])row.get("reply_utf8"),65536);return json.encode(object("wireVersion","sw-wire/1","kind","query","result",object("requestKind",q.requestKind(),"reply",reply.get("result")),"digestVersion",row.get("digest_version"),"digest",((String)row.get("digest")).trim()),65536);
    }
    @Transactional public byte[] originalFieldQuery(CurrentActor actor,byte[] body){JsonNode root=json.parse(body,262144);var copy=root.deepCopy();String terminal=FieldBusinessCodec.text(root.get("terminalId"));((com.fasterxml.jackson.databind.node.ObjectNode)copy).remove("terminalId");QueryRequest q=(QueryRequest)wire.decode("query",json.encode(copy,262144));var p=terminals.originalField(actor,terminal,q.context().deviceKey(),q.workId()==null?null:UUID.fromString(q.workId()));return query(p,q);}
}
