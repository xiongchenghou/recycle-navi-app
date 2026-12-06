package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.util.CatalogCanonicalJson;
import static com.scrapmetalrecycling.util.SqlValues.*;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.*;

/**
 * 服务端の二段確認の<b>一段目</b>（契約 admin-and-excel-workflows.md §2.1）。
 *
 * <p>前端の確認ダイアログは二段確認ではない。二段目は服务端の持続状態で強制する。
 * ここで発行する {@code previewId} は 10 分で失効し、1 回しか消費できず、
 * 発行時と同じ actor しか confirm できない。</p>
 *
 * <h2>候補と差異は「いつでも読める」が、提出可能な preview は違う</h2>
 * <p>未終結の正式事象がある間も、候補と 18 項の差異は<b>読み取り表示してよい</b>。
 * ただし提出可能な {@code previewId} は発行しない —— head を行ロックして確かめ、
 * 塞がっていれば busy と現在の event/status を返す。</p>
 */
@Service
@Slf4j
public class PublicationPreviewService {

    /** 契約が明示している有効期間 */
    public static final int PREVIEW_TTL_MINUTES = 10;

    private final JdbcTemplate jdbc;
    private final CurrentActorService actors;
    private final PublicPriceDraftService drafts;
    private final WebsiteActiveStateService activeState;
    private final PublicationRevisionService revisions;

    public PublicationPreviewService(JdbcTemplate jdbc,
                                     CurrentActorService actors,
                                     PublicPriceDraftService drafts,
                                     WebsiteActiveStateService activeState,
                                     PublicationRevisionService revisions) {
        this.jdbc = jdbc;
        this.actors = actors;
        this.drafts = drafts;
        this.activeState = activeState;
        this.revisions = revisions;
    }

    /**
     * 完全 18 項の差異。<b>変化した項目だけを返さない</b>（契約 §2.1）。
     * head が塞がっていても、これは読める。
     */
    @Transactional(readOnly = true)
    public List<PublicPriceDiffRow> diffAgainstActive(String candidateId) {
        PublicPriceCandidateView candidate = drafts.loadCandidate(candidateId);
        Map<String, Map<String, String>> active = activeItemsBySlug();

        List<PublicPriceDiffRow> rows = new ArrayList<>();
        for (PublicPriceItemWire it : candidate.items()) {          // 公開項目順
            Map<String, String> before = active.getOrDefault(it.slug(), Map.of());
            Map<String, String> after = fieldsOf(it);
            for (String field : PublicPriceDiffRow.FIELD_ORDER) {   // field 列挙順
                rows.add(new PublicPriceDiffRow(
                        it.publicItemId(), it.slug(), field, before.get(field), after.get(field)));
            }
        }
        return rows;
    }

