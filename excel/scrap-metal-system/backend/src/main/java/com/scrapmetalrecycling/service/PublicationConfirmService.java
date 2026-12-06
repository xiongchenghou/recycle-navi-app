package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.util.CatalogContractBundle;
import com.scrapmetalrecycling.util.CatalogWireBuilder;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.Sha256;
import static com.scrapmetalrecycling.util.SqlValues.*;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 服务端の二段確認の<b>二段目</b>（契約 admin-and-excel-workflows.md §2.2）。
 *
 * <h2>受け取るのは 3 つだけ</h2>
 * <p>{@code previewId} / 非空の {@code reason} / クライアント生成で全体一意な {@code commandId}。
 * <b>価格本文も candidate も base も actor も revision も受け取らない。</b>
 * 受け取ってしまうと「見せた差異」と「凍結する内容」が別物になり得るので、
 * 二段目で新しい情報を持ち込ませない。</p>
 *
 * <h2>2 つの事務に分かれている理由</h2>
 * <p>{@link PublicationRevisionService#reserve} は {@code REQUIRES_NEW} で<b>先に COMMIT</b> される。
 * だから主事務が落ちても番号は戻らない。これは仕様であって、監査可能な欠番として残る。
 * このクラス自身に {@code @Transactional} を付けていないのは、その境界を崩さないため。</p>
 */
@Service
@Slf4j
public class PublicationConfirmService {

    private final JdbcTemplate jdbc;
    private final CurrentActorService actors;
    private final PublicPriceDraftService drafts;
    private final PublicationPreviewService previews;
    private final WebsiteActiveStateService activeState;
    private final PublicationRevisionService revisions;
    private final CatalogContractBundle bundle;
    /**
     * 主事務の境界。<b>{@code @Transactional} を自己呼び出しに使わない</b>のは、
     * 同じ Bean 内のメソッド呼び出しがプロキシを通らず、事務がまったく開かないため。
     * このクラスは「どこからどこまでが 1 つの事務か」が正しさの本体なので、
     * 境界をコードに書いて見えるようにする。
     */
    private final TransactionTemplate mainTransaction;

    public PublicationConfirmService(JdbcTemplate jdbc,
                                     CurrentActorService actors,
                                     PublicPriceDraftService drafts,
                                     PublicationPreviewService previews,
                                     WebsiteActiveStateService activeState,
                                     PublicationRevisionService revisions,
                                     PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.actors = actors;
        this.drafts = drafts;
        this.previews = previews;
        this.activeState = activeState;
        this.revisions = revisions;
        this.mainTransaction = new TransactionTemplate(transactionManager);
        // 起動時にバンドルを検証しておく（食い違っていればここで落ちる = fail closed）
        this.bundle = CatalogContractBundle.load();
    }

    /**
     * 確認して publication を凍結する。
     *
     * @param previewId 一段目で発行した提出可能プレビュー
     * @param reason    非空。なぜ公開するのかの記録（不可変監査に残る）
     * @param commandId クライアント生成の全体一意キー。同じ値の再送は同じ結果を返す
     */
    public PublicationResult confirm(String previewId, String reason, String commandId, CurrentActor rawActor) {
        CurrentActor actor = actors.requirePublisher(rawActor);
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("公開の理由は必須です（不可変監査に残ります）");
        }
        if (commandId == null || commandId.isBlank()) {
            throw new IllegalArgumentException("commandId は必須です（再送で 2 本目の発布を作らないため）");
        }

        // ① まず commandId で既存を引く。再送なら新しい番号を出さない
        var existingPublication = findPublicationByCommandId(commandId);
        if (existingPublication.isPresent()) {
            log.info("同じ commandId の再送 —— 元の publication を返す: commandId={}", commandId);
            return existingPublication.get();
        }
        var existingReservation = revisions.findByCommandId(commandId);
        if (existingReservation.isPresent() && existingReservation.get().isAbandoned()) {
            throw new IllegalStateException(
                    "この commandId は対帳で放棄されています（理由: "
                            + existingReservation.get().abandonReason() + "）。"
                            + "プレビューからやり直し、新しい commandId を使ってください。");
        }

        PublicationPreview preview = loadPreview(previewId);
        assertUsable(preview, actor, OffsetDateTime.now());
        WebsiteActiveState state = activeState.requireBaseForFormalPublication();
        assertBaseUnchanged(preview, state);

        // ② 第 1 段: 独立短事務で番号を確定（ここで COMMIT される）
        RevisionReservation reservation = revisions.reserve(
                commandId, previewId, preview.candidateId(),
                preview.baseRevision(), preview.baseChecksum(), preview.publisherEpoch(), actor);

        // ③ 第 2 段: 主事務。落ちても番号は戻らない（監査可能な欠番になる）
        try {
            return mainTransaction.execute(
                    status -> completePublication(preview, reservation, reason, commandId, actor));
        } catch (RuntimeException e) {
            // 既知の失敗はその場で終結させ、理由を残す（説明できない欠番にしない）
            revisions.markAbandoned(reservation.id(),
                    "主事務が失敗: " + e.getClass().getSimpleName() + " / " + e.getMessage());
            throw e;
        }
    }

    /**
     * 主事務。publication・凍結 18 項・Outbox・preview の消費・reservation→CONSUMED を
     * <b>ひとつの事務で</b>確定させる。
     */
    private PublicationResult completePublication(PublicationPreview preview,
                                                  RevisionReservation reservation,
                                                  String reason,
                                                  String commandId,
                                                  CurrentActor actor) {
        OffsetDateTime now = OffsetDateTime.now();

        // 予約と preview を行ロックして、まだ使える状態か確かめ直す
        Map<String, Object> lockedPreview = jdbc.queryForMap(
                "SELECT * FROM public_price_previews WHERE id = ?::uuid FOR UPDATE", preview.previewId());
        if (!"ISSUED".equals(str(lockedPreview.get("status")))) {
            throw new IllegalStateException("このプレビューは既に消費済み、または無効です。もう一度プレビューしてください。");
        }
        RevisionReservation locked = revisions.findById(reservation.id()).orElseThrow();
        if (!locked.isReserved()) {
            throw new IllegalStateException("予約が RESERVED ではありません（二重確認）: " + reservation.id());
        }
        assertUsable(preview, actor, now);

        // 候補が preview 発行時から変わっていないこと（checksum・版・差異ハッシュ）
        PublicPriceCandidateView candidate = drafts.loadCandidate(preview.candidateId());
        if (!candidate.checksum().equals(preview.candidateChecksum())
                || candidate.candidateVersion() != preview.candidateVersion()) {
            throw new IllegalStateException(
                    "候補がプレビュー発行時から変わっています。もう一度プレビューしてください。");
        }

        // preview の後に受控 60 の価格が動いていたら、主事務の中で拒否する（Codex 審査 #2）。
        // FOR SHARE で押さえるので、この検査と凍結の間に価格が動く隙間は無い
        drafts.assertCandidateNotStale(candidate);
        String currentDiffHash = previews.diffHash(previews.diffAgainstActive(preview.candidateId()));
        if (!currentDiffHash.equals(preview.diffHash())) {
            throw new IllegalStateException(
                    "見せた差異と今の差異が違います。もう一度プレビューしてください。");
        }

        if ("ROLLBACK".equals(candidate.kind())) {
            // 回滚は凍結スナップショットの複製なので mapping は問わない。
            // 代わりに「目標の 18 項の身元と価格核心が逐項一致しているか」を確認事務の中で見る
            drafts.assertRollbackCoreMatchesTarget(candidate.candidateId(), candidate.rollbackOfRevision());
        } else {
            // mapping が変わっていないこと
            PublicPriceMappingStatus mapping = drafts.mappingStatus();
            if (!mapping.coversAllPublicItems() || !mapping.mappingVersion().equals(preview.mappingVersion())) {
                throw new IllegalStateException(
                        "mapping がプレビュー発行時から変わっています（今: " + mapping.state() + " / "
                                + mapping.mappingVersion() + "）。もう一度プレビューしてください。");
            }
        }

        // 官网の基線が変わっていないこと（epoch + baseRevision + baseChecksum の完全一致）
        WebsiteActiveState state = activeState.requireBaseForFormalPublication();
        assertBaseUnchanged(preview, state);

        // 日付規則: 18 項の生効日は effectiveAt の JST 業務日と全等でなければならない。
        // プレビューから確認までに日付が跨いだ場合、候補の日付はもう使えない。
        OffsetDateTime effectiveAt = now;
        LocalDate today = JstBusinessDate.of(effectiveAt);
        if (!candidate.items().get(0).effectiveDate().equals(today)) {
            throw new IllegalStateException(
                    "候補の生効日（" + candidate.items().get(0).effectiveDate()
                            + "）が今日の日本業務日（" + today + "）と違います。"
                            + "日付が跨いだので、候補を作り直してからプレビューし直してください。");
        }

        String eventId = UUID.randomUUID().toString();
        byte[] rawBody = CatalogWireBuilder.publication(
                eventId, candidate.candidateId(), state.publisherEpoch(), reservation.revision(),
                preview.baseRevision(), preview.baseChecksum(),
                candidate.origin(), candidate.rollbackOfRevision(), candidate.mappingVersion(),
                effectiveAt, now, candidate.items());
        String rawSha = Sha256.hex(rawBody);
        String checksum = com.scrapmetalrecycling.util.CatalogCanonicalJson.checksumOf(rawBody);

        String publicationId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO public_price_publications "
                        + "(id, event_id, candidate_id, revision, base_revision, base_checksum, publisher_epoch, "
                        + " origin, rollback_of_revision, mapping_version, effective_at, published_at, checksum, "
                        + " status, reason, command_id, preview_id, reservation_id, "
                        + " actor_operator_id, actor_login_code, actor_name, actor_role, actor_capabilities) "
                        + "VALUES (?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, "
                        + "        'APPROVED', ?, ?, ?::uuid, ?::uuid, ?, ?, ?, ?, ?)",
                publicationId, eventId, candidate.candidateId(), reservation.revision(),
                preview.baseRevision(), preview.baseChecksum(), state.publisherEpoch(),
                candidate.origin(), candidate.rollbackOfRevision(), candidate.mappingVersion(),
                effectiveAt, now, checksum, reason, commandId, preview.previewId(), reservation.id(),
                actor.operatorId(), actor.loginCode(), actor.name(), actor.role(), actor.capabilitySnapshot());

        int order = 0;
        for (PublicPriceItemWire it : candidate.items()) {
            order++;
            jdbc.update("INSERT INTO public_price_publication_items "
                            + "(publication_id, public_item_id, slug, display_mode, price_low, price_high, unit, "
                            + " tax_included, effective_date, valid_until, item_order) "
                            + "VALUES (?::uuid, ?::uuid, ?, ?, ?, ?, ?, TRUE, ?, ?, ?)",
                    publicationId, it.publicItemId(), it.slug(), it.displayMode(),
                    it.priceLow(), it.priceHigh(), it.unit(), it.effectiveDate(), it.validUntil(), order);
        }

        // Outbox: 正本は<b>生バイト</b>。available_at で effectiveAt 到達前の発送を止める
        jdbc.update("INSERT INTO price_publish_outbox "
                        + "(id, publication_id, candidate_id, event_id, endpoint, raw_body, raw_body_sha256, "
                        + " checksum, revision, available_at, status) "
                        + "VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 'PUBLICATION', ?, ?, ?, ?, ?, 'PENDING')",
                UUID.randomUUID().toString(), publicationId, candidate.candidateId(), eventId,
                rawBody, rawSha, checksum, reservation.revision(), effectiveAt);

        jdbc.update("UPDATE public_price_previews SET status = 'CONSUMED', consumed_at = ?, "
                + "consumed_command_id = ? WHERE id = ?::uuid", now, commandId, preview.previewId());

        revisions.markConsumed(reservation.id(), publicationId);
        revisions.updateHead(eventId, "APPROVED", reservation.revision());

        log.info("publication を凍結: revision={} event={} actor={} bytes={} checksum={}",
                reservation.revision(), eventId, actor.loginCode(), rawBody.length, checksum);

        return new PublicationResult(publicationId, eventId, reservation.revision(),
                checksum, rawSha, rawBody.length, "APPROVED", effectiveAt);
    }

    // ========== 検査 ==========

    private void assertUsable(PublicationPreview preview, CurrentActor actor, OffsetDateTime now) {
        if (preview.isConsumed()) {
            throw new IllegalStateException("このプレビューは既に消費済みです。もう一度プレビューしてください。");
        }
        if (preview.isExpiredAt(now)) {
            throw new IllegalStateException(
                    "プレビューの有効期限（" + PublicationPreviewService.PREVIEW_TTL_MINUTES
                            + " 分）が切れています。もう一度プレビューしてください。");
        }
        if (!actor.operatorId().equals(preview.actorOperatorId())) {
            throw new IllegalStateException(
                    "プレビューを発行した本人だけが確認できます（発行者と確認者が違います）。");
        }
    }

    private void assertBaseUnchanged(PublicationPreview preview, WebsiteActiveState state) {
        if (state.publisherEpoch() != preview.publisherEpoch()) {
            throw new IllegalStateException("官网の publisherEpoch が変わりました。もう一度プレビューしてください。");
        }
        if (!java.util.Objects.equals(state.currentActiveRevision(), preview.baseRevision())) {
            throw new IllegalStateException("官网の active revision が変わりました。もう一度プレビューしてください。");
        }
        if (!java.util.Objects.equals(state.currentActiveChecksum(), preview.baseChecksum())) {
            throw new IllegalStateException("官网の active checksum が変わりました。もう一度プレビューしてください。");
        }
    }

    // ========== 参照 ==========

    private PublicationPreview loadPreview(String previewId) {
        Map<String, Object> r;
        try {
            r = jdbc.queryForMap("SELECT * FROM public_price_previews WHERE id = ?::uuid", previewId);
        } catch (org.springframework.dao.EmptyResultDataAccessException e) {
            throw new IllegalStateException("プレビューが見つかりません。もう一度プレビューしてください。");
        }
        return new PublicationPreview(
                str(r.get("id")), str(r.get("candidate_id")), str(r.get("candidate_checksum")),
                requiredLong(r.get("candidate_version"), "candidate_version"), str(r.get("mapping_version")),
                requiredLong(r.get("publisher_epoch"), "publisher_epoch"),
                requiredLong(r.get("base_revision"), "base_revision"), str(r.get("base_checksum")),
                str(r.get("diff_hash")), requiredLong(r.get("actor_operator_id"), "actor_operator_id"),
                str(r.get("actor_login_code")),
                ts(r.get("issued_at")), ts(r.get("expires_at")),
                str(r.get("status")), List.of());
    }

    private java.util.Optional<PublicationResult> findPublicationByCommandId(String commandId) {
        List<PublicationResult> rows = jdbc.query(
                "SELECT p.id, p.event_id, p.revision, p.checksum, p.status, p.effective_at, "
                        + "       o.raw_body_sha256, octet_length(o.raw_body) AS body_len "
                        + "FROM public_price_publications p "
                        + "LEFT JOIN price_publish_outbox o ON o.publication_id = p.id "
                        + "WHERE p.command_id = ?",
                (rs, i) -> new PublicationResult(
                        rs.getString("id"), rs.getString("event_id"), rs.getLong("revision"),
                        rs.getString("checksum"), rs.getString("raw_body_sha256"),
                        rs.getInt("body_len"), rs.getString("status"),
                        rs.getObject("effective_at", OffsetDateTime.class)),
                commandId);
        return rows.stream().findFirst();
    }

    /** 確認の結果。価格本文は返さない（画面はプレビューで既に全 18 項を見ている） */
    public record PublicationResult(
            String publicationId,
            String eventId,
            long revision,
            String checksum,
            String rawBodySha256,
            int rawBodyBytes,
            String status,
            OffsetDateTime effectiveAt) {
    }
}
