package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CatalogReceipt;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static com.scrapmetalrecycling.util.SqlValues.*;

/**
 * 回執を受理して状態を進める。<b>HTTP 200 は成功ではない。</b>
 *
 * <h2>受理の条件（契約 PPS-DEC-009 / canonicalization.md §6）</h2>
 * <ol>
 *   <li>回執の形と意味論が通る（{@link CatalogReceiptValidator}）</li>
 *   <li>こちらが<b>凍結した request</b> と関連づく（event / candidate / epoch / revision / checksum）</li>
 *   <li>その凍結 request に対する <b>delivery attempt が持続化されている</b></li>
 * </ol>
 * <p>3 つ揃って初めて {@code RECEIPT_ACCEPTED}。さらに官网が
 * <b>同版 exact 18 の公開投影を ready にした</b>と言って初めて {@code DELIVERED}。</p>
 *
 * <h2>応答喪失後の replay（ここが間違えやすい）</h2>
 * <p>初回の HTTP 応答が失われると、<b>こちらに回執はまだ無い</b>。
 * 同じバイトで再送すると官网は {@code idempotent_replay=true} を返す。
 * 契約はこれを<b>受理せよ</b>と定める —— 「本地已有 receipt」を条件にしてはいけない。
 * 条件は「その凍結 request の attempt が既に持続化されている」こと。</p>
 * <p>逆に、<b>attempt が 1 つも無いのに</b> replay 回執が来たら、それは
 * 送っていないものへの応答なので異常 200 として対帳へ回す。</p>
 */
@Service
@Slf4j
public class PriceReceiptService {

    private final JdbcTemplate jdbc;
    private final CatalogReceiptValidator validator;
    private final CatalogShadowReceiptValidator shadowValidator;
    private final CatalogStateResponseValidator stateValidator;
    private final WebsiteActiveStateService activeState;

    public PriceReceiptService(JdbcTemplate jdbc,
                               CatalogReceiptValidator validator,
                               CatalogShadowReceiptValidator shadowValidator,
                               CatalogStateResponseValidator stateValidator,
                               WebsiteActiveStateService activeState) {
        this.jdbc = jdbc;
        this.validator = validator;
        this.shadowValidator = shadowValidator;
        this.stateValidator = stateValidator;
        this.activeState = activeState;
    }

