package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergePreviewDTO;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeResultDTO;
import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeSideDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import com.scrapmetalrecycling.entity.CustomerMerge;
import com.scrapmetalrecycling.entity.CustomerPrepaidBalance;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.CustomerMergeMapper;
import com.scrapmetalrecycling.mapper.CustomerPrepaidBalanceMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 顧客統合ウィザード（F4 Part3）。
 *
 * <h3>設計上の約束</h3>
 * <ul>
 *   <li><strong>手動のみ。</strong>重複候補の自動検出はしない — ドキュメントは
 *       両側を操作員が選ぶことを要求している。似ているという理由で機械が
 *       別人を統合すると、取消が無い以上取り返しがつかない。</li>
 *   <li><strong>付け替えるのは id 参照だけ。</strong>伝票・買掛金・出納帳などが
 *       記録した当時の顧客名（*_name）は絶対に書き換えない。あれは
 *       「その時そう記録した」という事実であって、マスタの現在値ではない。</li>
 *   <li><strong>取消は無い。</strong>だから理由が必須で、統合元の行と
 *       付け替え件数を customer_merges に残す。</li>
 *   <li>統合元は削除しない。merged_into_customer_id を立てて通常検索から外すだけ。</li>
 * </ul>
 */
@Service
@Slf4j
@Transactional
@RequiredArgsConstructor
public class CustomerMergeService {

    /**
     * 窓口の登録写真の 1 人あたり上限（V80）。<b>この定数がこの決め事の唯一の出どころ</b> ——
     * 登録写真を書く側（今後の {@code CustomerPortraitService}）も必ずここを読むこと。
     * DB には上限を書いていない（{@code UNIQUE(customer_id, sha256)} は重複だけを止める）ので、
     * 2 か所に数字が生えると、統合と登録で「何枚まで」が食い違う日が来る。
     */
    public static final int MAX_PORTRAITS_PER_CUSTOMER = 3;

    private final CustomerMapper customerMapper;
    private final CustomerMergeMapper mergeMapper;
    private final CustomerFormerIdentityMapper formerIdentityMapper;
    private final CustomerPrepaidBalanceMapper prepaidBalanceMapper;
    /** V74: 身分証写しの標記を引き継いだ事実を残す */
    private final CustomerIdDocumentAuditService idDocumentAudit;

    private static final ObjectMapper JSON = new ObjectMapper().registerModule(new JavaTimeModule());

    // ================================================================
    // プレビュー
    // ================================================================

    /**
     * 統合前の左右比較。UIはこれを見せて操作員に最終判断させる。
     * 食い違う支払条件などは conflicts に文章で並べる（統合先の値が残る）。
     */
    @Transactional(readOnly = true)
    public MergePreviewDTO preview(Long targetId, Long sourceId) {
        if (targetId == null || sourceId == null) {
            throw new IllegalArgumentException("統合元と統合先の顧客IDは必須です");
        }
        if (targetId.equals(sourceId)) {
            throw new IllegalArgumentException("同じ顧客同士は統合できません");
        }
        Customer target = requireCustomer(targetId, "統合先");
        Customer source = requireCustomer(sourceId, "統合元");

        MergeSideDTO targetSide = toSide(target);
        MergeSideDTO sourceSide = toSide(source);

        return MergePreviewDTO.builder()
                .source(sourceSide)
                .target(targetSide)
                .conflicts(collectConflicts(source, target, sourceSide, targetSide))
                .build();
    }

