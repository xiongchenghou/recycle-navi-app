package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.scheduling.annotation.Scheduled;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.sql.Timestamp;
import com.fasterxml.jackson.annotation.JsonInclude;
import org.springframework.transaction.annotation.Isolation;
import java.security.SecureRandom;
import java.util.*;

@Service
public class FieldShiftService {
    private static final SecureRandom RANDOM=new SecureRandom();
    private static final ZoneId JST=ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    private final FieldCredentialService credentials;
    private final FieldRevocationService revocations;
    public FieldShiftService(JdbcTemplate jdbc, FieldCredentialService credentials,FieldRevocationService revocations) { this.jdbc=jdbc;this.credentials=credentials;this.revocations=revocations; }
    /**
     * 固定端末の登録（V164）のまだ使える 6 桁と班次のコードを重ねない（重なると、登録のつもりで打った 6 桁が班次へ入ってしまう）。
     * 🔴 遅延で引く: 登録簿 → 外場の用途（{@link FieldTerminalPurpose}）→ この班次、の輪になるため。直接 new する試験では null。
     */
    private org.springframework.beans.factory.ObjectProvider<RegisteredTerminalService> registry;
    @org.springframework.beans.factory.annotation.Autowired(required=false) void setRegistry(org.springframework.beans.factory.ObjectProvider<RegisteredTerminalService> registry){this.registry=registry;}
    private boolean enrollCodeTaken(String code){RegisteredTerminalService r=registry==null?null:registry.getIfAvailable();return r!=null && r.isOpenEnrollCode(code);}
    public record Shift(UUID id,String mode,String code,long operatorId) {}
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record ShiftSummary(UUID shiftId,String mode,String shiftState,String openedAt,String closedAt) {}
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record ShiftCursor(String beforeOpenedAt,UUID beforeShiftId) {}
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record ShiftPage(String wireVersion,String state,List<ShiftSummary> items,ShiftCursor nextCursor) {}
    private static final ZoneOffset SHIFT_OFFSET=ZoneOffset.ofHours(9);
    private static String shiftTime(LocalDateTime time) {
        return time==null?null:time.atOffset(SHIFT_OFFSET).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }
    /** PC資格の発見だけ。開設・登録せず、OCRの回や他人のTESTを返さない。 */
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public ShiftPage discover(CurrentActor actor,String state,int limit,String beforeOpenedAt,String beforeShiftId) {
        requireStaff(actor);
        if(!"OPEN".equals(state)&&!"CLOSED".equals(state))throw new FieldProtocolException(400,"INVALID_SCHEMA");
        if(limit<1||limit>50)throw new FieldProtocolException(400,"INVALID_LIMIT");
        if((beforeOpenedAt==null)!=(beforeShiftId==null))throw new FieldProtocolException(400,"INVALID_ID");
        LocalDateTime beforeTime=null;UUID beforeId=null;
        if(beforeOpenedAt!=null) {
            try {
                if(beforeOpenedAt.length()>40||beforeShiftId.length()!=36)throw new IllegalArgumentException();
                var parsed=OffsetDateTime.parse(beforeOpenedAt,DateTimeFormatter.ISO_OFFSET_DATE_TIME);
                beforeId=UUID.fromString(beforeShiftId);beforeTime=parsed.toLocalDateTime();
                if(!SHIFT_OFFSET.equals(parsed.getOffset())||beforeTime.getYear()<1||beforeTime.getYear()>9999
                        ||beforeTime.getNano()%1000!=0||!shiftTime(beforeTime).equals(beforeOpenedAt)
                        ||!beforeId.toString().equals(beforeShiftId))throw new IllegalArgumentException();
            } catch(java.time.DateTimeException|IllegalArgumentException e) {
                throw new FieldProtocolException(400,"INVALID_ID");
            }
        }
        String sql="SELECT id,mode,opened_at,closed_at FROM counter_shifts WHERE purpose='FIELD' "
                +"AND (mode='LIVE' OR (mode='TEST' AND opened_by_operator_id=?)) "
                +("OPEN".equals(state)?"AND closed_at IS NULL ":"AND closed_at IS NOT NULL ");
        List<Object> args=new ArrayList<>();args.add(actor.operatorId());
        if(beforeTime!=null) {sql+="AND (opened_at,id)<(?,?) ";args.add(Timestamp.valueOf(beforeTime));args.add(beforeId);}
        sql+="ORDER BY opened_at DESC,id DESC LIMIT ?";args.add(limit+1);
        List<ShiftSummary> rows=jdbc.query(sql,(rs,n)-> {
            var closed=rs.getTimestamp("closed_at");
            return new ShiftSummary(rs.getObject("id",UUID.class),rs.getString("mode"),closed==null?"OPEN":"CLOSED",
                    shiftTime(rs.getTimestamp("opened_at").toLocalDateTime()),closed==null?null:shiftTime(closed.toLocalDateTime()));
        },args.toArray());
        List<ShiftSummary> items=List.copyOf(rows.subList(0,Math.min(limit,rows.size())));
        ShiftCursor next=null;
        if(rows.size()>limit) {var last=items.getLast();next=new ShiftCursor(last.openedAt(),last.shiftId());}
        return new ShiftPage("field-staff-shifts/1",state,items,next);
    }
    public void requireStaff(CurrentActor actor) {
        if(actor==null || actor.operatorId()==null || !Set.of("ADMIN","OPERATOR").contains(actor.role())) throw new FieldProtocolException(403,"NOT_AUTHORIZED");
        Integer n=jdbc.queryForObject("SELECT count(*) FROM operators WHERE id=? AND active IS DISTINCT FROM FALSE AND role IN ('ADMIN','OPERATOR')",Integer.class,actor.operatorId());
        if(n==null || n!=1) throw new FieldProtocolException(403,"NOT_AUTHORIZED");
    }
    @Transactional
    public Shift open(String mode, CurrentActor actor) {
        requireStaff(actor);credentials.requireConfigured();
        if(!Set.of("LIVE","TEST").contains(mode)) throw new FieldProtocolException(400,"INVALID_SCHEMA");
        // Short serialization for issuance, independent of downstream work/line locks.
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(?)",Object.class,451337101L);
        List<Shift> old=jdbc.query("SELECT id,mode,code,opened_by_operator_id FROM counter_shifts WHERE purpose='FIELD' AND closed_at IS NULL AND mode=? AND (?='LIVE' OR opened_by_operator_id=?)",(rs,n)->new Shift(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getLong(4)),mode,mode,actor.operatorId());
        if(!old.isEmpty()) return old.getFirst();
        for(int i=0;i<20;i++) {
            UUID id=UUID.randomUUID();String code=String.format(Locale.ROOT,"%06d",RANDOM.nextInt(1_000_000));
            if(enrollCodeTaken(code))continue;
            int n=jdbc.update("INSERT INTO counter_shifts(id,purpose,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'FIELD',?,?,?,?,?) ON CONFLICT DO NOTHING",id,mode,code,actor.name(),actor.operatorId(),LocalDateTime.now(JST));
            if(n==1) return new Shift(id,mode,code,actor.operatorId());
        }
        throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");
    }
    /** All FIELD mutation paths lock this row before terminal/work locks. */
    public Shift lockOpen(UUID id) {
        List<Shift> rows=jdbc.query("SELECT id,mode,code,opened_by_operator_id FROM counter_shifts WHERE id=? AND purpose='FIELD' AND closed_at IS NULL FOR UPDATE",(rs,n)->new Shift(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getLong(4)),id);
        if(rows.isEmpty()) throw new FieldProtocolException(401,"NOT_AUTHORIZED");
        return rows.getFirst();
    }
    public void requireScope(Shift shift, CurrentActor actor) {
        requireStaff(actor);
        if("TEST".equals(shift.mode()) && shift.operatorId()!=actor.operatorId()) throw new FieldProtocolException(404,"NOT_AUTHORIZED");
    }
    @Transactional
    public void close(UUID id, CurrentActor actor) {
        requireStaff(actor);
        List<Shift> rows=jdbc.query("SELECT id,mode,code,opened_by_operator_id FROM counter_shifts WHERE id=? AND purpose='FIELD' FOR UPDATE",(rs,n)->new Shift(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getLong(4)),id);
        if(rows.isEmpty()) throw new FieldProtocolException(404,"NOT_AUTHORIZED");requireScope(rows.getFirst(),actor);
        revocations.revoke(id,null,"SHIFT_CLOSED");
        jdbc.update("UPDATE counter_shifts SET closed_at=?,closed_by=? WHERE id=? AND closed_at IS NULL",LocalDateTime.now(JST),actor.name(),id);
    }
    @Scheduled(cron="${app.field.shift-midnight-cron:0 0 0 * * *}",zone="Asia/Tokyo")
    @Transactional
    public void closeAtMidnight() {
        List<UUID> ids=jdbc.queryForList("SELECT id FROM counter_shifts WHERE purpose='FIELD' AND closed_at IS NULL ORDER BY id FOR UPDATE",UUID.class);
        for(UUID id:ids) {
            revocations.revoke(id,null,"MIDNIGHT");
            jdbc.update("UPDATE counter_shifts SET closed_at=?,closed_by=? WHERE id=? AND closed_at IS NULL",LocalDateTime.now(JST),"0時の自動終了",id);
        }
    }
}
