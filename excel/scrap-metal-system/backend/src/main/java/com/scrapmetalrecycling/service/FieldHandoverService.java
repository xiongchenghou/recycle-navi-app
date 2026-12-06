package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneId;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/**
 * 「外場へ回す」（D 草稿 7ZMZzo7fqxi1DYqiDz9zd4 v2・大王 10-26）: PC で開いた未印刷の買取伝票を外場の来場にする。
 * 1 回の取引で 来場（STAFF が作った＝PC から回した印）・各行の小計量（記録済み・誰も借りていない）を作る。外場は普段の来場と同じに見て量り直せる。
 * 誰が作ったかは shared_works.created_actor_kind='STAFF' がそのまま持つ（移行なし）—— 外場が消したとき PC は「伝票は PC に残ります」で扱う（裁定 116 の赤にしない）。
 * 同じ requestId の再送は同じ答え（中身が違えば REQUEST_CONTENT_CONFLICT）。
 */
@Service
public class FieldHandoverService {
    static final String PROFILE="field-launch/1";
    static final int MAX_LINES=7;
    private final JdbcTemplate jdbc;
    private final FieldTerminalService terminals;
    private final FieldBusinessCodec codec;
    private final FieldCatalogService catalog;
    private final SharedWorkRequestCoordinator coordinator;
    public FieldHandoverService(JdbcTemplate jdbc,FieldTerminalService terminals,FieldBusinessCodec codec,FieldCatalogService catalog,SharedWorkRequestCoordinator coordinator){this.jdbc=jdbc;this.terminals=terminals;this.codec=codec;this.catalog=catalog;this.coordinator=coordinator;}
    /** 変化を待っている PC／外場へ確定後に知らせる（{@link SharedWorkChangeHub}）。直接 new する試験では null。 */
    private SharedWorkChangeHub changes;
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setChangeHub(SharedWorkChangeHub changes){this.changes=changes;}
    private String document(Object v){return new String(codec.encode(v,262144),StandardCharsets.UTF_8);}
    private static String blankToNull(String v){return v==null||v.isEmpty()?null:v;}