    private List<String> collectConflicts(Customer source, Customer target,
                                          MergeSideDTO sourceSide, MergeSideDTO targetSide) {
        List<String> conflicts = new ArrayList<>();

        if (source.getMergedIntoCustomerId() != null) {
            conflicts.add("統合元は既に統合済みです（統合先ID: " + source.getMergedIntoCustomerId() + "）");
        }
        if (target.getMergedIntoCustomerId() != null) {
            conflicts.add("統合先は既に統合済みです（統合先ID: " + target.getMergedIntoCustomerId() + "）");
        }

        // 支払条件は統合先の値が残る。片方だけの設定・食い違いは必ず知らせる
        if (differs(source.getDefaultPaymentMethod(), target.getDefaultPaymentMethod())) {
            conflicts.add("既定支払方法が異なります（統合元: " + display(source.getDefaultPaymentMethod())
                    + " / 統合先: " + display(target.getDefaultPaymentMethod())
                    + "）→ 統合先の値が残ります");
        }
        if (differs(source.getClosingDay(), target.getClosingDay())) {
            conflicts.add("締日が異なります（統合元: " + display(source.getClosingDay())
                    + " / 統合先: " + display(target.getClosingDay()) + "）→ 統合先の値が残ります");
        }
        if (differs(source.getPaymentDay(), target.getPaymentDay())) {
            conflicts.add("支払日が異なります（統合元: " + display(source.getPaymentDay())
                    + " / 統合先: " + display(target.getPaymentDay()) + "）→ 統合先の値が残ります");
        }
        if (sourceSide.getOpenPayables() > 0) {
            conflicts.add("統合元に未払いの買掛金が " + sourceSide.getOpenPayables()
                    + "件あります → 統合先に引き継がれます");
        }
        // V85 連絡先。統合は取り消せないので、主担当が入れ替わることは<b>押す前に</b>言う
        int sourceContacts = mergeMapper.countContactsOn(source.getId());
        if (sourceContacts > 0) {
            conflicts.add("統合元の連絡先 " + sourceContacts + "件は統合先へ移ります");
            if (mergeMapper.hasPrimaryContactOn(source.getId())
                    && mergeMapper.hasPrimaryContactOn(target.getId())) {
                conflicts.add("主担当が両方に居ます → 統合先の主担当が残り、統合元の主担当は"
                        + "「主担当ではない連絡先」として移ります");
            }
        }
        if (sourceSide.getPrepaidBalance() != null
                && sourceSide.getPrepaidBalance().compareTo(BigDecimal.ZERO) != 0) {
            conflicts.add("統合元の前払残高 " + sourceSide.getPrepaidBalance()
                    + "円は統合先の残高に合算されます");
        }
        return conflicts;
    }

    // ================================================================
    // 統合
    // ================================================================

    /**
     * 統合を実行する。取消は無い。
     *
     * @param targetId 統合先（参照が集約される側）
     * @param sourceId 統合元
     * @param reason   統合理由（必須）
     */
    public MergeResultDTO merge(Long targetId, Long sourceId, String reason, String operatorName) {
        if (targetId == null || sourceId == null) {
            throw new IllegalArgumentException("統合元と統合先の顧客IDは必須です");
        }
        if (targetId.equals(sourceId)) {
            throw new IllegalArgumentException("同じ顧客同士は統合できません");
        }
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("統合理由は必須です");
        }

        // デッドロック回避: 常に id 昇順でロックを取る
        Long firstId = Math.min(targetId, sourceId);
        Long secondId = Math.max(targetId, sourceId);
        customerMapper.selectByIdForUpdate(firstId);
        customerMapper.selectByIdForUpdate(secondId);

        Customer target = requireCustomer(targetId, "統合先");
        Customer source = requireCustomer(sourceId, "統合元");

        if (source.getMergedIntoCustomerId() != null) {
            throw new IllegalStateException("統合元は既に統合済みです: " + sourceId);
        }
        if (target.getMergedIntoCustomerId() != null) {
            throw new IllegalStateException("統合先は既に統合済みです: " + targetId);
        }