    /**
     * 200 応答の本文を受理する。
     *
     * @param attemptId 今回の送信に対応する attempt（dispatcher が送信前に書いたもの）
     * @return 進んだ後の publication 状態
     */
    @Transactional
    public Outcome accept(String outboxId, String attemptId, byte[] rawResponseBody) {
        Map<String, Object> outbox = jdbc.queryForMap(
                "SELECT * FROM price_publish_outbox WHERE id = ?::uuid FOR UPDATE", outboxId);
        String publicationId = str(outbox.get("publication_id"));

        // 検証失敗は<b>この事務の中で</b>対帳へ変換する。例外のまま @Transactional の境界を
        // 越えさせると事務が rollback-only になり、その後に書く対帳の記録ごと巻き戻って
        // UnexpectedRollbackException になる（実測で踏んだ）。
        CatalogReceipt receipt;
        try {
            receipt = validator.parseAndValidate(rawResponseBody);
        } catch (CatalogReceiptValidator.ReceiptInvalidException e) {
            return toReconciliation(outboxId, publicationId, attemptId, "異常 200: " + e.getMessage());
        }

        // ---- 関連づけ: 凍結した request と一致するか ----
        List<String> mismatch = new java.util.ArrayList<>();
        if (!receipt.eventId().equalsIgnoreCase(str(outbox.get("event_id")))) {
            mismatch.add("eventId");
        }
        if (!receipt.candidateId().equalsIgnoreCase(str(outbox.get("candidate_id")))) {
            mismatch.add("candidateId");
        }
        if (!receipt.appliedChecksum().equals(str(outbox.get("checksum")))) {
            mismatch.add("appliedChecksum");
        }
        Long frozenRevision = lng(outbox.get("revision"));
        if (frozenRevision == null || receipt.receivedRevision() != frozenRevision) {
            mismatch.add("receivedRevision");
        }
        if (publicationId != null) {
            Long epoch = jdbc.queryForObject(
                    "SELECT publisher_epoch FROM public_price_publications WHERE id = ?::uuid",
                    Long.class, publicationId);
            if (epoch == null || receipt.publisherEpoch() != epoch) {
                mismatch.add("publisherEpoch");
            }
        }
        if (!mismatch.isEmpty()) {
            return toReconciliation(outboxId, publicationId, attemptId,
                    "異常 200: 回執が凍結 request と一致しない（" + String.join(",", mismatch) + "）");
        }

        // ---- 順序が意味を持つ（復審 002 P1-04 の実装で一度間違えた）----
        //
        // ① まず<b>束縛</b>を見る。偽造 attemptId・別 outbox の attempt・別バイトへの回執は
        //    「相手（あるいは経路）がおかしい」ので対帳へ送る。
        // ② 束縛は正しいのに<b>持ち主でなくなっている</b>ものだけが「遅れて届いた応答」。
        //    これは相手が悪いのではなく、こちらが lease を回収して引き継いだだけなので、
        //    対帳へは送らず attempt にだけ痕跡を残す。
        //
        // 最初はこの 2 つを逆にしていて、偽造 attemptId まで「遅延」として黙って流していた。
        List<String> binding = attemptBindingProblems(outboxId, attemptId, receipt.eventId());
        if (!binding.isEmpty()) {
            return toReconciliation(outboxId, publicationId, attemptId,
                    "異常 200: 回執が凍結 request に束縛されていない（" + String.join(" / ", binding) + "）");
        }
        if (!stillOwnsOutbox(outboxId, attemptId)) {
            return ignoreLate(outboxId, attemptId, "publication 回執");
        }

        Optional<Map<String, Object>> existing = findReceipt(receipt.eventId());
        if (existing.isPresent()) {
            Map<String, Object> prior = existing.get();
            List<String> unstable = unstableFields(prior, receipt);
            if (!unstable.isEmpty()) {
                return toReconciliation(outboxId, publicationId, attemptId,
                        "異常 200: 再送で安定すべき項目が変わった（" + String.join(",", unstable) + "）");
            }
            // 変わってよいのは respondedAt / current active / projection 状態 / activation
            jdbc.update("UPDATE price_publish_receipts SET responded_at = ?, "
                            + "current_active_revision = ?, current_active_checksum = ?, "
                            + "projection_status = ?, activation = ?, idempotent_replay = ? "
                            + "WHERE event_id = ?::uuid",
                    receipt.respondedAt(), receipt.currentActiveRevision(), receipt.currentActiveChecksum(),
                    receipt.projectionStatus(), receipt.activation(), receipt.idempotentReplay(),
                    receipt.eventId());
            log.info("回執を更新（再送）: event={} projection={}", receipt.eventId(), receipt.projectionStatus());
        } else {
            // 初回の受理。activation が activated でも idempotent_replay でも、
            // attempt が在る限り<b>これが本地の初回回執</b>として受理する
            jdbc.update("INSERT INTO price_publish_receipts "
                            + "(id, publication_id, attempt_id, receipt_id, event_id, candidate_id, "
                            + " publisher_epoch, received_revision, applied_revision, applied_checksum, "
                            + " current_active_revision, current_active_checksum, activation, idempotent_replay, "
                            + " data_commit_status, projection_status, projection_job_id, "
                            + " first_received_at, responded_at, raw_receipt) "
                            + "VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, "
                            + "        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?)",
                    UUID.randomUUID().toString(), publicationId, attemptId, receipt.receiptId(),
                    receipt.eventId(), receipt.candidateId(), receipt.publisherEpoch(),
                    receipt.receivedRevision(), receipt.appliedRevision(), receipt.appliedChecksum(),
                    receipt.currentActiveRevision(), receipt.currentActiveChecksum(),
                    receipt.activation(), receipt.idempotentReplay(), receipt.dataCommitStatus(),
                    receipt.projectionStatus(), receipt.projectionJobId(),
                    receipt.firstReceivedAt(), receipt.respondedAt(), rawResponseBody);
            if (receipt.idempotentReplay()) {
                log.info("応答喪失後の replay を本地の初回回執として受理: event={} attempt={}",
                        receipt.eventId(), attemptId);
            }
        }

        jdbc.update("UPDATE price_publish_delivery_attempts SET outcome = 'RECEIPT_ACCEPTED', "
                + "completed_at = now() WHERE id = ?::uuid", attemptId);

        // ---- 状態を進める ----
        if (receipt.projectionIsReady()) {
            setStatus(outboxId, publicationId, "DELIVERED", "DELIVERED", null);
            log.info("publication を DELIVERED に: revision={} event={}",
                    receipt.appliedRevision(), receipt.eventId());
            return new Outcome("DELIVERED", receipt, null);
        }
        if (receipt.projectionIsDeadLetter()) {
            // データは commit されているが公開投影が死んでいる。人手の回復が必要。
            // ヘッドは<b>解放しない</b>（RECEIPT_ACCEPTED は塞ぐ状態）
            setStatus(outboxId, publicationId, "RECEIPT_ACCEPTED", "RECEIPT_ACCEPTED",
                    "官网の公開投影が dead_letter。人手の回復が必要");
            log.error("回執は受理したが官网の公開投影が dead_letter: event={} job={}",
                    receipt.eventId(), receipt.projectionJobId());
            return new Outcome("RECEIPT_ACCEPTED", receipt, "公開投影が dead_letter（人手回復）");
        }
        // pending / retrying は待つ。同じ本文の再送が最新の投影状態を取る安全な手段
        setStatus(outboxId, publicationId, "RECEIPT_ACCEPTED", "RECEIPT_ACCEPTED", null);
        return new Outcome("RECEIPT_ACCEPTED", receipt, null);
    }

