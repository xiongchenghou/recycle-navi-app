package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.util.CatalogCanonicalJson;
import com.scrapmetalrecycling.util.CatalogWireBuilder;
import com.scrapmetalrecycling.util.JstBusinessDate;
import static com.scrapmetalrecycling.util.SqlValues.*;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 受控 60 の価格から<b>完全 18 項</b>の公開草稿を作る。
 *
 * <h2>止まる条件（契約 PPS-DEC-014）</h2>
 * <p>60→18 の対応が未確認（{@code MAPPING_REVIEW}）なら、真実の草稿は<b>作らない</b>。
 * 名前で推測して埋めたり、占位で誤魔化したりしない —— 埋めた瞬間に
 * 「確認済みのふり」になり、後から見分けが付かなくなる。</p>
 *
 * <h2>価格の扱い（丸めない・钳零しない）</h2>
 * <p>公開価格は税込の<b>整数円</b>。対応商品の {@code unit_price} に小数が付いていたり、
 * 0 以下だったりしたら、その場で整批拒否する。四捨五入も切り捨ても 0 への丸めもしない
 * （契約 §6: 「负数、小数和异常零价不得静默舍入、钳零或发布」）。
 * 仕入は内税なので {@code unit_price} は税込 —— これが {@code taxIncluded=true} の根拠。</p>
 *
 * <h2>まだ業務確認が要る前提</h2>
 * <ul>
 *   <li><b>A1</b>: 公開価格 = 対応商品の {@code unit_price} をそのまま税込整数円として使う</li>
 *   <li><b>A2</b>: {@code validUntil} = 生効日の月末（金様と同じ形）。
 *       {@code app.public-price.valid-until-policy} で変えられる</li>
 * </ul>
 * <p>どちらも「決め」なので、mapping の確認と一緒に大王へ出す。</p>
 */
@Service
@Slf4j
public class PublicPriceDraftService {

    private final JdbcTemplate jdbc;
    private final String validUntilPolicy;
    /**
     * 自動刷新専用の<b>独立事務</b>。afterCommit フックから呼ばれるので、
     * 呼び出し元の（もう COMMIT 済みの）事務には乗れない。REQUIRES_NEW を明示する。
     */
    private final TransactionTemplate refreshTransaction;

    public PublicPriceDraftService(JdbcTemplate jdbc,
                                   PlatformTransactionManager transactionManager,
                                   @Value("${app.public-price.valid-until-policy:END_OF_MONTH}") String validUntilPolicy) {
        this.jdbc = jdbc;
        this.validUntilPolicy = validUntilPolicy;
        this.refreshTransaction = new TransactionTemplate(transactionManager);
        this.refreshTransaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    // ========== mapping の状態 ==========

    /** 確認済み mapping があるか。無ければ {@code MAPPING_REVIEW} */
    @Transactional(readOnly = true)
    public PublicPriceMappingStatus mappingStatus() {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT v.id, v.mapping_version, "
                        + "  (SELECT count(DISTINCT m.public_item_id) FROM public_price_mappings m "
                        + "    WHERE m.mapping_version_id = v.id) AS covered "
                        + "FROM public_price_mapping_versions v "
                        + "WHERE v.status = 'CONFIRMED' ORDER BY v.confirmed_at DESC NULLS LAST, v.id DESC LIMIT 1");
        if (rows.isEmpty()) {
            return PublicPriceMappingStatus.underReview();
        }
        Map<String, Object> r = rows.get(0);
        return new PublicPriceMappingStatus(true,
                (String) r.get("mapping_version"),
                ((Number) r.get("covered")).intValue());
    }

    /** 受控 60 の今の全体価格版本 */
    @Transactional(readOnly = true)
    public long currentPriceVersion() {
        Long v = jdbc.queryForObject(
                "SELECT global_price_version FROM controlled_price_state WHERE id = 1", Long.class);
        return v == null ? 0L : v;
    }