        // ---- 0) 前払残高の行ロック（買掛金の付け替えより前に取る） ----
        // 不変条件: 金銭系の行ロック順は【customers → customer_prepaid_balances →
        // purchase_payables】。PayableService.recordPayment が
        // 「前払 → 買掛金」の順でロックするため、統合側が買掛金を先に押さえると
        // 両者が互いのロックを待つデッドロックになる。順序をここで揃える。
        BigDecimal lockedSourcePrepaid = lockPrepaidRows(sourceId, targetId);

        String sourceSnapshot = toJson(source);

        // ---- 1) id 参照の付け替え（*_name スナップショットには触れない） ----
        Map<String, Integer> movedCounts = new LinkedHashMap<>();
        movedCounts.put("slips", mergeMapper.repointSlips(sourceId, targetId));
        movedCounts.put("slips_visitor", mergeMapper.repointSlipVisitors(sourceId, targetId));
        movedCounts.put("slip_legal_ledger", mergeMapper.repointSlipLegalLedger(sourceId, targetId));
        movedCounts.put("purchase_payables", mergeMapper.repointPurchasePayables(sourceId, targetId));
        movedCounts.put("purchase_payments", mergeMapper.repointPurchasePayments(sourceId, targetId));
        movedCounts.put("invoices", mergeMapper.repointInvoices(sourceId, targetId));
        movedCounts.put("shipments", mergeMapper.repointShipments(sourceId, targetId));
        movedCounts.put("customer_events", mergeMapper.repointCustomerEvents(sourceId, targetId));
        movedCounts.put("customer_billing_rules",
                mergeMapper.repointCustomerBillingRules(sourceId, targetId));
        movedCounts.put("payments", mergeMapper.repointPayments(sourceId, targetId));
        movedCounts.put("collection_logs", mergeMapper.repointCollectionLogs(sourceId, targetId));
        movedCounts.put("excel_buyer_aliases", mergeMapper.repointExcelBuyerAliases(sourceId, targetId));
        // 連鎖統合（A→B→C）で A の旧識別子が B に取り残されないように引き継ぐ
        movedCounts.put("customer_former_identities",
                mergeMapper.repointCustomerFormerIdentities(sourceId, targetId));
        // V74 身分証写し。付け替えないと、名寄せした瞬間に本人確認の記録が
        // 「統合済みで検索に出ない側」へ取り残される
        movedCounts.put("customer_id_documents",
                mergeMapper.repointCustomerIdDocuments(sourceId, targetId));
        movedCounts.put("customer_id_document_audit",
                mergeMapper.repointCustomerIdDocumentAudit(sourceId, targetId));
        // 預かり証件の紐付け先（attached_at は動かさない）。付け替えないと統合済み側を指したまま取り残される
        movedCounts.put("customer_id_document_intake",
                mergeMapper.repointCustomerIdDocumentIntake(sourceId, targetId));
        // 社名の国税庁点検の控え（主キー＝customer_id）。統合先に無いときだけ移す
        movedCounts.put("company_name_reviews",
                mergeMapper.repointCompanyNameReviews(sourceId, targetId));
        movedCounts.put("customer_id_scan_jobs",
                mergeMapper.repointCustomerIdScanJobs(sourceId, targetId));
        // 同じ面が両方に在ると UNIQUE 制約で移せない。上書きも削除もせず統合元に残し、
        // <b>枚数を見せる</b> —— 黙って残すと誰も気づかないまま検索に出ない側で眠る
        movedCounts.put("customer_id_documents_left_on_source",
                mergeMapper.countIdDocumentsOn(sourceId));

