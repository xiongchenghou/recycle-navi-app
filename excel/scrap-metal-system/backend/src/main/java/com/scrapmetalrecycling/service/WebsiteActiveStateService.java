package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.WebsiteActiveState;
import com.scrapmetalrecycling.util.CatalogWireBuilder;
import com.scrapmetalrecycling.util.Sha256;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * 官网 active-state の観測値を読む。
 *
 * <h2>C1 の時点で外へは出さない</h2>
 * <p>publisher は既定で無効なので、ここは<b>持続化された最後の観測</b>を読むだけ。
 * 観測が無ければ「基線が分からない」ので正式 publication は止まる —— これは
 * 契約どおりの fail-closed であって、暫定実装ではない。</p>
 *
 * <h2>bootstrap は実装しない（契約 §5.1 / PPS-DEC-013）</h2>
 * <p>{@code publicationReady=false} のとき、订单系统がやってよいのは
 * <b>「bootstrap 依存を表示して止まる」</b>だけ。
 * {@code baseRevision=0} や null checksum で代用してはいけないし、
 * 官网の bootstrap を呼ぶことも真似ることもしない。</p>
 */
@Service
@Slf4j
public class WebsiteActiveStateService {

    private final JdbcTemplate jdbc;

    public WebsiteActiveStateService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // ========== 発行と持久化（Codex 審査 #4） ==========