    @Transactional
    public byte[] handoverFromPc(CurrentActor actor,byte[] body){
        JsonNode n=codec.parse(body,65536);FieldBusinessCodec.keys(n,"wireVersion","deviceKey","requestId","plate","lines");
        FieldBusinessCodec.require(PROFILE.equals(FieldBusinessCodec.text(n.get("wireVersion"))),400,"UNSUPPORTED_PROTOCOL");
        String device=FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("deviceKey")));String request=FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("requestId")));
        Map<String,String> plate=codec.plate(n.get("plate"));
        JsonNode lines=n.get("lines");FieldBusinessCodec.require(lines!=null && lines.isArray() && lines.size()<=MAX_LINES,400,"INVALID_SCHEMA");
        List<Map<String,String>> raws=new ArrayList<>();
        for(JsonNode l:lines){
            FieldBusinessCodec.require(l.isObject(),400,"INVALID_SCHEMA");FieldBusinessCodec.keys(l,"itemId","weight","tareWeight","dustRate","deductionWeight");
            Map<String,String> raw=new LinkedHashMap<>();for(String k:List.of("itemId","weight","tareWeight","dustRate","deductionWeight"))raw.put(k,FieldBusinessCodec.text(l.get(k)));raws.add(raw);
        }
        var p=terminals.lockStaff(actor,device);FieldBusinessCodec.require("STAFF".equals(p.kind()) && device.equals(p.deviceKey()),403,"NOT_AUTHORIZED");
        String digest=FieldBusinessCodec.sha256(codec.encode(object("plate",plate,"lines",raws),65536));
        coordinator.lock(p,request);
        var previous=jdbc.queryForList("SELECT digest,reply_utf8 FROM shared_work_requests WHERE actor_kind=? AND actor_id_text=? AND device_key=? AND request_id=?",p.kind(),p.id(),p.deviceKey(),request);
        if(!previous.isEmpty()){
            FieldBusinessCodec.require(digest.equals(((String)previous.getFirst().get("digest")).trim()),409,"REQUEST_CONTENT_CONFLICT");
            return (byte[])previous.getFirst().get("reply_utf8");
        }
        terminals.requireOpenForCreate(p);
        // 品目・重量は保存前に全部確かめる（1 行でも駄目なら来場を作らない）
        List<Measured> measured=new ArrayList<>();for(var raw:raws)measured.add(measure(raw));
        return create(p,request,digest,plate,measured);
    }
    /**
     * 回した後に PC で足した行・消した行・直した車番を外場へ（双向実時間・大王 10-17「同一张单两边互相马上变」・10-30「我在pc上修改…外场没有任何变化」）。
     * 欄の直し（品目・重量）は今まで通り useFieldWriteBack の correctReading —— ここは行の出入りと車番だけ。
     * <ul>
     * <li>足す行は回すときと同じ記録済みの小計量。鍵（readingId）は PC が決める —— 返事より先に snapshot が届いても、PC は自分の行だと分かる（二重に足さない）</li>
     * <li>消すのは読取だけ（外場の removeReading と同じ）。もう消えていれば何もしない。外場が借りている行のは断る（409 LINE_BUSY・PC は後で送り直す）</li>
     * <li>車番は metadata の plate だけ。外場部分の状態は変えない（外場の amendPlate と違い、PC 自身の直し）</li>
     * </ul>
     * open で戻していない作業だけ（戻している間は外場の量り直しが正・印刷後は裁定 116 のまま外場から消える）。
     * 同じ requestId の再送は同じ答え（中身が違えば REQUEST_CONTENT_CONFLICT）。何も変わらなければ seq を進めない。
     */
    @Transactional
    public byte[] pcEdit(CurrentActor actor,byte[] body){
        JsonNode n=codec.parse(body,65536);FieldBusinessCodec.keys(n,"wireVersion","deviceKey","requestId","workId","add","remove","plate");
        FieldBusinessCodec.require(PROFILE.equals(FieldBusinessCodec.text(n.get("wireVersion"))),400,"UNSUPPORTED_PROTOCOL");
        String device=FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("deviceKey")));String request=FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("requestId")));
        UUID work=FieldBusinessCodec.uuid(n.get("workId"));
        JsonNode plateNode=n.get("plate");Map<String,String> plate=plateNode==null||plateNode.isNull()?null:codec.plate(plateNode);
        JsonNode adds=n.get("add"),removes=n.get("remove");
        FieldBusinessCodec.require(adds!=null && adds.isArray() && adds.size()<=MAX_LINES && removes!=null && removes.isArray() && removes.size()<=MAX_LINES,400,"INVALID_SCHEMA");
        List<String> addIds=new ArrayList<>(),removeIds=new ArrayList<>();List<Map<String,String>> raws=new ArrayList<>();
        for(JsonNode l:adds){
            FieldBusinessCodec.require(l.isObject(),400,"INVALID_SCHEMA");FieldBusinessCodec.keys(l,"readingId","itemId","weight","tareWeight","dustRate","deductionWeight");
            addIds.add(FieldBusinessCodec.opaque(FieldBusinessCodec.text(l.get("readingId"))));
            Map<String,String> raw=new LinkedHashMap<>();for(String k:List.of("itemId","weight","tareWeight","dustRate","deductionWeight"))raw.put(k,FieldBusinessCodec.text(l.get(k)));raws.add(raw);
        }
        for(JsonNode r:removes)removeIds.add(FieldBusinessCodec.opaque(FieldBusinessCodec.text(r)));
        FieldBusinessCodec.require(new HashSet<>(addIds).size()+new HashSet<>(removeIds).size()==addIds.size()+removeIds.size() && Collections.disjoint(addIds,removeIds),400,"INVALID_SCHEMA");
        var p=terminals.lockStaff(actor,device);FieldBusinessCodec.require("STAFF".equals(p.kind()) && device.equals(p.deviceKey()),403,"NOT_AUTHORIZED");
        List<Object> addDoc=new ArrayList<>();for(int i=0;i<addIds.size();i++){Map<String,Object> d=new LinkedHashMap<>(raws.get(i));d.put("readingId",addIds.get(i));addDoc.add(d);}
        String digest=FieldBusinessCodec.sha256(codec.encode(object("workId",work.toString(),"add",addDoc,"remove",removeIds,"plate",plate),65536));
        coordinator.lock(p,request);
        var previous=jdbc.queryForList("SELECT digest,reply_utf8 FROM shared_work_requests WHERE actor_kind=? AND actor_id_text=? AND device_key=? AND request_id=?",p.kind(),p.id(),p.deviceKey(),request);
        if(!previous.isEmpty()){
            FieldBusinessCodec.require(digest.equals(((String)previous.getFirst().get("digest")).trim()),409,"REQUEST_CONTENT_CONFLICT");
            return (byte[])previous.getFirst().get("reply_utf8");
        }
        var works=jdbc.queryForList("SELECT * FROM shared_works WHERE id=? AND scope_shift_id=? FOR UPDATE",work,p.shiftId());
        FieldBusinessCodec.require(!works.isEmpty(),404,"NOT_AUTHORIZED");var w=works.getFirst();
        FieldBusinessCodec.require("open".equals(w.get("lifecycle")),409,"WORK_NOT_EDITABLE");
        FieldBusinessCodec.require(jdbc.queryForList("SELECT 1 FROM shared_work_field_returns WHERE work_id=? AND ended_kind IS NULL",work).isEmpty(),409,"FIELD_RETURNED");
        List<Measured> measured=new ArrayList<>();for(var raw:raws)measured.add(measure(raw));
        for(String id:addIds)FieldBusinessCodec.require(jdbc.queryForList("SELECT 1 FROM shared_work_readings WHERE work_id=? AND reading_id=? UNION ALL SELECT 1 FROM shared_work_lines WHERE work_id=? AND line_id=?",work,id,work,id).isEmpty(),409,"TARGET_EXISTS");
        long now=System.currentTimeMillis();List<String> gone=new ArrayList<>(),goneLines=new ArrayList<>();
        for(String id:removeIds){
            var r=jdbc.queryForList("SELECT r.line_id,r.deleted_seq,l.lease_actor_kind,l.lease_expires_at_ms,l.presence_actor_kind,l.presence_expires_at_ms FROM shared_work_readings r LEFT JOIN shared_work_lines l ON l.work_id=r.work_id AND l.line_id=r.line_id WHERE r.work_id=? AND r.reading_id=?",work,id);
            if(r.isEmpty() || r.getFirst().get("deleted_seq")!=null)continue;
            var row=r.getFirst();Object until=row.get("lease_expires_at_ms");
            FieldBusinessCodec.require(!("FIELD_TERMINAL".equals(row.get("lease_actor_kind")) && until!=null && ((Number)until).longValue()>now),409,"LINE_BUSY");
            // 11-09 ② 同時編集: 外場は行を借りずに「触っている」札だけを立てる。札が生きている行も同じく外場が入力中
            Object present=row.get("presence_expires_at_ms");
            FieldBusinessCodec.require(!("FIELD_TERMINAL".equals(row.get("presence_actor_kind")) && present!=null && ((Number)present).longValue()>now),409,"LINE_BUSY");
            gone.add(id);if(!goneLines.contains((String)row.get("line_id")))goneLines.add((String)row.get("line_id"));
        }
        var metadata=(com.fasterxml.jackson.databind.node.ObjectNode)codec.parse(((String)w.get("metadata_json_text")).getBytes(StandardCharsets.UTF_8),262144);
        JsonNode beforePlate=metadata.get("plate"),afterPlate=null;
        if(plate!=null){
            afterPlate=codec.parse(document(object("number",plate.get("number"),"region",blankToNull(plate.get("region")),"class",blankToNull(plate.get("class")),"kana",blankToNull(plate.get("kana")))).getBytes(StandardCharsets.UTF_8),262144);
            if(afterPlate.equals(beforePlate))afterPlate=null;else metadata.set("plate",afterPlate);
        }
        boolean changed=!measured.isEmpty() || !gone.isEmpty() || afterPlate!=null;
        long epoch=((Number)w.get("epoch")).longValue(),seq=((Number)w.get("seq")).longValue();
        FieldBusinessCodec.require(!changed || seq<FieldBusinessCodec.MAX,409,"COUNTER_EXHAUSTED");long next=changed?seq+1:seq;
        byte[] reply=codec.encode(object("wireVersion",PROFILE,"kind","pcEdit","result",object("workId",work.toString(),"added",addIds,"removed",gone,"plateChanged",afterPlate!=null)),65536);
        // 要求行は出所／mutation／event より前（sources→requests の外部キー）。kind=line は外場の producer 動作の CHECK に掛からない（handoverFromPc の createWork と同じ）
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,client_seq,sequence_claimed,digest_version,digest,outcome,reason_code,reply_utf8,originating_client_session,created_at_ms) VALUES (?,?,?,?,'sw-wire/1','line','pcEdit',?,NULL,FALSE,'sw-digest/2',?,'accepted',NULL,?,'field-handover',?)",
            p.kind(),p.id(),p.deviceKey(),request,work,digest,reply,now);
        if(!changed)return reply;
        for(int i=0;i<measured.size();i++)insertRecorded(p,request,work,epoch,next,addIds.get(i),measured.get(i),now);
        for(String id:gone)jdbc.update("UPDATE shared_work_readings SET deleted_seq=?,updated_at_ms=? WHERE work_id=? AND reading_id=?",next,now,work,id);
        for(String line:goneLines)jdbc.update("UPDATE shared_work_lines SET version=version+1,updated_at_ms=? WHERE work_id=? AND line_id=?",now,work,line);
        jdbc.update("UPDATE shared_works SET seq=?,metadata_json_text=?,updated_at_ms=?,producer_checkpoint_seen=TRUE WHERE id=?",next,document(metadata),now,work);
        jdbc.update("INSERT INTO shared_work_mutations(mutation_id,work_id,cursor_epoch,cursor_seq,action,reading_id,before_line_id,after_line_id,before_json_text,after_json_text,reason_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,?,'pcEdit',NULL,NULL,NULL,?,?,?,?,?,?,?,?)",
            UUID.randomUUID(),work,epoch,next,document(object("plate",afterPlate==null?null:beforePlate)),document(object("add",measured.stream().map(Measured::inputs).toList(),"remove",gone,"plate",afterPlate)),document(object("kind","pcEdit","actor",p.id(),"at",now)),p.kind(),p.id(),p.deviceKey(),request,now);
        List<String> changedIds=new ArrayList<>(addIds);for(String line:goneLines)if(!changedIds.contains(line))changedIds.add(line);
        Object cursor=object("epoch",epoch,"seq",next);
        long partVersion=jdbc.queryForObject("SELECT version FROM shared_work_field_part WHERE work_id=?",Long.class,work);
        // 外場・PC は今までの checkpointRequired と同じ形で「読み直せ」を受け取る（車牌は一覧・snapshot の summary に載る）
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,'checkpointRequired',NULL,NULL,?,'null',?,?,?,?,?)",work,epoch,next,document(object("type","checkpointRequired","cursor",cursor,"action","pcEdit","fieldPartVersion",partVersion,"changedSourceIds",changedIds,"snapshotFloor",cursor)),p.kind(),p.id(),p.deviceKey(),request,now);
        changed(work);
        return reply;
    }
    private record Measured(FieldCatalogService.Product product,Map<String,String> inputs,FieldMeasurement.Value value){}
    private Measured measure(Map<String,String> pc){
        FieldCatalogService.Product product;
        try{product=catalog.current(pc.get("itemId"));}catch(FieldProtocolException e){throw new FieldProtocolException(400,"INVALID_READING");}
        FieldBusinessCodec.require(product.unit()!=null,400,"INVALID_UNIT");
        // 外場の読取と同じ並び（itemId,unitCode,weight,deductionWeight,tareWeight,dustRate）
        Map<String,String> inputs=new LinkedHashMap<>();inputs.put("itemId",pc.get("itemId"));inputs.put("unitCode",product.unit());inputs.put("weight",pc.get("weight"));
        inputs.put("deductionWeight",pc.get("deductionWeight"));inputs.put("tareWeight",pc.get("tareWeight"));inputs.put("dustRate",pc.get("dustRate"));
        return new Measured(product,inputs,FieldMeasurement.from(inputs,product.unit()));
    }
    private byte[] create(SharedWorkPrincipal p,String request,String digest,Map<String,String> plate,List<Measured> rows){
        long now=System.currentTimeMillis();var date=Instant.ofEpochMilli(now).atZone(ZoneId.of("Asia/Tokyo")).toLocalDate();
        var numbers=jdbc.queryForList("INSERT INTO shared_work_call_counters(call_date,last_number) VALUES (?,1) ON CONFLICT(call_date) DO UPDATE SET last_number=shared_work_call_counters.last_number+1 WHERE shared_work_call_counters.last_number<? RETURNING last_number",Long.class,date,FieldBusinessCodec.MAX);
        FieldBusinessCodec.require(!numbers.isEmpty(),409,"COUNTER_EXHAUSTED");
        UUID work=UUID.randomUUID();long epoch=1,next=rows.isEmpty()?1:2;
        Object metadata=object("plate",object("number",plate.get("number"),"region",blankToNull(plate.get("region")),"class",blankToNull(plate.get("class")),"kana",blankToNull(plate.get("kana"))),"vehicleHint",null);
        List<Object> readings=new ArrayList<>();List<String> lineIds=new ArrayList<>();
        for(int i=0;i<rows.size();i++){String id="pc-"+UUID.randomUUID();lineIds.add(id);readings.add(object("index",i,"lineId",id,"readingId",id));}
        byte[] reply=codec.encode(object("wireVersion",PROFILE,"kind","handoverFromPc","result",object("workId",work.toString(),"shiftId",p.shiftId().toString(),"callNumber",numbers.getFirst(),"handedOverAtMs",now,"readings",readings)),65536);
        jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,events_retained_from_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES (?,?,?,?,1,?,'open',?,0,?,?,?,?,?,?)",
            work,p.shiftId(),date,numbers.getFirst(),next,document(metadata),p.kind(),p.id(),p.deviceKey(),request,now,now);
        jdbc.update("INSERT INTO shared_work_field_part(work_id,status,version,changed_epoch,changed_seq) VALUES (?,'weighing',1,1,1)",work);
        // 要求行は作業の直後・出所／mutation／event より前（requests→works・sources→requests の外部キー）。kind は作業の作成と同じ createWork
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,client_seq,sequence_claimed,digest_version,digest,outcome,reason_code,reply_utf8,originating_client_session,created_at_ms) VALUES (?,?,?,?,'sw-wire/1','createWork','handoverFromPc',?,NULL,FALSE,'sw-digest/2',?,'accepted',NULL,?,'field-handover',?)",
            p.kind(),p.id(),p.deviceKey(),request,work,digest,reply,now);
        event(p,request,work,1,"objectCreated",document(object("objectType","work","lineId",null,"readingId",null)),now);
        if(rows.isEmpty())return reply;
        for(int i=0;i<rows.size();i++)insertRecorded(p,request,work,epoch,next,lineIds.get(i),rows.get(i),now);
        jdbc.update("INSERT INTO shared_work_mutations(mutation_id,work_id,cursor_epoch,cursor_seq,action,reading_id,before_line_id,after_line_id,before_json_text,after_json_text,reason_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,?,'handoverFromPc',NULL,NULL,NULL,'null',?,?,?,?,?,?,?)",
            UUID.randomUUID(),work,epoch,next,document(rows.stream().map(Measured::inputs).toList()),document(object("kind","handoverFromPc","actor",p.id(),"at",now)),p.kind(),p.id(),p.deviceKey(),request,now);
        Object cursor=object("epoch",epoch,"seq",next);
        event(p,request,work,next,"checkpointRequired",document(object("type","checkpointRequired","cursor",cursor,"action","handoverFromPc","fieldPartVersion",1L,"changedSourceIds",lineIds,"snapshotFloor",cursor)),now);
        return reply;
    }
    /** 記録済みの小計量を 1 行（行＝読取・同じ鍵）。行は誰も借りていない（PC の 60 秒の借りを外場に見せない） */
    private void insertRecorded(SharedWorkPrincipal p,String request,UUID work,long epoch,long next,String id,Measured m,long now){
        String raw=document(m.inputs());var v=m.value();
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,version,fence,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES (?,?,1,1,?,?,?,?,?,?,?)",work,id,next,p.kind(),p.id(),p.deviceKey(),request,now,now);
        jdbc.update("INSERT INTO shared_work_readings(work_id,reading_id,line_id,inputs_json_text,source,recorded_value,recorded_unit_code,recorded_source,current_source_version,created_seq,created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) VALUES (?,?,?,?,'small',?,?,'small',?,?,?,?,?,?,?,?)",
            work,id,id,raw,v.net().doubleValue(),m.product().unit(),next,next,p.kind(),p.id(),p.deviceKey(),request,now,now);
        jdbc.update("INSERT INTO shared_work_recorded_sources(work_id,reading_id,source_version,line_id_snapshot,epoch,line_version_snapshot,product_id_snapshot,product_live_id,unit_code,master_revision,source,raw_inputs_json_text,gross,deduction,tare,dust_rate,measurement_version,original_actor_kind,original_actor_id_text,original_device_key,committed_actor_kind,committed_actor_id_text,committed_device_key,committed_request_id,committed_at_ms) VALUES (?,?,?,?,?,1,?,?,?,?,'small',?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            work,id,next,id,epoch,m.product().id(),m.product().id(),m.product().unit(),m.product().revision(),raw,v.gross(),v.deduction(),v.tare(),v.dustRate(),v.version(),p.kind(),p.id(),p.deviceKey(),p.kind(),p.id(),p.deviceKey(),request,now);
    }
    private void event(SharedWorkPrincipal p,String request,UUID work,long seq,String type,String payload,long now){
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,1,?,?,NULL,NULL,?,'null',?,?,?,?,?)",work,seq,type,payload,p.kind(),p.id(),p.deviceKey(),request,now);
        changed(work);
    }
    private void changed(java.util.UUID work){if(changes!=null)changes.afterCommit(work);}
}
