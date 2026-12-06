package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.FieldBusinessCommand;
import com.scrapmetalrecycling.dto.sharedwork.FieldBusinessCommand.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.math.BigDecimal;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/** Receiver transactions only. Formal slip/customer/session mutation remains the core bridge's job. */
@Service
public class FieldBusinessService {
    private final JdbcTemplate jdbc;
    private final FieldTerminalService terminals;
    private final FieldBusinessCodec codec;
    private final FieldCatalogService catalog;
    private final FieldStateService states;
    private final SharedWorkRequestCoordinator coordinator;
    public FieldBusinessService(JdbcTemplate jdbc,FieldTerminalService terminals,FieldBusinessCodec codec,FieldCatalogService catalog,FieldStateService states,SharedWorkRequestCoordinator coordinator){this.jdbc=jdbc;this.terminals=terminals;this.codec=codec;this.catalog=catalog;this.states=states;this.coordinator=coordinator;}
    /** 共有作業の変化を待っている PC／外場へ確定後に知らせる（{@link SharedWorkChangeHub}）。直接 new する試験では null。 */
    private SharedWorkChangeHub changes;
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setChangeHub(SharedWorkChangeHub changes){this.changes=changes;}
    private void changed(java.util.UUID work){if(changes!=null)changes.afterCommit(work);}
    private static long n(Map<String,Object> row,String key){return ((Number)row.get(key)).longValue();}
    private String document(Object v){return new String(codec.encode(v,262144),StandardCharsets.UTF_8);}
    private Map<String,String> inputs(String raw) {
        JsonNode j=codec.parse(raw.getBytes(StandardCharsets.UTF_8),262144);Map<String,String> m=new LinkedHashMap<>();j.fields().forEachRemaining(e->m.put(e.getKey(),FieldBusinessCodec.text(e.getValue())));return m;
    }
    private Map<String,Object> work(SharedWorkPrincipal p,UUID id) {
        List<Map<String,Object>> rows=jdbc.queryForList("SELECT * FROM shared_works WHERE id=? AND scope_shift_id=? FOR UPDATE",id,p.shiftId());
        if(rows.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");return rows.getFirst();
    }
    private void requestLock(SharedWorkPrincipal p,String request){coordinator.lock(p,request);}
    private List<Map<String,Object>> record(SharedWorkPrincipal p,String id) {
        return jdbc.queryForList("SELECT * FROM shared_work_requests WHERE actor_kind=? AND actor_id_text=? AND device_key=? AND request_id=?",p.kind(),p.id(),p.deviceKey(),id);
    }
    private String pendingGuard(UUID work,String line,Pending expected,List<Map<String,Object>> bindings,Map<Long,Long> slipVersions) {
        List<Map<String,Object>> rows=jdbc.queryForList("SELECT * FROM shared_work_pending_revisions WHERE work_id=? AND source_line_id=? AND ended_seq IS NULL FOR UPDATE",work,line);
        if(rows.isEmpty()) {
            Integer adopted=jdbc.queryForObject("SELECT count(*) FROM shared_work_adoption_sources WHERE work_id=? AND line_id_snapshot=? AND active",Integer.class,work,line);
            return expected==null && adopted==0?null:"RECONCILIATION_REQUIRED";
        }
        Map<String,Object> r=rows.getFirst();
        if(expected==null || !expected.sourceId().equals(line) || !expected.pendingRevisionId().equals(r.get("pending_revision_id")) || !expected.activeAdoptionId().equals(r.get("active_adoption_id")) || !expected.bindingId().equals(r.get("binding_id")) || expected.pendingRawVersion()!=n(r,"pending_raw_version") || expected.baseCoreSlipVersion()!=n(r,"base_core_slip_version") || expected.bindingVersion()!=n(r,"binding_version"))return "RECONCILIATION_REQUIRED";
        List<Map<String,Object>> heads=jdbc.queryForList("SELECT b.* FROM shared_work_binding_heads h JOIN shared_work_core_bindings b ON b.binding_id=h.binding_id AND b.binding_version=h.binding_version WHERE h.work_id=? FOR UPDATE OF h",work);
        if(heads.isEmpty() || !expected.bindingId().equals(heads.getFirst().get("binding_id")) || expected.bindingVersion()!=n(heads.getFirst(),"binding_version"))return "STALE_BINDING";
        bindings.add(heads.getFirst());
        List<Map<String,Object>> targets=jdbc.queryForList("SELECT t.slip_live_id,t.item_live_id FROM shared_work_adoption_sources a JOIN shared_work_core_targets t ON t.target_id=a.target_id AND t.work_id=a.work_id WHERE a.work_id=? AND a.adoption_id=? AND a.line_id_snapshot=? AND a.active ORDER BY t.target_id",work,expected.activeAdoptionId(),line);
        if(targets.isEmpty() || targets.stream().anyMatch(t->t.get("slip_live_id")==null || t.get("item_live_id")==null))return "RECONCILIATION_REQUIRED";
        TreeSet<Long> slips=new TreeSet<>();for(Map<String,Object> t:targets)slips.add(((Number)t.get("slip_live_id")).longValue());
        for(long id:slips) {
            Long existing=slipVersions.putIfAbsent(id,expected.baseCoreSlipVersion());
            if(existing!=null && existing.longValue()!=expected.baseCoreSlipVersion())return "RECONCILIATION_REQUIRED";
        }
        return "EDITABLE_PENDING".equals(r.get("core_gate"))?null:"CORE_LOCKED";
    }
    private String lease(Map<String,Object> line,SharedWorkPrincipal p,Long version,Long fence) {
        if(line==null)return "TARGET_NOT_FOUND";if(line.get("deleted_seq")!=null)return "TARGET_DELETED";
        if(!Objects.equals(version,n(line,"version")))return "VERSION_CONFLICT";if(!Objects.equals(fence,n(line,"fence")))return "STALE_FENCE";
        if(line.get("lease_actor_kind")==null)return "LEASE_REQUIRED";
        if(n(line,"lease_expires_at_ms")<=System.currentTimeMillis())return "LEASE_EXPIRED";
        if(!p.kind().equals(line.get("lease_actor_kind")) || !p.id().equals(line.get("lease_actor_id_text")) || !p.deviceKey().equals(line.get("lease_device_key")))return "LEASE_REQUIRED";return null;
    }
    /** 格の書き込み（11-09 ② 同時編集・設計稿 v3 §1）: 読取の記録・訂正は借りと柵を見ず版だけ。別の行へ移す訂正（target あり）・消す・行を閉じる類は従来どおり {@link #lease}。 */
    private static boolean cellWrite(FieldBusinessCommand c){return c.target()==null&&(c.action().equals("completeReading")||c.action().equals("correctReading"));}
    private String cell(Map<String,Object> line,Long version){if(line==null)return "TARGET_NOT_FOUND";if(line.get("deleted_seq")!=null)return "TARGET_DELETED";return Objects.equals(version,n(line,"version"))?null:"VERSION_CONFLICT";}
    private String businessGuard(FieldBusinessCommand c,SharedWorkPrincipal p,Map<String,Object> w,Map<String,Map<String,Object>> locked) {
        if(n(w,"epoch")!=c.epoch())return "STALE_EPOCH";if(!"open".equals(w.get("lifecycle")))return "WORK_NOT_EDITABLE";
        if(c.expectedWorkSeq()!=null && c.expectedWorkSeq()!=n(w,"seq"))return "VERSION_CONFLICT";
        if(c.lineId()==null)return null;
        Map<String,Object> line=locked.get(c.lineId());boolean create=Boolean.TRUE.equals(c.createLine());
        if(create) { if(line!=null)return line.get("deleted_seq")==null?"TARGET_EXISTS":"TARGET_DELETED"; }
        else if(cellWrite(c)) { String error=cell(line,c.expectedVersion());if(error!=null)return error; }
        else { String error=lease(line,p,c.expectedVersion(),c.fence());if(error!=null)return error; }
        List<Map<String,Object>> bindings=new ArrayList<>();Map<Long,Long> slipVersions=new TreeMap<>();
        String error=pendingGuard(c.workId(),c.lineId(),c.pending(),bindings,slipVersions);if(error!=null)return error;
        if(c.target()!=null) {
            Target t=c.target();Map<String,Object> target=locked.get(t.lineId());
            if(t.createLine()) {if(target!=null)return target.get("deleted_seq")==null?"TARGET_EXISTS":"TARGET_DELETED";}
            else {error=lease(target,p,t.expectedVersion(),t.fence());if(error!=null)return error;}
            error=pendingGuard(c.workId(),t.lineId(),t.pending(),bindings,slipVersions);if(error!=null)return error;
        }
        // Collect BOTH branches before acquiring core locks. No target-binding lock
        // may be acquired after source-customer/slip/session locks.
        TreeSet<Long> customerIds=new TreeSet<>();TreeSet<String> sessionIds=new TreeSet<>();
        for(Map<String,Object> b:bindings) {
            for(String k:List.of("current_customer_live","target_customer_live"))if(b.get(k)!=null)customerIds.add(((Number)b.get(k)).longValue());
            if(b.get("counter_session_live")!=null)sessionIds.add(b.get("counter_session_live").toString());
        }
        for(long id:customerIds)jdbc.queryForList("SELECT id FROM customers WHERE id=? FOR UPDATE",id);
        for(var entry:slipVersions.entrySet()) {
            List<Long> versions=jdbc.queryForList("SELECT version FROM slips WHERE id=? FOR UPDATE",Long.class,entry.getKey());
            if(versions.isEmpty() || versions.getFirst().longValue()!=entry.getValue())return "RECONCILIATION_REQUIRED";
        }
        for(String id:sessionIds)jdbc.queryForList("SELECT id FROM counter_sessions WHERE id=? FOR UPDATE",UUID.fromString(id));
        return null;
    }
    private String lineProductGuard(UUID work,String line,String exceptReading,Map<String,String> raw) {
        for(Map<String,Object> row:jdbc.queryForList("SELECT reading_id,inputs_json_text FROM shared_work_readings WHERE work_id=? AND line_id=? AND deleted_seq IS NULL ORDER BY reading_id",work,line)) {
            if(Objects.equals(exceptReading,row.get("reading_id")))continue;
            Map<String,String> existing=inputs((String)row.get("inputs_json_text"));
            // 品名未入力の計量は同じ行の品名と比べない（10-26 晚 裁定 141・後から PC か外場が品名を入れる）
            if(FieldCatalogService.unassigned(raw.get("itemId"))||FieldCatalogService.unassigned(existing.get("itemId")))continue;
            if(!Objects.equals(raw.get("itemId"),existing.get("itemId")) || !Objects.equals(raw.get("unitCode"),existing.get("unitCode")))return "INVALID_READING";
        }
        return null;
    }
    /** 外場の読取が指す品目。品名未入力（""）・ゴミ（"gomi"）なら {@link FieldCatalogService#sentinel}（マスタを引かない） */
    private FieldCatalogService.Product ofReading(String rawId){var s=FieldCatalogService.sentinel(rawId);return s!=null?s:catalog.current(rawId);}
    private static Long productIdOf(Numbers n){return n.product()==FieldCatalogService.UNASSIGNED||n.product()==FieldCatalogService.GARBAGE?null:n.product().id();}
    private record Numbers(FieldCatalogService.Product product,FieldMeasurement.Value measurement) {
        BigDecimal gross(){return measurement.gross();}BigDecimal deduction(){return measurement.deduction();}
    }
    private Numbers complete(Map<String,String> raw,String master) {
        var product=ofReading(raw.get("itemId"));
        if(!product.revision().equals(master))throw new FieldProtocolException(400,"MASTER_CHANGED");
        if(product.unit()==null || !product.unit().equals(raw.get("unitCode")))throw new FieldProtocolException(400,"INVALID_UNIT");
        var measured=FieldMeasurement.from(raw,product.unit());
        if(product==FieldCatalogService.GARBAGE)garbageGuard(measured);
        return new Numbers(product,measured);
    }
    /**
     * ゴミの読取（契約 field-gomi-contract §1）: 総重量と皮重だけ。ダスト・重量引は 0、正味（総重量−皮重）は 0 より大きい。
     * kg と皮重 ≥ 0 は {@link FieldMeasurement} と上の単位の照合が既に止める。買取だけ（販売では受けない）は伝票の保存（OffSlipChargeService）が止める ——
     * 外場の作業はまだ売り買いを持たない
     */
    static void garbageGuard(FieldMeasurement.Value v){
        FieldBusinessCodec.require(v.dustRate().signum()==0 && v.deduction().signum()==0 && v.gross().subtract(v.tare()).signum()>0,400,"INVALID_READING");
    }
    private byte[] reply(FieldBusinessCommand c,Map<String,Object> w,String digest,String error,boolean changed,List<Object> lines,List<Object> sources,Object tombstone) {
        Object result=object("action",c.action(),"requestId",c.requestId(),"workId",c.workId().toString(),"outcome",error==null?"accepted":"rejected","reasonCode",error,"changed",changed,"cursor",error==null?object("epoch",n(w,"epoch"),"seq",n(w,"seq")):null,"affectedLines",error==null?lines:List.of(),"recordedSources",error==null?sources:List.of(),"tombstones",error==null?tombstone:null,"fieldState",error==null?states.state(c.workId(),w):null);
        return codec.encode(object("wireVersion",FieldBusinessCodec.PROFILE,"kind","write","result",result,"digestVersion","sw-digest/2","digest",digest),65536);
    }
    private byte[] save(FieldBusinessCommand c,SharedWorkPrincipal p,Map<String,Object> w,String digest,String error,boolean changed,boolean claimed,List<Object> lines,List<Object> sources,Object tombstone) {
        byte[] bytes=reply(c,w,digest,error,changed,lines,sources,tombstone);
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,client_seq,sequence_claimed,digest_version,digest,outcome,reason_code,reply_utf8,originating_client_session,created_at_ms) VALUES (?,?,?,?,'field-producer/1','producer',?,?,?,?, 'sw-digest/2',?,?,?,?,?,?)",p.kind(),p.id(),p.deviceKey(),c.requestId(),c.action(),c.workId(),c.clientSeq(),claimed,digest,error==null?"accepted":"rejected",error,bytes,c.clientSessionKey(),System.currentTimeMillis());
        return bytes;
    }
    private void newLine(FieldBusinessCommand c,SharedWorkPrincipal p,String line,long seq) {
        long now=System.currentTimeMillis();
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,version,fence,lease_actor_kind,lease_actor_id_text,lease_device_key,lease_holder_ref,lease_expires_at_ms,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES (?,?,1,1,?,?,?,?,?,?,?,?,?,?,?,?)",c.workId(),line,TypedSharedWorkService.lessee(p,p.kind()),TypedSharedWorkService.lessee(p,p.id()),TypedSharedWorkService.lessee(p,p.deviceKey()),TypedSharedWorkService.lessee(p,"STAFF".equals(p.kind())?"PC":"現場"),TypedSharedWorkService.lessee(p,now+60000),seq,p.kind(),p.id(),p.deviceKey(),c.requestId(),now,now);
    }
    private Object sourceReply(Map<String,Object> s){
        var out=object("readingId",s.get("reading_id"),"sourceVersion",n(s,"source_version"),"grossDecimal",((BigDecimal)s.get("gross")).toPlainString(),"deductionDecimal",((BigDecimal)s.get("deduction")).toPlainString(),"unitCode",s.get("unit_code"));
        if(n(s,"measurement_version")==2){out.put("measurementVersion",2);out.put("tareDecimal",((BigDecimal)s.get("tare")).toPlainString());out.put("dustRateDecimal",((BigDecimal)s.get("dust_rate")).toPlainString());}return out;
    }
    @Transactional
    public byte[] write(String credential,byte[] body) {
        return writeTrusted(terminals.lockVerified(credential).principal(),body);
    }
    @Transactional
    public byte[] write(CurrentActor actor,byte[] body){
        JsonNode root=codec.parse(body,262144);return writeTrusted(terminals.lockStaff(actor,FieldBusinessCodec.text(root.get("deviceKey"))),body);
    }
    private byte[] writeTrusted(SharedWorkPrincipal p,byte[] body){
        FieldBusinessCommand c;
        try {c=codec.decode(body);} catch(FieldProtocolException e) {
            if(!e.code().equals("UNSUPPORTED_PROTOCOL"))throw e;
            FieldBusinessCommand other=codec.decodeOtherProfile(body);codec.canonical(other,p);
            requestLock(p,other.requestId());
            if(!record(p,other.requestId()).isEmpty())throw new FieldProtocolException(409,"REQUEST_CONTENT_CONFLICT");
            throw e;
        }
        String digest=FieldBusinessCodec.sha256(codec.canonical(c,p));requestLock(p,c.requestId());
        List<Map<String,Object>> previous=record(p,c.requestId());
        if(!previous.isEmpty()) { Map<String,Object> old=previous.getFirst();if(!"field-producer/1".equals(old.get("wire_version")) || !digest.equals(((String)old.get("digest")).trim()))throw new FieldProtocolException(409,"REQUEST_CONTENT_CONFLICT");work(p,c.workId());return (byte[])old.get("reply_utf8"); }
        Map<String,Object> w=work(p,c.workId());
        Integer claimed=jdbc.queryForObject("SELECT count(*) FROM shared_work_requests WHERE actor_kind=? AND actor_id_text=? AND device_key=? AND work_id=? AND client_seq=? AND sequence_claimed",Integer.class,p.kind(),p.id(),p.deviceKey(),c.workId(),c.clientSeq());
        if(claimed!=0)return save(c,p,w,digest,"CLIENT_SEQUENCE_CONFLICT",false,false,List.of(),List.of(),null);
        if(c.action().equals("discardWork"))return discard(c,p,w,digest);
        if(c.action().equals("amendPlate"))return amendPlate(c,p,w,digest);
        TreeSet<String> ids=new TreeSet<>();if(c.lineId()!=null)ids.add(c.lineId());if(c.target()!=null)ids.add(c.target().lineId());Map<String,Map<String,Object>> locked=new LinkedHashMap<>();
        for(String id:ids) {var rows=jdbc.queryForList("SELECT * FROM shared_work_lines WHERE work_id=? AND line_id=? FOR UPDATE",c.workId(),id);if(!rows.isEmpty())locked.put(id,rows.getFirst());}
        String error=businessGuard(c,p,w,locked);if(error!=null)return save(c,p,w,digest,error,false,true,List.of(),List.of(),null);
        // 車番が入るまで内場へ送らない（11-08 大王「至少得有一个车号吧」・141 の「空でも送れる」を覆す）。「0」＝ナンバーなしは送れる。明細が無くても送れる
        if(c.action().equals("markFieldPartCompleted") && plateNumberBlank(w))return save(c,p,w,digest,"PLATE_REQUIRED",false,true,List.of(),List.of(),null);
        Map<String,Object> reading=null;Map<String,String> raw=c.inputs();Numbers numbers=null;
        if(c.readingId()!=null) {
            var rows=jdbc.queryForList("SELECT * FROM shared_work_readings WHERE work_id=? AND reading_id=? FOR UPDATE",c.workId(),c.readingId());
            if(c.action().equals("reopenFieldPartOnNewGoods")) {if(!rows.isEmpty())error=rows.getFirst().get("deleted_seq")==null?"TARGET_EXISTS":"TARGET_DELETED";}
            else if(rows.isEmpty())error="TARGET_NOT_FOUND";else {reading=rows.getFirst();if(!c.lineId().equals(reading.get("line_id")))error="TARGET_NOT_FOUND";else if(reading.get("deleted_seq")!=null)error="TARGET_DELETED";}
        }
        if(error!=null)return save(c,p,w,digest,error,false,true,List.of(),List.of(),null);
        if(c.action().equals("completeReading")||c.action().equals("correctReading")) {
            if(!"small".equals(reading.get("source")))return save(c,p,w,digest,"INVALID_READING",false,true,List.of(),List.of(),null);
            try {if(raw==null)raw=inputs((String)reading.get("inputs_json_text"));numbers=complete(raw,c.masterRevision());
                // その場の訂正で品目を替えるのは PC の開単と同じ「選び直し」。同じ行に別の計量が残る場合だけ下の lineProductGuard が拒む
                // （2026-10-13 DT3: 一律に拒んでいたため品目の訂正が毎回 INVALID_READING になり、端末の保留ごと車が固まった）
            } catch(FieldProtocolException e) {error=e.code().equals("INVALID_UNIT")||e.code().equals("MASTER_CHANGED")?e.code():"INVALID_READING";}
        } else if(c.action().equals("reopenFieldPartOnNewGoods")) {
            try {if(!ofReading(raw.get("itemId")).revision().equals(c.masterRevision()))error="MASTER_CHANGED";}catch(FieldProtocolException e){error="INVALID_READING";}
        }
        if(error!=null)return save(c,p,w,digest,error,false,true,List.of(),List.of(),null);
        if(raw!=null) {
            String destination=c.target()==null?c.lineId():c.target().lineId();
            error=lineProductGuard(c.workId(),destination,c.readingId(),raw);
            if(error!=null)return save(c,p,w,digest,error,false,true,List.of(),List.of(),null);
        }
        Map<String,Object> part=jdbc.queryForMap("SELECT * FROM shared_work_field_part WHERE work_id=? FOR UPDATE",c.workId());boolean noOp=c.action().equals("markFieldPartCompleted") && "complete".equals(part.get("status"));Map<String,Object> existing=null;
        if(numbers!=null && reading.get("current_source_version")!=null) {
            existing=jdbc.queryForMap("SELECT * FROM shared_work_recorded_sources WHERE work_id=? AND reading_id=? AND source_version=?",c.workId(),c.readingId(),reading.get("current_source_version"));
            noOp=c.target()==null && c.reason()==null && numbers.product().revision().equals(((String)existing.get("master_revision")).trim()) && codec.parse(document(raw).getBytes(StandardCharsets.UTF_8),262144).equals(codec.parse(((String)existing.get("raw_inputs_json_text")).getBytes(StandardCharsets.UTF_8),262144));
        }
        List<Object> affected=new ArrayList<>(),sources=new ArrayList<>();
        if(noOp) {if(c.lineId()!=null){var l=locked.get(c.lineId());affected.add(object("lineId",c.lineId(),"lineVersion",n(l,"version"),"fence",n(l,"fence")));}if(existing!=null)sources.add(sourceReply(existing));return save(c,p,w,digest,null,false,true,affected,sources,null);}
        if(n(w,"seq")==FieldBusinessCodec.MAX || n(part,"version")==FieldBusinessCodec.MAX || locked.values().stream().anyMatch(l->n(l,"version")==FieldBusinessCodec.MAX))return save(c,p,w,digest,"COUNTER_EXHAUSTED",false,true,List.of(),List.of(),null);
        long next=n(w,"seq")+1,now=System.currentTimeMillis();String target=c.target()==null?c.lineId():c.target().lineId();
        if(Boolean.TRUE.equals(c.createLine()))newLine(c,p,c.lineId(),next);if(c.target()!=null && c.target().createLine())newLine(c,p,target,next);
        Object tombstone=null;
        if(c.action().equals("removeLine")) {
            int count=jdbc.update("UPDATE shared_work_readings SET deleted_seq=?,updated_at_ms=? WHERE work_id=? AND line_id=? AND deleted_seq IS NULL",next,now,c.workId(),c.lineId());
            jdbc.update("UPDATE shared_work_lines SET deleted_seq=? WHERE work_id=? AND line_id=?",next,c.workId(),c.lineId());tombstone=object("lineId",c.lineId(),"readingId",null,"removedReadingsCount",(long)count);
        } else if(c.action().equals("removeReading")) {
            jdbc.update("UPDATE shared_work_readings SET deleted_seq=?,updated_at_ms=? WHERE work_id=? AND reading_id=?",next,now,c.workId(),c.readingId());tombstone=object("lineId",null,"readingId",c.readingId(),"removedReadingsCount",1L);
        } else if(c.action().equals("reopenFieldPartOnNewGoods")) {
            jdbc.update("INSERT INTO shared_work_readings(work_id,reading_id,line_id,inputs_json_text,source,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES (?,?,?,?, 'small',?,?,?,?,?,?,?)",c.workId(),c.readingId(),c.lineId(),document(raw),next,p.kind(),p.id(),p.deviceKey(),c.requestId(),now,now);
        } else if(numbers!=null) {
            jdbc.update("UPDATE shared_work_readings SET line_id=?,inputs_json_text=?,recorded_value=?,recorded_unit_code=?,recorded_source='small',current_source_version=?,updated_at_ms=? WHERE work_id=? AND reading_id=?",target,document(raw),numbers.measurement().net().doubleValue(),numbers.product().unit(),next,now,c.workId(),c.readingId());
        }
        for(String id:ids) {
            Map<String,Object> l=locked.get(id);long version=l==null?1:n(l,"version")+1,fence=l==null?1:n(l,"fence");
            if(l!=null)jdbc.update("UPDATE shared_work_lines SET version=?,updated_at_ms=? WHERE work_id=? AND line_id=?",version,now,c.workId(),id);
            jdbc.update("UPDATE shared_work_pending_revisions SET pending_raw_version=?,active_line_version=? WHERE work_id=? AND source_line_id=? AND ended_seq IS NULL",version,version,c.workId(),id);
            affected.add(object("lineId",id,"lineVersion",version,"fence",fence));
        }
        if(numbers!=null) {
            long version=jdbc.queryForObject("SELECT version FROM shared_work_lines WHERE work_id=? AND line_id=?",Long.class,c.workId(),target);
            jdbc.update("INSERT INTO shared_work_recorded_sources(work_id,reading_id,source_version,line_id_snapshot,epoch,line_version_snapshot,product_id_snapshot,product_live_id,unit_code,master_revision,source,raw_inputs_json_text,gross,deduction,tare,dust_rate,measurement_version,original_actor_kind,original_actor_id_text,original_device_key,committed_actor_kind,committed_actor_id_text,committed_device_key,committed_request_id,committed_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,'small',?,?,?,?,?,?,?,?,?,?,?,?,?,?)",c.workId(),c.readingId(),next,target,c.epoch(),version,productIdOf(numbers),productIdOf(numbers),numbers.product().unit(),c.masterRevision(),document(raw),numbers.gross(),numbers.deduction(),numbers.measurement().tare(),numbers.measurement().dustRate(),numbers.measurement().version(),reading.get("created_actor_kind"),reading.get("created_actor_id_text"),reading.get("created_device_key"),p.kind(),p.id(),p.deviceKey(),c.requestId(),now);
            var source=object("readingId",c.readingId(),"sourceVersion",next,"grossDecimal",numbers.gross().toPlainString(),"deductionDecimal",numbers.deduction().toPlainString(),"unitCode",numbers.product().unit());
            if(numbers.measurement().version()==2){source.put("measurementVersion",2);source.put("tareDecimal",numbers.measurement().tare().toPlainString());source.put("dustRateDecimal",numbers.measurement().dustRate().toPlainString());}sources.add(source);
        }
        if(c.action().equals("markFieldPartCompleted")||c.action().equals("reopenFieldPartOnNewGoods"))jdbc.update("UPDATE shared_work_field_part SET status=?,version=version+1,changed_epoch=?,changed_seq=? WHERE work_id=?",c.action().equals("markFieldPartCompleted")?"complete":"weighing",c.epoch(),next,c.workId());
        // 内場が「戻す」した作業を外場が送り直したら、その戻しは終わる（V162・大王 10-18 内場草稿 v1）
        if(c.action().equals("markFieldPartCompleted"))jdbc.update("UPDATE shared_work_field_returns SET ended_kind='RESENT',ended_seq=?,ended_at_ms=? WHERE work_id=? AND ended_kind IS NULL",next,now,c.workId());
        jdbc.update("UPDATE shared_works SET seq=?,updated_at_ms=?,producer_checkpoint_seen=TRUE WHERE id=?",next,now,c.workId());w.put("seq",next);
        jdbc.update("INSERT INTO shared_work_mutations(mutation_id,work_id,cursor_epoch,cursor_seq,action,reading_id,before_line_id,after_line_id,before_json_text,after_json_text,reason_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",UUID.randomUUID(),c.workId(),c.epoch(),next,c.action(),c.readingId(),reading==null?null:reading.get("line_id"),target,document(reading==null?null:codec.parse(((String)reading.get("inputs_json_text")).getBytes(StandardCharsets.UTF_8),262144)),document(raw),document(c.reason()),p.kind(),p.id(),p.deviceKey(),c.requestId(),now);
        long partVersion=jdbc.queryForObject("SELECT version FROM shared_work_field_part WHERE work_id=?",Long.class,c.workId());Object cursor=object("epoch",c.epoch(),"seq",next);
        Object event=object("type","checkpointRequired","cursor",cursor,"action",c.action(),"fieldPartVersion",partVersion,"changedSourceIds",new ArrayList<>(ids),"snapshotFloor",cursor);
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,'checkpointRequired',?,?,?,?,?,?,?,?,?)",c.workId(),c.epoch(),next,c.lineId(),c.readingId(),document(event),"null",p.kind(),p.id(),p.deviceKey(),c.requestId(),now);
        changed(c.workId());
        return save(c,p,w,digest,null,true,true,affected,sources,tombstone);
    }
    /**
     * 来場の車番・車牌を直す（work 級・FIELD 端末だけ）。metadata の plate だけを書き換え、元の値は mutation に before/after で残す。
     * すでに送信済み（complete）でまだ内場が取っていなければ外場部分は weighing へ戻る（再送信が要る・reopen と同じ field_part の動き）。
     * 内場が取った後（PC タブの登録・伝票の紐付け・binding/adoption/core/pending のどれかの痕がある）も直せる（大王 11-01 ①・総司令 承認）：再送信は求めず、PC のタブは
     * 車番だけ追う（客は替えない・操作員が手を入れた車牌は上書きせず橙の一行）。印刷で終わった（open でない）作業は直さない。
     * 旧・新の車番・時刻・端末は mutation（before/after・device_key・at_ms）に残る。値が同じなら何もしない（changed=false）。
     */
    /**
     * 車番を直したときに再送信を求めないか（裁定 176 ①）。実際に内場が取ると残るのは PC タブの登録と伝票の紐付けで、
     * 旧い 6 表（FieldWorkDeletionPolicy）だけでは本番で常に「未取得」になる。削除の門（裁定 116 ⑧）は別の判断なので向こうは変えない。
     */
    private boolean takenByOffice(UUID work) {
        return FieldWorkDeletionPolicy.associationReason(jdbc,work)!=null
            || Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM shared_work_pc_tab_registrations WHERE work_id=?) OR EXISTS(SELECT 1 FROM shared_work_slip_links WHERE work_id=?)",Boolean.class,work,work));
    }
    private byte[] amendPlate(FieldBusinessCommand c,SharedWorkPrincipal p,Map<String,Object> w,String digest) {
        String error=businessGuard(c,p,w,Map.of());
        if(error==null && !"FIELD_TERMINAL".equals(p.kind()))error="FIELD_TERMINAL_REQUIRED";
        if(error!=null)return save(c,p,w,digest,error,false,true,List.of(),List.of(),null);
        boolean takenByOffice=takenByOffice(c.workId());
        var metadata=(com.fasterxml.jackson.databind.node.ObjectNode)codec.parse(((String)w.get("metadata_json_text")).getBytes(StandardCharsets.UTF_8),262144);
        var before=metadata.get("plate");Map<String,String> in=c.inputs();
        Object after=object("number",in.get("number"),"region",blankToNull(in.get("region")),"class",blankToNull(in.get("class")),"kana",blankToNull(in.get("kana")));
        var afterNode=codec.parse(document(after).getBytes(StandardCharsets.UTF_8),262144);
        if(before!=null && before.equals(afterNode))return save(c,p,w,digest,null,false,true,List.of(),List.of(),null);
        if(n(w,"seq")==FieldBusinessCodec.MAX)return save(c,p,w,digest,"COUNTER_EXHAUSTED",false,true,List.of(),List.of(),null);
        Map<String,Object> part=jdbc.queryForMap("SELECT * FROM shared_work_field_part WHERE work_id=? FOR UPDATE",c.workId());
        long next=n(w,"seq")+1,now=System.currentTimeMillis();
        metadata.set("plate",afterNode);
        jdbc.update("UPDATE shared_works SET metadata_json_text=?,seq=?,updated_at_ms=?,producer_checkpoint_seen=TRUE WHERE id=?",document(metadata),next,now,c.workId());w.put("seq",next);
        if(!takenByOffice && "complete".equals(part.get("status")))jdbc.update("UPDATE shared_work_field_part SET status='weighing',version=version+1,changed_epoch=?,changed_seq=? WHERE work_id=?",c.epoch(),next,c.workId());
        jdbc.update("INSERT INTO shared_work_mutations(mutation_id,work_id,cursor_epoch,cursor_seq,action,reading_id,before_line_id,after_line_id,before_json_text,after_json_text,reason_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,?,'amendPlate',NULL,NULL,NULL,?,?,?,?,?,?,?,?)",UUID.randomUUID(),c.workId(),c.epoch(),next,document(before==null?null:before),document(afterNode),document("PLATE_AMENDED"),p.kind(),p.id(),p.deviceKey(),c.requestId(),now);
        long partVersion=jdbc.queryForObject("SELECT version FROM shared_work_field_part WHERE work_id=?",Long.class,c.workId());Object cursor=object("epoch",c.epoch(),"seq",next);
        // 読み取り側が今までの checkpointRequired と同じ形で「読み直せ」を受け取る（車牌は一覧・snapshot の summary に載る）
        Object event=object("type","checkpointRequired","cursor",cursor,"action",c.action(),"fieldPartVersion",partVersion,"changedSourceIds",new ArrayList<>(),"snapshotFloor",cursor);
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,'checkpointRequired',NULL,NULL,?,?,?,?,?,?,?)",c.workId(),c.epoch(),next,document(event),"null",p.kind(),p.id(),p.deviceKey(),c.requestId(),now);
        changed(c.workId());
        return save(c,p,w,digest,null,true,true,List.of(),List.of(),null);
    }
    private static String blankToNull(String v) { return v==null||v.isEmpty()?null:v; }
    private boolean plateNumberBlank(Map<String,Object> w) {
        var plate=codec.parse(((String)w.get("metadata_json_text")).getBytes(StandardCharsets.UTF_8),262144).path("plate");
        return plate.path("number").asText("").isEmpty();
    }
    /** Soft-finalize an unsubmitted FIELD arrival. Keep all request, raw and source history. */
    private byte[] discard(FieldBusinessCommand c,SharedWorkPrincipal p,Map<String,Object> w,String digest) {
        String error=businessGuard(c,p,w,Map.of());
        if(error==null && !"FIELD_TERMINAL".equals(p.kind()))error="FIELD_TERMINAL_REQUIRED";
        if(error==null)error=FieldWorkDeletionPolicy.reason(jdbc,c.workId(),w);
        if(error==null && n(w,"seq")==FieldBusinessCodec.MAX)error="COUNTER_EXHAUSTED";
        if(error!=null)return save(c,p,w,digest,error,false,true,List.of(),List.of(),null);
        long next=n(w,"seq")+1,now=System.currentTimeMillis();
        jdbc.update("UPDATE shared_works SET lifecycle='final',seq=?,updated_at_ms=?,producer_checkpoint_seen=TRUE WHERE id=?",next,now,c.workId());w.put("seq",next);w.put("lifecycle","final");
        jdbc.update("INSERT INTO shared_work_mutations(mutation_id,work_id,cursor_epoch,cursor_seq,action,reading_id,before_line_id,after_line_id,before_json_text,after_json_text,reason_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,?,'discardWork',NULL,NULL,NULL,'null','null',?,?,?,?,?,?)",UUID.randomUUID(),c.workId(),c.epoch(),next,document("USER_DISCARDED"),p.kind(),p.id(),p.deviceKey(),c.requestId(),now);
        Object patch=object("atCursor",object("epoch",c.epoch(),"seq",next),"fieldPart",null,"sourceStates",List.of());
        // Current producer reads require a real patch object even for unchanged FIELD sidecars.
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,'lifecycleChanged',NULL,NULL,?,?,?,?,?,?,?)",c.workId(),c.epoch(),next,document(object("lifecycle","final")),document(patch),p.kind(),p.id(),p.deviceKey(),c.requestId(),now);
        changed(c.workId());
        return save(c,p,w,digest,null,true,true,List.of(),List.of(),null);
    }
    @Transactional(readOnly=true)
    public byte[] query(String credential,byte[] body) {
        return queryTrusted(terminals.verify(credential).principal(),body);
    }
    @Transactional
    public byte[] query(CurrentActor actor,byte[] body){JsonNode root=codec.parse(body,262144);return queryTrusted(terminals.lockStaff(actor,FieldBusinessCodec.text(root.get("deviceKey"))),body);}
    @Transactional
    public byte[] originalFieldQuery(CurrentActor actor,byte[] body){
        JsonNode root=codec.parse(body,262144);String id=FieldBusinessCodec.text(root.get("terminalId"));var copy=(com.fasterxml.jackson.databind.node.ObjectNode)root.deepCopy();copy.remove("terminalId");var p=terminals.originalField(actor,id,FieldBusinessCodec.text(root.get("deviceKey")),FieldBusinessCodec.uuid(root.get("workId")));return queryTrusted(p,codec.encode(copy,262144));
    }
    private byte[] queryTrusted(SharedWorkPrincipal p,byte[] body){
        JsonNode n=codec.parse(body,262144);FieldBusinessCodec.keys(n,"wireVersion","deviceKey","clientSessionKey","requestId","workId");
        String profile=FieldBusinessCodec.text(n.get("wireVersion"));FieldBusinessCodec.require(p.deviceKey().equals(FieldBusinessCodec.text(n.get("deviceKey"))),403,"NOT_AUTHORIZED");FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("clientSessionKey")));String id=FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("requestId")));UUID wid=FieldBusinessCodec.uuid(n.get("workId"));
        List<Map<String,Object>> rows=jdbc.queryForList("SELECT * FROM shared_work_requests WHERE actor_kind=? AND actor_id_text=? AND device_key=? AND request_id=? AND kind<>'internalLeaseCleanup'",p.kind(),p.id(),p.deviceKey(),id);
        if(!FieldBusinessCodec.PROFILE.equals(profile)) {
            if(!rows.isEmpty())throw new FieldProtocolException(409,"REQUEST_CONTENT_CONFLICT");
            throw new FieldProtocolException(400,"UNSUPPORTED_PROTOCOL");
        }
        if(!rows.isEmpty() && (!"field-producer/1".equals(rows.getFirst().get("wire_version")) || !wid.equals(rows.getFirst().get("work_id"))))throw new FieldProtocolException(409,"REQUEST_CONTENT_CONFLICT");
        Integer visible=jdbc.queryForObject("SELECT count(*) FROM shared_works WHERE id=? AND scope_shift_id=?",Integer.class,wid,p.shiftId());if(visible!=1)throw new FieldProtocolException(404,"NOT_AUTHORIZED");
        Object reply;
        if(rows.isEmpty())reply=object("requestId",id,"workId",wid.toString(),"outcome","unknown","reasonCode","RESULT_UNKNOWN","digestVersion",null,"digest",null);
        else {Map<String,Object> r=rows.getFirst();if(!"field-producer/1".equals(r.get("wire_version"))||!wid.equals(r.get("work_id")))throw new FieldProtocolException(409,"REQUEST_CONTENT_CONFLICT");reply=codec.parse((byte[])r.get("reply_utf8"),65536);}
        return codec.encode(object("wireVersion",FieldBusinessCodec.PROFILE,"kind","query","result",object("requestKind","producer","reply",reply)),65536);
    }
}
