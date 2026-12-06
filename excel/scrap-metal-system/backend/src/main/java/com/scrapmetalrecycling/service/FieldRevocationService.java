package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/** Caller holds the FIELD shift lock; revocation and every affected lease share its transaction. */
@Service
public class FieldRevocationService {
    private final JdbcTemplate jdbc;
    private final FieldBusinessCodec json;
    private final FieldServerReceiptCodec receipts;
    private final FieldStateService states;
    public FieldRevocationService(JdbcTemplate jdbc,FieldBusinessCodec json,FieldServerReceiptCodec receipts,FieldStateService states){this.jdbc=jdbc;this.json=json;this.receipts=receipts;this.states=states;}
    /** 共有作業の変化を待っている PC／外場へ確定後に知らせる（{@link SharedWorkChangeHub}）。直接 new する試験では null。 */
    private SharedWorkChangeHub changes;
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setChangeHub(SharedWorkChangeHub changes){this.changes=changes;}
    private void changed(java.util.UUID work){if(changes!=null)changes.afterCommit(work);}
    private static long n(Map<String,Object> row,String key){return ((Number)row.get(key)).longValue();}
    private String document(Object value){return new String(json.encode(value,262144),StandardCharsets.UTF_8);}
    @Transactional(propagation=Propagation.MANDATORY)
    public void revoke(UUID shift,UUID terminal,String reason) {
        String mode=jdbc.queryForObject("SELECT mode FROM counter_shifts WHERE id=? AND purpose='FIELD'",String.class,shift);
        long now=System.currentTimeMillis();String selection="shift_id=?"+(terminal==null?"":" AND id=?");
        Object[] args=terminal==null?new Object[]{shift}:new Object[]{shift,terminal};
        List<Map<String,Object>> selected=jdbc.queryForList("SELECT * FROM field_terminals WHERE "+selection+" ORDER BY id FOR UPDATE",args);
        Map<String,SharedWorkPrincipal> owners=new HashMap<>();
        for(Map<String,Object> t:selected) {
            String id=t.get("id").toString();owners.put(id,new SharedWorkPrincipal("FIELD_TERMINAL",id,(String)t.get("device_key"),(UUID)t.get("qualification_id"),shift,mode));
            // Leave replays preserve the first revocation receipt/timestamp and never reactivate a key.
            jdbc.update("UPDATE field_terminals SET status='REVOKED',revoked_at_ms=?,revoked_reason=? WHERE id=? AND status='ACTIVE'",now,reason,t.get("id"));
        }
        if(owners.isEmpty())return;
        List<Map<String,Object>> works=jdbc.queryForList("SELECT w.* FROM shared_works w WHERE w.scope_shift_id=? AND EXISTS (SELECT 1 FROM shared_work_lines l JOIN field_terminals t ON l.lease_actor_kind='FIELD_TERMINAL' AND l.lease_actor_id_text=t.id::text AND l.lease_device_key=t.device_key WHERE l.work_id=w.id AND t.shift_id=? AND (?::uuid IS NULL OR t.id=?::uuid)) ORDER BY w.id FOR UPDATE OF w",shift,shift,terminal,terminal);
        for(Map<String,Object> w:works) {
            UUID work=(UUID)w.get("id");long seq=n(w,"seq"),epoch=n(w,"epoch");
            List<Map<String,Object>> lines=jdbc.queryForList("SELECT l.* FROM shared_work_lines l JOIN field_terminals t ON l.lease_actor_kind='FIELD_TERMINAL' AND l.lease_actor_id_text=t.id::text AND l.lease_device_key=t.device_key WHERE l.work_id=? AND t.shift_id=? AND (?::uuid IS NULL OR t.id=?::uuid) ORDER BY l.line_id FOR UPDATE OF l",work,shift,terminal,terminal);
            for(Map<String,Object> line:lines) {
                SharedWorkPrincipal owner=owners.get((String)line.get("lease_actor_id_text"));
                if(owner==null || !owner.deviceKey().equals(line.get("lease_device_key")))throw new IllegalStateException("Lease owner outside locked revocation scope");
                long version=n(line,"version"),fence=n(line,"fence");String id=(String)line.get("line_id");
                FieldBusinessCodec.require(seq<FieldBusinessCodec.MAX && version<FieldBusinessCodec.MAX && fence<FieldBusinessCodec.MAX,409,"COUNTER_EXHAUSTED");++seq;
                FieldServerReceiptCodec.Receipt receipt=receipts.cleanup(owner,work,id,epoch,seq,version,fence,reason);
                jdbc.update("UPDATE shared_work_lines SET version=?,fence=?,lease_actor_kind=NULL,lease_actor_id_text=NULL,lease_device_key=NULL,lease_holder_ref=NULL,lease_expires_at_ms=NULL,updated_at_ms=? WHERE work_id=? AND line_id=?",version+1,fence+1,now,work,id);
                jdbc.update("UPDATE shared_work_pending_revisions SET pending_raw_version=?,active_line_version=? WHERE work_id=? AND source_line_id=? AND ended_seq IS NULL",version+1,version+1,work,id);
                jdbc.update("UPDATE shared_works SET seq=?,updated_at_ms=? WHERE id=?",seq,now,work);w.put("seq",seq);
                Map<String,Object> state=states.state(work,w);List<?> all=(List<?>)state.get("sourceStates");
                List<?> changed=all.stream().filter(s->id.equals(((Map<?,?>)s).get("lineId"))).toList();
                Object patch=object("atCursor",object("epoch",epoch,"seq",seq),"fieldPart",null,"sourceStates",changed);
                // Old KernelEvent payload stays {fence}; profile sidecar travels separately at the same cursor.
                jdbc.update("INSERT INTO shared_work_events(work_id,epoch,seq,event_type,line_id,line_version,payload_json_text,field_state_patch_json_text,actor_kind,actor_id_text,device_key,request_id,at_ms) VALUES (?,?,?,'leaseChanged',?,?,?,?,?,?,?,?,?)",work,epoch,seq,id,version+1,document(object("fence",fence+1)),document(patch),owner.kind(),owner.id(),owner.deviceKey(),receipt.requestId(),now);
                changed(work);
                // Deliberately final: a receipt failure rolls back revocation, aliases and event as well.
                jdbc.update("INSERT INTO shared_work_requests(actor_kind,actor_id_text,device_key,request_id,wire_version,kind,action,work_id,client_seq,sequence_claimed,digest_version,digest,outcome,reply_utf8,originating_client_session,created_at_ms) VALUES (?,?,?,?,?,?,?, ?,NULL,FALSE,?,?,'accepted',?,?,?)",owner.kind(),owner.id(),owner.deviceKey(),receipt.requestId(),FieldServerReceiptCodec.WIRE,FieldServerReceiptCodec.KIND,FieldServerReceiptCodec.ACTION,work,FieldServerReceiptCodec.DIGEST,receipt.digest(),receipt.bytes(),FieldServerReceiptCodec.WIRE,now);
            }
        }
    }
}