    /**
     * 候補の {@code sourceVersion} が今の受控 60 全体価格版本と一致しているかを
     * <b>呼び出し元の事務の中で</b>確かめる（Codex 審査 #2）。
     *
     * <p>{@code FOR SHARE} で版本行を読むので、この事務が COMMIT するまで
     * {@code bumpGlobalPriceVersion}（UPDATE）は待たされる —— つまり
     * 「検査は通ったが、確認が終わる前に価格が動いていた」という隙間が構造的に無い。</p>
     *
     * <p><b>回滚候補は対象外</b>: 回滚は過去に官网で生きた凍結スナップショットの複製であって、
     * 受控 60 の現在価格から計算したものではない。内部価格が動いたからといって
     * 「間違った公開を戻す」道を塞ぐと、一番戻したいときに戻せなくなる。</p>
     *
     * @throws IllegalStateException 草稿が陳腐化しているとき
     */
    public void assertCandidateNotStale(PublicPriceCandidateView candidate) {
        if ("ROLLBACK".equals(candidate.kind())) {
            return;
        }
        Long current = jdbc.queryForObject(
                "SELECT global_price_version FROM controlled_price_state WHERE id = 1 FOR SHARE", Long.class);
        long now = current == null ? 0L : current;
        if (candidate.sourceVersion() != now) {
            throw new IllegalStateException(
                    "STALE_SOURCE_VERSION: この草稿は受控 60 の版本 " + candidate.sourceVersion()
                            + " から作られていますが、現在の版本は " + now + " です。"
                            + "草稿の後に価格が変わっています。最新の草稿でプレビューし直してください。");
        }
    }

    /**
     * 価格変化の後に完全 18 項の草稿を<b>自動で作り直す</b>（Codex 審査 #2）。
     *
     * <h2>失敗しても価格変更は失敗させない</h2>
     * <p>ここは価格変更の COMMIT 後（afterCommit）に走る派生処理。mapping 未確認なら
     * 静かに何もしない（真実の草稿は作れない —— PPS-DEC-014）。18 項のどれかが
     * 公開できない値（小数・0 以下）でも、それは<b>草稿側の門</b>で止まるべき話であって、
     * 価格変更そのものを巻き戻す理由にはならない。失敗は WARN で残す。
     * 陳腐化した旧草稿は preview / confirm の {@link #assertCandidateNotStale} が
     * 事務内で必ず拒否するので、自動刷新が失敗しても<b>古い価格が公開される穴は開かない</b>。</p>
     *
     * @return 生成した候補。作らなかった／作れなかったときは empty
     */
    public java.util.Optional<PublicPriceCandidateView> tryAutoRefresh(String origin) {
        try {
            return java.util.Optional.ofNullable(refreshTransaction.execute(status -> {
                if (!mappingStatus().coversAllPublicItems()) {
                    return null;   // MAPPING_REVIEW: 真実の草稿は作れない（正常系）
                }
                return generateDraft(origin, OffsetDateTime.now());
            }));
        } catch (RuntimeException e) {
            log.warn("公開草稿の自動刷新に失敗（価格変更自体は確定済み。"
                    + "旧草稿は preview/confirm の陳腐検査が拒否する）: {}", e.getMessage());
            return java.util.Optional.empty();
        }
    }

    // ========== 草稿の生成 ==========

