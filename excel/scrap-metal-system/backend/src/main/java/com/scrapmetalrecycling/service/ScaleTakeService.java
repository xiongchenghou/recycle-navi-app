package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 「↓」の取り入れ（方案 §4.4）。判定は {@link ScaleTakeRules}、ここは関門と記録だけ。
 *
 * <p>順序: 判定 → メモリの関門（{@link ScaleReadingHub#markTaken}・PC と DT3 が同時に押しても片方だけ）
 * → {@code scale_takes} へ 1 行（起動の印＋番号の一意索引が二重の止め）。DB に書けなければ関門を戻す。</p>
 *
 * <p>伝票・{@code shared_work_readings} には書かない —— 返す値（切り下げ後）を画面が行へ入れる。
 * どの伝票のどの行・欄へ入れたかは画面が {@link Target} で知らせ、この表にだけ残す。</p>
 */
@Service
public class ScaleTakeService {
    public enum Channel { PC, FIELD }

    /**
     * 取り入れ方（大秤データ活用 第 1・2 条・大王 2026-11-10 問答卡）。{@code scale_takes.take_mode} にそのまま残す。
     * STABLE＝今までどおり（安定・2 秒以内）／JUST_LEFT＝車が降りた後に直前の安定値を／UNSTABLE＝揺れている間に一番長く出ていた値を。
     * 🔴 後の 2 つを STABLE と書かない —— 記録はどう取ったかを偽らない。
     */
    public enum Mode { STABLE, JUST_LEFT, UNSTABLE }

    /**
     * {@code value} は OK のときだけ。{@code seq} は判定に使った読数の番号。
     * {@code takeId} は OK のとき書いた scale_takes.id —— 画面が伝票明細へ「この格は秤から」と持たせる（大秤データ活用 第 3 条〔仮番〕）
     */
    public record TakeResult(boolean ok, String code, BigDecimal value, Long seq, Long takeId) {
        public TakeResult(boolean ok, String code, BigDecimal value, Long seq) {
            this(ok, code, value, seq, null);
        }
    }

    /**
     * {@code ok}＝「未反映」の印を付けた。{@code released}＝同じ読数をもう一度取れるようにした
     * （番号が進んでいれば印だけ付けて false —— 新しい読数はもともと取れる）
     */
    public record DiscardResult(boolean ok, boolean released) {}

    /**
     * 画面がその値をどこへ入れるか（記録だけ・判定には使わない）。出所の印は伝票明細に列を持たず、
     * 手打ちで上書きされたかはこの記録と明細を突き合わせて見る（2.5 10-24）。
     * {@code ref} は開単タブの id（頁を閉じると消える）、{@code slipId} は伝票が既に在るときだけ（固定の番号）。
     * {@code row} は取り入れたその時の画面の何行目（後で行がずれても直さない）。
     * 🔴 形の崩れた値は<b>その項目だけ空にして取り入れは通す</b> —— 記録の欠けで営業を止めない。
     */
    public record Target(String ref, Long slipId, Integer row, String field) {
        public static final Target NONE = new Target(null, null, null, null);
        static final java.util.Set<String> FIELDS = java.util.Set.of("gross", "tare");

        public static Target of(String ref, Long slipId, Integer row, String field) {
            String r = ref == null || ref.isBlank() || ref.length() > 64 ? null : ref.strip();
            Long id = slipId == null || slipId <= 0 ? null : slipId;
            Integer n = row == null || row < 0 || row > 99 ? null : row;
            String f = field != null && FIELDS.contains(field) ? field : null;
            return new Target(r, id, n, f);
        }
    }

    private final ScaleReadingHub hub;
    private final ScaleSettingsService settings;
    private final JdbcTemplate jdbc;

    public ScaleTakeService(ScaleReadingHub hub, ScaleSettingsService settings, JdbcTemplate jdbc) {
        this.hub = hub;
        this.settings = settings;
        this.jdbc = jdbc;
    }

    public TakeResult take(String source, long expectedSeq, Channel channel, String actor) {
        return take(source, expectedSeq, channel, actor, Target.NONE);
    }

    public TakeResult take(String source, long expectedSeq, Channel channel, String actor, Target target) {
        Target t = target == null ? Target.NONE : Target.of(target.ref(), target.slipId(), target.row(), target.field());
        ScaleReadingHub.requireSource(source);
        ScaleReadingHub.Reading r = hub.current(source);
        ScaleSettingsService.Settings s = settings.get();
        BigDecimal step = s.step(source);
        ScaleTakeRules.Verdict v = ScaleTakeRules.judge(s.enabled(source), step, r, expectedSeq, hub.now());
        if (!v.ok()) return new TakeResult(false, v.code().name(), null, r == null ? null : r.seq());
        boolean on = s.enabled(source);
        ScaleReadingHub.Reading claimed = hub.claim(source, expectedSeq,
                cur -> ScaleTakeRules.judge(on, step, cur, expectedSeq, hub.now()).ok());
        if (claimed == null) {
            // 判定の後に動いた（不安定・番号が進んだ・途切れた・もう取られた）—— 今の姿でもう一度理由を出す
            ScaleReadingHub.Reading now = hub.current(source);
            ScaleTakeRules.Verdict again = ScaleTakeRules.judge(on, step, now, expectedSeq, hub.now());
            String code = again.ok() ? ScaleTakeRules.Code.TAKEN.name() : again.code().name();
            return new TakeResult(false, code, null, now == null ? null : now.seq());
        }
        r = claimed;
        v = ScaleTakeRules.judge(on, step, claimed, expectedSeq, hub.now());
        Long takeId;
        try {
            takeId = jdbc.queryForObject("INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, "
                            + "small_enabled_at, truck_enabled_at, unit, channel, taken_by, taken_at, target_ref, target_slip_id, target_row, target_field) "
                            + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'kg', ?, ?, ?, ?, ?, ?, ?) RETURNING id", Long.class,
                    source, hub.bootId(), expectedSeq, r.value(), v.takenValue(), step,
                    s.smallEnabled(), s.truckEnabled(), channel.name(),
                    actorName(actor),
                    LocalDateTime.now(JstBusinessDate.ZONE), t.ref(), t.slipId(), t.row(), t.field());
        } catch (DuplicateKeyException e) {
            return new TakeResult(false, ScaleTakeRules.Code.TAKEN.name(), null, expectedSeq);
        } catch (RuntimeException e) {
            hub.unmarkTaken(source, expectedSeq);
            throw e;
        }
        return new TakeResult(true, ScaleTakeRules.Code.OK.name(), v.takenValue(), expectedSeq, takeId);
    }

    /**
     * 直前の安定値（{@link Mode#JUST_LEFT}）・揺れの値（{@link Mode#UNSTABLE}）の取り入れ。大秤だけ。
     * 安定の判定（裁定 215・{@link ScaleTakeRules}）は触らない別の道 —— 2 秒を 60 秒へ緩めたのではない。
     *
     * @param expectedSeq   JUST_LEFT: 画面が見て押した直前の値の番号
     * @param expectedValue UNSTABLE: 画面が見て押した「一番長く出ていた値」。入る数はサーバが数え直した値で、違えば断る
     */
    public TakeResult takeRecent(Mode mode, Long expectedSeq, BigDecimal expectedValue, Channel channel, String actor, Target target) {
        if (mode != Mode.JUST_LEFT && mode != Mode.UNSTABLE) throw new IllegalArgumentException("mode");
        final String source = "truck";
        Target t = target == null ? Target.NONE : Target.of(target.ref(), target.slipId(), target.row(), target.field());
        ScaleSettingsService.Settings s = settings.get();
        BigDecimal step = s.step(source);
        ScaleReadingHub.Reading cur = hub.current(source);
        Long curSeq = cur == null ? null : cur.seq();
        if (!s.enabled(source)) return new TakeResult(false, ScaleTakeRules.Code.DISABLED.name(), null, curSeq);
        if (step == null || step.signum() <= 0) return new TakeResult(false, ScaleTakeRules.Code.STEP_UNSET.name(), null, curSeq);
        if (mode == Mode.JUST_LEFT && expectedSeq == null) throw new IllegalArgumentException("seq");
        ScaleReadingHub.RecentClaim c = mode == Mode.JUST_LEFT
                ? hub.claimJustLeft(source, expectedSeq) : hub.claimSwing(source, expectedValue);
        if (!c.ok()) return new TakeResult(false, c.code().name(), null, c.seq());
        BigDecimal taken = ScaleTakeRules.floorToStep(c.value(), step);
        Long takeId;
        try {
            takeId = jdbc.queryForObject("INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, "
                            + "small_enabled_at, truck_enabled_at, unit, channel, taken_by, taken_at, target_ref, target_slip_id, target_row, target_field, take_mode) "
                            + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'kg', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id", Long.class,
                    source, hub.bootId(), c.seq(), c.value(), taken, step,
                    s.smallEnabled(), s.truckEnabled(), channel.name(), actorName(actor),
                    LocalDateTime.now(JstBusinessDate.ZONE), t.ref(), t.slipId(), t.row(), t.field(), mode.name());
        } catch (DuplicateKeyException e) {
            return new TakeResult(false, ScaleTakeRules.Code.TAKEN.name(), null, c.seq());
        } catch (RuntimeException e) {
            hub.unmarkTaken(source, c.seq());
            throw e;
        }
        return new TakeResult(true, ScaleTakeRules.Code.OK.name(), taken, c.seq(), takeId);
    }

    /**
     * 画面が取り入れた値を捨てた（返事を待つ間に行・欄が変わった）。行は消さず「未反映」の印を付け、
     * その読数がまだ今の読数なら関門を戻して取り直せるようにする（2.5 10-24）。
     *
     * <p>付けられるのは<b>今回の起動の・同じ口（PC／外場）・同じ人が取った・まだ印の無い行</b>だけ。
     * 他人の取り入れや前の起動の行には触らない（返すのは ok=false だけ）。開関が閉じていても印は付ける（記録の訂正）。
     * DB を先に直してから関門を戻す —— 逆だと戻した瞬間に取り直した行が一意索引に当たる。</p>
     */
    public DiscardResult discard(String source, long seq, Channel channel, String actor) {
        ScaleReadingHub.requireSource(source);
        String by = actorName(actor);
        int n = jdbc.update("UPDATE scale_takes SET discarded_at = ?, discarded_by = ? "
                        + "WHERE source = ? AND boot_id = ? AND reading_seq = ? AND channel = ? AND taken_by = ? AND discarded_at IS NULL",
                LocalDateTime.now(JstBusinessDate.ZONE), by, source, hub.bootId(), seq, channel.name(), by);
        if (n == 0) return new DiscardResult(false, false);
        return new DiscardResult(true, hub.unmarkTaken(source, seq));
    }

    /**
     * 伝票を初めて保存した。その 1 枚のために取り入れた行へ伝票の番号を書く（裁定 229〔仮番〕）。
     * 保存の後に取り入れた行は最初から番号を持つので、ここで埋めるのは保存前の分だけ。
     * 捨てた行・既に番号のある行には触らない。{@code targetRef} は伝票 1 枚ごとの印（標签をリセットすると変わる）。
     */
    public int linkSlip(String targetRef, long slipId) {
        return jdbc.update("UPDATE scale_takes SET target_slip_id = ? "
                        + "WHERE target_ref = ? AND target_slip_id IS NULL AND discarded_at IS NULL AND channel = 'PC'",
                slipId, targetRef);
    }

    /** 履歴から入れた行の起動の印。{@code reading_seq} には scale_history_events の番号を入れる */
    public static final String HISTORY_BOOT = "hist";

    /**
     * 大秤履歴の「ここに入れる」（裁定 229〔仮番〕）。人が押した 1 件を、今の格へ入れた記録として残す。
     * 一意索引（source, boot_id, reading_seq）が同じ読数の 2 行入れを止める（裁定 215）。
     * 止まらなかった値・もう取り入れられた値は入れない。
     */
    public TakeResult takeFromHistory(long eventId, String actor, Target target) {
        Target t = target == null ? Target.NONE : Target.of(target.ref(), target.slipId(), target.row(), target.field());
        ScaleSettingsService.Settings s = settings.get();
        BigDecimal step = s.step("truck");
        if (!s.enabled("truck")) return new TakeResult(false, ScaleTakeRules.Code.DISABLED.name(), null, eventId);
        if (step == null) return new TakeResult(false, ScaleTakeRules.Code.STEP_UNSET.name(), null, eventId);
        // 使用済みは「同じ読数の番号」でも見る —— 「直前」は降りてから 60 秒まで取れるので、時刻の窓（±10 秒）だけでは漏れる（#1586 Codex P2）
        var rows = jdbc.query("SELECT e.value, e.kind, EXISTS (SELECT 1 FROM scale_takes st WHERE st.source = e.source "
                        + "AND st.raw_value = e.value AND st.discarded_at IS NULL "
                        + "AND ((st.boot_id = ? AND st.reading_seq = e.id) OR (st.boot_id = e.boot_id AND st.reading_seq = e.reading_seq) "
                        + "OR (st.boot_id <> ? AND st.take_mode <> 'UNSTABLE' AND st.taken_at >= e.started_at - INTERVAL '10 seconds' "
                        + "AND st.taken_at <= COALESCE(e.ended_at, e.started_at + INTERVAL '1 day') + INTERVAL '10 seconds'))) AS used, "
                        + "e.boot_id, e.reading_seq "
                        + "FROM scale_history_events e WHERE e.id = ? AND e.source = 'truck'",
                (rs, i) -> new Object[]{rs.getBigDecimal(1), rs.getString(2), rs.getBoolean(3), rs.getString(4),
                        rs.getObject(5) == null ? null : rs.getLong(5)}, HISTORY_BOOT, HISTORY_BOOT, eventId);
        if (rows.isEmpty()) return new TakeResult(false, ScaleTakeRules.Code.NO_READING.name(), null, eventId);
        BigDecimal value = (BigDecimal) rows.get(0)[0];
        if (!"STABLE".equals(rows.get(0)[1])) return new TakeResult(false, ScaleTakeRules.Code.UNSTABLE.name(), null, eventId);
        if ((Boolean) rows.get(0)[2]) return new TakeResult(false, ScaleTakeRules.Code.TAKEN.name(), null, eventId);
        if (value.signum() <= 0) return new TakeResult(false, ScaleTakeRules.Code.NEGATIVE.name(), null, eventId);
        BigDecimal taken = ScaleTakeRules.floorToStep(value, step);
        Long takeId;
        try {
            takeId = jdbc.queryForObject("INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, "
                            + "small_enabled_at, truck_enabled_at, unit, channel, taken_by, taken_at, target_ref, target_slip_id, target_row, target_field) "
                            + "VALUES ('truck', ?, ?, ?, ?, ?, ?, ?, 'kg', ?, ?, ?, ?, ?, ?, ?) RETURNING id", Long.class,
                    HISTORY_BOOT, eventId, value, taken, step, s.smallEnabled(), s.truckEnabled(), Channel.PC.name(),
                    actorName(actor), LocalDateTime.now(JstBusinessDate.ZONE), t.ref(), t.slipId(), t.row(), t.field());
        } catch (DuplicateKeyException e) {
            return new TakeResult(false, ScaleTakeRules.Code.TAKEN.name(), null, eventId);
        }
        Long liveSeq = liveSeqOf(rows.get(0));
        if (liveSeq != null) hub.markTakenFromHistory("truck", liveSeq);
        return new TakeResult(true, ScaleTakeRules.Code.OK.name(), taken, eventId, takeId);
    }

    /** 「元に戻す」。入れた本人の行だけ。行は消さず「未反映」の印を付ける */
    public boolean undoFromHistory(long eventId, String actor) {
        String by = actorName(actor);
        boolean undone = jdbc.update("UPDATE scale_takes SET discarded_at = ?, discarded_by = ? "
                        + "WHERE source = 'truck' AND boot_id = ? AND reading_seq = ? AND channel = 'PC' AND taken_by = ? AND discarded_at IS NULL",
                LocalDateTime.now(JstBusinessDate.ZONE), by, HISTORY_BOOT, eventId, by) > 0;
        if (undone) {
            var rows = jdbc.query("SELECT NULL, NULL, NULL, boot_id, reading_seq FROM scale_history_events WHERE id = ?",
                    (rs, i) -> new Object[]{null, null, null, rs.getString(4), rs.getObject(5) == null ? null : rs.getLong(5)}, eventId);
            Long liveSeq = rows.isEmpty() ? null : liveSeqOf(rows.get(0));
            if (liveSeq != null) hub.unmarkTaken("truck", liveSeq);
        }
        return undone;
    }

    /** 履歴の行が今の起動の読数なら、その番号（前の起動・記録機から後で届いた行は null） */
    private Long liveSeqOf(Object[] row) {
        return hub.bootId().equals(row[3]) ? (Long) row[4] : null;
    }

    private static String actorName(String actor) {
        return actor == null || actor.isBlank() ? "?" : (actor.length() <= 64 ? actor : actor.substring(0, 64));
    }
}
