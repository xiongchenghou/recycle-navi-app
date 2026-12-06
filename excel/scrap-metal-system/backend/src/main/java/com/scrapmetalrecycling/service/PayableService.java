package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.PayableDTO;
import com.scrapmetalrecycling.dto.BankReconciliationDTO;
import com.scrapmetalrecycling.dto.BankReconciliationRequest;
import com.scrapmetalrecycling.dto.PayablePaymentDTO;
import com.scrapmetalrecycling.dto.PayablePaymentRequest;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerPrepaidBalance;
import com.scrapmetalrecycling.entity.PurchasePayable;
import com.scrapmetalrecycling.entity.PurchasePayment;
import com.scrapmetalrecycling.entity.PurchasePaymentAllocation;
import com.scrapmetalrecycling.entity.PurchasePaymentReconciliation;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.CustomerPrepaidBalanceMapper;
import com.scrapmetalrecycling.mapper.PurchasePayableMapper;
import com.scrapmetalrecycling.mapper.PurchasePaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.PurchasePaymentMapper;
import com.scrapmetalrecycling.mapper.PurchasePaymentReconciliationMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 買掛金（purchase payables）サービス — V7 / F1会計基盤
 *
 * 消込ルール:
 *   - 明示配分: 各買掛金の残額・支払プール（支払額 + usePrepaid時の前払残高）を超えないこと
 *   - 自動配分: 支払期日の古い順（oldest-due-first）に貪欲配分
 *   - 過払い: 前払残高（customer_prepaid_balances）へ繰越
 *   - 取消: 配分逆向 + 前払逆向。繰越済み前払が既に消費されている場合は拒否
 *
 * 監査: SlipAuditService は伝票（slip_id/slip_no）専用スキーマのため流用せず、
 *       操作者付き log.info で記録する（シンプル方針）。
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class PayableService {

    private final PurchasePayableMapper payableMapper;
    private final PurchasePaymentMapper paymentMapper;
    private final PurchasePaymentReconciliationMapper reconciliationMapper;
    private final PurchasePaymentAllocationMapper allocationMapper;
    private final CustomerPrepaidBalanceMapper prepaidMapper;
    private final CustomerMapper customerMapper;
    private final SlipMapper slipMapper;

    @Autowired
    private CashBusinessLinkProjector cashBusinessLinkProjector;

    /** 振込先を法定台帳へ書く（V127）。⚠️ 構築子を増やさない（2 つ書くと Spring が起きない・既存の単体テストも壊れる） */
    @Autowired
    private SlipLegalLedgerService legalLedger;

    private static final Set<String> OPEN_STATUSES = Set.of("UNPAID", "PARTIAL");
    private static final Set<String> VALID_PAYMENT_METHODS = Set.of("CASH", "TRANSFER");

    private static BigDecimal nz(BigDecimal v) {
        return v != null ? v : BigDecimal.ZERO;
    }

    // ========== 一覧 ==========

    @Transactional(readOnly = true)
    public List<PayableDTO> list(String status, Long customerId, LocalDate dueFrom, LocalDate dueTo) {
        List<PayableDTO> rows = payableMapper.findWithSlipNo(status, customerId, dueFrom, dueTo);
        LocalDate today = LocalDate.now();
        for (PayableDTO row : rows) {
            BigDecimal amount = nz(row.getAmount());
            BigDecimal paid = nz(row.getPaidAmount());
            row.setAmount(amount);
            row.setPaidAmount(paid);
            row.setRemaining(amount.subtract(paid));
            row.setOverdue(row.getStatus() != null
                    && OPEN_STATUSES.contains(row.getStatus())
                    && row.getDueDate() != null
                    && row.getDueDate().isBefore(today));
            // P1: 元伝票が作廃・削除された行に印を付ける。一覧が伝票状態を見ていなかった
            //     ことが事故の本体だった（幽霊行が普通の未払と同じ顔で並んでいた）。
            //     slipStatus が null なのは旧サーバー応答を想定した防御。
            String slipStatus = row.getSlipStatus();
            row.setSlipVoided(slipStatus == null
                    || "VOID".equals(slipStatus)
                    || "DELETED".equals(slipStatus));
        }
        return rows;
    }

    // ========== サマリー（ダッシュボードバッジ用） ==========

    /** 期限から何日過ぎたら「長く超過」（ホームで赤）とするか。8 日目から（大王 11-06 卡①：1〜7 日は黄）。 */
    static final int OVERDUE_LONG_DAYS = 8;

    /**
     * 契約: {unpaidCount, unpaidAmount, partialCount, partialAmount,
     *        overdueCount, overdueAmount, overdueLongCount, overdueLongAmount（うち 8 日以上）,
     *        dueTodayCount, dueTodayAmount, prepaidTotal,
     *        detachedCount, detachedAmount, detachedPaidAmount}
     * ※ 各 *Amount は残額（amount - paid_amount）ベース。CANCELLED は除外。
     *
     * <p>P1: detached* は「元伝票が作廃・削除された未決済買掛金」。findOpen は
     * これを返さないので通常の集計には入らない。集計から外すだけだと消えた金が
     * どこにも現れないため、別枠で件数・未払残・<b>裏付けの無い支払済額</b>を返す。
     * detachedPaidAmount がゼロでない＝どの仕入にも対応しない支払が存在する、という意味。</p>
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getSummary() {
        List<PurchasePayable> open = payableMapper.findOpen(null);
        LocalDate today = LocalDate.now();

        long unpaidCount = 0, partialCount = 0, overdueCount = 0, dueTodayCount = 0, overdueLongCount = 0;
        BigDecimal overdueLongAmount = BigDecimal.ZERO;
        // 超過 8 日以上（期限 < 今日 − 7 日）。ホームで赤（1〜7 日は黄）——大王 11-06 卡①
        LocalDate longBefore = today.minusDays(OVERDUE_LONG_DAYS - 1L);
        BigDecimal unpaidAmount = BigDecimal.ZERO;
        BigDecimal partialAmount = BigDecimal.ZERO;
        BigDecimal overdueAmount = BigDecimal.ZERO;
        BigDecimal dueTodayAmount = BigDecimal.ZERO;

        for (PurchasePayable p : open) {
            BigDecimal remaining = nz(p.getAmount()).subtract(nz(p.getPaidAmount()));
            if ("UNPAID".equals(p.getStatus())) {
                unpaidCount++;
                unpaidAmount = unpaidAmount.add(remaining);
            } else if ("PARTIAL".equals(p.getStatus())) {
                partialCount++;
                partialAmount = partialAmount.add(remaining);
            }
            if (p.getDueDate() != null && p.getDueDate().isBefore(today)) {
                overdueCount++;
                overdueAmount = overdueAmount.add(remaining);
                if (p.getDueDate().isBefore(longBefore)) {
                    overdueLongCount++;
                    overdueLongAmount = overdueLongAmount.add(remaining);
                }
            } else if (p.getDueDate() != null && p.getDueDate().isEqual(today)) {
                dueTodayCount++;
                dueTodayAmount = dueTodayAmount.add(remaining);
            }
        }

        // P1: 根拠を失った買掛金（元伝票が作廃・削除済み）を別枠で可視化する
        long detachedCount = 0;
        BigDecimal detachedAmount = BigDecimal.ZERO;
        BigDecimal detachedPaidAmount = BigDecimal.ZERO;
        for (PurchasePayable p : payableMapper.findDetachedOpen()) {
            detachedCount++;
            detachedAmount = detachedAmount.add(nz(p.getAmount()).subtract(nz(p.getPaidAmount())));
            detachedPaidAmount = detachedPaidAmount.add(nz(p.getPaidAmount()));
        }

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("unpaidCount", unpaidCount);
        summary.put("unpaidAmount", unpaidAmount);
        summary.put("partialCount", partialCount);
        summary.put("partialAmount", partialAmount);
        summary.put("overdueCount", overdueCount);
        summary.put("overdueAmount", overdueAmount);
        summary.put("overdueLongCount", overdueLongCount);
        summary.put("overdueLongAmount", overdueLongAmount);
        summary.put("dueTodayCount", dueTodayCount);
        summary.put("dueTodayAmount", dueTodayAmount);
        summary.put("detachedCount", detachedCount);
        summary.put("detachedAmount", detachedAmount);
        summary.put("detachedPaidAmount", detachedPaidAmount);
        summary.put("prepaidTotal", nz(prepaidMapper.sumBalances()));
        return summary;
    }

    // ========== 支払履歴 ==========

    @Transactional(readOnly = true)
    public List<PayablePaymentDTO> listPayments(Long customerId, LocalDate from, LocalDate to) {
        List<PayablePaymentDTO> rows = paymentMapper.findByFilter(customerId, from, to).stream()
                .map(this::toPaymentDTOWithoutCash)
                .collect(Collectors.toList());
        projectCashLinks(rows);
        return rows;
    }

    // ========== 銀行明細との照合 ==========

    @Transactional(readOnly = true)
    public List<BankReconciliationDTO> listBankReconciliation(LocalDate from, LocalDate to) {
        return reconciliationMapper.findChecklist(from, to);
    }

    /**
     * 振込支払の金額と銀行明細の金額を照合する。元の支払行は一切更新せず、
     * 再照合も追記するため、以前の判断を後から消せない。
     */
    public BankReconciliationDTO reconcileBankPayment(Long paymentId,
                                                       BankReconciliationRequest request,
                                                       String jwtOperator) {
        PurchasePayment payment = paymentMapper.selectByIdForUpdate(paymentId);
        if (payment == null) {
            throw new ResourceNotFoundException("支払記録が見つかりません: " + paymentId);
        }
        if (!"TRANSFER".equals(payment.getMethod())) {
            throw new IllegalArgumentException("銀行照合できるのは振込支払だけです");
        }
        BigDecimal statementAmount = request != null ? request.getStatementAmount() : null;
        if (statementAmount == null || statementAmount.signum() < 0
                || statementAmount.stripTrailingZeros().scale() > 0) {
            throw new IllegalArgumentException("銀行明細額は0以上の整数円で指定してください");
        }
        String operator = jwtOperator != null ? jwtOperator.trim() : "";
        if (operator.isEmpty()) {
            throw new IllegalStateException("照合担当者を確認できません。ログインし直してください");
        }
        // 取消済み支払は銀行から出ていないのが正しいため、照合上の期待額は0円。
        // 元の記録額は一覧の recordedAmount で別に見せる。
        BigDecimal systemAmount = "ACTIVE".equals(payment.getStatus())
                ? nz(payment.getAmount()) : BigDecimal.ZERO;
        BigDecimal difference = statementAmount.subtract(systemAmount);
        String note = request.getNote() != null ? request.getNote().trim() : null;
        if (note != null && note.length() > 255) {
            throw new IllegalArgumentException("差異メモは255文字以内で入力してください");
        }
        String outcome = difference.signum() == 0 ? "MATCHED" : "DIFFERENCE";
        if ("DIFFERENCE".equals(outcome) && (note == null || note.isBlank())) {
            throw new IllegalArgumentException("差異がある場合は理由または次の処理を入力してください");
        }
        LocalDateTime now = LocalDateTime.now();
        reconciliationMapper.insert(PurchasePaymentReconciliation.builder()
                .paymentId(paymentId)
                .systemAmount(systemAmount)
                .statementAmount(statementAmount)
                .differenceAmount(difference)
                .outcome(outcome)
                .note(note == null || note.isBlank() ? null : note)
                .reconciledBy(operator)
                .reconciledAt(now)
                .build());

        log.info("銀行支払照合: paymentId={} outcome={} difference={} operator={}",
                paymentId, outcome, difference, operator);
        return reconciliationMapper.findOne(paymentId);
    }

    // ========== 支払記録 ==========

    /**
     * 支払記録 + 消込（トランザクション）。
     * @param jwtOperator JWTコンテキストの操作者。存在する場合は常にこちらを使用し、
     *                    リクエストボディの operatorName はJWT属性がない場合のみのフォールバック
     *                    （Fix9: 操作者なりすまし防止）
     */
    public PayablePaymentDTO recordPayment(PayablePaymentRequest req, String jwtOperator) {
        // ---- 基本検証（マッパー呼び出し前） ----
        if (req.getCustomerId() == null) {
            throw new IllegalArgumentException("customerId は必須です");
        }
        if (req.getAmount() == null || req.getAmount().compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("amount は0より大きい値を指定してください");
        }
        String method = (req.getMethod() == null || req.getMethod().isBlank())
                ? "TRANSFER" : req.getMethod();
        if (!VALID_PAYMENT_METHODS.contains(method)) {
            throw new IllegalArgumentException(
                    "method は CASH/TRANSFER のいずれかを指定してください: " + method);
        }
        LocalDate paymentDate = req.getPaymentDate() != null ? req.getPaymentDate() : LocalDate.now();
        // Fix9: JWT由来の操作者を優先。ボディの operatorName はフォールバック専用
        String operator = (jwtOperator != null && !jwtOperator.isBlank())
                ? jwtOperator : req.getOperatorName();

        // ---- 顧客の存在検証（Fix10: 一切の書き込み前に404） ----
        //      V12/F4: 統合済み顧客IDで来た場合は現役の統合先へ解決する。
        //      解決せずに書くと、誰にも見えない顧客の下に前払残高・支払記録が積まれ、
        //      金が行方不明になる。古いIDを握った画面・ブックマークを弾くより、
        //      統合先に寄せるほうが現場を止めない。
        Customer customer = resolveLiveCustomer(req.getCustomerId());
        req.setCustomerId(customer.getId());
        String customerName = customer.getName();

        // ---- 前払残高: 消費（usePrepaid）時のみ行ロックして読む（Fix4: 並行二重消費防止） ----
        boolean usePrepaid = Boolean.TRUE.equals(req.getUsePrepaid());
        BigDecimal prepaidBalance = BigDecimal.ZERO;
        if (usePrepaid) {
            CustomerPrepaidBalance prepaid = prepaidMapper.selectForUpdate(req.getCustomerId());
            prepaidBalance = prepaid != null ? nz(prepaid.getBalance()) : BigDecimal.ZERO;
        }
        BigDecimal pool = req.getAmount().add(prepaidBalance);

        // ---- 未決済買掛金を FOR UPDATE でロックして取得（Fix4: 並行過剰消込防止） ----
        // 明示配分の対象行も findOpen の範囲内のため同一ロックリストに含まれる
        List<PurchasePayable> openPayables = payableMapper.findOpenForUpdate(req.getCustomerId());

        // ---- 配分計画の構築（ロック取得後の残額で検証） ----
        List<PlannedAllocation> planned = buildAllocationPlan(req, openPayables, pool);

        BigDecimal allocatedTotal = planned.stream()
                .map(p -> p.amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        // 過払い分は前払残高へ、支払額超過分は前払残高から
        BigDecimal prepaidUsed = allocatedTotal.compareTo(req.getAmount()) > 0
                ? allocatedTotal.subtract(req.getAmount()) : BigDecimal.ZERO;
        BigDecimal prepaidAdded = req.getAmount().compareTo(allocatedTotal) > 0
                ? req.getAmount().subtract(allocatedTotal) : BigDecimal.ZERO;

        LocalDateTime now = LocalDateTime.now();

        // ---- 支払レコード ----
        PurchasePayment payment = PurchasePayment.builder()
                .customerId(req.getCustomerId())
                .customerName(customerName)
                .paymentDate(paymentDate)
                .method(method)
                .bankName(req.getBankName())
                .bankBranch(TransferAccount.clean(req.getBankBranch()))
                .accountType(TransferAccount.clean(req.getAccountType()))
                .accountNumber(TransferAccount.clean(req.getAccountNumber()))
                .accountHolder(TransferAccount.clean(req.getAccountHolder()))
                .amount(req.getAmount())
                .note(req.getNote())
                .operatorName(operator)
                .status("ACTIVE")
                .createdAt(now)
                .build();
        paymentMapper.insert(payment);

        // ---- 配分の適用 ----
        List<PayablePaymentDTO.AllocationDTO> allocationDtos = new ArrayList<>();
        for (PlannedAllocation plan : planned) {
            allocationMapper.insert(PurchasePaymentAllocation.builder()
                    .paymentId(payment.getId())
                    .payableId(plan.payable.getId())
                    .amount(plan.amount)
                    .build());

            BigDecimal newPaid = nz(plan.payable.getPaidAmount()).add(plan.amount);
            plan.payable.setPaidAmount(newPaid);
            plan.payable.setStatus(newPaid.compareTo(nz(plan.payable.getAmount())) >= 0 ? "PAID" : "PARTIAL");
            plan.payable.setUpdatedAt(now);
            payableMapper.updateById(plan.payable);

            allocationDtos.add(PayablePaymentDTO.AllocationDTO.builder()
                    .payableId(plan.payable.getId())
                    .amount(plan.amount)
                    .build());
        }

        // ---- 法定台帳の振込先（V127・施行規則 10 条）: 配分した伝票ごとに、最新の有効な振込から書き直す ----
        refreshTransferAccounts(planned.stream().map(p -> p.payable.getSlipId()).toList(), operator);

        // ---- 前払残高の更新（Fix4: 原子的デルタで lost update 排除） ----
        BigDecimal prepaidDelta = prepaidAdded.subtract(prepaidUsed);
        if (prepaidDelta.signum() != 0) {
            prepaidMapper.applyDelta(req.getCustomerId(), prepaidDelta);
        }

        log.info("買掛金支払記録: paymentId={} customerId={} amount={} method={} " +
                        "allocations={} prepaidUsed={} prepaidAdded={} operator={}",
                payment.getId(), req.getCustomerId(), req.getAmount(), method,
                planned.size(), prepaidUsed, prepaidAdded, operator);

        PayablePaymentDTO dto = toPaymentDTO(payment);
        dto.setAllocations(allocationDtos);
        dto.setPrepaidUsed(prepaidUsed);
        dto.setPrepaidAdded(prepaidAdded);
        return dto;
    }

    /** Returns the current payment projection for the replayed immutable cash source. */
    @Transactional(readOnly = true)
    public PayablePaymentDTO paymentResult(Long paymentId) {
        PurchasePayment payment = paymentMapper.selectById(paymentId);
        if (payment == null) {
            throw new CashControlException(org.springframework.http.HttpStatus.CONFLICT,
                    "CASH_LEDGER_INCOMPLETE", "現金イベントに対応する支払記録が見つかりません");
        }
        List<PurchasePaymentAllocation> allocations = allocationMapper.findByPaymentId(paymentId);
        BigDecimal allocatedTotal = allocations.stream()
                .map(PurchasePaymentAllocation::getAmount)
                .map(PayableService::nz)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal amount = nz(payment.getAmount());
        PayablePaymentDTO dto = toPaymentDTO(payment);
        dto.setAllocations(allocations.stream()
                .map(a -> PayablePaymentDTO.AllocationDTO.builder()
                        .payableId(a.getPayableId()).amount(a.getAmount()).build())
                .collect(Collectors.toList()));
        dto.setPrepaidUsed(allocatedTotal.compareTo(amount) > 0
                ? allocatedTotal.subtract(amount) : BigDecimal.ZERO);
        dto.setPrepaidAdded(amount.compareTo(allocatedTotal) > 0
                ? amount.subtract(allocatedTotal) : BigDecimal.ZERO);
        return dto;
    }

    /** 配分計画の1行（買掛金 × 配分額） */
    private static final class PlannedAllocation {
        private final PurchasePayable payable;
        private final BigDecimal amount;

        private PlannedAllocation(PurchasePayable payable, BigDecimal amount) {
            this.payable = payable;
            this.amount = amount;
        }
    }

    /**
     * 配分計画: 明示配分（検証付き）または期日古い順の自動配分。
     * findOpen は due_date ASC, id ASC で返る前提（oldest-due-first）。
     */
    private List<PlannedAllocation> buildAllocationPlan(PayablePaymentRequest req,
                                                        List<PurchasePayable> openPayables,
                                                        BigDecimal pool) {
        List<PlannedAllocation> planned = new ArrayList<>();

        // Fix5 契約: allocations == null → 自動配分（期日古い順）
        //           allocations != null（空配列含む） → 明示配分。
        //           空配列 = 「どの買掛金にも消し込まない」（全額が前払残高へ繰越）
        if (req.getAllocations() != null) {
            // ---- 明示配分 ----
            Map<Long, PurchasePayable> byId = openPayables.stream()
                    .collect(Collectors.toMap(PurchasePayable::getId, p -> p));
            Map<Long, BigDecimal> consumed = new HashMap<>();
            BigDecimal total = BigDecimal.ZERO;

            for (PayablePaymentRequest.AllocationRequest alloc : req.getAllocations()) {
                if (alloc.getPayableId() == null || alloc.getAmount() == null
                        || alloc.getAmount().compareTo(BigDecimal.ZERO) <= 0) {
                    throw new IllegalArgumentException("配分には payableId と正の amount が必要です");
                }
                PurchasePayable payable = byId.get(alloc.getPayableId());
                if (payable == null) {
                    throw new IllegalArgumentException(
                            "指定された買掛金が見つからないか、この顧客の未決済買掛金ではありません: id="
                                    + alloc.getPayableId());
                }
                BigDecimal already = consumed.getOrDefault(payable.getId(), BigDecimal.ZERO);
                BigDecimal remaining = nz(payable.getAmount())
                        .subtract(nz(payable.getPaidAmount()))
                        .subtract(already);
                if (alloc.getAmount().compareTo(remaining) > 0) {
                    throw new IllegalArgumentException(String.format(
                            "配分額が買掛金の残額を超えています（payableId=%d, 残額=%s, 配分=%s）",
                            payable.getId(), remaining, alloc.getAmount()));
                }
                consumed.put(payable.getId(), already.add(alloc.getAmount()));
                total = total.add(alloc.getAmount());
                planned.add(new PlannedAllocation(payable, alloc.getAmount()));
            }
            if (total.compareTo(pool) > 0) {
                throw new IllegalArgumentException(String.format(
                        "配分合計が支払額（+前払残高）を超えています（配分合計=%s, プール=%s）", total, pool));
            }
        } else {
            // ---- 自動配分（期日古い順） ----
            BigDecimal left = pool;
            for (PurchasePayable payable : openPayables) {
                if (left.compareTo(BigDecimal.ZERO) <= 0) break;
                BigDecimal remaining = nz(payable.getAmount()).subtract(nz(payable.getPaidAmount()));
                if (remaining.compareTo(BigDecimal.ZERO) <= 0) continue;
                BigDecimal take = left.min(remaining);
                planned.add(new PlannedAllocation(payable, take));
                left = left.subtract(take);
            }
        }
        return planned;
    }

    // ========== 支払取消（ADMIN） ==========

    public PayablePaymentDTO voidPayment(Long paymentId, String operator) {
        // Fix4: 支払行をロックして取得 — 並行二重取消はロック待ち後に
        // 現金事実または VOIDED の最新状態を観測し、下のガードで拒否される
        PurchasePayment payment = paymentMapper.selectByIdForUpdate(paymentId);
        if (payment == null) {
            throw new ResourceNotFoundException("支払記録が見つかりません: " + paymentId);
        }
        if (paymentMapper.hasCashPayoutEvent(paymentId)) {
            throw new CashControlException(org.springframework.http.HttpStatus.CONFLICT,
                    "CASH_PAYABLE_CASH_FACT_IMMUTABLE",
                    "現金支払済みの買掛金支払は取消できません。現金返還を記録してください");
        }
        if (!"ACTIVE".equals(payment.getStatus())) {
            throw new IllegalStateException("この支払は既に取消済みです（VOIDED）");
        }

        List<PurchasePaymentAllocation> allocations = allocationMapper.findByPaymentId(paymentId);
        BigDecimal allocatedTotal = allocations.stream()
                .map(PurchasePaymentAllocation::getAmount)
                .map(PayableService::nz)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal amount = nz(payment.getAmount());
        BigDecimal prepaidAdded = amount.compareTo(allocatedTotal) > 0
                ? amount.subtract(allocatedTotal) : BigDecimal.ZERO;
        BigDecimal prepaidUsed = allocatedTotal.compareTo(amount) > 0
                ? allocatedTotal.subtract(amount) : BigDecimal.ZERO;

        LocalDateTime now = LocalDateTime.now();

        // ---- 前払逆向の事前チェック（Fix4: 前払行をロックしてから拒否判定） ----
        boolean needsPrepaidOps = prepaidAdded.compareTo(BigDecimal.ZERO) > 0
                || prepaidUsed.compareTo(BigDecimal.ZERO) > 0;
        if (needsPrepaidOps) {
            CustomerPrepaidBalance prepaid = prepaidMapper.selectForUpdate(payment.getCustomerId());
            BigDecimal prepaidBalance = prepaid != null ? nz(prepaid.getBalance()) : BigDecimal.ZERO;
            if (prepaidAdded.compareTo(BigDecimal.ZERO) > 0
                    && prepaidBalance.compareTo(prepaidAdded) < 0) {
                throw new IllegalStateException(String.format(
                        "この支払で繰越した前払残高（%s円）が既に使用されているため取消できません" +
                                "（現在の前払残高: %s円）。先に前払残高を回復してください。",
                        prepaidAdded, prepaidBalance));
            }
        }

        // ---- 配分逆向: paid_amount を戻し status を再計算（Fix4: 対象行をロック） ----
        List<Long> voidedSlipIds = new ArrayList<>();
        for (PurchasePaymentAllocation alloc : allocations) {
            PurchasePayable payable = payableMapper.selectByIdForUpdate(alloc.getPayableId());
            if (payable != null) voidedSlipIds.add(payable.getSlipId());
            if (payable == null) {
                throw new IllegalStateException(
                        "配分先の買掛金が見つかりません: payableId=" + alloc.getPayableId());
            }
            BigDecimal newPaid = nz(payable.getPaidAmount()).subtract(nz(alloc.getAmount()));
            if (newPaid.compareTo(BigDecimal.ZERO) < 0) {
                newPaid = BigDecimal.ZERO;
            }
            payable.setPaidAmount(newPaid);
            if (newPaid.compareTo(BigDecimal.ZERO) == 0) {
                // Fix11: 記帳取消済み・削除済み伝票の買掛金は UNPAID で蘇生させず CANCELLED
                //（記帳取消の保留（paid>0で保持）が支払取消で paid=0 に戻ったケース）
                payable.setStatus(resolveZeroPaidStatus(payable));
            } else if (newPaid.compareTo(nz(payable.getAmount())) < 0) {
                payable.setStatus("PARTIAL");
            } else {
                payable.setStatus("PAID");
            }
            payable.setUpdatedAt(now);
            payableMapper.updateById(payable);
        }

        // ---- 前払逆向: 繰越分を回収、使用分を返却（Fix4: 原子的デルタ） ----
        if (needsPrepaidOps) {
            prepaidMapper.applyDelta(payment.getCustomerId(), prepaidUsed.subtract(prepaidAdded));
        }

        payment.setStatus("VOIDED");
        paymentMapper.updateById(payment);
        // 取り消した振込の振込先は台帳から外す（前の有効な振込があればそれへ・無ければ空＝未払）。追記はトリガーが残す
        refreshTransferAccounts(voidedSlipIds, operator);

        log.info("買掛金支払取消: paymentId={} customerId={} amount={} " +
                        "reversedAllocations={} prepaidAddedReversed={} prepaidUsedRestored={} operator={}",
                paymentId, payment.getCustomerId(), amount,
                allocations.size(), prepaidAdded, prepaidUsed, operator);

        PayablePaymentDTO dto = toPaymentDTO(payment);
        dto.setAllocations(allocations.stream()
                .map(a -> PayablePaymentDTO.AllocationDTO.builder()
                        .payableId(a.getPayableId())
                        .amount(a.getAmount())
                        .build())
                .collect(Collectors.toList()));
        return dto;
    }

    // ========== 振込先（V127・BOARD #42） ==========

    /**
     * 同じ客の<b>前回の振込先</b>（大王 2026-09-27「第二次起自动带出上次、可改」）。
     * 口座番号まで揃った最新の有効な振込。無ければ null（画面は空の欄を出す）。
     */
    @Transactional(readOnly = true)
    public PayablePaymentDTO lastTransferAccount(Long customerId) {
        Customer customer = resolveLiveCustomer(customerId);
        PurchasePayment p = paymentMapper.selectOne(new com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper<PurchasePayment>()
                .eq(PurchasePayment::getCustomerId, customer.getId())
                .eq(PurchasePayment::getMethod, "TRANSFER")
                .eq(PurchasePayment::getStatus, "ACTIVE")
                .isNotNull(PurchasePayment::getAccountNumber)
                .orderByDesc(PurchasePayment::getPaymentDate).orderByDesc(PurchasePayment::getId)
                .last("LIMIT 1"));
        if (p == null) return null;
        return PayablePaymentDTO.builder()
                .id(p.getId()).customerId(p.getCustomerId()).paymentDate(p.getPaymentDate())
                .bankName(p.getBankName()).bankBranch(p.getBankBranch()).accountType(p.getAccountType())
                .accountNumber(p.getAccountNumber()).accountHolder(p.getAccountHolder())
                .build();
    }

    /** 配分した（取り消した）伝票ごとに、法定台帳の振込先を書き直す。台帳の無い伝票は触らない */
    private void refreshTransferAccounts(List<Long> slipIds, String operator) {
        if (legalLedger == null) return;   // Mockito の単体テスト（台帳を持たない）
        for (Long slipId : new java.util.LinkedHashSet<>(slipIds)) {
            if (slipId != null) legalLedger.refreshTransferAccount(slipId, operator);
        }
    }

    // ========== 内部ヘルパー ==========

    /** 統合チェーンを辿る上限（自己参照・循環で無限ループしないための保険） */
    private static final int MERGE_CHAIN_LIMIT = 10;

    /** Reuses the write path's merge-chain resolution for cash replay identity checks. */
    Long resolveLiveCustomerId(Long customerId) {
        return resolveLiveCustomer(customerId).getId();
    }

    /**
     * 書き込み対象の顧客を「現役の1行」に解決する（V12/F4）。
     *
     * <p>統合済み顧客（merged_into_customer_id が立っている行）は通常検索から消えるので、
     * そのIDのまま支払・前払残高を書くと誰も辿り着けない場所に金が積まれる。
     * A→B→C と連鎖していても最後の現役顧客まで辿る。</p>
     *
     * @throws ResourceNotFoundException 顧客が存在しない / 統合先が辿れない場合
     */
    private Customer resolveLiveCustomer(Long customerId) {
        Customer customer = customerMapper.selectById(customerId);
        if (customer == null) {
            throw new ResourceNotFoundException("顧客が見つかりません: " + customerId);
        }
        Customer resolved = customer;
        for (int hop = 0; resolved.getMergedIntoCustomerId() != null; hop++) {
            if (hop >= MERGE_CHAIN_LIMIT) {
                throw new IllegalStateException(
                        "顧客の統合先を辿れませんでした（統合が循環している可能性があります）: " + customerId);
            }
            Long nextId = resolved.getMergedIntoCustomerId();
            Customer next = customerMapper.selectById(nextId);
            if (next == null) {
                throw new ResourceNotFoundException("統合先の顧客が見つかりません: " + nextId);
            }
            resolved = next;
        }
        if (!resolved.getId().equals(customerId)) {
            log.info("統合済み顧客IDでの書き込みを統合先へ解決: {} → {}（{}）",
                    customerId, resolved.getId(), resolved.getName());
        }
        return resolved;
    }

    /**
     * Fix11: 支払取消で paid_amount が 0 に戻った買掛金の遷移先ステータス。
     * 紐づく伝票が現に LEDGER_CONFIRMED（記帳済み）なら UNPAID（通常の未払い債務に戻る）。
     * 記帳が取消済み・伝票削除済みなら CANCELLED（債務根拠が消えているため蘇生させない）。
     */
    private String resolveZeroPaidStatus(PurchasePayable payable) {
        Slip slip = payable.getSlipId() != null ? slipMapper.selectById(payable.getSlipId()) : null;
        if (slip != null && "LEDGER_CONFIRMED".equals(slip.getStatus())) {
            return "UNPAID";
        }
        log.warn("支払取消で paid=0 に戻った買掛金は記帳根拠がないため CANCELLED にします: " +
                        "payableId={} slipId={} slipStatus={}",
                payable.getId(), payable.getSlipId(), slip != null ? slip.getStatus() : "DELETED");
        return "CANCELLED";
    }

    private PayablePaymentDTO toPaymentDTO(PurchasePayment p) {
        PayablePaymentDTO result = toPaymentDTOWithoutCash(p);
        projectCashLinks(List.of(result));
        return result;
    }

    private void projectCashLinks(List<PayablePaymentDTO> rows) {
        if (cashBusinessLinkProjector != null) cashBusinessLinkProjector.projectPayments(rows);
    }

    private PayablePaymentDTO toPaymentDTOWithoutCash(PurchasePayment p) {
        return PayablePaymentDTO.builder()
                .id(p.getId())
                .customerId(p.getCustomerId())
                .customerName(p.getCustomerName())
                .paymentDate(p.getPaymentDate())
                .method(p.getMethod())
                .bankName(p.getBankName())
                .bankBranch(p.getBankBranch())
                .accountType(p.getAccountType())
                .accountNumber(p.getAccountNumber())
                .accountHolder(p.getAccountHolder())
                .amount(p.getAmount())
                .note(p.getNote())
                .operatorName(p.getOperatorName())
                .status(p.getStatus())
                .createdAt(p.getCreatedAt())
                .build();
    }
}