    /**
     * 今の受控 60 の価格から完全 18 項の草稿を作り、保存して返す。
     *
     * <p>内部の改価はここまでしかしない —— <b>自動では発布しない</b>
     * （契約: 「内部商品价格变化只生成公开草稿，不自动公开」）。</p>
     *
     * @throws IllegalStateException mapping 未確認、18 項を覆っていない、価格が公開できない値
     */
    @Transactional
    public PublicPriceCandidateView generateDraft(String origin, OffsetDateTime generatedAt) {
        PublicPriceMappingStatus mapping = mappingStatus();
        if (!mapping.confirmed()) {
            throw new IllegalStateException(
                    "MAPPING_REVIEW: 受控 60 → 固定 18 の対応が未確認のため、真実の草稿は作れません。"
                            + "名前からの推測や占位での穴埋めは行いません（大王の確認待ち）。");
        }
        if (!mapping.coversAllPublicItems()) {
            throw new IllegalStateException(
                    "mapping 版 " + mapping.mappingVersion() + " が覆う公開項目は "
                            + mapping.mappedItemCount() + " 項で、18 項に足りません。"
                            + "部分公開はしないので草稿は作りません。");
        }

        LocalDate effectiveDate = JstBusinessDate.of(generatedAt);
        LocalDate validUntil = resolveValidUntil(effectiveDate);
        long sourceVersion = currentPriceVersion();

        List<PublicPriceItemWire> items = buildItems(mapping.mappingVersion(), effectiveDate, validUntil);

        String candidateId = UUID.randomUUID().toString();
        // checksum は「その候補の中身」を指す指紋。preview の束縛にも使う。
        // wire を実際に組んで計算するので、後で publication を組んだときと同じ規則になる。
        byte[] provisional = CatalogWireBuilder.shadowCandidate(
                UUID.randomUUID().toString(), candidateId,
                "00000000-0000-4000-8000-000000000000",   // 指紋計算用のダミー（保存しない）
                Math.max(sourceVersion, 1L), mapping.mappingVersion(), generatedAt, items);
        String checksum = CatalogCanonicalJson.checksumOf(provisional);

        long candidateVersion = nextCandidateVersion(mapping.mappingVersion(), sourceVersion);

        jdbc.update("INSERT INTO public_price_candidates "
                        + "(id, kind, source_version, mapping_version, candidate_version, checksum, origin, "
                        + " rollback_of_revision, generated_at) "
                        + "VALUES (?::uuid, 'DRAFT', ?, ?, ?, ?, ?, NULL, ?)",
                candidateId, sourceVersion, mapping.mappingVersion(), candidateVersion,
                checksum, origin, generatedAt);

        int order = 0;
        for (PublicPriceItemWire it : items) {
            order++;
            jdbc.update("INSERT INTO public_price_candidate_items "
                            + "(candidate_id, public_item_id, slug, display_mode, price_low, price_high, unit, "
                            + " tax_included, effective_date, valid_until, item_order) "
                            + "VALUES (?::uuid, ?::uuid, ?, ?, ?, ?, ?, TRUE, ?, ?, ?)",
                    candidateId, it.publicItemId(), it.slug(), it.displayMode(),
                    it.priceLow(), it.priceHigh(), it.unit(), it.effectiveDate(), it.validUntil(), order);
        }

        log.info("公開価格の草稿を生成: candidate={} sourceVersion={} mapping={} checksum={}",
                candidateId, sourceVersion, mapping.mappingVersion(), checksum);

        return new PublicPriceCandidateView(candidateId, "DRAFT", sourceVersion,
                mapping.mappingVersion(), candidateVersion, checksum, origin, null, generatedAt, items);
    }