        // V85 連絡先（担当者）。付け替えないと、統合元の担当者と電話が
        // 「統合済みで開けない側」に取り残される —— 生き残った会社の担当者一覧は空のまま、
        // 例外も警告も出ない。法人の受付は名簿で人を確かめるので、確認そのものが無効になる。
        // ⚠️ この 2 本は順序が意味を持つ。降ろす → 移す（CustomerMergeMapper の Javadoc）。
        //    主担当は customer_id ごとに 1 人までの UNIQUE 索引があり、
        //    両方に居るまま移すと統合そのものが制約違反で落ちる。
        LocalDateTime contactsMergedAt = LocalDateTime.now();
        int demotedPrimaryContacts =
                mergeMapper.demoteMergedPrimaryContact(sourceId, targetId, contactsMergedAt);
        movedCounts.put("customer_contacts", mergeMapper.repointCustomerContacts(sourceId, targetId));
        movedCounts.put("customer_contact_audit",
                mergeMapper.repointCustomerContactAudit(sourceId, targetId));
        // 「移した件数」ではなく「主担当ではなくなった件数」。前端は成功の列に混ぜず別に警告する
        // —— 黙って降ろすと、画面は「主担当はこの人」と言い続けるのに中身が入れ替わる
        movedCounts.put("customer_contacts_primary_demoted", demotedPrimaryContacts);
        // V93/V94 カウンターの受付。署名は<b>残す側</b>なので、付け替えないと
        // その人の署名が「統合済みで検索に出ない側」へ取り残される（便 4 の署名別冊は法定の控え）
        movedCounts.put("counter_sessions",
                mergeMapper.repointCounterSessions(sourceId, targetId));
        movedCounts.put("counter_signatures",
                mergeMapper.repointCounterSignatures(sourceId, targetId));

        // V80 来場車両。付け替えないと「この車はこの人」の学習が統合元に取り残され、
        // 名寄せした翌日から同じ車が unknown に戻る（人が画面で積み上げた成果なので作り直せない）
        // ⚠️ この 3 本は順序が意味を持つ。足す → 消す → 残りを移す（CustomerMergeMapper の Javadoc）
        LocalDateTime mergedAt = LocalDateTime.now();
        movedCounts.put("vehicle_customer_links_folded",
                mergeMapper.foldVehicleCustomerLinks(sourceId, targetId, mergedAt));
        mergeMapper.deleteMergedVehicleCustomerLinks(sourceId, targetId);
        movedCounts.put("vehicle_customer_links",
                mergeMapper.repointVehicleCustomerLinks(sourceId, targetId));
        // V216 窓口の顔照合: 停止の申し出を先に運び、顔は統合先に無いときだけ運ぶ。残りと断った人の顔は消す
        movedCounts.put("customer_face_opt_outs", mergeMapper.repointCustomerFaceOptOuts(sourceId, targetId));
        mergeMapper.deleteMergedFaceOptOutLeftovers(sourceId);
        movedCounts.put("customer_faces", mergeMapper.repointCustomerFaces(sourceId, targetId));
        mergeMapper.deleteMergedFaceLeftovers(sourceId, targetId);
        // V223〔仮番〕引き留め（裁定 306）: 札・候補の答え・連絡・補録の「誰から」を統合先へ
        movedCounts.put("retention_watch_customers", mergeMapper.repointRetentionWatchCustomers(sourceId, targetId));
        movedCounts.put("retention_candidate_reviews", mergeMapper.repointRetentionCandidateReviews(sourceId, targetId));
        movedCounts.put("retention_contacts", mergeMapper.repointRetentionContacts(sourceId, targetId));
        movedCounts.put("competitor_quote_reports", mergeMapper.repointCompetitorQuoteReports(sourceId, targetId));
        movedCounts.put("retention_absence_episodes", mergeMapper.repointRetentionAbsenceEpisodes(sourceId, targetId));
        // V228〔仮番〕価格のお知らせの同意（裁定 306 第③便）: 畳む（断りが勝つ）→ 統合先に無ければ運ぶ → 残りを消す。記録は全部運ぶ
        movedCounts.put("price_notify_consents_folded", mergeMapper.foldPriceNotifyConsents(sourceId, targetId, mergedAt));
        movedCounts.put("price_notify_consents", mergeMapper.repointPriceNotifyConsents(sourceId, targetId));
        mergeMapper.deleteMergedPriceNotifyLeftovers(sourceId);
        movedCounts.put("price_notify_consent_events", mergeMapper.repointPriceNotifyConsentEvents(sourceId, targetId));
        movedCounts.put("customer_portraits",
                mergeMapper.repointCustomerPortraits(sourceId, targetId, MAX_PORTRAITS_PER_CUSTOMER));
        // 枠が足りず運べなかった分は統合元に残る。身分証写しと同じく<b>枚数を見せる</b>
        movedCounts.put("customer_portraits_left_on_source",
                mergeMapper.countPortraitsOn(sourceId));