    // ========== shadow 回執（Codex 審査 #4） ==========

    /**
     * shadow 回執を受理し、<b>差異証拠を持久化</b>する。
     *
     * <p>正式 publication と違い、shadow に投影の後続は無い —— accepted の回執が
     * 検証と関連づけを通れば、その送出は終結（DELIVERED）。差異の逐項は
     * {@code raw_receipt}（生バイト）が正本で、集計値だけ列に持つ。</p>
     */
    @Transactional
    public Outcome acceptShadow(String outboxId, String attemptId, byte[] rawResponseBody) {
        Map<String, Object> outbox = jdbc.queryForMap(
                "SELECT * FROM price_publish_outbox WHERE id = ?::uuid FOR UPDATE", outboxId);

        // 検証失敗はこの事務の中で対帳へ（accept と同じ理由 —— rollback-only を作らない）
        com.scrapmetalrecycling.dto.CatalogShadowReceipt receipt;
        try {
            receipt = shadowValidator.parseAndValidate(rawResponseBody);
        } catch (CatalogReceiptValidator.ReceiptInvalidException e) {
            return toReconciliation(outboxId, null, attemptId, "異常 200: " + e.getMessage());
        }

        // ---- 関連づけ: こちらが送った shadow 候補と一致するか ----
        List<String> mismatch = new java.util.ArrayList<>();
        if (!receipt.eventId().equalsIgnoreCase(str(outbox.get("event_id")))) {
            mismatch.add("eventId");
        }
        if (!receipt.candidateId().equalsIgnoreCase(str(outbox.get("candidate_id")))) {
            mismatch.add("candidateId");
        }
        if (!receipt.receivedChecksum().equals(str(outbox.get("checksum")))) {
            mismatch.add("receivedChecksum");
        }
        if (!mismatch.isEmpty()) {
            return toReconciliation(outboxId, null, attemptId,
                    "異常 200: shadow 回執が送った候補と一致しない（" + String.join(",", mismatch) + "）");
        }
        List<String> shadowBinding = attemptBindingProblems(outboxId, attemptId, receipt.eventId());
        if (shadowBinding.isEmpty() && !stillOwnsOutbox(outboxId, attemptId)) {
            return ignoreLate(outboxId, attemptId, "shadow 回執");
        }
        if (!shadowBinding.isEmpty()) {
            return toReconciliation(outboxId, null, attemptId,
                    "異常 200: shadow 回執が凍結 request に束縛されていない（"
                            + String.join(" / ", shadowBinding) + "）");
        }

        // 送った候補そのもの（凍結された生バイト）から epoch と版を読み、回執と突き合わせる。
        // 以前は eventId / candidateId / checksum しか見ておらず、
        // <b>shadowEpoch と sourceVersion は回執の言い値のまま</b> price_shadow_state に写していた。
        // この 2 つは 14 日の連続観測の土台なので、偽られると観測窓ごと嘘になる（復審 P1-10）。
        byte[] frozen = (byte[]) outbox.get("raw_body");
        List<String> sent = new java.util.ArrayList<>();
        try {
            com.fasterxml.jackson.databind.JsonNode req =
                    new com.fasterxml.jackson.databind.ObjectMapper().readTree(frozen);
            String sentEpoch = req.path("shadowEpoch").asText(null);
            if (sentEpoch != null && !sentEpoch.equalsIgnoreCase(receipt.shadowEpoch())) {
                sent.add("shadowEpoch（送 " + sentEpoch + " / 受 " + receipt.shadowEpoch() + "）");
            }
            // 復審003 P2-01: 以前はここだけ asLong() で直接切り詰めていた——壊れたデータや
            // 移行ミスで long 範囲外の値が来ても、isIntegralNumber() が true なら黙って
            // 切り詰めた値で比較していた。他の箇所と同じ CatalogJsonRules.safePositive
            // （BigInteger で範囲確認してから変換、範囲外や非整数は sent に理由付きで残す）に揃える。
            if (req.has("sourceVersion")) {
                Long sentVersion = com.scrapmetalrecycling.util.CatalogJsonRules.safePositive(sent, req, "sourceVersion");
                if (sentVersion != null && sentVersion != receipt.sourceVersion()) {
                    sent.add("sourceVersion（送 " + sentVersion
                            + " / 受 " + receipt.sourceVersion() + "）");
                }
            }
        } catch (java.io.IOException e) {
            sent.add("凍結 request を読めない: " + e.getMessage());
        }
        if (!sent.isEmpty()) {
            return toReconciliation(outboxId, null, attemptId,
                    "異常 200: shadow 回執が送った候補と一致しない（" + String.join(" / ", sent) + "）");
        }

        // ---- 再送（replay）: 検証して<b>元の結果を返すだけ</b>。状態は一切進めない ----
        //
        // 【復審 002 P1-02】以前は「既に在れば INSERT しない」だけで、その後
        // <b>無条件に price_shadow_state を上書き</b>していた。
        // E1(version 1) 成功 → E2(version 2) 成功 → E1 を合法に再送、で
        // 観測版本が 2 から 1 へ<b>戻る</b>。14 日の連続観測がそこで嘘になる。
        //
        // 契約は「重放仅改变 respondedAt 和 idempotentReplay」と決めているので、
        // それ以外が動いていたら受理しない（黙って捨てるのでもない）。
        List<Map<String, Object>> priorRows = jdbc.queryForList(
                "SELECT * FROM price_shadow_receipts WHERE event_id = ?::uuid", receipt.eventId());
        if (!priorRows.isEmpty()) {
            Map<String, Object> prior = priorRows.get(0);
            List<String> unstable = new java.util.ArrayList<>();
            compareStable(unstable, "receiptId", str(prior.get("receipt_id")), receipt.receiptId());
            compareStable(unstable, "candidateId", str(prior.get("candidate_id")), receipt.candidateId());
            compareStable(unstable, "shadowEpoch", str(prior.get("shadow_epoch")), receipt.shadowEpoch());
            compareStable(unstable, "sourceVersion",
                    String.valueOf(prior.get("source_version")), String.valueOf(receipt.sourceVersion()));
            compareStable(unstable, "receivedChecksum",
                    str(prior.get("received_checksum")), receipt.receivedChecksum());
            compareStable(unstable, "differenceDigest",
                    str(prior.get("difference_digest")), receipt.differenceDigest());
            compareStable(unstable, "differenceCount",
                    String.valueOf(prior.get("difference_count")), String.valueOf(receipt.differenceCount()));
            compareStable(unstable, "unexplainedCount",
                    String.valueOf(prior.get("unexplained_count")), String.valueOf(receipt.unexplainedCount()));
            // ここから下が復審 002 で追加された「比べていなかった安定事実」
            compareStable(unstable, "currentActiveRevision",
                    String.valueOf(prior.get("current_active_revision")),
                    String.valueOf(receipt.currentActiveRevision()));
            compareStable(unstable, "currentActiveChecksum",
                    str(prior.get("current_active_checksum")), receipt.currentActiveChecksum());
            compareStable(unstable, "currentShadowEpoch",
                    str(prior.get("current_shadow_epoch")), receipt.currentShadowEpoch());
            compareStable(unstable, "lastAcceptedSourceVersion",
                    String.valueOf(prior.get("last_accepted_source_version")),
                    String.valueOf(receipt.lastAcceptedSourceVersion()));
            Object priorFirst = prior.get("first_received_at");
            if (priorFirst != null && receipt.firstReceivedAt() != null
                    && !com.scrapmetalrecycling.util.SqlValues.ts(priorFirst).isEqual(receipt.firstReceivedAt())) {
                unstable.add("firstReceivedAt（初回 " + com.scrapmetalrecycling.util.SqlValues.ts(priorFirst)
                        + " / 今回 " + receipt.firstReceivedAt() + "）");
            }
            if (!unstable.isEmpty()) {
                return toReconciliation(outboxId, null, attemptId,
                        "異常 200: shadow の再送で安定すべき項目が変わった（"
                                + String.join(",", unstable) + "）");
            }

            // 検証だけして終わり。<b>price_shadow_state には触れない</b>
            jdbc.update("UPDATE price_publish_delivery_attempts SET outcome = 'RECEIPT_ACCEPTED', "
                    + "completed_at = now() WHERE id = ?::uuid", attemptId);
            jdbc.update("UPDATE price_publish_outbox SET status = 'DELIVERED', updated_at = now() "
                    + "WHERE id = ?::uuid", outboxId);
            log.info("shadow 回執の再送を受理（状態は進めない）: event={}", receipt.eventId());
            return new Outcome("DELIVERED", null,
                    "shadow 再送（元の結果を返す。観測状態は進めない）");
        }

        // ---- 初回だけ状態を進める ----
        {
            jdbc.update("INSERT INTO price_shadow_receipts "
                            + "(id, candidate_id, attempt_id, receipt_id, event_id, shadow_epoch, "
                            + " source_version, received_checksum, current_active_revision, "
                            + " current_active_checksum, current_shadow_epoch, last_accepted_source_version, "
                            + " difference_count, unexplained_count, difference_digest, idempotent_replay, "
                            + " first_received_at, responded_at, raw_receipt) "
                            + "VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, "
                            + "        ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?)",
                    UUID.randomUUID().toString(), receipt.candidateId(), attemptId,
                    receipt.receiptId(), receipt.eventId(), receipt.shadowEpoch(),
                    receipt.sourceVersion(), receipt.receivedChecksum(),
                    receipt.currentActiveRevision(), receipt.currentActiveChecksum(),
                    receipt.currentShadowEpoch(), receipt.lastAcceptedSourceVersion(),
                    receipt.differenceCount(), receipt.unexplainedCount(), receipt.differenceDigest(),
                    receipt.idempotentReplay(), receipt.firstReceivedAt(), receipt.respondedAt(),
                    rawResponseBody);
        }

        // 官网の影子観測を控える（epoch は官网の所有物。写すだけ）。
        //
        // 【復審 003 P1-02 で発覚した穴】以前は「epoch が今と違えば上書きしてよい」
        // （observed_shadow_epoch <> incoming）という条件だった。だが「違う」は
        // <b>新しいほうへ替わった</b>のか<b>迟到した古いほうに戻る</b>のかを区別しない。
        //
        // 可達順序: epoch A の候補が官网に受理されたが応答が遅延 → 官网が epoch B へ輪替
        // （A とは別の epoch）→ B の回執が先に届いて current になる → A の首份 200 が後から
        // 届く。A は自分の合法な Outbox を持ち、event も違うので「再送」の判定にも掛からない。
        // 旧条件だと「A の epoch(≠B)」が「今と違う」を満たしてしまい、current を B から A へ
        // <b>書き戻す</b>——14 日の連続観測の基線が汚染される。
        //
        // epoch は UUID で順序を持たない。順序を持つのは<b>官网がその回執を作った時刻</b>
        // （respondedAt）だけなので、それで迟到判定する
        // （website_active_state_current の観測順ガードと同じ考え方。復審 002 P2-01）。
        // 同じ respondedAt の中でだけ、epoch の異同や sourceVersion の単調性が意味を持つ。
        int advanced = jdbc.update(
                "UPDATE price_shadow_state SET observed_shadow_epoch = ?::uuid, "
                        + "observed_last_accepted_version = ?, observed_at = ? "
                        + " WHERE id = 1 AND (observed_at IS NULL OR observed_at < ?)",
                receipt.currentShadowEpoch(), receipt.lastAcceptedSourceVersion(),
                receipt.respondedAt(), receipt.respondedAt());
        if (advanced == 0) {
            log.warn("より新しい shadow 観測（respondedAt）を既に持っているので基線を戻さない: "
                    + "epoch={} version={} respondedAt={}",
                    receipt.currentShadowEpoch(), receipt.lastAcceptedSourceVersion(),
                    receipt.respondedAt());
        }

        jdbc.update("UPDATE price_publish_delivery_attempts SET outcome = 'RECEIPT_ACCEPTED', "
                + "completed_at = now() WHERE id = ?::uuid", attemptId);
        jdbc.update("UPDATE price_publish_outbox SET status = 'DELIVERED', updated_at = now() "
                + "WHERE id = ?::uuid", outboxId);
        log.info("shadow 回執を受理: event={} 差異={} 未説明={} digest={}",
                receipt.eventId(), receipt.differenceCount(), receipt.unexplainedCount(),
                receipt.differenceDigest());
        return new Outcome("DELIVERED", null,
                "shadow 差異 " + receipt.differenceCount() + " 件（未説明 " + receipt.unexplainedCount() + "）");
    }

