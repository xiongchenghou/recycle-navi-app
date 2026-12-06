package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.PlatePlaceholder;
import com.scrapmetalrecycling.util.SlipTestScope;
import com.scrapmetalrecycling.util.VbaOriginSql;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/**
 * 外場上線前の 4 件（大王 2026-10-18 問答卡で全選・内場草稿 v1 同日点頭）。
 * <ul>
 * <li>外場メモ: 外場が書き、内場は読むだけ（伝票に刷らない・内場の備考へ写さない）</li>
 * <li>内場→外場「戻す」／「戻すを取り消す」: 外場部分を weighing へ戻す（外場が送り直すと自動で終わる）</li>
 * <li>内場の初回印刷で外場の作業を閉じる（lifecycle='final'・どの伝票になったかを残す）</li>
 * <li>按日期の履歴（印刷済み・削除済みも含む）</li>
 * </ul>
 * 既存の応答の形は変えない —— 配布済みの PC／外場の閉じた解読器を落とさないよう、ここの事実はこの口（{@code field-launch/1}）だけで出す。
 * 正式な伝票・顧客・受付は触らない。
 */
@Service
public class FieldLaunchService {
    public static final String PROFILE="field-launch/1";
    static final int REMARK_MAX=500;
    static final int EXTRAS_MAX=100;
    /** 外場に見せる客の名の上限（文字＝code point。DB の char_length と同じ数え方） */
    static final int CUSTOMER_LABEL_MAX=64;
    static final int HISTORY_MAX=300;
    /** 1 回に返す履歴の件数（試験だけが小さくする）。超えた分は next の札で続きを読む */
    int historyPage=HISTORY_MAX;
    private final JdbcTemplate jdbc;private final FieldTerminalService terminals;private final FieldBusinessCodec codec;
    public FieldLaunchService(JdbcTemplate jdbc,FieldTerminalService terminals,FieldBusinessCodec codec){this.jdbc=jdbc;this.terminals=terminals;this.codec=codec;}
    /** 戻す・戻すを取り消す・印刷済みの変化を待っている PC／外場へ確定後に知らせる（{@link SharedWorkChangeHub}）。直接 new する試験では null。 */
    private SharedWorkChangeHub changes;
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setChangeHub(SharedWorkChangeHub changes){this.changes=changes;}
    private void changed(java.util.UUID work){if(changes!=null)changes.afterCommit(work);}
    private static long n(Map<String,Object> row,String key){return ((Number)row.get(key)).longValue();}
    private String document(Object v){return new String(codec.encode(v,262144),StandardCharsets.UTF_8);}
    private JsonNode request(byte[] body,String... keys){
        JsonNode n=codec.parse(body,65536);FieldBusinessCodec.keys(n,keys);
        FieldBusinessCodec.require(PROFILE.equals(FieldBusinessCodec.text(n.get("wireVersion"))),400,"UNSUPPORTED_PROTOCOL");return n;
    }
    private static String device(JsonNode n){return FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("deviceKey")));}
    private static void field(SharedWorkPrincipal p,String device){FieldBusinessCodec.require("FIELD_TERMINAL".equals(p.kind()) && device.equals(p.deviceKey()),403,"NOT_AUTHORIZED");}
    private static void staff(SharedWorkPrincipal p,String device){FieldBusinessCodec.require("STAFF".equals(p.kind()) && device.equals(p.deviceKey()),403,"NOT_AUTHORIZED");}
    private Map<String,Object> work(SharedWorkPrincipal p,UUID id,boolean lock){
        var rows=jdbc.queryForList("SELECT * FROM shared_works WHERE id=? AND scope_shift_id=?"+(lock?" FOR UPDATE":""),id,p.shiftId());
        if(rows.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");return rows.getFirst();
    }
    private byte[] reply(String kind,Object result,int cap){return codec.encode(object("wireVersion",PROFILE,"kind",kind,"result",result),cap);}

    // ---------------------------------------------------------------- 外場メモ（外場だけが書く）
    /** 最後に書いた値が残る（外場の端末は 1 台の想定・競合は後勝ち）。同じ文なら何も進めない。final の作業へは書かない。 */
    @Transactional
    public byte[] remark(String credential,byte[] body){
        JsonNode n=request(body,"wireVersion","deviceKey","workId","text");String device=device(n);UUID id=FieldBusinessCodec.uuid(n.get("workId"));String text=FieldBusinessCodec.text(n.get("text"));
        FieldBusinessCodec.require(text.codePointCount(0,text.length())<=REMARK_MAX,400,"INPUT_TOO_LONG");
        FieldBusinessCodec.require(text.codePoints().noneMatch(c->c!='\n' && Character.isISOControl(c)),400,"INVALID_SCHEMA");
        var p=terminals.lockVerified(credential).principal();field(p,device);var w=work(p,id,true);
        FieldBusinessCodec.require("open".equals(w.get("lifecycle")),409,"WORK_NOT_EDITABLE");
        var rows=jdbc.queryForList("SELECT remark_text,version FROM shared_work_field_remarks WHERE work_id=? FOR UPDATE",id);long now=System.currentTimeMillis();
        if(rows.isEmpty())jdbc.update("INSERT INTO shared_work_field_remarks(work_id,remark_text,version,updated_actor_kind,updated_actor_id_text,updated_device_key,updated_at_ms) VALUES (?,?,1,'FIELD_TERMINAL',?,?,?)",id,text,p.id(),p.deviceKey(),now);
        else if(!text.equals(rows.getFirst().get("remark_text"))) {
            FieldBusinessCodec.require(n(rows.getFirst(),"version")<FieldBusinessCodec.MAX,409,"COUNTER_EXHAUSTED");
            jdbc.update("UPDATE shared_work_field_remarks SET remark_text=?,version=version+1,updated_actor_id_text=?,updated_device_key=?,updated_at_ms=? WHERE work_id=?",text,p.id(),p.deviceKey(),now,id);
        }
        return reply("remark",extrasOf(p,List.of(work(p,id,false))).getFirst(),65536);
    }

    // ---------------------------------------------------------------- 作業ごとの付帯事実（外場・内場どちらも読む）
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] fieldExtras(String credential,byte[] body){
        JsonNode n=request(body,"wireVersion","deviceKey","workIds");var p=terminals.verify(credential).principal();field(p,device(n));return extras(p,n);
    }
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] staffExtras(CurrentActor actor,byte[] body){
        JsonNode n=request(body,"wireVersion","deviceKey","workIds");String device=device(n);var p=terminals.readStaff(actor,device);staff(p,device);return extras(p,n);
    }
    private byte[] extras(SharedWorkPrincipal p,JsonNode n){
        JsonNode ids=n.get("workIds");FieldBusinessCodec.require(ids!=null && ids.isArray() && !ids.isEmpty() && ids.size()<=EXTRAS_MAX,400,"INVALID_SCHEMA");
        LinkedHashSet<UUID> wanted=new LinkedHashSet<>();for(JsonNode id:ids)wanted.add(FieldBusinessCodec.uuid(id));
        List<Map<String,Object>> works=jdbc.queryForList("SELECT * FROM shared_works WHERE scope_shift_id=? AND id IN ("+marks(wanted.size())+") ORDER BY call_date,call_number",params(p.shiftId(),wanted));
        // 見えない（別のシフト・存在しない）作業は黙って落とす —— 一覧と同じ見え方
        return reply("extras",object("items",extrasOf(p,works)),262144);
    }
    private static String marks(int count){return String.join(",",Collections.nCopies(count,"?"));}
    private static Object[] params(Object first,Collection<?> rest){List<Object> out=new ArrayList<>();if(first!=null)out.add(first);out.addAll(rest);return out.toArray();}
    private record Facts(Map<UUID,Map<String,Object>> parts,Map<UUID,Map<String,Object>> remarks,Map<UUID,Map<String,Object>> openReturns,Map<UUID,Map<String,Object>> lastEnded,Map<UUID,Map<String,Object>> prints,
                         Map<UUID,Long> sent,Map<UUID,Map<String,Object>> discards,Set<UUID> pcOpened,
                         Map<UUID,List<String>> fieldWritten,Map<UUID,List<String>> fieldBusyLines,Map<UUID,List<String>> fieldDeleted,Map<UUID,String> customerLabels){}
    private Facts facts(Collection<UUID> ids,SharedWorkPrincipal me){
        Facts f=new Facts(new HashMap<>(),new HashMap<>(),new HashMap<>(),new HashMap<>(),new HashMap<>(),new HashMap<>(),new HashMap<>(),new HashSet<>(),new HashMap<>(),new HashMap<>(),new HashMap<>(),new HashMap<>());if(ids.isEmpty())return f;String in=marks(ids.size());Object[] args=ids.toArray();
        for(var r:jdbc.queryForList("SELECT * FROM shared_work_field_part WHERE work_id IN ("+in+")",args))f.parts().put((UUID)r.get("work_id"),r);
        for(var r:jdbc.queryForList("SELECT * FROM shared_work_field_remarks WHERE work_id IN ("+in+")",args))f.remarks().put((UUID)r.get("work_id"),r);
        for(var r:jdbc.queryForList("SELECT work_id,label_text FROM shared_work_customer_labels WHERE work_id IN ("+in+")",args))f.customerLabels().put((UUID)r.get("work_id"),(String)r.get("label_text"));
        for(var r:jdbc.queryForList("SELECT * FROM shared_work_field_returns WHERE ended_kind IS NULL AND work_id IN ("+in+")",args))f.openReturns().put((UUID)r.get("work_id"),r);
        for(var r:jdbc.queryForList("SELECT DISTINCT ON (work_id) * FROM shared_work_field_returns WHERE ended_kind IS NOT NULL AND work_id IN ("+in+") ORDER BY work_id,ended_seq DESC",args))f.lastEnded().put((UUID)r.get("work_id"),r);
        for(var r:jdbc.queryForList("SELECT * FROM shared_work_print_finals WHERE work_id IN ("+in+")",args))f.prints().put((UUID)r.get("work_id"),r);
        for(var r:jdbc.queryForList("SELECT work_id,max(at_ms) AS at FROM shared_work_mutations WHERE action='markFieldPartCompleted' AND work_id IN ("+in+") GROUP BY work_id",args))f.sent().put((UUID)r.get("work_id"),n(r,"at"));
        // 誰が・いつ消したか（D 草稿 v5・大王 10-23）: 外場は端末の名（登録名→配対時の名）、管理者の強制終了は操作員の名。名が引けなくても時刻は出す
        for(var r:jdbc.queryForList("SELECT DISTINCT ON (m.work_id) m.work_id,m.reason_json_text,m.actor_kind,m.at_ms,COALESCE(rt.name,ft.terminal_label,o.name) AS by_name"
                +" FROM shared_work_mutations m LEFT JOIN field_terminals ft ON m.actor_kind='FIELD_TERMINAL' AND ft.id::text=m.actor_id_text"
                +" LEFT JOIN registered_terminals rt ON rt.id=ft.registered_terminal_id"
                +" LEFT JOIN sw_principals sp ON m.actor_kind='STAFF' AND sp.actor_kind='STAFF' AND sp.actor_id_text=m.actor_id_text"
                +" LEFT JOIN operators o ON o.id=sp.staff_id_snapshot"
                +" WHERE m.action='discardWork' AND m.work_id IN ("+in+") ORDER BY m.work_id,m.cursor_seq DESC",args))f.discards().put((UUID)r.get("work_id"),r);
        // 内場（PC）がタブを開いた事実（V147・取り消せない）。外場の削除の確認に「内場で開いています」と出す（D 草稿 v5）
        for(var r:jdbc.queryForList("SELECT work_id FROM shared_work_pc_tab_registrations WHERE work_id IN ("+in+")",args))f.pcOpened().add((UUID)r.get("work_id"));
        // 同時編集の「誰が」（2.0 11-09 ② / 大王 11-10 卡答 A）: 外場の端末（FIELD_TERMINAL）がした分だけを並べる。無い＝内場（PC）か旧い後端。
        // 最後に値を書いたのが外場の読取／いま外場が触っている行（借りが優先・無ければ札。FieldReadService の leases と同じ取り方）／外場が消した読取
        for(var r:jdbc.queryForList("SELECT r.work_id,r.reading_id FROM shared_work_readings r JOIN shared_work_recorded_sources s ON s.work_id=r.work_id AND s.reading_id=r.reading_id AND s.source_version=r.current_source_version"
                +" WHERE r.work_id IN ("+in+") AND r.deleted_seq IS NULL AND s.committed_actor_kind='FIELD_TERMINAL' ORDER BY r.work_id,r.reading_id",args))
            f.fieldWritten().computeIfAbsent((UUID)r.get("work_id"),k->new ArrayList<>()).add((String)r.get("reading_id"));
        // 読む本人の端末（端末×装置）が持つ借り・札は除く —— 外場の端末はどれも holderRef が「現場」で、本人の分を前端が「自分の」と見分けられないため（#1494 Codex 指摘）。
        // 除いた残り＝「別の外場端末が触っている行」。内場（PC）が読むときは本人が外場ではないので何も除かれない。履歴（me=null）は誰も除かない
        String meId=me==null?NO_ONE:me.id(),meDevice=me==null?NO_ONE:me.deviceKey();
        long asOf=System.currentTimeMillis();List<Object> busyArgs=new ArrayList<>(List.of(asOf,meId,meDevice,asOf,meId,meDevice));busyArgs.addAll(ids);
        for(var r:jdbc.queryForList("SELECT work_id,line_id FROM shared_work_lines WHERE CASE WHEN lease_expires_at_ms IS NOT NULL AND lease_expires_at_ms>? THEN lease_actor_kind='FIELD_TERMINAL'"
                +" AND NOT (lease_actor_id_text IS NOT DISTINCT FROM ? AND lease_device_key IS NOT DISTINCT FROM ?)"
                +" ELSE presence_actor_kind='FIELD_TERMINAL' AND presence_expires_at_ms IS NOT NULL AND presence_expires_at_ms>?"
                +" AND NOT (presence_actor_id_text IS NOT DISTINCT FROM ? AND presence_device_key IS NOT DISTINCT FROM ?) END"
                +" AND deleted_seq IS NULL AND work_id IN ("+in+") ORDER BY work_id,line_id",busyArgs.toArray()))
            f.fieldBusyLines().computeIfAbsent((UUID)r.get("work_id"),k->new ArrayList<>()).add((String)r.get("line_id"));
        for(var r:jdbc.queryForList("SELECT r.work_id,r.reading_id FROM shared_work_readings r JOIN shared_work_events e ON e.work_id=r.work_id AND e.seq=r.deleted_seq"
                +" WHERE r.work_id IN ("+in+") AND r.deleted_seq IS NOT NULL AND e.actor_kind='FIELD_TERMINAL' ORDER BY r.work_id,r.reading_id",args))
            f.fieldDeleted().computeIfAbsent((UUID)r.get("work_id"),k->new ArrayList<>()).add((String)r.get("reading_id"));
        // 強制印刷の伝票は、紙と PC の帯に刷った時刻（伝票の控えの forcedAt）を外場にも渡す。届いた時刻（printed_at_ms）とは数分ずれる（T 実測 10-19・総司令 P3）
        List<Object> slipIds=f.prints().values().stream().map(r->r.get("slip_id")).filter(Objects::nonNull).distinct().map(o->(Object)o).toList();
        if(!slipIds.isEmpty()){
            Map<Long,Long> forcedAt=new HashMap<>();Set<Long> voided=new HashSet<>();
            for(var r:jdbc.queryForList("SELECT id,transaction_profile_choice,status FROM slips WHERE id IN ("+marks(slipIds.size())+")",slipIds.toArray())){
                Long at=CounterTransactionProfileService.forcedAtMs((String)r.get("transaction_profile_choice"));
                if(at!=null)forcedAt.put(n(r,"id"),at);
                if("VOID".equals(r.get("status")))voided.add(n(r,"id"));   // 履歴の「作廃（内場）」（D 草稿 v5）
            }
            for(var r:f.prints().values())if(r.get("slip_id")!=null){
                if(forcedAt.containsKey(n(r,"slip_id")))r.put("forced_at_ms",forcedAt.get(n(r,"slip_id")));
                r.put("slip_voided",voided.contains(n(r,"slip_id")));
            }
        }
        return f;
    }
    /** 実在しない端末の印（facts の「本人を除く」を何も除かないときに渡す。端末 id・装置鍵とも空は発行されない。PostgreSQL は文字列に NUL を持てないので空で）。 */
    private static final String NO_ONE="";
    private List<Object> extrasOf(SharedWorkPrincipal me,List<Map<String,Object>> works){
        List<UUID> ids=works.stream().map(w->(UUID)w.get("id")).toList();Facts f=facts(ids,me);List<Object> out=new ArrayList<>();
        for(var w:works)out.add(extra(w,f));return out;
    }
    private Map<String,Object> extra(Map<String,Object> w,Facts f){
        UUID id=(UUID)w.get("id");var part=f.parts().get(id);var remark=f.remarks().get(id);var open=f.openReturns().get(id);var ended=f.lastEnded().get(id);var print=f.prints().get(id);
        return object("workId",id.toString(),"lifecycle",w.get("lifecycle"),"atCursor",object("epoch",n(w,"epoch"),"seq",n(w,"seq")),
            "fieldStatus",part==null?null:part.get("status"),
            "remark",remark==null?null:object("text",remark.get("remark_text"),"version",n(remark,"version"),"updatedAtMs",n(remark,"updated_at_ms")),
            "returned",open==null?null:object("returnId",open.get("return_id").toString(),"returnedAtMs",n(open,"returned_at_ms"),
                "fieldTouched",fieldTouchedSince(id,n(open,"returned_seq"))),
            "lastReturn",ended==null?null:object("returnId",ended.get("return_id").toString(),"returnedAtMs",n(ended,"returned_at_ms"),"endedKind",ended.get("ended_kind"),"endedAtMs",n(ended,"ended_at_ms"),
                // 戻したまま強制印刷したとき PC が取り込んでいた外場の位置（V164・T 実測 10-19 A）。外場はこれより後の直しだけを「伝票に入っていない」と数える
                "printedSeen",ended.get("printed_seen_seq")==null?null:object("epoch",n(ended,"printed_seen_epoch"),"seq",n(ended,"printed_seen_seq"))),
            "printed",print==null?null:object("slipId",n(print,"slip_id"),"slipNo",print.get("slip_no")==null?null:n(print,"slip_no"),"printedAtMs",n(print,"printed_at_ms"),
                "forcedAtMs",print.get("forced_at_ms"),"voided",Boolean.TRUE.equals(print.get("slip_voided"))),
            "sentAtMs",f.sent().get(id),
            "pcOpened",f.pcOpened().contains(id),
            "deleted",deletedOf(w,f.discards().get(id)),
            "byField",object("written",f.fieldWritten().getOrDefault(id,List.of()),"busyLines",f.fieldBusyLines().getOrDefault(id,List.of()),"deleted",f.fieldDeleted().getOrDefault(id,List.of())),
            // PC＝内場が「外場へ回す」で作った来場（STAFF が作った）。外場で消されても伝票は PC に残る（裁定 116 の赤にしない・D 草稿 7ZMZzo7fqxi1DYqiDz9zd4）
            "origin","STAFF".equals(w.get("created_actor_kind"))?"PC":"FIELD",
            // PC のタブの客の名だけ（2.0 11-12・電話・住所・顧客 id は出さない）。客が無い・旧い後端は null／無い
            "customerLabel",f.customerLabels().get(id));
    }
    /**
     * 消した事実（lifecycle='final' の削除・強制終了だけ・「同じ荷」で閉じたのは出さない）。
     * kind: FIELD＝外場が削除 / ADMIN＝内場の管理者が強制終了 / OFFICE＝PC が戻した札を「この来場を終わらせる」で閉じた。by: 端末名または操作員名（引けなければ null）
     */
    private static Object deletedOf(Map<String,Object> w,Map<String,Object> m){
        if(m==null || !"final".equals(w.get("lifecycle")))return null;
        String reason=(String)m.get("reason_json_text");
        if(reason!=null && reason.contains(SAME_LOAD))return null;
        String kind=reason!=null && reason.contains("ADMIN_FORCE")?"ADMIN":reason!=null && reason.contains(OFFICE_CLOSE)?"OFFICE":"FIELD";
        return object("kind",kind,"atMs",n(m,"at_ms"),"by",m.get("by_name"));
    }

    // ---------------------------------------------------------------- 按日期の履歴（外場が読む）
    /**
     * その日（call_date・JST）の来場をすべて。印刷済み・削除済みも含む。同じ運用区分（LIVE／TEST）のシフトだけ。
     * 1 回に historyPage 件まで。続きがあれば next（「呼出番号:作業 id」の札）を返し、呼び手は after にそれを入れて続きを読む
     * （呼出番号＋id の順で切るので、読んでいる間に増えても飛ばさない・重ねない）。
     */
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] history(String credential,byte[] body){
        JsonNode n=codec.parse(body,65536);
        boolean paged=n!=null && n.has("after");
        FieldBusinessCodec.keys(n,paged?new String[]{"wireVersion","deviceKey","date","after"}:new String[]{"wireVersion","deviceKey","date"});
        FieldBusinessCodec.require(PROFILE.equals(FieldBusinessCodec.text(n.get("wireVersion"))),400,"UNSUPPORTED_PROTOCOL");
        var p=terminals.verify(credential).principal();field(p,device(n));
        String raw=FieldBusinessCodec.text(n.get("date"));LocalDate date;
        try{FieldBusinessCodec.require(raw.matches("\\d{4}-\\d{2}-\\d{2}"),400,"INVALID_SCHEMA");date=LocalDate.parse(raw);}catch(DateTimeParseException e){throw new FieldProtocolException(400,"INVALID_SCHEMA");}
        long afterNumber=-1;UUID afterId=new UUID(0,0);
        if(paged) {
            String cursor=FieldBusinessCodec.text(n.get("after"));
            FieldBusinessCodec.require(cursor.matches("\\d{1,9}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"),400,"INVALID_SCHEMA");
            int colon=cursor.indexOf(':');afterNumber=Long.parseLong(cursor.substring(0,colon));afterId=UUID.fromString(cursor.substring(colon+1));
        }
        List<Map<String,Object>> works=jdbc.queryForList("SELECT w.* FROM shared_works w JOIN counter_shifts s ON s.id=w.scope_shift_id WHERE w.call_date=? AND s.mode=? AND (w.call_number,w.id)>(?,?) ORDER BY w.call_number,w.id LIMIT ?",date,p.mode(),afterNumber,afterId,historyPage+1);
        boolean truncated=works.size()>historyPage;if(truncated)works=works.subList(0,historyPage);
        String next=truncated?n(works.get(works.size()-1),"call_number")+":"+works.get(works.size()-1).get("id"):null;
        List<UUID> ids=works.stream().map(w->(UUID)w.get("id")).toList();Facts f=facts(ids,null);
        Map<UUID,String> discard=new HashMap<>();Map<UUID,List<Map<String,Object>>> readings=new HashMap<>();
        f.discards().forEach((id,m)->discard.put(id,(String)m.get("reason_json_text")));
        if(!ids.isEmpty()) {
            String in=marks(ids.size());Object[] args=ids.toArray();
            for(var r:jdbc.queryForList("SELECT r.work_id,r.line_id,r.reading_id,r.inputs_json_text,r.recorded_value,r.recorded_unit_code FROM shared_work_readings r JOIN shared_work_lines l ON l.work_id=r.work_id AND l.line_id=r.line_id WHERE r.deleted_seq IS NULL AND l.deleted_seq IS NULL AND r.work_id IN ("+in+") ORDER BY r.work_id,l.created_seq,l.line_id,r.created_seq,r.reading_id",args))
                readings.computeIfAbsent((UUID)r.get("work_id"),k->new ArrayList<>()).add(r);
        }
        List<Object> items=new ArrayList<>();
        for(var w:works) {
            UUID id=(UUID)w.get("id");JsonNode metadata=codec.parse(((String)w.get("metadata_json_text")).getBytes(StandardCharsets.UTF_8),262144);
            Map<String,Object> item=extra(w,f);
            item.put("callDate",w.get("call_date").toString());item.put("callNumber",n(w,"call_number"));item.put("plate",metadata.get("plate"));item.put("createdAtMs",n(w,"created_at_ms"));
            item.put("outcome",outcome(w,f,discard.get(id)));
            item.put("closedSlipNo",sameLoadSlipNo(discard.get(id)));
            // 正味は小数の文字列で出す（この口の解読器は浮動小数の JSON を受けない・producer と同じ）
            Map<String,List<Object>> lines=new LinkedHashMap<>();
            for(var r:readings.getOrDefault(id,List.of()))lines.computeIfAbsent((String)r.get("line_id"),k->new ArrayList<>()).add(object("readingId",r.get("reading_id"),
                "inputs",codec.parse(((String)r.get("inputs_json_text")).getBytes(StandardCharsets.UTF_8),262144),
                "recordedDecimal",r.get("recorded_value")==null?null:java.math.BigDecimal.valueOf(((Number)r.get("recorded_value")).doubleValue()).stripTrailingZeros().toPlainString(),"unitCode",r.get("recorded_unit_code")));
            List<Object> lineList=new ArrayList<>();lines.forEach((line,rs)->lineList.add(object("lineId",line,"readings",rs)));item.put("lines",lineList);
            items.add(item);
        }
        return reply("history",object("date",date.toString(),"items",items,"truncated",truncated,"next",next),4*1024*1024);
    }
    /** printed＝内場が印刷した / closedSameLoad＝内場が「今日の No.x と同じ荷」で閉じた / ended＝管理者が強制終了・PC が戻した札を終わらせた / discarded＝外場が削除 / returned＝内場が戻した / sent＝送信済み / weighing＝未送信 */
    private static String outcome(Map<String,Object> w,Facts f,String discardReason){
        UUID id=(UUID)w.get("id");if(f.prints().containsKey(id))return "printed";
        if("final".equals(w.get("lifecycle"))){
            if(discardReason!=null && discardReason.contains(SAME_LOAD))return "closedSameLoad";
            return discardReason!=null && (discardReason.contains("ADMIN_FORCE") || discardReason.contains(OFFICE_CLOSE))?"ended":"discarded";
        }
        if(f.openReturns().containsKey(id))return "returned";var part=f.parts().get(id);return part!=null && "complete".equals(part.get("status"))?"sent":"weighing";
    }

    // ---------------------------------------------------------------- 外場に見せる客の名（内場だけが書く）
    /**
     * PC のタブで今いる客の名を写す（2.0 11-12・大王 11-08「外场显示姓名或公司名，不显示电话、住所」）。label は文字列か null。
     * 前後の空白を落とし、空なら行を消す。64 文字（code point）を超えた分は切る（代理対を半分に割らない）。同じ名なら何も書かない。
     * 作業の seq・events は進めない（外場の作業の中身は変わっていない）。変わった時だけ待っている PC・外場を起こし、extras で拾わせる。
     */
    @Transactional
    public byte[] customerLabel(CurrentActor actor,byte[] body){
        Staff s=lockStaff(actor,body,"wireVersion","deviceKey","workId","label");
        String label=customerLabelOf(s.n().get("label"));
        var rows=jdbc.queryForList("SELECT label_text,version FROM shared_work_customer_labels WHERE work_id=? FOR UPDATE",s.work());long now=System.currentTimeMillis();
        boolean wrote=true;
        if(label==null)wrote=jdbc.update("DELETE FROM shared_work_customer_labels WHERE work_id=?",s.work())>0;
        else if(rows.isEmpty())jdbc.update("INSERT INTO shared_work_customer_labels(work_id,label_text,version,updated_actor_kind,updated_actor_id_text,updated_device_key,updated_at_ms) VALUES (?,?,1,'STAFF',?,?,?)",s.work(),label,s.p().id(),s.p().deviceKey(),now);
        else if(!label.equals(rows.getFirst().get("label_text"))) {
            FieldBusinessCodec.require(n(rows.getFirst(),"version")<FieldBusinessCodec.MAX,409,"COUNTER_EXHAUSTED");
            jdbc.update("UPDATE shared_work_customer_labels SET label_text=?,version=version+1,updated_actor_id_text=?,updated_device_key=?,updated_at_ms=? WHERE work_id=?",label,s.p().id(),s.p().deviceKey(),now,s.work());
        } else wrote=false;
        // 変わった時だけ長ポーリング（PC の /shared-work/wait・外場の待ち）を起こす（seq は進めない・Codex #1567 P2: 起こさないと 25 秒ずつ旧い名が残る）
        if(wrote)changed(s.work());
        return current(s,"customerLabel");
    }
    /** null・空白だけ → null。制御文字は断る。64 code point で切る */
    static String customerLabelOf(JsonNode raw){
        if(raw==null || raw.isNull())return null;
        FieldBusinessCodec.require(raw.isTextual(),400,"INVALID_SCHEMA");
        String t=raw.textValue().strip();
        FieldBusinessCodec.require(t.codePoints().noneMatch(Character::isISOControl),400,"INVALID_SCHEMA");
        if(t.isEmpty())return null;
        if(t.codePointCount(0,t.length())>CUSTOMER_LABEL_MAX)t=t.substring(0,t.offsetByCodePoints(0,CUSTOMER_LABEL_MAX)).strip();
        return t;
    }

    // ---------------------------------------------------------------- 内場の 3 操作（STAFF だけ）
    private record Staff(SharedWorkPrincipal p,UUID work,Map<String,Object> w,JsonNode n){}
    private Staff lockStaff(CurrentActor actor,byte[] body,String... keys){
        JsonNode n=request(body,keys);String device=device(n);UUID id=FieldBusinessCodec.uuid(n.get("workId"));var p=terminals.lockStaff(actor,device);staff(p,device);return new Staff(p,id,work(p,id,true),n);
    }
    private byte[] current(Staff s,String kind){return reply(kind,extrasOf(s.p(),List.of(work(s.p(),s.work(),false))).getFirst(),65536);}
    /**
     * 監査の要求行 → seq を 1 進める → mutation → event。admin-end と同じ形（mutations / events が requests へ外部キーを持つ）。
     * 要求行は kind='producer'・originating_client_session='field-launch' で、外場の producer 要求と見分けられる。
     */
    private void advance(Staff s,String action,Object reply,boolean finalize){advance(s,action,reply,finalize,null);}
    /** reason: mutation の reason_json に残す中身（null なら {kind:action,actor,at}） */
    private void advance(Staff s,String action,Object reply,boolean finalize,Map<String,Object> reason){
        long epoch=n(s.w(),"epoch"),seq=n(s.w(),"seq");FieldBusinessCodec.require(seq<FieldBusinessCodec.MAX,409,"COUNTER_EXHAUSTED");
        long next=seq+1,now=System.currentTimeMillis();String request="field-launch-"+UUID.randomUUID();var p=s.p();
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,client_seq,sequence_claimed,digest_version,digest,outcome,reason_code,reply_utf8,originating_client_session,created_at_ms) VALUES (?,?,?,?,'field-producer/1','producer',?,?,NULL,FALSE,'sw-digest/2',?,'accepted',NULL,?,'field-launch',?)",
            p.kind(),p.id(),p.deviceKey(),request,action,s.work(),FieldBusinessCodec.sha256((request+s.work()).getBytes(StandardCharsets.UTF_8)),codec.encode(reply,65536),now);
        jdbc.update("UPDATE shared_works SET seq=?,updated_at_ms=?,producer_checkpoint_seen=TRUE"+(finalize?",lifecycle='final'":"")+" WHERE id=?",next,now,s.work());s.w().put("seq",next);
        jdbc.update("INSERT INTO shared_work_mutations(mutation_id,work_id,cursor_epoch,cursor_seq,action,reading_id,before_line_id,after_line_id,before_json_text,after_json_text,reason_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,?,?,NULL,NULL,NULL,'null','null',?,?,?,?,?,?)",
            UUID.randomUUID(),s.work(),epoch,next,action,document(reason!=null?reason:object("kind",action,"actor",p.id(),"at",now)),p.kind(),p.id(),p.deviceKey(),request,now);
        Object cursor=object("epoch",epoch,"seq",next);String type,payload,patch;
        if(finalize){
            // 外場の discard と同じ形（読み手は lifecycleChanged に実体のある patch を要る）
            type="lifecycleChanged";payload=document(object("lifecycle","final"));patch=document(object("atCursor",cursor,"fieldPart",null,"sourceStates",List.of()));
        } else {
            // amendPlate と同じ「読み直せ」。fieldPartVersion は FieldReadService が外場部分の版として拾う
            type="checkpointRequired";patch="null";
            payload=document(object("type","checkpointRequired","cursor",cursor,"action",action,"fieldPartVersion",jdbc.queryForObject("SELECT version FROM shared_work_field_part WHERE work_id=?",Long.class,s.work()),"changedSourceIds",List.of(),"snapshotFloor",cursor));
        }
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,?,NULL,NULL,?,?,?,?,?,?,?)",s.work(),epoch,next,type,payload,patch,p.kind(),p.id(),p.deviceKey(),request,now);
        changed(s.work());
    }
    /**
     * 「↩ 外場へ戻す」。送信済み（fieldPart=complete）の作業だけ。外場部分を weighing へ戻し、外場には橙色の点滅で出る。
     * すでに戻してある（開いた戻しがある）なら何もしない（再試行で 2 本作らない）。印刷済み・final は戻せない。理由は書かない（大王 10-18 v3）。
     */
    @Transactional
    public byte[] returnToField(CurrentActor actor,byte[] body){
        Staff s=lockStaff(actor,body,"wireVersion","deviceKey","workId");
        FieldBusinessCodec.require("open".equals(s.w().get("lifecycle")),409,"WORK_NOT_EDITABLE");
        if(!jdbc.queryForList("SELECT 1 FROM shared_work_field_returns WHERE work_id=? AND ended_kind IS NULL",s.work()).isEmpty())return current(s,"return");
        var part=jdbc.queryForMap("SELECT * FROM shared_work_field_part WHERE work_id=? FOR UPDATE",s.work());
        FieldBusinessCodec.require("complete".equals(part.get("status")),409,"NOT_SUBMITTED");FieldBusinessCodec.require(n(part,"version")<FieldBusinessCodec.MAX,409,"COUNTER_EXHAUSTED");
        long next=n(s.w(),"seq")+1;
        jdbc.update("UPDATE shared_work_field_part SET status='weighing',version=version+1,changed_epoch=?,changed_seq=? WHERE work_id=?",n(s.w(),"epoch"),next,s.work());
        jdbc.update("INSERT INTO shared_work_field_returns(return_id,work_id,returned_seq,returned_actor_kind,returned_actor_id_text,returned_device_key,returned_at_ms) VALUES (?,?,?,'STAFF',?,?,?)",UUID.randomUUID(),s.work(),next,s.p().id(),s.p().deviceKey(),System.currentTimeMillis());
        advance(s,"staffReturnToField",object("workId",s.work().toString(),"returned",true),false);
        return current(s,"return");
    }
    /**
     * 戻した後に外場が触ったか（大王 2026-10-22 問答卡「补录后不能取消」）: 戻しより後に外場の出来事（読取の追加・行の借り・
     * 直し）がある、または外場がいま行を借りている。読取の追加と借りは mutations を書かず events だけ（#1037 A 査読）。内場の変更は数えない。
     */
    private boolean fieldTouchedSince(UUID work,long returnedSeq){
        return !jdbc.queryForList("SELECT 1 FROM shared_work_events WHERE work_id=? AND actor_kind='FIELD_TERMINAL' AND seq>? LIMIT 1",work,returnedSeq).isEmpty()
            || !jdbc.queryForList("SELECT 1 FROM shared_work_mutations WHERE work_id=? AND actor_kind='FIELD_TERMINAL' AND cursor_seq>? LIMIT 1",work,returnedSeq).isEmpty()
            || !jdbc.queryForList("SELECT 1 FROM shared_work_lines WHERE work_id=? AND ((lease_actor_kind='FIELD_TERMINAL' AND lease_expires_at_ms>?) OR (presence_actor_kind='FIELD_TERMINAL' AND presence_expires_at_ms>?)) LIMIT 1",work,System.currentTimeMillis(),System.currentTimeMillis()).isEmpty();
    }
    /**
     * 「戻すを取り消す」。開いた戻しがあるときだけ外場部分を complete（送信済み）へ戻す。もう外場が送り直していたら何もしない。
     * 外場が戻した後に直し始めていたら 409 FIELD_EDITING（取り消すと外場の直しが送信済みの顔のまま宙に浮く・出口は外場の再送信か強制印刷）。
     */
    @Transactional
    public byte[] cancelReturn(CurrentActor actor,byte[] body){
        Staff s=lockStaff(actor,body,"wireVersion","deviceKey","workId");
        var open=jdbc.queryForList("SELECT return_id,returned_seq FROM shared_work_field_returns WHERE work_id=? AND ended_kind IS NULL FOR UPDATE",s.work());
        if(open.isEmpty() || !"open".equals(s.w().get("lifecycle")))return current(s,"cancelReturn");
        FieldBusinessCodec.require(!fieldTouchedSince(s.work(),n(open.getFirst(),"returned_seq")),409,"FIELD_EDITING");
        var part=jdbc.queryForMap("SELECT * FROM shared_work_field_part WHERE work_id=? FOR UPDATE",s.work());FieldBusinessCodec.require(n(part,"version")<FieldBusinessCodec.MAX,409,"COUNTER_EXHAUSTED");
        long next=n(s.w(),"seq")+1,now=System.currentTimeMillis();
        jdbc.update("UPDATE shared_work_field_part SET status='complete',version=version+1,changed_epoch=?,changed_seq=? WHERE work_id=?",n(s.w(),"epoch"),next,s.work());
        jdbc.update("UPDATE shared_work_field_returns SET ended_kind='CANCELLED',ended_seq=?,ended_at_ms=? WHERE return_id=?",next,now,open.getFirst().get("return_id"));
        advance(s,"staffCancelReturn",object("workId",s.work().toString(),"returned",false),false);
        return current(s,"cancelReturn");
    }
    /**
     * 内場の初回印刷が成功したら呼ぶ（「Web で開いた伝票は印刷してから出納帳へ」と同じ時刻）。外場の作業を final にし、どの伝票かを残す。
     * 2 回目以降（再印刷・再試行）は何もしない。戻したまま印刷した（開いた戻しがある）なら、その戻しは PRINTED で終わる（印刷を止めない）。
     * 外場が削除した・管理者が終わらせた作業は 409 ALREADY_FINAL（PC は記録だけして印刷は止めない）。
     */
    @Transactional
    public byte[] markPrinted(CurrentActor actor,byte[] body){
        Staff s=lockStaff(actor,body,"wireVersion","deviceKey","workId","slipId");
        JsonNode slipNode=s.n().get("slipId");FieldBusinessCodec.require(slipNode.isIntegralNumber() && slipNode.canConvertToLong() && slipNode.longValue()>=1 && slipNode.longValue()<=FieldBusinessCodec.MAX,400,"INVALID_SCHEMA");
        return printed(s,slipNode.longValue());
    }
    /** 「同じ荷 → 閉じる」の reason_json の kind（history の outcome もこれで見分ける） */
    static final String SAME_LOAD="OFFICE_SAME_LOAD";
    /** 「同じ荷」で閉じたときの伝票番号（reason_json の slipNo）。それ以外・読めないときは null */
    private Long sameLoadSlipNo(String reason){
        if(reason==null || !reason.contains(SAME_LOAD))return null;
        try{JsonNode r=codec.parse(reason.getBytes(StandardCharsets.UTF_8),24000);return r!=null && r.path("slipNo").canConvertToLong()?r.get("slipNo").longValue():null;}
        catch(RuntimeException e){return null;}
    }
    /**
     * 「同じ荷 → この外場の作業を閉じる」（D 草稿 2uR4VHGvUvLBU6CFikhTyU・大王 2026-10-20 問答卡）。
     * 内場が「今日もう印刷した No.x と同じ荷」と判断したとき、外場の作業を伝票にしないまま final にする。伝票は何も変えない。
     * 外場の履歴には outcome=closedSameLoad・closedSlipNo が出る。開いた戻しがあれば CANCELLED で終える。
     * もう同じ理由で閉じてあれば何もしない（再試行）。印刷済み・外場が削除した・管理者が終わらせた作業は 409 ALREADY_FINAL。
     * 伝票は印刷済みで作廃でないものだけ（409 SLIP_NOT_PRINTED）。
     * さらに黄帯と同じ条件をこの事務所で確かめ直す（409 SLIP_NOT_SAME_PLATE_TODAY・#1000 Codex P2）: この作業の車番と同じ車番・今日（JST の業務日）・
     * テストでない・Excel（VBA）由来でない・続き伝票の 2 枚目以降でない（{@code SlipMapper.findPrintedByPlateBetween} と同じ）。
     * PC の帯が古い（伝票の車番や日付が直された・日を跨いだ）・手で作った要求の伝票 id では、取り返しのつかない final にしない。
     */
    @Transactional
    public byte[] closeSameLoad(CurrentActor actor,byte[] body){
        Staff s=lockStaff(actor,body,"wireVersion","deviceKey","workId","slipId");
        JsonNode slipNode=s.n().get("slipId");FieldBusinessCodec.require(slipNode.isIntegralNumber() && slipNode.canConvertToLong() && slipNode.longValue()>=1 && slipNode.longValue()<=FieldBusinessCodec.MAX,400,"INVALID_SCHEMA");
        long slip=slipNode.longValue();
        if("final".equals(s.w().get("lifecycle"))){
            var last=jdbc.queryForList("SELECT reason_json_text FROM shared_work_mutations WHERE work_id=? AND action='discardWork' ORDER BY cursor_seq DESC LIMIT 1",String.class,s.work());
            FieldBusinessCodec.require(!last.isEmpty() && last.getFirst()!=null && last.getFirst().contains(SAME_LOAD),409,"ALREADY_FINAL");
            return current(s,"closeSameLoad");
        }
        FieldBusinessCodec.require(jdbc.queryForList("SELECT 1 FROM shared_work_print_finals WHERE work_id=?",s.work()).isEmpty(),409,"ALREADY_FINAL");
        String plate=plateOf(s.w());LocalDate today=JstBusinessDate.today();
        var rows=jdbc.queryForList("SELECT slip_no,status,printed_at,(plate_no=? AND transaction_date>=? AND transaction_date<? AND "+SlipTestScope.NOT_TEST
            +" AND continuation_of_slip_id IS NULL AND NOT "+VbaOriginSql.CREATED_EXISTS+") AS same_today FROM slips WHERE id=? FOR SHARE",
            plate,today.atStartOfDay(),today.plusDays(1).atStartOfDay(),slip);
        FieldBusinessCodec.require(!rows.isEmpty(),404,"SLIP_NOT_FOUND");
        var row=rows.getFirst();
        FieldBusinessCodec.require(row.get("printed_at")!=null && !"VOID".equals(row.get("status")),409,"SLIP_NOT_PRINTED");
        FieldBusinessCodec.require(!plate.isEmpty() && !PlatePlaceholder.looksLikePlaceholder(plate) && Boolean.TRUE.equals(row.get("same_today")),409,"SLIP_NOT_SAME_PLATE_TODAY");
        long next=n(s.w(),"seq")+1,now=System.currentTimeMillis();
        jdbc.update("UPDATE shared_work_field_returns SET ended_kind='CANCELLED',ended_seq=?,ended_at_ms=? WHERE work_id=? AND ended_kind IS NULL",next,now,s.work());
        advance(s,"discardWork",object("workId",s.work().toString(),"closed",true),true,
            object("kind",SAME_LOAD,"slipId",slip,"slipNo",n(row,"slip_no"),"actor",s.p().id(),"at",now));
        return current(s,"closeSameLoad");
    }
    /** 「この来場を終わらせる」の reason_json の kind（deletedOf は OFFICE・history は ended で出す） */
    static final String OFFICE_CLOSE="OFFICE_CLOSE";
    /**
     * 外場へ戻したままの札を PC で閉じるとき「この来場を終わらせる」を選んだ（大王 2026-10-24 問答卡「关时问一句」）。
     * 開いた戻しがある・伝票へ結び付いた痕が無い・印刷の記録が無い作業だけを final にし、戻しは CANCELLED で終える。
     * 外場の札は消え「内場で N を閉じました」が出る。操作員もできる（管理者の強制終了とは別の口・理由は書かせない）。
     * 外場が先に消した・印刷した作業は 409 ALREADY_FINAL（上書きしない）。同じ口の再試行は何もしない。
     */
    @Transactional
    public byte[] officeClose(CurrentActor actor,byte[] body){
        // open=true は戻していない普通の札から（裁定 145〔仮番〕）。無ければ戻した札から＝開いた戻しが要る（閉じる一問の間に外場が直して送り直したら NOT_RETURNED で札を残す）
        boolean open=codec.parse(body,65536).has("open");
        Staff s=open?lockStaff(actor,body,"wireVersion","deviceKey","workId","open"):lockStaff(actor,body,"wireVersion","deviceKey","workId");
        FieldBusinessCodec.require(!open || s.n().get("open").isBoolean() && s.n().get("open").booleanValue(),400,"INVALID_SCHEMA");
        if("final".equals(s.w().get("lifecycle"))){
            var last=jdbc.queryForList("SELECT reason_json_text FROM shared_work_mutations WHERE work_id=? AND action='discardWork' ORDER BY cursor_seq DESC LIMIT 1",String.class,s.work());
            FieldBusinessCodec.require(!last.isEmpty() && last.getFirst()!=null && last.getFirst().contains(OFFICE_CLOSE),409,"ALREADY_FINAL");
            return current(s,"officeClose");
        }
        FieldBusinessCodec.require(jdbc.queryForList("SELECT 1 FROM shared_work_print_finals WHERE work_id=?",s.work()).isEmpty(),409,"ALREADY_FINAL");
        boolean returned=!jdbc.queryForList("SELECT 1 FROM shared_work_field_returns WHERE work_id=? AND ended_kind IS NULL FOR UPDATE",s.work()).isEmpty();
        FieldBusinessCodec.require(open || returned,409,"NOT_RETURNED");
        String associated=FieldWorkDeletionPolicy.associationReason(jdbc,s.work());
        FieldBusinessCodec.require(associated==null && !FieldSlipLinks.hasLiveSlip(jdbc,s.work()),409,"WORK_HAS_ASSOCIATIONS");
        long next=n(s.w(),"seq")+1,now=System.currentTimeMillis();
        jdbc.update("UPDATE shared_work_field_returns SET ended_kind='CANCELLED',ended_seq=?,ended_at_ms=? WHERE work_id=? AND ended_kind IS NULL",next,now,s.work());
        advance(s,"discardWork",object("workId",s.work().toString(),"closed",true),true,object("kind",OFFICE_CLOSE,"actor",s.p().id(),"at",now));
        return current(s,"officeClose");
    }
    /**
     * 交易履歴（単票・一括）で伝票を作廃した後に呼ぶ（裁定 145〔仮番〕・大王 2026-10-26「关闭就是作废的话，同时关闭外场订单」）。
     * その伝票が外場の来場の 1 枚目として結ばれていて（V182）、来場がまだ開いていて印刷の記録が無いときだけ final にする
     * —— 外場には「内場で N を閉じました」が出る（reason の kind は OFFICE_CLOSE＋作廃した伝票）。
     * 結ばれていない（続き伝票・外場と無関係）・もう final・印刷済みは何もしない。戻り値: 終わらせたら true
     */
    @Transactional
    public boolean endFromVoidedSlip(CurrentActor actor,long slipId){
        var link=jdbc.queryForList("SELECT l.work_id,s.slip_no FROM shared_work_slip_links l JOIN slips s ON s.id=l.slip_id WHERE l.slip_id=? AND s.status='VOID'",slipId);
        if(link.isEmpty())return false;
        UUID workId=(UUID)link.getFirst().get("work_id");
        var shift=jdbc.queryForList("SELECT scope_shift_id FROM shared_works WHERE id=? AND lifecycle='open'",UUID.class,workId);
        if(shift.isEmpty())return false;
        var p=terminals.staffForShift(actor,shift.getFirst());staff(p,p.deviceKey());
        Map<String,Object> w=work(p,workId,true);
        if(!"open".equals(w.get("lifecycle")))return false;
        if(!jdbc.queryForList("SELECT 1 FROM shared_work_print_finals WHERE work_id=?",workId).isEmpty())return false;
        Staff s=new Staff(p,workId,w,null);
        long next=n(w,"seq")+1,now=System.currentTimeMillis();
        jdbc.update("UPDATE shared_work_field_returns SET ended_kind='CANCELLED',ended_seq=?,ended_at_ms=? WHERE work_id=? AND ended_kind IS NULL",next,now,workId);
        advance(s,"discardWork",object("workId",workId.toString(),"closed",true),true,
            object("kind",OFFICE_CLOSE,"voided",true,"slipId",slipId,"slipNo",n(link.getFirst(),"slip_no"),"actor",p.id(),"at",now));
        return true;
    }
    /**
     * 伝票の初回印刷・出納帳への記入から呼ぶ（裁定 116・大王 2026-10-30「内场印完记完，外场还能改」）:
     * その伝票が外場の来場の 1 枚目として結ばれていて（V182）、来場がまだ開いていて印刷の記録が無ければ、
     * markPrinted と同じことをする —— PC が fieldWorkId を付けなくても・PC の標签が閉じていても外場が閉じる。
     * 鍵は受け取らず、この操作員がその班次に持つ鍵（無ければ作る）を使う（{@link #markPrintedFromSlip} と同じ）。
     * 結ばれていない（続き伝票・外場と無関係）・まだ印刷していない・作廃・もう final・印刷済みは何もしない。戻り値: 閉じたら true
     */
    @Transactional
    public boolean markPrintedFromLinkedSlip(CurrentActor actor,long slipId){
        var link=jdbc.queryForList("SELECT l.work_id FROM shared_work_slip_links l JOIN slips s ON s.id=l.slip_id WHERE l.slip_id=? AND s.status IN ('PRINTED','LEDGER_CONFIRMED')",UUID.class,slipId);
        if(link.isEmpty())return false;
        UUID workId=link.getFirst();
        var shift=jdbc.queryForList("SELECT scope_shift_id FROM shared_works WHERE id=? AND lifecycle='open'",UUID.class,workId);
        if(shift.isEmpty())return false;
        if(!jdbc.queryForList("SELECT 1 FROM shared_work_print_finals WHERE work_id=?",workId).isEmpty())return false;
        var p=terminals.staffForShift(actor,shift.getFirst());staff(p,p.deviceKey());
        Map<String,Object> w=work(p,workId,true);
        if(!"open".equals(w.get("lifecycle")))return false;
        printed(new Staff(p,workId,w,null),slipId,null);
        return true;
    }
    /** この作業の車番（metadata の plate.number・前後の空白なし）。無ければ "" */
    private String plateOf(Map<String,Object> w){
        Object text=w.get("metadata_json_text");if(text==null)return "";
        JsonNode m=codec.parse(((String)text).getBytes(StandardCharsets.UTF_8),262144);
        JsonNode number=m==null?null:m.path("plate").path("number");
        return number!=null && number.isTextual()?number.asText().trim():"";
    }
    /**
     * 伝票の初回印刷（{@code PATCH /slips/{id}/mark-printed?fieldWorkId=}）から呼ぶ: 外場へ戻したまま「署名なしで強制印刷」した伝票
     * （D 草稿 v2・大王 2026-10-19）。「戻すを取り消す」が届かなかった PC は鍵を失っていることが多い（ブラウザを閉じると消える）——
     * 鍵は受け取らず、この操作員がその班次に持つ鍵（無ければ作る）で markPrinted と同じことをする。
     * 伝票を印刷済みにする要求と同じ往復で記録するので、そのあと PC を閉じても外場へ届く。
     */
    @Transactional
    public byte[] markPrintedFromSlip(CurrentActor actor,UUID workId,long slip){return markPrintedFromSlip(actor,workId,slip,null);}
    /**
     * seen: PC がこの印刷の時点で取り込んでいた外場の作業の位置（V164）。無い・形が合わない・後端の今より先なら残さない
     * （外場は戻された後の直しを全部数える＝今までどおり）。印刷は止めない
     */
    @Transactional
    public byte[] markPrintedFromSlip(CurrentActor actor,UUID workId,long slip,SeenCursor seen){
        FieldBusinessCodec.require(slip>=1 && slip<=FieldBusinessCodec.MAX,400,"INVALID_SCHEMA");
        var shift=jdbc.queryForList("SELECT scope_shift_id FROM shared_works WHERE id=?",UUID.class,workId);
        if(shift.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");
        var p=terminals.staffForShift(actor,shift.getFirst());staff(p,p.deviceKey());
        return printed(new Staff(p,workId,work(p,workId,true),null),slip,seen);
    }
    /** PC が取り込んでいた外場の作業の位置（field の atCursor と同じ形） */
    public record SeenCursor(long epoch,long seq){}
    private byte[] printed(Staff s,long slip){return printed(s,slip,null);}
    private byte[] printed(Staff s,long slip,SeenCursor seen){
        if(!jdbc.queryForList("SELECT 1 FROM shared_work_print_finals WHERE work_id=?",s.work()).isEmpty())return current(s,"markPrinted");
        FieldBusinessCodec.require(!"final".equals(s.w().get("lifecycle")),409,"ALREADY_FINAL");
        var slipNo=jdbc.queryForList("SELECT slip_no FROM slips WHERE id=?",Long.class,slip);FieldBusinessCodec.require(!slipNo.isEmpty(),404,"SLIP_NOT_FOUND");
        long next=n(s.w(),"seq")+1,now=System.currentTimeMillis();
        // 後端の今の位置より先・負の位置は PC の取り違え —— 残さない（外場は全部数える側へ倒れる）
        boolean seenOk=seen!=null && seen.epoch()>=0 && seen.seq()>=0
            && (seen.epoch()<n(s.w(),"epoch") || (seen.epoch()==n(s.w(),"epoch") && seen.seq()<=n(s.w(),"seq")));
        jdbc.update("UPDATE shared_work_field_returns SET ended_kind='PRINTED',ended_seq=?,ended_at_ms=?,printed_seen_epoch=?,printed_seen_seq=? WHERE work_id=? AND ended_kind IS NULL",
            next,now,seenOk?seen.epoch():null,seenOk?seen.seq():null,s.work());
        jdbc.update("INSERT INTO shared_work_print_finals(work_id,slip_id,slip_no,finalized_seq,actor_kind,actor_id_text,device_key,printed_at_ms) VALUES (?,?,?,?,'STAFF',?,?,?)",s.work(),slip,slipNo.getFirst(),next,s.p().id(),s.p().deviceKey(),now);
        advance(s,"staffMarkPrinted",object("workId",s.work().toString(),"printed",true),true);
        return current(s,"markPrinted");
    }
}