        // ---- 2) 前払残高の合算（金銭。付け替えではなく足し込み） ----
        BigDecimal movedPrepaid = mergePrepaidBalance(sourceId, targetId, lockedSourcePrepaid);
        movedCounts.put("customer_prepaid_balances",
                movedPrepaid.compareTo(BigDecimal.ZERO) == 0 ? 0 : 1);

        // ---- 3) 身分証写しの標記を引き継ぐ（V74） ----
        carryIdDocumentMark(source, target);

        // ---- 3-b) Google 口コミのお願いの回数（V211）: 足して、時刻は遅いほう・統合元は 0（大王 11-14 卡答） ----
        // Customer エンティティはこの 2 列を持たないので updateById(source) が書き戻すことは無い
        mergeMapper.addGoogleReviewAsks(sourceId, targetId);
        mergeMapper.clearGoogleReviewAsks(sourceId);

        // ---- 4) 旧名・旧車号を統合先へ引き継ぐ（統合後も検索できるように） ----
        List<String> formerIdentities = recordFormerIdentity(source, target);

        // ---- 5) 統合元に印を付ける（行は消さない） ----
        source.setMergedIntoCustomerId(targetId);
        source.setMergedAt(LocalDateTime.now());
        source.setUpdatedAt(LocalDateTime.now());
        customerMapper.updateById(source);

        // ---- 5-b) 履歴退避の基線を統合先へ（V79）、そのうえでキャッシュ統計を再計算 ----
        // 退避スキーマの伝票は 1) の付け替えが届かない（凍結スナップショット）。関数が
        // merged_into_customer_id を辿って統合先へ算入し直すので、<b>印を立てた後</b>に呼ぶ。
        // 統合元の基線は 0 に戻る（本番: 統合済み旧行に 14 枚が残っていた）。
        int baselineMoved = source.getArchivedTransactions() != null ? source.getArchivedTransactions() : 0;
        customerMapper.recomputeArchivedBaseline();
        movedCounts.put("customer_archived_baseline", baselineMoved);
        // 統合先のキャッシュ統計を実データ（public の集計 + 基線）から再計算（既存の同期処理を再利用）
        customerMapper.syncAllTransactionStats();
        // 統合先に成立伝票が無いと sync は届かず、基線だけ増えて累計が古いまま残る（本番実測 108 人）。
        // ⚠️ updateById(source) より<b>後</b>に置くこと（理由は下の zeroOutSourceStats と同じ）
        customerMapper.resetCustomersWithoutSettledSlipsToBaseline();
        // syncAllTransactionStats は「伝票を持つ顧客」しか触らない。統合元は伝票を全部手放し
        // 基線も 0 に戻ったので対象外になり、統合前の合計を抱えたまま残る。明示的に落とす。
        // ⚠️ updateById(source) より<b>後</b>に置くこと — 前に置くと、source オブジェクトが
        //    抱えている統合前の累計（non-null なので SET 句に乗る）が updateById で書き戻る。
        //    V79 より前はこの順序が逆で、統合元の累計が消えていなかった。
        zeroOutSourceStats(sourceId);