    // ========== active-state 応答（Codex 審査 #4） ==========

    /** active-state 応答を検証し、観測として持久化する */
    @Transactional
    public Outcome acceptStateResponse(String outboxId, String attemptId, byte[] rawResponseBody) {
        Map<String, Object> outbox = jdbc.queryForMap(
                "SELECT * FROM price_publish_outbox WHERE id = ?::uuid FOR UPDATE", outboxId);
        CatalogStateResponseValidator.StateObservation obs;
        try {
            obs = stateValidator.parseAndValidate(rawResponseBody, str(outbox.get("event_id")));
        } catch (CatalogReceiptValidator.ReceiptInvalidException e) {
            return toReconciliation(outboxId, null, attemptId, "異常 200: " + e.getMessage());
        }

        activeState.recordObservation(obs);

        jdbc.update("UPDATE price_publish_delivery_attempts SET outcome = 'RECEIPT_ACCEPTED', "
                + "completed_at = now() WHERE id = ?::uuid", attemptId);
        jdbc.update("UPDATE price_publish_outbox SET status = 'DELIVERED', updated_at = now() "
                + "WHERE id = ?::uuid", outboxId);
        return new Outcome("DELIVERED", null,
                "active-state を持久化（mode=" + obs.sourceMode() + " ready=" + obs.publicationReady() + "）");
    }

