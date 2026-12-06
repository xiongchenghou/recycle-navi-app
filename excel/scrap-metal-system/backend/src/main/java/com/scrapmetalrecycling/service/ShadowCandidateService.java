package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.WebsiteActiveState;
import com.scrapmetalrecycling.util.Sha256;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * shadow 候補の送出（Codex 審査 #4）。
 *
 * <h2>順序が本体</h2>
 * <ol>
 *   <li>官网が shadow を受け付けているか（観測に currentShadowEpoch が在るか）——
 *       無ければ<b>生産 shadow を始めない</b>（契約: 「state 未提供 current epoch 时
 *       不得启动生产 shadow」）。epoch は官网の所有物で、こちらで作らない・回さない。</li>
 *   <li>{@code price_shadow_state} から連番を行ロックで払い出す（跨リセットで持続）</li>
 *   <li>確認済み mapping + 受控 60 の現在価格から 18 項を組み、shadow wire の生バイトを
 *       Outbox に積む。<b>送るのは worker</b>（publisher 無効なら 1 通も出ない）</li>
 * </ol>
 */
@Service
@Slf4j
public class ShadowCandidateService {

    private final JdbcTemplate jdbc;
    private final PublicPriceDraftService drafts;
    private final WebsiteActiveStateService activeState;

    public ShadowCandidateService(JdbcTemplate jdbc,
                                  PublicPriceDraftService drafts,
                                  WebsiteActiveStateService activeState) {
        this.jdbc = jdbc;
        this.drafts = drafts;
        this.activeState = activeState;
    }

    @Transactional
    public ShadowEnqueued enqueueShadowCandidate(String by) {
        WebsiteActiveState state = activeState.requireShadowWindow();

        // 連番の払い出し（行ロック）。RETURNING は递增後なので -1 が今回の値
        Long sourceVersion = jdbc.queryForObject(
                "UPDATE price_shadow_state SET next_source_version = next_source_version + 1 "
                        + "WHERE id = 1 RETURNING next_source_version - 1", Long.class);
        if (sourceVersion == null) {
            throw new IllegalStateException("price_shadow_state の単行が無い（V44 未適用?）");
        }

        PublicPriceDraftService.ShadowCandidateBuild build = drafts.generateShadowCandidate(
                state.currentShadowEpoch(), sourceVersion, OffsetDateTime.now());

        String outboxId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO price_publish_outbox "
                        + "(id, publication_id, candidate_id, event_id, endpoint, raw_body, raw_body_sha256, "
                        + " checksum, revision, available_at, status) "
                        + "VALUES (?::uuid, NULL, ?::uuid, ?::uuid, 'SHADOW', ?, ?, ?, NULL, now(), 'PENDING')",
                outboxId, build.candidateId(), build.eventId(), build.rawBody(),
                Sha256.hex(build.rawBody()), build.checksum());

        log.info("shadow 候補を Outbox に積んだ: outbox={} candidate={} sourceVersion={} by={}",
                outboxId, build.candidateId(), sourceVersion, by);
        return new ShadowEnqueued(outboxId, build.candidateId(), build.eventId(),
                sourceVersion, build.checksum());
    }

    public record ShadowEnqueued(String outboxId, String candidateId, String eventId,
                                 long sourceVersion, String checksum) {
    }

    /** shadow 差異証拠の一覧（集計値。逐項の正本は raw_receipt） */
    @Transactional(readOnly = true)
    public java.util.List<java.util.Map<String, Object>> listReceipts(int limit) {
        return jdbc.queryForList(
                "SELECT event_id, candidate_id, source_version, difference_count, unexplained_count, "
                        + "       difference_digest, idempotent_replay, responded_at, accepted_at "
                        + "FROM price_shadow_receipts ORDER BY accepted_at DESC LIMIT ?", limit);
    }
}