    /**
     * shadow 候補を作る（Codex 審査 #4）。
     *
     * <p>DRAFT と同じ「受控 60 + 確認済み mapping」から 18 項を組むが、
     * wire は shadow 形（revision / base / origin を<b>載せない</b>）で、
     * {@code shadowEpoch} は<b>官网から観測した値</b>、{@code sourceVersion} は
     * 订单側の跨リセット連番。checksum は実際に送る wire から計算する。</p>
     *
     * @param shadowEpoch   官网の currentShadowEpoch（観測値。こちらで作らない）
     * @param sourceVersion price_shadow_state から払い出した連番
     * @return 候補と、Outbox に積むべき生バイト
     */
    @Transactional
    public ShadowCandidateBuild generateShadowCandidate(String shadowEpoch,
                                                        long sourceVersion,
                                                        OffsetDateTime generatedAt) {
        PublicPriceMappingStatus mapping = mappingStatus();
        if (!mapping.coversAllPublicItems()) {
            throw new IllegalStateException(
                    "MAPPING_REVIEW: 60→18 の対応が未確認のため、shadow 候補も作れません"
                            + "（真実の価格を対応なしに組むことはできない）。");
        }
        LocalDate effectiveDate = JstBusinessDate.of(generatedAt);
        LocalDate validUntil = resolveValidUntil(effectiveDate);
        List<PublicPriceItemWire> items = buildItems(mapping.mappingVersion(), effectiveDate, validUntil);

        String candidateId = UUID.randomUUID().toString();
        String eventId = UUID.randomUUID().toString();
        byte[] rawBody = CatalogWireBuilder.shadowCandidate(
                eventId, candidateId, shadowEpoch, sourceVersion,
                mapping.mappingVersion(), generatedAt, items);
        String checksum = CatalogCanonicalJson.checksumOf(rawBody);

        long candidateVersion = nextCandidateVersion(mapping.mappingVersion(), currentPriceVersion());
        jdbc.update("INSERT INTO public_price_candidates "
                        + "(id, kind, source_version, mapping_version, candidate_version, checksum, origin, "
                        + " rollback_of_revision, generated_at) "
                        + "VALUES (?::uuid, 'SHADOW', ?, ?, ?, ?, 'order_ui', NULL, ?)",
                candidateId, currentPriceVersion(), mapping.mappingVersion(), candidateVersion,
                checksum, generatedAt);
        int order = 0;
        for (PublicPriceItemWire it : items) {
            order++;
            jdbc.update("INSERT INTO public_price_candidate_items "
                            + "(candidate_id, public_item_id, slug, display_mode, price_low, price_high, unit, "
                            + " tax_included, effective_date, valid_until, item_order) "
                            + "VALUES (?::uuid, ?::uuid, ?, ?, ?, ?, ?, TRUE, ?, ?, ?)",
                    candidateId, it.publicItemId(), it.slug(), it.displayMode(),
                    it.priceLow(), it.priceHigh(), it.unit(), it.effectiveDate(), it.validUntil(), order);
        }
        log.info("shadow 候補を生成: candidate={} event={} shadowEpoch={} sourceVersion={} checksum={}",
                candidateId, eventId, shadowEpoch, sourceVersion, checksum);
        return new ShadowCandidateBuild(candidateId, eventId, checksum, sourceVersion, rawBody);
    }

    /** shadow 候補の生成結果。rawBody が Outbox の正本になる */
    public record ShadowCandidateBuild(String candidateId, String eventId, String checksum,
                                       long sourceVersion, byte[] rawBody) {
    }

    /** 保存済みの候補を読み直す（confirm の直前に「変わっていないか」を見るため） */
    @Transactional(readOnly = true)
    public PublicPriceCandidateView loadCandidate(String candidateId) {
        Map<String, Object> c = jdbc.queryForMap(
                "SELECT * FROM public_price_candidates WHERE id = ?::uuid", candidateId);
        List<PublicPriceItemWire> items = jdbc.query(
                "SELECT * FROM public_price_candidate_items WHERE candidate_id = ?::uuid ORDER BY item_order",
                (rs, i) -> new PublicPriceItemWire(
                        rs.getString("public_item_id"),
                        rs.getString("slug"),
                        rs.getString("display_mode"),
                        (Integer) rs.getObject("price_low"),
                        (Integer) rs.getObject("price_high"),
                        rs.getString("unit"),
                        rs.getObject("effective_date", LocalDate.class),
                        rs.getObject("valid_until", LocalDate.class)),
                candidateId);
        return new PublicPriceCandidateView(
                str(c.get("id")), str(c.get("kind")),
                requiredLong(c.get("source_version"), "source_version"),
                str(c.get("mapping_version")),
                requiredLong(c.get("candidate_version"), "candidate_version"),
                str(c.get("checksum")), str(c.get("origin")),
                lng(c.get("rollback_of_revision")),
                ts(c.get("generated_at")),
                items);
    }

    // ========== 内部 ==========