    /** 異常 200 / 409 / 422 の共通処理。自動発布チェーンを止める */
    @Transactional
    public Outcome toReconciliation(String outboxId, String publicationId, String attemptId, String note) {
        if (attemptId != null) {
            jdbc.update("UPDATE price_publish_delivery_attempts SET outcome = 'RECONCILIATION_REQUIRED', "
                    + "completed_at = now(), note = ? WHERE id = ?::uuid", note, attemptId);
        }
        setStatus(outboxId, publicationId, "RECONCILIATION_REQUIRED", "RECONCILIATION_REQUIRED", note);
        log.error("対帳が必要: outbox={} note={}", outboxId, note);
        return new Outcome("RECONCILIATION_REQUIRED", null, note);
    }

    /** 再送で変わってはいけない項目（契約 canonicalization.md §6） */
    private List<String> unstableFields(Map<String, Object> prior, CatalogReceipt receipt) {
        List<String> bad = new java.util.ArrayList<>();
        if (!str(prior.get("receipt_id")).equalsIgnoreCase(receipt.receiptId())) bad.add("receiptId");
        if (!str(prior.get("candidate_id")).equalsIgnoreCase(receipt.candidateId())) bad.add("candidateId");
        if (lng(prior.get("publisher_epoch")) != receipt.publisherEpoch()) bad.add("publisherEpoch");
        if (lng(prior.get("received_revision")) != receipt.receivedRevision()) bad.add("receivedRevision");
        if (lng(prior.get("applied_revision")) != receipt.appliedRevision()) bad.add("appliedRevision");
        if (!str(prior.get("applied_checksum")).equals(receipt.appliedChecksum())) bad.add("appliedChecksum");
        if (!str(prior.get("data_commit_status")).equals(receipt.dataCommitStatus())) bad.add("dataCommitStatus");
        if (!str(prior.get("projection_job_id")).equalsIgnoreCase(receipt.projectionJobId())) {
            bad.add("publicProjection.jobId");
        }
        // 復審 003 P1-03: firstReceivedAt は冻结 canonicalization が明记する首次回執の安定事実。
        // shadow 側は既に比較していたが（復審 002 P1-02）、正式 publication 側は漏れていた——
        // 再送のたびに「初めて受け取った時刻」を書き換えられる経路が残っていた。
        Object priorFirst = prior.get("first_received_at");
        if (priorFirst != null && receipt.firstReceivedAt() != null
                && !com.scrapmetalrecycling.util.SqlValues.ts(priorFirst).isEqual(receipt.firstReceivedAt())) {
            bad.add("firstReceivedAt");
        }
        return bad;
    }