    /**
     * active-state 問い合わせを Outbox に積む。<b>ここでは送らない</b> ——
     * 送るのは worker（publisher が無効なら 1 通も出ない、はここでも変わらない）。
     *
     * @return 積んだ Outbox 行の id
     */
    @Transactional
    public String enqueueStateQuery(String by) {
        String eventId = UUID.randomUUID().toString();
        byte[] rawBody = CatalogWireBuilder.stateQuery(eventId);
        String outboxId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO price_publish_outbox "
                        + "(id, publication_id, candidate_id, event_id, endpoint, raw_body, raw_body_sha256, "
                        + " checksum, revision, available_at, status) "
                        + "VALUES (?::uuid, NULL, NULL, ?::uuid, 'STATE', ?, ?, NULL, NULL, now(), 'PENDING')",
                outboxId, eventId, rawBody, Sha256.hex(rawBody));
        log.info("active-state 問い合わせを Outbox に積んだ: outbox={} event={} by={}",
                outboxId, eventId, by);
        return outboxId;
    }

    /**
     * 検証済みの観測を持久化する。DB の CHECK（対の規則）が最後の砦だが、
     * ここに来る時点で {@code CatalogStateResponseValidator} を通っている。
     */
    public void recordObservation(CatalogStateResponseValidator.StateObservation obs) {
        Long snapshotId = jdbc.queryForObject("INSERT INTO website_active_state_snapshots "
                        + "(event_id, source_mode, publisher_epoch, publication_ready, "
                        + " current_active_revision, current_active_checksum, shadow_accepted, "
                        + " current_shadow_epoch, last_accepted_source_version, observed_at) "
                        + "VALUES (?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?) RETURNING id",
                Long.class,
                obs.eventId(), obs.sourceMode(), obs.publisherEpoch(), obs.publicationReady(),
                obs.currentActiveRevision(), obs.currentActiveChecksum(), obs.shadowAccepted(),
                obs.currentShadowEpoch(), obs.lastAcceptedSourceVersion(), obs.observedAt());

        // ---- 「現在の基線」は<b>到着順ではなく observedAt</b>で決める（復審 002 P2-01）----
        //
        // 履歴（snapshots）は全部残す。だが正式発布の基線に使う 1 行は別に持ち、
        // 相手が名乗った観測時刻が今より新しいときだけ進める。
        // 以前は fetched_at DESC（＝こちらに届いた順）で選んでいたので、
        // 並行 query で古い応答が後から着くと、それが基線になりえた。
        //
        // 【復審003 P2-02】observedAt だけでは足りない —— 時刻が新しくても publisherEpoch
        // や revision が矛盾して低い応答（順序の乱れた配信、バグ、あるいは巻き戻った官网）を
        // 基線にしてしまう穴があった。同じ CAS で epoch の逆行を拒否し、同一 epoch 内では
        // revision の逆行も拒否する。epoch が進んだときは新しい発布サイクルなので revision の
        // 比較はしない（どちらかが null＝比較不能なときも通す —— bootstrap 前後の遷移を塞がない）。
        int advanced = jdbc.update(
                "UPDATE website_active_state_current SET snapshot_id = ?, source_mode = ?, "
                        + " publisher_epoch = ?, publication_ready = ?, current_active_revision = ?, "
                        + " current_active_checksum = ?, shadow_accepted = ?, current_shadow_epoch = ?::uuid, "
                        + " last_accepted_source_version = ?, observed_at = ?, updated_at = now() "
                        + " WHERE id = 1 AND (observed_at IS NULL OR observed_at < ?)"
                        + " AND publisher_epoch <= ?"
                        + " AND (publisher_epoch < ? OR current_active_revision IS NULL OR ?::bigint IS NULL"
                        + "      OR current_active_revision <= ?)",
                snapshotId, obs.sourceMode(), obs.publisherEpoch(), obs.publicationReady(),
                obs.currentActiveRevision(), obs.currentActiveChecksum(), obs.shadowAccepted(),
                obs.currentShadowEpoch(), obs.lastAcceptedSourceVersion(), obs.observedAt(),
                obs.observedAt(), obs.publisherEpoch(), obs.publisherEpoch(),
                obs.currentActiveRevision(), obs.currentActiveRevision());
        if (advanced == 0) {
            log.warn("より新しい観測、または epoch／revision が単調でない応答なので基線を更新しない: "
                    + "observedAt={} epoch={} revision={}",
                    obs.observedAt(), obs.publisherEpoch(), obs.currentActiveRevision());
        }
        // 影子の観測も控える（epoch は官网の所有物 —— こちらは観測値を写すだけ）。
        //
        // ただし<b>遅れて届いた応答で基線を巻き戻さない</b>（復審 P2-5）。
        // query を並行して投げると古い応答が後から着くことがあり、
        // 無条件に上書きしていたので epoch と受理済み版が逆行しえた。
        // 逆行した基線で発布判断をすると、既に受理された版を「まだ」と誤認する。
        if (obs.shadowAccepted()) {
            // 【復審003 P2-02】shadowEpoch は UUID なので順序比較はできないが、
            // 「同じ epoch のまま version だけ逆行する」応答は拒否できる（epoch が変われば
            // 官网側で正式に窓が切り替わったということなので、version は比較しない）。
            int updated = jdbc.update(
                    "UPDATE price_shadow_state SET observed_shadow_epoch = ?::uuid, "
                            + "observed_last_accepted_version = ?, observed_at = ? "
                            + " WHERE id = 1 AND (observed_at IS NULL OR observed_at < ?)"
                            + " AND (observed_shadow_epoch IS DISTINCT FROM ?::uuid"
                            + "      OR observed_last_accepted_version IS NULL OR ?::bigint IS NULL"
                            + "      OR observed_last_accepted_version <= ?)",
                    obs.currentShadowEpoch(), obs.lastAcceptedSourceVersion(),
                    obs.observedAt(), obs.observedAt(), obs.currentShadowEpoch(),
                    obs.lastAcceptedSourceVersion(), obs.lastAcceptedSourceVersion());
            if (updated == 0) {
                log.warn("より新しい観測を既に持っている、または同一 epoch 内で version が逆行しているので"
                        + " shadow 基線を上書きしない: observedAt={} epoch={} version={}",
                        obs.observedAt(), obs.currentShadowEpoch(), obs.lastAcceptedSourceVersion());
            }
        }
        log.info("官网 active-state を持久化: mode={} epoch={} ready={} active={} shadow={}",
                obs.sourceMode(), obs.publisherEpoch(), obs.publicationReady(),
                obs.currentActiveRevision(), obs.shadowAccepted());
    }

    private static final org.springframework.jdbc.core.RowMapper<WebsiteActiveState> CURRENT_ROW =
            (rs, i) -> mapState(rs, "updated_at");
    private static final org.springframework.jdbc.core.RowMapper<WebsiteActiveState> SNAPSHOT_ROW =
            (rs, i) -> mapState(rs, "fetched_at");

    private static WebsiteActiveState mapState(java.sql.ResultSet rs, String fetchedColumn)
            throws java.sql.SQLException {
        return new WebsiteActiveState(
                rs.getString("source_mode"),
                rs.getLong("publisher_epoch"),
                rs.getBoolean("publication_ready"),
                (Long) rs.getObject("current_active_revision"),
                rs.getString("current_active_checksum"),
                rs.getBoolean("shadow_accepted"),
                rs.getString("current_shadow_epoch"),
                (Long) rs.getObject("last_accepted_source_version"),
                rs.getObject("observed_at", OffsetDateTime.class),
                rs.getObject(fetchedColumn, OffsetDateTime.class));
    }

    @Transactional(readOnly = true)
    public Optional<WebsiteActiveState> latestObservation() {
        // 到着順（fetched_at）ではなく、単調に維持した current 行を読む（復審 002 P2-01）
        List<WebsiteActiveState> rows = jdbc.query(
                "SELECT * FROM website_active_state_current WHERE id = 1 AND observed_at IS NOT NULL",
                CURRENT_ROW);
        if (!rows.isEmpty()) {
            return rows.stream().findFirst();
        }
        // current がまだ空（この機構より前の観測しか無い DB）のときは履歴から拾う。
        // ここでも<b>observed_at 順</b>で選ぶ —— fetched_at（＝こちらに届いた順）で選ぶと、
        // 並行 query の古い応答が基線になりうるという、まさに直した穴に戻る。
        rows = jdbc.query(
                "SELECT * FROM website_active_state_snapshots "
                        + "ORDER BY observed_at DESC, id DESC LIMIT 1",
                SNAPSHOT_ROW);
        return rows.stream().findFirst();
    }

    /**
     * 正式 publication の基線として使える状態を返す。使えないときは理由つきで止める。
     *
     * @throws IllegalStateException 観測が無い／モードが違う／bootstrap 未了
     */
    @Transactional(readOnly = true)
    public WebsiteActiveState requireBaseForFormalPublication() {
        WebsiteActiveState state = latestObservation().orElseThrow(() -> new IllegalStateException(
                "官网 active-state の観測がありません。基線（publisherEpoch / baseRevision / baseChecksum）が"
                        + "分からない状態では正式発布を行いません。"
                        + "baseRevision=0 や null checksum での代用は契約で禁じられています。"));

        if (!WebsiteActiveState.MODE_ACTIVE.equals(state.sourceMode())) {
            throw new IllegalStateException(
                    "官网の sourceMode が " + state.sourceMode() + " です。"
                            + "正式 publication を受け付けるのは web_order_active のときだけです。");
        }
        if (!state.publicationReady()) {
            // bootstrap は官网側の内部コマンド。こちらは依存を表示して止まるだけ
            throw new IllegalStateException(
                    "官网の publicationReady が false です（bootstrap 依存）。"
                            + "官网側で bootstrap が完了し、真の current revision/checksum が返るまで"
                            + "正式な preview / confirm / publication は行いません。"
                            + "订单系统は bootstrap を実装も実行もしません。");
        }
        return state;
    }

    /**
     * shadow 候補を送ってよいか。観測に current epoch が無ければ<b>生産 shadow を始めない</b>
     * （契約: 「state 未提供 current epoch 时不得启动生产 shadow」）。
     */
    @Transactional(readOnly = true)
    public WebsiteActiveState requireShadowWindow() {
        WebsiteActiveState state = latestObservation().orElseThrow(() -> new IllegalStateException(
                "官网 active-state の観測がありません。shadow 観測窓を订单側で作ることはできません。"));
        if (!state.shadowAccepted() || state.currentShadowEpoch() == null) {
            throw new IllegalStateException(
                    "官网が shadow を受け付けていないか、currentShadowEpoch が未提供です。"
                            + "epoch は官网が所有します —— 订单側で自造しません。");
        }
        return state;
    }
}
