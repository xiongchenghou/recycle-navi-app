package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.PublicationHeadState;
import com.scrapmetalrecycling.dto.RevisionReservation;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * revision の 2 段階予約と、正式 publication の single-flight ヘッド。
 *
 * <h2>なぜ JdbcTemplate で書くのか</h2>
 * <p>ここで守りたいものは<b>ほぼ全部が SQL の性質</b>（どの行を、どの順で、どの事務で
 * ロックするか）。MyBatis-Plus の Wrapper で書くと {@code FOR UPDATE} や
 * 事務の切れ目が見えなくなり、レビューで「本当にロックしているか」を確かめられない。
 * 明示的な SQL を並べたほうが、この 1 ファイルだけ読めば正しさを検証できる。</p>
 *
 * <h2>2 段階である理由（契約 PPS-DEC-007）</h2>
 * <ol>
 *   <li><b>第 1 段（このクラスの {@code reserve}）</b>: 独立した短い事務で counter を
 *       行ロックし、番号を確定して {@code RESERVED} を <b>COMMIT する</b>。</li>
 *   <li><b>第 2 段（呼び出し側の主事務）</b>: publication・凍結 18 項・Outbox・
 *       preview の消費を原子的に書き、reservation を {@code CONSUMED} にする。</li>
 * </ol>
 * <p>主事務が落ちても第 1 段は既に COMMIT 済みなので<b>番号は戻らない</b>。
 * 残った {@code RESERVED} は reconciler が {@code ABANDONED} にして理由を残す。
 * 「同じ事務でロールバックした番号を欠番と称する」ことは、この構造では起こり得ない。</p>
 */
@Service
@Slf4j
public class PublicationRevisionService {

    private final JdbcTemplate jdbc;
    /**
     * 独立事務。<b>@Transactional(REQUIRES_NEW) の自己呼び出しは代理を通らない</b>ため
     * （Codex 復審 P1-02）、事務の境界を注釈に任せず明示的に張る。
     */
    private final TransactionTemplate requiresNew;

