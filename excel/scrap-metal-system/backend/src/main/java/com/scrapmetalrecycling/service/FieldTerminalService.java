package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.*;
import java.util.*;

@Service
public class FieldTerminalService {
    private final JdbcTemplate jdbc;
    private final FieldCredentialService credentials;
    private final FieldShiftService shifts;
    private final FieldRevocationService revocations;
    public FieldTerminalService(JdbcTemplate jdbc,FieldCredentialService credentials,FieldShiftService shifts,FieldRevocationService revocations) { this.jdbc=jdbc;this.credentials=credentials;this.shifts=shifts;this.revocations=revocations; }
    /** 固定端末の登録（V164）。直接 new する試験では null ＝「未登録の端末を通さない」は切れている扱い */
    private RegisteredTerminalService registry;
    /** 外場端末の最後の応答（{@link FieldTerminalPresence}）。直接 new する試験では null */
    private FieldTerminalPresence presence;
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setRegistry(RegisteredTerminalService registry){this.registry=registry;}
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setPresence(FieldTerminalPresence presence){this.presence=presence;}
    private boolean requireRegistered(){return registry!=null && registry.requireRegistered();}
    public static Map<String,Object> object(Object... pairs) {
        Map<String,Object> m=new LinkedHashMap<>();for(int i=0;i<pairs.length;i+=2)m.put((String)pairs[i],pairs[i+1]);return m;
    }
    public Map<String,Object> qualification(SharedWorkPrincipal p,long revision) {
        return object("wireVersion","field-qualification/1","principalKind",p.kind(),"principalId",p.id(),"deviceKey",p.deviceKey(),"qualificationId",p.qualificationId().toString(),"shiftId",p.shiftId().toString(),"purpose","FIELD","mode",p.mode(),"credentialRevision",revision,"terminalState","ACTIVE","shiftState","OPEN","expiresAtMs",null);
    }
    /**
     * 6 桁で班次へ入る（名前は「N 台目」）。テストの班次のコードはいつでも。
     * 🔴 営業（LIVE）の班次のコードは<b>会社設定「未登録の端末を通さない」が切れている間だけ</b>（二段の上線の第 1 段・大王 2026-10-19）。
     * 入れたら外場の登録端末は鍵（{@link FieldEntryService#enterWithKey}）、今日だけは登録用のコード（{@link FieldEntryService#enroll}）。
     */
    @Transactional
    public Map<String,Object> join(String code) {
        if(code==null || !code.matches("[0-9]{6}")) throw new FieldProtocolException(404,"NOT_AUTHORIZED");
        credentials.requireConfigured();
        String mode=requireRegistered()?" AND mode='TEST'":"";
        List<Map<String,Object>> rows=jdbc.queryForList("SELECT id,mode FROM counter_shifts WHERE code=? AND purpose='FIELD' AND closed_at IS NULL"+mode+" FOR UPDATE",code);
        if(rows.isEmpty()) throw new FieldProtocolException(404,"NOT_AUTHORIZED");
        UUID shift=(UUID)rows.getFirst().get("id");
        // 登録端末（名前つき）は数えない —— 「N 台目」はコードで入った端末だけの通し番号
        long ordinal=jdbc.queryForObject("SELECT count(*)+1 FROM field_terminals WHERE shift_id=? AND registered_terminal_id IS NULL",Long.class,shift);
        return issue(shift,(String)rows.getFirst().get("mode"),ordinal+" 台目",null);
    }
    /**
     * 班次へ当日の資格を 1 本出す（{@code field-join/1}）。🔴 呼び手がその班次の行を押さえていること。
     * {@code registeredTerminalId} は登録端末の鍵で入ったときだけ（今日だけ・コードで入った端末は null）。
     */
    Map<String,Object> issue(UUID shift,String mode,String label,UUID registeredTerminalId) {
        credentials.requireConfigured();
        UUID id=UUID.randomUUID(),qualification=UUID.randomUUID();String key="fd_"+UUID.randomUUID();
        String plain=credentials.issue();byte[] salt=credentials.salt();long now=System.currentTimeMillis();
        jdbc.update("INSERT INTO field_terminals(id,shift_id,qualification_id,device_key,credential_revision,credential_lookup,credential_salt,credential_verifier,terminal_label,status,issued_at_ms,registered_terminal_id) VALUES (?,?,?,?,1,?,?,?,?,'ACTIVE',?,?)",id,shift,qualification,key,credentials.lookup(plain),salt,credentials.verifier(plain,salt),label,now,registeredTerminalId);
        jdbc.update("INSERT INTO sw_principals(actor_kind,actor_id_text,terminal_id) VALUES ('FIELD_TERMINAL',?,?)",id.toString(),id);
        jdbc.update("INSERT INTO sw_device_bindings(actor_kind,actor_id_text,device_key,field_terminal_id,shift_id,created_at_ms) VALUES ('FIELD_TERMINAL',?,?,?,?,?)",id.toString(),key,id,shift,now);
        if(presence!=null)presence.seen(id,now);
        SharedWorkPrincipal p=new SharedWorkPrincipal("FIELD_TERMINAL",id.toString(),key,qualification,shift,mode);
        return object("wireVersion","field-join/1","terminalId",id.toString(),"deviceKey",key,"terminalLabel",label,"credential",plain,"qualification",qualification(p,1));
    }
    public record Verified(SharedWorkPrincipal principal,long revision) {}
    @Transactional(readOnly=true)
    public Verified verify(String credential) { return verified(credential,false,false); }
    /** Called again INSIDE the write transaction; filter proof alone cannot survive close/leave. */
    public Verified lockVerified(String credential) { return verified(credential,true,false); }
    /** Revoked/closed credentials prove ownership only on the idempotent leave route. */
    @Transactional(readOnly=true)
    public Verified verifyForLeave(String credential) { return verified(credential,false,true); }
    private Verified verified(String credential,boolean lock,boolean leaveOnly) {
        if(!credentials.validShape(credential)) throw new FieldProtocolException(401,"NOT_AUTHORIZED");
        List<Map<String,Object>> hint=jdbc.queryForList("SELECT shift_id FROM field_terminals WHERE credential_lookup=?",credentials.lookup(credential));
        if(hint.isEmpty()) throw new FieldProtocolException(401,"NOT_AUTHORIZED");UUID sid=(UUID)hint.getFirst().get("shift_id");
        if(lock) {
            if(leaveOnly) {
                if(jdbc.queryForList("SELECT id FROM counter_shifts WHERE id=? AND purpose='FIELD' FOR UPDATE",UUID.class,sid).isEmpty())throw new FieldProtocolException(401,"NOT_AUTHORIZED");
            } else shifts.lockOpen(sid);
        }
        String sql="SELECT t.*,s.mode FROM field_terminals t JOIN counter_shifts s ON s.id=t.shift_id AND s.purpose='FIELD' WHERE t.credential_lookup=?"+(leaveOnly?"":" AND s.closed_at IS NULL AND t.status='ACTIVE'")+(lock?" FOR UPDATE OF t":"");
        List<Map<String,Object>> rows=jdbc.queryForList(sql,credentials.lookup(credential));
        if(rows.isEmpty()) throw new FieldProtocolException(401,"NOT_AUTHORIZED");Map<String,Object> r=rows.getFirst();
        if(!credentials.matches(credential,(byte[])r.get("credential_salt"),((String)r.get("credential_verifier")).trim())) throw new FieldProtocolException(401,"NOT_AUTHORIZED");
        SharedWorkPrincipal p=new SharedWorkPrincipal("FIELD_TERMINAL",r.get("id").toString(),(String)r.get("device_key"),(UUID)r.get("qualification_id"),sid,(String)r.get("mode"));
        if(presence!=null && !leaveOnly)presence.seen((UUID)r.get("id"),System.currentTimeMillis());
        return new Verified(p,((Number)r.get("credential_revision")).longValue());
    }
    @Transactional
    public void leave(String credential) {
        SharedWorkPrincipal p=verified(credential,true,true).principal();
        revocations.revoke(p.shiftId(),UUID.fromString(p.id()),"LEAVE");
    }
    @Transactional
    public SharedWorkPrincipal staffContext(CurrentActor actor, UUID shiftId,String existingKey) {
        FieldShiftService.Shift s=existingKey==null?shifts.lockOpen(shiftId):staffShift(actor,shiftId);shifts.requireScope(s,actor);
        String id=actor.operatorId().toString(),key=existingKey==null?"pc_"+UUID.randomUUID():existingKey;
        if(existingKey!=null) {
            Integer n=jdbc.queryForObject("SELECT count(*) FROM sw_device_bindings WHERE actor_kind='STAFF' AND actor_id_text=? AND device_key=? AND shift_id=?",Integer.class,id,key,shiftId);
            if(n==null || n!=1) throw new FieldProtocolException(404,"NOT_AUTHORIZED");
        } else {
            jdbc.update("INSERT INTO sw_principals(actor_kind,actor_id_text,staff_id_snapshot,staff_live_id) VALUES ('STAFF',?,?,?) ON CONFLICT DO NOTHING",id,actor.operatorId(),actor.operatorId());
            jdbc.update("INSERT INTO sw_device_bindings(actor_kind,actor_id_text,device_key,shift_id,created_at_ms) VALUES ('STAFF',?,?,?,?)",id,key,shiftId,System.currentTimeMillis());
        }
        return new SharedWorkPrincipal("STAFF",id,key,null,shiftId,s.mode());
    }
    private FieldShiftService.Shift staffShift(CurrentActor actor,UUID id) {
        shifts.requireStaff(actor);
        // Shared shift/actor locks permit concurrent STAFF requests, but serialize closure/deactivation.
        if(jdbc.queryForList("SELECT id FROM operators WHERE id=? AND active IS DISTINCT FROM FALSE AND role IN ('ADMIN','OPERATOR') FOR SHARE",actor.operatorId()).isEmpty())throw new FieldProtocolException(403,"NOT_AUTHORIZED");
        var rows=jdbc.query("SELECT id,mode,code,opened_by_operator_id FROM counter_shifts WHERE id=? AND purpose='FIELD' FOR SHARE",(rs,n)->new FieldShiftService.Shift(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getLong(4)),id);
        if(rows.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");shifts.requireScope(rows.getFirst(),actor);return rows.getFirst();
    }
    public SharedWorkPrincipal lockStaff(CurrentActor actor,String deviceKey) {
        shifts.requireStaff(actor);FieldBusinessCodec.opaque(deviceKey);
        var rows=jdbc.queryForList("SELECT shift_id FROM sw_device_bindings WHERE actor_kind='STAFF' AND actor_id_text=? AND device_key=?",actor.operatorId().toString(),deviceKey);
        if(rows.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");UUID id=(UUID)rows.getFirst().get("shift_id");var shift=staffShift(actor,id);
        return new SharedWorkPrincipal("STAFF",actor.operatorId().toString(),deviceKey,null,id,shift.mode());
    }
    /**
     * この操作員がその班次に持つ PC の鍵（最後に作った分）。無ければその場で作る（staffContext と同じ・開いた班次だけ）。
     * 戻し中に強制印刷した伝票を、鍵を失った PC からでも外場へ伝えるため（FieldLaunchService#markPrintedFromSlip）。
     */
    @Transactional
    public SharedWorkPrincipal staffForShift(CurrentActor actor,UUID shiftId) {
        shifts.requireStaff(actor);
        var keys=jdbc.queryForList("SELECT device_key FROM sw_device_bindings WHERE actor_kind='STAFF' AND actor_id_text=? AND shift_id=? ORDER BY created_at_ms DESC LIMIT 1",String.class,actor.operatorId().toString(),shiftId);
        if(!keys.isEmpty())return lockStaff(actor,keys.getFirst());
        // 鍵が無く班次も閉じている: 外場の端末は閉じた時に外され、来場は管理者終了で閉じている —— 伝える先が無いので
        // ALREADY_FINAL（PC は諦める）。NOT_AUTHORIZED のままだと PC は取り直す鍵も無く「未通知」で止まり続ける
        if(jdbc.queryForObject("SELECT count(*) FROM counter_shifts WHERE id=? AND purpose='FIELD' AND closed_at IS NOT NULL",Integer.class,shiftId)==1)
            throw new FieldProtocolException(409,"ALREADY_FINAL");
        return staffContext(actor,shiftId,null);
    }
    public void requireOpenForCreate(SharedWorkPrincipal p) {
        Integer n=jdbc.queryForObject("SELECT count(*) FROM counter_shifts WHERE id=? AND purpose='FIELD' AND closed_at IS NULL",Integer.class,p.shiftId());
        if(n==null||n!=1)throw new FieldProtocolException(401,"NOT_AUTHORIZED");
    }
    public SharedWorkPrincipal originalField(CurrentActor actor,String terminalId,String deviceKey,UUID work) {
        shifts.requireStaff(actor);UUID id;try{id=UUID.fromString(terminalId);}catch(IllegalArgumentException e){throw new FieldProtocolException(400,"INVALID_ID");}
        // An unacknowledged create has no client workId. Resolve only the original terminal/device,
        // then authorize its trusted FIELD shift against the CURRENT STAFF actor, even after close.
        var rows=jdbc.queryForList("SELECT t.*,s.mode FROM field_terminals t JOIN counter_shifts s ON s.id=t.shift_id AND s.purpose='FIELD' WHERE t.id=? AND t.device_key=?",id,deviceKey);
        if(rows.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");var r=rows.getFirst();staffShift(actor,(UUID)r.get("shift_id"));
        if(work!=null && jdbc.queryForObject("SELECT count(*) FROM shared_works WHERE id=? AND scope_shift_id=?",Integer.class,work,r.get("shift_id"))!=1)throw new FieldProtocolException(404,"NOT_AUTHORIZED");
        return new SharedWorkPrincipal("FIELD_TERMINAL",id.toString(),deviceKey,(UUID)r.get("qualification_id"),(UUID)r.get("shift_id"),(String)r.get("mode"));
    }

    /** Pure read authorization inside the caller's repeatable-read snapshot; no row lock in a read-only TX. */
    public SharedWorkPrincipal readStaff(CurrentActor actor,String deviceKey) {
        shifts.requireStaff(actor);FieldBusinessCodec.opaque(deviceKey);
        var rows=jdbc.query("SELECT s.id,s.mode,s.code,s.opened_by_operator_id FROM sw_device_bindings b JOIN counter_shifts s ON s.id=b.shift_id AND s.purpose='FIELD' WHERE b.actor_kind='STAFF' AND b.actor_id_text=? AND b.device_key=?",(rs,n)->new FieldShiftService.Shift(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getLong(4)),actor.operatorId().toString(),deviceKey);
        if(rows.isEmpty())throw new FieldProtocolException(404,"NOT_AUTHORIZED");var shift=rows.getFirst();shifts.requireScope(shift,actor);return new SharedWorkPrincipal("STAFF",actor.operatorId().toString(),deviceKey,null,shift.id(),shift.mode());
    }

}