    private void setStatus(String outboxId, String publicationId,
                           String outboxStatus, String publicationStatus, String note) {
        jdbc.update("UPDATE price_publish_outbox SET status = ?, last_error = ?, updated_at = now() "
                + "WHERE id = ?::uuid", outboxStatus, note, outboxId);
        if (publicationId != null) {
            jdbc.update("UPDATE public_price_publications SET status = ?, status_changed_at = now(), "
                    + "reconciliation_note = COALESCE(?, reconciliation_note) WHERE id = ?::uuid",
                    publicationStatus, note, publicationId);
            jdbc.update("UPDATE publication_head SET current_status = ?, updated_at = now() "
                    + "WHERE id = 1 AND current_event_id = "
                    + "  (SELECT event_id FROM public_price_publications WHERE id = ?::uuid)",
                    publicationStatus, publicationId);
        }
    }

    /**
     * 「送った証拠」を<b>この一件に絞って</b>確かめる（Codex 復審 P1-03）。
     *
     * <h2>以前の穴</h2>
     * <p>{@code SELECT count(*) ... WHERE event_id = ?} だけを見ていた。つまり
     * <b>その event にいつか何か送ったことがある</b>とだけ言えれば、
     * どの outbox の、どの生バイトに対する回執でも replay として受理できた。
     * event を知っている相手なら、別の（例えば古い、あるいは別 endpoint の）
     * request に対する回執を使って状態を進められる。</p>
     *
     * <h2>いま確かめること</h2>
     * <p>attempt → outbox → event → rawBodySha256 の鎖が<b>ちょうど今回の凍結 request</b>で
     * 閉じていること。attempt 行は {@code FOR UPDATE} で掴んでから見る
     * （受理と同じ事務の中で、他の投遞に横から進められないように）。</p>
     *
     * @return 問題の一覧。空なら束縛は正しい
     */
    /**
     * この attempt がまだ Outbox の持ち主か（復審 002 P1-04）。
     *
     * <p><b>束縛の検査とは分けている。</b> 束縛違反は「相手の応答がおかしい」ので対帳へ送るが、
     * 所有権の喪失は「こちらの都合で持ち主が替わった」だけで、相手は悪くない。
     * ここを対帳に混ぜると、<b>拒否の処理そのものが終態を降格させる</b> ——
     * 実際、最初の実装はそれをやっていて、自分で書いた試験に落ちた。</p>
     */
    private boolean stillOwnsOutbox(String outboxId, String attemptId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT current_attempt_id FROM price_publish_outbox WHERE id = ?::uuid", outboxId);
        if (rows.isEmpty()) {
            return false;
        }
        String owner = str(rows.get(0).get("current_attempt_id"));
        return owner != null && owner.equalsIgnoreCase(attemptId);
    }