    public PublicationRevisionService(JdbcTemplate jdbc, PlatformTransactionManager txManager) {
        this.jdbc = jdbc;
        this.requiresNew = new TransactionTemplate(txManager);
        this.requiresNew.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    private static final RowMapper<RevisionReservation> RESERVATION = (rs, i) -> new RevisionReservation(
            rs.getString("id"),
            rs.getLong("revision"),
            rs.getString("status"),
            rs.getString("command_id"),
            rs.getString("preview_id"),
            rs.getString("candidate_id"),
            rs.getLong("base_revision"),
            rs.getString("base_checksum"),
            rs.getLong("publisher_epoch"),
            (Long) rs.getObject("actor_operator_id"),
            rs.getString("actor_login_code"),
            rs.getString("publication_id"),
            rs.getString("abandon_reason"),
            rs.getObject("reserved_at", OffsetDateTime.class),
            rs.getObject("resolved_at", OffsetDateTime.class));

    // ========== single-flight ヘッド ==========

    /** ロックせずに今の状態を見る（候補や差異の<b>読み取り</b>表示用） */
    @Transactional(readOnly = true)
    public PublicationHeadState peekHead() {
        return jdbc.queryForObject(
                "SELECT current_event_id, current_status, current_revision FROM publication_head WHERE id = 1",
                (rs, i) -> new PublicationHeadState(
                        rs.getString("current_event_id"),
                        rs.getString("current_status"),
                        (Long) rs.getObject("current_revision")));
    }

    /**
     * ヘッドを行ロックして読む。<b>提出可能な previewId の発行と confirm は必ずこれを通る。</b>
     * 呼び出し側の事務が終わるまでロックは保持される。
     */
    public PublicationHeadState lockHead() {
        return jdbc.queryForObject(
                "SELECT current_event_id, current_status, current_revision "
                        + "FROM publication_head WHERE id = 1 FOR UPDATE",
                (rs, i) -> new PublicationHeadState(
                        rs.getString("current_event_id"),
                        rs.getString("current_status"),
                        (Long) rs.getObject("current_revision")));
    }

    public void updateHead(String eventId, String status, Long revision) {
        jdbc.update("UPDATE publication_head SET current_event_id = ?::uuid, current_status = ?, "
                + "current_revision = ?, updated_at = now() WHERE id = 1", eventId, status, revision);
    }

    // ========== 第 1 段: 独立短事務での予約 ==========

    /**
     * revision を払い出して {@code RESERVED} を確定させる。
     *
     * <p>{@code REQUIRES_NEW} なので<b>呼び出し側の事務とは別に COMMIT される</b>。
     * これが 2 段階予約の肝で、主事務が落ちても番号が戻らないことを保証する。</p>
     *
     * <p>先に {@code commandId} で既存を引く。同じ命令の再送で 2 本目の番号を出さない
     * （表側にも {@code command_id} の UNIQUE があるので、競合しても DB が最後の砦になる）。</p>
     *
     * @throws IllegalStateException ヘッドが未終結の事象で塞がっているとき
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public RevisionReservation reserve(String commandId,
                                       String previewId,
                                       String candidateId,
                                       long baseRevision,
                                       String baseChecksum,
                                       long publisherEpoch,
                                       CurrentActor actor) {
        Optional<RevisionReservation> existing = findByCommandId(commandId);
        if (existing.isPresent()) {
            RevisionReservation r = existing.get();
            // 束縛が違う命令で同じ commandId を使うのは事故か攻撃。番号は出さない
            if (!r.previewId().equals(previewId) || !r.candidateId().equals(candidateId)) {
                throw new IllegalStateException(
                        "同じ commandId が別の preview/candidate に使われている（commandId=" + commandId + "）");
            }
            return r;
        }

        PublicationHeadState head = lockHead();
        if (head.isBusy()) {
            throw new PublicationBusyException(head);
        }

        // counter を行ロックしてから採番（並行 confirm があってもここで直列化される）
        Long last = jdbc.queryForObject(
                "SELECT last_revision FROM publication_revision_counter WHERE id = 1 FOR UPDATE", Long.class);
        long revision = (last == null ? 0L : last) + 1;
        if (revision <= baseRevision) {
            // 官网の base に追いついていない = カウンタが巻き戻っている。跳ばして必ず base より上にする
            revision = baseRevision + 1;
        }
        jdbc.update("UPDATE publication_revision_counter SET last_revision = ? WHERE id = 1", revision);

        String id = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO publication_revision_reservations "
                        + "(id, revision, status, command_id, preview_id, candidate_id, base_revision, "
                        + " base_checksum, publisher_epoch, actor_operator_id, actor_login_code, actor_name, actor_role) "
                        + "VALUES (?::uuid, ?, 'RESERVED', ?, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?)",
                id, revision, commandId, previewId, candidateId, baseRevision, baseChecksum, publisherEpoch,
                actor.operatorId(), actor.loginCode(), actor.name(), actor.role());

        updateHead(null, RevisionReservation.RESERVED, revision);

        log.info("revision を予約した: revision={} commandId={} actor={}", revision, commandId, actor.loginCode());
        return findById(id).orElseThrow();
    }

    // ========== 第 2 段の結末 ==========

    /** 主事務が成功したとき。呼び出し側の事務に参加する（原子性の一部） */
    public void markConsumed(String reservationId, String publicationId) {
        int updated = jdbc.update(
                "UPDATE publication_revision_reservations "
                        + "SET status = 'CONSUMED', publication_id = ?::uuid, resolved_at = now() "
                        + "WHERE id = ?::uuid AND status = 'RESERVED'",
                publicationId, reservationId);
        if (updated != 1) {
            throw new IllegalStateException(
                    "予約が RESERVED ではない（二重消費か、既に対帳で終結している）: " + reservationId);
        }
    }

    /**
     * 主事務が失敗した／crash で取り残された予約を終結させる。
     *
     * <p><b>理由は必須。</b> 欠番が残る以上、後から誰も説明できない番号を作らない。</p>
     *
     * <h2>ここが原子でなければならない理由（Codex 復審 P1-02）</h2>
     * <p>以前は 2 つの UPDATE を投げっぱなしにしていて、次の 2 つが壊れていた。</p>
     * <ol>
     *   <li><b>自己呼び出しで事務が張られない</b> —— {@code reconcileStaleReservations} から
     *       同一 Bean 内で呼ぶと {@code @Transactional(REQUIRES_NEW)} の代理を通らないので、
     *       予約 UPDATE とヘッド UPDATE が別々に確定しうる。間で落ちれば
     *       <b>予約は ABANDONED、ヘッドは RESERVED のまま</b>になり、
     *       次の巡回は「RESERVED な予約」しか探さないので<b>永久に自己修復しない</b>。</li>
     *   <li><b>ヘッドの解放が予約に紐づいていない</b> —— 条件が
     *       {@code current_status = 'RESERVED'} だけだったので、
     *       遅れて動き出した古い reconciler が<b>別の（新しい）予約が取ったヘッドを
     *       解放できた</b>。single-flight の意味が消える。</li>
     * </ol>
     *
     * <p>対処は 3 つ。① 明示的な独立事務で 2 つの UPDATE を束ねる。
     * ② 予約 UPDATE の行数が 1 でなければ<b>ヘッドに触らない</b>。
     * ③ ヘッドの解放条件に<b>その予約の revision</b> を入れる。</p>
     */
    public void markAbandoned(String reservationId, String reason) {
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("放棄の理由は必須（説明できない欠番を残さない）");
        }
        requiresNew.executeWithoutResult(status -> abandonAtomically(reservationId, reason));
    }

