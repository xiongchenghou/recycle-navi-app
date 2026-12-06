package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import java.util.*;
import com.fasterxml.jackson.databind.JsonNode;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/** A PC tab's irreversible ownership fact; does not create a formal slip or change FIELD values. */
@Service
public class FieldPcTabService {
    private final JdbcTemplate jdbc;private final FieldTerminalService terminals;private final FieldBusinessCodec codec;
    public FieldPcTabService(JdbcTemplate jdbc,FieldTerminalService terminals,FieldBusinessCodec codec){this.jdbc=jdbc;this.terminals=terminals;this.codec=codec;}
    /** 共有作業の変化を待っている PC／外場へ確定後に知らせる（{@link SharedWorkChangeHub}）。直接 new する試験では null。 */
    private SharedWorkChangeHub changes;
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setChangeHub(SharedWorkChangeHub changes){this.changes=changes;}
    private void changed(java.util.UUID work){if(changes!=null)changes.afterCommit(work);}
    private record Request(String device,String session,UUID work) {}
    private Request request(byte[] body) {
        var n=codec.parse(body,65536);FieldBusinessCodec.keys(n,"wireVersion","deviceKey","clientSessionKey","workId");
        FieldBusinessCodec.require(FieldBusinessCodec.PROFILE.equals(FieldBusinessCodec.text(n.get("wireVersion"))),400,"UNSUPPORTED_PROTOCOL");
        return new Request(FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("deviceKey"))),FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("clientSessionKey"))),FieldBusinessCodec.uuid(n.get("workId")));
    }
    private Map<String,Object> work(SharedWorkPrincipal p,UUID id,boolean lock) {
        var rows=jdbc.queryForList("SELECT * FROM shared_works WHERE id=? AND scope_shift_id=?"+(lock?" FOR UPDATE":""),id,p.shiftId());
        if(rows.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");return rows.getFirst();
    }
    @Transactional
    public byte[] register(CurrentActor actor,byte[] body) {
        var q=request(body);var p=terminals.lockStaff(actor,q.device());
        FieldBusinessCodec.require("STAFF".equals(p.kind()) && q.device().equals(p.deviceKey()),403,"NOT_AUTHORIZED");
        terminals.requireOpenForCreate(p);var w=work(p,q.work(),true);
        // The same work lock as discard establishes exactly one winner. No orderId is involved.
        // Even an existing fact cannot authorize opening a new TAB from a stale list after finalization.
        // 内場が印刷して閉じた作業（V162）は、開いている標签の登録として「済み」を返す（409 にすると PC が「外場で削除」と誤って札を替える）
        if("final".equals(w.get("lifecycle")) && Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM shared_work_print_finals WHERE work_id=?)",Boolean.class,q.work())))
            return codec.encode(object("wireVersion","field-pc-tab/1","workId",q.work().toString(),"registered",true),65536);
        FieldBusinessCodec.require(!"final".equals(w.get("lifecycle")),409,"WORK_NOT_EDITABLE");
        jdbc.update("INSERT INTO shared_work_pc_tab_registrations(work_id,actor_kind,actor_id_text,device_key,client_session_key,cursor_epoch,cursor_seq,registered_at_ms) VALUES (?,'STAFF',?,?,?,?,?,?) ON CONFLICT(work_id) DO NOTHING",q.work(),p.id(),p.deviceKey(),q.session(),w.get("epoch"),w.get("seq"),System.currentTimeMillis());
        return codec.encode(object("wireVersion","field-pc-tab/1","workId",q.work().toString(),"registered",true),65536);
    }
    /**
     * 管理者による外場来場の強制終了（大王 2026-10-12）。外場の discard と同じ soft-finalize（lifecycle='final'・seq+1）だが、
     * 「送信済み／PC 標签あり／PC 已見」の 3 条件は<b>無視</b>する。理由の入力は求めない（大王）—— 誰がいつ消したかは後端が自動で監査に残す。ただし正式な伝票へ結び付いた作業（bindings・adoptions・targets 等）は
     * 一律に拒否する（伝票は既存の作廃へ）。読取・要求・出所・標签登録の行は 1 行も消さない。
     *
     * <p>権限は呼び出し側の {@code @RequireRole("ADMIN")} に加えてここでも確かめる（前端で釦を隠すだけでは足りない）。
     * 外場の discard / register-pc-tab と<b>同じ work 行ロック</b>で直列化する。</p>
     */
    @Transactional
    public byte[] adminForceEnd(CurrentActor actor,byte[] body) {
        FieldBusinessCodec.require(actor!=null && actor.isAdmin(),403,"ADMIN_REQUIRED");
        var n=codec.parse(body,65536);FieldBusinessCodec.keys(n,"wireVersion","deviceKey","workId");
        FieldBusinessCodec.require(FieldBusinessCodec.PROFILE.equals(FieldBusinessCodec.text(n.get("wireVersion"))),400,"UNSUPPORTED_PROTOCOL");
        String device=FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("deviceKey")));UUID id=FieldBusinessCodec.uuid(n.get("workId"));
        var p=terminals.lockStaff(actor,device);
        FieldBusinessCodec.require("STAFF".equals(p.kind()) && device.equals(p.deviceKey()),403,"NOT_AUTHORIZED");
        var w=work(p,id,true);
        FieldBusinessCodec.require(!"final".equals(w.get("lifecycle")),409,"ALREADY_FINAL");
        for(String table:List.of("shared_work_core_bindings","shared_work_binding_heads","shared_work_adoptions","shared_work_adoption_sources","shared_work_core_targets","shared_work_pending_revisions")) {
            FieldBusinessCodec.require(!Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM "+table+" WHERE work_id=?)",Boolean.class,id)),409,"WORK_HAS_ASSOCIATIONS");
        }
        long epoch=((Number)w.get("epoch")).longValue(),seq=((Number)w.get("seq")).longValue();
        FieldBusinessCodec.require(seq<FieldBusinessCodec.MAX,409,"COUNTER_EXHAUSTED");
        long next=seq+1,now=System.currentTimeMillis();String request="admin-force-"+UUID.randomUUID();
        byte[] reply=codec.encode(object("wireVersion","field-admin-end/1","workId",id.toString(),"ended",true,"cursor",object("epoch",epoch,"seq",next)),65536);
        // ⚠️ この行は actor_kind=STAFF の kind='producer'（originating_client_session='admin-force'）。「producer は FIELD_TERMINAL だけ」と
        //    数える集計に混ざらないよう、管理者の強制終了はこの印で見分ける（A 審 P3）。
        // mutations / events は requests へ（遅延）外部キーを持つので、監査用の要求行を 1 本残す（外場の discard と同じ形）
        jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,client_seq,sequence_claimed,digest_version,digest,outcome,reason_code,reply_utf8,originating_client_session,created_at_ms) VALUES (?,?,?,?,'field-producer/1','producer','discardWork',?,NULL,FALSE,'sw-digest/2',?,'accepted',NULL,?,'admin-force',?)",p.kind(),p.id(),p.deviceKey(),request,id,FieldBusinessCodec.sha256((request+id).getBytes(java.nio.charset.StandardCharsets.UTF_8)),reply,now);
        jdbc.update("UPDATE shared_works SET lifecycle='final',seq=?,updated_at_ms=?,producer_checkpoint_seen=TRUE WHERE id=?",next,now,id);
        String why=new String(codec.encode(object("kind","ADMIN_FORCE","actor",actor.operatorId().toString(),"at",now),24000),java.nio.charset.StandardCharsets.UTF_8);
        jdbc.update("INSERT INTO shared_work_mutations(mutation_id,work_id,cursor_epoch,cursor_seq,action,reading_id,before_line_id,after_line_id,before_json_text,after_json_text,reason_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,?,'discardWork',NULL,NULL,NULL,'null','null',?,?,?,?,?,?)",UUID.randomUUID(),id,epoch,next,why,p.kind(),p.id(),p.deviceKey(),request,now);
        Object patch=object("atCursor",object("epoch",epoch,"seq",next),"fieldPart",null,"sourceStates",List.of());
        jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,reading_id,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,'lifecycleChanged',NULL,NULL,?,?,?,?,?,?,?)",id,epoch,next,new String(codec.encode(object("lifecycle","final"),262144),java.nio.charset.StandardCharsets.UTF_8),new String(codec.encode(patch,262144),java.nio.charset.StandardCharsets.UTF_8),p.kind(),p.id(),p.deviceKey(),request,now);
        changed(id);
        return reply;
    }
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] eligibility(String credential,byte[] body) {
        var q=request(body);var p=terminals.verify(credential).principal();
        FieldBusinessCodec.require("FIELD_TERMINAL".equals(p.kind()) && q.device().equals(p.deviceKey()),403,"NOT_AUTHORIZED");
        var w=work(p,q.work(),false);String reason=FieldWorkDeletionPolicy.reason(jdbc,q.work(),w);
        return codec.encode(object("wireVersion","field-discard-eligibility/1","workId",q.work().toString(),"atCursor",object("epoch",w.get("epoch"),"seq",w.get("seq")),"eligible",reason==null,"reasonCode",reason),65536);
    }

    /**
     * 旧い PC（標签登録を知らない）に一覧で見せた作業を「PC 已見」として記録する（不可逆・削除不可になる）。
     * 新しい PC（{@code field-pc-tab-list/1}）の一覧は何も記録しない —— 開いた標签だけを登録で記録するため。
     *
     * <p>一覧の読み取り自体は読み取り専用の REPEATABLE_READ なので、書き込みはここで別に行う。
     * 失敗しても一覧は返す（営業を止めない）。呼び出し側が例外を握りつぶす。</p>
     */
    @Transactional
    public int afterStaffList(CurrentActor actor,byte[] requestBody,byte[] responseBody) {
        var n=codec.parse(requestBody,262144);
        if(!FieldReadService.LEGACY_LIST_PROFILE.equals(FieldBusinessCodec.text(n.get("wireVersion"))))return 0;
        String device=FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("deviceKey"))),session=FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("clientSessionKey")));
        var p=terminals.readStaff(actor,device);
        JsonNode items=codec.parse(responseBody,responseBody.length).path("result").path("items");
        int marked=0;
        for(JsonNode item:items) {
            UUID id=FieldBusinessCodec.uuid(item.get("workId"));
            // 削除と同じ work 行ロックで直列化する。登録済み・final はスキップ（final は新規登録しない）。
            var rows=jdbc.queryForList("SELECT epoch,seq FROM shared_works WHERE id=? AND scope_shift_id=? AND lifecycle<>'final' AND NOT EXISTS(SELECT 1 FROM shared_work_pc_tab_registrations r WHERE r.work_id=shared_works.id) FOR UPDATE",id,p.shiftId());
            if(rows.isEmpty())continue;
            marked+=jdbc.update("INSERT INTO shared_work_pc_tab_registrations(work_id,actor_kind,actor_id_text,device_key,client_session_key,cursor_epoch,cursor_seq,registered_at_ms) VALUES (?,'STAFF',?,?,?,?,?,?) ON CONFLICT(work_id) DO NOTHING",id,p.id(),p.deviceKey(),session,rows.getFirst().get("epoch"),rows.getFirst().get("seq"),System.currentTimeMillis());
        }
        return marked;
    }
}