    /**
     * 18 項を組む。1 項でも作れなければ<b>整批で止める</b>（欠けた項目のまま公開しない）。
     */
    private List<PublicPriceItemWire> buildItems(String mappingVersion, LocalDate effectiveDate, LocalDate validUntil) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT i.public_item_id, i.slug, i.display_mode, i.unit, i.sort_order, "
                        + "       m.selection_rule, p.id AS product_id, p.name AS product_name, p.unit_price "
                        + "FROM public_price_items i "
                        + "LEFT JOIN public_price_mappings m ON m.public_item_id = i.public_item_id "
                        + "  AND m.mapping_version_id = (SELECT id FROM public_price_mapping_versions "
                        + "                              WHERE mapping_version = ?) "
                        + "LEFT JOIN products p ON p.id = m.product_id "
                        + "ORDER BY i.sort_order, p.id", mappingVersion);

        List<PublicPriceItemWire> items = new ArrayList<>();
        String currentId = null;
        String slug = null;
        String mode = null;
        String unit = null;
        BigDecimal best = null;
        String bestProduct = null;
        boolean sawMapping = false;

        for (Map<String, Object> r : rows) {
            String id = str(r.get("public_item_id"));
            if (currentId != null && !currentId.equals(id)) {
                items.add(finishItem(currentId, slug, mode, unit, best, bestProduct, sawMapping,
                        effectiveDate, validUntil));
                best = null;
                bestProduct = null;
                sawMapping = false;
            }
            currentId = id;
            slug = str(r.get("slug"));
            mode = str(r.get("display_mode"));
            unit = str(r.get("unit"));

            Object price = r.get("unit_price");
            if (price != null) {
                sawMapping = true;
                BigDecimal p = (BigDecimal) price;
                // SINGLE でも GROUP_MAX でも「最も高い方を採る」で同じ結果になる
                // （SINGLE は行が 1 本しか無いため）。規則の違いは mapping 側で表現する。
                if (best == null || p.compareTo(best) > 0) {
                    best = p;
                    bestProduct = str(r.get("product_name"));
                }
            } else if (r.get("selection_rule") != null) {
                sawMapping = true;   // 対応は在るが商品側が引けない = 異常
            }
        }
        if (currentId != null) {
            items.add(finishItem(currentId, slug, mode, unit, best, bestProduct, sawMapping,
                    effectiveDate, validUntil));
        }
        if (items.size() != 18) {
            throw new IllegalStateException("固定 18 項が揃いません（実際 " + items.size() + " 項）");
        }
        return items;
    }

    private PublicPriceItemWire finishItem(String publicItemId, String slug, String mode, String unit,
                                           BigDecimal price, String productName, boolean mapped,
                                           LocalDate effectiveDate, LocalDate validUntil) {
        if (PublicPriceItemWire.MODE_QUOTE.equals(mode)) {
            // quote は価格を出さない。内部に対応商品が在っても載せない
            return new PublicPriceItemWire(publicItemId, slug, mode, null, null, unit, effectiveDate, validUntil);
        }
        if (!mapped || price == null) {
            throw new IllegalStateException(
                    "公開項目「" + slug + "」に対応する内部商品が引けません。"
                            + "18 項のうち 1 項でも欠けたら公開しません（部分公開の禁止）。");
        }
        // 小数は<b>丸めずに拒否</b>。0 以下も钳零せずに拒否
        if (price.stripTrailingZeros().scale() > 0) {
            throw new IllegalStateException(
                    "公開項目「" + slug + "」の元単価に小数があります（" + price + " / 商品: " + productName
                            + "）。公開価格は税込整数円なので、丸めずに整批で止めます。");
        }
        if (price.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalStateException(
                    "公開項目「" + slug + "」の元単価が " + price + " です（商品: " + productName
                            + "）。0 以下は钳零せずに整批で止めます。");
        }
        int yen = price.intValueExact();
        return new PublicPriceItemWire(publicItemId, slug, mode, yen, yen, unit, effectiveDate, validUntil);
    }

    /** A2: 既定は生効日の月末（金様と同じ形）。運用で変えられるように外に出しておく */
    private LocalDate resolveValidUntil(LocalDate effectiveDate) {
        return switch (validUntilPolicy) {
            case "END_OF_MONTH" -> effectiveDate.withDayOfMonth(effectiveDate.lengthOfMonth());
            case "SAME_DAY" -> effectiveDate;
            default -> throw new IllegalStateException(
                    "app.public-price.valid-until-policy が未知の値: " + validUntilPolicy);
        };
    }

    private long nextCandidateVersion(String mappingVersion, long sourceVersion) {
        Long max = jdbc.queryForObject(
                "SELECT COALESCE(max(candidate_version), 0) FROM public_price_candidates "
                        + "WHERE mapping_version = ? AND source_version = ?",
                Long.class, mappingVersion, sourceVersion);
        return (max == null ? 0L : max) + 1;
    }

    // ========== 回滚候補 ==========

    /**
     * 回滚できる過去の publication。
     *
     * <p><b>官网が実際に激活し、こちらに成功回執が残っているものだけ</b>を並べる
     * （契約 §6.1）。pending / failed-only / abandoned / cancelled / 未確認の履歴は出さない
     * —— 出してしまうと「戻したつもりが、そもそも一度も出ていない版だった」が起こる。</p>
     */
    @Transactional(readOnly = true)
    public List<RollbackTarget> listRollbackTargets(int limit) {
        return jdbc.query(
                "SELECT p.revision, p.checksum, p.effective_at, p.published_at, p.reason, "
                        + "       p.actor_login_code, r.applied_revision, r.responded_at "
                        + "FROM public_price_publications p "
                        + "JOIN price_publish_receipts r ON r.publication_id = p.id "
                        + "WHERE p.status = 'DELIVERED' "
                        + "  AND r.applied_revision = p.revision "
                        + "  AND r.data_commit_status = 'committed' "
                        + "ORDER BY p.revision DESC LIMIT ?",
                (rs, i) -> new RollbackTarget(
                        rs.getLong("revision"),
                        rs.getString("checksum"),
                        rs.getObject("effective_at", OffsetDateTime.class),
                        rs.getString("reason"),
                        rs.getString("actor_login_code")),
                limit);
    }

    /**
     * 回滚候補を作る。<b>目標の 18 項の身元と価格核心を逐項そのまま複製</b>し、
     * 日付だけ新しい JST 生効日で作り直す（契約 canonicalization.md §5 / §6.1）。
     *
     * <h2>なぜ mapping を要求しないのか</h2>
     * <p>回滚は<b>過去に承認され、実際に公開された凍結スナップショットの複製</b>であって、
     * 受控 60 と mapping から計算し直すものではない。だから {@code MAPPING_REVIEW} でも作れる。
     * ここを塞ぐと「間違った価格を出してしまったのに、対応が未確認だから戻せない」という
     * 一番困る状態になる。ただし<b>目標が本当に官网で生きた版であること</b>は厳しく見る。</p>
     *
     * @throws IllegalStateException 目標が存在しない／成功回執が無い／18 項が揃っていない
     */
    @Transactional
    public PublicPriceCandidateView generateRollbackCandidate(long targetRevision, OffsetDateTime generatedAt) {
        List<Map<String, Object>> found = jdbc.queryForList(
                "SELECT p.id, p.revision, p.mapping_version FROM public_price_publications p "
                        + "JOIN price_publish_receipts r ON r.publication_id = p.id "
                        + "WHERE p.revision = ? AND p.status = 'DELIVERED' "
                        + "  AND r.applied_revision = p.revision AND r.data_commit_status = 'committed'",
                targetRevision);
        if (found.isEmpty()) {
            throw new IllegalStateException(
                    "revision " + targetRevision + " は回滚の目標にできません。"
                            + "官网が実際に激活し、成功回執が残っている版だけが対象です"
                            + "（存在しない・一度も届いていない・失敗のまま、のいずれか）。");
        }
        String targetId = str(found.get(0).get("id"));
        String mappingVersion = str(found.get(0).get("mapping_version"));

        LocalDate effectiveDate = JstBusinessDate.of(generatedAt);
        LocalDate validUntil = resolveValidUntil(effectiveDate);

        // 目標の 18 項の<b>身元と価格核心</b>をそのまま複製。日付だけ作り直す
        List<PublicPriceItemWire> items = jdbc.query(
                "SELECT * FROM public_price_publication_items WHERE publication_id = ?::uuid "
                        + "ORDER BY item_order",
                (rs, i) -> new PublicPriceItemWire(
                        rs.getString("public_item_id"),
                        rs.getString("slug"),
                        rs.getString("display_mode"),
                        (Integer) rs.getObject("price_low"),
                        (Integer) rs.getObject("price_high"),
                        rs.getString("unit"),
                        effectiveDate,      // ← 新しい JST 業務日で作り直す（歴史の日付は複製しない）
                        validUntil),
                targetId);
        if (items.size() != 18) {
            throw new IllegalStateException(
                    "回滚目標の凍結項目が 18 項ではありません（" + items.size() + " 項）。");
        }

        long sourceVersion = currentPriceVersion();
        String candidateId = UUID.randomUUID().toString();
        byte[] provisional = CatalogWireBuilder.shadowCandidate(
                UUID.randomUUID().toString(), candidateId,
                "00000000-0000-4000-8000-000000000000",
                Math.max(sourceVersion, 1L), mappingVersion, generatedAt, items);
        String checksum = CatalogCanonicalJson.checksumOf(provisional);
        long candidateVersion = nextCandidateVersion(mappingVersion, sourceVersion);

        jdbc.update("INSERT INTO public_price_candidates "
                        + "(id, kind, source_version, mapping_version, candidate_version, checksum, origin, "
                        + " rollback_of_revision, generated_at) "
                        + "VALUES (?::uuid, 'ROLLBACK', ?, ?, ?, ?, 'rollback', ?, ?)",
                candidateId, sourceVersion, mappingVersion, candidateVersion,
                checksum, targetRevision, generatedAt);

        int order = 0;
        for (PublicPriceItemWire it : items) {
            order++;
            jdbc.update("INSERT INTO public_price_candidate_items "
                            + "(candidate_id, public_item_id, slug, display_mode, price_low, price_high, unit, "
                            + " tax_included, effective_date, valid_until, item_order) "
                            + "VALUES (?::uuid, ?::uuid, ?, ?, ?, ?, ?, TRUE, ?, ?, ?)",
                    candidateId, it.publicItemId(), it.slug(), it.displayMode(),
                    it.priceLow(), it.priceHigh(), it.unit(), it.effectiveDate(), it.validUntil(), order);
        }

        log.info("回滚候補を生成: candidate={} 目標 revision={} checksum={}",
                candidateId, targetRevision, checksum);
        return new PublicPriceCandidateView(candidateId, "ROLLBACK", sourceVersion, mappingVersion,
                candidateVersion, checksum, "rollback", targetRevision, generatedAt, items);
    }

    /**
     * 回滚候補が本当に目標の複製になっているかを、<b>比較すべき項目だけ</b>で確かめる。
     *
     * <p>比較するのは {@code publicItemId, slug, displayMode, priceLow, priceHigh, unit, taxIncluded}。
     * <b>日付は比較しない</b> —— 新しい生効日で作り直すのが仕様だから（契約 canonicalization.md §5:
     * 「歴史 target の日付は target equality に参加しない」）。</p>
     */
    @Transactional(readOnly = true)
    public void assertRollbackCoreMatchesTarget(String candidateId, long targetRevision) {
        List<Map<String, Object>> target = jdbc.queryForList(
                "SELECT pi.* FROM public_price_publication_items pi "
                        + "JOIN public_price_publications p ON p.id = pi.publication_id "
                        + "WHERE p.revision = ? ORDER BY pi.item_order", targetRevision);
        List<Map<String, Object>> candidate = jdbc.queryForList(
                "SELECT * FROM public_price_candidate_items WHERE candidate_id = ?::uuid ORDER BY item_order",
                candidateId);

        if (target.size() != 18 || candidate.size() != 18) {
            throw new IllegalStateException("回滚の比較には両側とも 18 項が必要です");
        }
        for (int i = 0; i < 18; i++) {
            Map<String, Object> t = target.get(i);
            Map<String, Object> c = candidate.get(i);
            for (String field : List.of("public_item_id", "slug", "display_mode",
                    "price_low", "price_high", "unit", "tax_included")) {
                if (!java.util.Objects.equals(str(t.get(field)), str(c.get(field)))) {
                    throw new IllegalStateException(
                            "回滚候補が目標と一致しません: " + str(t.get("slug")) + " の " + field
                                    + "（目標 " + str(t.get(field)) + " / 候補 " + str(c.get(field)) + "）");
                }
            }
        }
    }

    /** 回滚 picker の 1 行 */
    public record RollbackTarget(long revision, String checksum, OffsetDateTime effectiveAt,
                                 String reason, String actorLoginCode) {
    }
}
