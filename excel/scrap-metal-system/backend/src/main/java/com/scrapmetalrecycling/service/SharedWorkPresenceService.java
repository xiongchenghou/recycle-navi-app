package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;

/**
 * 行の「いま触っている」札（11-09 外場 ② 同時編集・設計稿 v3 §2・A 審済）。
 *
 * <p>🔴 札は <b>shared_work_events に書かず、作業の seq・行の version・fence を動かさない</b>。変えるのは presence_* の列だけで、
 * 確定後に {@link SharedWorkChangeHub} で相手を起こす。借り（lease）と違って書き込みを止めない —— 相手は札を見て
 * 「内場が入力中」と小さく出すだけ。消す・移すの借りは従来どおり {@code /lease}。</p>
 *
 * <p>要求記録（shared_work_requests）にも残さない: enter／renew／leave は何度送っても同じ結果になる（冪等）ので重複判定が要らず、
 * 25 秒ごとの更新で表を太らせない。</p>
 */
@Service
public class SharedWorkPresenceService {
    /** 札の寿命。端末は 25 秒ごとに更新する（借りと同じ間合い）。 */
    public static final long TTL_MS = 60_000;
    private final JdbcTemplate jdbc;
    private final FieldTerminalService terminals;
    private SharedWorkChangeHub changes;

    public SharedWorkPresenceService(JdbcTemplate jdbc, FieldTerminalService terminals) {
        this.jdbc = jdbc;
        this.terminals = terminals;
    }

    @Autowired(required = false)
    void setChangeHub(SharedWorkChangeHub changes) { this.changes = changes; }

    public record PresenceRequest(String deviceKey, String workId, String lineId, String action) {}
    /** {@code mark}: その行の札がいまどうなったか（自分の札が立っている／他人の札が立っている／無い）。 */
    public record PresenceReply(String workId, String lineId, boolean mine, String holderRef, Long expiresAtMs) {}

    @Transactional
    public PresenceReply field(String credential, PresenceRequest r) {
        var p = terminals.lockVerified(credential).principal();
        FieldBusinessCodec.require(r != null && p.deviceKey().equals(r.deviceKey()), 403, "NOT_AUTHORIZED");
        return mark(p, r);
    }

    @Transactional
    public PresenceReply staff(CurrentActor actor, PresenceRequest r) {
        FieldBusinessCodec.require(r != null && r.deviceKey() != null, 400, "INVALID_SCHEMA");
        return mark(terminals.lockStaff(actor, r.deviceKey()), r);
    }

    PresenceReply mark(SharedWorkPrincipal p, PresenceRequest r) {
        FieldBusinessCodec.require(r.workId() != null && r.lineId() != null && Set.of("enter", "renew", "leave").contains(r.action()), 400, "INVALID_SCHEMA");
        UUID work;
        try { work = UUID.fromString(r.workId()); } catch (IllegalArgumentException e) { throw new FieldProtocolException(400, "INVALID_SCHEMA"); }
        // 自分の班次の作業だけ（他人の作業 id を当てても在否を漏らさない）
        FieldBusinessCodec.require(!jdbc.queryForList("SELECT 1 FROM shared_works WHERE id=? AND scope_shift_id=? AND lifecycle='open'", work, p.shiftId()).isEmpty(), 404, "NOT_AUTHORIZED");
        var rows = jdbc.queryForList("SELECT presence_actor_kind,presence_actor_id_text,presence_device_key,presence_holder_ref,presence_expires_at_ms,deleted_seq FROM shared_work_lines WHERE work_id=? AND line_id=? FOR UPDATE", work, r.lineId());
        FieldBusinessCodec.require(!rows.isEmpty() && rows.getFirst().get("deleted_seq") == null, 409, "TARGET_NOT_FOUND");
        var l = rows.getFirst();
        long now = System.currentTimeMillis();
        boolean live = l.get("presence_expires_at_ms") != null && ((Number) l.get("presence_expires_at_ms")).longValue() > now;
        boolean mine = live && p.kind().equals(l.get("presence_actor_kind")) && p.id().equals(l.get("presence_actor_id_text")) && p.deviceKey().equals(l.get("presence_device_key"));
        String ref = "STAFF".equals(p.kind()) ? "PC" : "現場";
        if ("leave".equals(r.action())) {
            if (mine) update(work, r.lineId(), null, null, null, null, null);
            return mine ? new PresenceReply(r.workId(), r.lineId(), false, null, null) : reply(r, l, live);
        }
        // enter: 後から入った方が札を取る（書き込みは止めないので取り合いにしない）。
        // renew: 自分の札（または切れた札）だけを延ばす —— 相手が後から入った行を 25 秒ごとの更新で奪い返さない。
        if ("renew".equals(r.action()) && live && !mine) return reply(r, l, true);
        long expires = now + TTL_MS;
        update(work, r.lineId(), p.kind(), p.id(), p.deviceKey(), ref, expires);
        return new PresenceReply(r.workId(), r.lineId(), true, ref, expires);
    }

    private PresenceReply reply(PresenceRequest r, Map<String, Object> l, boolean live) {
        return new PresenceReply(r.workId(), r.lineId(), false, live ? (String) l.get("presence_holder_ref") : null, live ? ((Number) l.get("presence_expires_at_ms")).longValue() : null);
    }

    private void update(UUID work, String line, String kind, String id, String device, String ref, Long expires) {
        // updated_at_ms も version も触らない（札は行の中身の変化ではない）
        jdbc.update("UPDATE shared_work_lines SET presence_actor_kind=?,presence_actor_id_text=?,presence_device_key=?,presence_holder_ref=?,presence_expires_at_ms=? WHERE work_id=? AND line_id=?", kind, id, device, ref, expires, work, line);
        if (changes != null) changes.afterCommit(work);
    }
}