        // ---- 6) 統合ログ ----
        CustomerMerge mergeLog = CustomerMerge.builder()
                .sourceCustomerId(sourceId)
                .targetCustomerId(targetId)
                .sourceSnapshotJson(sourceSnapshot)
                .movedCountsJson(toJson(movedCounts))
                .operatorName(operatorName)
                .reason(reason.trim())
                .createdAt(LocalDateTime.now())
                .build();
        mergeMapper.insert(mergeLog);

        log.info("顧客統合完了: source={}({}) → target={}({}) moved={} prepaid={} operator={} reason={}",
                sourceId, source.getName(), targetId, target.getName(),
                movedCounts, movedPrepaid, operatorName, reason);

        return MergeResultDTO.builder()
                .mergeId(mergeLog.getId())
                .sourceCustomerId(sourceId)
                .targetCustomerId(targetId)
                .movedCounts(movedCounts)
                .mergedPrepaidBalance(movedPrepaid)
                .formerIdentities(formerIdentities)
                .build();
    }

    /**
     * 統合元・統合先の前払残高行を先に押さえる（デッドロック回避）。
     *
     * <p>ロック順の不変条件: <strong>customers → customer_prepaid_balances →
     * purchase_payables</strong>。PayableService.recordPayment が
     * 「前払（selectForUpdate） → 買掛金（findOpenForUpdate）」の順で取るため、
     * 統合が買掛金を先に押さえると相互待ちになる。前払行同士も id 昇順で取る。</p>
     *
     * @return 統合元の前払残高（行が無ければ null）
     */
    private BigDecimal lockPrepaidRows(Long sourceId, Long targetId) {
        Long firstId = Math.min(sourceId, targetId);
        Long secondId = Math.max(sourceId, targetId);
        CustomerPrepaidBalance first = prepaidBalanceMapper.selectForUpdate(firstId);
        CustomerPrepaidBalance second = prepaidBalanceMapper.selectForUpdate(secondId);
        CustomerPrepaidBalance sourceRow = sourceId.equals(firstId) ? first : second;
        return sourceRow != null ? sourceRow.getBalance() : null;
    }

    /**
     * 前払残高の合算。金銭なので付け替え（UPDATE customer_id）ではなく
     * 「統合先に足して統合元の行を消す」。統合先に行が無い場合も
     * applyDelta の UPSERT が面倒を見る。
     *
     * @param lockedSourceBalance {@link #lockPrepaidRows} で取得済みの統合元残高
     *                            （行が無ければ null）。ロックは既に取れているので
     *                            ここで読み直さない。
     */
    private BigDecimal mergePrepaidBalance(Long sourceId, Long targetId,
                                           BigDecimal lockedSourceBalance) {
        if (lockedSourceBalance == null) {
            return BigDecimal.ZERO;
        }
        if (lockedSourceBalance.compareTo(BigDecimal.ZERO) == 0) {
            // 残高0でも行が残っていれば消す（統合元に前払行が残り続けるのを防ぐ）
            prepaidBalanceMapper.deleteById(sourceId);
            return BigDecimal.ZERO;
        }

        prepaidBalanceMapper.applyDelta(targetId, lockedSourceBalance);
        prepaidBalanceMapper.deleteById(sourceId);
        log.info("前払残高を統合: {}円 source={} → target={}", lockedSourceBalance, sourceId, targetId);
        return lockedSourceBalance;
    }

    /**
     * 統合元のキャッシュ統計を明示的に0へ落とす。
     *
     * <p>{@code syncAllTransactionStats} は slips を持つ顧客だけを更新するので、
     * 伝票を全部統合先へ渡した統合元はどの行にも一致せず、統合前の
     * 取引件数・総額・最終取引日を抱えたまま残る。統合済み顧客は通常検索に
     * 出ないとはいえ、監査でこの行を開いたときに「移したはずの金額」が
     * 二重に見えるのは事故のもとなので、ここで消す。</p>
     *
     * <p>MyBatis Plus の updateById は null フィールドを SET 句から落とすため、
     * last_transaction_at を NULL に戻すには UpdateWrapper の明示 set が要る。</p>
     */
    private void zeroOutSourceStats(Long sourceId) {
        customerMapper.update(null,
                new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                        .eq("id", sourceId)
                        .set("total_transactions", 0)
                        .set("total_amount", BigDecimal.ZERO)
                        .set("last_transaction_at", null)
                        // V79: 履歴退避の基線も統合先へ移した後なので 0/NULL へ。
                        // recompute_customer_archived_baseline() が既に 0 にしているが、
                        // 関数と Java の 2 か所が同じ事実を言う形にして片方の退行を見えるようにする
                        .set("archived_transactions", 0)
                        .set("archived_amount", BigDecimal.ZERO)
                        .set("archived_net_weight", BigDecimal.ZERO)
                        .set("archived_first_transaction_at", null)
                        .set("archived_last_transaction_at", null));
    }

    /**
     * 身分証写しの標記を統合先へ引き継ぐ（V74）。
     *
     * <p><b>統合先が既に標記を持っていれば何もしない</b> —— あちらの
     * 「いつ・誰が写しを取ったか」は本人確認の記録そのもので、上書きしてよい値ではない。
     * 統合先が空で統合元に在るときだけ移し、監査に {@code merge:from=<統合元ID>} を残す
     * （後から「この標記はどこから来たのか」を辿れるように）。</p>
     */
    /**
     * 本人確認の印<b>と中身</b>を統合先へ引き継ぐ。
     *
     * <p>🔴 以前はこの 3 列（いつ・誰が・何の証件で）だけを写していた。V74 で足した
     * {@code address} / {@code birth_date} と、V75 で「業務で使う確定値」として主档へ載せた
     * {@code id_document_no} は<b>付け替えも複写もされず</b>、
     * {@code merged_into_customer_id} が立って通常検索から外れる統合元に取り残されていた。</p>
     *
     * <p>結果、統合先は「本人確認済みの印」だけを持ち<b>確認した中身を持たない</b>行になる。
     * 統合元の印が紙のみ・標記のみで画像が無い場合、生きている行から
     * <b>証件番号・住所・生年月日を復元する手段がどこにも無い</b> ——
     * 数年後の照会で「コピーは取ったことになっているが、誰の何番の証件か分からない」になる。</p>
     *
     * <p>⚠️ <b>統合先に既に値がある列は上書きしない。</b> 統合先が現役の顧客で
     * 自分の住所を持っていることは普通にある。印の引き継ぎ条件（統合先が未コピー）とは
     * <b>別に</b>列ごとに判断する —— 「印は無いが住所はある」行が実在するため。</p>
     */
    private void carryIdDocumentMark(Customer source, Customer target) {
        var wrapper = new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                .eq("id", target.getId());
        boolean anything = false;

        // 印そのもの（いつ・誰が。この 2 列は 1 組で動かす）
        if (source.getIdDocumentCopiedAt() != null && target.getIdDocumentCopiedAt() == null) {
            // updateById は null 列を SET 句から落とすので UpdateWrapper で明示する
            wrapper.set("id_document_copied_at", source.getIdDocumentCopiedAt())
                    .set("id_document_copied_by", source.getIdDocumentCopiedBy());
            anything = true;
        }
        // 確認した中身。**印とは独立に**、統合先が空の列だけ埋める
        //
        // ⚠️ `id_document_type` を印の枝から出したのは 2026-09-04（自分で作った取りこぼし）。
        //    枝の中に置くと「統合先が印は持っているが種類は空」という行で黙って捨てられる。
        //    種類は住所や証件番号と同じ「確認した中身」なので、同じ規則で扱う。
        //    ⚠️ 同じ列を 2 か所で set すると SET 句が重複するので、枝の側からは必ず外すこと。
        anything |= carryIfTargetBlank(wrapper, "id_document_type",
                source.getIdDocumentType(), target.getIdDocumentType());
        anything |= carryIfTargetBlank(wrapper, "id_document_no",
                source.getIdDocumentNo(), target.getIdDocumentNo());
        anything |= carryIfTargetBlank(wrapper, "address",
                source.getAddress(), target.getAddress());
        if (source.getBirthDate() != null && target.getBirthDate() == null) {
            wrapper.set("birth_date", source.getBirthDate());
            anything = true;
        }

        if (!anything) return;
        customerMapper.update(null, wrapper);
        idDocumentAudit.record(target.getId(), null, null, "MARK", null,
                "merge:from=" + source.getId());
    }

    /** 統合元に値があり統合先が空のときだけ写す。戻り値は「書くものが増えたか」 */
    private boolean carryIfTargetBlank(
            com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer> wrapper,
            String column, String sourceValue, String targetValue) {
        if (sourceValue == null || sourceValue.isBlank()) return false;
        if (targetValue != null && !targetValue.isBlank()) return false;
        wrapper.set(column, sourceValue);
        return true;
    }

    /** 統合元の名前・車号・地域を統合先の旧識別子として記録する */
    private List<String> recordFormerIdentity(Customer source, Customer target) {
        List<String> recorded = new ArrayList<>();
        boolean hasName = source.getName() != null && !source.getName().isBlank();
        boolean hasPlate = source.getPlateNo() != null && !source.getPlateNo().isBlank();
        if (!hasName && !hasPlate) {
            return recorded;
        }

        formerIdentityMapper.insert(CustomerFormerIdentity.builder()
                .customerId(target.getId())
                .formerName(hasName ? source.getName() : null)
                .formerPlateNo(hasPlate ? source.getPlateNo() : null)
                .formerRegion(source.getRegion())
                .sourceCustomerId(source.getId())
                .createdAt(LocalDateTime.now())
                .build());

        if (hasName) recorded.add(source.getName());
        if (hasPlate) recorded.add(source.getPlateNo());
        return recorded;
    }

    // ================================================================
    // Helpers
    // ================================================================

    private Customer requireCustomer(Long id, String label) {
        Customer customer = customerMapper.selectById(id);
        if (customer == null) {
            throw new ResourceNotFoundException(label + "の顧客が見つかりません: " + id);
        }
        return customer;
    }

    private MergeSideDTO toSide(Customer c) {
        CustomerPrepaidBalance prepaid = prepaidBalanceMapper.selectById(c.getId());
        return MergeSideDTO.builder()
                .id(c.getId())
                .name(c.getName())
                .plateNo(c.getPlateNo())
                .region(c.getRegion())
                .features(c.getFeatures())
                .slipCount(c.getTotalTransactions() != null ? c.getTotalTransactions() : 0)
                .lastTransactionAt(c.getLastTransactionAt())
                .totalAmount(c.getTotalAmount() != null ? c.getTotalAmount() : BigDecimal.ZERO)
                // 件数（金額ではない）。UI は「N件」と表示する
                .openPayables(mergeMapper.countOpenPayables(c.getId()))
                .prepaidBalance(prepaid != null && prepaid.getBalance() != null
                        ? prepaid.getBalance() : BigDecimal.ZERO)
                .defaultPaymentMethod(c.getDefaultPaymentMethod())
                .closingDay(c.getClosingDay())
                .paymentDay(c.getPaymentDay())
                .build();
    }

    private static boolean differs(Object a, Object b) {
        if (a == null && b == null) return false;
        return a == null || !a.equals(b);
    }

    private static String display(Object value) {
        return value == null ? "未設定" : String.valueOf(value);
    }

    private static String toJson(Object value) {
        try {
            return JSON.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            // 監査ログのJSON化に失敗しても統合そのものは止めない（痕跡は残す）
            log.warn("統合ログのJSON化に失敗: {}", e.getMessage());
            return null;
        }
    }
}
