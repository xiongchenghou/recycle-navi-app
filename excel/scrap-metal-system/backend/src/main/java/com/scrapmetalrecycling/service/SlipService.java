package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.exception.SlipConflictException;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.CashClosingRepository;
import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import com.scrapmetalrecycling.util.SlipItemScaleSource;
import com.scrapmetalrecycling.util.NameSearchKey;
import com.scrapmetalrecycling.util.SlipDeletionRule;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import com.scrapmetalrecycling.util.SlipPrintLabels;
import com.scrapmetalrecycling.util.SlipTaxCalculator;
import com.scrapmetalrecycling.util.PriceTaxMode;
import com.scrapmetalrecycling.util.SaleOrderPriceTaxMode;
import com.scrapmetalrecycling.util.SlipLineCalculator;
import com.scrapmetalrecycling.util.TaxMaterialClassification;
import com.scrapmetalrecycling.util.DeductionGate;
import com.scrapmetalrecycling.util.SlipDeductionDecision;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class SlipService {
    private static final com.fasterxml.jackson.databind.ObjectMapper TRANSACTION_JSON =
            new com.fasterxml.jackson.databind.ObjectMapper();

    private final SlipMapper slipMapper;
    private final SlipItemMapper slipItemMapper;
    private final ProductMapper productMapper;
    private final NotificationService notificationService;
    private final com.scrapmetalrecycling.mapper.CustomerMapper customerMapper;
    private final com.scrapmetalrecycling.mapper.CashLedgerEntryMapper cashLedgerEntryMapper;
    private final SlipAuditService slipAuditService;
    /** 便4: 法定台帳。保存点で 1 行を置く（印刷点ではない・裁定 18） */
    private final SlipLegalLedgerService legalLedger;
    private final CashManagementService cashManagementService;
    private final InventoryService inventoryService;
    private final VbaSyncLogMapper vbaSyncLogMapper;
    private final SlipNoReservationMapper slipNoReservationMapper;
    /** 作廃時に補打キューの死に行を閉じるためだけに使う（{@link #closePrintTasksForVoidedSlip}） */
    private final com.scrapmetalrecycling.mapper.PrintTaskMapper printTaskMapper;
    private final ShipmentService shipmentService;
    private final ReceivableEditGuard receivableEditGuard;
    /** 三連票へ刷る署名を引くだけ（V94）。書くのはカウンター側 */
    private final CounterSignatureService counterSignatures;
    private final SlipContinuationService continuations;
    /** 伝票 → 担当者（紙の「担当：○○ 様」）。本人確認書と同じ入口 */
    private final CounterSessionService counterSessions;
    private final com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;
    /**
     * push 時点の欠番検出（F5-B1）専用。<b>欠番の口径を二重定義しないため</b>に
     * F5 の検査SQL（{@code countGaps}/{@code findGaps}）をそのまま再利用する。
     * 作廃(VOID)は番号を占有する・飛行中の予約は欠番でない、という判定を
     * ここで書き直すと必ず F5 側とずれる。
     */
    private final com.scrapmetalrecycling.mapper.SyncHealthMapper syncHealthMapper;
    private final CashClosingRepository cashClosingRepository;

    @Autowired
    private CashBusinessLinkProjector cashBusinessLinkProjector;

    /** Web 主系统への切替日は運用設定。単体テストでは未注入でも従来どおり動く。 */
    @Autowired(required = false)
    private CompanySettingsMapper companySettingsMapper;

    /** 既存の多数の単体テストとの互換を保ちつつ、本番では全VBA書込みを監査する。 */
    @Autowired(required = false)
    private VbaWriteAuditService vbaWriteAuditService;

    /**
     * 物理削除後の番号回収を<b>同じ接続の savepoint</b>で走らせるため（BOARD #14・A の差し戻し）。
     * 回収の SQL が失敗すると PG の取引は abort し、同じ取引の中で例外を握っても commit が静かに rollback する
     * —— 画面は成功と言うのに伝票が消えない。savepoint なら失敗は savepoint まで戻るだけで、削除は commit される。
     * 手本は {@link SlipAuditService}（#276）。フィールド注入なのは {@code @RequiredArgsConstructor} を崩さないため
     * （DI 外の単体テストでは null ＝ savepoint なしで直接呼ぶ）。
     */
    @Autowired(required = false)
    private org.springframework.transaction.PlatformTransactionManager transactionManager;

    /**
     * G6（BOARD #35）: 保存が「証件で確かめた人 ≠ 選んだ顧客」を断るために受付を読む。
     * フィールド注入なのは {@code @RequiredArgsConstructor} を崩さないため（構築子を 2 つ書くと Spring が起きない）。
     * DI 外の単体テストでは null ＝ 検査しない。
     */
    @Autowired(required = false)
    private org.springframework.jdbc.core.JdbcTemplate counterJdbc;

    /**
     * 取引履歴の「証件」列（2026-10-10 v8・規格 §3.5）。一覧の 1 頁に態を載せるだけで、画像は運ばない。
     * フィールド注入なのは {@code @RequiredArgsConstructor} を崩さないため（構築子を 2 つ書くと Spring が起きない）。
     * DI 外の単体テストでは null ＝ 充填しない（DTO の項目が消えるだけで一覧は出る）。
     */
    @Autowired(required = false)
    private SlipIdEvidenceService slipIdEvidence;

    /**
     * 「⏸ 第2回待ち」の下書きから伝票を作るときの確かめと「誰が・いつ・何番」の印（V179・A 審査 #1088 ②）。
     * フィールド注入なのは {@code @RequiredArgsConstructor} を崩さないため（構築子を 2 つ書くと Spring が起きない）。
     * DI 外の単体テストでは null ＝ 確かめない。
     */
    @Autowired(required = false)
    private SlipDraftService slipDraftService;

    /**
     * 別収費用（裁定 138〔仮番〕）の付いた伝票を販売へ訂正させないため（費用は買取だけ・Codex 審査 #1149）。
     * フィールド注入なのは {@code @RequiredArgsConstructor} を崩さないため（構築子を 2 つ書くと Spring が起きない）。
     * DI 外の単体テストでは null ＝ 検査しない。
     */
    @Autowired(required = false)
    private com.scrapmetalrecycling.mapper.SlipOffChargeMapper slipOffChargeMapper;

    /**
     * 🔴 G6（BOARD #35・2.3 が発見）: 受付を名乗る保存は、その受付が<b>証件で一意に確かめた人</b>と
     * 違う顧客の伝票を作らせない。前端は保存の前に受付を読み直して止めるが、後端の保存が何も見ないと
     * 別人の伝票が先に出来てしまい、後の結び付け（attachSlip）が 409 で断っても伝票は別人のまま残る。
     *
     * <p>判断は {@link CounterSessionService#verifiedOtherPerson}（結び付け・「受け取る」の書き戻しと同じ 1 本。
     * ONE だけを別人の証拠にする）。受付の行を FOR UPDATE で押さえるので、保存と同じ取引の中で呼ぶ。</p>
     */
    /**
     * 🔴 客が iPad で確認した明細と伝票の金額が一致していなければ、初回の印刷・出納帳へ記入を止める
     * （大王 2026-09-27 営業中「客人确认的金额必须和最终金额一致」）。判断は {@link CounterSessionService#detailsConfirmBlock}。
     * iPad を使っていない伝票・まだ一度も確認していない受付は止めない。出口は受付条の「明細を送る」。
     */
    public void assertCustomerConfirmedDetails(Long slipId) {
        if (counterJdbc == null || slipId == null) return;
        // 強制印刷の判断は detailsConfirmBlock の中（出納帳への記入も同じ 1 本を読む）
        CounterSessionService.detailsConfirmBlock(counterJdbc, slipId).ifPresent(block -> {
            throw new CounterSessionService.CounterDetailsUnconfirmedException(slipId, block);
        });
    }

    private void assertQuickVisit(CreateSlipRequest request,Slip slip,List<SlipItem> items) {
        if(counterJdbc==null) return;
        java.util.UUID session=request.getCounterSessionId();
        if(session==null && slip.getId()!=null) session=CounterSessionService.sessionForSlip(counterJdbc,slip.getId()).orElse(null);
        if(session==null && slip.getId()!=null) {
            var frozen=counterJdbc.queryForList("SELECT session_id FROM slip_visit_verifications WHERE slip_id=?",java.util.UUID.class,slip.getId());
            if(!frozen.isEmpty()) session=frozen.getFirst();
        }
        if(session==null) return;
        new CounterQuickVisitService(counterJdbc).requireSaved(session,slip.getCustomerId(),
                slip.getPlateNo(),slip.getSlipType(),items,slip.getTotalAmount().longValue());
    }

    /** 印刷の門（P0 A）: この伝票の受付が待認なら 409 COUNTER_IDENTITY_PENDING。受付の無い伝票・取消の受付は通す */
    public void assertCounterIdentityDecided(Long slipId) {
        if (counterJdbc == null || slipId == null) return;
        if (CounterTransactionProfileService.isForcedPrint(counterJdbc, slipId)) return; // 署名なしで強制印刷（大王 2026-10-14）
        CounterSessionService.sessionForSlip(counterJdbc, slipId)
                .ifPresent(session -> CounterPendingIdentityService.requireDecided(counterJdbc, session));
    }

    /**
     * 🔴 署名なしで強制印刷（大王 2026-10-14「如果因为不知道什么原因不让打印，你得让我强制打印不带签字的…绝对强制，别再挡营业」）。
     * 受付を名乗る欄を全部消し、以降の受付・署名・表示資料・人違いの門を素通りさせる。主档は書かない。
     * <p>🔴 唯一の前提は<b>車番と顧客名が空でないこと</b>（大王 2026-10-14「哪怕是0号…哪怕是乱写…只要这两处不为空，就请允许我强制打印」）。
     * 顧客名は {@code @NotBlank} が守る。車番はここで守る —— 「0」は通す。普段の保存の口径は変えない。</p>
     * @return 強制印刷か
     */
    private static boolean forgetCounterWhenForced(CreateSlipRequest request) {
        if (!Boolean.TRUE.equals(request.getForcePrint())) return false;
        if (request.getPlateNo() == null || request.getPlateNo().isBlank()) {
            throw new IllegalArgumentException("強制印刷には車番が要ります（わからなければ 0）");
        }
        request.setCounterSessionId(null);
        request.setCounterPcTabKey(null);
        request.setCounterProfileChoiceRev(null);
        request.setCounterNameChoiceVersion(null);
        request.setCounterAccountSelectionVersion(null);
        request.setCounterVehicleVersion(null);
        return true;
    }

    private String counterMasterAddressOf(Long customerId) {
        Customer customer = loadCustomerOrNull(customerId);
        return customer == null ? null : customer.getAddress();
    }

    private void refuseSlipForAnotherPerson(java.util.UUID counterSessionId, Long customerId) {
        if (counterSessionId == null || counterJdbc == null) return;
        // 🔴 P0 A（大王 2026-10-10）: 署名後に誰かを PC で決める受付（待認）は、決まるまで正式保存しない（出口は画面の三択）
        CounterPendingIdentityService.requireDecided(counterJdbc, counterSessionId);
        Long verified = CounterSessionService.verifiedOtherPerson(counterJdbc, counterSessionId, customerId);
        if (verified != null) {
            throw CounterSessionService.CounterIdentityMismatchException.slipSave(verified, customerId);
        }
    }

    /**
     * 法定台帳へ 1 枚ぶん書く —— <b>同じ接続の savepoint（NESTED）の中で</b>（A の査読 2026-09-26）。
     *
     * <p>🔴 以前は同じ取引の中で try/catch していた。PostgreSQL は取引内の 1 文が失敗すると取引ごと abort し、
     * Spring は取引を rollback-only に印を付けるので、握っても<b>伝票の保存そのものが巻き戻っていた</b>
     * （ログは「伝票は保存済み」と言うのに、実際は残っていない）。#276 / #295 と同じ形。
     * savepoint なら失敗は savepoint まで戻るだけで、伝票は commit される。手本は {@link SlipAuditService}。</p>
     *
     * <p>落ちた分は {@code backfillMissing()} が後から拾えるので、番号と原因を残せば復旧できる
     * （裁定 §0.0「どの一歩も人が迂回できる」）。DI 外の単体テストでは transactionManager が null ＝ 直接呼ぶ。</p>
     */
    private void upsertLegalLedgerInSavepoint(Slip slip, SlipLegalLedgerService.Origin origin, String changedBy) {
        try {
            if (transactionManager == null) {
                legalLedger.upsertFor(slip.getId(), origin, changedBy);
                return;
            }
            org.springframework.transaction.support.TransactionTemplate savepoint =
                    new org.springframework.transaction.support.TransactionTemplate(transactionManager);
            savepoint.setPropagationBehavior(
                    org.springframework.transaction.TransactionDefinition.PROPAGATION_NESTED);
            savepoint.executeWithoutResult(status -> legalLedger.upsertFor(slip.getId(), origin, changedBy));
        } catch (Exception e) {
            log.error("伝票 No.{} は保存済み。法定台帳への記帳だけが失敗しました "
                    + "— 台帳の「未記帳」から拾えます: {}", slip.getSlipNo(), e.toString(), e);
        }
    }

    private static final BigDecimal HUNDRED = new BigDecimal("100");
    /** 在庫出荷だけ作れなかったときに画面へ出す一行（伝票自体は保存済み） */
    static final String OUTBOUND_FAILED_WARNING =
            "伝票は保存しました。在庫の出荷記録だけ作れませんでした — 在庫管理から出荷を作成してください";
    private static final Set<String> OUTSTANDING_ORDER_BLOCKED_STATES = Set.of(
            "COUNTING", "VARIANCE_PENDING", "BASELINE_CLOSED", "CLOSED_OK",
            "CLOSED_VARIANCE_SETTLED", "CLOSED_WITH_OPEN_VARIANCE");

    private record OutstandingOrderProjection(LocalDate transactionDate, String slipType,
                                              String paymentMethod, String status,
                                              BigDecimal totalAmount) { }

    private void guardNewOutstandingOrder(OutstandingOrderProjection after) {
        cashClosingRepository.lockOutstandingOrderMutationGuard();
        List<CashClosingRepository.OrderCloseBarrier> barriers =
                cashClosingRepository.lockExistingOrderCloseBarriers(Set.of(after.transactionDate()));
        if (cashClosingRepository.isOutstandingOrderProjection(null, after.transactionDate(),
                after.slipType(), after.paymentMethod(), after.status(), after.totalAmount())) {
            rejectOutstandingOrderMutationIfClosed(barriers, Set.of(after.transactionDate()));
        }
    }

    /** Account mutex -> existing periods -> persisted slip/payout reread -> exact transition. */
    private Slip guardOutstandingOrderTransition(
            Slip locator, LocalDate proposedDate, Function<Slip, OutstandingOrderProjection> afterFactory) {
        cashClosingRepository.lockOutstandingOrderMutationGuard();
        // Re-locate the mutable date after winning the global mutex, but do not row-lock yet:
        // period locks must precede the slip FOR UPDATE to match the payout path.
        LocalDate lockedAccountDate = cashClosingRepository.findOutstandingOrderDate(locator.getId());
        if (lockedAccountDate == null && locator.getTransactionDate() != null) {
            lockedAccountDate = locator.getTransactionDate().toLocalDate();
        }
        Set<LocalDate> lockDates = new java.util.TreeSet<>();
        if (lockedAccountDate != null) lockDates.add(lockedAccountDate);
        if (proposedDate != null) lockDates.add(proposedDate);
        List<CashClosingRepository.OrderCloseBarrier> barriers =
                cashClosingRepository.lockExistingOrderCloseBarriers(lockDates);

        CashClosingRepository.OutstandingOrderState state =
                cashClosingRepository.lockOutstandingOrderState(locator.getId());
        Slip freshProjection = state == null ? locator : Slip.builder()
                .id(state.slipId())
                .transactionDate(state.transactionDate().atStartOfDay())
                .slipType(state.slipType())
                .paymentMethod(state.paymentMethod())
                .status(state.status())
                .totalAmount(state.totalAmount())
                .build();
        LocalDate beforeDate = freshProjection.getTransactionDate().toLocalDate();
        boolean beforeOutstanding = state != null ? state.outstanding()
                : cashClosingRepository.isOutstandingOrderProjection(freshProjection.getId(),
                beforeDate, freshProjection.getSlipType(), freshProjection.getPaymentMethod(),
                freshProjection.getStatus(), freshProjection.getTotalAmount());
        OutstandingOrderProjection after = afterFactory.apply(freshProjection);
        boolean afterOutstanding = cashClosingRepository.isOutstandingOrderProjection(locator.getId(),
                after.transactionDate(), after.slipType(), after.paymentMethod(), after.status(),
                after.totalAmount());

        Set<LocalDate> affected = new java.util.TreeSet<>();
        if (beforeOutstanding && (!afterOutstanding || !beforeDate.equals(after.transactionDate()))) {
            affected.add(beforeDate);
        }
        if (afterOutstanding && (!beforeOutstanding || !after.transactionDate().equals(beforeDate))) {
            affected.add(after.transactionDate());
        }
        rejectOutstandingOrderMutationIfClosed(barriers, affected);
        return locator;
    }

    private void rejectOutstandingOrderMutationIfClosed(
            List<CashClosingRepository.OrderCloseBarrier> barriers, Set<LocalDate> affectedDates) {
        boolean closed = barriers.stream()
                .filter(barrier -> OUTSTANDING_ORDER_BLOCKED_STATES.contains(barrier.state()))
                .anyMatch(barrier -> affectedDates.stream().anyMatch(date ->
                        !date.isBefore(barrier.periodStart()) && !date.isAfter(barrier.periodEnd())));
        if (closed) {
            throw new CashControlException(org.springframework.http.HttpStatus.CONFLICT,
                    "CASH_ORDER_CLOSE_LOCKED",
                    "締め処理後の期間に属する現金仕入伝票は変更できません。"
                            + "対象期間の締め状況は「今日の現金業務」画面で確認してください。");
        }
    }

    /**
     * 「金額のみの調整行」で直接指定できる金額の絶対値上限。
     * 単価の上限（±9,999,999）と桁を揃える — 調整行は単価 1 円 × 数量ぶんの代替なので、
     * 片方だけ大きく開けても意味がない。
     */
    private static final BigDecimal MAX_MANUAL_AMOUNT = SlipLineCalculator.MAX_MANUAL_AMOUNT;
    // 内税逆算の 110 は SlipTaxCalculator に移設（V25）。伝票の消費税は
    // 仕入=内税／販売=外税で分岐するため、式をここに置くと必ず片方だけ直り忘れる。
    /** 伝票1枚あたりの品目上限（三連票の明細7行 — CreateSlipRequest の @Size と同値） */
    public static final int MAX_ITEMS_PER_SLIP = 7;

    /** 伝票番号予約の有効時間（時間）。これを超えた未使用予約は採番時に再利用される */
    /** 未使用予約が再利用可能になるまでの時間。F5 の欠番判定も同じ境界を使う（唯一の事実源） */
    public static final int RESERVATION_EXPIRY_HOURS = 24;

    /**
     * 欠番として数え始める伝票番号（運用起点）。<b>{@code SyncHealthService} の日次検査と
     * 同じプロパティ</b>を読む — push 時点検出だけ別の起点で数えると、同じ番号が
     * 「日次では無視・push では WARN」と食い違い、どちらを信じればよいか判らなくなる。
     * 日次側は SQL の {@code g.no >= #{gapFloor}} で、こちらは走査下端の押し上げで実現する
     * （等価）。既定 0 = 無制限。
     *
     * <p>コンストラクタ引数ではなくフィールド注入にしているのは {@code @RequiredArgsConstructor}
     * を崩さないため。DI 外で組んだ単体テストでは 0 のまま＝無制限になる。</p>
     */
    @org.springframework.beans.factory.annotation.Value("${app.sync-health.gap-floor-slip-no:0}")
    private int gapFloorSlipNo;

    // ========== 伝票状態機 ==========

    /**
     * 伝票ステータスの遷移防護。
     * 許可される遷移:
     *   SAVED → PRINTED → LEDGER_CONFIRMED（前進のみ。PRINTED は省略可 = SAVED→LEDGER_CONFIRMED も可）
     *   任意 → VOID（ただし VOID→VOID の二重作廃は不可）
     *   VOID → 復元(restore)のみ（restore() 側で個別に検証）
     * 違反時は IllegalStateException（GlobalExceptionHandler で HTTP 409）。
     */
    private void assertTransition(String from, String to) {
        String f = from != null ? from : "SAVED";
        boolean allowed = switch (to) {
            case "VOID" -> !"VOID".equals(f);
            case "PRINTED" -> "SAVED".equals(f);
            case "LEDGER_CONFIRMED" -> "SAVED".equals(f) || "PRINTED".equals(f);
            default -> false;
        };
        if (!allowed) {
            throw new IllegalStateException(
                    String.format("伝票ステータスを %s から %s へ変更することはできません。", f, to));
        }
    }

    // ========== 支払方法（V7） ==========

    /**
     * 有効な支払方法: CASH(現金)/MONTHLY(月結)/TRANSFER(振込)/PAY_LATER(後日払い・大王 2026-09-27)。
     * 後日払いは開単・編集でだけ選べる（印刷後の支払区分 {@link #VALID_PAYMENT_TYPES} には入れない）。
     */
    static final Set<String> VALID_PAYMENT_METHODS = Set.of("CASH", "MONTHLY", "TRANSFER",
            com.scrapmetalrecycling.util.PayLaterRule.METHOD);

    /**
     * 支払方法の正規化+検証。null/空文字は null を返す（呼び出し側がフォールバック決定）。
     * 不正値は IllegalArgumentException（GlobalExceptionHandler で HTTP 400）。
     */
    static String normalizeAndValidatePaymentMethod(String method) {
        if (method == null || method.isBlank()) return null;
        if (!VALID_PAYMENT_METHODS.contains(method)) {
            throw new IllegalArgumentException(
                    "paymentMethod は CASH/MONTHLY/TRANSFER/PAY_LATER のいずれかを指定してください: " + method);
        }
        return method;
    }

    /**
     * 有効な支払区分（印刷後ダイアログで確定する支払方法）。
     *
     * <p>W3 以前はここが CASH/TRANSFER の2値で、権威フィールド payment_method の3値と
     * 口径が食い違っていた。月結の伝票を印刷してもダイアログに「月結」が無いため、
     * {@code mirrorPaymentTypeToMethod} 側で「既に MONTHLY なら上書きしない」という回避を
     * 置くしかなく、結果として<b>打ち終わってから月結と分かった伝票を月結にする手段が
     * 画面に存在しなかった</b>。</p>
     *
     * <p>別名として {@code VALID_PAYMENT_METHODS} をそのまま指す。2つの白名単を
     * 別々に書くと必ずまた分岐する — 分岐した瞬間、片方でしか表現できない支払方法が
     * 生まれ、同じ回避コードが戻ってくる。</p>
     */
    private static final Set<String> VALID_PAYMENT_TYPES = Set.of("CASH", "MONTHLY", "TRANSFER");
    // ⚠️ 後日払い（PAY_LATER）だけは支払方法にあって支払区分に無い（大王 2026-09-27）。
    //    後日払いは紙に「未払 お支払予定日」を刷るので、刷った<b>後</b>に選ばせると紙と帳が食い違う。
    //    開単・編集（印刷の前）でだけ選べる —— ここへ足さないこと

    /**
     * 楽観ロック(V17)の競合メッセージ。GlobalExceptionHandler が IllegalStateException を 409 に変換する。
     *
     * <p>「画面を再読み込み」とは書かない — 伝票タブの状態は毎秒 localStorage に書き出されており、
     * 再読み込みすると古い版数がそのまま復元されるため、その手順では絶対に解消しない。
     * 実際に効く唯一の手順（タブを閉じて取引履歴から開き直す）だけを書く。</p>
     */
    private static final String CONFLICT_MSG =
            "この伝票は他の端末で更新されています。画面の再読み込みでは直りません。"
            + "このタブを閉じてから、取引履歴でこの伝票を開き直して、最新の内容を確認してください。";

    /**
     * 伝票更新の共通ガード（V17 楽観ロックの実効化）。
     *
     * <p>V17 で {@code @Version} を入れて以降、{@code slipMapper.updateById(slip)} は
     * 並行更新に負けると<b>例外を投げずに 0 行を返す</b>。返り値を見ない裸の呼び出しは
     * 「状態は変わっていないのに、出納帳・在庫・統計・監査ログだけ書けてしまう」
     * という分裂状態を黙って作る。ここで 0 なら投げ、クラス単位の {@code @Transactional} が
     * 同一トランザクション内の随伴書き込みごと巻き戻す — 分裂の代わりに素直な 409 を返す。</p>
     */
    private void updateSlipGuarded(Slip slip) {
        freezeDeductionIfPrinted(slip);
        if (slipMapper.updateById(slip) == 0) {
            throw new SlipConflictException(CONFLICT_MSG);
        }
    }

    /**
     * 印刷された伝票の「差し引くか否かの決定」を固める（扣税・裁定 61-2）。
     *
     * <p>🔴 <b>印刷取消では降りない。</b>押した瞬間に紙の数字で現金が出ているので、
     * その後に額を動かすと紙・現金箱・帳簿が食い違う。変えるには作廃して起こし直す。
     * {@code printedAt} に寄せられないのはそれが印刷取消で null に戻るから
     * （{@link #cancelPrint}）—— だから専用の時刻を持っている。</p>
     *
     * <p>⚠️ <b>ここに置いてあるのは、呼び出し点を 2 つ直すと必ず片方が腐るから。</b>
     * 印刷の印を付ける場所は本文中に 2 か所あり、将来 3 か所目が生える。
     * 「印刷済みの伝票を保存したら固まる」という形にしておけば、足し忘れようが無い。</p>
     *
     * <p>決定が無い伝票（補完機能より前の行＝{@code infoProvisionStatus} が NULL）は固めない。
     * 守るものが無いうえ、DB 側の {@code ck_slips_locked_needs_decision} が拒む。</p>
     */
    private void freezeDeductionIfPrinted(Slip slip) {
        if (slip == null || slip.getDeductionLockedAt() != null) {
            return;
        }
        if (slip.getInfoProvisionStatus() == null) {
            return;
        }
        if ("PRINTED".equals(slip.getStatus()) || "LEDGER_CONFIRMED".equals(slip.getStatus())) {
            slip.setDeductionLockedAt(LocalDateTime.now(JstBusinessDate.ZONE));
        }
    }

    /**
     * <b>NULL に戻す列がある更新は必ずこちらを通す。</b>
     *
     * <p>MyBatis Plus の既定更新戦略（{@code FieldStrategy.NOT_NULL}）は null のフィールドを
     * UPDATE の SET 句から落とす。つまり {@code slip.setXxx(null); updateById(slip);} は
     * 例外も出さず影響行数 1 で返りながら<b>その列だけ書かない</b> —— 呼び出し側からは成功に見え、
     * Mapper をモックした単体テストでは<b>原理的に見えない</b>。実 DB に書いて読み直すまで誰も気付かない。</p>
     *
     * <p>この形は本番で繰り返し踏んでいる（{@code ledger_confirmed_at} 42 件 /
     * {@code sale_confirmed_at} / 作廃復元の {@code cancelled_at} 1 件）。そのたびに呼び出し点で
     * {@link LambdaUpdateWrapper} を書き直してきたが、同じ判断が散らばっていると次の 1 か所が
     * また素の {@code updateById} で書かれる。<b>楽観ロックの扱いごとここに畳む。</b></p>
     *
     * <p>{@code updateById} と違い {@link com.baomidou.mybatisplus.annotation.Version} の
     * 自動加算は効かないので、version の条件・加算・in-memory 側の同期もここで行う
     * （画面は返り値の version を {@code savedSlipVersion} に入れて次の保存で送り返す）。</p>
     */
    private void updateSlipClearingNulls(Slip slip, java.util.function.Consumer<LambdaUpdateWrapper<Slip>> columns) {
        // updateSlipGuarded と同じ門を通す —— 入口が 2 つある以上、片方だけ門を持つと
        // 「復元で PRINTED に戻したときだけ決定が固まらない」という経路依存の穴になる。
        // 列を列挙する経路なので、固まった場合は自分で SET 句へ足すところまでやる。
        java.time.LocalDateTime lockedBefore = slip.getDeductionLockedAt();
        freezeDeductionIfPrinted(slip);
        LambdaUpdateWrapper<Slip> uw = new LambdaUpdateWrapper<Slip>().eq(Slip::getId, slip.getId());
        columns.accept(uw);
        if (lockedBefore == null && slip.getDeductionLockedAt() != null) {
            uw.set(Slip::getDeductionLockedAt, slip.getDeductionLockedAt());
        }
        Integer version = slip.getVersion();
        if (version != null) {
            uw.eq(Slip::getVersion, version).set(Slip::getVersion, version + 1);
        }
        if (slipMapper.update(null, uw) == 0) {
            throw new SlipConflictException(CONFLICT_MSG);
        }
        if (version != null) {
            slip.setVersion(version + 1);
        }
    }

    /**
     * 名義の 2 列（屋号の写し・番号を刷らない理由）を<b>NULL も含めて</b>今の選択で書く（V192〔仮番〕）。
     *
     * <p>屋号⇄個人の切り替えでは片方が NULL へ戻る。{@code updateById} は NULL を SET 句から落とすので、
     * 旧い屋号が残る／旧い PERSONAL が残る。しかも PERSONAL と屋号が同居すると
     * {@code ck_slips_personal_has_no_trade_name} が保存を拒む。だから 2 列を同時に、
     * {@link #updateSlipGuarded} より<b>前に</b>書く（同じトランザクション・版数の門は後の更新が担う）。</p>
     */
    private void writeSlipNameColumns(Slip slip) {
        slipMapper.update(null, new LambdaUpdateWrapper<Slip>().eq(Slip::getId, slip.getId())
                .set(Slip::getPrintedTradeName, slip.getPrintedTradeName())
                .set(Slip::getInvoiceNumberSuppressed, slip.getInvoiceNumberSuppressed()));
    }

    /**
     * 支払区分の正規化+検証。null/空文字は null（＝未指定）を返す。
     * 不正値は IllegalArgumentException（HTTP 400）。
     * 以前は検証が無く、任意の文字列が slips.payment_type にそのまま永続化されていた。
     * W3 で受け入れ値が payment_method と同じ3値になった。
     */
    private String normalizeAndValidatePaymentType(String type) {
        if (type == null || type.isBlank()) return null;
        if (!VALID_PAYMENT_TYPES.contains(type)) {
            throw new IllegalArgumentException(
                    "paymentType は CASH/MONTHLY/TRANSFER のいずれかを指定してください: " + type);
        }
        return type;
    }

    /**
     * Web仕入伝票の支払方法 — 明示値 > CASH。顧客既定は注文の選択ではない。
     *
     * <p>M1 以降、SALE（販売＝お金が入る）は無条件で CASH を返す。売り伝票は記帳できず
     * （{@code CashManagementService.confirmSlipToLedgerDetailed} が拒否する）買掛金にも
     * ならないため月結・振込は意味を持たないが、値だけが残ると画面と帳の口径が食い違って
     * 読めなくなる。不正値の検証は SALE でも先に通す — 黙って捨てない。</p>
     *
     */
    private String resolveCreatePaymentMethod(CreateSlipRequest request, String slipType) {
        String explicit = normalizeAndValidatePaymentMethod(request.getPaymentMethod());
        if ("SALE".equals(slipType)) return "CASH";
        return explicit != null ? explicit : "CASH";
    }

    /**
     * D2 印刷後ダイアログの支払区分 paymentType（CASH/MONTHLY/TRANSFER）を
     * 権威フィールド paymentMethod へ双方向ミラーする（Fix7 / W3）。
     *   - 記帳済み（LEDGER_CONFIRMED）伝票はミラーしない — 台帳スナップショットとの
     *     黙った乖離を防ぐ（乖離があれば警告ログのみ）
     *
     * <h2>Fix7b（MONTHLY を上書きしない）を撤去した理由と、その代償</h2>
     * <p>ダイアログが3値になり「月結を表現できない」という前提が消えたため、回避を外した。
     * 代償として<b>ダイアログの誤タップが月結を現金に落とせる</b>ようになる。
     * 画面側はこれを「伝票の現在の支払方法を既定選択にして、同じものを押せば no-op」
     * という形で抑えている（SlipForm / TransactionHistory の支払区分ダイアログ）。
     * <b>既定選択を外すと、この関数は静かに月結を壊す道具に戻る</b> — 1日60〜90回押す
     * ボタンなので、既定が無ければ必ず事故る。</p>
     *
     * <h2>顧客未登録の伝票を非現金にすることを止めない理由</h2>
     * <p>止めると「振込だから現金は出ていない」伝票が現金として点鈔に載り、その日の現金が
     * 伝票額ぶん合わなくなる。金が合わない方が、買掛金が立たないことより発見が遅れる。
     * 買掛金が立たない事実は記帳時に {@code CashManagementService.upsertPayableForSlip} が
     * 警告として返し、画面が出す。入口（非現金を選ばせない）は UI 側で塞ぐ。</p>
     * @return 変更した場合 true
     */
    private boolean mirrorPaymentTypeToMethod(Slip slip, String paymentType) {
        // null チェックを先に置く — Set.of(...) は contains(null) で NPE を投げる
        if (paymentType == null || !VALID_PAYMENT_TYPES.contains(paymentType)) {
            return false;
        }
        String current = slip.getPaymentMethod() != null ? slip.getPaymentMethod() : "CASH";
        // 後日払いは紙に「未払」を刷ってある。刷った後の支払区分で別の方法へ変えない（変えるなら伝票を直して刷り直す）
        if (com.scrapmetalrecycling.util.PayLaterRule.isPayLater(current)) {
            if (!paymentType.equals(current)) {
                log.info("後日払いの伝票は支払区分で変えません: slipNo={} paymentType={}", slip.getSlipNo(), paymentType);
            }
            return false;
        }
        // Fix7a: 記帳済みはミラー禁止（出納帳・買掛金は記帳時のスナップショットが権威）
        if ("LEDGER_CONFIRMED".equals(slip.getStatus())) {
            if (!paymentType.equals(current)) {
                log.warn("記帳済み伝票のため支払区分の変更を payment_method に反映しません" +
                                "（記帳を取消して再記帳してください）: slipNo={} paymentType={} paymentMethod={}",
                        slip.getSlipNo(), paymentType, current);
            }
            return false;
        }
        if (paymentType.equals(current)) {
            return false;
        }
        if (!"CASH".equals(paymentType) && slip.getCustomerId() == null) {
            log.warn("顧客未登録の伝票を非現金にしました。記帳しても買掛金は立ちません: " +
                            "slipNo={} paymentMethod={}→{}",
                    slip.getSlipNo(), current, paymentType);
        }
        slip.setPaymentMethod(paymentType);
        return true;
    }

    // ========== 伝票種別（PURCHASE=仕入＝お金が出る / SALE=販売＝お金が入る。M1） ==========

    /** 有効な伝票種別 */
    private static final Set<String> VALID_SLIP_TYPES = Set.of("PURCHASE", "SALE");

    /**
     * 取引履歴の絞り込み専用の疑似区分「要確認」。<b>永続化される値ではない</b>
     * （{@link #VALID_SLIP_TYPES} に入れてはいけない — 入れると slips.slip_type に
     * 書けてしまい、売買のどちらでもない第3の状態が帳簿に生まれる）。
     */
    static final String SUSPECT_SLIP_TYPE = "SUSPECT";

    /**
     * 伝票種別の正規化+検証。null/空文字は null（＝未指定）を返す。
     *
     * <p>以前は検証が無く、任意の文字列がそのまま slips.slip_type に永続化され得た。
     * とくに "sale" のような小文字は、後段の判定が全て {@code "SALE".equals(...)} な
     * ため<b>素通りして仕入扱い</b>になり、画面と DTO だけが「売」に見える。
     * 出納帳・買掛金・仕入集計の3つの防波堤を同時にすり抜ける、最も見つけにくい
     * 壊れ方なので、大文字化した上で許可値以外は 400 で弾く。</p>
     */
    private String normalizeAndValidateSlipType(String type) {
        if (type == null || type.isBlank()) return null;
        String normalized = type.trim().toUpperCase(java.util.Locale.ROOT);
        if (!VALID_SLIP_TYPES.contains(normalized)) {
            throw new IllegalArgumentException(
                    "slipType は PURCHASE/SALE のいずれかを指定してください: " + type);
        }
        return normalized;
    }

    /**
     * 取引時点の顧客区分を控えとして焼く（V42）。
     *
     * <p>顧客名の控え（{@code slips.customer_name}）と同じ思想 — マスタを後から直しても
     * 伝票は当時のままにする。これが無かったため、顧客が会社になった瞬間に過去の伝票まで
     * 法人に化けていた（2026-08-12 大王の指摘）。</p>
     *
     * <p>顧客が特定できなければ {@code null}（＝控えなし）。そこで「個人」に倒さないこと —
     * 「分からない」と「個人だと判定した」は違う。読み出し側は null を見て
     * 「現在のマスタからの推定」と明示する。</p>
     */
    /**
     * 紙に「担当：○○ 様」を刷る伝票か（法人の便だけ）。控え（V42）を先に見て、無い古い伝票は控えの社名から推す。
     * 🔴 個人の便に刷らない —— 担当者の出所は証件の OCR へ退くので、個人だと本人の名前が「担当」として出る。
     */
    private static boolean isCorporateSlip(Slip slip) {
        if (slip.getCustomerCategory() != null) return "CORPORATE".equals(slip.getCustomerCategory());
        return CustomerCategoryResolver.resolve(slip.getCustomerName(), null).category()
                == CustomerCategoryResolver.Category.CORPORATE;
    }

    /** 名前と登録番号からの推定だけ。🔴 VBA（Excel）経路はこれだけを使う —— 下の Web 用の順を持ち込まない（大王 2026-10-14・Q3 補足） */
    private String resolveCustomerCategorySnapshot(Customer c) {
        if (c == null) return null;
        return CustomerCategoryResolver.resolve(c.getName(), c.getInvoiceRegistration()).category().name();
    }

    /**
     * Web の開単の控え（裁定 Q3＋補足 大王 2026-10-14「老客户有类型就直接用」）: 開単で選んだ種別 ＞ 档案の種別 ＞ 名前からの推定。
     * 画面が見せている区分と同じ順（{@link CustomerCategoryResolver#isCorporate}）。
     * 🔴 <b>Web の create／update だけ</b>。VBA 経路は {@link #resolveCustomerCategorySnapshot} のまま —— 大王「Excel 时代的数据我会慢慢全部摒弃，
     * 着眼于 10 月份往后的数据，将来永远不会有 Excel 数据」で、Excel 由来の伝票には新しい口径を足さない。
     */
    private String resolveWebCustomerCategorySnapshot(String chosenKind, Customer c) {
        if (chosenKind != null) return chosenKind;
        if (c == null) return null;
        String kind = c.getCustomerKind() == null ? "" : c.getCustomerKind().trim();
        if (VALID_CUSTOMER_KINDS.contains(kind)) return kind;
        return resolveCustomerCategorySnapshot(c);
    }

    private static final java.util.Set<String> VALID_CUSTOMER_KINDS = java.util.Set.of("CORPORATE", "SOLE_PROPRIETOR", "INDIVIDUAL");

    /**
     * 🔴 開単で操作員が選んだ種別を、档案の種別が<b>空のときだけ</b>写し、変更履歴に「開単で記入」を残す（大王 2026-10-14・裁定 Q2「只补空白」）。
     * 既に種別がある客は変えない（種別を直すのは客户管理）。車号の補完と同じ savepoint で隔離 —— 失敗しても伝票の保存は止めない。
     */
    private void backfillCustomerKind(Long customerId, String chosenKind, String operatorName, String context) {
        if (customerId == null || chosenKind == null) return;
        customerStatsInSavepoint(() -> {
            int filled = customerMapper.fillCustomerKindIfBlank(customerId, chosenKind, LocalDateTime.now(JstBusinessDate.ZONE));
            if (filled == 0) return;
            log.info("客の種別が空だったので開単で選んだ種別を写した customerId={} kind={} ({})", customerId, chosenKind, context);
            // counterJdbc は JdbcTemplate そのもの（DI 外の単体テストでは null ＝ 履歴を書かない）
            if (counterJdbc != null) CustomerService.insertContactChange(counterJdbc, customerId, "customerKind", "", chosenKind,
                    operatorName, CustomerService.SOURCE_SLIP_ENTRY);
        }, "種別の補完 " + context);
    }

    /**
     * 顧客IDしか手元に無い経路用。
     * <b>既に顧客行を引いてある経路では {@link #resolveCustomerCategorySnapshot(Customer)} を使うこと</b> —
     * 同じ行を二度引かない（create は「顧客行は1回だけ引く」を守っており、テストが数を固定している）。
     */
    private String resolveCustomerCategorySnapshotById(Long customerId) {
        return resolveCustomerCategorySnapshot(loadCustomerOrNull(customerId));
    }

    /**
     * 情報未提供の差し引きを伝票へ反映する（扣税・裁定 E-6）。
     *
     * <p>🔴 <b>固まっている伝票には触らない</b>（裁定 61-2）。印刷した瞬間に紙の数字で現金が
     * 出ているので、後から額を動かすと紙・現金箱・帳簿が食い違う。変えるには作廃して起こし直す。</p>
     *
     * <p>🔴 <b>押されていなければ引かない</b>。条件が揃っていても、引くかどうかは操作員が
     * 客と話して決める（裁定 44-2）。ただし「未提供だった」という事実は引かなくても記録する。</p>
     */
    private void applyDeduction(Slip slip, String slipType, Customer customer,
                                CreateSlipRequest request) {
        if (slip.getDeductionLockedAt() != null) {
            return;
        }
        LocalDate businessDay = slip.getTransactionDate() != null
                ? slip.getTransactionDate().toLocalDate()
                : LocalDate.now(JstBusinessDate.ZONE);

        SlipDeductionDecision.Decision decision = SlipDeductionDecision.decide(
                slipType,
                deductionParty(customer, slip.getCustomerName()),
                businessDay,
                slip.getTotalAmount(),
                slip.getTaxAmount(),
                Boolean.TRUE.equals(request.getApplyTransitionalDeduction()));

        slip.setInfoProvisionStatus(decision.infoStatus());
        slip.setTotalAmount(decision.totalAmount());
        slip.setTaxAmount(decision.taxAmount());
        slip.setTransitionalRate(decision.rate());
        slip.setDeductionAmount(decision.deducted() ? decision.deduction().longValue() : 0L);
        // 理由は「未提供」のときだけ意味を持つ。揃っている客に理由が残ると帳簿が読めなくなる
        if (SlipDeductionDecision.NOT_PROVIDED.equals(decision.infoStatus())) {
            slip.setNotProvidedReason(request.getNotProvidedReason());
            slip.setNotProvidedNote(request.getNotProvidedNote());
        } else {
            slip.setNotProvidedReason(null);
            slip.setNotProvidedNote(null);
        }
    }

    /** 顧客マスタの売り先フラグ。顧客なし・フラグなしは false（＝仕入）に倒す。 */
    private static boolean isSalesPartner(Customer customer) {
        return customer != null && Boolean.TRUE.equals(customer.getIsSalesPartner());
    }

    /**
     * 差し引きの門に渡す材料を顧客行から作る（扣税）。
     *
     * <p>⚠️ 住所は <b>{@code customers.address}＝申告セット</b>を読む。証件から読んだ住所は
     * {@code customer_id_documents} 側に住んでおり、こちらへは入れない規律になっている
     * （入れると税理士 CSV から証件の住所が漏れ出す）。</p>
     *
     * <p>顧客が特定できていない伝票は「揃っていない」側に倒す —— 誰か分からない相手の
     * 氏名と住所が揃っているとは言えない。</p>
     */
    private static DeductionGate.Party deductionParty(Customer customer, String fallbackName) {
        if (customer == null) {
            return new DeductionGate.Party(false, null, fallbackName, null);
        }
        return new DeductionGate.Party(
                isSalesPartner(customer),
                customer.getInvoiceRegistration(),
                customer.getName() != null ? customer.getName() : fallbackName,
                customer.getAddress());
    }

    /**
     * 顧客行の取得。取れなければ null（伝票種別・支払方法とも既定にフォールバック）。
     * 顧客テーブルの一時障害で伝票の保存を落とさないため、例外は握って警告に落とす。
     */
    private Customer loadCustomerOrNull(Long customerId) {
        if (customerId == null) return null;
        try {
            return customerMapper.selectById(customerId);
        } catch (Exception e) {
            log.warn("顧客の取得に失敗（伝票種別・支払方法は既定にフォールバック）: {}", e.getMessage());
            return null;
        }
    }

    /**
     * 伝票種別の判定（M1）: <b>明示値 &gt; 顧客マスタの売り先フラグ &gt; PURCHASE</b>。
     *
     * <p>以前は「顧客名が販売先リストに完全一致するか」で決めていた。本番では
     * 富山繫/富山繁、北村金属/北村金属(株)、西田金属/西田金属株式会社 のような表記ゆれが
     * すべて仕入に落ち、正しく判定できていた額（¥245,675,168）の 2 倍以上、
     * 5.5 億円超を取りこぼしていた。売り（お金が入る）を買い（お金が出る）として
     * 当日の締めに入れると誤差は金額そのものの 2 倍になるため、
     * <b>名前は判定材料から完全に外す</b>。</p>
     *
     * <p>フラグは「既定」であって最終決定ではない。伝票画面のスイッチが明示値として
     * 上書きする（いつもは買っている相手への一回限りの売り、マスタを直す前の伝票）。</p>
     */
    private String resolveSlipType(String requested, Customer customer) {
        String explicit = normalizeAndValidateSlipType(requested);
        if (explicit != null) return explicit;
        return isSalesPartner(customer) ? "SALE" : "PURCHASE";
    }

    /** {@link #resolveSlipType(String, Customer)} の顧客ID版。明示値があれば顧客行は引かない。 */
    private String resolveSlipType(String requested, Long customerId) {
        String explicit = normalizeAndValidateSlipType(requested);
        if (explicit != null) return explicit;
        return isSalesPartner(loadCustomerOrNull(customerId)) ? "SALE" : "PURCHASE";
    }

    /**
     * その伝票に焼き付ける消費税率(%)を決める（V25）。優先順は
     * <b>伝票指定 &gt; 顧客既定(customers.sales_tax_rate) &gt; 会社既定 10%</b>
     * — 判定そのものは {@link SlipTaxCalculator#resolveRate} が唯一の口径。
     *
     * <p>顧客行を引くのは「販売 かつ 伝票指定が無い」ときだけ。仕入は内税10%固定で
     * 顧客既定を見ないし、伝票指定があればそれが最優先なので、どちらの場合も
     * 引いた行は捨てるだけになる（余計な SELECT を作らない）。</p>
     *
     * @param known 既に手元にある顧客行。あればこれを使い、SELECT を増やさない
     */
    private BigDecimal resolveTaxRate(String slipType, BigDecimal requested, Customer known, Long customerId) {
        if (!SlipTaxCalculator.isSale(slipType) || requested != null) {
            return SlipTaxCalculator.resolveRate(slipType, requested, null);
        }
        Customer customer = known != null ? known : loadCustomerOrNull(customerId);
        return SlipTaxCalculator.resolveRate(slipType, null, customer != null ? customer.getSalesTaxRate() : null);
    }

    /**
     * <b>更新時</b>の合計・消費税・税率の焼き付け（V25）。画面更新と VBA 更新で口径を1つにする。
     *
     * <p>{@code itemAmountSum} は明細金額の単純和 ＝ 仕入では税込合計、販売では税抜合計。
     * 焼き付ける {@code slip.totalAmount} は<b>どちらも税込</b>（実際にやり取りする額）。</p>
     *
     * <h2>旧伝票(tax_rate NULL)を勝手に外税へ化けさせない</h2>
     * <p>tax_rate NULL は「V25 より前に記録された伝票＝内税10%で確定済み」の意味。
     * 皮重の打ち間違いを直しただけで税方式が変わると、既に客に渡した紙・請求済みの額が
     * 遡って動く。だから<b>税率が明示されない限り、旧伝票は内税のまま・NULL のまま</b>残す。</p>
     *
     * <h2>ただし「SALE への訂正」は例外 — 外税で計算し直す</h2>
     * <p>仕入として記録された伝票を売りに訂正する場合、守るべき「過去の売り伝票」は
     * そもそも存在しない（前の姿は仕入）。訂正後は V25 以降に確定した売り伝票なので
     * 新しい規則＝外税で立てる。ここで内税を維持すると、税抜単価で入力された売りの
     * 受取額が消費税分だけ過少になる（売り 1 枚まるごと 10% の取りこぼし）。
     * 逆向き（SALE → PURCHASE の訂正）は内税が正しいので、compute が種別で自動的に戻す。</p>
     *
     * <p>税率の引き継ぎも同じ理由で分ける: 無指定なら既存税率を維持する（支払方法・
     * 伝票種別と同じ「無指定は既存維持」の契約。8% 等の伝票を再保存しただけで
     * 10% に戻さない）。ただし SALE への訂正では引き継がない — 仕入行に焼かれている
     * 10.00 は内税の定数であって、その相手に対する売りの税率ではないため。</p>
     *
     * @param applyFiveYenRounding 買いの合計を5円の倍数へ向下取整するか（大王の裁定 2026-08-21）。
     *                             呼び出し元が Web 更新なら true、VBA 更新なら false を渡す —
     *                             {@link #calculateAndBuildItem} と同じ理由（Excel 側に規則が無い）
     */
    private void applyUpdatedTotals(Slip slip, String oldSlipType, String newSlipType,
                                    Long customerId, BigDecimal itemAmountSum, BigDecimal requestedRate,
                                    boolean applyFiveYenRounding) {
        boolean convertedToSale = SlipTaxCalculator.isSale(newSlipType) && !SlipTaxCalculator.isSale(oldSlipType);

        if (slip.getTaxRate() == null && requestedRate == null && !convertedToSale) {
            // 旧伝票: 従来通りの内税。tax_rate は NULL のまま残す（既定値で補完しない）。
            // ⚠️ V25 前の旧伝票が「常に PURCHASE」とは限らない —
            // slip_type 自体は V3 からある列で、V25 前に記録された SALE 伝票も
            // tax_rate だけ NULL のまま残っている（このブランチを通る）。
            // 5円取整は買いだけの規則（大王の裁定 2026-08-21）なので、
            // ここでも newSlipType を見て PURCHASE のときだけ通す。
            boolean roundThisOne = applyFiveYenRounding && !SlipTaxCalculator.isSale(newSlipType);
            BigDecimal roundedSum = roundThisOne
                    ? SlipTaxCalculator.roundDownToFive(itemAmountSum) : itemAmountSum;
            slip.setTotalAmount(roundedSum);
            slip.setTaxAmount(SlipTaxCalculator.internalTax(roundedSum));
            return;
        }

        BigDecimal carried = convertedToSale ? null : slip.getTaxRate();
        BigDecimal rate = resolveTaxRate(newSlipType,
                requestedRate != null ? requestedRate : carried, null, customerId);
        slip.setTaxRate(rate);
        SlipTaxCalculator.Totals totals =
                computeItemTotals(newSlipType, itemAmountSum, slip.getItems(), rate, applyFiveYenRounding);
        slip.setTotalAmount(totals.totalAmount());
        slip.setTaxAmount(totals.taxAmount());
    }

    /**
     * 明細金額の単純和。{@link #applyUpdatedTotals} が期待する
     * 「仕入では税込合計・販売では税抜合計」そのもの。
     *
     * <p>明細を作り直さない経路（区分訂正）が再計算の元を得るために使う。
     * 金額のみの調整行（運賃・ダスト費の控除。負値）も素直に足す — 除くと
     * 控除が消えて合計が膨らむ。</p>
     */
    private BigDecimal sumItemAmounts(Slip slip) {
        if (slip.getItems() == null) return BigDecimal.ZERO;
        BigDecimal sum = BigDecimal.ZERO;
        for (SlipItem item : slip.getItems()) {
            if (item.getAmount() != null) sum = sum.add(item.getAmount());
        }
        return sum;
    }

    // ========== 查询方法 ==========

    @Transactional(readOnly = true)
    public List<SlipDTO> getTodaySlips() {
        List<Slip> slips = slipMapper.findTodaySlips();
        loadItemsBatch(slips);
        return toDTOList(slips);
    }

    /**
     * 外場タブの黄帯（D 草稿 2uR4VHGv・大王 2026-10-20「提醒，不拦」）: この車番で今日（JST の業務日）もう印刷した Web の伝票。
     * 印刷は止めない —— ここは読むだけ。車番が空なら空の一覧。
     * 車なしの印 {@code 0}（{@link com.scrapmetalrecycling.util.PlatePlaceholder}）も空: 車番ではないので「同じ車」にしない（#990 Codex P1）。
     */
    @Transactional(readOnly = true)
    public List<com.scrapmetalrecycling.dto.SamePlateSlipDTO> findPrintedTodayByPlate(String plateNo) {
        String plate = plateNo == null ? "" : plateNo.trim();
        if (plate.isEmpty() || com.scrapmetalrecycling.util.PlatePlaceholder.looksLikePlaceholder(plate)) return List.of();
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        List<Slip> slips = slipMapper.findPrintedByPlateBetween(plate, today.atStartOfDay(), today.plusDays(1).atStartOfDay());
        loadItemsBatch(slips);
        java.time.format.DateTimeFormatter hhmm = java.time.format.DateTimeFormatter.ofPattern("HH:mm");
        return slips.stream().map(s -> {
            List<SlipItem> items = s.getItems() == null ? List.of() : s.getItems();
            String name = items.stream().map(SlipItem::getProductName).filter(n -> n != null && !n.isBlank()).findFirst().orElse(null);
            return new com.scrapmetalrecycling.dto.SamePlateSlipDTO(s.getId(), s.getSlipNo(), s.getPrintedAt().format(hhmm), name,
                    items.size(), s.getTotalNetWeight(), s.getTotalAmount(), s.getSlipType());
        }).toList();
    }

    @Transactional(readOnly = true)
    public SlipDTO getById(Long id) {
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        loadItems(slip);
        SlipDTO dto = toDTO(slip);
        enrichNewCustomerFlag(List.of(dto));
        // 取引履歴の詳細は「最近の取引」から一覧の頁に居ない伝票へも切り替わる（裁定 260）。
        // 証明書の態を一覧と同じ口径で載せないと、詳細の「この伝票の証明書・署名」が
        // 一覧の絞り込み次第で消える。順は一覧と同じ（区分を使うので見分け材料の後）・失敗は握る
        List<SlipDTO> one = List.of(dto);
        enrichCustomerFacts(one);
        enrichIdEvidence(one);
        enrichScaleTakeModes(one);
        return dto;
    }

    @Transactional(readOnly = true)
    public SlipDTO getBySlipNo(Integer slipNo) {
        LambdaQueryWrapper<Slip> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(Slip::getSlipNo, slipNo);
        Slip slip = slipMapper.selectOne(wrapper);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: No." + slipNo);
        loadItems(slip);
        SlipDTO dto = toDTO(slip);
        enrichNewCustomerFlag(List.of(dto));
        return dto;
    }

    /**
     * 番号の一覧から伝票をまとめて引く（Excel v4 の拉回・全量）。作廃も状態つきで返す（Excel 側が
     * 台帳の行を「作廃」へ変えるため）。無い番号は黙って抜ける —— 呼び手が差を数える。
     * 明細は 1 回でまとめて読む（1 枚ずつ getBySlipNo を回すと頁 200 枚で 400 往復になる）。
     */
    @Transactional(readOnly = true)
    public List<SlipDTO> getBySlipNos(java.util.Collection<Integer> slipNos) {
        if (slipNos == null || slipNos.isEmpty()) return List.of();
        LambdaQueryWrapper<Slip> wrapper = new LambdaQueryWrapper<>();
        wrapper.in(Slip::getSlipNo, slipNos).orderByAsc(Slip::getSlipNo);
        List<Slip> found = slipMapper.selectList(wrapper);
        loadItemsBatch(found);
        return toDTOList(found);
    }

    @Transactional(readOnly = true)
    public List<SlipDTO> search(String customerName, String plateNo, LocalDateTime dateFrom, LocalDateTime dateTo) {
        List<Slip> slips = slipMapper.searchSlips(customerName, plateNo, dateFrom, dateTo);
        loadItemsBatch(slips);
        return toDTOList(slips);
    }

    /**
     * 前回売値の参照（品目ごとに直近1件の売り単価）。売鉄の開単時に
     * 「前はいくらで売ったか」を出す。口径は
     * {@link com.scrapmetalrecycling.mapper.SlipItemMapper#findSalePriceReferences} 参照
     * （SALE 限定・VOID 除外・品目につき1行）。
     */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> getSalePriceReferences() {
        List<Map<String, Object>> rows = slipItemMapper.findSalePriceReferences();
        List<Map<String, Object>> out = new java.util.ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            Map<String, Object> item = new java.util.LinkedHashMap<>();
            item.put("productName", row.get("product_name"));
            item.put("unitPrice", PriceTaxMode.excluding((BigDecimal) row.get("unit_price"),
                    row.get("tax_rate") == null ? "EXCL" : (String) row.get("price_tax_mode"),
                    (BigDecimal) row.get("tax_rate")));
            item.put("transactionDate", row.get("transaction_date"));
            out.add(item);
        }
        return out;
    }

    /**
     * 一覧の並び順を組み立てる。<b>画面の並び替えは必ずここを通る。</b>
     *
     * <h2>なぜサーバ側で並べるか</h2>
     * <p>ページングはサーバ側なので、<b>並び替えもサーバ側でなければ意味が変わる</b>。
     * 取得後にクライアントで並べ替えると「切片の並び替え」になり、
     * 「並び替えの切片」にならない — 全期間 35,945 件で金額降順にしても
     * 先頭が ¥127,912（実際の最大は ¥314,996,500）になっていた。</p>
     *
     * <h2>受け取った文字列を SQL に連結しない</h2>
     * <p>{@code equals} 分岐でメソッド参照を選ぶだけなので、注入の余地が無い。
     * 未知の {@code sortBy} は例外にせず既定（取引日時 降順）へ落とす — 旧い画面から
     * 呼ばれても従来どおり動く。</p>
     *
     * <h2>⚠️ タイブレーカ（id）は必須</h2>
     * <p>OFFSET ページングは<b>同値の並びを保証しない</b>。「状態」（4種類程度）や
     * 「取引区分」（2種類）で並べると同値が数万件single出るため、決定的な第2キーが無いと
     * <b>同じ伝票が2ページに出る／どのページにも出ない</b>。
     * 取引日時だけで並べていた頃は、ほぼ一意だったので露見していなかっただけ。</p>
     *
     * <h2>ここに載せられない列</h2>
     * <p>{@code customerSeq}（取引回数）と {@code customerCategory}（顧客区分）は
     * <b>ページを取った後に</b> {@code enrichSequences} / {@code enrichCustomerFacts} で
     * 後置充填している派生値で、{@code slips} の列ではない。
     * 顧客区分は判定を {@code CustomerCategoryResolver} に一本化しているので、
     * SQL 側に同じ推定をもう一度書くと必ず食い違う。よって画面側で並び替え不可にしてある。</p>
     */
    private void applySlipSortOrder(LambdaQueryWrapper<Slip> wrapper, String sortBy, String sortDir) {
        boolean asc = "asc".equalsIgnoreCase(sortDir);

        if ("slipNo".equals(sortBy)) {
            if (asc) wrapper.orderByAsc(Slip::getSlipNo); else wrapper.orderByDesc(Slip::getSlipNo);
        } else if ("plateNo".equals(sortBy)) {
            if (asc) wrapper.orderByAsc(Slip::getPlateNo); else wrapper.orderByDesc(Slip::getPlateNo);
        } else if ("customerName".equals(sortBy)) {
            if (asc) wrapper.orderByAsc(Slip::getCustomerName); else wrapper.orderByDesc(Slip::getCustomerName);
        } else if ("slipType".equals(sortBy)) {
            if (asc) wrapper.orderByAsc(Slip::getSlipType); else wrapper.orderByDesc(Slip::getSlipType);
        } else if ("operatorName".equals(sortBy)) {
            if (asc) wrapper.orderByAsc(Slip::getOperatorName); else wrapper.orderByDesc(Slip::getOperatorName);
        } else if ("totalAmount".equals(sortBy)) {
            if (asc) wrapper.orderByAsc(Slip::getTotalAmount); else wrapper.orderByDesc(Slip::getTotalAmount);
        } else if ("status".equals(sortBy)) {
            if (asc) wrapper.orderByAsc(Slip::getStatus); else wrapper.orderByDesc(Slip::getStatus);
        } else if ("transactionDate".equals(sortBy)) {
            if (asc) wrapper.orderByAsc(Slip::getTransactionDate); else wrapper.orderByDesc(Slip::getTransactionDate);
        } else {
            // 未知値・未指定のフォールバック。**方向も既定に戻す** —
            // 「知らない列」に対して方向だけ聞くと、未知値 + asc が
            // 「取引日時の昇順」という頼まれていない並びになる。
            // 日時を昇順にしたいときは sortBy="transactionDate" が正規の入口（上の枝）。
            wrapper.orderByDesc(Slip::getTransactionDate);
        }

        // 同値でページが揺れないための決定的な第2キー。どの並びでも必ず最後に付ける
        wrapper.orderByDesc(Slip::getId);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> searchPaged(String customerName, String plateNo, String operatorName,
                                            String status, String slipType, String paymentMethod,
                                            Integer slipNoFrom, Integer slipNoTo,
                                            LocalDateTime dateFrom, LocalDateTime dateTo,
                                            int page, int size,
                                            String sortBy, String sortDir) {
        com.scrapmetalrecycling.dto.SlipSearchCriteria criteria = new com.scrapmetalrecycling.dto.SlipSearchCriteria();
        criteria.setCustomerName(customerName);
        criteria.setPlateNo(plateNo);
        criteria.setOperatorName(operatorName);
        criteria.setStatus(status);
        criteria.setSlipType(slipType);
        criteria.setPaymentMethod(paymentMethod);
        criteria.setSlipNoFrom(slipNoFrom == null ? null : slipNoFrom.longValue());
        criteria.setSlipNoTo(slipNoTo == null ? null : slipNoTo.longValue());
        criteria.setDateFrom(dateFrom);
        criteria.setDateTo(dateTo);
        return searchPaged(criteria, page, size, sortBy, sortDir);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> searchPaged(com.scrapmetalrecycling.dto.SlipSearchCriteria criteria,
                                            int page, int size, String sortBy, String sortDir) {
        log.debug("searchPaged: dateFrom={}, dateTo={}, page={}, size={}", criteria.getDateFrom(), criteria.getDateTo(), page, size);
        Page<Slip> pageParam = new Page<>(page, size);
        // 条件の組み立ては SlipSearchConditions の 1 か所だけ（期間集計・CSV と同じ行を数えるため）
        SlipSearchConditions.BuiltSearch built = SlipSearchConditions.build(criteria, customerMapper, slipMapper);
        LambdaQueryWrapper<Slip> wrapper = built.wrapper();
        List<String> matchedNames = built.matchedNames();

        applySlipSortOrder(wrapper, sortBy, sortDir);
        IPage<Slip> result = slipMapper.selectPage(pageParam, wrapper);

        List<SlipDTO> dtos = toSearchRows(result.getRecords(), criteria, matchedNames);

        Map<String, Object> map = new HashMap<>();
        map.put("total", result.getTotal());
        map.put("page", result.getCurrent());
        map.put("size", result.getSize());
        map.put("totalPages", result.getPages());
        map.put("list", dtos);
        // 顧客を先に引く問い合わせが上限に達した（顧客 id 経由の伝票が一部出ていないかもしれない）。画面が知らせる
        map.put("candidatesTruncated", built.candidatesTruncated());
        return map;
    }

    /**
     * {@code /slips/search} の<b>page を付けない古い形</b>で、名前・車牌・期間の外の条件（仮番・状態・電話 …）が
     * 来たときの経路。条件は一覧と同じ {@link SlipSearchConditions} の 1 か所で組み、頁で切らずに全部返す
     * （古い形は配列で全件を返してきた）。以前はこの形が条件を黙って捨て、期間の全件を返していた（11-18 ② 実測・仮番）。
     */
    @Transactional(readOnly = true)
    public List<SlipDTO> searchList(com.scrapmetalrecycling.dto.SlipSearchCriteria criteria, String sortBy, String sortDir) {
        SlipSearchConditions.BuiltSearch built = SlipSearchConditions.build(criteria, customerMapper, slipMapper);
        LambdaQueryWrapper<Slip> wrapper = built.wrapper();
        applySlipSortOrder(wrapper, sortBy, sortDir);
        return toSearchRows(slipMapper.selectList(wrapper), criteria, built.matchedNames());
    }

    /** 一覧の行を画面の形にする（{@link #searchPaged} と {@link #searchList} で同じ見分け材料を載せる） */
    private List<SlipDTO> toSearchRows(List<Slip> rows, com.scrapmetalrecycling.dto.SlipSearchCriteria criteria,
                                       List<String> matchedNames) {
        // 明細を一括ロードする（1 ページあたり SQL は +1 本だけ）。
        //
        // <p>大王の要望（2026-08-09）:「取引履歴の各行に何を売ったのか出してほしい。
        // Excel 時代はちゃんと記録していた」。実際 Excel の `BusinessList` シートは
        // E 列に品名を連結して持っており（`excel/vba-analysis.md`）、Web の取引履歴は
        // そのシートに相当するのに**この列だけ落ちていた**。</p>
        //
        // <p>かつてここは「N+1 回避」を理由に `setItems(List.of())` で明細を捨てていたが、
        // 捨てる以外にも手はある — `loadItemsBatch` は IN 句で 1 本にまとめる既存の実装で、
        // `getTodaySlips` / `search` / `getByDateRange` は既にこれを使っている。
        // 出納帳も同じ作法で品名を出している（`CashManagementService` の itemSummary）。</p>
        loadItemsBatch(rows);
        List<SlipDTO> dtos = toDTOList(rows);

        // 顧客の見分け材料（区分の推定＋特徴・写真の有無・身分証）
        //
        // ⚠️ enrichNewCustomerFlag はここから外した（2026-09-16）。あれは「その車号の
        // 初回か」を車号ごとの min(slip_no) で近似する古い口径で、前端に消費者が
        // 1 つも無い（画面が出しているのは customerSeq === 1 の「初回」で、
        // こちらは顧客単位に数えた正確版）。1 ページにつき SQL が 1 本減る。
        // getBySlipNo など単票の経路では従来どおり使っている。
        enrichCustomerFacts(dtos);
        // 証件の列（態・日付・期限・裏の可否）。区分を使うので見分け材料の後
        enrichIdEvidence(dtos);
        // 格の取り入れ方（小標「秤・直前／秤・ゆれ中」）。take_id の付いた格が無い頁は SQL を打たない
        enrichScaleTakeModes(dtos);
        // 当日序号・顧客通算序号（取引履歴の表示用）
        enrichSequences(dtos);
        // 顧客 id 経由でだけ当たった行に印を立てる（画面の小字「現：○○」）
        markMatchedViaCustomer(dtos, criteria.getCustomerName(), matchedNames);
        // 電話で探したときは、台帳の電話が一致していない（顧客 id 経由でだけ届いた）行に印を立てる
        String phoneDigits = SlipSearchConditions.normalizePhone(criteria.getPhone());
        if (phoneDigits != null && !dtos.isEmpty()) {
            List<Long> pageIds = dtos.stream().map(SlipDTO::getId).filter(java.util.Objects::nonNull).toList();
            List<Long> hits = pageIds.isEmpty() ? List.of() : slipMapper.findSlipIdsWithLedgerPhone(pageIds, phoneDigits);
            SlipSearchConditions.markPhoneViaCustomer(dtos, hits == null ? java.util.Set.of() : new java.util.HashSet<>(hits));
        }
        return dtos;
    }

    /**
     * Q6: 検索語は控えの顧客名に当たっていないのに、顧客 id 経由で届いた行に
     * {@code matchedViaCustomer} を立てる。画面はその行に「現：○○」の小字を出す —
     * 出さないと、今の名前で探して旧姓の行が並んだとき操作員は検索が壊れたと思う。
     * 車号は伝票の番号だけで当てるので印の要る行が出ない（裁定 189〔仮番〕）。
     */
    private static void markMatchedViaCustomer(List<SlipDTO> dtos, String customerName, List<String> matchedNames) {
        String cn = customerName == null ? "" : customerName.trim();
        if (cn.isEmpty()) return;
        for (SlipDTO dto : dtos) {
            String snapshotName = dto.getCustomerName() == null ? "" : dto.getCustomerName();
            boolean nameHit = snapshotName.contains(cn) || NameSearchKey.matches(snapshotName, cn)
                    || matchedNames.contains(snapshotName);
            if (!nameHit) dto.setMatchedViaCustomer(Boolean.TRUE);
        }
    }

    @Transactional(readOnly = true)
    public List<SlipDTO> getByDateRange(LocalDateTime dateFrom, LocalDateTime dateTo) {
        List<Slip> slips = slipMapper.findByDateRange(dateFrom, dateTo);
        loadItemsBatch(slips);
        return toDTOList(slips);
    }

    // ========== 创建伝票 ==========

    public SlipDTO create(CreateSlipRequest request) {
        return createInternal(request);
    }


    private SlipDTO createInternal(CreateSlipRequest request) {
        boolean forced = forgetCounterWhenForced(request);
        if (request.getItems() != null && request.getItems().stream().anyMatch(item -> item.getItemId() != null)) {
            throw new IllegalArgumentException("新規伝票には既存の明細IDを指定できません");
        }
        // ========== 冪等キーの引き当て（V21 / M3: 二重発行防止） ==========
        // 瞬断・後端再起動で「サーバーは保存済み・ブラウザはエラー」になったとき、
        // 前端は同じキーで再送してくる。既に同キーの伝票があれば新規作成せず返す。
        // 引き当ては挿入前に行う — PostgreSQL では一意制約違反の後は同一トランザクションが
        // abort 状態になり、catch してから再検索することができないため。
        // 同じキーだけを同じ接続の取引錠で直列化する。先行の commit 後に引き当てれば、
        // 同時再送も一意制約違反の 500 でなく完成済み伝票を返す。異なるキーは待たせない。
        // 錠は顧客・出納錠より先、commit/rollback で自動解放。唯一制約は最後の防護として残す。
        String requestKey = request.getClientRequestKey();
        if (requestKey != null && !requestKey.isBlank()) {
            if (counterJdbc != null) {
                counterJdbc.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) connection -> {
                    try (var lock = connection.prepareStatement(
                            "SELECT pg_advisory_xact_lock(hashtextextended(?, 431))")) {
                        lock.setString(1, requestKey);
                        lock.execute();
                    }
                    return null;
                });
            }
            LambdaQueryWrapper<Slip> keyQw = new LambdaQueryWrapper<>();
            keyQw.eq(Slip::getClientRequestKey, requestKey);
            Slip existing = slipMapper.selectOne(keyQw);
            if (existing != null) {
                if(counterJdbc!=null) CounterSeparateVisitorService.requireSavedSlipRetry(counterJdbc,existing.getId(),request);
                log.info("冪等キー引き当て: 既存の伝票 No.{} を返します（再送検知 key={}）",
                        existing.getSlipNo(), requestKey);
                loadItems(existing);
                return toDTO(existing);
            }
        }

        // 待ちの下書きから作る伝票: 別の PC が既に伝票にした／取った後なら断る（同じ 1 回目を二度買い取らない）。
        // 冪等キーの引き当ての後に置く —— 自分の再送は既存の伝票を返し、自分の印で断られない
        if (slipDraftService != null) slipDraftService.assertCanBecomeSlip(request.getSourceDraftId(), request.getSourceHolderToken());

        // G6: 受付を名乗る保存は、証件で確かめた人と違う顧客の伝票を作らせない
        // 主档の申告補完・顧客統合も「顧客 → 受付」。統計で後から顧客錠を要求して循環しない。
        if (counterJdbc != null) CounterSessionService.lockCustomerRows(counterJdbc, request.getCustomerId());
        refuseSlipForAnotherPerson(request.getCounterSessionId(), request.getCustomerId());
        if(counterJdbc!=null) CounterSeparateVisitorService.requireSlip(counterJdbc,request.getCounterSessionId(),request);

        // 顧客行は 1 回だけ引く（伝票種別・税率・顧客区分の控え・強制印刷の住所に使う）
        Customer customer = loadCustomerOrNull(request.getCustomerId());

        var transactionChoice = forced
                ? CounterTransactionProfileService.forcedPrintSnapshot(request, customer == null ? null : customer.getAddress())
                : counterJdbc == null ? null
                : CounterTransactionProfileService.snapshotForSave(counterJdbc, request.getCounterSessionId(), request, null, null);

        // 伝票種別（M1）: 明示値 > 顧客の売り先フラグ > PURCHASE。
        // 支払方法より先に決める — SALE なら支払方法は CASH に固定されるため。
        String slipType = resolveSlipType(request.getSlipType(), customer);
        if (tradeNameDiffersFromMaster(tradeNameChoice(slipType, request), customer)) {
            log.warn("新しい伝票の屋号が顧客 {} の档案の屋号と違う（保存は続ける）", customer.getId());
        }
        // 販売は整単の税別へそろえる（混在は 400）。以降の予測合計・明細組み立ては全部そろえた後の値を読む。
        SaleOrderPriceTaxMode.prepare(request, slipType, null);

        // 仕入は明示選択が無ければ CASH — 顧客既定を採らない。不正値はここで拒否
        String paymentMethod = resolveCreatePaymentMethod(request, slipType);

        Slip slip = Slip.builder()
                .transactionDate(LocalDateTime.now(JstBusinessDate.ZONE))
                .customerId(request.getCustomerId())
                .customerName(transactionChoice == null ? JapaneseNameNormalizer.normalize(request.getCustomerName())
                        : transactionChoice.path("name").path("value").asText())
                .transactionAddress(transactionChoice == null ? counterMasterAddress(request, customer) : transactionChoice.path("address").path("value").asText())
                .transactionProfileChoice(transactionChoice == null ? null : transactionChoice.toString())
                // 取引時点の顧客区分を控える（V42）— 顧客名の控えと同じ扱い。
                // 上で引いた customer を使い回す（顧客行は1回だけ引く契約）
                // 開単で選んだ種別 ＞ 档案の種別 ＞ 推定（裁定 Q3・Web だけ）
                .customerCategory(resolveWebCustomerCategorySnapshot(request.getCustomerKind(), customer))
                .plateNo(request.getPlateNo())
                .region(request.getRegion())
                .plateRegion(request.getPlateRegion())
                .plateClass(request.getPlateClass())
                .plateKana(request.getPlateKana())
                .operatorName(request.getOperatorName())
                .remarks(request.getRemarks())
                .slipType(slipType)
                .paymentMethod(paymentMethod)
                .status("SAVED")
                .printedTradeName(tradeNameChoice(slipType, request))
                .invoiceNumberSuppressed(suppressionFor(request, CounterInvoiceConfirmService.deniedOnSession(counterJdbc, request.getCounterSessionId())))
                // DB DEFAULT 0 に任せてはいけない。MyBatis-Plus の insert は version 列を
                // 省略するだけでこの実体には何も書き戻さないため、version は null のまま
                // toDTO() を通り、建票応答に版数が乗らない。前端は版数を知らないので次の
                // 更新で送れず、update() の "version != null なら検査" が前方互換パス
                // （VBA・旧クライアント用）に落ちて楽観ロックごと無効化される
                // — A が建てた伝票を B が直した直後に A が保存すると、B の修正が無言で消えていた。
                // SlipDraftService.create() が先に同じ罠を踏んで直したのと同じ処置。
                .version(0)
                .build();

        BigDecimal taxRate = resolveTaxRate(slipType, request.getTaxRate(), customer, request.getCustomerId());
        BigDecimal previewTotal = previewRequestTotal(request, slipType, taxRate, true);
        guardNewOutstandingOrder(new OutstandingOrderProjection(
                slip.getTransactionDate().toLocalDate(), slipType, paymentMethod, "SAVED", previewTotal));

        BigDecimal totalNetWeight = BigDecimal.ZERO;
        BigDecimal totalAmount = BigDecimal.ZERO;

        // 先计算所有明细（新品を自動登録しながら）
        // ⚠️ 採番より前に実行する（B3: 欠番防止）。ここで例外が飛んでも伝票番号は消費されない。
        List<SlipItem> items = new java.util.ArrayList<>();
        List<Product> autoCreatedProducts = new java.util.ArrayList<>();
        if (request.getItems() != null) {
            for (int i = 0; i < request.getItems().size(); i++) {
                CreateSlipRequest.CreateSlipItemRequest itemReq = request.getItems().get(i);
                // 新品自動登録（出所伝票番号は採番後に backfill する）
                Long resolvedProductId = ensureProductExists(itemReq, null, slipType, autoCreatedProducts);
                itemReq.setProductId(resolvedProductId);

                SlipItem item = calculateAndBuildItem(i + 1, itemReq, slipType, true);
                applyTaxMaterialSnapshot(item, itemReq, null, request.getOperatorName());
                items.add(item);

                if (item.getNetWeight() != null) {
                    totalNetWeight = totalNetWeight.add(item.getNetWeight());
                }
                if (item.getAmount() != null) {
                    totalAmount = totalAmount.add(item.getAmount());
                }
            }
        }

        slip.setTotalNetWeight(totalNetWeight);

        // 消費税(V25): 仕入=内税逆算 / 販売=外税加算。分岐は SlipTaxCalculator が唯一の計算元。
        // ここで渡す totalAmount は明細金額の和 ＝ 仕入では税込合計、販売では税抜合計。
        // 焼き付ける slip.totalAmount はどちらも税込（実際にやり取りする額）。
        // 顧客行は上で1回だけ引いた customer を使い回す（SELECT を増やさない）。
        slip.setTaxRate(taxRate);
        SlipTaxCalculator.Totals totals = computeItemTotals(slipType, totalAmount, items, taxRate, true);
        slip.setTotalAmount(totals.totalAmount());
        slip.setTaxAmount(totals.taxAmount());

        // 情報未提供の差し引き（扣税）。🔴 合計が決まった<b>後</b>に、押されていたときだけ効く。
        // 引いた結果で totalAmount / taxAmount を上書きする —— 伝票に焼くのは
        // 「実際に渡す額」で、現金箱・出納帳・買掛金・税理士 CSV が同じ数を見る（裁定 68-1）
        applyDeduction(slip, slipType, customer, request);

        assertQuickVisit(request,slip,items);
        // 続きの伝票（V124）。🔴 採番より前に確かめる（B3: 検証が落ちても番号を消費しない）
        if (request.getContinuationOfSlipId() != null) {
            slip.setContinuationOfSlipId(continuations.resolveRoot(
                    request.getContinuationOfSlipId(), request.getCustomerId(), slipType));
        }

        // 拆単の束（V138）。採番より前に確かめる（検証が落ちても番号を消費しない）
        // 鍵を持たない通常の伝票は何も引かない（既存の建単に一切触れない）
        SlipContinuationService.SplitKeyResolution splitKey =
                (request.getSplitGroupKey() == null && request.getSplitOriginKey() == null)
                        ? new SlipContinuationService.SplitKeyResolution(null, false)
                        : continuations.resolveSplitKey(
                                request.getSplitGroupKey(), request.getSplitOriginKey(), request.getContinuationOfSlipId(),
                                request.getCustomerId(), slipType);
        slip.setSplitGroupKey(splitKey.key());

        // ========== ここから先は失敗し得ない処理だけ ==========
        // B3(欠番防止): 採番は全ての検証・計算が通った後に行う。
        // nextval() はトランザクションのロールバックで戻らないため、
        // 採番を先に済ませると「保存失敗＝永久欠番」になっていた（皮重の打ち間違い等で日常的に発生）。
        Integer nextSlipNo = generateNextSlipNo();
        slip.setSlipNo(nextSlipNo);

        // 冪等キーを焼き付ける（V21）。同時二重送信はここの一意インデックスで弾かれる
        if (requestKey != null && !requestKey.isBlank()) {
            slip.setClientRequestKey(requestKey);
        }

        // 先保存 Slip，获取自增 ID
        slipMapper.insert(slip);
        if(counterJdbc!=null) CounterSeparateVisitorService.recordSavedSlip(counterJdbc,request.getCounterSessionId(),slip.getId());
        // 外場の標签から作った 1 枚目なら来場と結ぶ（裁定 145〔仮番〕: 交易履歴の作廃で来場も終わらせる手がかり）
        FieldSlipLinks.linkFirstSlip(counterJdbc,request.getFieldWorkId(),request.getContinuationOfSlipId(),slip.getId());
        if (slipDraftService != null) {
            slipDraftService.markBecameSlip(request.getSourceDraftId(), slip.getId(), slip.getSlipNo(), request.getOperatorName());
        }

        // 伝票番号予約の消し込み（reserve-slip-no 経由で予約されていた場合）
        clearSlipNoReservation(slip.getSlipNo());

        // 自動登録した品目マスタに出所伝票番号を書き戻す（採番後にしか分からないため）
        for (Product created : autoCreatedProducts) {
            created.setCreatedFromSlipNo(nextSlipNo);
            productMapper.updateById(created);
            log.info("品目マスタ自動登録（レビュー待ち）: name={} slipNo={} productId={}",
                    created.getName(), nextSlipNo, created.getId());
        }

        // 再保存所有 SlipItem，设置 slipId
        for (SlipItem item : items) {
            item.setSlipId(slip.getId());
            slipItemMapper.insert(item);
        }
        slip.setItems(items);

        SlipDTO result = toDTO(slip);
        if (splitKey.joined()) result.setJoinedSplitGroup(true);

        // 監査ログ記録
        slipAuditService.logAction(slip, "CREATE", null, request.getOperatorName());

        // 後日払い（大王 2026-09-27）: 保存した時点で待ちの買掛金を立てる（約定日は画面の値・空なら翌日）
        cashManagementService.syncPayLaterPayable(slip, request.getPayLaterDueDate());
        // 応答は待ちを立てる前に組んだので、決まった予定日をここで載せ直す（画面が保存直後の値を出せるように）
        enrichPayLater(result);

        // 顧客の取引統計を更新（裁定 226: 売買とも数える＝syncAllTransactionStats と同じ口径）
        if (request.getCustomerId() != null) {
            // 🔴 足すのは<b>伝票に焼いた額</b>（＝実際に渡した額）。明細金額の和ではない。
            //    戻す側（作廃・区分訂正）は元から slip.getTotalAmount() を使っており、
            //    ここだけ和を足していたので 5 円取整の 0〜4 円がずれ続けていた。
            //    差し引きが入ると、そのずれが 1 枚あたり数千円になる（裁定 68-1）。
            addCustomerStatsInSavepoint(request.getCustomerId(), slip.getTransactionDate(),
                    slip.getTotalAmount(), "CREATE");
        }
        backfillCustomerPlateNo(request.getCustomerId(), slip.getPlateNo(), "CREATE");
        backfillCustomerKind(request.getCustomerId(), request.getCustomerKind(), request.getOperatorName(), "CREATE");
        backfillCustomerPlateDetails(request.getCustomerId(), slip, "CREATE");

        // SALE伝票の付帯処理。
        // どちらも NESTED = 同じ接続の savepoint。ここで握った例外は本当に握れる —
        // 付帯処理が失敗しても savepoint まで戻るだけで伝票は保存されたまま残り、番号も欠番にならない。
        // （以前 InventoryService 側は素の同一トランザクションで、catch しても rollback-only の
        //   まま伝票ごと巻き戻っていた。その後 REQUIRES_NEW にしたが、それは接続を 2 本要求して
        //   同時保存でプールが自己デッドロックする形だったので 2026-09-25 に savepoint へ改めた）
        if ("SALE".equals(slipType)) {
            try {
                inventoryService.createOutboundFromSaleSlip(slip);
            } catch (Exception e) {
                log.error("伝票 No.{} は保存済み。在庫出荷(OUTBOUND)の作成だけが失敗しました " +
                        "— 在庫管理から手動で作成してください: {}",
                        nextSlipNo, e.toString(), e);
                // 応答は先に組んだので result へ直接載せる（ログだけだと誰も気づかない・2026-10-22 No.101780）
                result.setOutboundWarning(OUTBOUND_FAILED_WARNING);
            }
            // 売掛金チェーン: 正式出荷（awaiting_payment）を派生作成
            try {
                shipmentService.createFromSaleSlip(slip);
            } catch (Exception e) {
                // 手で作り直せるように、伝票番号と原因（例外型を含む）を必ず残す。
                log.error("伝票 No.{} は保存済み。売掛金台帳（派生出荷）の作成だけが失敗しました " +
                        "— 出荷を手動で作成してください: {}",
                        nextSlipNo, e.toString(), e);
            }
        }

        // 通知送信（skipNotification=trueの場合はスキップ — ActionPanelで個別制御）
        if (!Boolean.TRUE.equals(request.getSkipNotification())) {
            try {
                notificationService.notifySlipCreated(result);
            } catch (Exception e) {
                // 通知失敗は伝票保存に影響させない
                log.warn("伝票通知の送信に失敗: {}", e.getMessage());
            }
        }


        // 法定台帳（便4）: 明細が揃ったこの時点で 1 行を置く。
        // 🔴 印刷点ではなく保存点に挂ける —— Excel 経路は毎日 50〜90 件あるが
        //    Web の印刷を 1 度も通らない（裁定 18）。印刷点だと台帳が数十件しか載らず、
        //    しかも画面は全部緑のままになる。
        upsertLegalLedgerInSavepoint(slip, SlipLegalLedgerService.Origin.WEB, request.getOperatorName());
        return result;
    }

    // ========== VBA同期（幂等） ==========

    /**
     * VBA からの伝票同期。指定 slipNo が既存なら既存を返し(幂等)、
     * 新規なら指定 slipNo で作成する。通知は送信しない。
     *
     * <p>単票 push（{@code POST /slips/vba-sync}）はこの入口を使う。
     * 保存後に<b>push 時点の欠番検出</b>（F5-B1）を行い、
     * 飛ばされた番号を {@code vba_sync_logs} の行に刻む。</p>
     */
    public VbaSyncResultDTO syncFromVba(CreateSlipRequest request) {
        return syncFromVbaInternal(request, true);
    }

    /**
     * @param detectPushTimeGaps push 時点の欠番検出を行うか。
     *        <b>一括同期（{@code POST /slips/vba-sync-batch}）では false</b>。
     *        {@code PushMissingSlips} は欠けている伝票を 50件ずつ、しかも
     *        <b>順不同で</b>まとめて投げてくる。そのバッチの途中経過は
     *        「まだ埋まっていない番号だらけ」なのが正常であり、
     *        1件ごとに判定すると正当なバックフィルが毎回アラートになる。
     *        バッチ全体は定義上「後追いの穴埋め」なので、判定そのものを行わない。
     */
    public VbaSyncResultDTO syncFromVba(CreateSlipRequest request, boolean detectPushTimeGaps) {
        return syncFromVbaInternal(request, detectPushTimeGaps);
    }

    private VbaSyncResultDTO syncFromVbaInternal(
            CreateSlipRequest request, boolean detectPushTimeGaps) {
        VbaSyncResultDTO result;
        PushGapDetection gapDetection = null;
        try {
            if (request.getSlipNo() == null) {
                throw new IllegalArgumentException("VBA sync requires slipNo");
            }

            // 7行上限の防護（F3）: Web側は @Size(max=7) だが VBA同期は @Valid を通らないため
            // ここで検証する。違反した伝票のみ ERROR となり、バッチ全体は継続する。
            if (request.getItems() != null && request.getItems().size() > MAX_ITEMS_PER_SLIP) {
                throw new IllegalArgumentException(String.format(
                        "伝票の品目は%d行までです（受信: %d行）。伝票を分割して送信してください。",
                        MAX_ITEMS_PER_SLIP, request.getItems().size()));
            }

            Slip existing = findBySlipNo(request.getSlipNo());
            if (existing != null && Boolean.TRUE.equals(request.getUpdateIfExists())) {
                SlipDTO updated = updateExistingFromVba(existing, request);
                result = VbaSyncResultDTO.builder()
                        .status("UPDATED")
                        .message("Existing slip updated")
                        .slipNo(updated.getSlipNo())
                        .slipId(updated.getId())
                        .slip(updated)
                        .build();
            } else if (existing != null) {
                loadItems(existing);
                SlipDTO dto = toDTO(existing);
                result = VbaSyncResultDTO.builder()
                        .status("EXISTED")
                        .message("Slip already exists; set updateIfExists=true to replace it")
                        .slipNo(dto.getSlipNo())
                        .slipId(dto.getId())
                        .slip(dto)
                        .build();
            } else {
                SlipDTO created = createFromVba(request);
                // 名前は来たのに顧客が付かなかった = 旧識別子が複数を指して客人未定にした便
                // （0 命中なら自動作成で必ず id が付く）。message は vba_sync_logs に残る唯一の理由欄
                boolean customerUnresolved = created.getCustomerId() == null
                        && request.getCustomerName() != null && !request.getCustomerName().isBlank();
                result = VbaSyncResultDTO.builder()
                        .status("CREATED")
                        .message(customerUnresolved
                                ? "Slip created (customer unresolved: former identity ambiguous)"
                                : "Slip created")
                        .slipNo(created.getSlipNo())
                        .slipId(created.getId())
                        .slip(created)
                        .build();
                // 伝票が確かに載った直後 = 「より大きい番号が届いた瞬間」。
                // F5 が自ら盲点と認める「最新日の先端」を塞げる唯一のタイミング。
                if (detectPushTimeGaps) {
                    gapDetection = detectPushTimeGaps(created.getSlipNo());
                }
            }
            logVbaSync(request, result, gapDetection);
            return result;
        } catch (Exception e) {
            result = VbaSyncResultDTO.builder()
                    .status("ERROR")
                    .message(e.getMessage())
                    .slipNo(request != null ? request.getSlipNo() : null)
                    .build();
            logVbaSync(request, result, null);
            return result;
        }
    }

    // ========== push 時点の欠番検出（F5-B1） ==========

    /** push 時点の欠番検出の結果。{@code null} = 評価していない（0件ではない） */
    record PushGapDetection(int count, String numbers) {
    }

    /** vba_sync_logs.gap_detected_numbers に載せる番号の上限（1行を無制限に太らせない） */
    static final int PUSH_GAP_NUMBERS_CAP = 50;

    /**
     * push 時点で「Excel が飛ばした番号」を検出する（F5-B1）。
     *
     * <h2>なぜ必要か</h2>
     * <p>{@code SyncToWeb.bas} は伝票番号が空/非数値、重量&le;0、金額&le;0、明細0行、
     * および HTTP 失敗のいずれでも {@code DLog} を書いて {@code Exit Sub} する。
     * {@code DLog} は {@code DEBUG_ON}（既定 False）でしか表示されないため、
     * <b>1枚が黙って落ちても現場には何の合図も出ない</b>。F5 の日次走査は
     * 「最新日の先端」を検出できない（窓の上端がその分だけ縮むため）が、
     * <b>次の伝票が届いた瞬間</b>は先端が伸びる瞬間そのものなので、ここで判る。</p>
     *
     * <h2>号段（クラスタ）内に閉じる — 事故 2026-07-28〜30 で判った致命傷</h2>
     * <p>以前は隣接高水位を<b>全表</b>から取っていた。本番は VBA/Excel 経路（4.9万番台・
     * 毎日 60〜90枚）と Web 経路（9万番台）が並存しており、全表の {@code max_above} は
     * <b>常に</b>9万番台のものになる。よって 4.9万番台の push は1件残らず
     * 「後追いの穴埋め」と判定され、この検出は<b>一度も評価に入らなかった</b>。
     * 284枚が3営業日ぶん落ちたときも、ここは無言のまま素通りしている。
     * 現在は {@code SyncHealthService.CLUSTER_GAP} 幅の窓に閉じ込め、日次検査の分簇と
     * <b>同じ口径</b>で「同じ号段の隣」だけを見る（口径を2セット持たない）。</p>
     *
     * <h2>誤検出しない口径（ここが本質）</h2>
     * <p>素朴に「slipNo &gt; 既存max + 1 なら欠番」とやってはいけない。
     * {@code PushMissingSlips} は欠けている伝票を 50件ずつ<b>順不同で</b>再送するため、
     * 正当なバックフィルのたびに鳴ってしまう。実装した判定は4段:</p>
     * <ol>
     *   <li><b>その号段の1枚目は評価しない</b> — 同号段（{@code -CLUSTER_GAP} 以内）に
     *       先行番号が1枚も無ければ、それは新しい号段の始まり（または観測史上初）。
     *       前の号段と比べると、90000 が着地した瞬間に4万個の欠番を報告してしまう。</li>
     *   <li><b>先端を伸ばした push だけを見る</b> — <b>同じ号段の中に</b>自分より大きい
     *       番号の伝票が既に1枚でもあれば、この push は「後ろへの穴埋め」であって
     *       新規の入力ではない。判定せず NULL を返す（バッチ経路は呼び出し側でも止める）。</li>
     *   <li><b>候補は「直前の番号の次〜自分の1つ前」だけ</b>。ただし運用起点
     *       （{@code app.sync-health.gap-floor-slip-no}）より前は「追跡不能な過去」として
     *       下端を押し上げる。日次検査の {@code g.no >= gapFloor} と等価にしてある。</li>
     *   <li><b>候補を F5 の欠番SQLに通す</b> — {@code countGaps}/{@code findGaps} に
     *       {@code RESERVATION_EXPIRY_HOURS} と同じ予約カットオフで渡す。これにより
     *       作廃(VOID)が占有している番号・飛行中の予約（Web の「+」ボタン、
     *       F3 一括精算の連番予約）は自動的に欠番から外れる。
     *       口径をここで書き直さないことが、F5 と食い違わない唯一の保証。</li>
     * </ol>
     *
     * <p><b>この WARN は「事故」を意味しない。</b> Excel 側の正常な弃号（書き損じ・入力中止）と
     * 取込漏れは、Web 側からは事後に区別できない（{@code SyncHealthService} のクラスコメント
     * 参照）。しかも除外条件のうち生きているのは実質「作廃(VOID)が番号を占有している」だけで、
     * 伝票番号予約による除外は Web 採番経路（{@code reserveNextSlipNo}）が現状どこからも
     * 呼ばれていないため効かない。ログ文面はこの2つを並列に書く。</p>
     *
     * <p>検出は<b>絶対に同期を失敗させない</b>（監視が本業を止めては本末転倒）。
     * 例外は握って NULL を返す。</p>
     *
     * @return 欠番が1件以上あればその件数と番号、無ければ {@code new PushGapDetection(0, null)}、
     *         評価しなかった場合は {@code null}
     */
    PushGapDetection detectPushTimeGaps(Integer slipNo) {
        if (slipNo == null) return null;
        try {
            // 幅は日次検査と同一の定数を使う（別値にすると同じ番号で判定が食い違う）
            Map<String, Object> neighbors = syncHealthMapper.findClusterNeighborMaxSlipNos(
                    slipNo, SyncHealthService.CLUSTER_GAP);
            Integer maxBelow = numberOrNull(neighbors, "max_below");
            Integer maxAbove = numberOrNull(neighbors, "max_above");

            if (maxAbove != null) {
                // 後追いの穴埋め（PushMissingSlips の再送・手動再push）。
                // まだ埋まっていない番号が残っているのは正常なので判定しない。
                // 他の号段の最先端はこの窓に入らない = 9万番台が4.9万番台を黙らせない。
                log.debug("push時点の欠番検出: slipNo={} は同号段の既存先端({})より下のため評価しません",
                        slipNo, maxAbove);
                return null;
            }
            if (maxBelow == null) {
                // その号段の1枚目（観測史上初、または新号段への切り替え）。比較対象が無い。
                // ここを評価すると 90000 の着地で4万個の欠番を報告することになる。
                log.debug("push時点の欠番検出: slipNo={} は号段（±{}番）の1枚目のため評価しません",
                        slipNo, SyncHealthService.CLUSTER_GAP);
                return null;
            }

            int from = maxBelow + 1;
            int to = slipNo - 1;
            if (gapFloorSlipNo > 0 && from < gapFloorSlipNo) {
                // 運用起点より前は「追跡不能な過去」。日次検査（SQL 側の g.no >= gapFloor）と
                // 同じ扱いにする。ここだけ起点を無視すると、同じ番号が日次では緑・push では
                // WARN になり、どちらを信じるべきか判らなくなる。
                from = gapFloorSlipNo;
            }
            if (from > to) {
                // 連番どおり（飛ばしていない）、または飛ばした番号がすべて運用起点より前
                return new PushGapDetection(0, null);
            }
            long width = (long) to - from + 1;
            if (width > PUSH_GAP_SCAN_MAX_RANGE) {
                // 号段窓を入れた今、実データ経由でここに到達することは無い（幅は最大でも
                // CLUSTER_GAP - 1）。mapper が想定外の値を返した場合の冗長防護として残す。
                log.warn("push時点の欠番検出: slipNo={} と直前の番号({})の差が異常です（{}番）。"
                                + "伝票番号の入力ミスの可能性があります。欠番検査は実行していません。",
                        slipNo, maxBelow, width);
                return null;
            }

            LocalDateTime cutoff = LocalDateTime.now().minusHours(RESERVATION_EXPIRY_HOURS);
            int count = syncHealthMapper.countGaps(from, to, cutoff);
            if (count == 0) {
                // 飛ばした番号はあるが、すべて作廃済み or 飛行中の予約だった = 正常
                return new PushGapDetection(0, null);
            }

            List<SyncHealthDTO.Gap> gaps =
                    syncHealthMapper.findGaps(from, to, cutoff, PUSH_GAP_NUMBERS_CAP);
            String numbers = gaps == null || gaps.isEmpty() ? null : gaps.stream()
                    .map(g -> String.valueOf(g.getSlipNo()))
                    .collect(Collectors.joining(","));

            log.warn("同期健全性: 伝票 {} の受信時に欠番 {} 件を検出しました（{}〜{}: {}）。"
                            + "考えられる原因は2つあり、Web 側からは事後に区別できません: "
                            + "(1) Excel 側で伝票が黙って落ちた"
                            + "（SyncToWeb.bas は検証NG・HTTP失敗を DLog に書いて無言終了する）、"
                            + "(2) Excel 側で番号を正常に捨てた（書き損じ・入力中止）。"
                            + "作廃(VOID)伝票が占有する番号は除外済みですが、伝票番号予約による除外は"
                            + "Web 採番経路が未使用のため実質効きません。"
                            + "まず Excel の伝票綴りに該当番号の紙が実在するかを確認してください。",
                    slipNo, count, from, to, numbers);
            return new PushGapDetection(count, numbers);
        } catch (Exception e) {
            // 監視が本業（伝票同期）を止めることは絶対にしない
            log.warn("push時点の欠番検出に失敗しました（同期は続行）: slipNo={} error={}",
                    slipNo, e.getMessage());
            return null;
        }
    }

    /**
     * push 時点の欠番検査で許す番号幅の上限。伝票番号の桁を打ち間違えて
     * 1枚だけ遠くに飛んだ場合に generate_series を無制限に広げないための防護。
     * F5 日次検査の {@code SyncHealthService.MAX_GAP_SCAN_RANGE} より厳しくてよい —
     * 単票 push の直前番号との差が数千も開くこと自体が異常だから。
     */
    static final int PUSH_GAP_SCAN_MAX_RANGE = 10_000;

    private static Integer numberOrNull(Map<String, Object> row, String key) {
        if (row == null) return null;
        Object v = row.get(key);
        return v instanceof Number n ? n.intValue() : null;
    }

    public SlipDTO createFromVba(CreateSlipRequest request) {
        return createFromVba(request, false);
    }

    /**
     * @param fiveYenPurchase 買い(PURCHASE)の品目金額と合計を Web と同じく 5 円の倍数へ切り下げるか。
     *                        Excel v4（/api/excel）の新規だけ true（大王 2026-11-17 問答卡：Excel 面板の買取も
     *                        Web と同じ・重存で金額が変わらないように）。旧 VBA 同期は false のまま（Excel 側に規則が無い）。
     *                        売り(SALE)は 5 円の対象外だが、true なら Web と同じく行の税区分（INCL）を読む（A 予審③ 11-19）
     */
    public SlipDTO createFromVba(CreateSlipRequest request, boolean fiveYenPurchase) {
        return createFromVba(request, fiveYenPurchase, false);
    }

    /**
     * @param savedNotPrinted 新規を Web と同じ SAVED（印刷時刻なし）で作るか。Excel v4（/api/excel）だけ true
     *                        （面板の「印刷は成功しましたか？」で Enter → Web と同じ print-result・mark-printed で
     *                        初めて印刷済＝印刷の監査・後日払いの入庫・印刷通知も Web と同じ所で起きる）。
     *                        旧 VBA 同期は false のまま（Excel で刷ってから送ってくる＝印刷済）
     */
    public SlipDTO createFromVba(CreateSlipRequest request, boolean fiveYenPurchase, boolean savedNotPrinted) {
        Integer slipNo = request.getSlipNo();
        if (slipNo == null) {
            throw new IllegalArgumentException("VBA同期には slipNo が必須です");
        }

        // 幂等チェック: 既存 slipNo なら既存を返す
        LambdaQueryWrapper<Slip> dup = new LambdaQueryWrapper<>();
        dup.eq(Slip::getSlipNo, slipNo);
        Slip existing = slipMapper.selectOne(dup);
        if (existing != null) {
            loadItems(existing);
            return toDTO(existing);
        }
        return insertPreparedFromVba(prepareFromVba(request, fiveYenPurchase, savedNotPrinted), slipNo);
    }

    /**
     * {@link #createFromVba} の前半: 顧客・品目の解決、明細の範囲検証と計算、締めの検査までを済ませ、
     * <b>伝票はまだ入れない</b>。Excel v4 は番号をサーバーが振るので、ここが全部通ってから
     * {@link #insertPreparedFromVba} で番号を採る（Web の B3 と同じ順: nextval は取引を戻しても戻らないため、
     * 先に採ると打ち間違い 1 枚ごとに永久欠番が出る）。続き伝票は全枚をここへ通してから番号を採る。
     * {@code request.slipNo} は在れば品目の出所に使うだけ（無ければ採番後に補う）。
     */
    PreparedVbaSlip prepareFromVba(CreateSlipRequest request, boolean fiveYenPurchase, boolean savedNotPrinted) {
        String initialStatus = savedNotPrinted ? "SAVED" : "PRINTED";
        Integer slipNo = request.getSlipNo();

        // 顧客検索 → 見つからなければ自動作成
        Long customerId = request.getCustomerId();
        // ここで引けた顧客行は税率解決(V25)でも使い回す — 同じ行を二度引かないため
        Customer resolvedCustomer = null;
        if (customerId == null) {
            resolvedCustomer = findExistingVbaCustomer(request);
            if (resolvedCustomer != null) {
                customerId = resolvedCustomer.getId();
            }
        }

        // 取引日: VBAから指定された日付 or 現在時刻
        LocalDateTime trxDate = resolveVbaTransactionDate(request);
        if ((request.getTransactionDateTime() == null || request.getTransactionDateTime().isBlank())
                && request.getTransactionDate() != null && !request.getTransactionDate().isEmpty()) {
            try {
                LocalDate d = LocalDate.parse(request.getTransactionDate());
                // 当日なら現在時刻を使用（VBAは日付のみ送信するため）
                // 過去日の場合は正午を仮設定（00:00よりは妥当）
                if (d.equals(LocalDate.now(JstBusinessDate.ZONE))) {
                    trxDate = LocalDateTime.now(JstBusinessDate.ZONE);
                } else {
                    trxDate = d.atTime(12, 0);
                }
            } catch (Exception ignored) { /* パース失敗は現在時刻 */ }
        }

        // 伝票種別（M1）: 明示値 > 顧客マスタの売り先フラグ > PURCHASE。
        // 渡すのは request.getCustomerId() ではなく、直前 751-786 で解決済みの customerId。
        // VBA 同期では顧客が無ければ自動作成されるため、request 側は null のままであり、
        // そちらを渡すとフラグを見に行けず全て仕入に落ちる。
        // VBA は売買を知らないので、実質このフラグだけが効く。
        String slipType = resolveSlipType(request.getSlipType(), customerId);
        // Excel v4（fiveYenPurchase=true）は Web と同じ口径で算出する（設計 §1-2「v4 统一到 Web 口径」・A 予審③ 11-19）:
        // 買いは 5 円・売りは行の税区分（INCL＝税込単価）を読む。Web の新規（calculateAndBuildItem(…, true)＋
        // computeItemTotals(…, true)）と同じ道なので、Excel の新規と原様の重存（Web の update）で合計が動かない。
        // 旧 VBA 同期（false）は従来どおり: 5 円なし・売りは全行を税抜として外税
        boolean fiveYen = fiveYenPurchase;

        // VBA経路の支払方法: 明示値のみ受け入れ、省略時はCASH（現場は現金前提）
        String vbaPaymentMethod = normalizeAndValidatePaymentMethod(request.getPaymentMethod());
        String effectivePaymentMethod = vbaPaymentMethod != null ? vbaPaymentMethod : "CASH";
        BigDecimal taxRate = resolveTaxRate(slipType, request.getTaxRate(), resolvedCustomer, customerId);
        BigDecimal previewTotal = previewRequestTotal(request, slipType, taxRate, false);
        guardNewOutstandingOrder(new OutstandingOrderProjection(trxDate.toLocalDate(), slipType,
                effectivePaymentMethod, initialStatus, previewTotal));

        // Only after the close guard may the VBA compatibility path create a customer master row.
        VbaCustomerLookup lookup = VbaCustomerLookup.NONE;
        if (customerId == null) {
            lookup = resolveVbaCustomer(request);
            resolvedCustomer = lookup.found();
            if (resolvedCustomer != null) customerId = resolvedCustomer.getId();
        }

        Slip slip = Slip.builder()
                .slipNo(slipNo)
                .transactionDate(trxDate)
                .customerId(customerId)
                // 控えの顧客名も登録番号を外す — 番号はマスタの専用列（V35）にあり、
                // ここに残すと V37 が掃除した GROUP BY customer_name（取引先ランキング）が
                // 翌日から「番号あり/なし」の 2 行に割れ直す
                .customerName(JapaneseNameNormalizer.stripInvoiceRegistration(
                        JapaneseNameNormalizer.normalize(request.getCustomerName())))
                // 取引時点の顧客区分を控える（V42）。VBA は区分を送ってこないので、
                // ここで解決済みの customerId からマスタを引いて焼く
                // 既に引けている顧客行があれば使い回す（無い＝ID 指定のみなら引き直す）
                .customerCategory(resolvedCustomer != null
                        ? resolveCustomerCategorySnapshot(resolvedCustomer)
                        : resolveCustomerCategorySnapshotById(customerId))
                .plateNo(request.getPlateNo())
                .region(request.getRegion())
                .plateRegion(request.getPlateRegion())
                .plateClass(request.getPlateClass())
                .plateKana(request.getPlateKana())
                .operatorName(request.getOperatorName())
                .remarks(request.getRemarks())
                .slipType(slipType)
                .paymentMethod(effectivePaymentMethod)
                .status(initialStatus)  // VBA経由 = 印刷済み / Excel v4 = 保存だけ（印刷は面板の確認の後）
                // Excel から来た行は本人確認の記録を持たない。差し引きの対象でもないので
                // 「Excel経由・未確認」と名乗らせる（裁定 18）—— NULL のままにすると
                // 「まだ記録していない」と見分けが付かなくなる
                .infoProvisionStatus(SlipDeductionDecision.EXCEL)
                .printedAt(savedNotPrinted ? null : trxDate)
                .build();

        BigDecimal totalNetWeight = BigDecimal.ZERO;
        BigDecimal totalAmount = BigDecimal.ZERO;

        List<SlipItem> items = new java.util.ArrayList<>();
        List<Product> autoCreatedProducts = new java.util.ArrayList<>();
        if (request.getItems() != null) {
            for (int i = 0; i < request.getItems().size(); i++) {
                CreateSlipRequest.CreateSlipItemRequest itemReq = request.getItems().get(i);
                Long resolvedProductId = ensureProductExists(itemReq, slip.getSlipNo(), slipType, autoCreatedProducts);
                itemReq.setProductId(resolvedProductId);

                SlipItem item;
                // VBA送来の事前計算値があれば再計算せずそのまま使う
                if (itemReq.getNetWeight() != null && itemReq.getAmount() != null) {
                    item = buildItemFromVba(i + 1, itemReq);
                } else {
                    item = calculateAndBuildItem(i + 1, itemReq, slipType, fiveYen);
                }
                applyTaxMaterialSnapshot(item, itemReq, null, request.getOperatorName());
                items.add(item);
                if (item.getNetWeight() != null) totalNetWeight = totalNetWeight.add(item.getNetWeight());
                if (item.getAmount() != null) totalAmount = totalAmount.add(item.getAmount());
            }
        }

        slip.setTotalNetWeight(totalNetWeight);

        // 消費税(V25): 仕入=内税逆算 / 販売=外税加算。VBA は税率を送ってこないので、
        // 顧客既定 → 会社既定(10%) の順で解決して伝票に焼き付ける。
        // 顧客行は上で引けていればそれを使う（無ければ販売のときだけ引き直す）。
        slip.setTaxRate(taxRate);
        SlipTaxCalculator.Totals totals = computeItemTotals(slipType, totalAmount, items, taxRate, fiveYen);
        slip.setTotalAmount(totals.totalAmount());
        slip.setTaxAmount(totals.taxAmount());
        return new PreparedVbaSlip(slip, items, autoCreatedProducts, lookup, customerId, slipType, savedNotPrinted,
                request.getOperatorName(), Boolean.TRUE.equals(request.getCreateLedgerEntry()), totalAmount);
    }

    /** {@link #prepareFromVba} の結果（検証済み・未挿入）。番号を採ったら {@link #insertPreparedFromVba} へ */
    record PreparedVbaSlip(Slip slip, List<SlipItem> items, List<Product> autoCreatedProducts, VbaCustomerLookup lookup,
                           Long customerId, String slipType, boolean savedNotPrinted, String operatorName,
                           boolean createLedgerEntry, BigDecimal totalAmount) {}

    /** {@link #createFromVba} の後半: 番号を焼いて挿入し、監査・統計・出荷／記帳・法定台帳を Web と同じ所で */
    SlipDTO insertPreparedFromVba(PreparedVbaSlip prepared, Integer slipNo) {
        Slip slip = prepared.slip();
        List<SlipItem> items = prepared.items();
        VbaCustomerLookup lookup = prepared.lookup();
        Long customerId = prepared.customerId();
        String slipType = prepared.slipType();
        boolean savedNotPrinted = prepared.savedNotPrinted();
        BigDecimal totalAmount = prepared.totalAmount();
        slip.setSlipNo(slipNo);

        slipMapper.insert(slip);

        // 伝票番号予約の消し込み（VBA「+」ボタンで予約された番号の伝票が到着）
        clearSlipNoReservation(slip.getSlipNo());

        // 採番前に作った品目の出所を補ってからログ（Web の create と同じ）
        for (Product created : prepared.autoCreatedProducts()) {
            if (!Objects.equals(created.getCreatedFromSlipNo(), slipNo)) {
                created.setCreatedFromSlipNo(slipNo);
                productMapper.updateById(created);
            }
            log.info("品目マスタ自動登録（レビュー待ち）: name={} slipNo={} productId={}",
                    created.getName(), slipNo, created.getId());
        }

        for (SlipItem item : items) {
            item.setSlipId(slip.getId());
            slipItemMapper.insert(item);
        }
        slip.setItems(items);

        // 監査ログ
        slipAuditService.logAction(slip, "CREATE", null, prepared.operatorName());
        if (lookup.ambiguous()) {
            // 旧識別子が複数の現役顧客を指した — 誰にも掛けず客人未定で保存した事実を伝票側に残す。
            // customers 側には行が無いので、後から辿れる手掛かりはここと vba_sync_logs の message だけ
            slipAuditService.logAction(slip, "VBA_CUSTOMER_AMBIGUOUS", null, prepared.operatorName());
        }

        // 顧客統計更新（裁定 226: 売買とも数える）
        if (customerId != null) {
            addCustomerStatsInSavepoint(customerId, slip.getTransactionDate(), slip.getTotalAmount(), "VBA_CREATE");
        }

        // VBA同期では通知しない(Excel側で送信済み)

        // SALE伝票は出荷管理に記録（出納帳には入れない）
        // どちらも NESTED = 同じ接続の savepoint（createInternal 側のコメント参照）。
        // この経路は欠番復旧(recoverSlip)も通る — Excel 廃止後も残る入口。
        if ("SALE".equals(slipType)) {
            try {
                inventoryService.createOutboundFromSaleSlip(slip);
            } catch (Exception e) {
                log.error("VBA同期: 伝票 No.{} は保存済み。在庫出荷(OUTBOUND)の作成だけが失敗しました " +
                        "— 在庫管理から手動で作成してください: {}",
                        slip.getSlipNo(), e.toString(), e);
            }
            // 売掛金チェーン: 正式出荷（awaiting_payment）を派生作成
            try {
                shipmentService.createFromSaleSlip(slip);
            } catch (Exception e) {
                log.error("VBA同期: 伝票 No.{} は保存済み。売掛金台帳（派生出荷）の作成だけが失敗しました " +
                        "— 出荷を手動で作成してください: {}",
                        slip.getSlipNo(), e.toString(), e);
            }
        } else if (!savedNotPrinted && prepared.createLedgerEntry()) {
            // ↑ Excel v4 は記入しない（未印刷の伝票を出納帳へ入れない。記入は Web と同じ「出納帳へ記入」で）
            // PURCHASE伝票のみ出納帳エントリ作成（「記録する」押した場合）
            // 記帳の唯一の入口 confirmSlipToLedger に委譲
            // （出納帳 + ステータスLEDGER_CONFIRMED + ledgerConfirmedAt + 在庫入庫 + 監査ログ）
            // → countTodaySlips（本日第N件目）がVBA経由の記帳も正しくカウントするようになる
            try {
                // Detailed 版を使う。単引数版は「記帳はできたが買掛金は立たなかった」警告を
                // 戻り値ごと捨てており、<b>生産の主経路である VBA 同期では、その警告が
                // どこにも現れなかった</b> — 月結・振込なのに顧客が紐付いていない伝票が来ると、
                // 債務が立たないまま「記帳成功」だけが残る。画面の無い経路なので、
                // せめて伝票番号つきでログに出して、後から追える形にする。
                var outcome = cashManagementService.confirmSlipToLedgerDetailed(slip.getId());
                // 返却DTO用にローカルのslipにも反映（DB値はconfirmSlipToLedgerが更新済み）
                slip.setStatus("LEDGER_CONFIRMED");
                slip.setLedgerConfirmedAt(LocalDateTime.now());
                log.info("VBA同期: 出納帳エントリ作成 slipNo={} amount={}", slip.getSlipNo(), totalAmount);
                if (outcome.payableWarning() != null) {
                    log.warn("VBA同期: 伝票 No.{} は記帳できましたが買掛金は立っていません — {}",
                            slip.getSlipNo(), outcome.payableWarning());
                }
            } catch (Exception e) {
                log.warn("VBA同期: 出納帳エントリ作成失敗 slipNo={} error={}", slip.getSlipNo(), e.getMessage());
            }
        }


        // 法定台帳（便4）: 明細が揃ったこの時点で 1 行を置く。
        // 🔴 印刷点ではなく保存点に挂ける —— Excel 経路は毎日 50〜90 件あるが
        //    Web の印刷を 1 度も通らない（裁定 18）。印刷点だと台帳が数十件しか載らず、
        //    しかも画面は全部緑のままになる。
        upsertLegalLedgerInSavepoint(slip, SlipLegalLedgerService.Origin.EXCEL, "Excel 同期");
        return toDTO(slip);
    }

    // ========== 欠番の復旧（F5/B5） ==========

    /** 復旧経路の {@code vba_sync_logs.source}。通常のVBA同期と区別するための印 */
    public static final String RECOVERY_SOURCE = "web-recovery";

    /**
     * 欠番の復旧（F5/B5）— <b>Excel が失った伝票を元の番号・元の日付で入れ直す</b>。
     * 検出（F5）を解決に繋げるための唯一の入口。ADMIN 限定（Controller 側で担保）。
     *
     * <h2>なぜ create ではなく createFromVba に委譲するのか</h2>
     * <p>{@code createInternal}（= {@code create} の本体）は
     * <b>取引日を無条件で {@code LocalDateTime.now()} にする</b>。復旧でこれを使うと、
     * 3日前に失われた伝票が「今日の売上」として日次統計・税務CSV・
     * F5 自身の走査窓に入り込み、静かに数字を壊す。加えて status を SAVED にし
     * （実際には現場で印刷済みの紙が存在する）、顧客通知まで飛ばす。</p>
     * <p>{@code createFromVba} はこの3点すべてが正しい —
     * 指定日をそのまま使い、status は PRINTED、通知は送らない。
     * さらに冪等で、{@code vba_sync_logs} に自分で記録を残す。</p>
     *
     * <h2>ガード（順に）</h2>
     * <ol>
     *   <li>伝票番号・元の取引日が無ければ 400（日付を省略させない —
     *       {@code createFromVba} は日付未指定なら「今」に落ちるため）</li>
     *   <li>その番号に既に伝票があれば 409（作廃済みでも番号は占有されている）</li>
     *   <li><b>F5 と同じ口径で「本当に欠番か」を確認</b>する。
     *       {@code RECYCLED_OR_MISSING}（期限切れ予約行が残っている番号）は
     *       <b>409 で拒否</b>する — 期限切れの Web 予約は
     *       {@code generateNextSlipNo()} が再利用する対象であり、
     *       ここで先に埋めると、後から採番された別の伝票と番号が衝突する
     *       （UNIQUE 違反、最悪は現場が同じ番号の紙を2枚持つ）。
     *       {@code MISSING}（予約痕跡ごと消えている）だけを許す。</li>
     * </ol>
     *
     * <p>push 時点の欠番検出は行わない（{@code detectPushTimeGaps=false}）—
     * 復旧は定義上「後ろへの穴埋め」なので判定対象ではない。</p>
     */
    public VbaSyncResultDTO recoverSlip(CreateSlipRequest request) {
        if (request == null || request.getSlipNo() == null) {
            throw new IllegalArgumentException("復旧する伝票番号（slipNo）は必須です。");
        }
        Integer slipNo = request.getSlipNo();

        boolean hasDate = (request.getTransactionDateTime() != null
                && !request.getTransactionDateTime().isBlank())
                || (request.getTransactionDate() != null && !request.getTransactionDate().isEmpty());
        if (!hasDate) {
            throw new IllegalArgumentException(
                    "復旧には元の取引日（transactionDate または transactionDateTime）が必須です。"
                    + "省略すると本日の日付で登録され、日次集計・税務CSVが狂います。");
        }

        if (findBySlipNo(slipNo) != null) {
            throw new IllegalStateException(String.format(
                    "伝票 %d は既に存在します（作廃済みの伝票も番号を占有します）。"
                    + "内容を直す場合は通常の伝票編集を使ってください。", slipNo));
        }

        // F5 と同じ欠番の口径で確認する（ここで判定を書き直すと必ず F5 とずれる）
        LocalDateTime cutoff = LocalDateTime.now().minusHours(RESERVATION_EXPIRY_HOURS);
        List<SyncHealthDTO.Gap> qualified = syncHealthMapper.findGaps(slipNo, slipNo, cutoff, 1);
        if (qualified == null || qualified.isEmpty()) {
            throw new IllegalStateException(String.format(
                    "伝票 %d は現在「欠番」ではありません。まだ有効な伝票番号予約（24時間以内）が"
                    + "残っているため、これから正規に使われる可能性があります。"
                    + "予約が期限切れになるまで待つか、同期健全性画面で状態を確認してください。", slipNo));
        }
        String kind = qualified.get(0).getKind();
        if (!"MISSING".equals(kind)) {
            throw new IllegalStateException(String.format(
                    "伝票 %d は「%s」— 期限切れの伝票番号予約が残っており、"
                    + "次回の伝票採番で<再利用>される番号です。ここで復旧すると、"
                    + "後から採番された別の伝票と番号が衝突します。"
                    + "復旧できるのは予約の痕跡ごと消えている番号（MISSING）だけです。"
                    + "この番号は再利用されるまで待ってください。", slipNo, kind));
        }

        // 復旧であることを痕跡に残す（vba_sync_logs.source）
        request.setSource(RECOVERY_SOURCE);
        request.setUpdateIfExists(Boolean.FALSE);
        request.setCreateLedgerEntry(Boolean.FALSE);

        VbaSyncResultDTO result = syncFromVbaInternal(request, false);
        if ("ERROR".equals(result.getStatus())) {
            throw new IllegalArgumentException("伝票の復旧に失敗しました: " + result.getMessage());
        }
        log.warn("伝票を復旧しました: slipNo={} 取引日={} 顧客={}（Excel から失われた伝票の再投入）",
                slipNo,
                request.getTransactionDateTime() != null && !request.getTransactionDateTime().isBlank()
                        ? request.getTransactionDateTime() : request.getTransactionDate(),
                request.getCustomerName());
        return result;
    }

    /**
     * VBA出納帳確認: 指定slipNoの伝票に対して出納帳エントリを作成
     * Excelで「記録する」を押した場合にのみ呼ばれる。幂等（既存エントリがあればスキップ）。
     */
    public Map<String, Object> confirmLedgerEntry(Integer slipNo) {
        Map<String, Object> result = new HashMap<>();

        // 伝票を検索
        LambdaQueryWrapper<Slip> qw = new LambdaQueryWrapper<>();
        qw.eq(Slip::getSlipNo, slipNo);
        Slip slip = slipMapper.selectOne(qw);
        if (slip == null) {
            result.put("status", "NOT_FOUND");
            result.put("message", "伝票 " + slipNo + " が見つかりません");
            return result;
        }

        // SALE伝票は出納帳に記録不可
        if ("SALE".equals(slip.getSlipType())) {
            result.put("status", "SALE_NOT_ALLOWED");
            result.put("message", "販売伝票は出納帳に記録できません。出荷管理で管理されます。");
            return result;
        }

        // 作廃済み伝票は記帳不可（状態遷移ガード）
        if ("VOID".equals(slip.getStatus())) {
            result.put("status", "VOID_NOT_ALLOWED");
            result.put("message", "作廃済みの伝票は出納帳に記録できません");
            return result;
        }

        // Web の伝票は印刷してから記入（大王 2026-09-26）。判断は CashManagementService の 1 か所 ——
        // 核も同じ判断で例外を投げるが、ここで先に理由を返すと「実行」の画面が理由を言える
        if (cashManagementService.webSlipNotYetPrinted(slip)) {
            result.put("status", "NOT_PRINTED");
            result.put("message", CashManagementService.WEB_SLIP_NOT_PRINTED_MESSAGE);
            return result;
        }

        // 幂等チェック（冪等キー = slipId）: 既に出納帳エントリがあればスキップ
        if (cashManagementService.isSlipConfirmed(slip.getId())) {
            result.put("status", "ALREADY_EXISTS");
            result.put("message", "出納帳エントリは既に存在します");
            return result;
        }

        // 記帳の唯一の入口に委譲（出納帳 + ステータス更新 + 在庫入庫 + 監査ログ）
        var outcome = cashManagementService.confirmSlipToLedgerDetailed(slip.getId());

        log.info("VBA出納帳確認: slipNo={} amount={}", slipNo, slip.getTotalAmount());

        result.put("status", "CREATED");
        result.put("slipNo", slipNo);
        result.put("amount", slip.getTotalAmount());
        // 記帳は成立したが買掛金が立たなかった場合の警告（顧客未登録など）
        if (outcome.payableWarning() != null) {
            result.put("warning", outcome.payableWarning());
        }
        return result;
    }

    public Map<String, Object> confirmLedgerEntryFromVba(Integer slipNo) {
        Map<String, Object> result = confirmLedgerEntry(slipNo);
        auditVbaWrite("LEDGER_CONFIRM", slipNo, String.valueOf(result.getOrDefault("status", "ACCEPTED")));
        return result;
    }

    // ========== VBA今日件数 ==========

    /**
     * 今日「記録する」で出納帳に記入された伝票件数を返す。
     * VBAの SendEmail.bas で「本日第N件目」表示に使用。
     * ledger_confirmed_at が本日の伝票をカウントする。
     */
    @Transactional(readOnly = true)
    public Integer getMaxSlipNo() {
        return slipMapper.getCurrentSlipNo();
    }

    /**
     * 序列から次の伝票番号を予約する（nextval を呼ぶため番号は消費される）。
     * VBA の「+」ボタンや Web 新規伝票作成時に使用。
     *
     * 予約番号は slip_no_reservations に記録される。伝票が実際に作成された時点で
     * 行が消し込まれ、24時間を超えて未使用のままの番号は次回採番時に再利用される
     * （伝票番号の連番・欠番なしルールの防護）。
     */
    public Integer reserveNextSlipNo() {
        Integer slipNo = generateNextSlipNo();
        try {
            slipNoReservationMapper.insert(SlipNoReservation.builder()
                    .slipNo(slipNo)
                    .reservedAt(LocalDateTime.now())
                    .build());
        } catch (Exception e) {
            // 予約記録の失敗は採番自体を妨げない（記録がなければ従来通りの挙動になるだけ）
            log.warn("伝票番号予約の記録に失敗: slipNo={} error={}", slipNo, e.getMessage());
        }
        return slipNo;
    }

    /**
     * Excel v4 の新規（有網・仮番の補発・続き伝票の増えた枚）用に、正式番号を 1 つ採る。Web と同じ序列で、
     * 呼び出し側が同じ取引の中ですぐ伝票にする。{@link #reserveNextSlipNo} と違い slip_no_reservations には書かない
     * （予約は 24 時間で期限切れになり次の採番で<b>再利用される</b>・ここは予約ではない）。
     */
    public Integer allocateSlipNoForExcelBlock() {
        return generateNextSlipNo();
    }

    public Integer reserveNextSlipNoFromVba() {
        Integer slipNo = reserveNextSlipNo();
        auditVbaWrite("RESERVE_SLIP_NO", slipNo, "RESERVED");
        return slipNo;
    }

    /**
     * 伝票番号予約の消し込み: 指定番号で伝票が作成されたら予約行を削除する。
     */
    private void clearSlipNoReservation(Integer slipNo) {
        if (slipNo == null) return;
        try {
            slipNoReservationMapper.deleteById(slipNo);
        } catch (Exception e) {
            log.warn("伝票番号予約の消し込みに失敗: slipNo={} error={}", slipNo, e.getMessage());
        }
    }

    /**
     * 期限切れ予約の整理（毎時実行）。
     * 24時間を超えて未使用の予約について:
     *   - その番号の伝票が既に存在する → 消し込み漏れの予約行を削除
     *   - 伝票が存在しない → 行は残す（次回採番 generateNextSlipNo() で再利用される）。
     *     行を削除すると再利用の手掛かりが失われ恒久欠番になるため、削除せずログのみ。
     */
    @org.springframework.scheduling.annotation.Scheduled(cron = "0 0 * * * *", zone = "Asia/Tokyo")
    public void reclaimExpiredReservations() {
        try {
            LocalDateTime cutoff = LocalDateTime.now().minusHours(RESERVATION_EXPIRY_HOURS);
            List<SlipNoReservation> expired = slipNoReservationMapper.selectList(
                    new LambdaQueryWrapper<SlipNoReservation>()
                            .lt(SlipNoReservation::getReservedAt, cutoff)
                            .orderByAsc(SlipNoReservation::getSlipNo));
            for (SlipNoReservation r : expired) {
                if (findBySlipNo(r.getSlipNo()) != null) {
                    // 伝票は既に作成済み（消し込み漏れ）→ 予約行を削除
                    slipNoReservationMapper.deleteById(r.getSlipNo());
                    log.info("期限切れ予約を整理: slipNo={} は伝票作成済みのため予約行を削除しました。", r.getSlipNo());
                } else {
                    log.warn("未使用の期限切れ伝票番号予約: slipNo={} (予約日時: {})。次回の伝票採番で再利用されます。",
                            r.getSlipNo(), r.getReservedAt());
                }
            }
        } catch (Exception e) {
            log.warn("期限切れ予約の整理に失敗: {}", e.getMessage());
        }
    }

    @Transactional(readOnly = true)
    public int countTodaySlips() {
        LocalDate today = LocalDate.now();
        LambdaQueryWrapper<Slip> qw = new LambdaQueryWrapper<>();
        qw.ge(Slip::getLedgerConfirmedAt, today.atStartOfDay())
          .lt(Slip::getLedgerConfirmedAt, today.plusDays(1).atStartOfDay());
        return Math.toIntExact(slipMapper.selectCount(qw));
    }

    // ========== VBA拉取（Web→Excel） ==========

    /**
     * VBA定時拉取用: 指定条件の伝票一覧を返す（明細含む）。
     * slipNoFrom指定時はそれより大きいslipNoのみ返す。
     * 日付範囲指定時はその範囲内の伝票を返す。
     * デフォルトは当日の伝票。
     */
    @Transactional(readOnly = true)
    public List<SlipDTO> pullForVba(Integer slipNoFrom, LocalDate dateFrom, LocalDate dateTo, Integer limit) {
        LambdaQueryWrapper<Slip> qw = new LambdaQueryWrapper<>();
        qw.ne(Slip::getStatus, "VOID");

        if (slipNoFrom != null) {
            qw.gt(Slip::getSlipNo, slipNoFrom);
        }

        if (dateFrom != null) {
            qw.ge(Slip::getTransactionDate, dateFrom.atStartOfDay());
        }
        if (dateTo != null) {
            qw.lt(Slip::getTransactionDate, dateTo.plusDays(1).atStartOfDay());
        }

        // デフォルト: slipNoFromも日付も指定なし → 当日
        if (slipNoFrom == null && dateFrom == null && dateTo == null) {
            LocalDate today = LocalDate.now();
            qw.ge(Slip::getTransactionDate, today.atStartOfDay());
            qw.lt(Slip::getTransactionDate, today.plusDays(1).atStartOfDay());
        }

        qw.orderByAsc(Slip::getSlipNo);

        if (limit != null && limit > 0) {
            // 上限を設けてメモリ枯渇を防ぐ
            qw.last("LIMIT " + Math.min(limit, 2000));
        }

        List<Slip> slips = slipMapper.selectList(qw);

        // 明細を一括読み込みしてDTOに変換（N+1回避）
        loadItemsBatch(slips);
        return toDTOList(slips);
    }

    /**
     * VBA全量同期用: 全伝票番号のリストを返す（VOID除外）。
     */
    @Transactional(readOnly = true)
    public List<Integer> getAllSlipNumbers() {
        LambdaQueryWrapper<Slip> qw = new LambdaQueryWrapper<>();
        qw.ne(Slip::getStatus, "VOID");
        qw.isNotNull(Slip::getSlipNo);
        qw.select(Slip::getSlipNo);
        qw.orderByAsc(Slip::getSlipNo);
        return slipMapper.selectList(qw).stream()
                .map(Slip::getSlipNo)
                .filter(java.util.Objects::nonNull)
                .collect(Collectors.toList());
    }

    /** Validate every supplied line ID before the rebuild; no-ID clients retain their existing behavior. */
    private Map<Long, SlipItem> validateOriginalItemIds(Long slipId, CreateSlipRequest request) {
        if (request.getItems() == null || request.getItems().stream().noneMatch(item -> item.getItemId() != null)) {
            return java.util.Collections.emptyMap();
        }
        Map<Long, SlipItem> originals = slipItemMapper.selectList(new LambdaQueryWrapper<SlipItem>()
                        .eq(SlipItem::getSlipId, slipId)).stream()
                .collect(Collectors.toMap(SlipItem::getId, Function.identity()));
        Set<Long> used = new java.util.HashSet<>();
        for (CreateSlipRequest.CreateSlipItemRequest item : request.getItems()) {
            Long itemId = item.getItemId();
            if (itemId == null) continue;
            if (itemId <= 0 || !originals.containsKey(itemId) || !used.add(itemId)) {
                throw new IllegalArgumentException("明細IDがこの伝票に存在しないか、重複しています");
            }
        }
        return originals;
    }

    /** A product rename is still the same product; unrelated names cannot borrow its snapshot. */
    private boolean isSameProductForUnit(SlipItem original, CreateSlipRequest.CreateSlipItemRequest request) {
        String oldName = JapaneseNameNormalizer.matchKey(original.getProductName() == null ? "" : original.getProductName().trim());
        String requestedName = JapaneseNameNormalizer.matchKey(request.getProductName() == null ? "" : request.getProductName().trim());
        if (original.getProductId() == null) return oldName.equals(requestedName);
        if (!original.getProductId().equals(request.getProductId())) return false;
        if (oldName.equals(requestedName)) return true;
        Product current = productMapper.selectById(request.getProductId());
        if (current != null && requestedName.equals(JapaneseNameNormalizer.matchKey(current.getName()))) return true;
        throw new IllegalArgumentException("明細の品名と商品IDが一致しません");
    }

    // ========== 更新伝票 ==========

    public SlipDTO update(Long id, CreateSlipRequest request) {
        return update(id, request, false);
    }

    /**
     * Excel v4 の修正（{@code PUT /excel/slips}）。中身は Web の {@link #update(Long, CreateSlipRequest)} と同じ 1 本で、
     * 違うのは法定台帳の出どころだけ: <b>伝票の生まれのまま保つ</b>（Excel で開いた伝票は EXCEL＝「Excel経由・未確認」・V101 裁定 18、
     * Web で開いた伝票は WEB）。Web の修正の口径は変えない。
     */
    public SlipDTO updateFromExcel(Long id, CreateSlipRequest request) {
        return update(id, request, true);
    }

    private SlipDTO update(Long id, CreateSlipRequest request, boolean fromExcel) {
        boolean forced = forgetCounterWhenForced(request);
        // 支払方法・伝票種別の検証は先に行う（不正値なら何も変更しない）
        String requestedPaymentMethod = normalizeAndValidatePaymentMethod(request.getPaymentMethod());
        String requestedSlipType = normalizeAndValidateSlipType(request.getSlipType());

        // 旧客と変更先を ID 昇順で押さえてから伝票 → 受付。統合／申告補完の錠順と揃える。
        Long lockedCustomer = counterJdbc != null
                ? CounterSessionService.lockCustomersBeforeSlip(counterJdbc, id, request.getCustomerId()) : null;
        // 受付の初回attachも同じ伝票錠を取る。commit後のquick出所を見てから明細を再判定する。
        if(counterJdbc!=null) counterJdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE",id);
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        if (counterJdbc != null && !Objects.equals(slip.getCustomerId(), lockedCustomer))
            throw new SlipConflictException("伝票のお客様が変更されました。再読込してください");

        // G6: 保存し直しで顧客を証件の人以外へ変えさせない
        refuseSlipForAnotherPerson(request.getCounterSessionId(), request.getCustomerId());
        // 強制印刷は結び付いた受付の門（表示資料・別人の来店）も見ない —— 受付の行も署名もそのまま残す
        if(counterJdbc!=null && !forced) {
            var linked=CounterSessionService.sessionForSlip(counterJdbc,slip.getId());
            if(!CounterTransactionProfileService.requireSavedProfile(counterJdbc,linked.orElse(request.getCounterSessionId()),slip.getId(),request)
                    && CounterTransactionProfileService.snapshotForSave(counterJdbc,linked.orElse(request.getCounterSessionId()),
                        request,slip.getId(),slip.getVersion())==null)
                CounterSeparateVisitorService.requireSlip(counterJdbc,linked.orElse(request.getCounterSessionId()),request);
            CounterSeparateVisitorService.requireSavedSlip(counterJdbc,linked.orElse(request.getCounterSessionId()),slip.getId());
        }

        // 監査用に変更前データを保存
        Slip oldData = Slip.builder()
                .id(slip.getId()).slipNo(slip.getSlipNo())
                .transactionDate(slip.getTransactionDate())
                .customerId(slip.getCustomerId()).customerName(slip.getCustomerName())
                .transactionAddress(slip.getTransactionAddress()).transactionProfileChoice(slip.getTransactionProfileChoice())
                .plateNo(slip.getPlateNo()).region(slip.getRegion())
                .plateRegion(slip.getPlateRegion()).plateClass(slip.getPlateClass()).plateKana(slip.getPlateKana())
                .operatorName(slip.getOperatorName()).remarks(slip.getRemarks())
                .totalNetWeight(slip.getTotalNetWeight()).totalAmount(slip.getTotalAmount())
                .taxAmount(slip.getTaxAmount()).status(slip.getStatus())
                // 売買の訂正は締めの金額を 2 倍動かす。誰がいつ反転させたかを必ず残す（M1）
                .slipType(slip.getSlipType())
                .build();

        // 作廃済みの伝票は編集不可（復元してから編集する）
        if ("VOID".equals(slip.getStatus())) {
            throw new IllegalStateException("作廃済み（VOID）の伝票は編集できません。先に復元してください。");
        }

        // 記帳済みの伝票は編集不可
        if ("LEDGER_CONFIRMED".equals(slip.getStatus())) {
            throw new IllegalStateException("記入済みの伝票は編集できません。先に出納帳の記録を取り消してください。");
        }

        // 印刷済みの伝票は編集不可。
        // 以前は黙って SAVED へ降格し printedAt を消していたため、
        // 「印刷して客に渡した」という事実が履歴から消え、再印刷の要否が判断できなくなっていた。
        // 画面では PRINTED は編集ロック済みで、先に「編集に戻す」（印刷取消）を通す導線があるため、
        // ここに来るのは二重端末の競合など、利用者に見えるべき場面だけ。
        if ("PRINTED".equals(slip.getStatus())) {
            throw new IllegalStateException(
                    "印刷済みの伝票は編集できません。伝票の「編集に戻す」（印刷取消）を行ってから編集してください。");
        }

        // 楽観ロック(V17): 画面が持っている版数と食い違っていれば、明細に触れる前に弾く
        if (request.getVersion() != null && !request.getVersion().equals(slip.getVersion())) {
            throw new IllegalStateException(CONFLICT_MSG);
        }

        // 顧客統計補償用: 更新前の顧客ID・合計金額・伝票種別を退避
        Long oldCustomerId = slip.getCustomerId();
        BigDecimal oldTotalAmount = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;
        // 旧データの slip_type は NULL（V3 以前の行）もあり得る。以降の比較を1箇所に閉じるため
        // ここで PURCHASE に正規化する。
        String oldSlipType = "SALE".equals(slip.getSlipType()) ? "SALE" : "PURCHASE";

        // 伝票種別（M1）: 明示値 > 既存の種別。
        // 「無指定は既存維持」は支払方法と同じ契約にする — VBA や旧クライアントの再送で
        // 確定済みの SALE が黙って PURCHASE に反転するのが最も危ない事故（誤差が金額の2倍）
        // だから、種別が動くのは画面が明示的にそう言ったときだけにする。
        // 「顧客を差し替えたら売り先フラグに追随する」再判定は画面側で行い、その結果を
        // 明示値として送ってくる。人が目で見て確定した値だけがここを通る。
        String newSlipType = requestedSlipType != null ? requestedSlipType : oldSlipType;
        // 整単の税別。旧混在単は明細を触らない再保存だけ原値で通す（判断は prepare に一本化）。
        if ("SALE".equals(newSlipType)) loadItems(slip);
        SaleOrderPriceTaxMode.prepare(request, newSlipType, slip);

        // 🔴 拆単の束の成員は顧客も種別（仕入/販売）も変えられない（束の 1 万円・印紙の判断が崩れる）。全束同時の変更は作らず 409
        if (slip.getSplitGroupKey() != null) {
            if (request.getCustomerId() != null && !Objects.equals(request.getCustomerId(), slip.getCustomerId())) {
                throw new IllegalStateException(SPLIT_MEMBER_LOCKED_MSG);
            }
            if (!Objects.equals(newSlipType, oldSlipType)) throw new IllegalStateException(SPLIT_MEMBER_LOCKED_MSG);
        }

        Long projectedCustomerId = request.getCustomerId() != null
                ? request.getCustomerId() : slip.getCustomerId();
        String projectedPaymentMethod = requestedPaymentMethod != null
                ? requestedPaymentMethod : slip.getPaymentMethod();
        if ("SALE".equals(newSlipType)) projectedPaymentMethod = "CASH";
        BigDecimal projectedTaxRate = resolveTaxRate(newSlipType, request.getTaxRate(),
                loadCustomerOrNull(projectedCustomerId), projectedCustomerId);
        BigDecimal projectedTotal = previewRequestTotal(request, newSlipType, projectedTaxRate, true);
        String finalProjectedPaymentMethod = projectedPaymentMethod;
        slip = guardOutstandingOrderTransition(slip, slip.getTransactionDate().toLocalDate(), fresh ->
                new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(), newSlipType,
                        finalProjectedPaymentMethod, fresh.getStatus(), projectedTotal));

        // 顧客リンク: 明示指定時のみ更新（無指定 null は既存維持）— slipType・支払方法と同じ契約。
        // 以前は無条件代入で、画面が customerId を持っていない再保存（保存直後の再編集など）の
        // たびに既存リンクが NULL へ「解绑」され、顧客統計から静かに消えていた。
        // Web に「顧客リンクを外す」操作は存在しないため、null は常に「知らない」であって
        // 「外せ」ではない。
        if (request.getCustomerId() != null) {
            slip.setCustomerId(request.getCustomerId());
        }
        var transactionChoice = forced
                ? CounterTransactionProfileService.forcedPrintSnapshot(request, counterMasterAddressOf(slip.getCustomerId()))
                : transactionChoiceForUpdate(slip, request);
        slip.setCustomerName(transactionChoice == null ? request.getCustomerName()
                : transactionChoice.path("name").path("value").asText());
        if (transactionChoice != null) {
            slip.setTransactionAddress(transactionChoice.path("address").path("value").asText());
            slip.setTransactionProfileChoice(transactionChoice.toString());
        }
        // 顧客が差し替わったら区分の控えも取り直す（V42）。
        // 既に控えがある伝票で顧客リンクが変わらないなら、同じ値が入り直すだけ。
        // 顧客を特定できないときに null で上書きしないよう、取れたときだけ書く。
        // 開単で選び直した種別 ＞ 档案の種別 ＞ 推定（裁定 Q3・Web だけ。選んでいれば顧客行は引かない）
        String categorySnapshot = request.getCustomerKind() != null ? request.getCustomerKind()
                : resolveWebCustomerCategorySnapshot(null, loadCustomerOrNull(slip.getCustomerId()));
        if (categorySnapshot != null) {
            slip.setCustomerCategory(categorySnapshot);
        }
        slip.setPlateNo(request.getPlateNo());
        slip.setRegion(request.getRegion());
        slip.setPlateRegion(request.getPlateRegion());
        slip.setPlateClass(request.getPlateClass());
        slip.setPlateKana(request.getPlateKana());
        // 名義（屋号／個人）は開単の今の選択がそのまま正（customerName と同じく毎回書く）
        slip.setPrintedTradeName(tradeNameChoice(newSlipType, request));
        if (slip.getPrintedTradeName() != null
                && tradeNameDiffersFromMaster(slip.getPrintedTradeName(), loadCustomerOrNull(slip.getCustomerId()))) {
            log.warn("伝票 {} の屋号が顧客 {} の档案の屋号と違う（保存は続ける）", slip.getId(), slip.getCustomerId());
        }
        slip.setInvoiceNumberSuppressed(suppressionFor(request, CounterInvoiceConfirmService.deniedOnSession(counterJdbc,
                counterJdbc == null ? null : CounterSessionService.sessionForSlip(counterJdbc, slip.getId()).orElse(request.getCounterSessionId()))));
        slip.setOperatorName(request.getOperatorName());
        slip.setRemarks(request.getRemarks());
        slip.setSlipType(newSlipType);
        // 支払方法: 明示指定時のみ更新（無指定は既存値を維持）
        if (requestedPaymentMethod != null) {
            slip.setPaymentMethod(requestedPaymentMethod);
        }
        // SALE に月結・振込は無い。create() と同じ規則で CASH に寄せる
        // （売り伝票は記帳できず買掛金にもならないため、値だけ残ると帳の口径が読めなくなる）
        if ("SALE".equals(newSlipType)) {
            slip.setPaymentMethod("CASH");
        }

        // The outstanding-order guard above owns the established lock order. Read line provenance
        // only after that lock, before deleting anything; an untrusted ID must never be inserted.
        Map<Long, SlipItem> originalItems = validateOriginalItemIds(id, request);

        // 删除旧明细（手动替代 orphanRemoval）
        LambdaQueryWrapper<SlipItem> deleteWrapper = new LambdaQueryWrapper<>();
        deleteWrapper.eq(SlipItem::getSlipId, id);
        slipItemMapper.delete(deleteWrapper);

        BigDecimal totalNetWeight = BigDecimal.ZERO;
        BigDecimal totalAmount = BigDecimal.ZERO;

        List<SlipItem> items = new java.util.ArrayList<>();
        if (request.getItems() != null) {
            for (int i = 0; i < request.getItems().size(); i++) {
                CreateSlipRequest.CreateSlipItemRequest itemReq = request.getItems().get(i);
                // 新品自動登録
                Long resolvedProductId = ensureProductExists(itemReq, slip.getSlipNo(), newSlipType);
                itemReq.setProductId(resolvedProductId);

                SlipItem item = calculateAndBuildItem(i + 1, itemReq, newSlipType, true);
                if (slip.getTaxRate() == null && request.getTaxRate() == null && "SALE".equals(oldSlipType)) {
                    item.setPriceTaxMode("EXCL");
                }
                SlipItem original = originalItems.get(itemReq.getItemId());
                applyTaxMaterialSnapshot(item, itemReq, original, request.getOperatorName());
                if (original != null) {
                    // Reuse only a validated same-slip identity; AUTO still allocates all new lines.
                    item.setId(original.getId());
                    if (isSameProductForUnit(original, itemReq)) item.setUnit(original.getUnit());
                }
                item.setSlipId(id);
                slipItemMapper.insert(item);
                items.add(item);

                if (item.getNetWeight() != null) {
                    totalNetWeight = totalNetWeight.add(item.getNetWeight());
                }
                if (item.getAmount() != null) {
                    totalAmount = totalAmount.add(item.getAmount());
                }
            }
        }

        slip.setTotalNetWeight(totalNetWeight);
        // 合計・消費税・税率(V25)。旧伝票(tax_rate NULL)の内税を守る判断込みで
        // applyUpdatedTotals に一本化している（判断の理由はそちらの javadoc）。
        // 顧客リンクは直前に確定済みなので slip.getCustomerId() をそのまま渡せる。
        slip.setItems(items);
        applyUpdatedTotals(slip, oldSlipType, newSlipType, slip.getCustomerId(), totalAmount, request.getTaxRate(), true);

        // 情報未提供の差し引き（扣税）。🔴 <b>作る側だけに接けると画面から永久に届かない</b> ——
        // 画面は「保存 → 明細を直す → もう一度保存 → 印刷」を通るので、2 度目以降は全部こちらへ来る。
        // applyUpdatedTotals が明細から合計を立て直した<b>後</b>に置く（前に置くと引いた額を
        // 引き直して二重に減る）。固まっている伝票は applyDeduction 自身が素通りする。
        applyDeduction(slip, newSlipType, loadCustomerOrNull(slip.getCustomerId()), request);

        if (!forced) assertQuickVisit(request,slip,items);
        // 🔴 売掛金の守門（大王 2026-10-09 ③④）: 請求書済み・精算済み・直した後の額が既収より小さい → 409 で何も保存しない
        //    （例外はクラス単位の @Transactional で、ここまでに直した明細ごと巻き戻る。version も進めない）。
        //    旧い「入金済みなら 200 を返しつつ出荷だけ古いまま」を無くす。VBA 同期は別入口で、ここは通らない。
        if ("SALE".equals(oldSlipType)) receivableEditGuard.assertEditable(slip, newSlipType, slip.getTotalAmount());
        writeSlipNameColumns(slip);
        // 楽観ロック(V17)の権威ガード: 版数が合わなければ 0 行になる。
        // 検査から更新までのミリ秒単位の競合窓を塞ぐ。クラス単位の @Transactional により
        // 直前に削除・再挿入した明細も一緒にロールバックされる。
        updateSlipGuarded(slip);
        slip.setItems(items);

        reconcileDerivedForSlipType(slip, id, oldSlipType, newSlipType, "update", true);
        // 新額は<b>焼いた額</b>（差し引き後・5 円取整後）。旧額 oldTotalAmount も同じ出どころなので、
        // 戻して足すが対称になる。ここに明細の和を渡すと 1 枚ごとに差が積み残る（区分訂正は元から焼いた額）。
        compensateCustomerStats(slip, oldCustomerId, oldTotalAmount,
                slip.getTotalAmount() != null ? slip.getTotalAmount() : java.math.BigDecimal.ZERO, "update");
        backfillCustomerPlateNo(slip.getCustomerId(), slip.getPlateNo(), "UPDATE");
        backfillCustomerKind(slip.getCustomerId(), request.getCustomerKind(), request.getOperatorName(), "UPDATE");
        backfillCustomerPlateDetails(slip.getCustomerId(), slip, "UPDATE");

        // 監査ログ記録
        slipAuditService.logAction(slip, "UPDATE", oldData, request.getOperatorName());

        // 後日払い: 金額・約定日・相手を待ちの行へ揃える。後日払いをやめたら待ちを取り消す
        cashManagementService.syncPayLaterPayable(slip, request.getPayLaterDueDate());


        // 法定台帳（便4）: 明細が揃ったこの時点で 1 行を置く。
        // 🔴 印刷点ではなく保存点に挂ける —— Excel 経路は毎日 50〜90 件あるが
        //    Web の印刷を 1 度も通らない（裁定 18）。印刷点だと台帳が数十件しか載らず、
        //    しかも画面は全部緑のままになる。
        upsertLegalLedgerInSavepoint(slip, fromExcel ? legalLedger.originOf(slip.getId()) : SlipLegalLedgerService.Origin.WEB,
                request.getOperatorName());
        return toDTO(slip);
    }

    /**
     * 伝票種別に応じた派生データの整合（M1）。
     *
     * <p>SALE は出荷・売掛金の世界、PURCHASE は出納帳・買掛金の世界。
     * 種別を訂正したら、前の世界に作ったものを必ず片付ける。</p>
     *
     * <p>{@link #update} と {@link #correctSlipType} が共有する。片方だけ直すと
     * 「画面から直したときは出荷が消えるが、区分訂正から直したときは残る」のような
     * 経路依存の差が生まれ、同じ 1 枚が売掛金にも仕入にも立つ。</p>
     *
     * @param context ログに出す呼び出し元の名前（"update" / "訂正"）
     */
    private void reconcileDerivedForSlipType(Slip slip, Long id,
                                             String oldSlipType, String newSlipType, String context) {
        reconcileDerivedForSlipType(slip, id, oldSlipType, newSlipType, context, false);
    }

    /**
     * @param strict true = Web の改単（{@link ReceivableEditGuard} を通過済み）。売掛金側の同期が失敗したら<b>握り潰さず</b>
     *               例外にして整個の保存を巻き戻す（伝票は新しい数・売掛金は古い数、を残さない）。
     *               VBA 同期・出納帳からの訂正など守門を通らない経路は false のまま（従来どおり log.warn）。
     */
    private void reconcileDerivedForSlipType(Slip slip, Long id,
                                             String oldSlipType, String newSlipType, String context, boolean strict) {
        if ("SALE".equals(newSlipType)) {
            // 出荷・在庫(OUTBOUND)を作り直す。remove→create の2連呼びにしない —
            // 削除と再作成を 1 つの savepoint に閉じた refresh を使う（途中で落ちても両方まとめて
            // 戻るので「消したのに作れていない」が残らない。InventoryService.refreshOutboundFromSaleSlip）。
            try {
                inventoryService.refreshOutboundFromSaleSlip(slip);
            } catch (Exception e) {
                log.warn("SALE出荷の再作成に失敗({}) slipId={}: {}", context, id, e.getMessage());
                slip.setOutboundWarning(OUTBOUND_FAILED_WARNING);
            }
            // 売掛金チェーン: 派生出荷の金額を更新（無ければ新規作成。消込済みならスキップされる）
            if (strict) {
                shipmentService.refreshDerivedShipmentFromGuardedSlip(slip);   // 失敗は例外のまま上へ（保存ごと巻き戻る）
            } else {
                try {
                    shipmentService.refreshDerivedShipmentFromSlip(slip);
                } catch (Exception e) {
                    log.warn("SALE AR出荷の更新に失敗({}) slipId={}: {}", context, id, e.getMessage());
                }
            }
        } else if ("SALE".equals(oldSlipType)) {
            // SALE → PURCHASE の訂正: 売り側に作った出荷・売掛金を撤去する。
            // 残したままにすると、同じ 1 枚が売掛金にも仕入にも立って二重計上になる。
            // 消込済み／請求書紐付きの派生出荷は ShipmentService 側のガードで保持され、
            // 「要確認」メモが残る（そこは人手で処理する）。
            try {
                inventoryService.removeOutboundBySlipId(id);
            } catch (Exception e) {
                log.warn("SALE→PURCHASE 出荷ロールバックに失敗({}) slipId={}: {}", context, id, e.getMessage());
            }
            if (strict) {
                shipmentService.removeDerivedShipmentBySlipId(id);
            } else {
                try {
                    shipmentService.removeDerivedShipmentBySlipId(id);
                } catch (Exception e) {
                    log.warn("SALE→PURCHASE AR出荷ロールバックに失敗({}) slipId={}: {}", context, id, e.getMessage());
                }
            }
            log.info("伝票種別を訂正: slipNo={} SALE → PURCHASE（出荷・売掛金を撤去）", slip.getSlipNo());
        }
    }

    /**
     * 顧客統計の差分補償: create()が加算した分を旧値で戻し、新値で加算し直す。
     *
     * <p>（旧: update()では customers.total_amount を補償しておらず統計がズレていた）
     * 裁定 226: 売買とも数える — create()/delete() と syncAllTransactionStats と口径を揃える。
     * 戻す側と足す側の片方だけ動かすと、訂正のたびに顧客の累計がズレていく。
     * create()と同じ resilience: 統計更新失敗は伝票更新に影響させない。</p>
     *
     * <p>{@link #update} と {@link #correctSlipType} が共有する。区分訂正では
     * 金額が動かないので回数も金額も差し引き 0（最終取引日だけ引き直される）。</p>
     */
    private void compensateCustomerStats(Slip slip, Long oldCustomerId, BigDecimal oldTotalAmount,
                                         BigDecimal newTotalAmount, String context) {
        customerStatsInSavepoint(() -> {
            if (oldCustomerId != null) {
                customerMapper.revertTransactionStats(oldCustomerId, oldTotalAmount);
            }
            if (slip.getCustomerId() != null) {
                customerMapper.updateTransactionStats(
                        slip.getCustomerId(), slip.getTransactionDate(), newTotalAmount);
            }
        }, context);
    }

    /**
     * 🔴 Q-29: 伝票を保存したとき、客の档案に車号が<b>無ければ</b>本次の車号を写す（空のときだけ・既にある車号は触らない）。
     * 車号の無い档案は車号で引けず、伝票に車号があっても次回の候補に出なかった（100791 田村 弘己）。
     * 統計と同じ savepoint で隔離する（失敗しても伝票の保存は止めない）。車号 0（＝車号なし）・空は写さない。
     */
    private void backfillCustomerPlateNo(Long customerId, String plateNo, String context) {
        if (customerId == null || plateNo == null) return;
        String plate = plateNo.trim();
        if (plate.isEmpty() || "0".equals(plate)) return;
        customerStatsInSavepoint(() -> {
            int filled = customerMapper.fillPlateNoIfBlank(customerId, plate, LocalDateTime.now(JstBusinessDate.ZONE));
            if (filled > 0) log.info("客の車号が空だったので伝票の車号を写した customerId={} plateNo={} ({})", customerId, plate, context);
        }, "車号の補完 " + context);
    }

    /**
     * 🔴 伝票を保存したとき、客の档案の車号が<b>この伝票と同じ</b>で、地名・分類番号・かなが<b>空</b>なら本次の値で埋める
     * （大王 2026-10-13 問答卡「照这个做」・候補を車牌詳細で絞る草図 WVs79ovhrw3YKdA9xTKJEF）。
     * 本番は 3 号の客 28 人中 1 人しか地名が無く、絞り込みが効かなかった —— 使うほど档案が揃うようにする。
     * 既にある値は変えない・車号が違う（別の車）なら触らない・同じ 5 項目＋名前の別档案があれば（一意索引）埋めない。
     * Q-29 と同じ savepoint で隔離（失敗しても伝票の保存は止めない）。
     */
    private void backfillCustomerPlateDetails(Long customerId, Slip slip, String context) {
        if (customerId == null || slip == null || slip.getPlateNo() == null) return;
        String plate = slip.getPlateNo().trim();
        String region = blankToNull(slip.getPlateRegion());
        String cls = blankToNull(slip.getPlateClass());
        String kana = blankToNull(slip.getPlateKana());
        if (plate.isEmpty() || "0".equals(plate) || (region == null && cls == null && kana == null)) return;
        customerStatsInSavepoint(() -> {
            int filled = customerMapper.fillPlateDetailsIfBlank(customerId, plate, region, cls, kana, LocalDateTime.now(JstBusinessDate.ZONE));
            if (filled > 0) log.info("客の車牌詳細の空欄を伝票の値で埋めた customerId={} ({})", customerId, context);
        }, "車牌詳細の補完 " + context);
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v.trim();
    }

    private void addCustomerStatsInSavepoint(Long customerId, LocalDateTime date,
                                             BigDecimal amount, String context) {
        customerStatsInSavepoint(() -> customerMapper.updateTransactionStats(customerId, date, amount), context);
    }

    /**
     * 統計の SQL 失敗は PG の親取引まで abort する。catch は savepoint の rollback の外に置く。
     * 差分補償の減算・加算も同じ savepoint で戻す（片側だけ残さない）。接続は増やさない。
     * DI 外では隔離できないので失敗を握らない。savepoint の作成・rollback 自体の失敗も保存失敗にする。
     */
    private void customerStatsInSavepoint(Runnable work, String context) {
        if (transactionManager == null) {
            work.run();
            return;
        }
        try {
            inSavepoint(() -> { work.run(); return null; });
        } catch (org.springframework.transaction.TransactionException e) {
            throw e;
        } catch (Exception e) {
            log.warn("顧客統計の更新に失敗({}・統計だけ巻き戻し): {}", context, e.getMessage());
        }
    }

    // ========== 売鉄記録の検収訂正（裁定 258〔仮番〕・2026-11-10） ==========

    /** 検収訂正の 3 つの表。DI 外の単体テストでは null（その経路は訂正を断る） */
    @Autowired(required = false)
    private SaleInspectionStore saleInspectionStore;

    static final String SALE_CHECKED_LOCKED_MSG = "確認済みの伝票です。直すときは先に「修正する」を押してください";

    /**
     * 売り伝票の明細を、買主が量り直した数で置き換える（ADMIN・売鉄記録画面の自動保存）。
     *
     * <h2>なぜ {@link #update} を通さないのか</h2>
     * <p>update は印刷済みを断る（印刷取消→直す→刷り直しの十数手）うえ、客・車号・受付・後日払いまで面倒を見る開単の入口。
     * 売りの検収は「明細の数だけ」を直す。紙（印刷の写し）は当社の計量のまま残し、伝票番号も状態も変えない。</p>
     *
     * <h2>守ること</h2>
     * <ul>
     *   <li>計算は開単と同じ {@code calculateAndBuildItem}（金額・正味は送らせない）。税は {@code applyUpdatedTotals}</li>
     *   <li>売掛金の門 {@link ReceivableEditGuard}（請求書済み・入金済み・既収より小さい額は 409）</li>
     *   <li>確認済み（{@code sale_record_checks}）は 409 —— 先に「修正する」</li>
     *   <li>初めての訂正の前に、今の明細を当社の計量として 1 回だけ写す</li>
     *   <li>「うち」の行は元の行の重量引へ抜いた公斤（総重量−空車）を足す（Excel と同じ書き方）</li>
     * </ul>
     */
    public SlipDTO correctSaleRecord(Long id, com.scrapmetalrecycling.dto.SaleCorrectionRequest request, String operatorName) {
        if (saleInspectionStore == null) throw new IllegalStateException("検収訂正の保存先が用意されていません");
        if (counterJdbc != null) counterJdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE", id);
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        if (!"SALE".equals(slip.getSlipType())) {
            throw new IllegalArgumentException("売りの伝票だけ直せます（伝票No." + slip.getSlipNo() + "）");
        }
        if ("VOID".equals(slip.getStatus())) {
            throw new IllegalStateException("作廃済みの伝票は直せません（伝票No." + slip.getSlipNo() + "）");
        }
        if ("LEDGER_CONFIRMED".equals(slip.getStatus())) {
            throw new IllegalStateException("記帳済みの伝票は直せません（伝票No." + slip.getSlipNo() + "）");
        }
        if (request.getVersion() == null || !request.getVersion().equals(slip.getVersion())) {
            throw new SlipConflictException(CONFLICT_MSG);
        }
        if (saleInspectionStore.isChecked(id)) throw new SlipConflictException(SALE_CHECKED_LOCKED_MSG);
        List<com.scrapmetalrecycling.dto.SaleCorrectionRequest.Line> lines = request.getItems();
        if (lines == null || lines.isEmpty()) throw new IllegalArgumentException("明細が 1 行もありません");
        if (lines.size() > MAX_ITEMS_PER_SLIP) {
            throw new IllegalArgumentException(String.format("1 枚の伝票は %d 行までです（%d 行あります）", MAX_ITEMS_PER_SLIP, lines.size()));
        }
        validateSplitLinks(lines);

        Slip oldData = Slip.builder()
                .id(slip.getId()).slipNo(slip.getSlipNo()).transactionDate(slip.getTransactionDate())
                .customerId(slip.getCustomerId()).customerName(slip.getCustomerName())
                .totalNetWeight(slip.getTotalNetWeight()).totalAmount(slip.getTotalAmount())
                .taxAmount(slip.getTaxAmount()).status(slip.getStatus()).slipType(slip.getSlipType())
                .build();
        BigDecimal oldTotalAmount = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;

        List<SlipItem> current = slipItemMapper.selectList(new LambdaQueryWrapper<SlipItem>()
                .eq(SlipItem::getSlipId, id).orderByAsc(SlipItem::getLineNo));
        captureSaleBaseline(slip, current, operatorName);

        // 行を CreateSlipItemRequest へ写す（itemId の検証は開単と同じ validateOriginalItemIds）
        CreateSlipRequest asCreate = new CreateSlipRequest();
        List<CreateSlipRequest.CreateSlipItemRequest> reqs = new java.util.ArrayList<>();
        for (int i = 0; i < lines.size(); i++) {
            var l = lines.get(i);
            CreateSlipRequest.CreateSlipItemRequest r = new CreateSlipRequest.CreateSlipItemRequest();
            r.setItemId(l.getItemId());
            r.setProductId(l.getProductId());
            r.setProductName(l.getProductName());
            r.setGrossWeight(l.getGrossWeight());
            r.setEmptyWeight(l.getEmptyWeight());
            r.setDustRate(l.getDustRate());
            r.setWeightDeduction(nz(l.getOwnDeduction()).add(splitOutKg(lines, i + 1)));
            r.setUnitPrice(l.getUnitPrice());
            r.setPriceTaxMode(l.getPriceTaxMode());
            reqs.add(r);
        }
        asCreate.setItems(reqs);
        Map<Long, SlipItem> originalItems = validateOriginalItemIds(id, asCreate);

        slipItemMapper.delete(new LambdaQueryWrapper<SlipItem>().eq(SlipItem::getSlipId, id));
        BigDecimal totalNetWeight = BigDecimal.ZERO;
        BigDecimal totalAmount = BigDecimal.ZERO;
        List<SlipItem> items = new java.util.ArrayList<>();
        for (int i = 0; i < reqs.size(); i++) {
            CreateSlipRequest.CreateSlipItemRequest itemReq = reqs.get(i);
            if (itemReq.getProductName() == null || itemReq.getProductName().isBlank()) {
                throw new IllegalArgumentException("品名が空の行があります（" + (i + 1) + " 行目）");
            }
            itemReq.setProductId(ensureProductExists(itemReq, slip.getSlipNo(), "SALE"));
            SlipItem item = calculateAndBuildItem(i + 1, itemReq, "SALE", true);
            // V25 前の旧い売り（tax_rate NULL＝内税のまま）は update() と同じく単価の税区分を持たせない
            if (slip.getTaxRate() == null) item.setPriceTaxMode("EXCL");
            SlipItem original = originalItems.get(itemReq.getItemId());
            applyTaxMaterialSnapshot(item, itemReq, original, operatorName);
            if (original != null) {
                item.setId(original.getId());
                if (isSameProductForUnit(original, itemReq)) item.setUnit(original.getUnit());
            }
            item.setSplitOfLineNo(lines.get(i).getSplitOf());
            item.setSlipId(id);
            slipItemMapper.insert(item);
            items.add(item);
            if (item.getNetWeight() != null) totalNetWeight = totalNetWeight.add(item.getNetWeight());
            if (item.getAmount() != null) totalAmount = totalAmount.add(item.getAmount());
        }
        slip.setTotalNetWeight(totalNetWeight);
        slip.setItems(items);
        applyUpdatedTotals(slip, "SALE", "SALE", slip.getCustomerId(), totalAmount, null, true);
        receivableEditGuard.assertEditable(slip, "SALE", slip.getTotalAmount());
        updateSlipGuarded(slip);
        slip.setItems(items);

        reconcileDerivedForSlipType(slip, id, "SALE", "SALE", "検収訂正", true);
        compensateCustomerStats(slip, slip.getCustomerId(), oldTotalAmount,
                slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO, "検収訂正");
        slipAuditService.logAction(slip, "SALE_CORRECT", oldData, operatorName);
        upsertLegalLedgerInSavepoint(slip, SlipLegalLedgerService.Origin.WEB, operatorName);
        return toDTO(slip);
    }

    /** 「うち」の行のつなぎを確かめる: 元の行が在る・自分ではない・元の行が「うち」ではない（2 段にしない） */
    static void validateSplitLinks(List<com.scrapmetalrecycling.dto.SaleCorrectionRequest.Line> lines) {
        for (int i = 0; i < lines.size(); i++) {
            Integer p = lines.get(i).getSplitOf();
            if (p == null) continue;
            if (p < 1 || p > lines.size() || p == i + 1) {
                throw new IllegalArgumentException("「うち」の行の元の行が見つかりません（" + (i + 1) + " 行目）");
            }
            if (lines.get(p - 1).getSplitOf() != null) {
                throw new IllegalArgumentException("「うち」の行からさらに抜くことはできません（" + (i + 1) + " 行目）");
            }
        }
    }

    /** 元の行 parentLineNo から抜いた公斤の合計（「うち」の各行の 総重量−空車） */
    static BigDecimal splitOutKg(List<com.scrapmetalrecycling.dto.SaleCorrectionRequest.Line> lines, int parentLineNo) {
        BigDecimal sum = BigDecimal.ZERO;
        for (var l : lines) {
            if (Objects.equals(l.getSplitOf(), parentLineNo)) {
                BigDecimal base = nz(l.getGrossWeight()).subtract(nz(l.getEmptyWeight()));
                if (base.signum() > 0) sum = sum.add(base);
            }
        }
        return sum;
    }

    private static BigDecimal nz(BigDecimal v) {
        return v == null ? BigDecimal.ZERO : v;
    }

    /** 初めての訂正の前に、今の明細を「当社の計量」として 1 回だけ写す（2 回目以降は何もしない） */
    private void captureSaleBaseline(Slip slip, List<SlipItem> current, String by) {
        List<Map<String, Object>> rows = new java.util.ArrayList<>();
        for (SlipItem it : current) {
            Map<String, Object> m = new java.util.LinkedHashMap<>();
            m.put("itemId", it.getId());
            m.put("lineNo", it.getLineNo());
            m.put("productName", it.getProductName());
            m.put("grossWeight", it.getGrossWeight());
            m.put("emptyWeight", it.getEmptyWeight());
            m.put("dustDeduction", it.getDustDeduction());
            m.put("weightDeduction", it.getWeightDeduction());
            m.put("netWeight", it.getNetWeight());
            m.put("unitPrice", it.getUnitPrice());
            m.put("priceTaxMode", it.getPriceTaxMode());
            m.put("amount", it.getAmount());
            m.put("unit", it.getUnit());
            rows.add(m);
        }
        try {
            saleInspectionStore.captureBaselineIfAbsent(slip.getId(), TRANSACTION_JSON.writeValueAsString(rows),
                    slip.getTotalAmount(), slip.getTaxAmount(), by);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("当社の計量を写せませんでした", e);
        }
    }

    // ========== 売買区分の訂正（Excel 由来伝票の後追い判定。2026-08-12 大王裁定） ==========

    /**
     * 伝票の売買区分を訂正し、<b>税の口径（仕入=内税 / 売鉄=外税）で金額を立て直す。</b>
     *
     * <h2>なぜ {@link #update} に相乗りしないのか</h2>
     * <p>Excel(VBA) は売買を区別できず、区分は顧客マスタの売り先フラグからの推定でしか入らない。
     * 推定を外した伝票を後から直したいが、VBA 同期の伝票は {@code status='PRINTED'} で着地し、
     * update() は PRINTED を例外で弾く。迂回路の印刷取消は {@code status→SAVED} +
     * {@code printedAt=null} にするが、全報表の SQL が {@code status NOT IN ('VOID','SAVED')}
     * なので<b>伝票が帳簿から消える</b>。よって使えない。</p>
     *
     * <p>区分訂正は明細行を保持し、合計・消費税は通常更新と同じ
     * {@code applyUpdatedTotals} へ渡す。2026-09-02 の裁定で、以前の
     * 「金額を変えない」方針を撤回した。明細和を仕入では税込、販売では税抜として
     * 再計算するため、発行済みの紙と金額が異なる場合がある。</p>
     *
     * <h2>取引区分と税計算を更新し、発行した事実は保持する</h2>
     * <p>{@code slipType}・{@code totalAmount}・{@code taxAmount}・{@code taxRate} は
     * 訂正後の区分へ合わせる。{@code status}・{@code printedAt}・{@code paymentMethod}
     * は据え置く。保存済みの印刷スナップショットも更新しない。</p>
     *
     * <p>{@code totalAmount} は訂正後も税込の額を表す。下流では記録された
     * 合計・消費税を読み、税抜額は「税込 − 消費税」で求める。</p>
     *
     * <h2>記帳済みを受け付けない理由（裁定E）</h2>
     * <p>買掛金も在庫 INBOUND も<b>記帳時にしか作られない</b>
     * （{@code CashManagementService} の買掛金生成は SALE ガードの後ろ、
     * {@code InventoryService.createInboundFromLedger}）。記帳済みを対象外にすると、
     * 訂正可能な伝票の上に買掛金も INBOUND も存在し得ない — 「幽霊債権」も
     * 在庫の反冲漏れも、後始末のコードを書くのではなく仕様として回避される。</p>
     *
     * @param version 画面が持っている版数。null なら版数チェックを省く（VBA・旧クライアント互換）
     */
    /** 拆単の束に入った伝票は、顧客と種別（仕入/販売）を変えられない（A #628 預審 P1-a） */
    static final String SPLIT_MEMBER_LOCKED_MSG =
            "分けた伝票の束に入っているため、お客様と種別（仕入/販売）は変えられません。変える場合は作廃して作り直してください";

    public SlipDTO correctSlipType(Long id, String newType, Integer version, String operator) {
        String requested = normalizeAndValidateSlipType(newType);
        if (requested == null) {
            throw new IllegalArgumentException("slipType は PURCHASE/SALE のいずれかを指定してください。");
        }

        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        slip = guardOutstandingOrderTransition(slip, slip.getTransactionDate().toLocalDate(), fresh ->
                new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(), requested,
                        fresh.getPaymentMethod(), fresh.getStatus(), fresh.getTotalAmount()));

        if (slip.getSplitGroupKey() != null) throw new IllegalStateException(SPLIT_MEMBER_LOCKED_MSG);
        if ("VOID".equals(slip.getStatus())) {
            throw new IllegalStateException("作廃済み（VOID）の伝票は区分を訂正できません。先に復元してください。");
        }
        if ("LEDGER_CONFIRMED".equals(slip.getStatus())) {
            throw new IllegalStateException(
                    "記入済みの伝票は区分を訂正できません。先に出納帳の記録を取り消してください。");
        }
        if ("SALE".equals(requested) && slipOffChargeMapper != null && slipOffChargeMapper.countBySlipId(id) > 0) {
            throw new IllegalStateException(OffSlipChargeService.SALE_WITH_CHARGES_MSG);
        }

        // 記帳を取り消した伝票は PRINTED に戻るが、支払済みの買掛金は
        // CANCELLED にされず温存される（CashManagementService.cancelPayableForSlip —
        // 未払いのみ取消し、支払済みは警告付きで残す）。つまり「記帳済みを除く」だけでは
        // 買掛金の無い伝票を保証できない。ここを素通りさせると、払った金の相手先が
        // 売上側へ移り、支払だけがどの集計にも現れないまま宙に浮く。
        // 作廃(delete)が同じ理由で使っている守衛をそのまま流用する。
        cashManagementService.assertSlipVoidableForPayable(slip);
        // 売り側も同じ理屈（大王の裁定 2026-08-09 の対称）: 請求書発行済み・入金消込済みの
        // 派生出荷を持つ伝票を仕入へ戻すと、売掛金だけが生き残る。
        // 守門は 1 か所（ReceivableEditGuard）。区分訂正は「売り側の新額 = 0」として同じ表で読む（A 預審 2026-10-10）
        if ("SALE".equals(slip.getSlipType())) receivableEditGuard.assertEditable(slip, requested, slip.getTotalAmount());
        shipmentService.assertSlipVoidableForReceivable(slip);

        // 楽観ロック(V17): 画面が持っている版数と食い違っていれば、何も書く前に弾く
        if (version != null && !version.equals(slip.getVersion())) {
            throw new SlipConflictException(CONFLICT_MSG);
        }

        // 旧データの slip_type は NULL（V3 以前の行）もあり得る。以降の比較を1箇所に閉じるため
        // ここで PURCHASE に正規化する（update() と同じ規則）。
        String oldSlipType = "SALE".equals(slip.getSlipType()) ? "SALE" : "PURCHASE";
        if (requested.equals(oldSlipType)) {
            // 既にその区分。何も書かない（版数も監査ログも動かさない）
            loadItems(slip);
            return toDTO(slip);
        }

        // 月結・振込の伝票は受け付けない。SALE は CASH 固定という規則があるが、
        // ここで支払方法を書き換えると「後払いの約束」が黙って消える。区分訂正は
        // 口径を勝手に動かさない — そういう伝票は通常の編集経路で直す。
        String method = slip.getPaymentMethod();
        if ("SALE".equals(requested) && method != null && !"CASH".equals(method)) {
            throw new IllegalStateException(
                    "支払方法が " + method + " の伝票は売鉄へ訂正できません（売伝票に月結・振込はありません）。"
                            + "先に支払方法を現金へ直してください。");
        }

        // 監査用に変更前データを保存。売買の訂正は締めの金額を 2 倍動かす操作なので、
        // 誰がいつ反転させたかを必ず残す（M1）。
        Slip oldData = Slip.builder()
                .id(slip.getId()).slipNo(slip.getSlipNo())
                .transactionDate(slip.getTransactionDate())
                .customerId(slip.getCustomerId()).customerName(slip.getCustomerName())
                .totalAmount(slip.getTotalAmount()).taxAmount(slip.getTaxAmount())
                .taxRate(slip.getTaxRate()).status(slip.getStatus())
                .paymentMethod(slip.getPaymentMethod())
                .slipType(slip.getSlipType())
                .build();

        BigDecimal oldAmount = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;
        Long customerId = slip.getCustomerId();

        // 明細を先に読む。再計算の元は<b>明細金額の和</b>であって、保存済みの totalAmount では
        // ない — 仕入のそれは 5 円へ向下取整された後の値なので、税抜額として使うと取整の
        // 誤差がそのまま税額へ持ち越される。派生データの整合も明細を見るので、読む位置は
        // ここ 1 箇所で足りる。
        loadItems(slip);
        BigDecimal itemAmountSum = sumItemAmounts(slip);

        slip.setSlipType(requested);
        // 税の口径（仕入=内税 / 売鉄=外税）で合計・消費税・税率を立て直す（大王の裁定
        // 2026-09-02）。通常の更新経路と同じ applyUpdatedTotals を通すこと — ここに別口径を
        // 書けば、同じ伝票が「編集で直したか区分訂正で直したか」で違う額になる。
        applyUpdatedTotals(slip, oldSlipType, requested, customerId, itemAmountSum, null, true);
        BigDecimal newAmount = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;

        // 楽観ロックの権威ガード。ここより上では 1 行も書いていないので、投げれば状態は無傷。
        updateSlipGuarded(slip);

        reconcileDerivedForSlipType(slip, id, oldSlipType, requested, "区分訂正");
        // 金額も動くので、旧額を戻して新額を足す（同じ値を渡すと顧客統計が旧額のまま残る）。
        compensateCustomerStats(slip, customerId, oldAmount, newAmount, "区分訂正");

        slipAuditService.logAction(slip, "CORRECT_SLIP_TYPE", oldData, operator);
        log.info("売買区分を訂正: slipNo={} {} → {}（金額 {} → {}, operator={}）",
                slip.getSlipNo(), oldSlipType, requested, oldAmount, newAmount, operator);

        return toDTO(slip);
    }

    // ========== 事後の支払方法・売買の訂正（裁定 266〔仮番〕・大王 2026-11-11） ==========

    /** 事後に選べる支払方法。後日払いは紙に「未払」を刷る前（開単・編集）だけ */
    static final Set<String> AFTER_CHANGE_METHODS = Set.of("CASH", "MONTHLY", "TRANSFER");

    static String methodLabel(String m) {
        if (m == null || "CASH".equals(m)) return "現金";
        return switch (m) {
            case "MONTHLY" -> "月結";
            case "TRANSFER" -> "振込";
            case "PAY_LATER" -> "後日払い";
            default -> m;
        };
    }

    static String typeLabel(String t) {
        return "SALE".equals(t) ? "販売" : "仕入";
    }

    /**
     * 印刷済み・記入済み・日結済みの伝票でも、支払方法をその場で直す（大王 2026-11-11「随时可以改」「改就在原地改」）。
     *
     * <p><b>伝票の日時（transaction_date）は動かさない。</b>記入済みなら出納帳から一度外して入れ直すが、
     * 行は伝票の日に入り、記入の時刻は元の時刻を使う（後日払いだった行は支払日に居たので伝票の日へ戻る）。
     * 人が「別の日へ移す」で移していた行は移した日のまま。日結済みの日も止めない —— 現金が動いた日は
     * cash_audit_log の AFTER_CHANGE で「結算後の変更」に出る。</p>
     *
     * <p>止めるのは: 作廃（先に復元）／販売を現金以外へ／買掛金に本当に払った記録がある月結・振込
     * （{@link CashManagementService#assertNoRealPaymentForAfterChange}）／締め処理後の期間（CashControl の門）。
     * 紙は刷り直さない（印刷の写しも触らない）。</p>
     *
     * @return {@code {slip, changed, payableWarning}}
     */
    public Map<String, Object> changePaymentMethodAfterTheFact(Long id, String target, Integer version, String operator) {
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        boolean changed = doChangePaymentMethodAfterTheFact(id, target, version, operator, true, result);
        result.put("changed", changed);
        Slip latest = slipMapper.selectById(id);
        loadItems(latest);
        result.put("slip", toDTO(latest));
        return result;
    }

    private boolean doChangePaymentMethodAfterTheFact(Long id, String target, Integer version, String operator,
                                                      boolean writeCashAudit, Map<String, Object> result) {
        if (target == null || !AFTER_CHANGE_METHODS.contains(target)) {
            throw new IllegalArgumentException("支払方法は 現金・月結・振込 のどれかを選んでください");
        }
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        if ("VOID".equals(slip.getStatus())) {
            throw new IllegalStateException("作廃済みの伝票は支払方法を変えられません。先に復元してください（伝票No." + slip.getSlipNo() + "）");
        }
        if ("SALE".equals(slip.getSlipType()) && !"CASH".equals(target)) {
            throw new IllegalStateException("販売伝票の支払方法は現金だけです（伝票No." + slip.getSlipNo() + "）");
        }
        if (version != null && !version.equals(slip.getVersion())) {
            throw new SlipConflictException(CONFLICT_MSG);
        }
        String oldMethod = slip.getPaymentMethod() == null || slip.getPaymentMethod().isBlank()
                ? "CASH" : slip.getPaymentMethod();
        if (oldMethod.equals(target)) return false;

        slip = guardOutstandingOrderTransition(slip, slip.getTransactionDate().toLocalDate(), fresh ->
                new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(), fresh.getSlipType(),
                        target, fresh.getStatus(), fresh.getTotalAmount()));
        cashManagementService.assertNoRealPaymentForAfterChange(slip);

        CashManagementService.AfterChangeSnapshot snap = cashManagementService.snapshotForAfterChange(slip);
        Slip oldData = Slip.builder()
                .id(slip.getId()).slipNo(slip.getSlipNo())
                .transactionDate(slip.getTransactionDate())
                .customerId(slip.getCustomerId()).customerName(slip.getCustomerName())
                .totalAmount(slip.getTotalAmount()).status(slip.getStatus())
                .paymentMethod(oldMethod).paymentType(slip.getPaymentType())
                .slipType(slip.getSlipType())
                .build();
        boolean payLaterBefore = com.scrapmetalrecycling.util.PayLaterRule.isPayLater(oldMethod);

        String payableWarning = null;
        if (snap.confirmed()) {
            // 外す時の「支払済みの買掛金は残した」警告は出さない: 配分のある支払は上で止めており、
            // 残るのは補録の「支払済」だけ（現金へ直すなら下で取り消し、月結↔振込ならそのまま生かす）
            cashManagementService.detachLedgerForAfterChange(id, operator);
        }

        // 外した後の版数で書く（外す処理が DB の version を +1 している）
        Slip fresh = slipMapper.selectById(id);
        fresh.setPaymentMethod(target);
        fresh.setPaymentType(target);
        updateSlipGuarded(fresh);
        // 後日払いの入庫（印刷の日に立てた・出納帳に紐付かない行）を外す。残すと入れ直しの入庫と二重になる
        inventoryService.syncPayLaterInbound(slipMapper.selectById(id));

        if ("CASH".equals(target) || payLaterBefore) {
            cashManagementService.releasePayableForAfterChange(id);
        }
        if (!snap.confirmed()) {
            // 記入前: 後日払いの待ちだけが立ち得る（上で取り消した）。他の買掛金は記入の時に立つ
            cashManagementService.syncPayLaterPayable(slipMapper.selectById(id), null);
        } else {
            LocalDateTime at = payLaterBefore || snap.oldConfirmedAt() == null
                    ? slip.getTransactionDate() : snap.oldConfirmedAt();
            var outcome = cashManagementService.confirmSlipToLedgerDetailed(id, at);
            if (outcome.payableWarning() != null) payableWarning = outcome.payableWarning();
            if (!payLaterBefore) {
                cashManagementService.restoreEntryDateForAfterChange(id, snap.oldEntryDate());
            }
        }

        Slip after = slipMapper.selectById(id);
        slipAuditService.logAction(after, "CHANGE_PAYMENT_METHOD", oldData, operator);
        if (writeCashAudit) {
            cashManagementService.auditAfterChange(snap, after, "payment", oldMethod, target,
                    "支払方法 " + methodLabel(oldMethod) + "→" + methodLabel(target), operator);
        }
        if (result != null && payableWarning != null) result.put("payableWarning", payableWarning);
        log.info("事後の支払方法の訂正: slipNo={} {} → {}（記入済み={} by={}）",
                after.getSlipNo(), oldMethod, target, snap.confirmed(), operator);
        return true;
    }

    /**
     * 事後の訂正の画面の下見（読むだけ）。今の支払方法・区分・状態、出納帳の行の日、日結済みか、
     * 止まる理由（本当の支払・請求書／入金・拆单・作廃）、区分を替えたときの合計と税。
     * <b>止めるかどうかの正は書く側の門</b>（ここは先に見せるだけ）。
     */
    @Transactional(readOnly = true)
    public Map<String, Object> afterChangePreview(Long id) {
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        loadItems(slip);
        Map<String, Object> m = new java.util.LinkedHashMap<>();
        String type = "SALE".equals(slip.getSlipType()) ? "SALE" : "PURCHASE";
        m.put("slipId", slip.getId());
        m.put("slipNo", slip.getSlipNo());
        m.put("version", slip.getVersion());
        m.put("slipType", type);
        m.put("paymentMethod", slip.getPaymentMethod() == null || slip.getPaymentMethod().isBlank() ? "CASH" : slip.getPaymentMethod());
        m.put("status", slip.getStatus());
        m.put("transactionDate", slip.getTransactionDate() != null ? slip.getTransactionDate().toString() : null);
        m.put("totalAmount", slip.getTotalAmount());
        m.put("taxAmount", slip.getTaxAmount());
        m.put("split", slip.getSplitGroupKey() != null);
        m.put("printed", slip.getPrintedAt() != null || "PRINTED".equals(slip.getStatus())
                || "LEDGER_CONFIRMED".equals(slip.getStatus()));
        m.put("saleConfirmed", slip.getSaleConfirmedAt() != null);
        com.scrapmetalrecycling.entity.CashLedgerEntry entry = cashManagementService.ledgerEntryOf(id);
        m.put("ledgerDate", entry != null ? entry.getEntryDate().toString() : null);
        LocalDate day = slip.getTransactionDate() != null ? slip.getTransactionDate().toLocalDate() : null;
        m.put("dayClosed", cashManagementService.isDayClosed(day));
        m.put("ledgerDayClosed", entry != null && cashManagementService.isDayClosed(entry.getEntryDate()));
        m.put("payableStatus", cashManagementService.payableStatusOf(id));
        m.put("paymentBlock", cashManagementService.realPaymentBlockMessage(slip));
        m.put("receivableBlock", "SALE".equals(type) || slip.getSaleConfirmedAt() != null
                ? shipmentService.receivableBlockReason(slip) : null);
        // 区分を替えたときの合計・税（書く側と同じ applyUpdatedTotals を写しの上で回す）
        String other = "SALE".equals(type) ? "PURCHASE" : "SALE";
        Slip copy = Slip.builder().taxRate(slip.getTaxRate()).items(slip.getItems()).build();
        applyUpdatedTotals(copy, type, other, slip.getCustomerId(), sumItemAmounts(slip), null, true);
        m.put("otherTypeTotal", copy.getTotalAmount());
        m.put("otherTypeTax", copy.getTaxAmount());
        return m;
    }

    /**
     * 印刷済み・記入済みの伝票でも、仕入↔販売をその場で直す（裁定 266）。伝票の日時は動かさない。
     * <ul>
     *   <li>仕入→販売: 月結・振込・後日払いなら先に現金へ直す。記入済みなら出納帳から外して売鉄記録・売掛金へ計上
     *       （{@link #reclassifyLedgeredSlipAsSale} と同じ順）。記入前なら区分だけ直す</li>
     *   <li>販売→仕入: 売鉄記録へ計上済みなら計上を外す（請求書・入金があれば 409 —— 先にそちらを取り消す）。
     *       計上済みだったものは伝票の日で出納帳へ入れ直す</li>
     *   <li>拆单の束は従来どおり止める（作廃して作り直す）</li>
     * </ul>
     */
    public Map<String, Object> changeSlipTypeAfterTheFact(Long id, String newType, Integer version, String operator) {
        String requested = normalizeAndValidateSlipType(newType);
        if (requested == null) {
            throw new IllegalArgumentException("slipType は PURCHASE/SALE のいずれかを指定してください。");
        }
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        if (version != null && !version.equals(slip.getVersion())) {
            throw new SlipConflictException(CONFLICT_MSG);
        }
        if (slip.getSplitGroupKey() != null) throw new IllegalStateException(SPLIT_MEMBER_LOCKED_MSG);
        if ("VOID".equals(slip.getStatus())) {
            throw new IllegalStateException("作廃済みの伝票は区分を変えられません。先に復元してください（伝票No." + slip.getSlipNo() + "）");
        }
        String oldType = "SALE".equals(slip.getSlipType()) ? "SALE" : "PURCHASE";
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        if (oldType.equals(requested)) {
            result.put("changed", false);
            loadItems(slip);
            result.put("slip", toDTO(slip));
            return result;
        }
        CashManagementService.AfterChangeSnapshot snap = cashManagementService.snapshotForAfterChange(slip);

        if ("SALE".equals(requested)) {
            String method = slip.getPaymentMethod() == null ? "CASH" : slip.getPaymentMethod();
            if (!"CASH".equals(method)) {
                // 販売は現金だけ。先に支払方法を現金へ（履歴は 2 行・出納帳の監査はこの関数の最後に 1 本）
                doChangePaymentMethodAfterTheFact(id, "CASH", null, operator, false, result);
            }
            if (cashManagementService.isSlipConfirmed(id)) {
                Map<String, Object> r = reclassifyLedgeredSlipAsSale(id, null, operator);
                if (r.get("payableWarning") != null) result.put("payableWarning", r.get("payableWarning"));
                if (r.get("saleRecordMessage") != null) result.put("saleRecordMessage", r.get("saleRecordMessage"));
            } else {
                correctSlipType(id, "SALE", null, operator);
            }
        } else {
            boolean saleConfirmed = slip.getSaleConfirmedAt() != null;
            if (saleConfirmed) {
                Map<String, Object> c = cancelSaleRecord(id);
                if (!"CANCELLED".equals(c.get("status")) && !"NOT_CONFIRMED".equals(c.get("status"))) {
                    throw new IllegalStateException(String.valueOf(c.get("message")));
                }
            }
            correctSlipType(id, "PURCHASE", null, operator);
            Slip fresh = slipMapper.selectById(id);
            if (saleConfirmed && fresh != null && !cashManagementService.isSlipConfirmed(id)
                    && !cashManagementService.webSlipNotYetPrinted(fresh)) {
                var outcome = cashManagementService.confirmSlipToLedgerDetailed(id,
                        slip.getSaleConfirmedAt() != null ? slip.getSaleConfirmedAt() : slip.getTransactionDate());
                if (outcome.payableWarning() != null) result.put("payableWarning", outcome.payableWarning());
            }
        }

        Slip after = slipMapper.selectById(id);
        cashManagementService.auditAfterChange(snap, after, "type", oldType, requested,
                "区分 " + typeLabel(oldType) + "→" + typeLabel(requested), operator);
        log.info("事後の区分の訂正: slipNo={} {} → {}（by={}）", after.getSlipNo(), oldType, requested, operator);
        result.put("changed", true);
        loadItems(after);
        result.put("slip", toDTO(after));
        return result;
    }

    /** 一括区分訂正の 1 件分の結果。全か無かにせず、1 枚ずつ成否と理由を返す。 */
    public record SlipTypeCorrectionResult(Long slipId, Integer slipNo, boolean ok, String message) {}

    /**
     * 一括で売買区分を訂正する。
     *
     * <p>1 枚ずつ成否と理由を返す。全か無かにしないのは、数百枚をまとめて直すときに
     * 1 枚の記帳済みで全部が巻き戻ると、どれが直ってどれが残ったのか操作者に
     * 分からなくなるため。</p>
     *
     * <p><b>この catch が安全である根拠:</b> {@link #correctSlipType} の例外経路は
     * <b>全て最初の書き込み（{@code updateSlipGuarded}）より手前</b>にある
     * — 引数検証・作廃・記帳済み・版数・支払方法のガードは 1 行も書く前に投げ、
     * {@code updateSlipGuarded} 自身も 0 行更新（＝何も書けていない）で投げる。
     * 書き込み後の統計補償は同じ接続の savepoint で隔離する。
     * savepoint の作成・rollback 自体が失敗したときは全体へ投げる（部分成功と名乗らない）。
     * <b>correctSlipType に「書き込みの後に投げる処理」を足すときは、
     * ここを 1 枚ごとの新トランザクションに変えること。</b></p>
     */
    public List<SlipTypeCorrectionResult> correctSlipTypeBatch(List<Long> ids, String newType, String operator) {
        if (ids == null || ids.isEmpty()) return List.of();
        String requested = normalizeAndValidateSlipType(newType);
        for (Long id : ids) {
            Slip candidate = slipMapper.selectById(id);
            if (candidate != null) {
                guardOutstandingOrderTransition(candidate, candidate.getTransactionDate().toLocalDate(), fresh ->
                        new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(), requested,
                                fresh.getPaymentMethod(), fresh.getStatus(), fresh.getTotalAmount()));
            }
        }
        List<SlipTypeCorrectionResult> results = new java.util.ArrayList<>();
        for (Long id : ids) {
            try {
                // 版数は渡さない — 一括では画面が各行の版数を持っているとは限らず、
                // updateSlipGuarded の権威ガードだけに委ねる。
                SlipDTO dto = correctSlipType(id, newType, null, operator);
                results.add(new SlipTypeCorrectionResult(id, dto.getSlipNo(), true, null));
            } catch (org.springframework.transaction.TransactionException e) {
                throw e;
            } catch (Exception e) {
                log.warn("一括区分訂正で1枚失敗 slipId={}: {}", id, e.getMessage());
                results.add(new SlipTypeCorrectionResult(id, null, false, e.getMessage()));
            }
        }
        return results;
    }

    /**
     * 拆単を元へ戻すときの自動の作廃（大王 11-06）。紙が出た枚は作廃しない。
     * 🔴 画面のタブの状態は当てにならない（別の端末で印刷された・印刷後に修正して SAVED へ戻った）ので、行を握ってからサーバの事実で見る。
     * 店員が画面から作廃する {@link #delete} は紙が出ていても今までどおり通る。
     */
    public void deleteUnprinted(Long id, String reason, String operator) {
        if (slipMapper.selectByIdForUpdate(id) != null) assertUnprinted(List.of(id));
        delete(id, reason, operator);
    }

    /** 紙が出た伝票があれば番号を全部言って断る（409）。元へ戻す札を出す前に呼ぶ */
    @Transactional(readOnly = true)
    public void assertUnprinted(List<Long> ids) {
        List<String> printed = ids.stream().map(slipMapper::findSlipNoIfPaperOut)
                .filter(java.util.Objects::nonNull).map(no -> "No." + no).toList();
        if (!printed.isEmpty()) {
            throw new IllegalStateException(String.join("、", printed)
                    + " は印刷済みのため元へ戻せません。別の伝票のまま進めるか、紙を確かめてから作廃してください");
        }
    }

    public void delete(Long id, String reason, String operator) {
        Slip slip = slipMapper.selectById(id);
        if (slip == null) {
            throw new IllegalArgumentException("伝票が見つかりません: id=" + id);
        }
        if ("VOID".equals(slip.getStatus())) {
            throw new IllegalStateException("既に取消済みの伝票です。");
        }
        assertTransition(slip.getStatus(), "VOID");
        slip = guardOutstandingOrderTransition(slip, slip.getTransactionDate().toLocalDate(), fresh ->
                new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(),
                        fresh.getSlipType(), fresh.getPaymentMethod(), "VOID", fresh.getTotalAmount()));

        // P1: 一部でも支払った買掛金がある伝票は作廃させない（409）。
        // 順序は「支払取消 → 作廃」。逆順でやると買掛金だけが ACTIVE で取り残され、
        // 未払一覧・自動充当・税理士報告のどこにも矛盾として現れないまま
        // 二重払いになる。ここは何も書き込む前なので、投げれば状態は完全に無傷。
        cashManagementService.assertSlipVoidableForPayable(slip);

        // 同じ理屈を売り側にも（大王の裁定 2026-08-09）。
        // こちらを入れるまでは、請求書発行済み・入金消込済みの SALE 伝票を作廃すると
        // 派生出荷だけが awaiting_payment のまま生き残り、ShipmentMapper が slips を
        // 1本も JOIN していないせいで、売掛金の母数・毎朝9時の自動催収・税理士の売上CSV に
        // そのまま載り続けていた。しかも 204 が返るので操作者は気づけない。
        shipmentService.assertSlipVoidableForReceivable(slip);

        // 作廃前のステータスを記録（復元時に戻す先。出納帳取消前の値を保持する）
        String prevStatus = slip.getStatus() != null ? slip.getStatus() : "SAVED";

        if ("LEDGER_CONFIRMED".equals(slip.getStatus())) {
            // 自動で出納帳を取消してから作廃する
            cashManagementService.cancelLedgerBySlipId(id);
            slip = slipMapper.selectById(id); // 状態がPRINTEDに戻った
        }

        // 物理削除ではなく、VOID（作廃）にする — 伝票番号の連続性を保持
        slip.setPreviousStatus(prevStatus);
        slip.setStatus("VOID");
        slip.setCancelledAt(LocalDateTime.now());
        slip.setCancelledBy(operator);
        slip.setCancelReason(reason);
        updateSlipGuarded(slip);

        // 補打キューの死に行を残さない（作廃伝票は印刷できないため）
        closePrintTasksForVoidedSlip(slip, operator);
        // 後日払いの待ちを取り消す（作廃した伝票に払う約束は残さない）
        cashManagementService.syncPayLaterPayable(slip, null);
        inventoryService.syncPayLaterInbound(slip);

        // 監査ログ記録
        slipAuditService.logAction(slip, "VOID", null, operator);
        // 伝票カードを送った後なら、同じチャネルへ赤い訂正カード（大王 10-19・RULINGS 99）
        notificationService.notifySlipCorrectionAfterCommit(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.VOID, toDTOWithoutCash(slip), operator, reason);

        // 顧客の取引カウンターを戻す（裁定 226: 売買とも — create()と対称）
        if (slip.getCustomerId() != null) {
            BigDecimal amount = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;
            customerMapper.revertTransactionStats(slip.getCustomerId(), amount);
        }

        // SALE伝票は出荷・在庫(OUTBOUND)もロールバック
        // 2つの catch の意味の違いは createInternal 側のコメント参照
        //（在庫の削除=同一トランザクション / 売掛金の削除=savepoint）。
        if ("SALE".equals(slip.getSlipType())) {
            try {
                inventoryService.removeOutboundBySlipId(id);
            } catch (Exception e) {
                log.error("伝票 No.{} 在庫出荷(OUTBOUND)のロールバックに失敗 — " +
                        "同一トランザクションのため作廃も巻き戻ります: {}",
                        slip.getSlipNo(), e.toString(), e);
            }
            // 売掛金チェーン: 派生出荷も削除（消込済み/請求書紐付きなら保持される）
            try {
                shipmentService.removeDerivedShipmentBySlipId(id);
            } catch (Exception e) {
                log.error("伝票 No.{} は作廃済み。売掛金台帳（派生出荷）の削除だけが失敗しました " +
                        "— 出荷を手動で確認してください: {}",
                        slip.getSlipNo(), e.toString(), e);
            }
        }
    }

    /**
     * 物理削除（ADMIN専用）: <b>印刷していない</b> VOID 伝票をDBから完全に削除する。
     * 印刷した伝票（印刷取消の後も含む）は作廃までで消さない（大王 2026-11-05 問答卡・{@link SlipDeletionRule}）。
     * 番号の位置は問わず、消した番号は回収しない（欠番のまま・再利用しない）。
     * 監査ログを残し、関連データは既存の取消・削除経路で処理する。
     */
    public void permanentDelete(Long id, String operator) {
        Slip slip = slipMapper.selectById(id);
        if (slip == null) {
            throw new IllegalArgumentException("伝票が見つかりません: id=" + id);
        }
        if (!"VOID".equals(slip.getStatus())) {
            throw new IllegalStateException("物理削除は作廃済みの伝票のみ可能です。先に作廃してください。");
        }
        if (SlipDeletionRule.wasPrinted(slip, slipMapper.hasPrintRecord(id))) {
            throw new IllegalStateException(SlipDeletionRule.refusal(slip.getSlipNo()));
        }

        // 【2026-08-14 大王の裁定】末尾限定ガードは呼ばない。欠番は許容する。
        // 理由: 本番実測で欠番アラートは直近14営業日のうち12日（86%）鳴り、報告した60件は
        // 1件も実害ではなかった。さらに 2026-07-28 の 284枚取込全断では欠番検出は
        // 何も鳴らせなかった（構造上、当日0件の日は検査が成立しない）。
        // 帳簿の番人は現金照合のほうであり、欠番の有無ではない。
        // 残すガードは「作廃済みのみ」「印刷していない物のみ」「ADMIN のみ」「監査ログ」「派生データの後始末」。

        // 監査ログ記録（物理削除前に記録）
        slipAuditService.logAction(slip, "PERMANENT_DELETE", null, operator);
        // 消える前の中身で訂正カード（同じ版の作廃カードが届いていれば送らない・D 草稿 10-19）
        notificationService.notifySlipCorrectionAfterCommit(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.DELETE, toDTOWithoutCash(slip), operator, slip.getCancelReason());

        // 関連データ削除（在庫反冲を含む）
        deleteSlipRemnants(slip);

        // 伝票を物理削除
        slipMapper.deleteById(id);

        log.info("PERMANENT_DELETE: slipNo={} id={} operator={}", slip.getSlipNo(), id, operator);
    }

    /**
     * 欠番防止ガード: 対象伝票が全期間の最大伝票番号でなければ物理削除を拒否する。
     *
     * <p><b>⚠️ 2026-08-14 の大王の裁定により、このメソッドはもう呼ばれていない。</b>
     * 消さずに残してあるのは、なぜ縛りが無くなったのかを次の人に伝えるため。
     * 欠番は許容する方針になった — 根拠は {@link #permanentDelete} のコメントと
     * {@code SyncHealthService.computeStatus} の javadoc（実測値つき）。
     * 復活させるなら、まず「欠番アラートが 86% の日に鳴っていた」事実に向き合うこと。</p>
     *
     * <p>「全期間 MAX」で判定してよいのは、Excel/VBA を廃止して番号帯が1本になるから。
     * 2つの帯（Excel 4万番台 / Web 9万番台）が並存していた頃は、異常に大きい番号が1件
     * 混ざるだけで Web 伝票を1枚も物理削除できなくなった（23万番台事件 —
     * docs/RUNBOOK-230k-purge.md）。番号を発行するのが Web の序列だけになれば、
     * その形の事故は構造的に起きない。逆に言えば、外から番号を持ち込む経路
     * （VBA push）を開けたままにするとこのガードは再び恒久的に壊れる。</p>
     *
     * <p>VOID（作廃）伝票も番号を占有したまま MAX に参加する。これは意図的で、
     * 作廃は「番号を残して無効にする」操作だから — F5 の欠番判定と同じ口径。</p>
     */
    private void assertTailSlipNo(Slip slip) {
        Integer maxSlipNo = slipMapper.findMaxSlipNo();
        if (slip.getSlipNo() == null || maxSlipNo == null || !maxSlipNo.equals(slip.getSlipNo())) {
            throw new IllegalStateException(String.format(
                    "物理削除は最新（最大）の伝票番号のみ可能です（対象: No.%s / 最新: No.%s）。" +
                    "途中の伝票を削除すると欠番が発生するため、作廃（VOID）のままにしてください。",
                    slip.getSlipNo(), maxSlipNo));
        }
    }

    /**
     * 物理削除前の関連データ掃除。
     * 出納帳エントリが残っている場合は既存の取消経路（cancelLedgerBySlipId）を通し、
     * 在庫INBOUNDトランザクションを反冲してから残骸を削除する。
     * SALE伝票は出荷レコード + OUTBOUND在庫トランザクションも削除する。
     * （旧実装は cash_ledger_entries を直接 delete しており、
     *   inventory_transactions の INBOUND 行が宙に浮いて在庫過大計上になっていた）
     */
    private void deleteSlipRemnants(Slip slip) {
        Long id = slip.getId();

        // 1) 出納帳が残っていれば既存の取消経路で在庫反冲 + 出納帳削除
        if (cashManagementService.isSlipConfirmed(id)) {
            cashManagementService.cancelLedgerBySlipId(id);
        }

        // 2) SALE伝票は出荷 + OUTBOUND在庫トランザクションを削除
        if ("SALE".equals(slip.getSlipType())) {
            try {
                inventoryService.removeOutboundBySlipId(id);
            } catch (Exception e) {
                log.warn("SALE出荷ロールバック失敗(permanentDelete) slipId={}: {}", id, e.getMessage());
            }
            // 売掛金チェーン: 派生出荷も削除（通常は作廃時に削除済み — 防御的実行）
            try {
                shipmentService.removeDerivedShipmentBySlipId(id);
            } catch (Exception e) {
                log.warn("SALE AR出荷ロールバック失敗(permanentDelete) slipId={}: {}", id, e.getMessage());
            }
        }

        // 3) 買掛金の残骸処理（Fix12）: 記帳取消経路を通らず残った行が
        //    親伝票を失って宙に浮かないようにする（記帳取消時と同じ規約）
        //    - paid_amount == 0 → CANCELLED
        //    - paid_amount > 0 → 保持 + 警告ログ（手動確認が必要）
        PurchasePayable orphanPayable = purchasePayableMapper.findBySlipId(id);
        if (orphanPayable != null && !"CANCELLED".equals(orphanPayable.getStatus())) {
            BigDecimal paid = orphanPayable.getPaidAmount() != null
                    ? orphanPayable.getPaidAmount() : BigDecimal.ZERO;
            if (paid.compareTo(BigDecimal.ZERO) == 0) {
                orphanPayable.setStatus("CANCELLED");
                orphanPayable.setUpdatedAt(LocalDateTime.now());
                purchasePayableMapper.updateById(orphanPayable);
                log.info("物理削除に伴い買掛金を取消しました: payableId={} slipId={}",
                        orphanPayable.getId(), id);
            } else {
                log.warn("買掛金は一部支払済みのため物理削除でも取消しません（手動確認が必要）: " +
                        "payableId={} slipId={} paidAmount={}", orphanPayable.getId(), id, paid);
            }
        }

        // 4) 残骸削除（明細・出納帳エントリ。通常は1)で削除済みだが防御的に実行）
        slipItemMapper.delete(new LambdaQueryWrapper<SlipItem>().eq(SlipItem::getSlipId, id));
        cashLedgerEntryMapper.delete(new LambdaQueryWrapper<CashLedgerEntry>().eq(CashLedgerEntry::getSlipId, id));

        // 5) 予約行の掃除（万一残っていれば）
        clearSlipNoReservation(slip.getSlipNo());

        // 6) 売鉄記録の検収（裁定 258〔仮番〕）: 当社の計量・確認の印は slips への FK を持つので先に消す
        if (saleInspectionStore != null) saleInspectionStore.forgetSlip(id);
    }

    private <T> T inSavepoint(java.util.function.Supplier<T> work) {
        if (transactionManager == null) return work.get();   // DI 外の単体テスト
        var savepoint = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        savepoint.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_NESTED);
        // 失敗は savepoint の外へ投げる —— 中で握ると abort 状態の取引が解けない
        return savepoint.execute(status -> work.get());
    }

    /**
     * 一括作廃: 複数伝票をまとめてVOIDにする。
     * 既にVOIDの伝票はスキップ。個別エラーは無視して処理を続行する。
     *
     * <p>ただし「一部支払済みの買掛金がある伝票」だけは事前に全件検査し、1件でも
     * 該当があれば<b>1件も作廃せずに 409</b> を返す。ここを個別 catch の
     * best-effort に落とすと、対象が黙って skip されたまま画面には
     * 「N件の伝票を作廃しました」と出て、現場が処理済みだと思い込む。
     * 金が絡む skip は必ず前で止める。</p>
     */
    public int batchVoid(List<Long> ids, String reason, String operator) {
        for (Long id : ids) {
            Slip candidate = slipMapper.selectById(id);
            if (candidate != null && !"VOID".equals(candidate.getStatus())) {
                guardOutstandingOrderTransition(candidate, candidate.getTransactionDate().toLocalDate(), fresh ->
                        new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(),
                                fresh.getSlipType(), fresh.getPaymentMethod(), "VOID", fresh.getTotalAmount()));
            }
        }
        // P1 事前検査: 買掛金が一部支払済みの伝票が混ざっていないか（全件・書き込み前）
        List<String> blocked = new java.util.ArrayList<>();
        for (Long id : ids) {
            Slip candidate = slipMapper.selectById(id);
            if (candidate == null || "VOID".equals(candidate.getStatus())) {
                continue;
            }
            try {
                cashManagementService.assertSlipVoidableForPayable(candidate);
                shipmentService.assertSlipVoidableForReceivable(candidate);
            } catch (IllegalStateException e) {
                blocked.add(e.getMessage());
            }
        }
        if (!blocked.isEmpty()) {
            throw new IllegalStateException(
                    "支払・入金・請求書が既に動いている伝票が含まれているため、一括作廃を中止しました"
                            + "（1件も作廃していません）。\n" + String.join("\n", blocked));
        }

        // 売掛金派生出荷の削除は、全件の VOID 更新が通った後まで遅延させる。
        //（REQUIRES_NEW=即時独立コミットだった頃に「全体巻き戻しの後に取り消せない削除」を
        //  残さないために入れた順序。savepoint になった今は巻き戻しに追随するが、順序はそのまま残す）
        List<Long> saleIdsForArRemoval = new java.util.ArrayList<>();

        int count = 0;
        for (Long id : ids) {
            try {
                Slip slip = slipMapper.selectById(id);
                if (slip == null || "VOID".equals(slip.getStatus())) {
                    continue;
                }
                // 作廃前のステータスを記録（復元時に戻す先。出納帳取消前の値を保持する）
                String prevStatus = slip.getStatus() != null ? slip.getStatus() : "SAVED";
                if ("LEDGER_CONFIRMED".equals(slip.getStatus())) {
                    cashManagementService.cancelLedgerBySlipId(id);
                    slip = slipMapper.selectById(id);
                }
                slip.setPreviousStatus(prevStatus);
                slip.setStatus("VOID");
                slip.setCancelledAt(LocalDateTime.now());
                slip.setCancelledBy(operator);
                slip.setCancelReason(reason);
                updateSlipGuarded(slip);
                // 補打キューの死に行を残さない（単票作廃と同じ扱い）
                closePrintTasksForVoidedSlip(slip, operator);
                cashManagementService.syncPayLaterPayable(slip, null);
                inventoryService.syncPayLaterInbound(slip);
                slipAuditService.logAction(slip, "VOID", null, operator);
                notificationService.notifySlipCorrectionAfterCommit(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.VOID, toDTOWithoutCash(slip), operator, reason);
                // 裁定 226: 売買とも数える — create()と対称
                if (slip.getCustomerId() != null) {
                    BigDecimal amount = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;
                    Long customerId = slip.getCustomerId();
                    customerStatsInSavepoint(() -> customerMapper.revertTransactionStats(customerId, amount), "BATCH_VOID");
                }
                // SALE伝票は在庫(OUTBOUND)もロールバック（REQUIRED — 全体巻き戻しに追随する）
                if ("SALE".equals(slip.getSlipType())) {
                    try {
                        inventoryService.removeOutboundBySlipId(id);
                    } catch (Exception e) {
                        log.warn("SALE出荷ロールバック失敗 slipId={}: {}", id, e.getMessage());
                    }
                    // 売掛金派生出荷の削除はここでは呼ばず、全件の VOID 更新が通ってから
                    // ループの外でまとめて削除する（上のコメント参照）。
                    saleIdsForArRemoval.add(id);
                }
                count++;
            } catch (SlipConflictException e) {
                // 楽観ロック競合: この伝票の出納帳取消は既に同一トランザクション内で
                // 実行済みの可能性がある。skip して続行すると「出納帳は消えたのに
                // 伝票は VOID になっていない」分裂状態がコミットされてしまうため、
                // ここだけは握らず全体を投げ、クラス単位の @Transactional で
                // ここまでの全件を巻き戻す（P1 事前検査の「全件中止」と同じ哲学）。
                throw new IllegalStateException(
                        "他の端末が同時に伝票を更新したため、一括作廃を中止しました"
                        + "（1件も作廃していません）。画面を再読み込みしてからやり直してください。");
            } catch (org.springframework.transaction.TransactionException e) {
                throw e;
            } catch (Exception e) {
                log.warn("BATCH_VOID: failed for id={}: {}", id, e.getMessage());
            }
        }
        // ここまで来れば競合による全体巻き戻しはもう起きない — 遅延させた売掛金派生出荷を削除する
        //（消込済み/請求書紐付きは ShipmentService 側のガードで保持される。冪等）
        for (Long saleId : saleIdsForArRemoval) {
            try {
                shipmentService.removeDerivedShipmentBySlipId(saleId);
            } catch (Exception e) {
                log.warn("SALE AR出荷ロールバック失敗 slipId={}: {}", saleId, e.getMessage());
            }
        }
        log.info("BATCH_VOID: {} of {} slips voided, operator={}", count, ids.size(), operator);
        return count;
    }

    /**
     * 一括物理削除（ADMIN専用）: 複数伝票をDBから完全に削除する。
     * 全対象が存在し、VOID 状態で、印刷しておらず、有効な伝票番号を持ち、番号に重複がないことを先に確認する
     * （1 枚でも外れたら 1 枚も消さない）。番号の位置・連続性は問わず、消した番号は回収しない。監査ログは保持する。
     */
    public int batchPermanentDelete(List<Long> ids, String operator) {
        if (ids == null || ids.isEmpty()) return 0;

        // 削除を始める前に、対象全件の存在・状態・伝票番号を確認する。
        List<Slip> slips = new java.util.ArrayList<>();
        for (Long id : ids) {
            Slip slip = slipMapper.selectById(id);
            if (slip == null) {
                throw new IllegalArgumentException("伝票が見つかりません: id=" + id);
            }
            if (!"VOID".equals(slip.getStatus())) {
                throw new IllegalStateException(String.format(
                        "物理削除は作廃済み（VOID）の伝票のみ可能です（伝票No.%s は %s）。",
                        slip.getSlipNo(), slip.getStatus()));
            }
            if (slip.getSlipNo() == null) {
                throw new IllegalStateException("伝票番号のない伝票は一括物理削除できません: id=" + id);
            }
            slips.add(slip);
        }
        List<Integer> printedNos = slips.stream()
                .filter(slip -> SlipDeletionRule.wasPrinted(slip, slipMapper.hasPrintRecord(slip.getId())))
                .map(Slip::getSlipNo)
                .sorted()
                .toList();
        if (!printedNos.isEmpty()) {
            throw new IllegalStateException(SlipDeletionRule.batchRefusal(printedNos));
        }

        // 【2026-08-14 大王の裁定】連続末尾ブロックの縛りは外した。欠番は許容する
        // （理由は permanentDelete のコメント参照）。
        // 重複指定だけは残す — 同じ伝票を2回数えると戻り値の件数が実態とズレる。
        Set<Integer> nos = slips.stream().map(Slip::getSlipNo).collect(Collectors.toSet());
        if (nos.size() != slips.size()) {
            throw new IllegalStateException("重複した伝票番号が指定されています。");
        }

        // 番号の大きい順に削除する（序列には触れない）。
        slips.sort(java.util.Comparator.comparing(Slip::getSlipNo).reversed());
        int count = 0;
        for (Slip slip : slips) {
            slipAuditService.logAction(slip, "PERMANENT_DELETE", null, operator);
            notificationService.notifySlipCorrectionAfterCommit(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.DELETE, toDTOWithoutCash(slip), operator, slip.getCancelReason());
            deleteSlipRemnants(slip);
            slipMapper.deleteById(slip.getId());
            count++;
        }

        log.info("BATCH_PERMANENT_DELETE: {} of {} slips deleted, operator={}", count, ids.size(), operator);
        return count;
    }

    /**
     * 監査ログの「誰が」。画面からの操作なら JwtAuthFilter が置いた名前（クライアントの名乗りは受け取らない）。
     * 画面を通らない経路（代理・バッチ・認証なしの開発環境）は null のまま —— 推測で伝票の録入者を書かない。
     *
     * <p>🔴 2026-11-11 大王 問答卡「补记」: 印刷・復元・印刷取消・売上計上とその取消は null 固定で、
     * 取引履歴の経過に「—」しか出ていなかった。</p>
     */
    static String requestOperatorName() {
        if (org.springframework.web.context.request.RequestContextHolder.getRequestAttributes()
                instanceof org.springframework.web.context.request.ServletRequestAttributes servlet
                && servlet.getRequest().getAttribute("operatorName") instanceof String actor
                && !actor.isBlank()) {
            return actor;
        }
        return null;
    }

    /**
     * 作廃復元: VOID → 作廃前ステータス（previous_status。記録がなければSAVED）
     *
     * 作廃前が LEDGER_CONFIRMED だった場合は PRINTED として復元する:
     * 作廃時に出納帳エントリ・在庫入庫は取消済みであり、ここで黙って出納帳を
     * 再作成すると金額の二重計上や日次残高のズレを招くため、再記帳は
     * オペレーターが画面から手動で行う運用とする（フロントは伝票ステータスを表示済み）。
     */
    public SlipDTO restore(Long id) {
        Slip slip = slipMapper.selectById(id);
        if (slip == null) {
            throw new IllegalArgumentException("伝票が見つかりません: id=" + id);
        }
        if (!"VOID".equals(slip.getStatus())) {
            throw new IllegalStateException("作廃済みの伝票のみ復元できます。");
        }

        String target = slip.getPreviousStatus() != null ? slip.getPreviousStatus() : "SAVED";
        boolean clearLedgerConfirmedAt = false;
        if ("LEDGER_CONFIRMED".equals(target)) {
            // 出納帳は作廃時に取消済み → 勝手に再記帳せず PRINTED まで戻す
            target = "PRINTED";
            slip.setLedgerConfirmedAt(null);
            clearLedgerConfirmedAt = true;
            log.warn("RESTORE: slipNo={} は記帳済み状態で作廃されたため PRINTED として復元します。" +
                    "出納帳への再記帳は手動で行ってください。", slip.getSlipNo());
        }

        String restoreTarget = target;
        slip = guardOutstandingOrderTransition(slip, slip.getTransactionDate().toLocalDate(), fresh ->
                new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(),
                        fresh.getSlipType(), fresh.getPaymentMethod(), restoreTarget,
                        fresh.getTotalAmount()));

        slip.setStatus(target);
        slip.setPreviousStatus(null);
        slip.setCancelledAt(null);
        slip.setCancelledBy(null);
        slip.setCancelReason(null);
        // 作廃痕跡の4列（＋記帳済みで作廃されていた場合は ledger_confirmed_at）は「消す」列。
        // updateById では SET 句から落ち、生き返った伝票が作廃日時・作廃者を抱えたままになる
        // （本番で 1 件実在した: 伝票No.51870）。updateSlipClearingNulls の Javadoc 参照。
        boolean alsoClearLedgerConfirmedAt = clearLedgerConfirmedAt;
        updateSlipClearingNulls(slip, uw -> {
            uw.set(Slip::getStatus, restoreTarget)
                    .set(Slip::getPreviousStatus, null)
                    .set(Slip::getCancelledAt, null)
                    .set(Slip::getCancelledBy, null)
                    .set(Slip::getCancelReason, null);
            if (alsoClearLedgerConfirmedAt) {
                uw.set(Slip::getLedgerConfirmedAt, null);
            }
        });

        // 監査ログ記録
        slipAuditService.logAction(slip, "RESTORE", null, requestOperatorName());
        notificationService.notifySlipCorrectionAfterCommit(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.RESTORE, toDTOWithoutCash(slip), null, null);
        // 後日払いを復元したら待ちも戻す（取り消した行を約定日ごと生き返らせる）
        cashManagementService.syncPayLaterPayable(slip, null);
        inventoryService.syncPayLaterInbound(slip);

        // 顧客の取引統計を復元（裁定 226: 売買とも — void時のrevertと対称）
        if (slip.getCustomerId() != null) {
            BigDecimal amount = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;
            addCustomerStatsInSavepoint(slip.getCustomerId(), slip.getTransactionDate(), amount, "RESTORE");
        }

        loadItems(slip);

        // 作廃時に自動で閉じた補打タスクを戻す（作廃の副作用はすべて対称に戻す）
        reopenPrintTasksForRestoredSlip(slip);

        // SALE伝票の復元: 作廃時に削除した出荷・在庫(OUTBOUND)を再作成（skip-if-existsで幂等）
        if ("SALE".equals(slip.getSlipType())) {
            try {
                inventoryService.createOutboundFromSaleSlip(slip);
            } catch (Exception e) {
                log.warn("SALE出荷の再作成に失敗(restore) slipId={}: {}", id, e.getMessage());
                slip.setOutboundWarning(OUTBOUND_FAILED_WARNING);
            }
            // 売掛金チェーン: 派生出荷も再作成（冪等）
            try {
                shipmentService.createFromSaleSlip(slip);
            } catch (Exception e) {
                log.warn("SALE AR出荷の再作成に失敗(restore) slipId={}: {}", id, e.getMessage());
            }
        }

        return toDTO(slip);
    }

    // ========== アクション一括実行 ==========

    /**
     * 作廃伝票から通知を送ろうとしたときに返す印。
     *
     * <p>前端がこの値を知らなくても、そのまま画面に出れば理由が読める日本語にしてある
     * （既存の {@code "disabled"} と同じ枠。前端の対応を待たずに後端だけで成立させるため）。</p>
     */
    static final String VOID_NOT_SENT = "作廃伝票のため送信しません";
    /** テスト伝票の通知の結果。画面はこの値を見て「テスト伝票のため送信しません」と言う（成功・失敗のどちらにも見せない）。 */
    static final String TEST_NOT_SENT = "test";

    /** 作廃済みか。通知系3経路の門番 */
    private static boolean isVoided(Slip slip) {
        return "VOID".equals(slip.getStatus());
    }

    /**
     * 作廃した伝票の補打タスクを閉じる。<b>作廃を書いた直後に必ず呼ぶこと。</b>
     *
     * <p>大王の裁定（2026-08-11）で作廃伝票は印刷できない（{@link #assertPrintable} が 409）。
     * そのため補打キューに残った行は<b>押しても必ず失敗する死に行</b>になり、
     * 手動クローズ以外に消す手段が無かった。</p>
     *
     * <p><b>監査は失われない</b> — 削除ではなく状態遷移で、理由と操作者が残る。
     * {@code closeTask} と同じく FAILED のものだけを対象にする。</p>
     */
    private void closePrintTasksForVoidedSlip(Slip slip, String operator) {
        int closed = printTaskMapper.closeOpenTasksBySlipId(
                slip.getId(),
                com.scrapmetalrecycling.mapper.PrintTaskMapper.AUTO_CLOSED_ON_VOID,
                // print_tasks.operator_name は VARCHAR(50)。slips.cancelled_by は VARCHAR(100) なので、
                // 51〜100 文字の操作者名で今まで通っていた作廃が、ここで落ちて丸ごと巻き戻る
                operator != null && operator.length() > 50 ? operator.substring(0, 50) : operator,
                LocalDateTime.now());
        if (closed > 0) {
            log.info("作廃に伴い補打タスクを {} 件クローズ: slipNo={} operator={}",
                    closed, slip.getSlipNo(), operator);
        }
    }

    /**
     * 復元した伝票の補打タスクを未処理へ戻す。<b>{@link #closePrintTasksForVoidedSlip} の対称操作。</b>
     *
     * <p>これが無いと、紙が一度も出ていない伝票が「印刷済」で復活したのに、
     * 補打キューからは消えたまま ＝ <b>誰も刷り直しを思い出せない</b>。
     * 復元は作廃の副作用を全て戻す設計なので、ここだけ不可逆にしない。</p>
     */
    private void reopenPrintTasksForRestoredSlip(Slip slip) {
        int reopened = printTaskMapper.reopenAutoClosedTasksBySlipId(
                slip.getId(),
                com.scrapmetalrecycling.mapper.PrintTaskMapper.AUTO_CLOSED_ON_VOID,
                LocalDateTime.now());
        if (reopened > 0) {
            log.info("復元に伴い補打タスクを {} 件戻した: slipNo={}", reopened, slip.getSlipNo());
        }
    }

    /**
     * 作廃伝票の紙を出させない門番。<b>PDF を作る全経路がここを通ること。</b>
     *
     * <p>PDF の入口は2つある — {@code SlipPrintService.renderPrintPdf}（スナップショット経由・
     * 画面の印刷ボタン）と {@code PdfService.generateSlipPdf}（{@code GET /slips/{id}/pdf}・
     * ライブ生成）。どちらも状態を見ていなかったので、<b>作廃伝票の紙が「作廃」の字も無く出た</b>。
     * 紙は画面と違って後から取り消せない。</p>
     *
     * <p>さらに reprint=false 経路は<b>新しい印刷スナップショットまで積む</b>ので、
     * 印刷履歴の上では「その日に初めて刷られた有効伝票」に化ける。</p>
     *
     * <p>条件をここ1箇所に置くのは意図的。今回の4件の欠陥はどれも
     * 「作廃かどうかを各所が個別に書いていて、書き忘れた場所から漏れる」という同じ根から出た。</p>
     *
     * @throws IllegalStateException 作廃済みのとき（GlobalExceptionHandler で 409 + 本文そのまま）
     */
    @Transactional(readOnly = true)
    public void assertPrintable(Long slipId) {
        Slip slip = slipMapper.selectById(slipId);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + slipId);
        if (isVoided(slip)) {
            throw new IllegalStateException(
                    "伝票No." + slip.getSlipNo() + " は作廃済みのため印刷できません。");
        }
    }

    /**
     * 作廃伝票の写真を書き換えさせない門番。<b>写真を足す/消す全経路がここを通ること。</b>
     *
     * <p>作廃した取引の物証を後から足したり消したりできると、
     * 「取り消したはずの取引に、取り消した後の写真が付いている」状態が作れてしまう。
     * 閲覧は許す（過去に何があったかは追えるべき）が、書き換えは止める。</p>
     *
     * <h2>なぜ {@link #assertPrintable} を流用しないのか</h2>
     * <ol>
     *   <li><b>文言が嘘になる。</b> assertPrintable は「作廃済みのため<b>印刷</b>できません」を投げる。
     *       カメラを押した人に「印刷できません」が出るのは、原因が読めない不親切な表示の典型
     *       （{@code client.ts} の {@code decodeBlobErrorBody} が同型の事故を記録している）</li>
     *   <li><b>CLAUDE.md の規則は「層ごとに1つ」であって「全体で1つ」ではない。</b>
     *       紙 / 通知 / 記帳 / 同期がそれぞれ自分の出どころを持っている。写真は5つ目の層</li>
     *   <li><b>意味が漂う。</b> 印刷の規則が将来変わったとき（例「再印刷は ADMIN のみ」）、
     *       写真が無関係な条件を静かに継いでしまう</li>
     * </ol>
     *
     * <p>判定そのものは {@link #isVoided} を呼ぶ。こうすることで
     * {@code "VOID"} という文字列はこのクラスの1行だけに留まる
     * （生の {@code "VOID"} が各所に書き写されるのが 2026-08-08〜09 の4件の欠陥の根だった）。</p>
     *
     * @return 見つかった伝票（呼び出し側が selectById を二度打たなくて済むように返す）
     * @throws ResourceNotFoundException 伝票が無いとき（404）
     * @throws IllegalStateException     作廃済みのとき（GlobalExceptionHandler で 409 + 本文そのまま）
     */
    @Transactional(readOnly = true)
    public Slip assertPhotoMutable(Long slipId) {
        Slip slip = slipMapper.selectById(slipId);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + slipId);
        if (isVoided(slip)) {
            throw new IllegalStateException(
                    "伝票No." + slip.getSlipNo() + " は作廃済みのため写真を変更できません。");
        }
        return slip;
    }

    /**
     * 伝票の操作を一括実行（印刷マーク/メール/LINE/Slack/記帳）。
     * フロントのActionPanelから呼ばれる。
     * actions: { print: bool, email: bool, line: bool, slack: bool, ledger: bool, paymentType: "CASH"|"TRANSFER" }
     *
     * <h2>作廃伝票の扱い</h2>
     * <ul>
     *   <li>print: {@code assertTransition} が VOID→PRINTED を弾く（従来どおり）</li>
     *   <li>ledger: {@code confirmLedgerEntry} が {@code VOID_NOT_ALLOWED} を返す（従来どおり）</li>
     *   <li><b>email / line / slack: 状態を一度も見ていなかった</b> — 取り消した取引が
     *       「伝票 No.XXX が作成されました」として社外へ飛ぶ唯一の経路だったので門番を置く。
     *       受け手に作廃と判別する手がかりが無く、取消の通知も別途出ないため打ち消せない</li>
     * </ul>
     */
    public Map<String, Object> executeActions(Long id, Map<String, Object> actions) {
        // 不正な支払区分は取得より前に弾く（何も実行しない）
        String paymentType = normalizeAndValidatePaymentType(
                actions.get("paymentType") != null ? actions.get("paymentType").toString() : null);

        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        if (Boolean.TRUE.equals(actions.get("print"))) {
            String guardedMethod = paymentType == null
                    ? slip.getPaymentMethod() : paymentType;
            String guardedStatus = "LEDGER_CONFIRMED".equals(slip.getStatus())
                    ? slip.getStatus() : "PRINTED";
            slip = guardOutstandingOrderTransition(slip, slip.getTransactionDate().toLocalDate(), fresh ->
                    new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(),
                            fresh.getSlipType(), guardedMethod, guardedStatus, fresh.getTotalAmount()));
        }
        loadItems(slip);
        SlipDTO dto = toDTO(slip);
        boolean printedNow = false;

        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("slipNo", slip.getSlipNo());

        boolean doPrint = Boolean.TRUE.equals(actions.get("print"));
        boolean doEmail = Boolean.TRUE.equals(actions.get("email"));
        boolean doLine = Boolean.TRUE.equals(actions.get("line"));
        boolean doSlack = Boolean.TRUE.equals(actions.get("slack"));
        boolean doLedger = Boolean.TRUE.equals(actions.get("ledger"));
        // V48: 売り伝票を売鉄記録・売掛金へ計上する（買いの ledger と対）
        boolean doSaleRecord = Boolean.TRUE.equals(actions.get("saleRecord"));

        // 1. Print mark
        if (doPrint) {
            if (!"PRINTED".equals(slip.getStatus()) && !"LEDGER_CONFIRMED".equals(slip.getStatus())) {
                // 状態遷移ガード: VOID伝票の蘇生防止
                assertTransition(slip.getStatus(), "PRINTED");
                // 🔴 客が確認した明細と金額が違えば印刷済みにしない（大王 2026-09-27・markAsPrinted と同じ門）
                assertCustomerConfirmedDetails(slip.getId());
                slip.setStatus("PRINTED");
                slip.setPrintedAt(LocalDateTime.now());
                slip.setPaymentType(paymentType);
                mirrorPaymentTypeToMethod(slip, paymentType);  // D2: TRANSFER区分をpaymentMethodへ
                updateSlipGuarded(slip);
                slipAuditService.logAction(slip, "PRINT", null, requestOperatorName());
                result.put("printed", true);
                // 状態・印刷時刻・支払区分を反映した後の姿で通知する（PR #925 Codex P2）
                dto = toDTO(slip);
                printedNow = true;
                notifyPrintedAfterCommit(dto);
            } else if (paymentType != null) {
                slip.setPaymentType(paymentType);
                mirrorPaymentTypeToMethod(slip, paymentType);  // D2
                updateSlipGuarded(slip);
                result.put("printed", "already");
            }
        }

        // 2. Email notification
        if (doEmail) {
            if (isVoided(slip)) {
                result.put("email", VOID_NOT_SENT);
                log.warn("作廃伝票からのメール送信を拒否: slipNo={}", slip.getSlipNo());
            } else if (NotificationService.isBlockedTestSlip(dto.getIsTest())) {
                result.put("email", TEST_NOT_SENT);
            } else {
                try {
                    boolean sent = notificationService.notifySlipCreatedChannel(dto, "EMAIL");
                    result.put("email", sent ? true : "disabled");
                } catch (Exception e) {
                    result.put("email", "error: " + e.getMessage());
                }
            }
        }

        // 3. LINE notification
        if (doLine) {
            if (isVoided(slip)) {
                result.put("line", VOID_NOT_SENT);
                log.warn("作廃伝票からの LINE 送信を拒否: slipNo={}", slip.getSlipNo());
            } else if (NotificationService.isBlockedTestSlip(dto.getIsTest())) {
                result.put("line", TEST_NOT_SENT);
            } else {
                try {
                    boolean sent = notificationService.notifySlipCreatedChannel(dto, "LINE");
                    result.put("line", sent ? true : "disabled");
                } catch (Exception e) {
                    result.put("line", "error: " + e.getMessage());
                }
            }
        }

        // 4. Slack notification
        if (doSlack) {
            if (isVoided(slip)) {
                result.put("slack", VOID_NOT_SENT);
                log.warn("作廃伝票からの Slack 送信を拒否: slipNo={}", slip.getSlipNo());
            } else if (NotificationService.isBlockedTestSlip(dto.getIsTest())) {
                result.put("slack", TEST_NOT_SENT);
            } else {
                if (printedNow) {
                    // 今回の印刷で印刷済みになった: カードは COMMIT 後に notifyPrintedAfterCommit が送る
                    // （ここで送ると巻き戻った印刷でもカードが残る）。送らないと分かっている
                    // 場合（Slack 全体 OFF）は true を返さず、漏れを画面に出す
                    if (!notificationService.isSlackEnabled()) {
                        result.put("slack", "disabled");
                    } else {
                        result.put("slack", true);
                    }
                } else try {
                    boolean sent = notificationService.notifySlipCreatedChannel(dto, "SLACK");
                    result.put("slack", sent ? true : "disabled");
                } catch (Exception e) {
                    result.put("slack", "error: " + e.getMessage());
                }
            }
        }

        // 5. Ledger entry
        if (doLedger) {
            try {
                Map<String, Object> ledgerResult = confirmLedgerEntry(slip.getSlipNo());
                result.put("ledger", ledgerResult.get("status"));
                // 記帳は通ったが買掛金が立たなかった場合は画面に出す
                if (ledgerResult.get("warning") != null) {
                    result.put("ledgerWarning", ledgerResult.get("warning"));
                }
                // 記帳されなかった「理由」を画面まで運ぶ。
                // ⚠️ ここは status しか返しておらず、confirmLedgerEntry が
                // 用意している message（SALE_NOT_ALLOWED / VOID_NOT_ALLOWED /
                // NOT_FOUND / ALREADY_CONFIRMED）を捨てていた。そのため画面は
                // 理由を知りようがなく「記帳は行われませんでした」としか言えず、
                // 販売伝票で実行した人には何も伝わらなかった（大王の指摘 2026-08-18）。
                if (ledgerResult.get("message") != null) {
                    result.put("ledgerMessage", ledgerResult.get("message"));
                }
            } catch (Exception e) {
                result.put("ledger", "error: " + e.getMessage());
            }
        }

        // 6. 売鉄記録への記入（V48。売り伝票のみ・買いの ledger と対）
        if (doSaleRecord) {
            try {
                Map<String, Object> saleResult = confirmSaleRecord(id);
                result.put("saleRecord", saleResult.get("status"));
                if (saleResult.get("message") != null) {
                    result.put("saleRecordMessage", saleResult.get("message"));
                }
            } catch (Exception e) {
                result.put("saleRecord", "error: " + e.getMessage());
            }
        }

        // 最終状態と版数(V17)は読み直して返す。記帳は CashManagementService が
        // 別インスタンスの Slip を更新するため、ここの slip は更新後の値を持っていない。
        // 画面はこの version を savedSlipVersion に書き戻し、次の保存が 409 になるのを防ぐ。
        Slip latest = slipMapper.selectById(id);
        result.put("status", latest != null ? latest.getStatus() : slip.getStatus());
        result.put("version", latest != null ? latest.getVersion() : slip.getVersion());
        return result;
    }

    // ========== 印刷済みマーク ==========

    public SlipDTO markAsPrinted(Long id, String paymentType) {
        // 不正な支払区分は書き込み前に弾く（何も変更しない）
        paymentType = normalizeAndValidatePaymentType(paymentType);

        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        String projectedMethod = paymentType == null
                ? slip.getPaymentMethod() : paymentType;
        String projectedStatus = "LEDGER_CONFIRMED".equals(slip.getStatus())
                ? slip.getStatus() : "PRINTED";
        String guardedMethod = projectedMethod;
        String guardedStatus = projectedStatus;
        slip = guardOutstandingOrderTransition(slip, slip.getTransactionDate().toLocalDate(), fresh ->
                new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(),
                        fresh.getSlipType(), guardedMethod, guardedStatus, fresh.getTotalAmount()));

        // 既に印刷済み or 記帳済みなら、paymentTypeだけ更新
        if ("PRINTED".equals(slip.getStatus()) || "LEDGER_CONFIRMED".equals(slip.getStatus())) {
            boolean changed = false;
            if (paymentType != null && !paymentType.equals(slip.getPaymentType())) {
                slip.setPaymentType(paymentType);
                changed = true;
            }
            if (mirrorPaymentTypeToMethod(slip, paymentType)) {  // D2
                changed = true;
            }
            if (changed) {
                updateSlipGuarded(slip);
            }
            loadItems(slip);
            return toDTO(slip);
        }

        // 状態遷移ガード: VOID（作廃済み）伝票を印刷済みに蘇生させない
        assertTransition(slip.getStatus(), "PRINTED");
        // 🔴 客が確認した明細と金額が違えば印刷済みにしない（大王 2026-09-27）
        assertCustomerConfirmedDetails(slip.getId());

        slip.setStatus("PRINTED");
        slip.setPaymentType(paymentType);
        mirrorPaymentTypeToMethod(slip, paymentType);  // D2: TRANSFER区分をpaymentMethodへ
        slip.setPrintedAt(LocalDateTime.now());
        updateSlipGuarded(slip);
        // 後日払い: 印刷の日に入庫（大王 2026-09-27「印刷当天就入库」）
        inventoryService.syncPayLaterInbound(slip);

        // 監査ログ記録
        slipAuditService.logAction(slip, "PRINT", null, requestOperatorName());

        loadItems(slip);
        SlipDTO printed = toDTO(slip);
        notifyPrintedAfterCommit(printed);
        return printed;
    }

    /**
     * 印刷済みになった伝票の通知を後端が必ず送る（大王 2026-10-18「印刷时后端必发」）。
     *
     * <p>以前は前端の「保存後アクション」だけが送っていたので、自動印刷・F8・強制印刷のように
     * そこを通らない印刷では黙って送られなかった（本番 10-16 仕入 2/54・10-17 3/63）。
     * 送る先は通知設定で有効なチャネル、キーは前端経路と同じ {@code SLIP_CREATED:id} なので
     * {@code deliverOnce} が二重送信を防ぐ。COMMIT 後に送るのは、巻き戻った印刷を通知しないため。
     * 失敗しても印刷は止めない。</p>
     */
    private void notifyPrintedAfterCommit(SlipDTO dto) {
        // テスト伝票（「テスト開始」で打った回）は通知しない（操作員が渠道を明示した便も executeActions が止める）。
        if (NotificationService.isBlockedTestSlip(dto.getIsTest())) return;
        Runnable send = () -> {
            try {
                notificationService.notifySlipPrinted(dto);
            } catch (Exception e) {
                log.warn("印刷後の伝票通知に失敗: slipNo={} {}", dto.getSlipNo(), e.toString());
            }
        };
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isSynchronizationActive()) {
            org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                    new org.springframework.transaction.support.TransactionSynchronization() {
                        @Override
                        public void afterCommit() {
                            send.run();
                        }
                    });
        } else {
            send.run();
        }
    }

    /** 一键訂正で出納帳から外すときの理由（cash_audit_log・日結の「結算後の変更」に出る） */
    static final String REOPEN_LEDGER_REASON = "訂正のため編集に戻す";

    /**
     * 一键「訂正（編集に戻す）」（大王 2026-12-20 問答卡）: 記入済み・印刷済みの伝票を 1 手で SAVED へ戻す。
     * 記入済みは出納帳から外し（在庫・未払の買掛金も戻す・CANCEL の監査は日結の「結算後の変更」に出る）、
     * 続けて印刷取消と同じ処理。理由は求めない（誰が・いつ・何の状態からは監査 REOPEN_FOR_EDIT に残る）。
     * 全員（ADMIN/OPERATOR）・日結済の日も止めない・番号と伝票の日時は動かさない・快照は消さない。
     * 止めるのは: 作廃・本当の支払の配分がある買掛金・請求書／入金のある販売（{@link #cancelPrint} の門）。
     */
    public SlipDTO reopenForEdit(Long id, Integer version, String operator) {
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        if (version != null && !version.equals(slip.getVersion())) {
            throw new SlipConflictException(CONFLICT_MSG);
        }
        String status = slip.getStatus();
        if ("SAVED".equals(status)) {
            loadItems(slip);
            return toDTO(slip);
        }
        if ("VOID".equals(status)) {
            throw new IllegalStateException("作廃済みの伝票は編集に戻せません。先に復元してください（伝票No." + slip.getSlipNo() + "）");
        }
        if (!"PRINTED".equals(status) && !"LEDGER_CONFIRMED".equals(status)) {
            throw new IllegalStateException("この状態の伝票は編集に戻せません（現状: " + status + "）");
        }
        if ("SALE".equals(slip.getSlipType())) receivableEditGuard.assertCanReopen(slip);
        if ("LEDGER_CONFIRMED".equals(status)) {
            cashManagementService.assertNoRealPaymentForAfterChange(slip);
            if (cashLedgerEntryMapper.findBySlipId(id) == null) {
                throw new IllegalStateException("出納帳の記録が見つからないため編集に戻せません（伝票No." + slip.getSlipNo() + "）");
            }
            cashManagementService.cancelLedgerBySlipId(id, operator, REOPEN_LEDGER_REASON);
        }
        Slip printed = slipMapper.selectById(id);
        SlipDTO reopened = cancelPrint(id);
        slipAuditService.logAction(printed, "REOPEN_FOR_EDIT",
                Slip.builder().id(slip.getId()).slipNo(slip.getSlipNo()).status(status).build(), operator);
        return reopened;
    }

    /**
     * 続き伝票の束を 1 つの取引で編集に戻す（#91 レビュー）。続きを先に・1 枚目を最後に。
     * どれか 1 枚でも断られたら（本当の支払の配分・作廃・版ずれ等）束全体を巻き戻す ——
     * 1 枚ずつ別の要求にすると、先に戻した枚の出納帳・在庫・買掛金だけが消えて束が半分記入のまま残る。
     *
     * @param id      1 枚目の伝票 id
     * @param version 1 枚目の画面が持つ版（null なら照合しない）
     * @param rest    続きの枚の id → 画面が持つ版（版が null なら照合しない）
     */
    public SlipDTO reopenGroupForEdit(Long id, Integer version, java.util.LinkedHashMap<Long, Integer> rest, String operator) {
        if (rest != null) {
            for (var e : rest.entrySet()) {
                if (e.getKey() == null || e.getKey().equals(id)) continue;
                reopenForEdit(e.getKey(), e.getValue(), operator);
            }
        }
        return reopenForEdit(id, version, operator);
    }

    /**
     * 印刷取消: PRINTED → SAVED
     */
    public SlipDTO cancelPrint(Long id) {
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);

        if (!"PRINTED".equals(slip.getStatus())) {
            throw new IllegalStateException(
                "印刷済みの伝票のみ印刷取消できます（現状: " + slip.getStatus() + "）");
        }
        // 売り伝票は「到账（入金登録）まで自由に直せる」（大王 2026-10-09）。請求書済み・精算済みは編集に戻せない。
        if ("SALE".equals(slip.getSlipType())) receivableEditGuard.assertCanReopen(slip);

        // 取り消す前の中身（＝この版の伝票カードに載った中身）を監査ログの old_data に残す。
        // 直して印刷し直したとき、Slack の訂正カード「旧 → 新」はここから読む（大王 10-19 ④・RULINGS 99）。
        loadItems(slip);
        SlipDTO beforeCancel = toDTOWithoutCash(slip);
        Slip oldData = Slip.builder()
                .id(slip.getId()).slipNo(slip.getSlipNo()).slipType(slip.getSlipType())
                .transactionDate(slip.getTransactionDate()).printedAt(slip.getPrintedAt())
                .customerId(slip.getCustomerId()).customerName(slip.getCustomerName())
                .totalNetWeight(slip.getTotalNetWeight()).totalAmount(slip.getTotalAmount()).taxAmount(slip.getTaxAmount())
                .paymentMethod(slip.getPaymentMethod()).continuationOfSlipId(slip.getContinuationOfSlipId())
                .splitGroupKey(slip.getSplitGroupKey()).status(slip.getStatus()).remarks(slip.getRemarks())
                .items(new java.util.ArrayList<>(slip.getItems()))
                .build();

        slip.setStatus("SAVED");
        slip.setPrintedAt(null);
        // printed_at は「消す」列。updateById では SET 句から落ちて status だけ戻り、
        // 生きている SAVED 伝票が印刷時刻を抱えたままになる（updateSlipClearingNulls の Javadoc 参照）。
        updateSlipClearingNulls(slip, uw -> uw
                .set(Slip::getStatus, "SAVED")
                .set(Slip::getPrintedAt, null));
        // 後日払い: 印刷を取り消したら印刷の日の入庫も消す（直して刷り直せば入れ直す）
        inventoryService.syncPayLaterInbound(slip);

        slipAuditService.logAction(slip, "CANCEL_PRINT", oldData, requestOperatorName());
        notificationService.notifySlipCorrectionAfterCommit(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.CANCEL_PRINT, beforeCancel, null, null);

        loadItems(slip);
        return toDTO(slip);
    }

    // ========== 売鉄記録への記入（V48） ==========

    /**
     * 売り伝票を売鉄記録・売掛金へ<b>計上</b>する。買い側の「出納帳へ記入」と対。
     *
     * <p>大王の裁定（2026-08-18）: 売りにも「紙だけ出して計上はしない」を選べるようにする。
     * 「我可能只想打印，而不再次记账」「卖货时我还是需要这样的控制」。</p>
     *
     * <p>冪等キーは {@code sale_confirmed_at} の NULL 判定。二度押しても 2 度計上されない。
     * 例外を投げずに status を返すのは、後端の {@code confirmLedgerEntry} と同じ作法
     * （画面が理由を出せるように message も必ず添える）。</p>
     */
    public Map<String, Object> confirmSaleRecord(Long id) {
        Map<String, Object> result = new HashMap<>();
        Slip slip = slipMapper.selectById(id);
        if (slip == null) {
            result.put("status", "NOT_FOUND");
            result.put("message", "伝票 " + id + " が見つかりません");
            return result;
        }
        if (!"SALE".equals(slip.getSlipType())) {
            result.put("status", "NOT_SALE");
            result.put("message", "仕入伝票は売鉄記録へ記入できません。出納帳へ記入してください"
                    + "（伝票No." + slip.getSlipNo() + "）");
            return result;
        }
        if ("VOID".equals(slip.getStatus())) {
            result.put("status", "VOID_NOT_ALLOWED");
            result.put("message", "作廃済みの伝票は売鉄記録へ記入できません（伝票No." + slip.getSlipNo() + "）");
            return result;
        }
        if (slip.getSaleConfirmedAt() != null) {
            result.put("status", "ALREADY_CONFIRMED");
            result.put("message", "すでに売鉄記録へ記入されています（伝票No." + slip.getSlipNo() + "）");
            return result;
        }

        slip.setSaleConfirmedAt(LocalDateTime.now());
        updateSlipGuarded(slip);
        slipAuditService.logAction(slip, "SALE_CONFIRM", null, requestOperatorName());

        result.put("status", "CREATED");
        result.put("slipNo", slip.getSlipNo());
        result.put("version", slip.getVersion());
        return result;
    }

    /**
     * 出納帳に入ってしまった 1 枚を「売り」として扱い直す（2026-08-22・ADMIN）。
     *
     * <h2>なぜ 1 本の端点なのか</h2>
     * <p>人がやるべきことは 3 手ある —— ①出納帳から外す ②区分を売りへ訂正する
     * ③売鉄記録へ計上する。前端から 3 回叩く形にすると、途中で失敗したときに
     * <b>「出納帳からは消えたが、売掛金にも売鉄記録にも居ない」伝票</b>が残る。
     * クラスレベル {@code @Transactional} の中に閉じて、失敗したら 3 手とも巻き戻す。</p>
     *
     * <p>③が要るのは {@code ShipmentMapper.NOT_FROM_DRAFT_SLIP} が
     * {@code sale_confirmed_at IS NULL} の伝票由来の出荷を売掛金の母数から外すため。
     * {@link #correctSlipType} はこの列を触らないので、②だけでは<b>売掛金に永久に現れない</b>。</p>
     *
     * <h2>版数を {@link #correctSlipType} へ渡してはいけない（実測で判明した罠）</h2>
     * <p>{@code cancelLedgerBySlipId} → {@code revertSlipToPrintedClearingLedgerConfirmedAt} は
     * {@code LambdaUpdateWrapper} で DB の {@code version} を +1 するが、
     * <b>呼び出し側が持っている Slip オブジェクトには反映しない</b>。
     * ここで受け取った版数をそのまま②へ渡すと、<b>毎回必ず 409</b> になる。
     * 照合はこの関数の入口で 1 回だけ行い、以降は null を渡す。</p>
     *
     * <h2>既に SALE の行（VBA 反転の残骸）でもそのまま通る</h2>
     * <p>②は {@code requested.equals(oldSlipType)} で何も書かずに返り、
     * ③は V48 が回填済みなら {@code ALREADY_CONFIRMED} を返す。つまりこの 1 本で
     * {@code SALE_IN_LEDGER} と {@code SALES_PARTNER_AS_PURCHASE} の両方を片付けられる。</p>
     *
     * <p>⚠️ 支払方法が月結・振込の伝票は②が 409 で止める（「後払いの約束」を黙って
     * 消さないための既存の規則）。前端はその文言をそのまま出す — ここで支払方法を
     * 書き換えて通してはいけない。</p>
     *
     * <p>{@code reconcileDerivedForSlipType} が作る出荷・在庫は同じ接続の savepoint（{@code NESTED}）。
     * ③が版数衝突で落ちて外側が巻き戻れば、それらも一緒に巻き戻る（2026-09-25 までは
     * {@code REQUIRES_NEW} で、外側が巻き戻っても残る残存リスクがあった）。</p>
     *
     * @param version 画面が持っている版数。null なら照合を省く
     * @return {@code {payableWarning, saleRecord, saleRecordMessage, slipNo, version}}
     */
    public Map<String, Object> reclassifyLedgeredSlipAsSale(Long id, Integer version, String operator) {
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);

        // 版数の照合はここで 1 回だけ（上の Javadoc 参照）。まだ 1 行も書いていないので、
        // 投げれば状態は無傷。
        if (version != null && !version.equals(slip.getVersion())) {
            throw new SlipConflictException(CONFLICT_MSG);
        }
        if (!cashManagementService.isSlipConfirmed(id)) {
            throw new IllegalStateException(
                    "この伝票は出納帳に記録されていません（伝票No." + slip.getSlipNo() + "）。"
                            + "取引履歴から取引区分を訂正してください。");
        }
        slip = guardOutstandingOrderTransition(slip, slip.getTransactionDate().toLocalDate(), fresh ->
                new OutstandingOrderProjection(fresh.getTransactionDate().toLocalDate(), "SALE",
                        fresh.getPaymentMethod(), fresh.getStatus(), fresh.getTotalAmount()));

        // ②が「既にその区分」で早期 return するかどうか。取消より前に読んでおく
        boolean alreadySale = "SALE".equals(slip.getSlipType());

        Map<String, Object> result = new java.util.LinkedHashMap<>();

        // ① 出納帳から外す（在庫入庫の反冲・買掛金の取消・status を PRINTED へ・監査まで一括）
        result.put("payableWarning", cashManagementService.cancelLedgerBySlipId(id));

        // ② 区分を売りへ。version は渡さない（上の Javadoc の罠）
        correctSlipType(id, "SALE", null, operator);

        // ②' 既に売りだった残骸のために、派生データを付け直す。
        //
        // {@link #correctSlipType} は requested == oldSlipType のとき<b>1 行も書かずに返る</b>ので、
        // その中の reconcileDerivedForSlipType も走らない。ところが VBA 反転の残骸は
        // 「伝票は売りなのに出荷も売掛金も持っていない」形（仕入として作られ、出納帳へ入り、
        // あとから区分だけ反転させられた）。ここを飛ばすと、出納帳から外した瞬間に
        // <b>どの帳簿にも居ない伝票</b>になる。
        //
        // refresh 系は無ければ作る・消込済みなら保持するので、二重に呼んでも安全。
        if (alreadySale) {
            Slip fresh = slipMapper.selectById(id);
            if (fresh != null) {
                loadItems(fresh);
                reconcileDerivedForSlipType(fresh, id, "PURCHASE", "SALE", "出納帳からの訂正");
            }
        }

        // ③ 売鉄記録・売掛金へ計上する
        // ③' 売掛金の出荷が<b>本当に出来たか</b>を、行の実在で確かめる。
        //
        // ⚠️ {@link #reconcileDerivedForSlipType} は 4 つの catch すべてを log.warn で握り潰す。
        //    画面の更新経路ではそれが正しい（出荷が作れなくても伝票の保存は通したい）。
        //    だが<b>この修復経路では致命的</b> —— 握り潰したまま先へ進むと、
        //    出納帳の行は消えたのに売掛金には居ない、つまり
        //    「どの帳簿にも居ない伝票」が<b>不可逆に</b>出来上がる。
        //    しかも呼び出し側には成功が返るので、誰も気づけない。
        //
        // 判定は「例外が飛ばなかったこと」ではなく<b>行が実在すること</b>で行う
        //（CLAUDE.md:「書き換えられない事実で判定し直す」）。
        //    ここで投げれば外側の @Transactional が出納帳の削除ごと巻き戻すので、
        //    利用者から見た状態は「押す前」に戻る。
        //
        // ⚠️ 作廃済み(status='voided')の派生出荷が既に在る伝票はここを通ってしまう
        //    （findDerivedBySlipId は作廃済みも返す）。それは部分ユニーク索引が
        //    作り直しを拒む既知の手動対応案件で、TaxReportService の補完も同じ扱い。
        // ⚠️ findDerivedBySlipId を直接呼んではいけない —— MyBatis の一次キャッシュは
        //    SqlSession 単位で、correctSlipType が早期 return より前に通る
        //    assertSlipVoidableForReceivable が「まだ出荷が無い時点の null」を焼き付ける。
        //    その後に出荷が作られても、この session は null を返し続け、
        //    <b>実際には在る行を「無い」と誤判定して訂正ごと巻き戻す</b>（実測で踏んだ）。
        //    existsDerivedBySlipIdFresh は同じ接続でキャッシュを通さずに読む（別接続では
        //    savepoint の中の未コミット出荷が見えないので、REQUIRES_NEW で読み直してもいけない）。
        if (!shipmentService.existsDerivedBySlipIdFresh(id)) {
            throw new IllegalStateException(
                    "売掛金の出荷を作成できなかったため、訂正を取り消しました（伝票No."
                            + slip.getSlipNo() + "）。出納帳の記録はそのまま残っています。");
        }

        Map<String, Object> sale = confirmSaleRecord(id);
        result.put("saleRecord", sale.get("status"));
        if (sale.get("message") != null) {
            result.put("saleRecordMessage", sale.get("message"));
        }

        Slip latest = slipMapper.selectById(id);
        result.put("slipNo", latest != null ? latest.getSlipNo() : slip.getSlipNo());
        result.put("version", latest != null ? latest.getVersion() : slip.getVersion());
        log.info("出納帳から売りへ訂正: slipNo={} operator={}", result.get("slipNo"), operator);
        return result;
    }

    /**
     * 計上を取り消す（売鉄記録・売掛金の母数から外す）。
     *
     * <p>⚠️ <b>入金・請求書があるものは止める。</b> 判定は作廃と同じ門
     * （{@code ShipmentService.assertSlipVoidableForReceivable}）を通す — 「売掛金から
     * 消えてよいか」という問いは作廃とまったく同じで、別に書くと片方だけ緩くなる。</p>
     *
     * <p>⚠️ <b>NULL は {@code updateById} では書けない。</b> MyBatis Plus の既定
     * （{@code FieldStrategy.NOT_NULL}）が null を SET 句から落とすため、
     * {@code slip.setSaleConfirmedAt(null); updateById(slip);} は<b>黙って何もしない</b>。
     * 本番実測 2026-08-18: 同じ書き方の記帳取消のせいで、status が LEDGER_CONFIRMED
     * でないのに {@code ledger_confirmed_at} が残っている伝票がミラーに 42 件あった。
     * あちらは status が主判定なので実害が薄いが、<b>こちらはこの列そのものが判定材料</b>
     * なので、取消が黙って効かない＝売上から外れないという事故になる。
     * だから {@link LambdaUpdateWrapper} で列を明示する。</p>
     */
    public Map<String, Object> cancelSaleRecord(Long id) {
        Map<String, Object> result = new HashMap<>();
        Slip slip = slipMapper.selectById(id);
        if (slip == null) {
            result.put("status", "NOT_FOUND");
            result.put("message", "伝票 " + id + " が見つかりません");
            return result;
        }
        if (slip.getSaleConfirmedAt() == null) {
            result.put("status", "NOT_CONFIRMED");
            result.put("message", "この伝票はまだ売鉄記録へ記入されていません（伝票No." + slip.getSlipNo() + "）");
            return result;
        }

        // 入金消込済み・請求書発行済みなら例外（HTTP 409）。作廃と同じ門。
        shipmentService.assertSlipVoidableForReceivable(slip);

        LambdaUpdateWrapper<Slip> uw = new LambdaUpdateWrapper<Slip>()
                .eq(Slip::getId, slip.getId())
                .set(Slip::getSaleConfirmedAt, null);
        if (slip.getVersion() != null) {
            uw.eq(Slip::getVersion, slip.getVersion())
              .set(Slip::getVersion, slip.getVersion() + 1);
        }
        if (slipMapper.update(null, uw) == 0) {
            throw new SlipConflictException(CONFLICT_MSG);
        }
        slipAuditService.logAction(slip, "CANCEL_SALE_CONFIRM", null, requestOperatorName());

        result.put("status", "CANCELLED");
        result.put("slipNo", slip.getSlipNo());
        return result;
    }

    // ========== 打印数据 ==========

    @Transactional(readOnly = true)
    /**
     * 後日払いを払った時刻（払っていなければ null）。補印のとき、保存しておいた紙の控えに
     * 「支払済 M/D」を今の状態で差し込むために使う（控え自体は書き換えない）。
     */
    public java.time.LocalDateTime payLaterPaidAtOrNull(Long slipId) {
        if (slipId == null) return null;
        com.scrapmetalrecycling.entity.PurchasePayable pp = purchasePayableMapper.findBySlipId(slipId);
        return pp != null && "PAID".equals(pp.getStatus()) ? pp.getPaidAt() : null;
    }

    /** 紙の宛名に刷る屋号（空白は無し扱い・個人名義なら刷らない・販売伝票は持たない）。V192 */
    static String tradeNameChoice(String slipType, CreateSlipRequest request) {
        if ("SALE".equals(slipType)) return null;
        String trade = request.getPrintedTradeName() == null ? null : request.getPrintedTradeName().strip();
        if (trade == null || trade.isEmpty()) return null;
        if (InvoiceRegistrationNormalizer.SUPPRESSED_PERSONAL.equals(suppressionChoice(request))) return null;
        return trade;
    }

    /** この伝票に登録番号を刷らない理由（PERSONAL / CUSTOMER_DENIED・空白は無し）。値の検査は DTO の @Pattern。 */
    static String suppressionChoice(CreateSlipRequest request) {
        String v = request.getInvoiceNumberSuppressed();
        return v == null || v.isBlank() ? null : v.strip();
    }

    /**
     * 保存する「番号を刷らない理由」。PC の選択（個人名義）が先。無ければ、結び付いた受付で客が iPad で
     * 「番号が違います」と答えていれば CUSTOMER_DENIED（保存し直しても受付の答えから決め直すので消えない）。
     */
    static String suppressionFor(CreateSlipRequest request, boolean customerDenied) {
        String chosen = suppressionChoice(request);
        if (InvoiceRegistrationNormalizer.SUPPRESSED_PERSONAL.equals(chosen)) return chosen;
        return customerDenied ? InvoiceRegistrationNormalizer.SUPPRESSED_CUSTOMER_DENIED : chosen;
    }

    /**
     * 開単が送ってきた屋号が档案の今の屋号と違うか。止めはしない（档案を後から直した古い伝票の保存し直し・
     * 再印刷を拦ってはいけない・A #1257 意見②）ので、呼び手は記録だけ残す。屋号なし・顧客未決は見ない。
     */
    static boolean tradeNameDiffersFromMaster(String chosen, Customer customer) {
        if (chosen == null || customer == null) return false;
        String master = customer.getTradeName() == null ? "" : customer.getTradeName().strip();
        return !chosen.equals(master);
    }

    /** 紙の宛名: 屋号の写しがあれば屋号、無ければ伝票の顧客名（本人）。販売伝票は屋号を見ない。印刷・快照の比較が同じ答えを使う */
    static String printedCustomerName(Slip slip) {
        if ("SALE".equals(slip.getSlipType())) return slip.getCustomerName();
        String trade = slip.getPrintedTradeName();
        return trade != null && !trade.isBlank() ? trade : slip.getCustomerName();
    }

    public SlipPrintDTO getPrintData(Long id) {
        Slip slip = slipMapper.selectById(id);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + id);
        loadItems(slip);

        // 税抜金額 = 合計 - 消費税
        BigDecimal total = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;
        BigDecimal tax = slip.getTaxAmount() != null ? slip.getTaxAmount() : BigDecimal.ZERO;
        BigDecimal totalAmountBeforeTax = total.subtract(tax);

        // 顧客のインボイス登録番号（T2, 2026-09-03 大王裁定）: 仕入伝票の宛名にだけ添える。
        // 読むのは顧客マスタの今の値 —— 伝票の控え(customerName)に番号が紛れていても見ない。
        // 保存可能な形(T+半角13桁)でなければ載せない(税務書類に検証前の文字列を刷らないため)。
        // 🔴 国税庁で登録が無いと確かめた番号（VERIFIED_NOT_FOUND）も載せない —— 国税庁に無い番号を
        //    税の書類に刷らない（大王 2026-10-23）。既に刷った控えは SlipPrintService が読むだけで書き換えない。
        String customerInvoiceRegistration = null;
        if (!SlipPrintLabels.isSale(slip.getSlipType())) {
            Customer c = loadCustomerOrNull(slip.getCustomerId());
            if (c != null) {
                // 個人事業主（明示の区分）は国税庁に無くても刷る（裁定 158〔仮番〕）。
                // この伝票だけ個人名義・客が番号違いと言った伝票は刷らない（V192〔仮番〕・D 草稿 v2）
                customerInvoiceRegistration = InvoiceRegistrationNormalizer.printableForSlip(
                        c.getInvoiceRegistration(), c.getInvoiceRegistrationStatus(), c.getCustomerKind(),
                        slip.getInvoiceNumberSuppressed());
            }
        }

        // 客が iPad に書いた署名（V94・裁定 11: 最上段の「ごサイン」枠へ刷る）。
        // ⚠️ 無くても紙は出す —— 客が居ない自主発行（新裁定 13）は署名欄が空のまま手書き
        byte[] signaturePng = counterSignatures.signatureForSlip(slip.getId()).orElse(null);

        // 続き伝票（V124）: 束が 2 枚以上のときだけ「n/N」「続き No.」を刷る
        java.util.Optional<SlipContinuationService.Sheet> sheet = continuations.sheetOf(slip.getId());

        // 後日払い（大王 2026-09-27）: 紙に「未払　お支払予定日」／払った後は「支払済 M/D」
        java.time.LocalDate payLaterDue = null;
        java.time.LocalDateTime payLaterPaid = null;
        if (com.scrapmetalrecycling.util.PayLaterRule.isPayLater(slip.getPaymentMethod())) {
            com.scrapmetalrecycling.entity.PurchasePayable pp = purchasePayableMapper.findBySlipId(slip.getId());
            if (pp != null && !"CANCELLED".equals(pp.getStatus())) {
                payLaterDue = pp.getDueDate();
                payLaterPaid = "PAID".equals(pp.getStatus()) ? pp.getPaidAt() : null;
            }
        }

        return SlipPrintDTO.builder()
                .payLaterDueDate(payLaterDue)
                .payLaterPaidAt(payLaterPaid)
                .isTest(slip.getIsTest())
                .signaturePng(signaturePng)
                .sheetNo(sheet.map(SlipContinuationService.Sheet::sheetNo).orElse(null))
                .sheetCount(sheet.map(SlipContinuationService.Sheet::sheetCount).orElse(null))
                .continuationOfSlipNo(sheet.map(SlipContinuationService.Sheet::continuationOfSlipNo).orElse(null))
                .groupTotalAmount(sheet.filter(SlipContinuationService.Sheet::isLast)
                        .map(SlipContinuationService.Sheet::groupTotal).orElse(null))
                // 裁定〔仮番・印紙注記〕: 現金の仕入で束合計が 5 万以上なら本票に印紙代の注記（束のどの枚にも）。
                // 束＝続き伝票 or 拆単（split_group_key）—— 出納の印紙差引（SlipBundleSql）と同じ 2 種
                .stampNoticeOnCustomerCopy(!SlipPrintLabels.isSale(slip.getSlipType())
                        && "CASH".equals(slip.getPaymentMethod())
                        && com.scrapmetalrecycling.util.StampDutyRule.required(sheet
                                .map(SlipContinuationService.Sheet::groupTotal)
                                .or(() -> continuations.splitBundleOf(slip.getId())
                                        .map(SlipContinuationService.SplitBundle::groupTotal))
                                .orElse(slip.getTotalAmount() == null ? BigDecimal.ZERO : slip.getTotalAmount()))
                        ? Boolean.TRUE : null)
                .contactName(isCorporateSlip(slip)
                        ? counterSessions.contactForSlip(slip.getId()).map(CounterSessionService.SlipContact::name).orElse(null)
                        : null)
                .slipNo(slip.getSlipNo())
                .slipType(slip.getSlipType())
                .transactionDate(slip.getTransactionDate())
                // 屋号の伝票は紙の宛名だけ屋号（customerName は本人の名前のまま・V192〔仮番〕）
                .customerName(printedCustomerName(slip))
                .transactionAddress(slip.getTransactionAddress())
                .customerInvoiceRegistration(customerInvoiceRegistration)
                // 裁定 74: これから刷る番号付きの紙は番号を省かず客名を縮める。番号の無い紙は null（控えの JSON を変えない）
                .keepRegistrationByShrinkingName(customerInvoiceRegistration != null ? Boolean.TRUE : null)
                .plateNo(slip.getPlateNo())
                .region(slip.getRegion())
                .operatorName(slip.getOperatorName())
                // 🔴 <b>伝票の控えそのまま</b>。差し引きの説明文は紙を刷るときに後ろへ足すので、
                //    ここでも DB でも remarks は操作員が打った文字だけ（裁定 60-2 / 45-3）
                .remarks(slip.getRemarks())
                // 情報未提供の差し引き（扣税）。0 のときは紙に 1 文字も出ない
                .deductionAmount(slip.getDeductionAmount() == null
                        ? null : BigDecimal.valueOf(slip.getDeductionAmount()))
                .transitionalRate(slip.getTransitionalRate())
                .items(slip.getItems().stream()
                        .map(item -> SlipPrintDTO.SlipItemPrintDTO.builder()
                                .unit(item.getUnit())
                                .lineNo(item.getLineNo())
                                .productName(item.getProductName())
                                .grossWeight(item.getGrossWeight())
                                .emptyWeight(item.getEmptyWeight())
                                .dustRate(item.getDustRate())
                                .dustDeduction(item.getDustDeduction())
                                .weightDeduction(item.getWeightDeduction())
                                .netWeight(item.getNetWeight())
                                .unitPrice(item.getUnitPrice())
                                .priceTaxMode(PriceTaxMode.normalize(item.getPriceTaxMode()))
                                .amount(item.getAmount())
                                .build())
                        .collect(Collectors.toList()))
                .totalNetWeight(slip.getTotalNetWeight())
                .totalAmountBeforeTax(totalAmountBeforeTax)
                .taxRate(slip.getTaxRate())
                .taxAmount(slip.getTaxAmount())
                .totalAmount(slip.getTotalAmount())
                .build();
    }

    // ========== 重复检查 ==========

    @Transactional(readOnly = true)
    public boolean checkDuplicate(String customerName, BigDecimal amount) {
        LocalDate today = LocalDate.now();
        LocalDateTime dayStart = today.atStartOfDay();
        LocalDateTime dayEnd = today.atTime(LocalTime.MAX);

        List<Slip> candidates = slipMapper.findDuplicateCandidates(
                customerName, dayStart, dayEnd, amount);
        return !candidates.isEmpty();
    }

    private Slip findBySlipNo(Integer slipNo) {
        if (slipNo == null) return null;
        LambdaQueryWrapper<Slip> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(Slip::getSlipNo, slipNo);
        return slipMapper.selectOne(wrapper);
    }

    private SlipDTO updateExistingFromVba(Slip slip, CreateSlipRequest request) {
        // 作廃伝票の蘇生を止める。この関数は :2423 で状態を無条件に上書きするので、
        // VOID の伝票が PRINTED として生き返り、cancel_reason / cancelled_by / cancelled_at を
        // 残したままの矛盾した行になる。しかも蘇生後は「正真正銘の PRINTED」なので、
        // 紙(assertPrintable)・通知(isVoided)・記帳(VOID_NOT_ALLOWED)のガードが全部素通りする
        // ＝ この1穴で作廃の防護が全部開く。
        //
        // 記帳済み(LEDGER_CONFIRMED)を例外で止めない設計（:2379 の判断）とは事情が違う。
        // あちらは「日々の同期を殺さない」ための譲歩だが、作廃は人が意思を持って消したもので、
        // 同期が黙って戻してよいものではない。:113 の状態機契約も「VOID → 復元(restore)のみ」
        // と既に宣言している — これは契約の追加ではなく、実装が守っていなかった箇所の是正。
        //
        // 例外は syncFromVba(:803) が捕らえて status=ERROR + vba_sync_logs に残すので、
        // バッチ全体は止まらない（7行上限違反 :760 と同じ振る舞い）。
        if ("VOID".equals(slip.getStatus())) {
            throw new IllegalStateException(String.format(
                    "伝票No.%d は作廃済みです。VBA同期では蘇生させません。先に復元してください。",
                    slip.getSlipNo()));
        }

        slip = guardVbaOutstandingUpdate(slip, request);

        VbaCustomerLookup vbaLookup = request.getCustomerId() == null
                ? resolveVbaCustomer(request) : VbaCustomerLookup.NONE;
        Customer vbaCustomer = vbaLookup.found();
        // 旧識別子が複数を指す再送は、既に掛かっている顧客を null で潰さない（推測もしない）
        Long customerId = vbaCustomer != null ? vbaCustomer.getId()
                : (vbaLookup.ambiguous() ? slip.getCustomerId() : request.getCustomerId());
        LocalDateTime trxDate = resolveVbaTransactionDate(request);
        // 記帳済みかを上書き前に退避する。画面経路(update)は記帳済み伝票の編集を例外で
        // 拒否するが、VBA は人が反応できないので同じ手は使えない — 止めると日々の同期が
        // 丸ごと死ぬ。代わりに「記帳済みの取り消しだけはさせない」を守る。
        // ここを PRINTED へ降格させると検査6が未記帳として数え、人が「記帳」を押した瞬間に
        // 同じ伝票へ2本目の出納帳エントリが入り、現金が二重に引かれる（静かで不可逆）。
        boolean wasLedgerConfirmed = "LEDGER_CONFIRMED".equals(slip.getStatus());
        BigDecimal oldTotalAmount = slip.getTotalAmount();
        LocalDateTime oldTransactionDate = slip.getTransactionDate();
        // 税方式の判断(V25)で「更新前の種別」が要る。slip.setSlipType() より前に退避しておく
        String oldSlipType = "SALE".equals(slip.getSlipType()) ? "SALE" : "PURCHASE";
        // 伝票種別（M1）: 明示値 > 既存の種別 > 顧客マスタの売り先フラグ > PURCHASE。
        // VBA は売買を知らないので、既に SALE と確定している伝票を無指定の再送で
        // 仕入へ反転させない（誤差が金額の 2 倍になる方向の事故を作らない）。
        // 既存が仕入のときだけ、顧客フラグで拾い直す余地を残す。
        String slipType = normalizeAndValidateSlipType(request.getSlipType());
        if (slipType == null) {
            slipType = "SALE".equals(slip.getSlipType()) ? "SALE" : resolveSlipType(null, customerId);
        }

        // 🔴 記入済みの伝票は区分を凍結する（2026-08-22）。
        //
        // 出納帳の売りガードは「記帳するその瞬間」にしか働かないのに、ガードが見ている
        // slips.slip_type は<b>この行が後から書き換えていた</b>。V19（2026-08-02）で
        // 富山繫・北村金属などに売り先フラグを立てたあと、既に記帳済みの伝票が Excel の
        // 再 push で SALE へ反転し、cash_ledger_entries の行だけが残った
        // ——「売りが出納帳に並んでいる」という本番の姿はこれ。
        // CLAUDE.md「作廃(VOID)伝票の防護」が名指ししている型と同じ:
        //   ガードは正しく書かれていたが、ガードが見ている値のほうを先に変えられた。
        //
        // 直下（:3060〜）が既に宣言しているとおり「記帳は『その日の現金が動いた』という
        // 確定した事実で、締めた日の記録を同期処理が黙って書き換えてよいものではない」。
        // 区分の反転はその書き換えそのもの（金額を 2 倍動かす方向で）なので、同じ扱いにする。
        //
        // ⚠️ 反転させて出納帳を自動で外す、にはしない。反転の根拠は Excel の申告ではなく
        //    is_sales_partner からの<b>推定</b>で、新しい情報が何も無い。しかも自動取消は
        //    在庫入庫の反冲と買掛金の取消まで伴い、支払済みの買掛金は
        //    cancelPayableForSlip が設計として取り消さない —— 無人のバッチでそれをやると
        //    「払った金の相手先が売上へ移り、支払だけが宙に浮く」。
        //    人が出納帳の「要確認」から 1 手で直せる（POST /slips/{id}/reclassify-as-sale）。
        //
        // 判定は「記入済みか」と「反転するか」という事実だけで書く。VBA は今のところ
        // slipType を送ってこないが、送ってきても同じく凍結する —— 「同期経路は
        // 記入済み伝票の区分を動かさない」のほうが規則として腐らない。
        boolean saleFlipBlocked =
                wasLedgerConfirmed && "SALE".equals(slipType) && !"SALE".equals(oldSlipType);
        if (saleFlipBlocked) {
            slipType = oldSlipType;
        }

        Map<Integer, SlipItem> originalItemsByLine = slipItemMapper.selectList(
                        new LambdaQueryWrapper<SlipItem>()
                                .eq(SlipItem::getSlipId, slip.getId())
                                .orderByAsc(SlipItem::getLineNo))
                .stream().collect(Collectors.toMap(SlipItem::getLineNo, Function.identity(), (a, b) -> a));
        List<SlipItem> items = buildItemsFromVbaRequest(request, slipType, originalItemsByLine);
        BigDecimal totalNetWeight = BigDecimal.ZERO;
        BigDecimal totalAmount = BigDecimal.ZERO;
        for (SlipItem item : items) {
            if (item.getNetWeight() != null) totalNetWeight = totalNetWeight.add(item.getNetWeight());
            if (item.getAmount() != null) totalAmount = totalAmount.add(item.getAmount());
        }

        slip.setTransactionDate(trxDate);
        slip.setCustomerId(customerId);
        // 控えの顧客名も登録番号を外す — createFromVba(:1330) と揃える。ここが外さないと、
        // 再pushのたびに番号つきの名前が控えへ書き戻り、V37 が掃除した「取引先ランキングが
        // 番号あり/なしで割れる」状態へ戻る
        slip.setCustomerName(JapaneseNameNormalizer.stripInvoiceRegistration(
                JapaneseNameNormalizer.normalize(request.getCustomerName())));
        // 区分の控え（V42）: 取れたときだけ書く。VBA の再送で顧客が引けなかった場合に
        // 既にある控えを null で潰さない
        String vbaCategorySnapshot = resolveCustomerCategorySnapshotById(customerId);
        if (vbaCategorySnapshot != null) {
            slip.setCustomerCategory(vbaCategorySnapshot);
        }
        slip.setPlateNo(request.getPlateNo());
        slip.setRegion(request.getRegion());
        slip.setPlateRegion(request.getPlateRegion());
        slip.setPlateClass(request.getPlateClass());
        slip.setPlateKana(request.getPlateKana());
        slip.setOperatorName(request.getOperatorName());
        slip.setRemarks(request.getRemarks());
        slip.setSlipType(slipType);
        // 支払方法: VBAからの明示指定時のみ更新（無指定は既存値を維持）
        String vbaUpdateMethod = normalizeAndValidatePaymentMethod(request.getPaymentMethod());
        if (vbaUpdateMethod != null) {
            slip.setPaymentMethod(vbaUpdateMethod);
        }
        // 記帳済みなら記帳済みのまま。未記帳だったものだけ従来どおり PRINTED にする
        slip.setStatus(wasLedgerConfirmed ? "LEDGER_CONFIRMED" : "PRINTED");
        slip.setPrintedAt(trxDate);
        if (slip.getInfoProvisionStatus() == null) {
            slip.setInfoProvisionStatus(SlipDeductionDecision.EXCEL);   // 裁定 18
        }
        slip.setTotalNetWeight(totalNetWeight);
        // 合計・消費税・税率(V25)。画面更新(update)と同じ口径 —
        // VBA の再送で旧伝票(tax_rate NULL)の税方式が黙って変わらないようにする
        applyUpdatedTotals(slip, oldSlipType, slipType, customerId, totalAmount, request.getTaxRate(), false);
        updateSlipGuarded(slip);

        // 記帳済みの伝票を Excel が書き換えてきた場合、出納帳エントリは古い金額・日付のまま残る。
        // ここで自動的に出納帳を書き換えることはしない —— 記帳は「その日の現金が動いた」という
        // 確定した事実で、締めた日の記録を同期処理が黙って書き換えてよいものではない。
        // 代わりに食い違いを必ず可視化し、人が出納帳を取り消して記帳し直せるようにする。
        if (wasLedgerConfirmed) {
            boolean amountChanged = oldTotalAmount == null
                    ? slip.getTotalAmount() != null
                    : slip.getTotalAmount() == null || oldTotalAmount.compareTo(slip.getTotalAmount()) != 0;
            boolean dateChanged = oldTransactionDate == null
                    ? trxDate != null
                    : !oldTransactionDate.toLocalDate().equals(trxDate.toLocalDate());
            if (amountChanged || dateChanged) {
                log.warn("VBA同期: 記帳済み伝票 No.{} が書き換えられました。出納帳は旧値のままです "
                                + "— 金額 {} → {} / 取引日 {} → {}。"
                                + "出納帳の記録を取り消して記帳し直すまで、伝票と出納帳が食い違います。",
                        slip.getSlipNo(), oldTotalAmount, slip.getTotalAmount(),
                        oldTransactionDate, trxDate);
                slipAuditService.logAction(slip, "VBA_UPDATE_AFTER_LEDGER", null,
                        request.getOperatorName());
            }
        }

        // 区分の反転を止めたことを残す。⚠️ これは再送のたびに出る —— 食い違いは人が直すまで
        // 消えないので、それでよい（VBA_UPDATE_AFTER_LEDGER は「変わったとき」だけだが、
        // こちらは「ずっとおかしい」を毎回記録する）。slip_audit_log.action は V43 以降
        // VARCHAR(40) なので 21 文字は入る（V43 以前ならこの行は静かに消えていた）。
        if (saleFlipBlocked) {
            log.warn("VBA同期: 記入済み伝票 No.{} を売りへ反転させませんでした（顧客「{}」は売り先）。"
                            + "出納帳の行が残るため、同期では区分を変えません。"
                            + "売りが正しければ出納帳の「要確認」から訂正してください。",
                    slip.getSlipNo(), slip.getCustomerName());
            slipAuditService.logAction(slip, "VBA_SALE_FLIP_BLOCKED", null, request.getOperatorName());
        }

        slipItemMapper.delete(new LambdaQueryWrapper<SlipItem>().eq(SlipItem::getSlipId, slip.getId()));
        for (SlipItem item : items) {
            item.setSlipId(slip.getId());
            slipItemMapper.insert(item);
        }
        slip.setItems(items);

        // 記入済みでない伝票で区分が実際に変わったときは、派生データを付け直す。
        // ここが無いと、仕入→売りへ反転した伝票に出荷も売掛金も生えないまま
        // 「売鉄記録にも売掛金にも現れない売り伝票」ができる（画面経路 update / 区分訂正は
        // 既にこれを呼んでいる。VBA だけが呼んでいなかった）。
        //
        // ⚠️ <b>必ず明細の書き換えより後に置くこと。</b> 出荷・在庫は明細から作られるので、
        // 先に呼ぶと「1つ前の再送の明細」で売掛金が立つ（金額も品目も古いまま）。
        // ここまで来れば slip.items は今回の明細なので loadItems も要らない。
        if (!wasLedgerConfirmed && !slipType.equals(oldSlipType)) {
            reconcileDerivedForSlipType(slip, slip.getId(), oldSlipType, slipType, "VBA同期");
        }

        slipAuditService.logAction(slip, "VBA_UPDATE", null, request.getOperatorName());

        // 法定台帳（便4）: 明細が揃ったこの時点で 1 行を置く。
        // 🔴 印刷点ではなく保存点に挂ける —— Excel 経路は毎日 50〜90 件あるが
        //    Web の印刷を 1 度も通らない（裁定 18）。印刷点だと台帳が数十件しか載らず、
        //    しかも画面は全部緑のままになる。
        upsertLegalLedgerInSavepoint(slip, SlipLegalLedgerService.Origin.EXCEL, "Excel 同期");
        return toDTO(slip);
    }

    private List<SlipItem> buildItemsFromVbaRequest(CreateSlipRequest request, String slipType,
                                                     Map<Integer, SlipItem> originalItemsByLine) {
        List<SlipItem> items = new java.util.ArrayList<>();
        if (request.getItems() == null) return items;

        for (int i = 0; i < request.getItems().size(); i++) {
            CreateSlipRequest.CreateSlipItemRequest itemReq = request.getItems().get(i);
            Long resolvedProductId = ensureProductExists(itemReq, request.getSlipNo(), slipType);
            itemReq.setProductId(resolvedProductId);

            SlipItem item;
            if (itemReq.getNetWeight() != null && itemReq.getAmount() != null) {
                item = buildItemFromVba(i + 1, itemReq);
            } else {
                item = calculateAndBuildItem(i + 1, itemReq, slipType);
            }
            applyTaxMaterialSnapshot(item, itemReq, originalItemsByLine.get(i + 1),
                    request.getOperatorName());
            items.add(item);
        }
        return items;
    }

    /**
     * 販売の混在税区分を、保存・更新・預検で同じ伝票単位に集計する。
     * 実装は {@link SlipLineCalculator#totalsOf}（2026-10-05 搬出）。ここは {@code SlipItem} を写すだけ。
     */
    private static SlipTaxCalculator.Totals computeItemTotals(String type, BigDecimal sum,
            List<SlipItem> items, BigDecimal rate, boolean web) {
        List<SlipLineCalculator.TaxLine> lines = items == null ? null : items.stream()
                .map(item -> new SlipLineCalculator.TaxLine(item.getAmount(), item.getPriceTaxMode())).toList();
        return SlipLineCalculator.totalsOf(type, sum, lines, rate, web);
    }

    private BigDecimal previewRequestTotal(CreateSlipRequest request, String slipType,
                                           BigDecimal taxRate, boolean webRounding) {
        BigDecimal itemTotal = BigDecimal.ZERO;
        List<SlipItem> previewItems = new java.util.ArrayList<>();
        if (request.getItems() != null) {
            for (int i = 0; i < request.getItems().size(); i++) {
                CreateSlipRequest.CreateSlipItemRequest itemRequest = request.getItems().get(i);
                SlipItem item;
                if (!webRounding && itemRequest.getNetWeight() != null
                        && itemRequest.getAmount() != null) {
                    item = buildItemFromVba(i + 1, itemRequest);
                } else {
                    item = calculateAndBuildItem(i + 1, itemRequest, slipType, webRounding);
                }
                previewItems.add(item);
                if (item.getAmount() != null) itemTotal = itemTotal.add(item.getAmount());
            }
        }
        return computeItemTotals(slipType, itemTotal, previewItems, taxRate, webRounding).totalAmount();
    }

    private Slip guardVbaOutstandingUpdate(Slip locator, CreateSlipRequest request) {
        Customer existingCustomer = request.getCustomerId() == null
                ? findExistingVbaCustomer(request) : loadCustomerOrNull(request.getCustomerId());
        Long customerId = existingCustomer != null ? existingCustomer.getId() : request.getCustomerId();
        LocalDateTime transactionDate = resolveVbaTransactionDate(request);
        String oldType = "SALE".equals(locator.getSlipType()) ? "SALE" : "PURCHASE";
        String projectedType = normalizeAndValidateSlipType(request.getSlipType());
        if (projectedType == null) {
            projectedType = "SALE".equals(locator.getSlipType())
                    ? "SALE" : resolveSlipType(null, customerId);
        }
        if ("LEDGER_CONFIRMED".equals(locator.getStatus())
                && "SALE".equals(projectedType) && !"SALE".equals(oldType)) {
            projectedType = oldType;
        }
        String requestedMethod = normalizeAndValidatePaymentMethod(request.getPaymentMethod());
        String projectedMethod = requestedMethod != null ? requestedMethod : locator.getPaymentMethod();
        String projectedStatus = "LEDGER_CONFIRMED".equals(locator.getStatus())
                ? "LEDGER_CONFIRMED" : "PRINTED";
        BigDecimal taxRate = resolveTaxRate(projectedType, request.getTaxRate(),
                existingCustomer, customerId);
        BigDecimal total = previewRequestTotal(request, projectedType, taxRate, false);
        String finalProjectedType = projectedType;
        return guardOutstandingOrderTransition(locator, transactionDate.toLocalDate(), fresh ->
                new OutstandingOrderProjection(transactionDate.toLocalDate(), finalProjectedType,
                        projectedMethod, projectedStatus, total));
    }

    /**
     * VBA 顧客照合の結果。{@code found} と {@code ambiguousIds} が同時に埋まることはない。
     *
     * <p>{@link #ambiguous()} = 旧識別子が<b>現役の 2 人以上</b>を指した。その伝票は誰にも掛けず
     * 「客人未定」（customer_id 空）で残す（REQ 62-2: 推測して誰かに掛けない。昔の
     * {@code findVbaCustomerByName} は LIMIT 1 で無 ORDER BY だったので、同じ入力で今日は A・
     * 明日は B に掛かり、しかも痕跡が残らなかった）。</p>
     */
    private record VbaCustomerLookup(Customer found, List<Long> ambiguousIds) {
        static final VbaCustomerLookup NONE = new VbaCustomerLookup(null, List.of());
        boolean ambiguous() { return ambiguousIds != null && ambiguousIds.size() >= 2; }
    }

    /**
     * VBA 経路の顧客解決 — 四段で照合し、無ければ自動作成する。
     *
     * <p><b>新規と更新で 2 本持たないこと。</b> かつてこの処理は
     * {@code createFromVba} の中に同じものがもう 1 つ書かれており、
     * 全角照合の修正がこちら側にしか入らなかった。VBA が送るのは常に半角なので、
     * 直っていない方（＝新規伝票、つまり毎日の本流）だけが顧客を二重に作り続ける
     * ——という形で本番に出かかった。V32 の品目側では実際に 8 件生えている。
     *
     * @return 引けた／作った顧客、または多命中（{@link VbaCustomerLookup#ambiguous()}）。
     *         {@code customerId} 指定済み・名前空なら {@link VbaCustomerLookup#NONE}
     */
    private VbaCustomerLookup resolveVbaCustomer(CreateSlipRequest request) {
        VbaCustomerLookup lookup = lookupVbaCustomer(request);
        if (lookup.found() != null || lookup.ambiguous()) return lookup;
        if (request.getCustomerId() != null
                || request.getCustomerName() == null || request.getCustomerName().isEmpty()) {
            return VbaCustomerLookup.NONE;
        }

        String matchCustomerName = JapaneseNameNormalizer.matchKey(request.getCustomerName());
        String strippedName = JapaneseNameNormalizer.stripInvoiceRegistration(matchCustomerName);
        String plateNo = request.getPlateNo() != null ? request.getPlateNo() : "";

        // 自動作成は「掃除後の名前 + 専用列に番号」— V35 が既存行にやったことを、
        // 新しい行には生まれた時点でやっておく（番号つきの名前を新たに増やさない）
        Customer cust = Customer.builder()
                .name(strippedName)
                .invoiceRegistration(JapaneseNameNormalizer.extractInvoiceRegistration(matchCustomerName))
                .plateNo(plateNo)
                .region(request.getRegion())
                .plateRegion(request.getPlateRegion())
                .plateClass(request.getPlateClass())
                .plateKana(request.getPlateKana())
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .totalTransactions(0)
                .totalAmount(BigDecimal.ZERO)
                .build();
        if (cust.getName() != null) {
            cust.setPinyin(com.scrapmetalrecycling.util.PinyinUtil.toPinyin(cust.getName()));
            cust.setPinyinInitial(com.scrapmetalrecycling.util.PinyinUtil.toPinyinInitial(cust.getName()));
            // ⚠️ ふりがなも作る。ここは CustomerService.create() からの手写しで、
            //    <b>拼音だけ写してふりがなを写し漏れていた</b>。起動時の自動回収も
            //    migratePinyin しか無いため、VBA 同期で入った顧客は永久に読みが空のままだった
            //    （毎日 50〜90 件）。読めない漢字を捨てた不完全な読みは
            //    toReliableHiragana が null を返すので、その場合は空欄のまま残す。
            cust.setNameKana(com.scrapmetalrecycling.util.FuriganaUtil.toReliableHiragana(cust.getName()));
        }
        return new VbaCustomerLookup(insertVbaCustomerOrFollowMergeChain(cust), List.of());
    }

    /**
     * 自動作成の INSERT。唯一索引 {@code uk_customer_plate_full} に弾かれたら、同じ鍵を持つ行
     * （統合済みの幽霊行を含む）から {@code merged_into_customer_id} を辿って現役の統合先へ掛け直す。
     *
     * <p>2026-09-02 の事故: 統合済みの (旧名, 旧号) で Excel から伝票が来ると、三段は統合済みを
     * 除外して見つからず、作ろうとすると索引に弾かれ、伝票が理由も残さず消えた（本番 82 行の地雷）。
     * 主路は第四段（旧識別子の反査）で、ここは旧識別子表に行が無かったときの兜底。</p>
     *
     * <p>PostgreSQL は索引違反で事務全体を abort させ、以降の SELECT が全部
     * 「current transaction is aborted」で失敗する。だから INSERT の前に savepoint を切り、
     * 弾かれたらそこへ戻してから探し直す。事務の外（単体テスト）では savepoint を使わない。
     * 辿る先が無ければ元の例外をそのまま上げる — 黙って別人に掛けるほうが重い事故。</p>
     */
    private Customer insertVbaCustomerOrFollowMergeChain(Customer cust) {
        org.springframework.transaction.TransactionStatus tx = currentTransactionOrNull();
        Object savepoint = null;
        if (tx != null) {
            try {
                savepoint = tx.createSavepoint();
            } catch (org.springframework.transaction.TransactionException e) {
                log.debug("VBA同期: savepoint を作れないので兜底なしで進む: {}", e.getMessage());
            }
        }
        try {
            customerMapper.insert(cust);
            if (savepoint != null) tx.releaseSavepoint(savepoint);
            log.info("VBA同期: 新規顧客作成 name={} plateNo={} id={}",
                    cust.getName(), cust.getPlateNo(), cust.getId());
            return cust;
        } catch (org.springframework.dao.DuplicateKeyException e) {
            if (savepoint != null) tx.rollbackToSavepoint(savepoint);
            Customer survivor = findPlateKeySurvivor(cust);
            if (survivor == null) throw e;
            log.warn("VBA同期: 顧客の自動作成が唯一索引に弾かれたため統合先へ掛け直す name={} plateNo={} -> id={}",
                    cust.getName(), cust.getPlateNo(), survivor.getId());
            return survivor;
        }
    }

    private static org.springframework.transaction.TransactionStatus currentTransactionOrNull() {
        if (!org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()) {
            return null;
        }
        try {
            return org.springframework.transaction.interceptor.TransactionAspectSupport.currentTransactionStatus();
        } catch (org.springframework.transaction.NoTransactionException e) {
            return null;
        }
    }

    /** 索引と同じ 5 列の鍵で衝突相手を探し、統合の鎖を辿って現役の行を返す。無ければ null */
    private Customer findPlateKeySurvivor(Customer cust) {
        List<Customer> sameKey = customerMapper.findByPlateKey(cust.getPlateRegion(), cust.getPlateClass(),
                cust.getPlateKana(), cust.getPlateNo(), cust.getName(), -1L);
        if (sameKey == null) return null;
        for (Customer row : sameKey) {
            Customer live = followMergeChain(row);
            if (live != null) return live;
        }
        return null;
    }

    /** 統合の鎖（A→B→C）を最大 5 段辿って現役の行を返す。辿り切れなければ null */
    private Customer followMergeChain(Customer row) {
        Customer current = row;
        for (int hop = 0; current != null && hop < 5; hop++) {
            if (current.getMergedIntoCustomerId() == null) return current;
            current = customerMapper.selectById(current.getMergedIntoCustomerId());
        }
        return null;
    }

    /** VBA customer lookup without the compatibility path's auto-create side effect. */
    private Customer findExistingVbaCustomer(CreateSlipRequest request) {
        return lookupVbaCustomer(request).found();
    }

    /**
     * 四段の照合（自動作成の副作用なし）。
     * 三段 = 現名・現車号（原文／登録番号を外した名／広い掃除、{@link #findVbaCustomerByCurrentIdentity}）、
     * 四段 = 旧識別子（改名・換車・統合で主档から消えた名・号、{@code customer_former_identities}）。
     *
     * <p>Excel の顧客表は Web の主档に追随しない（{@code /customers/vba-pull} を呼ぶ VBA は無い）。
     * Web で車号を直した翌日も Excel は昨日の (名, 号) を送り続けるので、四段が無いと
     * 三段が外れた瞬間に同名の幽霊顧客が毎日 1 人ずつ生える。</p>
     */
    private VbaCustomerLookup lookupVbaCustomer(CreateSlipRequest request) {
        if (request.getCustomerId() != null
                || request.getCustomerName() == null || request.getCustomerName().isEmpty()) {
            return VbaCustomerLookup.NONE;
        }
        Customer current = findVbaCustomerByCurrentIdentity(request);
        if (current != null) return new VbaCustomerLookup(current, List.of());

        String matchCustomerName = JapaneseNameNormalizer.matchKey(request.getCustomerName());
        String plateNo = request.getPlateNo() != null ? request.getPlateNo() : "";
        List<Long> ids = customerMapper.findLiveCustomerIdsByFormerIdentity(
                formerIdentityNameKeys(matchCustomerName), plateNo);
        if (ids == null || ids.isEmpty()) return VbaCustomerLookup.NONE;
        if (ids.size() >= 2) {
            log.warn("VBA同期: 旧識別子が複数の現役顧客を指すため客人未定で残す name={} plateNo={} candidates={}",
                    matchCustomerName, plateNo, ids);
            return new VbaCustomerLookup(null, List.copyOf(ids));
        }
        Customer resolved = customerMapper.selectById(ids.get(0));
        if (resolved == null) return VbaCustomerLookup.NONE;
        log.info("VBA同期: 旧識別子で顧客に到達 name={} plateNo={} -> id={}", matchCustomerName, plateNo, resolved.getId());
        return new VbaCustomerLookup(resolved, List.of());
    }

    /** 三段が試す名前の変種を、四段でも同じ順で全部当てる（重複と空は落とす） */
    private static List<String> formerIdentityNameKeys(String matchCustomerName) {
        java.util.LinkedHashSet<String> keys = new java.util.LinkedHashSet<>();
        keys.add(matchCustomerName);
        keys.add(JapaneseNameNormalizer.stripInvoiceRegistration(matchCustomerName));
        keys.add(InvoiceRegistrationNormalizer.stripLegacyChunk(matchCustomerName));
        keys.removeIf(k -> k == null || k.isBlank());
        return new java.util.ArrayList<>(keys);
    }

    /** 三段（現名・現車号）の照合。{@link #lookupVbaCustomer} から呼ぶ */
    private Customer findVbaCustomerByCurrentIdentity(CreateSlipRequest request) {
        String matchCustomerName = JapaneseNameNormalizer.matchKey(request.getCustomerName());
        String plateNo = request.getPlateNo() != null ? request.getPlateNo() : "";
        Customer customer = findVbaCustomerByName(matchCustomerName, plateNo);
        String strippedName = JapaneseNameNormalizer.stripInvoiceRegistration(matchCustomerName);
        if (customer == null && !strippedName.equals(matchCustomerName)) {
            customer = findVbaCustomerByName(strippedName, plateNo);
        }
        // 3手目: V35 の錨（stripInvoiceRegistration）は半角13桁ちょうどしか見ないため、
        // 14桁の打ち間違いや全角数字で書かれた号は上の2手のどちらにも当たらない。
        // 画面から「名前に残った旧番号を外す」を実行した顧客に対し、Excel は翌日も
        // 旧名（打ち間違いを含む）を送り続けるため、この手が無いと幽霊顧客が毎日生える
        // （:3506 の Javadoc が週+36行と実測を記録している欠陥と同じ形）。
        if (customer == null) {
            String legacyStrippedName = InvoiceRegistrationNormalizer.stripLegacyChunk(matchCustomerName);
            if (!legacyStrippedName.equals(matchCustomerName) && !legacyStrippedName.equals(strippedName)) {
                customer = findVbaCustomerByName(legacyStrippedName, plateNo);
            }
        }
        return customer;
    }

    /**
     * VBA 顧客照合の 1 回分。統合済み顧客（merged_into_customer_id あり）は除外する —
     * 顧客を引く経路は他に 12 箇所あり全てこの条件を持つのに、ここだけ素通しだった。
     * 統合の敗者行に当たると、伝票がどの顧客カードからも見えない場所へ積まれる。
     */
    private Customer findVbaCustomerByName(String normalizedName, String plateNo) {
        LambdaQueryWrapper<Customer> cqw = new LambdaQueryWrapper<>();
        cqw.apply(JapaneseNameNormalizer.SQL_NORMALIZED_NAME + " = {0}", normalizedName);
        cqw.isNull(Customer::getMergedIntoCustomerId);
        if (!plateNo.isEmpty()) {
            cqw.eq(Customer::getPlateNo, plateNo);
        }
        cqw.last("LIMIT 1");
        return customerMapper.selectOne(cqw);
    }

    private LocalDateTime resolveVbaTransactionDate(CreateSlipRequest request) {
        if (request.getTransactionDateTime() != null && !request.getTransactionDateTime().isBlank()) {
            String raw = request.getTransactionDateTime().trim().replace('T', ' ');
            try {
                return LocalDateTime.parse(raw, java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
            } catch (Exception ignored) {
                try {
                    return LocalDateTime.parse(raw);
                } catch (Exception ignoredAgain) {
                    // Fall through to date-only behavior.
                }
            }
        }

        if ((request.getTransactionDateTime() == null || request.getTransactionDateTime().isBlank())
                && request.getTransactionDate() != null && !request.getTransactionDate().isEmpty()) {
            try {
                LocalDate d = LocalDate.parse(request.getTransactionDate());
                return d.equals(LocalDate.now(JstBusinessDate.ZONE)) ? LocalDateTime.now(JstBusinessDate.ZONE) : d.atTime(12, 0);
            } catch (Exception ignored) {
                // Fall through to now.
            }
        }
        return LocalDateTime.now(JstBusinessDate.ZONE);
    }

    /**
     * @param gapDetection push 時点の欠番検出の結果。{@code null} は
     *        「評価していない」を意味し、列も NULL のままにする（0件と区別する）。
     */
    private void logVbaSync(CreateSlipRequest request, VbaSyncResultDTO result,
                            PushGapDetection gapDetection) {
        LocalDateTime receivedAt = LocalDateTime.now();
        String source = request != null && request.getSource() != null ? request.getSource() : "excel-vba";
        boolean emergency = isAfterWebPrimaryCutover(receivedAt);
        try {
            String requestSummary = request == null ? "" : String.format(
                    "customer=%s plate=%s items=%d",
                    request.getCustomerName(),
                    request.getPlateNo(),
                    request.getItems() != null ? request.getItems().size() : 0);
            String responseSummary = result == null ? "" : String.format(
                    "status=%s message=%s",
                    result.getStatus(),
                    result.getMessage());
            vbaSyncLogMapper.insert(VbaSyncLog.builder()
                    .slipNo(request != null ? request.getSlipNo() : null)
                    .slipId(result != null ? result.getSlipId() : null)
                    .status(result != null ? result.getStatus() : "ERROR")
                    .source(source)
                    .updateIfExists(request != null ? Boolean.TRUE.equals(request.getUpdateIfExists()) : false)
                    .message(result != null ? result.getMessage() : null)
                    .requestSummary(requestSummary)
                    .responseSummary(responseSummary)
                    .gapDetectedCount(gapDetection != null ? gapDetection.count() : null)
                    .gapDetectedNumbers(gapDetection != null ? gapDetection.numbers() : null)
                    .emergencyAfterWebPrimary(emergency)
                    .createdAt(receivedAt)
                    .build());
        } catch (Exception e) {
            log.warn("Failed to write VBA sync log: {}", e.getMessage());
        }
        auditVbaWrite("SLIP_SYNC", result != null ? result.getSlipNo() : null,
                result != null ? result.getStatus() : "ERROR", source, receivedAt);
    }

    /**
     * 切替後の Excel 書込みは止めず、同期ログへ緊急時経路の事実を焼き付ける。
     * 設定取得に失敗しても伝票受入と既存ログを失敗させない。
     */
    private boolean isAfterWebPrimaryCutover(LocalDateTime receivedAt) {
        if (companySettingsMapper == null || receivedAt == null) return false;
        try {
            return companySettingsMapper.selectList(null).stream()
                    .map(CompanySettings::getWebPrimarySince)
                    .filter(Objects::nonNull)
                    .findFirst()
                    .map(since -> !receivedAt.toLocalDate().isBefore(since))
                    .orElse(false);
        } catch (Exception settingsUnavailable) {
            log.warn("Web 日常運用の開始日を確認できません。VBA 同期は受け入れ、通常の同期ログとして記録します: {}",
                    settingsUnavailable.getMessage());
            return false;
        }
    }

    private boolean auditVbaWrite(String operation, Object referenceNo, String resultStatus) {
        return auditVbaWrite(operation, referenceNo, resultStatus, "excel-vba", LocalDateTime.now());
    }

    private boolean auditVbaWrite(String operation, Object referenceNo, String resultStatus,
                                  String source, LocalDateTime receivedAt) {
        if (vbaWriteAuditService != null) {
            return vbaWriteAuditService.record(operation, source, referenceNo, resultStatus, receivedAt);
        }
        return isAfterWebPrimaryCutover(receivedAt);
    }

    // ========== 新品自動登録 ==========

    /**
     * 品目にproductIdがなくproductNameがある場合、既存の商品を検索する。
     * PURCHASE の未知名だけは category=未分類、dustRate=0、sortOrder=最後尾で新規作成する。
     *
     * <p>V11/F4: PURCHASE の自動登録は止めない（止めると現場の伝票入力が止まる）。代わりに
     * auto_created / created_from_slip_no を刻んで追跡可能にし、
     * GET /products/auto-created でレビュー、POST /products/{id}/confirm（ADMIN）
     * で承認する運用に載せる。既存品目に一致した場合は印を付け直さない
     * （承認済みの品目が再び未承認へ戻るのを防ぐ）。</p>
     *
     * <p>SALE の自由入力名は伝票明細の控えとして保存するが、仕入価格・ダスト率を持つ
     * 品目マスタへは自動登録しない。販売でも既存品目名には従来どおり ID を結び付ける。</p>
     *
     * @param slipNo 出所の伝票番号（追跡用。未採番なら null）
     */
    private Long ensureProductExists(CreateSlipRequest.CreateSlipItemRequest req, Integer slipNo,
                                     String slipType) {
        return ensureProductExists(req, slipNo, slipType, null);
    }

    /**
     * 上記のオーバーロード。{@code createdOut} を渡すと、新規作成した Product を
     * そこへ集めてログ出力を保留する（採番前に品目を作る create 経路用 — B3）。
     * null を渡した場合は従来どおり即座にログを出す。
     */
    private Long ensureProductExists(CreateSlipRequest.CreateSlipItemRequest req, Integer slipNo,
                                     String slipType, List<Product> createdOut) {
        if (req.getProductId() != null) return req.getProductId();
        if (req.getProductName() == null || req.getProductName().isBlank()) return null;

        // 既存商品を名前で検索。
        // <b>記号の全角/半角の差は無視する</b> — V32 でマスタを全角に揃えたが、
        // VBA 同期は半角のまま送ってくる。完全一致で探すと毎回見つからず、
        // 下の自動作成が走って<b>半角の重複品目が伝票のたびに生える</b>。
        // SQL の translate は JapaneseNameNormalizer と同じ変換にしてある（両方直すこと）。
        String rawName = req.getProductName().trim();
        String matchName = JapaneseNameNormalizer.matchKey(rawName);
        LambdaQueryWrapper<Product> wrapper = new LambdaQueryWrapper<>();
        wrapper.apply(JapaneseNameNormalizer.SQL_NORMALIZED_NAME + " = {0}", matchName).last("LIMIT 1");
        Product existing = productMapper.selectOne(wrapper);
        if (existing != null) return existing.getId();

        // 販売先から来た自由入力名で、仕入用の品目マスタを汚さない。
        // slipType が null の旧経路は従来互換のため PURCHASE と同じ扱いにする。
        if ("SALE".equals(slipType)) return null;

        // 新規商品を作成（レビュー待ちの印を付ける）
        Product newProduct = Product.builder()
                // 新しく作るときは規約どおりの表記で保存する（半角のまま増やさない）
                .name(matchName)
                .unitPrice(req.getUnitPrice() != null ? req.getUnitPrice() : BigDecimal.ZERO)
                .category("未分類")
                .dustRate(req.getDustRate() != null ? req.getDustRate() : BigDecimal.ZERO)
                .sortOrder(9999)
                .priceDirection("-")
                .autoCreated(true)
                .createdFromSlipNo(slipNo)
                // V12/F4: レビュー画面の「作成日」に出す
                .createdAt(LocalDateTime.now())
                .build();
        productMapper.insert(newProduct);
        if (createdOut != null) {
            // 採番後に createdFromSlipNo を backfill してからログを出す
            createdOut.add(newProduct);
        } else {
            log.info("品目マスタ自動登録（レビュー待ち）: name={} slipNo={} productId={}",
                    newProduct.getName(), slipNo, newProduct.getId());
        }
        return newProduct.getId();
    }

    /**
     * 明細の数値範囲検証。Web は DTO の Bean Validation でも弾くが、
     * VBA 同期経路は {@code @Valid} を通らないため、計算前にサービス層で必ず再検査する
     * （7 行上限を {@code syncFromVba} 側でも再検査しているのと同じ理由）。
     * 実装は {@link SlipLineCalculator#validateRanges}（2026-10-05 に搬出・上限値もあちらが唯一の出どころ）。
     */
    private void validateItemRanges(int lineNo, CreateSlipRequest.CreateSlipItemRequest req) {
        SlipLineCalculator.validateRanges(lineNo, lineInput(req));
    }

    /** 計算に関わる項目だけを純関数へ渡す形に写す（商品 ID・税務材質などは渡さない） */
    private static SlipLineCalculator.Input lineInput(CreateSlipRequest.CreateSlipItemRequest req) {
        return new SlipLineCalculator.Input(req.getProductName(), req.getGrossWeight(), req.getEmptyWeight(),
                req.getDustRate(), req.getWeightDeduction(), req.getUnitPrice(), req.getAmount(), req.getPriceTaxMode());
    }

    // ========== 核心计算逻辑 ==========
    // ⚠️ 必须与VBA完全一致！
    // 🔴 式・丸め・順序は {@link SlipLineCalculator} が唯一の出どころ（2026-10-05 搬出）。ここには置かない。

    /** null と 0（0.0 等の scale 違いを含む）を同じ「空」として扱う */
    private static boolean isZero(BigDecimal v) {
        return SlipLineCalculator.isZero(v);
    }

    private SlipItem calculateAndBuildItem(int lineNo, CreateSlipRequest.CreateSlipItemRequest req, String slipType) {
        return calculateAndBuildItem(lineNo, req, slipType, false);
    }

    /**
     * @param applyFiveYenRounding 買い(PURCHASE)の品目金額を5円の倍数へ向下取整するか（大王の裁定
     *                             2026-08-21）。Web 経路(create/update)は true、VBA 経路は false —
     *                             Excel 側にこの規則が無いため、套用すると現場の紙とDBの金額が
     *                             食い違う。売り(SALE)は常に対象外（呼び出し元に関係なく1円floorのまま）
     *
     * <p>計算本体（範囲検証・調整行・ダスト引・正味・金額）は {@link SlipLineCalculator#compute} へ
     * 2026-10-05 に<b>そのまま</b>搬出した（正式伝票と一時計量票が同じ 1 つの実装を使うため）。
     * ここに残るのは商品マスタの参照（カテゴリ・単位・税務材質のスナップショット）と {@code SlipItem} の組み立てだけ。
     * 順序は旧実装と同じ: 範囲検証 → 主档参照 → 計算。</p>
     */
    private SlipItem calculateAndBuildItem(int lineNo, CreateSlipRequest.CreateSlipItemRequest req, String slipType,
                                            boolean applyFiveYenRounding) {
        // 範囲検証（VBA経路は @Valid を通らないため、サービス層でも必ず検査する）
        SlipLineCalculator.Input input = lineInput(req);
        SlipLineCalculator.validateRanges(lineNo, input);

        // 0. 商品マスタ参照（カテゴリのスナップショット専用。ダスト率はもう読まない）
        Product product = req.getProductId() != null
                ? productMapper.selectById(req.getProductId()) : null;

        SlipLineCalculator.Line line = SlipLineCalculator.compute(lineNo, input, slipType, applyFiveYenRounding);
        // V203（第 3 条〔仮番〕）: 格の大秤の出所。計算には一切使わない
        SlipItemScaleSource.Source grossSource = SlipItemScaleSource.of(req.getGrossScaleSource(), req.getGrossScaleValue(), req.getGrossScaleTakeId());
        SlipItemScaleSource.Source tareSource = SlipItemScaleSource.of(req.getTareScaleSource(), req.getTareScaleValue(), req.getTareScaleTakeId());

        return SlipItem.builder()
                .lineNo(lineNo)
                .productId(req.getProductId())
                // スナップショットも規約どおりの表記で残す。VBA が送ってくる半角を
                // そのまま入れると、既存伝票の再送（delete→insert）のたびに半角へ戻り、
                // 集計キーとしてマスタと食い違う
                .productName(JapaneseNameNormalizer.normalize(req.getProductName()))
                // V12/F4: 取引時点のカテゴリを凍らせる（後の改名でレポートから消えないように）
                .category(categorySnapshotOf(product))
                // V40: 単位も同じ理由で凍らせる（タイヤは「本」）。品目を統合・改名しても
                // 過去の伝票の数え方は変わらない。null = 不明で、表示側が kg へ落とす
                .unit(product != null ? product.getUnit() : null)
                .taxMaterialClassification(productTaxMaterial(product))
                .taxMaterialClassificationSource(TaxMaterialClassification.PRODUCT_DEFAULT)
                .grossWeight(line.grossWeight())
                .emptyWeight(line.emptyWeight())
                .dustRate(line.dustRate())
                .dustDeduction(line.dustDeduction())
                .weightDeduction(line.weightDeduction())
                .netWeight(line.netWeight())
                .unitPrice(line.unitPrice())
                .priceTaxMode(line.priceTaxMode())
                .amount(line.amount())
                .grossScaleSource(grossSource.source())
                .grossScaleValue(grossSource.value())
                .grossScaleTakeId(grossSource.takeId())
                .tareScaleSource(tareSource.source())
                .tareScaleValue(tareSource.value())
                .tareScaleTakeId(tareSource.takeId())
                .build();
    }

    private static String productTaxMaterial(Product product) {
        return TaxMaterialClassification.normalize(
                product == null ? null : product.getTaxMaterialClassification());
    }

    /**
     * 品目既定を明細へ焼き付け、既定と異なる人の判断だけに理由と操作者を要求する。
     * 既存行を旧クライアント/VBAが再保存した場合は、その行自身のスナップショットを保つ。
     */
    private static void applyTaxMaterialSnapshot(
            SlipItem item,
            CreateSlipRequest.CreateSlipItemRequest request,
            SlipItem original,
            String operatorName) {
        boolean sameOriginalProduct = original != null
                && Objects.equals(original.getProductId(), request.getProductId());
        String requested = request.getTaxMaterialClassification();

        if ((requested == null || requested.isBlank()) && sameOriginalProduct
                && original.getTaxMaterialClassification() != null) {
            copyTaxMaterialSnapshot(original, item);
            return;
        }

        String productDefault = TaxMaterialClassification.normalize(item.getTaxMaterialClassification());
        if (requested == null || requested.isBlank()) {
            item.setTaxMaterialClassification(productDefault);
            item.setTaxMaterialClassificationSource(TaxMaterialClassification.PRODUCT_DEFAULT);
            clearTaxMaterialOverride(item);
            return;
        }

        String selected = TaxMaterialClassification.normalize(requested);
        if (sameOriginalProduct
                && selected.equals(original.getTaxMaterialClassification())) {
            copyTaxMaterialSnapshot(original, item);
            return;
        }
        if (selected.equals(productDefault)) {
            item.setTaxMaterialClassification(productDefault);
            item.setTaxMaterialClassificationSource(TaxMaterialClassification.PRODUCT_DEFAULT);
            clearTaxMaterialOverride(item);
            return;
        }

        String reason = request.getTaxMaterialOverrideReason() == null
                ? "" : request.getTaxMaterialOverrideReason().trim();
        if (reason.isBlank()) {
            throw new IllegalArgumentException("品目" + item.getLineNo()
                    + "の税務材質分類を既定から変更する理由を入力してください");
        }
        if (reason.length() > 200) {
            throw new IllegalArgumentException("税務材質分類の変更理由は 200 文字以内で入力してください");
        }
        if (operatorName == null || operatorName.isBlank()) {
            throw new IllegalArgumentException("税務材質分類を変更した操作員を特定できません");
        }
        item.setTaxMaterialClassification(selected);
        item.setTaxMaterialClassificationSource(TaxMaterialClassification.MANUAL_OVERRIDE);
        item.setTaxMaterialOriginalClassification(productDefault);
        item.setTaxMaterialOverrideReason(reason);
        item.setTaxMaterialOverriddenBy(operatorName.trim());
        item.setTaxMaterialOverriddenAt(LocalDateTime.now());
    }

    private static void copyTaxMaterialSnapshot(SlipItem from, SlipItem to) {
        to.setTaxMaterialClassification(from.getTaxMaterialClassification());
        to.setTaxMaterialClassificationSource(from.getTaxMaterialClassificationSource());
        to.setTaxMaterialOriginalClassification(from.getTaxMaterialOriginalClassification());
        to.setTaxMaterialOverrideReason(from.getTaxMaterialOverrideReason());
        to.setTaxMaterialOverriddenBy(from.getTaxMaterialOverriddenBy());
        to.setTaxMaterialOverriddenAt(from.getTaxMaterialOverriddenAt());
    }

    private static void clearTaxMaterialOverride(SlipItem item) {
        item.setTaxMaterialOriginalClassification(null);
        item.setTaxMaterialOverrideReason(null);
        item.setTaxMaterialOverriddenBy(null);
        item.setTaxMaterialOverriddenAt(null);
    }

    /**
     * 取引時点のカテゴリ（V12/F4）。products を参照するのはここと
     * calculateAndBuildItem だけ — 記録した後は集計もこの列を読むので、
     * 品目の改名・分類変更は過去の行に影響しない。
     */
    private String resolveCategorySnapshot(Long productId) {
        if (productId == null) return null;
        return categorySnapshotOf(productMapper.selectById(productId));
    }

    /** 主档の分類を明細へ凍らせる値。★ の箱は分類ではないので書かず、主档の category_id の分類名を使う（無ければ null） */
    private String categorySnapshotOf(Product product) {
        if (product == null) return null;
        if (!com.scrapmetalrecycling.util.ProductCategoryName.isPinnedGroup(product.getCategory())) return product.getCategory();
        return product.getCategoryId() == null ? null : productMapper.findCategoryName(product.getCategoryId());
    }

    /** VBA複算検証の許容誤差: ±1円（VBA側の丸め揺れを許容） */
    private static final BigDecimal VBA_AMOUNT_TOLERANCE = BigDecimal.ONE;

    /**
     * VBA同期用: Excelの事前計算済み値をそのまま使ってSlipItemを構築する。
     * 金額・合計は再計算しないので Excel と一致する。
     * ⚠️ ダスト引・正味重量は一致しない: Excel は丸めずに送り、列が DECIMAL(10,2) なので
     * 保存時に 2 桁へ丸まる。一方の金額は Excel が丸めない正味で計算した値。だから
     * 保存後の floor(net_weight × 単価) が amount と数円ずれる行は正常（保存後の DB の値から行単位で
     * 再計算して照合しないこと。受信時の照合は丸める前の Excel の値で行っている（下記））。
     *
     * ただし鵜呑みにはせず、サーバー側で同一ルール
     * （ダスト引 → 正味重量 → floor(正味重量 × 単価)）により再計算して照合する。
     *   - 正味重量が負 → 拒否
     *   - |Excel金額 − 再計算金額| > 1円 → 拒否
     * 拒否は IllegalArgumentException で、syncFromVba() が捕捉して
     * 当該伝票のみ ERROR ステータスとして報告する（バッチ全体は停止しない）。
     */
    private SlipItem buildItemFromVba(int lineNo, CreateSlipRequest.CreateSlipItemRequest req) {
        // 範囲検証（VBA経路は @Valid を通らないためここが唯一の門）
        validateItemRanges(lineNo, req);

        BigDecimal grossWeight = req.getGrossWeight() != null ? req.getGrossWeight() : BigDecimal.ZERO;
        BigDecimal emptyWeight = req.getEmptyWeight() != null ? req.getEmptyWeight() : BigDecimal.ZERO;
        BigDecimal weightDeduction = req.getWeightDeduction() != null ? req.getWeightDeduction() : BigDecimal.ZERO;
        BigDecimal unitPrice = req.getUnitPrice() != null ? req.getUnitPrice() : BigDecimal.ZERO;
        BigDecimal dustDeduction = req.getDustDeduction() != null ? req.getDustDeduction() : BigDecimal.ZERO;
        BigDecimal netWeight = req.getNetWeight();
        BigDecimal amount = req.getAmount();

        // 「金額のみの調整行」— 運賃・ダスト費の控除。Excel から同じ形が届いたら、
        // Web と同じ規則で受ける。ここを塞ぐと「Excel 時代の運用の復元」として作った機能が
        // **Excel からだけ使えない**という非対称になり、しかも複算検証(±1円)に落ちて
        // **伝票が丸ごと ERROR**（＝その伝票が Web に1行も入らない欠番）になる。
        // 07-28 の同期断と同じ型の事故を自分から作らないための分岐。
        boolean vbaAllZero = isZero(grossWeight) && isZero(emptyWeight)
                && isZero(weightDeduction) && isZero(unitPrice) && isZero(dustDeduction)
                && isZero(netWeight);
        if (vbaAllZero && amount != null && amount.signum() != 0
                && amount.abs().compareTo(MAX_MANUAL_AMOUNT) <= 0
                && amount.stripTrailingZeros().scale() <= 0) {
            Product adjProduct = req.getProductId() != null
                    ? productMapper.selectById(req.getProductId()) : null;
            return SlipItem.builder()
                    .lineNo(lineNo)
                    .productId(req.getProductId())
                    .productName(JapaneseNameNormalizer.normalize(req.getProductName()))
                    .category(categorySnapshotOf(adjProduct))
                    .unit(adjProduct != null ? adjProduct.getUnit() : null)
                    .taxMaterialClassification(productTaxMaterial(adjProduct))
                    .taxMaterialClassificationSource(TaxMaterialClassification.PRODUCT_DEFAULT)
                    .grossWeight(BigDecimal.ZERO).emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO).dustDeduction(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO).netWeight(BigDecimal.ZERO)
                    .unitPrice(BigDecimal.ZERO)
                    .amount(amount.setScale(0, RoundingMode.UNNECESSARY))
                    .build();
        }

        // ---- サーバー側複算検証 ----
        if (netWeight == null || netWeight.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException(String.format(
                    "正味重量が負です（品目%d: %s, netWeight=%s）。Excel側の入力を確認してください。",
                    lineNo, req.getProductName(), netWeight));
        }
        // 正味重量 = 総重量 - 皮重 - ダスト引 - 重量引（Excel送信のダスト引をそのまま使用）
        BigDecimal expectedNet = grossWeight
                .subtract(emptyWeight)
                .subtract(dustDeduction)
                .subtract(weightDeduction);
        // 品目金額 = floor(正味重量 × 単価)
        BigDecimal expectedAmount = expectedNet.multiply(unitPrice).setScale(0, RoundingMode.FLOOR);
        if (amount == null
                || amount.subtract(expectedAmount).abs().compareTo(VBA_AMOUNT_TOLERANCE) > 0) {
            throw new IllegalArgumentException(String.format(
                    "Excel送信金額がサーバー再計算値と一致しません（品目%d: %s, Excel金額=%s, 再計算金額=%s, 許容誤差±1円）。" +
                    "Excel側の計算式・入力値を確認してください。",
                    lineNo, req.getProductName(), amount, expectedAmount));
        }

        // dustRate: 逆算（dustDeduction / baseWeight * 100）, baseWeight=0ならrate=0
        BigDecimal baseWeight = grossWeight.subtract(emptyWeight);
        BigDecimal dustRate = BigDecimal.ZERO;
        if (baseWeight.compareTo(BigDecimal.ZERO) > 0 && dustDeduction.compareTo(BigDecimal.ZERO) > 0) {
            dustRate = dustDeduction.multiply(HUNDRED).divide(baseWeight, 2, RoundingMode.HALF_UP);
        }

        Product product = req.getProductId() != null ? productMapper.selectById(req.getProductId()) : null;
        return SlipItem.builder()
                .lineNo(lineNo)
                .productId(req.getProductId())
                .unit(product != null ? product.getUnit() : null)
                // スナップショットも規約どおりの表記で残す。VBA が送ってくる半角を
                // そのまま入れると、既存伝票の再送（delete→insert）のたびに半角へ戻り、
                // 集計キーとしてマスタと食い違う
                .productName(JapaneseNameNormalizer.normalize(req.getProductName()))
                // V12/F4: VBA経由の伝票でもカテゴリを凍らせる（集計口径をWeb側と揃える）
                .category(resolveCategorySnapshot(req.getProductId()))
                .taxMaterialClassification(productTaxMaterial(product))
                .taxMaterialClassificationSource(TaxMaterialClassification.PRODUCT_DEFAULT)
                .grossWeight(grossWeight)
                .emptyWeight(emptyWeight)
                .dustRate(dustRate)
                .dustDeduction(dustDeduction)
                .weightDeduction(weightDeduction)
                .netWeight(netWeight)
                .unitPrice(unitPrice)
                .amount(amount)
                .build();
    }

    /**
     * Generate next slip number. Safe for concurrent use
     * (multiple Web pages + multiple Excel instances).
     * 1. Reuse one expired reservation when it is still free
     * 2. Otherwise consume the PostgreSQL sequence
     * 3. Skip any slip_no already written by Excel/VBA and retry
     */
    private synchronized Integer generateNextSlipNo() {
        // 1) 期限切れ予約（24時間超未使用）があれば最古の1件を再利用（欠番防止）。
        //    再利用は1回の採番につき最大1件。伝票が既にある番号は予約行だけ掃除して序列へ。
        try {
            LocalDateTime cutoff = LocalDateTime.now().minusHours(RESERVATION_EXPIRY_HOURS);
            SlipNoReservation oldest = slipNoReservationMapper.selectOne(
                    new LambdaQueryWrapper<SlipNoReservation>()
                            .lt(SlipNoReservation::getReservedAt, cutoff)
                            .orderByAsc(SlipNoReservation::getSlipNo)
                            .last("LIMIT 1"));
            if (oldest != null) {
                // 予約行を先に削除（同一トランザクション内 — 他リクエストへの二重払い出し防止）
                slipNoReservationMapper.deleteById(oldest.getSlipNo());
                if (findBySlipNo(oldest.getSlipNo()) == null) {
                    log.info("期限切れ予約番号を再利用: slipNo={}", oldest.getSlipNo());
                    return oldest.getSlipNo();
                }
                // 伝票が既に存在（消し込み漏れ）→ 行削除のみ行い、通常採番へフォールスルー
                log.info("期限切れ予約 slipNo={} は伝票作成済みのため予約行のみ削除。", oldest.getSlipNo());
            }
        } catch (Exception e) {
            log.warn("期限切れ予約の再利用チェックに失敗（通常採番へフォールバック）: {}", e.getMessage());
        }

        // 2) PostgreSQL 序列から候補を取り、Excel/VBA が先に使用した番号を飛ばす。
        // 序列は nextval ごとに前進するため、MAX へ setval して予約番号を追い越したり
        // 巻き戻したりせず、既存番号だけを安全に避ける。
        Integer previous = null;
        while (true) {
            Integer candidate = slipMapper.nextSlipNo();
            if (candidate == null || (previous != null && candidate <= previous)) {
                throw new IllegalStateException("伝票番号の序列が前進しませんでした。採番を中止します。");
            }
            if (findBySlipNo(candidate) == null) {
                return candidate;
            }
            log.warn("採番候補は既に使用済みのため次へ進みます: slipNo={}", candidate);
            previous = candidate;
        }
    }

    /** 複数伝票の明細を IN 句で一括ロード（N+1回避） */
    private void loadItemsBatch(java.util.List<Slip> slips) {
        if (slips == null || slips.isEmpty()) return;
        java.util.List<Long> ids = slips.stream().map(Slip::getId).collect(Collectors.toList());
        LambdaQueryWrapper<SlipItem> wrapper = new LambdaQueryWrapper<>();
        wrapper.in(SlipItem::getSlipId, ids).orderByAsc(SlipItem::getLineNo);
        Map<Long, java.util.List<SlipItem>> byId = slipItemMapper.selectList(wrapper).stream()
                .collect(Collectors.groupingBy(SlipItem::getSlipId));
        slips.forEach(s -> s.setItems(byId.getOrDefault(s.getId(), java.util.List.of())));
    }

    /** 手动加载 Slip 的明細列表（替代 JPA EAGER fetch） */
    private void loadItems(Slip slip) {
        LambdaQueryWrapper<SlipItem> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(SlipItem::getSlipId, slip.getId())
               .orderByAsc(SlipItem::getLineNo);
        slip.setItems(slipItemMapper.selectList(wrapper));
    }

    // ========== DTO转换 ==========

    /**
     * 顧客区分（法人/個人事業主/個人）を一覧に後置充填する。
     *
     * <p>マスタに区分の列は<b>持たない</b>。社名とインボイス登録番号から毎回導出するので、
     * 社名を直せば区分も自動で追随し、列とデータがズレる余地がない
     * （Flyway 移行も要らない — 判定規則を直したら次の表示から効く）。</p>
     *
     * <p>判定そのものは {@link CustomerCategoryResolver} が唯一の出どころ。
     * ここに条件を書き写さないこと。</p>
     *
     * <p>失敗しても伝票一覧は出す（区分は null のまま ＝ 画面は「—」）。
     * 区分は参考情報であって、これが取れないせいで履歴が見られなくなる方が困る。</p>
     */
    private void enrichCustomerFacts(List<SlipDTO> dtos) {
        if (dtos == null || dtos.isEmpty()) return;

        // 控えを持っている伝票は、それが当時の事実。マスタを引く必要も、上書きする理由も無い。
        for (SlipDTO dto : dtos) {
            if (dto.getCustomerCategory() != null && !dto.getCustomerCategory().isBlank()) {
                dto.setCustomerCategoryFromSnapshot(true);
                dto.setCustomerCategoryCertain(true);
                dto.setCustomerCategoryBasis("取引した時点の記録です");
            }
        }

        // ⚠️ 引く対象は「控えの無い伝票」ではなく<b>紐付いている顧客すべて</b>。
        // 区分の推定だけなら控えの無い分で足りるが、見分けの材料（特徴・写真の有無・
        // 身分証）は控えの有無と関係なく<b>全部の行</b>に要る。2026-09-16 にここを
        // 広げた — 旧 enrichCustomerCategory の絞り込みのままだと、V42 以降の伝票
        // （＝いま毎日増えている分）には材料が 1 つも付かない。
        List<Long> customerIds = dtos.stream()
                .map(SlipDTO::getCustomerId)
                .filter(java.util.Objects::nonNull)
                .distinct()
                .collect(Collectors.toList());
        if (customerIds.isEmpty()) return;

        try {
            Map<Long, Map<String, Object>> byId = new HashMap<>();
            for (Map<String, Object> row : customerMapper.findIdentityFacts(customerIds)) {
                Object id = row.get("id");
                if (id instanceof Number n) byId.put(n.longValue(), row);
            }
            for (SlipDTO dto : dtos) {
                Map<String, Object> c = dto.getCustomerId() != null ? byId.get(dto.getCustomerId()) : null;
                if (c == null) continue;

                // ── 見分けの材料（控えの有無に関係なく全行） ──
                dto.setCustomerFeatures(asString(c.get("features")));
                dto.setCustomerKind(asString(c.get("customer_kind")));
                dto.setCustomerIdDocumentType(asString(c.get("id_document_type")));
                if (c.get("id_document_copied_at") instanceof java.sql.Timestamp ts) {
                    dto.setCustomerIdDocumentCopiedAt(ts.toLocalDateTime());
                } else if (c.get("id_document_copied_at") instanceof java.time.LocalDateTime ldt) {
                    dto.setCustomerIdDocumentCopiedAt(ldt);
                }
                if (c.get("has_photo") instanceof Boolean b) dto.setCustomerHasPhoto(b);

                // ── 顧客区分の推定（控えを持つ伝票には触らない） ──
                if (dto.getCustomerCategory() != null && !dto.getCustomerCategory().isBlank()) continue;
                // 判定はマスタの名前で行う。伝票の customerName は取引時点の控えで、
                // 名寄せ・全角統一より前の表記が残っている行がある。
                CustomerCategoryResolver.Result r = CustomerCategoryResolver.resolve(
                        asString(c.get("name")), asString(c.get("invoice_registration")));
                dto.setCustomerCategory(r.category().name());
                dto.setCustomerCategoryCertain(r.certain());
                dto.setCustomerCategoryFromSnapshot(false);
                // 「今のマスタを見て言っている」ことを根拠の先頭に置く。
                // 当時この区分だったとは限らない（顧客が会社になっていれば法人と出る）。
                dto.setCustomerCategoryBasis("現在の顧客情報からの推定です — " + r.basis());
            }
        } catch (Exception e) {
            log.warn("顧客の見分け材料の充填に失敗（一覧は材料なしで返す）: {}", e.getMessage());
        }
    }

    /**
     * 格の取り入れ方（V209・大秤データ活用 第 1・2 条〔仮番〕）を take_id から 1 本の SQL で載せる。
     * 開き直した伝票の札「秤・直前／秤・ゆれ中」と取引履歴の小標のため。安定（STABLE）は載せない＝札は今までどおり。
     * 失敗は握る（札が「秤」に戻るだけで伝票は開ける・宁可错了也不能挡营业）
     */
    void enrichScaleTakeModes(List<SlipDTO> dtos) {
        if (counterJdbc == null || dtos == null || dtos.isEmpty()) return;
        List<Long> ids = new java.util.ArrayList<>();
        for (SlipDTO d : dtos) {
            if (d.getItems() == null) continue;
            for (SlipItemDTO i : d.getItems()) {
                if (i.getGrossScaleTakeId() != null) ids.add(i.getGrossScaleTakeId());
                if (i.getTareScaleTakeId() != null) ids.add(i.getTareScaleTakeId());
            }
        }
        if (ids.isEmpty()) return;
        List<Long> distinct = ids.stream().distinct().toList();
        try {
            Map<Long, String> modes = new HashMap<>();
            inSavepoint(() -> {
                counterJdbc.query("SELECT id, take_mode FROM scale_takes WHERE take_mode <> 'STABLE' AND id IN ("
                                + String.join(",", java.util.Collections.nCopies(distinct.size(), "?")) + ")",
                        (java.sql.ResultSet rs) -> { modes.put(rs.getLong("id"), rs.getString("take_mode")); }, distinct.toArray());
                return null;
            });
            for (SlipDTO d : dtos) {
                if (d.getItems() == null) continue;
                for (SlipItemDTO i : d.getItems()) {
                    i.setGrossScaleTakeMode(i.getGrossScaleTakeId() == null ? null : modes.get(i.getGrossScaleTakeId()));
                    i.setTareScaleTakeMode(i.getTareScaleTakeId() == null ? null : modes.get(i.getTareScaleTakeId()));
                }
            }
        } catch (Exception e) {
            log.warn("取り入れ方の充填に失敗（札は「秤」のまま）: {}", e.toString());
        }
    }

    /**
     * 取引履歴の「証件」列を 1 頁ぶん充填する（SQL 1 本・{@link SlipIdEvidenceService#enrich}）。
     *
     * <p>🔴 <b>savepoint の中で走らせて、失敗は握る。</b>一覧は読み取りの取引の中にあり、PostgreSQL は 1 文が
     * 失敗すると取引ごと abort する —— 同じ取引の中で握るだけだと、後ろの序号の SQL まで道連れで落ちて
     * 履歴が丸ごと見られなくなる。失敗した頁は態が null のまま返り、前端は格子を空にする
     * （「証件なし」と言わない・規格 §2.6.3 の過程態）。</p>
     */
    private void enrichIdEvidence(List<SlipDTO> dtos) {
        if (slipIdEvidence == null || dtos == null || dtos.isEmpty()) return;
        try {
            inSavepoint(() -> {
                slipIdEvidence.enrich(dtos);
                return null;
            });
        } catch (Exception e) {
            for (SlipDTO dto : dtos) clearIdEvidence(dto);
            log.warn("証明書の列の充填に失敗（一覧は証明書の態なしで返す）: {}", e.toString());
        }
    }

    /** 途中まで埋めた頁を「取れなかった」へ戻す。半端に埋まった行が「なし」に見えないように */
    private static void clearIdEvidence(SlipDTO dto) {
        dto.setIdEvidence(null);
        dto.setIdFrontIntakeId(null);
        dto.setIdEvidenceAt(null);
        dto.setIdExpired(null);
        dto.setIdCheckMethod(null);
        dto.setIdOnFileAfterTxn(null);
        dto.setIdBackOnly(null);
        dto.setIdBackViewable(null);
    }

    /** Map から取り出した列を文字列へ。null と空文字は null に寄せる（前端の「無い」判定を 1 つにする） */
    private static String asString(Object v) {
        if (v == null) return null;
        String s = String.valueOf(v);
        return s.isBlank() ? null : s;
    }

    /**
     * 新規顧客フラグを一括設定する。
     * 各DTOのplateNoについて、slipsテーブルの最小slip_noを取得し、
     * 一致する場合はisNewCustomer=trueを設定する。
     */
    private void enrichNewCustomerFlag(List<SlipDTO> dtos) {
        if (dtos == null || dtos.isEmpty()) return;

        // Collect unique plateNos from current page
        List<String> plateNos = dtos.stream()
                .map(SlipDTO::getPlateNo)
                .filter(pn -> pn != null && !pn.trim().isEmpty())
                .distinct()
                .collect(Collectors.toList());

        if (plateNos.isEmpty()) {
            dtos.forEach(dto -> dto.setIsNewCustomer(false));
            return;
        }

        // Batch query: plateNo -> customer created_at date
        Map<String, LocalDate> plateCreatedMap = new HashMap<>();
        try {
            List<Customer> customers = customerMapper.selectList(
                    new LambdaQueryWrapper<Customer>()
                            .in(Customer::getPlateNo, plateNos)
                            .select(Customer::getPlateNo, Customer::getCreatedAt)
            );
            for (Customer c : customers) {
                if (c.getPlateNo() != null && c.getCreatedAt() != null) {
                    plateCreatedMap.put(c.getPlateNo(), c.getCreatedAt().toLocalDate());
                }
            }
        } catch (Exception e) {
            log.warn("Failed to get customer created dates: {}", e.getMessage());
            dtos.forEach(dto -> dto.setIsNewCustomer(false));
            return;
        }

        // Mark as new if customer was created on the same day as the transaction
        for (SlipDTO dto : dtos) {
            String pn = dto.getPlateNo();
            if (pn != null && !pn.trim().isEmpty() && dto.getTransactionDate() != null) {
                LocalDate custCreated = plateCreatedMap.get(pn);
                LocalDate txDate = dto.getTransactionDate().toLocalDate();
                dto.setIsNewCustomer(custCreated != null && custCreated.equals(txDate));
            } else {
                dto.setIsNewCustomer(false);
            }
        }
    }

    /**
     * 取引履歴の表示用序号を後置充填する（ページ単位・2 クエリ）。
     *   - daySeq: その取引日の何件目か（窓 = 本ページに現れる日付範囲、VOID は採番外）
     *   - customerSeq: その顧客の通算何回目か（1 = 初回。「新規」判定の正確版 —
     *     旧 enrichNewCustomerFlag の「顧客作成日 = 取引日」近似は VBA 同期の
     *     名寄せ揺れで誤標し得るため、一覧表示はこちらを使う）
     * 失敗しても一覧自体は壊さない（null のまま = 前端で「—」）。
     */
    private void enrichSequences(List<SlipDTO> dtos) {
        if (dtos == null || dtos.isEmpty()) {
            return;
        }
        try {
            // ページに実際に現れた日だけを集める（高々ページ長 ＝ 最大 100 個）。
            // 最小日〜最大日の一続きにすると、金額順に並べた 20 行が何年にも散らばった
            // 瞬間に窓がテーブル全体になる（SlipMapper.findDaySequences の注記に実測あり）。
            List<java.time.LocalDate> days = dtos.stream()
                    .map(SlipDTO::getTransactionDate)
                    .filter(java.util.Objects::nonNull)
                    .map(java.time.LocalDateTime::toLocalDate)
                    .distinct()
                    .toList();
            if (!days.isEmpty()) {
                Map<Long, Integer> daySeq = new HashMap<>();
                for (java.util.Map<String, Object> row : slipMapper.findDaySequences(days)) {
                    daySeq.put(((Number) row.get("id")).longValue(), ((Number) row.get("seq")).intValue());
                }
                for (SlipDTO d : dtos) {
                    d.setDaySeq(daySeq.get(d.getId()));
                }
            }
            List<Long> customerIds = dtos.stream()
                    .map(SlipDTO::getCustomerId)
                    .filter(java.util.Objects::nonNull)
                    .distinct()
                    .toList();
            if (!customerIds.isEmpty()) {
                Map<Long, Integer> custSeq = new HashMap<>();
                Map<Long, Boolean> firstVisit = new HashMap<>();
                for (java.util.Map<String, Object> row : slipMapper.findCustomerSequences(customerIds)) {
                    custSeq.put(((Number) row.get("id")).longValue(), ((Number) row.get("seq")).intValue());
                    firstVisit.put(((Number) row.get("id")).longValue(), Boolean.TRUE.equals(row.get("first_visit")));
                }
                for (SlipDTO d : dtos) {
                    d.setCustomerSeq(custSeq.get(d.getId()));
                    d.setCustomerFirstVisit(firstVisit.get(d.getId()));
                }
            }
        } catch (Exception e) {
            log.warn("序号の後置充填に失敗（表示は—のまま継続）: {}", e.getMessage());
        }
    }

    /**
     * 受付を通った伝票で表示選択が無い時（新規客・法人など。選ぶ旧資料が無いので選択を通らない）は、
     * 保存時点の主档住所＝今回の証件・OCR で確かめた住所を伝票へ控える。依頼の住所は採らない（未検証）。
     * 2026-10-13 大王「扫描了、OCR 上也确认了地址，为什么最后显示没有记录地址」—— 新規客の伝票は 4 日で 139 枚が空だった
     */
    private static String counterMasterAddress(CreateSlipRequest request, Customer customer) {
        if (request.getCounterSessionId() == null || customer == null || customer.getAddress() == null) return null;
        String address = customer.getAddress().trim();
        return address.isEmpty() ? null : address;
    }

    /** No new revision means this order keeps its own choice, even if the session selected another one later. */
    private com.fasterxml.jackson.databind.node.ObjectNode transactionChoiceForUpdate(Slip slip, CreateSlipRequest request) {
        var saved = readTransactionChoice(slip.getTransactionProfileChoice());
        if (saved != null && (request.getCounterProfileChoiceRev() == null
                || Objects.equals(request.getCounterProfileChoiceRev(), saved.path("choiceRev").asText(null)))) {
            return withPcTypedName(saved, request.getCustomerName());
        }
        if (counterJdbc == null) return null;
        var linked = CounterSessionService.sessionForSlip(counterJdbc, slip.getId());
        return CounterTransactionProfileService.snapshotForSave(counterJdbc,
                linked.orElse(request.getCounterSessionId()), request, slip.getId(), slip.getVersion());
    }

    /**
     * 🔴 裁定 13（2026-10-02）・大王 10-27（車号 2618）: 保存済みの控えを使い回す再保存でも、PC が欄で直した氏名を伝票・印刷へ採る。
     * 以前は控えの氏名で黙って上書きし、保存後に直した氏名が紙に出なかった。住所・版・出所（generatedBy）は保存済みのまま。
     * 空の氏名は「直した」ではないので控えのまま。
     */
    static com.fasterxml.jackson.databind.node.ObjectNode withPcTypedName(
            com.fasterxml.jackson.databind.node.ObjectNode saved, String requestName) {
        String typed = JapaneseNameNormalizer.normalize(requestName);
        if (typed == null || typed.isBlank() || typed.equals(saved.path("name").path("value").asText())) return saved;
        var copy = saved.deepCopy();
        copy.putObject("name").put("source", "CUSTOM").put("value", typed);
        return copy;
    }

    private static com.fasterxml.jackson.databind.node.ObjectNode readTransactionChoice(String json) {
        if (json == null) return null;
        try {
            var node = TRANSACTION_JSON.readTree(json);
            if (node instanceof com.fasterxml.jackson.databind.node.ObjectNode object) return object;
            throw new IllegalStateException("保存済みの取引表示選択がオブジェクトではありません");
        } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new IllegalStateException("保存済みの取引表示選択を復元できません", error);
        }
    }

    private SlipDTO toDTO(Slip slip) {
        SlipDTO result = toDTOWithoutCash(slip);
        projectCashLinks(List.of(result));
        enrichPayLater(result);
        return result;
    }

    /**
     * 後日払いの伝票 1 枚だけに、お支払予定日と支払った時刻を載せる（開単画面で予定日を出し直すため）。
     * 一覧（toDTOList）では引かない —— 1 行ごとに問い合わせが増えるので。
     */
    private void enrichPayLater(SlipDTO dto) {
        if (dto == null || dto.getId() == null || !com.scrapmetalrecycling.util.PayLaterRule.isPayLater(dto.getPaymentMethod())) return;
        com.scrapmetalrecycling.entity.PurchasePayable pp = purchasePayableMapper.findBySlipId(dto.getId());
        if (pp == null) return;
        dto.setPayLaterDueDate(pp.getDueDate());
        dto.setPayLaterPaidAt("PAID".equals(pp.getStatus()) ? pp.getPaidAt() : null);
    }

    private List<SlipDTO> toDTOList(List<Slip> slips) {
        List<SlipDTO> result = slips.stream().map(this::toDTOWithoutCash).toList();
        projectCashLinks(result);
        return result;
    }

    private void projectCashLinks(List<SlipDTO> rows) {
        if (cashBusinessLinkProjector != null) cashBusinessLinkProjector.projectSlips(rows);
    }

    private SlipDTO toDTOWithoutCash(Slip slip) {
        return SlipDTO.builder()
                .id(slip.getId())
                .slipNo(slip.getSlipNo())
                .outboundWarning(slip.getOutboundWarning())
                .transactionDate(slip.getTransactionDate())
                .customerId(slip.getCustomerId())
                .customerName(slip.getCustomerName())
                .transactionAddress(slip.getTransactionAddress())
                .transactionProfileChoice(readTransactionChoice(slip.getTransactionProfileChoice()))
                // 控え（V42）。無い伝票は enrichCustomerFacts が現在のマスタから推定して埋める
                .customerCategory(slip.getCustomerCategory())
                .plateNo(slip.getPlateNo())
                .region(slip.getRegion())
                .plateRegion(slip.getPlateRegion())
                .plateClass(slip.getPlateClass())
                .plateKana(slip.getPlateKana())
                .operatorName(slip.getOperatorName())
                .remarks(slip.getRemarks())
                .totalNetWeight(slip.getTotalNetWeight())
                .totalAmount(slip.getTotalAmount())
                .taxAmount(slip.getTaxAmount())
                // 税率(V25)は保存値をそのまま返す。NULL を 10.00 で埋めない —
                // 埋めると画面がそれを明示値として送り返し、旧伝票(内税で確定済み)が
                // 再保存だけで外税に化ける。表示の既定は読み手が displayRate で被せる
                .taxRate(slip.getTaxRate())
                .slipType(slip.getSlipType() != null ? slip.getSlipType() : "PURCHASE")
                .salePriceTaxMode(SaleOrderPriceTaxMode.storedMode(slip))
                .legacyMixedSalePriceTaxMode(SaleOrderPriceTaxMode.isLegacyMixed(slip))
                .status(slip.getStatus())
                .paymentType(slip.getPaymentType())
                .paymentMethod(slip.getPaymentMethod() != null ? slip.getPaymentMethod() : "CASH")
                .printedAt(slip.getPrintedAt())
                .ledgerConfirmedAt(slip.getLedgerConfirmedAt())
                .saleConfirmedAt(slip.getSaleConfirmedAt())
                .cancelledAt(slip.getCancelledAt())
                .cancelledBy(slip.getCancelledBy())
                .cancelReason(slip.getCancelReason())
                // 情報未提供の差し引き（扣税・V103）。画面の小札はこの 4 つで描く。
                // 🔴 deductionLockedAt を返さないと「固まっている」が画面に出ず、
                //    押しても何も起きない釦を押せるように見せてしまう（裁定 61-2）
                .infoProvisionStatus(slip.getInfoProvisionStatus())
                .isTest(slip.getIsTest())
                .notProvidedReason(slip.getNotProvidedReason())
                .notProvidedNote(slip.getNotProvidedNote())
                .transitionalRate(slip.getTransitionalRate())
                .deductionAmount(slip.getDeductionAmount())
                .deductionLockedAt(slip.getDeductionLockedAt())
                .everPrinted(SlipDeletionRule.printedByColumns(slip))
                .version(slip.getVersion())
                .continuationOfSlipId(slip.getContinuationOfSlipId())
                .splitGroupKey(slip.getSplitGroupKey())
                .printedTradeName(slip.getPrintedTradeName())
                .invoiceNumberSuppressed(slip.getInvoiceNumberSuppressed())
                .excelProvisionalNo(slip.getExcelProvisionalNo())
                .excelProvisionalConflict(slip.getExcelProvisionalConflict())
                .items(slip.getItems().stream()
                        .map(this::itemToDTO)
                        .collect(Collectors.toList()))
                .build();
    }

    private SlipItemDTO itemToDTO(SlipItem item) {
        return SlipItemDTO.builder()
                .id(item.getId())
                .lineNo(item.getLineNo())
                .productId(item.getProductId())
                .productName(item.getProductName())
                .grossWeight(item.getGrossWeight())
                .emptyWeight(item.getEmptyWeight())
                .dustRate(item.getDustRate())
                .dustDeduction(item.getDustDeduction())
                .weightDeduction(item.getWeightDeduction())
                .netWeight(item.getNetWeight())
                .unitPrice(item.getUnitPrice())
                .priceTaxMode(PriceTaxMode.normalize(item.getPriceTaxMode()))
                .amount(item.getAmount())
                .unit(item.getUnit())
                .taxMaterialClassification(item.getTaxMaterialClassification())
                .taxMaterialClassificationSource(item.getTaxMaterialClassificationSource())
                .taxMaterialOriginalClassification(item.getTaxMaterialOriginalClassification())
                .taxMaterialOverrideReason(item.getTaxMaterialOverrideReason())
                .taxMaterialOverriddenBy(item.getTaxMaterialOverriddenBy())
                .taxMaterialOverriddenAt(item.getTaxMaterialOverriddenAt())
                .grossScaleSource(item.getGrossScaleSource())
                .grossScaleValue(item.getGrossScaleValue())
                .grossScaleTakeId(item.getGrossScaleTakeId())
                .tareScaleSource(item.getTareScaleSource())
                .tareScaleValue(item.getTareScaleValue())
                .tareScaleTakeId(item.getTareScaleTakeId())
                .build();
    }
}