    private void abandonAtomically(String reservationId, String reason) {
        // 予約の行を先にロックする（同じ予約に 2 つの reconciler が来ても直列化される）
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT revision, status FROM publication_revision_reservations "
                        + "WHERE id = ?::uuid FOR UPDATE", reservationId);
        if (rows.isEmpty()) {
            throw new IllegalStateException("予約が存在しない: " + reservationId);
        }
        long revision = ((Number) rows.get(0).get("revision")).longValue();
        String currentStatus = (String) rows.get(0).get("status");

        int updated = jdbc.update("UPDATE publication_revision_reservations "
                        + "SET status = 'ABANDONED', abandon_reason = ?, resolved_at = now() "
                        + "WHERE id = ?::uuid AND status = 'RESERVED'",
                reason, reservationId);

        if (updated != 1) {
            // 既に誰かが終結させている。
            // CONSUMED を放棄扱いにしてヘッドを解放するのは<b>絶対にやらない</b>
            // —— 成功した発布のヘッドを奪うことになる。
            if (RevisionReservation.CONSUMED.equals(currentStatus)) {
                log.debug("既に CONSUMED の予約なので何もしない: reservation={} revision={}",
                        reservationId, revision);
                return;
            }
            // ABANDONED 済み。ただし「予約は ABANDONED / ヘッドは RESERVED」で
            // 取り残されている可能性があるので、<b>その revision に限って</b>ヘッドを癒やす。
            int healed = releaseHeadFor(revision);
            if (healed > 0) {
                log.warn("予約は終結済みだがヘッドが取り残されていたので解放した: revision={}", revision);
            }
            return;
        }