    /**
     * 差異の決定的ハッシュ。preview に束縛し、confirm 時に 1 項でも違えば拒否する。
     * 並びは「公開項目順 → field 列挙順」で固定（契約 §2 の差異 digest と同じ規則）。
     */
    public String diffHash(List<PublicPriceDiffRow> rows) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < rows.size(); i++) {
            PublicPriceDiffRow r = rows.get(i);
            if (i > 0) sb.append(',');
            sb.append("{\"publicItemId\":\"").append(r.publicItemId())
              .append("\",\"slug\":\"").append(r.slug())
              .append("\",\"field\":\"").append(r.field())
              .append("\",\"activeValue\":").append(jsonOrNull(r.activeValue()))
              .append(",\"candidateValue\":").append(jsonOrNull(r.candidateValue()))
              .append('}');
        }
        sb.append(']');
        return CatalogCanonicalJson.differenceDigestOf(sb.toString());
    }

    /**
     * 提出可能な previewId を発行する。
     *
     * <p>ここは <b>head を行ロックする</b>ので、呼び出し側の事務が終わるまで
     * 他の発行・confirm は待たされる（single-flight）。</p>
     *
     * @throws PublicationRevisionService.PublicationBusyException 未終結の正式事象があるとき
     */
    @Transactional
    public PublicationPreview issue(String candidateId, jakarta.servlet.http.HttpServletRequest request) {
        CurrentActor actor = actors.requirePublisher(request);
        return issue(candidateId, actor);
    }

    @Transactional
    public PublicationPreview issue(String candidateId, CurrentActor actor) {
        actors.requirePublisher(actor);

        PublicPriceCandidateView candidate0 = drafts.loadCandidate(candidateId);
        boolean rollback = "ROLLBACK".equals(candidate0.kind());

        // 回滚は<b>過去に承認され実際に公開された凍結スナップショットの複製</b>であって、
        // 受控 60 と mapping から計算し直すものではない。だから MAPPING_REVIEW でも通す。
        // ここを塞ぐと「間違った価格を出したのに対応が未確認だから戻せない」になる。
        if (!rollback) {
            PublicPriceMappingStatus mapping = drafts.mappingStatus();
            if (!mapping.coversAllPublicItems()) {
                throw new IllegalStateException(
                        "MAPPING_REVIEW: 60→18 の対応が未確認（または 18 項を覆っていない）ため、"
                                + "提出可能なプレビューは発行しません。");
            }
            if (!candidate0.mappingVersion().equals(mapping.mappingVersion())) {
                throw new IllegalStateException(
                        "候補の mappingVersion（" + candidate0.mappingVersion() + "）が今の確認済み版（"
                                + mapping.mappingVersion() + "）と違います。候補を作り直してください。");
            }
        } else {
            // 代わりに「目標の複製になっているか」を厳しく見る（日付は比較しない）
            drafts.assertRollbackCoreMatchesTarget(candidateId, candidate0.rollbackOfRevision());
        }

        WebsiteActiveState state = activeState.requireBaseForFormalPublication();

        PublicationHeadState head = revisions.lockHead();
        if (head.isBusy()) {
            throw new PublicationRevisionService.PublicationBusyException(head);
        }

        // 陳腐化した草稿を<b>この事務の中で</b>拒否する（Codex 審査 #2）。
        // FOR SHARE で版本行を押さえるので、この後に価格が動くことはこの事務内では起こらない
        drafts.assertCandidateNotStale(candidate0);

        PublicPriceCandidateView candidate = candidate0;
        if (rollback && candidate.rollbackOfRevision() != null
                && state.currentActiveRevision() != null
                && candidate.rollbackOfRevision() >= state.currentActiveRevision() + 1) {
            // 自指・未来の目標をここでも止める（DB の CHECK は最後の砦）
            throw new IllegalStateException(
                    "回滚目標 revision " + candidate.rollbackOfRevision()
                            + " は新しい revision より小さくなりません。");
        }

        List<PublicPriceDiffRow> diff = diffAgainstActive(candidateId);
        String diffHash = diffHash(diff);

        String previewId = UUID.randomUUID().toString();
        OffsetDateTime now = OffsetDateTime.now();
        OffsetDateTime expires = now.plusMinutes(PREVIEW_TTL_MINUTES);

        jdbc.update("INSERT INTO public_price_previews "
                        + "(id, candidate_id, candidate_checksum, candidate_version, mapping_version, "
                        + " publisher_epoch, base_revision, base_checksum, diff_hash, "
                        + " actor_operator_id, actor_login_code, actor_name, actor_role, actor_capabilities, "
                        + " issued_at, expires_at, status) "
                        + "VALUES (?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED')",
                previewId, candidateId, candidate.checksum(), candidate.candidateVersion(),
                candidate.mappingVersion(), state.publisherEpoch(),
                state.currentActiveRevision(), state.currentActiveChecksum(), diffHash,
                actor.operatorId(), actor.loginCode(), actor.name(), actor.role(), actor.capabilitySnapshot(),
                now, expires);

        log.info("提出可能プレビューを発行: preview={} candidate={} actor={} base={}",
                previewId, candidateId, actor.loginCode(), state.currentActiveRevision());

        return new PublicationPreview(previewId, candidateId, candidate.checksum(),
                candidate.candidateVersion(), candidate.mappingVersion(),
                state.publisherEpoch(), state.currentActiveRevision(), state.currentActiveChecksum(),
                diffHash, actor.operatorId(), actor.loginCode(), now, expires, "ISSUED", diff);
    }

    // ========== 内部 ==========

    /**
     * 「今 官网で見えている 18 項」。官网 active revision と同じ revision の、
     * こちらの DELIVERED publication の凍結値を使う。
     * 初回発布（まだ 1 度も届けていない）なら空 —— 全項目が「新規」として出る。
     */
    private Map<String, Map<String, String>> activeItemsBySlug() {
        Optional<WebsiteActiveState> state = activeState.latestObservation();
        if (state.isEmpty() || state.get().currentActiveRevision() == null) {
            return Map.of();
        }
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT pi.* FROM public_price_publication_items pi "
                        + "JOIN public_price_publications p ON p.id = pi.publication_id "
                        + "WHERE p.revision = ? AND p.status = 'DELIVERED' ORDER BY pi.item_order",
                state.get().currentActiveRevision());

        Map<String, Map<String, String>> out = new LinkedHashMap<>();
        for (Map<String, Object> r : rows) {
            Map<String, String> f = new LinkedHashMap<>();
            f.put("displayMode", str(r.get("display_mode")));
            f.put("priceLow", str(r.get("price_low")));
            f.put("priceHigh", str(r.get("price_high")));
            f.put("unit", str(r.get("unit")));
            f.put("taxIncluded", "true");
            f.put("effectiveDate", str(r.get("effective_date")));
            f.put("validUntil", str(r.get("valid_until")));
            out.put(str(r.get("slug")), f);
        }
        return out;
    }

    private Map<String, String> fieldsOf(PublicPriceItemWire it) {
        Map<String, String> f = new LinkedHashMap<>();
        f.put("displayMode", it.displayMode());
        f.put("priceLow", it.priceLow() == null ? null : it.priceLow().toString());
        f.put("priceHigh", it.priceHigh() == null ? null : it.priceHigh().toString());
        f.put("unit", it.unit());
        f.put("taxIncluded", "true");
        f.put("effectiveDate", it.effectiveDate().toString());
        f.put("validUntil", it.validUntil().toString());
        return f;
    }

    private String jsonOrNull(String v) {
        return v == null ? "null" : "\"" + v.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }
}
