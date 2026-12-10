package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CollectionLogDTO;
import com.scrapmetalrecycling.dto.PaymentDTO;
import com.scrapmetalrecycling.dto.ReceivableShipmentDTO;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.util.ReceivableReminderStage;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

/**
 * 入金管理サービス — 売掛金・消込・督促管理
 *
 * 消込ルール:
 * - 手動消込: 指定された出荷伝票に金額を配分
 * - 自動消込(FIFO): 支払期日が古い順に自動配分
 * - 出荷伝票が全額消込されたら自動的に settled へ遷移
 * - 部分消込の場合は partial_paid へ遷移
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class PaymentService {

    private final PaymentMapper paymentMapper;
    private final PaymentAllocationMapper paymentAllocationMapper;
    private final ShipmentMapper shipmentMapper;
    private final ShipmentService shipmentService;
    private final CollectionLogMapper collectionLogMapper;
    private final InvoiceService invoiceService;
    private final CustomerMapper customerMapper;
    private final com.scrapmetalrecycling.mapper.SlipMapper slipMapper;

    /** 消込を受け付ける出荷ステータス（confirmed は消込前に自動前進させる） */
    private static final Set<String> ALLOCATABLE_STATUSES = Set.of("awaiting_payment", "partial_paid");

    /** 統合チェーンを辿る上限。循環していたら無限ループさせずに止める */
    private static final int MERGE_CHAIN_LIMIT = 10;

    /** 督促方法の許容値（collection_logs.method に CHECK 制約が無いため Service 層で守る） */
    private static final Set<String> COLLECTION_METHODS = Set.of("PHONE", "EMAIL", "VISIT", "LETTER", "FAX");

    // ========== 入金記録 ==========

    /**
     * 入金を記録する。{@code autoAllocate} が null/true なら<b>同じトランザクションで</b>
     * FIFO 消込まで行う（業主の決定: 入金は古い未収から順に充てる）。
     *
     * <p>記録と消込を1トランザクションにするのは、間で落ちると
     * 「入金は記録されたが、どの出荷に充てたか分からない」宙ぶらりんが残るため。</p>
     *
     * @param operatorFromToken JWT から取れた操作者名。null でなければ body より優先する
     *                          （body の operatorName を信じると他人の名前で記録できてしまう）
     */
    public PaymentDTO recordPayment(PaymentDTO dto, String operatorFromToken) {
        if (dto.getCustomerId() == null) {
            throw new IllegalArgumentException("入金先の顧客は必須です");
        }
        if (dto.getAmount() == null || dto.getAmount().compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("入金額は 0 より大きい必要があります");
        }
        // 名寄せで統合済みの顧客IDが渡っても、お金は現役の統合先に付ける。
        // ここを怠ると入金が「一覧に出ない顧客」の下に積もる（買掛側 Fix10 と同じ事故）。
        Customer customer = resolveLiveCustomer(dto.getCustomerId());

        String operator = (operatorFromToken != null && !operatorFromToken.isBlank())
                ? operatorFromToken : dto.getOperatorName();

        Payment payment = Payment.builder()
                .customerId(customer.getId())
                .amount(dto.getAmount())
                .paymentDate(dto.getPaymentDate() != null ? dto.getPaymentDate() : JstBusinessDate.today())
                .paymentMethod(dto.getPaymentMethod() != null ? dto.getPaymentMethod() : "BANK_TRANSFER")
                .evidenceFile(dto.getEvidenceFile())
                .notes(dto.getNotes())
                .operatorName(operator)
                .status("ACTIVE")
                .createdAt(LocalDateTime.now())
                .build();

        paymentMapper.insert(payment);
        log.info("入金記録: customerId={} ({}), amount={}, method={}",
                payment.getCustomerId(), customer.getName(), payment.getAmount(), payment.getPaymentMethod());

        // 既定で FIFO 自動消込。明示的に false を渡したときだけ手動消込に回す
        if (!Boolean.FALSE.equals(dto.getAutoAllocate())) {
            autoAllocate(payment.getId());
        }
        return toDTO(paymentMapper.selectById(payment.getId()));
    }

    /** 後方互換: 操作者をトークンから取れない経路 */
    public PaymentDTO recordPayment(PaymentDTO dto) {
        return recordPayment(dto, null);
    }

    /**
     * 統合済み顧客IDを現役の統合先へ解決する（買掛側 PayableService と同一実装）。
     * 名寄せ（52行→9社）を実施済みなので、古いIDが渡ってくる経路は現実に存在する。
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
            log.info("統合済み顧客IDでの入金を統合先へ解決: {} → {}（{}）",
                    customerId, resolved.getId(), resolved.getName());
        }
        return resolved;
    }

    // ========== 手動消込 ==========

    public PaymentDTO manualAllocate(Long paymentId, List<PaymentDTO.AllocationRequest> allocations) {
        Payment payment = paymentMapper.lockById(paymentId);   // 取消・配分を直すと同じ錠（状態と充当済みを読む前に）
        if (payment == null) {
            throw new ResourceNotFoundException("入金記録が見つかりません: " + paymentId);
        }
        // 取消済みの入金は消込を拒否する。void は消込行を物理削除するため、取消済みの
        // 入金は「全額未充当」に見える — 陳旧タブの「充当」からここへ届くと、
        // 取り消したはずの金で出荷が settled になり請求書にもロールアップされる。
        if ("VOIDED".equals(payment.getStatus())) {
            throw new IllegalStateException("取消済みの入金には消込できません: " + paymentId);
        }

        BigDecimal alreadyAllocated = paymentAllocationMapper.sumAllocatedByPaymentId(paymentId);
        BigDecimal available = payment.getAmount().subtract(alreadyAllocated);

        BigDecimal totalRequested = allocations.stream()
                .map(PaymentDTO.AllocationRequest::getAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        // IllegalStateException = 409 + 文言透過。生 RuntimeException だと 500 +
        // 「サーバーエラー」に化けて、画面側の「入金は記録済み」案内が理由ごと潰れる
        if (totalRequested.compareTo(available) > 0) {
            throw new IllegalStateException(
                    String.format("消込金額が入金の残高を超えています: 要求=%s, 残高=%s", totalRequested, available));
        }

        for (PaymentDTO.AllocationRequest req : allocations) {
            // 🔒 残高を読む前に出荷の行を取る（改単の守門と同じ行。判断と書き込みの間に額が動かない）
            Shipment shipment = shipmentMapper.lockById(req.getShipmentId());
            if (shipment == null) {
                throw new ResourceNotFoundException("出荷伝票が見つかりません: " + req.getShipmentId());
            }

            // ステータスガード: confirmed は消込前に awaiting_payment へ自動前進させる。
            // （旧: 任意ステータスに消込できたが updatePaymentStatus が
            //   awaiting_payment/partial_paid しか処理せず、confirmed のまま取り残されていた）
            if ("confirmed".equals(shipment.getStatus())) {
                shipmentService.ensureAwaitingPayment(shipment.getId());
                shipment.setStatus("awaiting_payment");
            }
            if (!ALLOCATABLE_STATUSES.contains(shipment.getStatus())) {
                throw new IllegalStateException(String.format(
                        "出荷伝票 %s は消込できない状態です（現状: %s）。入金待ちの出荷のみ消込可能です。",
                        shipment.getShipmentNo(), shipment.getStatus()));
            }

            // 出荷伝票の未消込残高チェック
            BigDecimal shipmentPaid = paymentAllocationMapper.sumAllocatedByShipmentId(req.getShipmentId());
            BigDecimal shipmentDue = shipment.getTotalInclTax() != null ? shipment.getTotalInclTax() : BigDecimal.ZERO;
            BigDecimal shipmentRemaining = shipmentDue.subtract(shipmentPaid);

            if (req.getAmount().compareTo(shipmentRemaining) > 0) {
                throw new IllegalStateException(
                        String.format("出荷伝票 %s の未払い残高(%s)を超えています: %s",
                                shipment.getShipmentNo(), shipmentRemaining, req.getAmount()));
            }

            PaymentAllocation allocation = PaymentAllocation.builder()
                    .paymentId(paymentId)
                    .shipmentId(req.getShipmentId())
                    .allocatedAmount(req.getAmount())
                    .createdAt(LocalDateTime.now())
                    .build();
            paymentAllocationMapper.insert(allocation);

            // 出荷伝票の支払ステータス自動遷移
            shipmentService.updatePaymentStatus(req.getShipmentId());

            // 請求書への入金ロールアップ（請求書紐付きの場合のみ）
            rollUpToInvoice(req.getShipmentId());
        }

        log.info("手動消込: paymentId={}, allocations={}", paymentId, allocations.size());
        return toDTO(payment);
    }

    // ========== 自動消込 (FIFO) ==========

    /**
     * 入金が残より少なかった差額を「振込手数料として締める」（売鉄記録 裁定 261③・V210）。同じ入金の下へ {@code kind='FEE'} の行を置き、
     * 出荷の入金状態と請求書の入金額を引き直す。<b>額が「残 − 入金額」と合うか・1 組か・人が選んだかは呼び手が確かめる</b>
     * （{@link SalesInspectionService#recordPayment}）。ここは出荷の残を超えないことだけ守る。
     * 入金の側の充当合計（{@code sumAllocatedByPaymentId}）には数えないので、入金の額を超えて「充てた」ことにはならない。
     */
    public void closeShortAsFee(Long paymentId, List<PaymentDTO.AllocationRequest> fees) {
        Payment payment = paymentMapper.lockById(paymentId);   // 取消・配分を直すと同じ錠（状態と充当済みを読む前に）
        if (payment == null) throw new ResourceNotFoundException("入金記録が見つかりません: " + paymentId);
        if ("VOIDED".equals(payment.getStatus())) throw new IllegalStateException("取消済みの入金には手数料を付けられません: " + paymentId);
        for (PaymentDTO.AllocationRequest req : fees) {
            if (req.getAmount() == null || req.getAmount().signum() <= 0) continue;
            Shipment shipment = shipmentMapper.lockById(req.getShipmentId());
            if (shipment == null) throw new ResourceNotFoundException("出荷伝票が見つかりません: " + req.getShipmentId());
            if (!ALLOCATABLE_STATUSES.contains(shipment.getStatus())) {
                throw new IllegalStateException(String.format("出荷伝票 %s は締められない状態です（現状: %s）",
                        shipment.getShipmentNo(), shipment.getStatus()));
            }
            BigDecimal due = shipment.getTotalInclTax() != null ? shipment.getTotalInclTax() : BigDecimal.ZERO;
            BigDecimal rest = due.subtract(paymentAllocationMapper.sumAllocatedByShipmentId(req.getShipmentId()));
            if (req.getAmount().compareTo(rest) > 0) {
                throw new IllegalStateException(String.format("出荷伝票 %s の残り(%s)を超えて締められません: %s",
                        shipment.getShipmentNo(), rest, req.getAmount()));
            }
            paymentAllocationMapper.insert(PaymentAllocation.builder()
                    .paymentId(paymentId).shipmentId(req.getShipmentId()).allocatedAmount(req.getAmount())
                    .kind(PaymentAllocation.KIND_FEE).createdAt(LocalDateTime.now()).build());
            shipmentService.updatePaymentStatus(req.getShipmentId());
            rollUpToInvoice(req.getShipmentId());
        }
        log.info("振込手数料として締めた: paymentId={}, 出荷={}件", paymentId, fees.size());
    }

    public PaymentDTO autoAllocate(Long paymentId) {
        Payment payment = paymentMapper.lockById(paymentId);   // 取消・配分を直すと同じ錠（状態と充当済みを読む前に）
        if (payment == null) {
            throw new ResourceNotFoundException("入金記録が見つかりません: " + paymentId);
        }
        // manualAllocate と同じガード（recordPayment 直後の呼び出しは常に ACTIVE なので無害）
        if ("VOIDED".equals(payment.getStatus())) {
            throw new IllegalStateException("取消済みの入金には消込できません: " + paymentId);
        }

        BigDecimal alreadyAllocated = paymentAllocationMapper.sumAllocatedByPaymentId(paymentId);
        BigDecimal remaining = payment.getAmount().subtract(alreadyAllocated);

        if (remaining.compareTo(BigDecimal.ZERO) <= 0) {
            log.info("入金は既に全額消込済み: paymentId={}", paymentId);
            return toDTO(payment);
        }

        // 同一顧客の未決済出荷伝票を支払期日順に取得（FIFO）
        List<Shipment> unpaidShipments = shipmentMapper.findUnpaidByCustomerId(payment.getCustomerId());

        for (Shipment listed : unpaidShipments) {
            if (remaining.compareTo(BigDecimal.ZERO) <= 0) break;
            // 🔒 一覧は錠なしの読み取り。額を決める前に行を取り直す（改単で額が動いていれば最新の額・状態で判断する）
            Shipment shipment = shipmentMapper.lockById(listed.getId());
            if (shipment == null || !ALLOCATABLE_STATUSES.contains(shipment.getStatus())) continue;

            BigDecimal shipmentPaid = paymentAllocationMapper.sumAllocatedByShipmentId(shipment.getId());
            BigDecimal shipmentDue = shipment.getTotalInclTax() != null ? shipment.getTotalInclTax() : BigDecimal.ZERO;
            BigDecimal shipmentRemaining = shipmentDue.subtract(shipmentPaid);

            if (shipmentRemaining.compareTo(BigDecimal.ZERO) <= 0) continue;

            // 消込額 = min(入金残高, 出荷残高)
            BigDecimal allocAmount = remaining.min(shipmentRemaining);

            PaymentAllocation allocation = PaymentAllocation.builder()
                    .paymentId(paymentId)
                    .shipmentId(shipment.getId())
                    .allocatedAmount(allocAmount)
                    .createdAt(LocalDateTime.now())
                    .build();
            paymentAllocationMapper.insert(allocation);

            remaining = remaining.subtract(allocAmount);

            // 出荷伝票の支払ステータス自動遷移
            shipmentService.updatePaymentStatus(shipment.getId());

            // 請求書への入金ロールアップ（請求書紐付きの場合のみ）
            rollUpToInvoice(shipment.getId());

            log.info("FIFO消込: paymentId={}, shipmentId={}, amount={}",
                    paymentId, shipment.getId(), allocAmount);
        }

        return toDTO(payment);
    }

    /** 消込結果を紐付く請求書へロールアップ（失敗しても消込自体は成立させる） */
    private void rollUpToInvoice(Long shipmentId) {
        try {
            invoiceService.rollUpPaymentToInvoice(shipmentId);
        } catch (Exception e) {
            log.warn("請求書への入金ロールアップに失敗: shipmentId={}, error={}", shipmentId, e.getMessage());
        }
    }

    // ========== 残高・滞納 ==========

    @Transactional(readOnly = true)
    public Map<String, Object> getCustomerBalance(Long customerId) {
        List<Shipment> unpaid = shipmentMapper.findUnpaidByCustomerId(customerId);

        BigDecimal totalDue = BigDecimal.ZERO;
        BigDecimal totalPaid = BigDecimal.ZERO;
        int unpaidCount = 0;

        for (Shipment s : unpaid) {
            BigDecimal due = s.getTotalInclTax() != null ? s.getTotalInclTax() : BigDecimal.ZERO;
            BigDecimal paid = paymentAllocationMapper.sumAllocatedByShipmentId(s.getId());
            totalDue = totalDue.add(due);
            totalPaid = totalPaid.add(paid);
            unpaidCount++;
        }

        Map<String, Object> result = new HashMap<>();
        result.put("customerId", customerId);
        result.put("totalDue", totalDue);
        result.put("totalPaid", totalPaid);
        result.put("balance", totalDue.subtract(totalPaid));
        result.put("unpaidShipmentCount", unpaidCount);
        return result;
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> getOverdueShipments(Long customerId) {
        List<Shipment> unpaid = shipmentMapper.findUnpaidByCustomerId(customerId);
        LocalDate today = JstBusinessDate.today();

        List<Map<String, Object>> result = new ArrayList<>();
        for (Shipment s : unpaid) {
            if (s.getPaymentDueDate() == null || !s.getPaymentDueDate().isBefore(today)) {
                continue; // 期限内はスキップ
            }

            BigDecimal due = s.getTotalInclTax() != null ? s.getTotalInclTax() : BigDecimal.ZERO;
            BigDecimal paid = paymentAllocationMapper.sumAllocatedByShipmentId(s.getId());
            BigDecimal unpaidAmount = due.subtract(paid);

            long daysOverdue = java.time.temporal.ChronoUnit.DAYS.between(s.getPaymentDueDate(), today);

            // 画面・通知と同じ境界を使う。この端点は「超過」だけを返すため、
            // UPCOMING / DUE_TODAY はここには現れず WARN / ALERT / SEVERE の3値になる。
            String severity = ReceivableReminderStage
                    .fromDaysUntil(-daysOverdue, 0).name();

            Map<String, Object> entry = new HashMap<>();
            entry.put("shipmentId", s.getId());
            entry.put("shipmentNo", s.getShipmentNo());
            entry.put("shipmentDate", s.getShipmentDate());
            entry.put("totalInclTax", due);
            entry.put("paidAmount", paid);
            entry.put("unpaidAmount", unpaidAmount);
            entry.put("paymentDueDate", s.getPaymentDueDate());
            entry.put("daysOverdue", daysOverdue);
            entry.put("severity", severity);
            result.add(entry);
        }

        return result;
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> getOverdueSummary() {
        return shipmentMapper.getOverdueSummary();
    }

    // ========== 督促記録 ==========

    /**
     * 督促記録の追加。
     *
     * @param operatorFromToken JWT から取れた操作者名。null でなければ body より優先
     *                          （入金記録と同じなりすまし防止）
     */
    public CollectionLogDTO addCollectionLog(CollectionLogDTO dto, String operatorFromToken) {
        if (dto.getCustomerId() == null) {
            throw new IllegalArgumentException("督促先の顧客は必須です");
        }
        if (dto.getMethod() == null || !COLLECTION_METHODS.contains(dto.getMethod())) {
            throw new IllegalArgumentException(
                    "督促方法が不正です（PHONE/EMAIL/VISIT/LETTER/FAX）: " + dto.getMethod());
        }
        // 統合済みの顧客IDに記録すると買主別一覧から見えなくなる（入金側と同じ事故形態）
        Customer customer = resolveLiveCustomer(dto.getCustomerId());
        String operator = (operatorFromToken != null && !operatorFromToken.isBlank())
                ? operatorFromToken : dto.getOperatorName();

        CollectionLog log = CollectionLog.builder()
                .customerId(customer.getId())
                .shipmentId(dto.getShipmentId())
                .actionDate(dto.getActionDate() != null ? dto.getActionDate() : JstBusinessDate.today())
                .method(dto.getMethod())
                .content(dto.getContent())
                .response(dto.getResponse())
                .nextAction(dto.getNextAction())
                .operatorName(operator)
                .createdAt(LocalDateTime.now())
                .build();

        collectionLogMapper.insert(log);
        return toCollectionLogDTO(log);
    }

    /** 後方互換: 操作者をトークンから取れない経路 */
    public CollectionLogDTO addCollectionLog(CollectionLogDTO dto) {
        return addCollectionLog(dto, null);
    }

    /** 全顧客の最新督促記録（買主別ワークベンチの「要フォロー」判定用。顧客につき1行） */
    @Transactional(readOnly = true)
    public List<CollectionLogDTO> getLatestCollectionLogs() {
        return collectionLogMapper.findLatestPerCustomer().stream()
                .map(this::toCollectionLogDTO)
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public List<CollectionLogDTO> getCollectionLogs(Long customerId) {
        return collectionLogMapper.findByCustomerId(customerId).stream()
                .map(this::toCollectionLogDTO)
                .collect(Collectors.toList());
    }

    // ========== 顧客別入金一覧 ==========

    @Transactional(readOnly = true)
    public List<PaymentDTO> getCustomerPayments(Long customerId) {
        return paymentMapper.findByCustomerId(customerId).stream()
                .map(this::toDTO)
                .collect(Collectors.toList());
    }

    // ========== DTO変換 ==========

    private PaymentDTO toDTO(Payment p) {
        BigDecimal allocated = paymentAllocationMapper.sumAllocatedByPaymentId(p.getId());
        BigDecimal unallocated = p.getAmount().subtract(allocated);

        // 表示用の買主名。入金は名前のスナップショットを持たないのでマスタから引く。
        // 履歴は LIMIT 500 の兜底があり、点査の N+1 でも実運用（月 30-40 件）では無害
        Customer customer = customerMapper.selectById(p.getCustomerId());

        // 内訳は通帳の入金を充てた分だけ（振込手数料として締めた FEE の行は備考の一言で言う・合計の allocatedTotal と揃える）
        List<PaymentAllocation> allocs = paymentAllocationMapper.findByPaymentId(p.getId()).stream()
                .filter(a -> !PaymentAllocation.KIND_FEE.equals(a.getKind())).toList();
        List<PaymentDTO.AllocationDTO> allocDtos = allocs.stream().map(a -> {
            Shipment shipment = shipmentMapper.selectById(a.getShipmentId());
            return PaymentDTO.AllocationDTO.builder()
                    .id(a.getId())
                    .shipmentId(a.getShipmentId())
                    .shipmentNo(shipment != null ? shipment.getShipmentNo() : null)
                    .allocatedAmount(a.getAllocatedAmount())
                    .createdAt(a.getCreatedAt())
                    .build();
        }).collect(Collectors.toList());

        return PaymentDTO.builder()
                .id(p.getId())
                .customerId(p.getCustomerId())
                .customerName(customer != null ? customer.getName() : null)
                .amount(p.getAmount())
                .paymentDate(p.getPaymentDate())
                .paymentMethod(p.getPaymentMethod())
                .evidenceFile(p.getEvidenceFile())
                .notes(p.getNotes())
                .operatorName(p.getOperatorName())
                .status(p.getStatus())
                .voidedAt(p.getVoidedAt())
                .voidedBy(p.getVoidedBy())
                .createdAt(p.getCreatedAt())
                .allocatedTotal(allocated)
                .unallocatedAmount(unallocated)
                .allocations(allocDtos)
                .build();
    }

    // ========== 売掛金サマリー（F8-C） ==========

    /**
     * 未収の全体像。買掛側 {@code PayableService.getSummary} と同じキー構成にして、
     * 画面の作りを揃える（未収 / 一部入金 / 期日超過 / 本日期日）。
     *
     * <p>1件ずつ消込額を引くと出荷の数だけ往復するので、消込は<b>1回の集計</b>で取る。</p>
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getReceivableSummary() {
        List<Shipment> open = shipmentMapper.findAllUnpaid();
        Map<Long, BigDecimal> paidByShipment = allocatedByShipment();

        LocalDate today = JstBusinessDate.today();
        long unpaidCount = 0, partialCount = 0, overdueCount = 0, dueTodayCount = 0;
        BigDecimal unpaidAmount = BigDecimal.ZERO, partialAmount = BigDecimal.ZERO;
        BigDecimal overdueAmount = BigDecimal.ZERO, dueTodayAmount = BigDecimal.ZERO;

        for (Shipment s : open) {
            BigDecimal due = s.getTotalInclTax() != null ? s.getTotalInclTax() : BigDecimal.ZERO;
            BigDecimal paid = paidByShipment.getOrDefault(s.getId(), BigDecimal.ZERO);
            BigDecimal remaining = due.subtract(paid);
            if (remaining.compareTo(BigDecimal.ZERO) <= 0) continue;

            if (paid.compareTo(BigDecimal.ZERO) > 0) {
                partialCount++; partialAmount = partialAmount.add(remaining);
            } else {
                unpaidCount++; unpaidAmount = unpaidAmount.add(remaining);
            }
            LocalDate dueDate = s.getPaymentDueDate();
            if (dueDate != null) {
                if (dueDate.isBefore(today)) {
                    overdueCount++; overdueAmount = overdueAmount.add(remaining);
                } else if (dueDate.isEqual(today)) {
                    dueTodayCount++; dueTodayAmount = dueTodayAmount.add(remaining);
                }
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("unpaidCount", unpaidCount);
        out.put("unpaidAmount", unpaidAmount);
        out.put("partialCount", partialCount);
        out.put("partialAmount", partialAmount);
        out.put("overdueCount", overdueCount);
        out.put("overdueAmount", overdueAmount);
        out.put("dueTodayCount", dueTodayCount);
        out.put("dueTodayAmount", dueTodayAmount);
        out.put("openTotal", unpaidAmount.add(partialAmount));
        return out;
    }

    /**
     * 出荷ごとの消込済み合計を<b>1回のクエリで</b>取る。
     * サマリー（{@link #getReceivableSummary}）と一覧（{@link #listReceivableShipments}）の
     * 共通母数 — 画面の合計と KPI が別々の取り方をして食い違った事故（検索窓300件の
     * 截断でヘッダ合計とカードが同画面で矛盾）の再発防止として、算法をここに一本化する。
     */
    private Map<Long, BigDecimal> allocatedByShipment() {
        Map<Long, BigDecimal> paidByShipment = new HashMap<>();
        for (Map<String, Object> r : paymentAllocationMapper.sumAllocatedGroupByShipment()) {
            Object sid = r.get("shipment_id");
            Object amt = r.get("allocated");
            if (sid instanceof Number n && amt instanceof Number a) {
                paidByShipment.put(n.longValue(), BigDecimal.valueOf(a.doubleValue()));
            }
        }
        return paidByShipment;
    }

    /**
     * 未収出荷の<b>全量</b>一覧（買主別ワークベンチの母数）。
     * 期日の古い順（NULLS LAST）— 催促の優先順そのもの。残額 0 以下の行は出さない。
     *
     * <p>ページングしない: 未収は現状ひと桁・月増 30-40 件・毎期の本番リセットで
     * 頭打ちになるため、最悪でも数百行に収まる。未収が 2000 行を超える運用に
     * なったら optional なページングを後方互換で足すこと。</p>
     */
    @Transactional(readOnly = true)
    public List<ReceivableShipmentDTO> listReceivableShipments() {
        List<Shipment> open = shipmentMapper.findAllUnpaid();
        Map<Long, BigDecimal> paidByShipment = allocatedByShipment();

        // 派生元伝票の番号をまとめて引く（行ごとに selectById しない）。
        // 画面が「元伝票を開く」導線に使う — 催収時に何を売った金か即座に確かめるため（F-15②）
        List<Long> slipIds = open.stream()
                .map(Shipment::getSlipId)
                .filter(java.util.Objects::nonNull)
                .distinct()
                .collect(Collectors.toList());
        Map<Long, com.scrapmetalrecycling.entity.Slip> slipById = slipIds.isEmpty()
                ? java.util.Collections.emptyMap()
                : slipMapper.selectBatchIds(slipIds).stream()
                        .collect(Collectors.toMap(
                                com.scrapmetalrecycling.entity.Slip::getId,
                                java.util.function.Function.identity()));

        List<ReceivableShipmentDTO> out = new ArrayList<>();
        for (Shipment s : open) {
            BigDecimal due = s.getTotalInclTax() != null ? s.getTotalInclTax() : BigDecimal.ZERO;
            BigDecimal paid = paidByShipment.getOrDefault(s.getId(), BigDecimal.ZERO);
            BigDecimal remaining = due.subtract(paid);
            if (remaining.compareTo(BigDecimal.ZERO) <= 0) continue;
            com.scrapmetalrecycling.entity.Slip slip = s.getSlipId() != null ? slipById.get(s.getSlipId()) : null;

            out.add(ReceivableShipmentDTO.builder()
                    .shipmentId(s.getId())
                    .shipmentNo(s.getShipmentNo())
                    .shipmentDate(s.getShipmentDate())
                    .customerId(s.getCustomerId())
                    .customerName(s.getCustomerName())
                    .totalInclTax(due)
                    .paidAmount(paid)
                    .remaining(remaining)
                    .paymentDueDate(s.getPaymentDueDate())
                    .status(s.getStatus())
                    .slipId(s.getSlipId())
                    .slipNo(slip != null ? slip.getSlipNo() : null)
                    .testSlip(slip != null ? slip.getIsTest() : null)
                    .invoiceId(s.getInvoiceId())
                    .source(s.getSource())
                    .reminderNotifiedSeverity(s.getReminderNotifiedSeverity())
                    .reminderNotifiedDueDate(s.getReminderNotifiedDueDate())
                    .build());
        }
        return out;
    }

    /** 入金履歴（期間指定。取消済みも含めて返し、画面側で取り消し線にする） */
    @Transactional(readOnly = true)
    public List<PaymentDTO> listPayments(LocalDate from, LocalDate to) {
        return paymentMapper.findInRange(from, to).stream()
                .map(this::toDTO)
                .collect(Collectors.toList());
    }

    /**
     * 未充当入金の件数と合計 {@code {count, total}}。
     *
     * <p>前端の未充当 KPI が {@code listPayments}（LIMIT 500 の切片）を画面側で
     * 合算していたのを、SQL の全量集計（{@link PaymentMapper#sumUnallocated}）に
     * 置き換える。口径は Mapper 側の Javadoc 参照（VOIDED 除外・残額 > 0）。</p>
     */
    @Transactional(readOnly = true)
    public Map<String, Object> getUnallocatedSummary() {
        Map<String, Object> row = paymentMapper.sumUnallocated();
        long count = row != null && row.get("count") instanceof Number n ? n.longValue() : 0L;
        BigDecimal total = row != null && row.get("total") instanceof Number n
                ? (n instanceof BigDecimal b ? b : new BigDecimal(n.toString()))
                : BigDecimal.ZERO;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("count", count);
        out.put("total", total);
        return out;
    }

    // ========== 入金取消（F8-C） ==========

    /**
     * 入金を取り消す。消込を全部ほどき、出荷の支払ステータスと請求書の入金額を巻き戻す。
     *
     * <p>行は消さない（監査のため VOIDED の印を付けて残す）。買掛側の
     * {@code PayableService.voidPayment} と同じ考え方。</p>
     */
    public PaymentDTO voidPayment(Long paymentId, String operator) {
        // 充て先を読む前に入金の行錠（「配分を直す」と同じ錠）。読んでから待つと、付け替え後の充て先を残してしまう
        Payment payment = paymentMapper.lockById(paymentId);
        if (payment == null) {
            throw new ResourceNotFoundException("入金記録が見つかりません: " + paymentId);
        }
        if ("VOIDED".equals(payment.getStatus())) {
            throw new IllegalStateException("この入金は既に取消済みです: " + paymentId);
        }

        List<PaymentAllocation> allocs = unallocateAll(paymentId);
        long touchedShipments = allocs.stream().map(PaymentAllocation::getShipmentId).distinct().count();

        payment.setStatus("VOIDED");
        payment.setVoidedAt(LocalDateTime.now());
        payment.setVoidedBy(operator);
        paymentMapper.updateById(payment);

        log.info("入金取消: paymentId={}, 解いた消込={}件, 影響した出荷={}件, 操作者={}",
                paymentId, allocs.size(), touchedShipments, operator);
        return toDTO(paymentMapper.selectById(paymentId));
    }

    /**
     * 入金の消込（{@code PAYMENT}・{@code FEE} の両方）を全部ほどき、触った出荷の支払ステータスと請求書の入金額を引き直す。
     * <b>入金そのもの（額・日・方法・状態）は触らない</b>。取消（{@link #voidPayment}）と、売鉄記録の「配分を直す」
     * （{@link SalesInspectionService#reallocatePayment}）の 2 か所が使う。ほどいた行を返す（呼び手が控えに使う）。
     */
    public List<PaymentAllocation> unallocateAll(Long paymentId) {
        // 消込をほどく前に、影響する出荷を控えておく（ほどいた後では辿れない）
        List<PaymentAllocation> allocs = paymentAllocationMapper.findByPaymentId(paymentId);
        Set<Long> touchedShipments = allocs.stream()
                .map(PaymentAllocation::getShipmentId)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        for (PaymentAllocation a : allocs) {
            paymentAllocationMapper.deleteById(a.getId());
        }
        // 出荷の支払ステータスを再判定（settled → partial_paid → awaiting_payment へ戻る）
        for (Long shipmentId : touchedShipments) {
            shipmentService.updatePaymentStatus(shipmentId);
            rollUpToInvoice(shipmentId);   // 請求書の入金額も巻き戻す
        }
        return allocs;
    }

    private CollectionLogDTO toCollectionLogDTO(CollectionLog cl) {
        return CollectionLogDTO.builder()
                .id(cl.getId())
                .customerId(cl.getCustomerId())
                .shipmentId(cl.getShipmentId())
                .actionDate(cl.getActionDate())
                .method(cl.getMethod())
                .content(cl.getContent())
                .response(cl.getResponse())
                .nextAction(cl.getNextAction())
                .operatorName(cl.getOperatorName())
                .createdAt(cl.getCreatedAt())
                .build();
    }
}