        releaseHeadFor(revision);
    }

    /**
     * <b>その revision で塞がっているときだけ</b>ヘッドを解放する。
     *
     * @return 解放した行数（0 = 既に別の予約が取っている／既に解放済み）
     */
    private int releaseHeadFor(long revision) {
        return jdbc.update("UPDATE publication_head SET current_status = 'ABANDONED', updated_at = now() "
                + "WHERE id = 1 AND current_status = 'RESERVED' AND current_revision = ?", revision);
    }

    /**
     * crash で取り残された {@code RESERVED} を対帳する。
     * 時間で切るだけ —— 「まだ主事務が走っているかもしれない」を人が判断できるよう、
     * 既定は十分長く取る（呼び出し側が指定する）。
     */
    @Transactional
    public List<RevisionReservation> findStaleReservations(OffsetDateTime olderThan) {
        return jdbc.query("SELECT * FROM publication_revision_reservations "
                        + "WHERE status = 'RESERVED' AND reserved_at < ? ORDER BY revision",
                RESERVATION, olderThan);
    }

    /**
     * crash reconciler の本体（Codex 審査 #9）。
     *
     * <p>第 1 段（RESERVED の COMMIT）と第 2 段（主事務）の間でプロセスが落ちると、
     * RESERVED が残ったまま<b>ヘッドも RESERVED で塞がる</b> —— 放置すると
     * 以後のプレビューと確認が永遠に busy で弾かれる。時間で切って ABANDONED にし、
     * 理由を残す（説明できない欠番を作らない）。ヘッドの解放は
     * {@link #markAbandoned} が行う。</p>
     *
     * @return 終結させた予約の数
     */
    public int reconcileStaleReservations(java.time.Duration olderThan) {
        List<RevisionReservation> stale = findStaleReservations(OffsetDateTime.now().minus(olderThan));
        for (RevisionReservation r : stale) {
            markAbandoned(r.id(), "crash reconciler: RESERVED のまま " + olderThan.toMinutes()
                    + " 分を超えた（主事務が完結しないままプロセスが落ちたと判断）。"
                    + "revision " + r.revision() + " は監査可能な欠番になる");
            log.warn("取り残された予約を終結: reservation={} revision={} commandId={}",
                    r.id(), r.revision(), r.commandId());
        }
        // 予約は終結しているのにヘッドだけ RESERVED で残っている状態も癒やす（復審 P1-02）。
        // RESERVED な予約だけを探していると、まさにこの状態を<b>永久に見つけられない</b>。
        stale = new java.util.ArrayList<>(stale);
        int healed = requiresNew.execute(status -> healOrphanHead());
        if (healed > 0) {
            log.warn("予約と対応しないヘッドの RESERVED を解放した: {} 件", healed);
        }
        return stale.size() + healed;
    }

    /**
     * ヘッドが {@code RESERVED} なのに、その revision の予約が既に終結している場合に解放する。
     *
     * <p>予約が {@code CONSUMED} のときは触らない —— 発布が成立しており、
     * ヘッドは正しい経路で次の状態へ進むべきもの。</p>
     */
    private int healOrphanHead() {
        List<Map<String, Object>> head = jdbc.queryForList(
                "SELECT current_revision, current_status FROM publication_head WHERE id = 1 FOR UPDATE");
        if (head.isEmpty() || !RevisionReservation.RESERVED.equals(head.get(0).get("current_status"))) {
            return 0;
        }
        Object rev = head.get(0).get("current_revision");
        if (rev == null) {
            return 0;
        }
        long revision = ((Number) rev).longValue();
        List<Map<String, Object>> res = jdbc.queryForList(
                "SELECT status FROM publication_revision_reservations WHERE revision = ?", revision);
        if (res.isEmpty()) {
            return 0;   // 予約そのものが無い —— 手で触られた可能性。人に見せる（自動では触らない）
        }
        String status = (String) res.get(0).get("status");
        if (!"ABANDONED".equals(status)) {
            return 0;
        }
        return releaseHeadFor(revision);
    }

    // ========== 参照 ==========

    @Transactional(readOnly = true)
    public Optional<RevisionReservation> findByCommandId(String commandId) {
        try {
            return Optional.ofNullable(jdbc.queryForObject(
                    "SELECT * FROM publication_revision_reservations WHERE command_id = ?",
                    RESERVATION, commandId));
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    @Transactional(readOnly = true)
    public Optional<RevisionReservation> findById(String id) {
        try {
            return Optional.ofNullable(jdbc.queryForObject(
                    "SELECT * FROM publication_revision_reservations WHERE id = ?::uuid",
                    RESERVATION, id));
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    /** 監査可能な欠番。使われた番号のうち publication にならなかったもの */
    @Transactional(readOnly = true)
    public List<RevisionReservation> findAuditGaps() {
        return jdbc.query("SELECT * FROM publication_revision_reservations "
                + "WHERE status = 'ABANDONED' ORDER BY revision", RESERVATION);
    }

    /** ヘッドが塞がっているときに返す。契約は「busy と現在の event/status を返せ」と定めている */
    public static class PublicationBusyException extends RuntimeException {
        private final transient PublicationHeadState head;

        public PublicationBusyException(PublicationHeadState head) {
            super("未終結の公開事象があるため、新しい提出可能プレビューと確認は受け付けられません"
                    + "（現在: event=" + head.currentEventId() + " status=" + head.currentStatus() + "）");
            this.head = head;
        }

        public PublicationHeadState head() {
            return head;
        }
    }
}