    /** 遅れて届いた応答。attempt にだけ痕跡を残し、Outbox も publication も動かさない */
    private Outcome ignoreLate(String outboxId, String attemptId, String what) {
        jdbc.update("UPDATE price_publish_delivery_attempts SET completed_at = now(), "
                        + "outcome = 'LATE_IGNORED', superseded_at = now(), note = ? "
                        + "WHERE id = ?::uuid",
                "この attempt は既に Outbox の持ち主ではない（" + what + "）。終態は動かさない", attemptId);
        String current = jdbc.queryForObject(
                "SELECT status FROM price_publish_outbox WHERE id = ?::uuid", String.class, outboxId);
        log.warn("持ち主でない attempt の応答を無視: outbox={} attempt={} 現状={}",
                outboxId, attemptId, current);
        return new Outcome(current, null, "持ち主ではない attempt の応答。終態は動かさない");
    }

    private List<String> attemptBindingProblems(String outboxId, String attemptId, String receiptEventId) {
        List<String> problems = new java.util.ArrayList<>();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT a.outbox_id, a.event_id, a.raw_body_sha256 AS attempt_sha, "
                        + "       o.raw_body_sha256 AS outbox_sha, o.event_id AS outbox_event, "
                        + "       o.current_attempt_id "
                        + "  FROM price_publish_delivery_attempts a "
                        + "  JOIN price_publish_outbox o ON o.id = a.outbox_id "
                        + " WHERE a.id = ?::uuid FOR UPDATE OF a",
                attemptId);
        if (rows.isEmpty()) {
            problems.add("この attempt が存在しない（送っていないものへの回執は受理しない）");
            return problems;
        }
        Map<String, Object> row = rows.get(0);
        if (!outboxId.equalsIgnoreCase(str(row.get("outbox_id")))) {
            problems.add("attempt が別の outbox のもの（attempt.outbox=" + str(row.get("outbox_id"))
                    + " / 今回=" + outboxId + "）");
        }
        if (receiptEventId != null && !receiptEventId.equalsIgnoreCase(str(row.get("event_id")))) {
            problems.add("attempt の event が回執の event と違う（attempt=" + str(row.get("event_id"))
                    + " / 回執=" + receiptEventId + "）");
        }
        if (!java.util.Objects.equals(str(row.get("outbox_event")), str(row.get("event_id")))) {
            problems.add("attempt と outbox の event が食い違っている");
        }
        String attemptSha = str(row.get("attempt_sha"));
        String outboxSha = str(row.get("outbox_sha"));
        if (attemptSha == null || !attemptSha.equals(outboxSha)) {
            problems.add("送ったバイトの sha256 が凍結 outbox と違う（attempt=" + attemptSha
                    + " / outbox=" + outboxSha + "）。同じ request への回執ではない");
        }
        return problems;
    }

    private void compareStable(List<String> out, String field, String prior, String now) {
        if (prior != null && !prior.equals(now)) {
            out.add(field + "（初回 " + prior + " / 今回 " + now + "）");
        }
    }

    private Optional<Map<String, Object>> findReceipt(String eventId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT * FROM price_publish_receipts WHERE event_id = ?::uuid", eventId);
        return rows.stream().findFirst();
    }

    public record Outcome(String publicationStatus, CatalogReceipt receipt, String note) {
        public boolean isDelivered() {
            return "DELIVERED".equals(publicationStatus);
        }

        public boolean needsReconciliation() {
            return "RECONCILIATION_REQUIRED".equals(publicationStatus);
        }
    }
}
