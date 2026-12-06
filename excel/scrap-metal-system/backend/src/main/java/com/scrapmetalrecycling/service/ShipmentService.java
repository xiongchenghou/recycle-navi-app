package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.util.PaymentDueDateCalculator;
import com.scrapmetalrecycling.util.SlipTaxCalculator;
import com.scrapmetalrecycling.util.PriceTaxMode;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;

/**
 * 出荷管理サービス — 売鉄・買取先向け出荷伝票の作成・管理・ステータス遷移
 *
 * <h2>税の建て方は 2 経路ある（混同注意）</h2>
 * <ul>
 *   <li><b>手入力の出荷</b>（{@link #create} / {@link #update}）: 単価は税抜。
 *       税額 = round(税抜小計 × 税率 / 100)、税込合計 = 小計 + 税額。
 *       計算式は持たず {@link SlipTaxCalculator#externalTax} に委譲する。</li>
 *   <li><b>SALE伝票からの派生出荷</b>（{@link #createFromSaleSlip} /
 *       {@link #refreshDerivedShipmentFromSlip}）: <b>ここでは一切計算しない</b>。
 *       伝票が確定済みの金額をそのまま転記する。</li>
 * </ul>
 *
 * <p><b>金額フィールドの意味（下流と共有する約束）</b>: {@code slip.totalAmount} は
 * 仕入・販売とも常に<b>税込</b>（実際にやり取りする金額）で、そのうちの消費税が
 * {@code slip.taxAmount}。だから税抜額は内税/外税どちらの伝票でも
 * {@code totalAmount − taxAmount} で取れる。出荷側の
 * {@code subtotalExclTax / taxAmount / totalInclTax} はこの 3 値の写しであり、
 * 出荷側で計算し直さない — 式が 2 箇所にあると片方だけ直して食い違う。</p>
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class ShipmentService {

    private final ShipmentMapper shipmentMapper;
    private final ShipmentItemMapper shipmentItemMapper;
    private final ShipmentAdjustmentMapper shipmentAdjustmentMapper;
    private final ShipmentPhotoMapper shipmentPhotoMapper;
    private final PaymentAllocationMapper paymentAllocationMapper;
    private final CustomerMapper customerMapper;
    private final CustomerBillingRuleMapper customerBillingRuleMapper;
    private final SlipItemMapper slipItemMapper;
    /** 作廃を止めるときに「どの請求書を先に取り消すか」を文言へ入れるためだけに使う */
    private final InvoiceMapper invoiceMapper;

    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");

    // ====================================================================
    //  有効なステータス遷移マップ
    // ====================================================================
    private static final Map<String, Set<String>> VALID_TRANSITIONS = Map.of(
            "draft",            Set.of("shipped", "voided"),
            "shipped",          Set.of("pending_confirm", "voided"),
            "pending_confirm",  Set.of("adjusting", "confirmed", "voided"),
            "adjusting",        Set.of("confirmed", "voided"),
            "confirmed",        Set.of("awaiting_payment", "voided"),
            "awaiting_payment", Set.of("partial_paid", "settled", "voided"),
            "partial_paid",     Set.of("settled", "voided")
    );

    // ========== 出荷番号生成 ==========

    /**
     * 出荷番号を生成: S-YYYYMMDD-NNN（日付内連番）。
     *
     * <p>連番は<b>その日の既存最大値 + 1</b>。件数(COUNT)ではない —
     * 途中の派生出荷が作廃で物理削除されると COUNT は巻き戻り、
     * 生き残っている番号を再発行して UNIQUE 制約違反になっていた
     * （同日の2件目を取消してから3件目を保存すると必ず落ちる）。</p>
     *
     * <p>999 を超えた日は4桁になる（"S-20260801-1000"）。
     * {@code shipment_no} は VARCHAR(20) なので桁あふれはしない。
     * 本番実績は SALE 619件（全期間）なので当面到達しない。</p>
     *
     * <p><b>残る競合窓</b>: 同一日に<b>同時</b>に2件採番すると同じ最大値を読む。
     * その場合は片方の INSERT が UNIQUE 違反で落ちるが、
     * {@code createFromSaleSlip} は savepoint（NESTED）なので<b>伝票は無傷</b>で、
     * 欠けるのは売掛金台帳の1行だけ（呼び出し元が伝票番号付きで ERROR ログに残す）。
     * 売伝票は月30件規模のため採番専用テーブル/シーケンスは導入しない。</p>
     */
    private String generateShipmentNo(LocalDate date) {
        String prefix = "S-" + date.format(DATE_FMT) + "-";
        int nextSeq = shipmentMapper.maxDailySeqByNoPrefix(prefix) + 1;
        return prefix + String.format("%03d", nextSeq);
    }

    // ========== 作成 ==========

    public ShipmentDTO create(CreateShipmentRequest request) {
        LocalDateTime shipmentDate = request.getShipmentDate() != null
                ? LocalDateTime.parse(request.getShipmentDate())
                : LocalDateTime.now();

        String shipmentNo = generateShipmentNo(shipmentDate.toLocalDate());

        // 支払期日: リクエストで明示指定があればそれを使用（未指定なら合計金額確定後に自動計算）
        LocalDate dueDate = request.getPaymentDueDate();

        Shipment shipment = Shipment.builder()
                .shipmentNo(shipmentNo)
                .shipmentDate(shipmentDate)
                .customerId(request.getCustomerId())
                .customerName(request.getCustomerName())
                .status("draft")
                .vehiclePlate(request.getVehiclePlate())
                .driverInfo(request.getDriverInfo())
                .transportType(request.getTransportType())
                .freightBearer(request.getFreightBearer())
                .freightAmount(request.getFreightAmount() != null ? request.getFreightAmount() : BigDecimal.ZERO)
                .operatorName(request.getOperatorName())
                .notes(request.getNotes())
                .tags(request.getTags())
                .paymentDueDate(dueDate)
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();

        // 明細の計算
        BigDecimal ourTotalWeight = BigDecimal.ZERO;
        BigDecimal subtotal = BigDecimal.ZERO;
        List<ShipmentItem> items = new ArrayList<>();

        for (int i = 0; i < request.getItems().size(); i++) {
            CreateShipmentRequest.CreateShipmentItemRequest itemReq = request.getItems().get(i);
            ShipmentItem item = buildItem(i + 1, itemReq);
            items.add(item);

            if (item.getNetWeight() != null) {
                ourTotalWeight = ourTotalWeight.add(item.getNetWeight());
            }
            if (item.getLineAmount() != null) {
                subtotal = subtotal.add(item.getLineAmount());
            }
        }

        // 運賃を小計に加算
        BigDecimal freight = shipment.getFreightAmount() != null ? shipment.getFreightAmount() : BigDecimal.ZERO;
        subtotal = subtotal.add(freight);

        // 外税計算: 税額 = round(税抜小計 × 税率 / 100), 税込合計 = 小計 + 税額。
        // 税率は会社既定(10%)を渡す。顧客別税率(customers.sales_tax_rate)をここで
        // 適用しないのは、shipments に税率列が無く「何%で計算したか」を行に残せないため
        // （残せない税率で計算すると、後から検算できない金額になる）。→ V26 の検討事項。
        BigDecimal inclSum = items.stream().filter(it -> PriceTaxMode.inclusive(it.getPriceTaxMode()))
                .map(ShipmentItem::getLineAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        SlipTaxCalculator.Totals totals = SlipTaxCalculator.mixedSale(subtotal.subtract(inclSum), inclSum, null);
        BigDecimal totalInclTax = totals.totalAmount();
        BigDecimal taxAmount = totals.taxAmount();
        subtotal = totalInclTax.subtract(taxAmount);

        shipment.setOurTotalWeight(ourTotalWeight);
        shipment.setSubtotalExclTax(subtotal);
        shipment.setTaxAmount(taxAmount);
        shipment.setTotalInclTax(totalInclTax);
        shipment.setFinalAmount(totalInclTax);

        // 支払期日の自動計算（請求ルール優先 → 顧客の支払条件文字列 → デフォルト翌月末）
        // 金額条件ルール（AMOUNT GTE/LTE/EQ）の判定に税込合計が必要なため、合計確定後に計算する。
        if (dueDate == null && request.getCustomerId() != null) {
            dueDate = resolvePaymentDueDate(request.getCustomerId(), shipmentDate.toLocalDate(), totalInclTax);
            shipment.setPaymentDueDate(dueDate);
        }

        shipmentMapper.insert(shipment);

        for (ShipmentItem item : items) {
            item.setShipmentId(shipment.getId());
            shipmentItemMapper.insert(item);
        }
        shipment.setItems(items);

        // 写真保存
        if (request.getPhotos() != null) {
            for (CreateShipmentRequest.PhotoRequest photoReq : request.getPhotos()) {
                ShipmentPhoto photo = ShipmentPhoto.builder()
                        .shipmentId(shipment.getId())
                        .photoType(photoReq.getPhotoType() != null ? photoReq.getPhotoType() : "OTHER")
                        .imageData(photoReq.getImageData())
                        .fileName(photoReq.getFileName())
                        .takenAt(LocalDateTime.now())
                        .build();
                shipmentPhotoMapper.insert(photo);
            }
        }

        log.info("出荷伝票作成: shipmentNo={}, customer={}, total={}",
                shipmentNo, request.getCustomerName(), totalInclTax);

        return getById(shipment.getId());
    }

    // ========== 更新 ==========

    public ShipmentDTO update(Long id, CreateShipmentRequest request) {
        Shipment shipment = shipmentMapper.selectById(id);
        if (shipment == null) {
            throw new ResourceNotFoundException("出荷伝票が見つかりません: " + id);
        }

        // draft, shipped のみ更新可能
        if (!"draft".equals(shipment.getStatus()) && !"shipped".equals(shipment.getStatus())) {
            throw new RuntimeException("この状態では更新できません: " + shipment.getStatus());
        }

        // 既存明細を削除して再作成
        LambdaQueryWrapper<ShipmentItem> itemWrapper = new LambdaQueryWrapper<>();
        itemWrapper.eq(ShipmentItem::getShipmentId, id);
        List<ShipmentItem> originalItems = shipmentItemMapper.selectList(itemWrapper);
        shipmentItemMapper.delete(itemWrapper);

        // 新しい明細の計算
        BigDecimal ourTotalWeight = BigDecimal.ZERO;
        BigDecimal subtotal = BigDecimal.ZERO;
        List<ShipmentItem> items = new ArrayList<>();

        for (int i = 0; i < request.getItems().size(); i++) {
            CreateShipmentRequest.CreateShipmentItemRequest itemReq = request.getItems().get(i);
            int lineNo = i + 1;
            ShipmentItem original = originalItems.stream().filter(old -> java.util.Objects.equals(old.getLineNo(), lineNo)).findFirst().orElse(null);
            itemReq.setPriceTaxMode(resolveUpdatedPriceMode(itemReq, original));
            ShipmentItem item = buildItem(i + 1, itemReq);
            item.setShipmentId(id);
            items.add(item);

            if (item.getNetWeight() != null) {
                ourTotalWeight = ourTotalWeight.add(item.getNetWeight());
            }
            if (item.getLineAmount() != null) {
                subtotal = subtotal.add(item.getLineAmount());
            }
        }

        BigDecimal freight = request.getFreightAmount() != null ? request.getFreightAmount() : BigDecimal.ZERO;
        subtotal = subtotal.add(freight);

        // 外税計算（create() と同一ルール・同一計算元）
        BigDecimal inclSum = items.stream().filter(it -> PriceTaxMode.inclusive(it.getPriceTaxMode()))
                .map(ShipmentItem::getLineAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        SlipTaxCalculator.Totals totals = SlipTaxCalculator.mixedSale(subtotal.subtract(inclSum), inclSum, shipment.getTaxRate());
        BigDecimal totalInclTax = totals.totalAmount();
        BigDecimal taxAmount = totals.taxAmount();
        subtotal = totalInclTax.subtract(taxAmount);

        shipment.setCustomerId(request.getCustomerId());
        shipment.setCustomerName(request.getCustomerName());
        shipment.setVehiclePlate(request.getVehiclePlate());
        shipment.setDriverInfo(request.getDriverInfo());
        shipment.setTransportType(request.getTransportType());
        shipment.setFreightBearer(request.getFreightBearer());
        shipment.setFreightAmount(freight);
        shipment.setOperatorName(request.getOperatorName());
        shipment.setNotes(request.getNotes());
        shipment.setTags(request.getTags());
        shipment.setOurTotalWeight(ourTotalWeight);
        shipment.setSubtotalExclTax(subtotal);
        shipment.setTaxAmount(taxAmount);
        shipment.setTotalInclTax(totalInclTax);
        shipment.setFinalAmount(totalInclTax);
        shipment.setUpdatedAt(LocalDateTime.now());

        if (request.getPaymentDueDate() != null) {
            shipment.setPaymentDueDate(request.getPaymentDueDate());
        }

        shipmentMapper.updateById(shipment);

        for (ShipmentItem item : items) {
            shipmentItemMapper.insert(item);
        }

        log.info("出荷伝票更新: id={}, shipmentNo={}", id, shipment.getShipmentNo());

        return getById(id);
    }

    // ========== 取得 ==========

    @Transactional(readOnly = true)
    public ShipmentDTO getById(Long id) {
        Shipment shipment = shipmentMapper.selectById(id);
        if (shipment == null) {
            throw new ResourceNotFoundException("出荷伝票が見つかりません: " + id);
        }

        List<ShipmentItem> items = shipmentItemMapper.findByShipmentId(id);
        shipment.setItems(items);

        List<ShipmentAdjustment> adjustments = shipmentAdjustmentMapper.findByShipmentId(id);
        shipment.setAdjustments(adjustments);

        int photoCount = shipmentPhotoMapper.countByShipmentId(id);

        BigDecimal paidAmount = paymentAllocationMapper.sumAllocatedByShipmentId(id);

        return toDTO(shipment, photoCount, paidAmount);
    }

    @Transactional(readOnly = true)
    public List<ShipmentDTO> getTodayShipments() {
        List<Shipment> shipments = shipmentMapper.findTodayShipments();
        return shipments.stream().map(s -> {
            s.setItems(shipmentItemMapper.findByShipmentId(s.getId()));
            int photoCount = shipmentPhotoMapper.countByShipmentId(s.getId());
            BigDecimal paid = paymentAllocationMapper.sumAllocatedByShipmentId(s.getId());
            return toDTO(s, photoCount, paid);
        }).collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public Map<String, Object> searchPaged(String customerName, String status,
                                            LocalDateTime dateFrom, LocalDateTime dateTo,
                                            int page, int size) {
        // page は 1 始まり。0 や負数が来ると offset が負になり PostgreSQL が
        // 「OFFSET must not be negative」で 500 を返していた（F6 封存中は誰も叩かず露見せず）。
        // 呼び出し側の 0 始まり/1 始まりの取り違えで画面が落ちないよう、ここで吸収する。
        int safePage = Math.max(1, page);
        int safeSize = Math.max(1, Math.min(size, 500));
        int offset = (safePage - 1) * safeSize;
        List<Shipment> shipments = shipmentMapper.searchPaged(customerName, status, dateFrom, dateTo, safeSize, offset);
        int total = shipmentMapper.searchCount(customerName, status, dateFrom, dateTo);

        List<ShipmentDTO> dtos = shipments.stream().map(s -> {
            s.setItems(List.of());
            int photoCount = shipmentPhotoMapper.countByShipmentId(s.getId());
            BigDecimal paid = paymentAllocationMapper.sumAllocatedByShipmentId(s.getId());
            return toDTO(s, photoCount, paid);
        }).collect(Collectors.toList());

        Map<String, Object> result = new HashMap<>();
        result.put("total", total);
        result.put("page", safePage);
        result.put("size", safeSize);
        result.put("totalPages", (total + safeSize - 1) / safeSize);
        result.put("list", dtos);
        return result;
    }

    @Transactional(readOnly = true)
    public ShipmentDTO getPrintData(Long id) {
        return getById(id);
    }

    // ========== ステータス遷移 ==========

    public ShipmentDTO changeStatus(Long id, String newStatus, String reason) {
        Shipment shipment = shipmentMapper.selectById(id);
        if (shipment == null) {
            throw new ResourceNotFoundException("出荷伝票が見つかりません: " + id);
        }

        String currentStatus = shipment.getStatus();
        Set<String> allowed = VALID_TRANSITIONS.getOrDefault(currentStatus, Set.of());
        if (!allowed.contains(newStatus)) {
            throw new RuntimeException(
                    String.format("無効なステータス遷移: %s → %s (許可: %s)", currentStatus, newStatus, allowed));
        }

        shipment.setStatus(newStatus);
        shipment.setUpdatedAt(LocalDateTime.now());

        if ("confirmed".equals(newStatus)) {
            shipment.setConfirmedAt(LocalDateTime.now());
            // TODO: 在庫減算トリガー（InventoryService連携）
            log.info("出荷確定 → 在庫減算対象: shipmentId={}", id);
            // オーナー決定: confirmed は確定と同時に売掛金管理対象となるため、
            // 即座に awaiting_payment へ自動遷移する（confirmed は通過状態）。
            shipment.setStatus("awaiting_payment");
            log.info("出荷ステータス自動遷移: shipmentNo={}, confirmed → awaiting_payment",
                    shipment.getShipmentNo());
        }

        if ("voided".equals(newStatus)) {
            shipment.setVoidedAt(LocalDateTime.now());
            shipment.setVoidReason(reason);
            // confirmed以降のステータスだった場合、在庫ロールバック
            if (Set.of("confirmed", "awaiting_payment", "partial_paid", "settled").contains(currentStatus)) {
                log.info("出荷作廃 → 在庫ロールバック対象: shipmentId={}, previousStatus={}", id, currentStatus);
                // TODO: 在庫ロールバック（InventoryService連携）
            }
        }

        shipmentMapper.updateById(shipment);
        log.info("出荷ステータス変更: shipmentNo={}, {} → {}", shipment.getShipmentNo(), currentStatus, newStatus);

        return getById(id);
    }

    // ========== 作廃 ==========

    public ShipmentDTO voidShipment(Long id, String reason, String operator) {
        Shipment shipment = shipmentMapper.selectById(id);
        if (shipment == null) {
            throw new ResourceNotFoundException("出荷伝票が見つかりません: " + id);
        }
        if ("voided".equals(shipment.getStatus())) {
            throw new RuntimeException("既に作廃済みです");
        }

        shipment.setVoidedBy(operator);
        return changeStatus(id, "voided", reason);
    }

    // ========== 調整 ==========

    public ShipmentAdjustmentDTO addAdjustment(Long shipmentId, ShipmentAdjustmentDTO dto) {
        Shipment shipment = shipmentMapper.selectById(shipmentId);
        if (shipment == null) {
            throw new ResourceNotFoundException("出荷伝票が見つかりません: " + shipmentId);
        }

        // adjusting or pending_confirm 状態でのみ調整可
        if (!"adjusting".equals(shipment.getStatus()) && !"pending_confirm".equals(shipment.getStatus())) {
            throw new RuntimeException("調整はadjusting/pending_confirm状態でのみ可能です: " + shipment.getStatus());
        }

        ShipmentAdjustment adjustment = ShipmentAdjustment.builder()
                .shipmentId(shipmentId)
                .lineId(dto.getLineId())
                .adjustmentType(dto.getAdjustmentType())
                .originalValue(dto.getOriginalValue())
                .adjustedValue(dto.getAdjustedValue())
                .reason(dto.getReason())
                .operatorName(dto.getOperatorName())
                .createdAt(LocalDateTime.now())
                .build();

        shipmentAdjustmentMapper.insert(adjustment);
        log.info("出荷調整追加: shipmentId={}, type={}", shipmentId, dto.getAdjustmentType());

        return toAdjustmentDTO(adjustment);
    }

    // ========== 写真管理 ==========

    public void uploadPhoto(Long shipmentId, String photoType, String imageData, String fileName) {
        Shipment shipment = shipmentMapper.selectById(shipmentId);
        if (shipment == null) {
            throw new ResourceNotFoundException("出荷伝票が見つかりません: " + shipmentId);
        }

        ShipmentPhoto photo = ShipmentPhoto.builder()
                .shipmentId(shipmentId)
                .photoType(photoType != null ? photoType : "OTHER")
                .imageData(imageData)
                .fileName(fileName)
                .takenAt(LocalDateTime.now())
                .build();
        shipmentPhotoMapper.insert(photo);
    }

    @Transactional(readOnly = true)
    public List<ShipmentPhoto> getPhotos(Long shipmentId) {
        return shipmentPhotoMapper.findByShipmentId(shipmentId);
    }

    public void deletePhoto(Long photoId) {
        shipmentPhotoMapper.deleteById(photoId);
    }

    // ========== 支払ステータス自動遷移 ==========

    /**
     * 出荷伝票の消込状態をチェックし、ステータスを自動遷移させる。
     * PaymentService から呼び出される。
     */
    public void updatePaymentStatus(Long shipmentId) {
        Shipment shipment = shipmentMapper.selectById(shipmentId);
        if (shipment == null) return;

        // 消込で動かしてよいのは支払フェーズの3状態だけ。
        // settled を含めるのは【入金取消のため】— 取り消したら精算済みから戻す必要がある。
        // draft〜confirmed（出荷前）や voided はここでは触らない。
        if (!"awaiting_payment".equals(shipment.getStatus())
                && !"partial_paid".equals(shipment.getStatus())
                && !"settled".equals(shipment.getStatus())) {
            return;
        }

        BigDecimal totalDue = shipment.getTotalInclTax() != null ? shipment.getTotalInclTax() : BigDecimal.ZERO;
        BigDecimal totalPaid = paymentAllocationMapper.sumAllocatedByShipmentId(shipmentId);

        String before = shipment.getStatus();
        if (totalPaid.compareTo(totalDue) >= 0) {
            shipment.setStatus("settled");
        } else if (totalPaid.compareTo(BigDecimal.ZERO) > 0) {
            shipment.setStatus("partial_paid");
        } else {
            // 消込が全部ほどけた = 入金前に戻る
            shipment.setStatus("awaiting_payment");
        }
        if (!before.equals(shipment.getStatus())) {
            log.info("出荷の入金状態: shipmentId={} {} → {} (paid={}, due={})",
                    shipmentId, before, shipment.getStatus(), totalPaid, totalDue);
        }

        shipment.setUpdatedAt(LocalDateTime.now());
        shipmentMapper.updateById(shipment);
    }

    // ====================================================================
    //  SALE伝票 → 派生出荷（売掛金チェーン自動連動）
    // ====================================================================

    /**
     * SALE伝票から正式な出荷（AR台帳）を派生作成する。SlipService から呼ばれる。
     *
     * <h2>⚠️ トランザクション境界（この機能の核心）</h2>
     * <p><b>{@code NESTED} — 呼び出し元の伝票トランザクションの中の savepoint</b>で走る
     * （2026-09-25 までは {@code REQUIRES_NEW}。伝票の接続を握ったまま 2 本目を要求し、
     * 同時保存がプール上限に達すると全員が固まる P1 ACC-002 と同じ形だったので改めた）。
     * 以前は既定の {@code REQUIRED} で伝票トランザクションに<b>参加</b>していたため、
     * ここで例外が飛ぶと呼び出し元が {@code try/catch} で握っても
     * 参加トランザクションが rollback-only にされ、<b>伝票ごと巻き戻っていた</b>
     * （序列 slip_no_seq は戻らないので伝票番号だけ消費される）。
     * 「出荷が失敗しても伝票は残す」という趣旨の catch は、境界を跨いでいたため
     * 一度も効いていない。<b>この注解を外すとその状態に戻る。</b>
     * savepoint なら失敗は savepoint まで戻るだけで外側は生きる（例外は代理の外＝呼び出し元の
     * catch へ抜けるので、PostgreSQL の abort 状態も savepoint で解けている）。</p>
     *
     * <p><b>なぜ非同期(@Async / AFTER_COMMIT)ではなく伝播属性なのか</b>:
     * 派生出荷は売掛金台帳の1行であって、「出納帳＝その日に実際にお金が出た伝票」にも
     * 日次/月次の締めにも入らない。伝票と原子的に揃える必要が無い。
     * 失敗時に必要なのは「同じリクエストの中で、どの伝票番号の分が欠けたかをログに残す」
     * ことだけであり、非同期にすると失敗が応答より後になるうえ、
     * 再試行キュー・再起動時の取りこぼし対策を丸ごと抱えることになる。</p>
     *
     * <p>同じ接続なので未コミットの伝票行も見える。呼び出し元が後でコミットに失敗すれば
     * 派生出荷も一緒に巻き戻る —— {@code REQUIRES_NEW} だった頃に残っていた
     * 「伝票の無い出荷」（{@code source='SLIP'} かつ slip_id が slips に無い行）はもう生まれない。</p>
     *
     * <h2>⚠️ 金額は「転記」であって「再計算」ではない</h2>
     * <p>伝票側で確定済みの 3 値をそのまま写す:</p>
     * <pre>
     *   totalInclTax     = slip.totalAmount
     *   taxAmount        = slip.taxAmount
     *   subtotalExclTax  = slip.totalAmount − slip.taxAmount
     * </pre>
     * <p>この 3 行は V25（販売の外税化）の前後どちらの伝票でも正しい。
     * {@code totalAmount} は内税伝票でも外税伝票でも<b>常に税込</b>という約束だからで、
     * 外税伝票ではそこに「税抜合計 + 消費税」が入っているだけ。
     * ここで {@link #create} と同じ外税計算を通すと、伝票で既に乗っている税の上に
     * もう一度 10% が乗る（二重課税）。<b>倒算も再計算もしない</b>のが正しい。</p>
     *
     * <p>税率が要る場合は {@code slip.getTaxRate()} を見る。NULL は
     * 「V25 以前＝内税10%で確定済み」の意味で、{@link SlipTaxCalculator#displayRate}
     * が 10% として<b>表示・転記のためだけに</b>解釈する（補完して再計算はしない）。</p>
     *
     * ステータスは awaiting_payment（販売完了・入金待ち）で作成する。
     * 冪等: 同一 slipId の派生出荷（source='SLIP'）が既にあればそれを返す
     * （DB側にも部分ユニークインデックス uk_shipment_slip_derived がある）。
     */
    @Transactional(propagation = Propagation.NESTED)
    public Shipment createFromSaleSlip(Slip slip) {
        if (slip == null || slip.getId() == null) {
            return null;
        }

        // 冪等チェック
        Shipment existing = findDerivedBySlipId(slip.getId());
        if (existing != null) {
            log.info("SALE伝票 {} の派生出荷は既に存在: shipmentNo={}", slip.getSlipNo(), existing.getShipmentNo());
            return existing;
        }

        LocalDateTime shipmentDate = slip.getTransactionDate() != null
                ? slip.getTransactionDate() : LocalDateTime.now();

        // 伝票が確定した金額をそのまま転記（内税伝票・外税伝票のどちらでも同じ式。上の javadoc 参照）
        BigDecimal totalInclTax = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;
        BigDecimal taxAmount = slip.getTaxAmount() != null ? slip.getTaxAmount() : BigDecimal.ZERO;
        BigDecimal subtotalExclTax = totalInclTax.subtract(taxAmount);

        // 顧客解決: slip.customerId → 名前検索 → 解決不能なら null のまま
        Long customerId = slip.getCustomerId();
        if (customerId == null && slip.getCustomerName() != null && !slip.getCustomerName().isBlank()) {
            LambdaQueryWrapper<Customer> cqw = new LambdaQueryWrapper<>();
            cqw.eq(Customer::getName, slip.getCustomerName().trim()).last("LIMIT 1");
            Customer customer = customerMapper.selectOne(cqw);
            if (customer != null) {
                customerId = customer.getId();
            }
        }

        // 支払期日: 顧客が解決できればルール/paymentTermsで、できなければデフォルト+30日
        LocalDate dueDate = customerId != null
                ? resolvePaymentDueDate(customerId, shipmentDate.toLocalDate(), totalInclTax)
                : shipmentDate.toLocalDate().plusDays(30);

        // 出荷明細には元の入力単価と税区分を保存する。旧内税伝票だけは旧規則なので、
        // 行そのものに但し書きを残す（V26 で tax_rate 列は出来たが、旧内税行は NULL のままなので
        // 人が読む但し書きは引き続き有効）。
        String notes = "SALE伝票 No." + slip.getSlipNo() + " からの自動作成";
        if (isLegacyInclusiveSale(slip)) {
            notes += "\n【注意】元伝票は V25 以前の内税伝票のため、明細の単価は【税込】です。";
        }

        LocalDateTime now = LocalDateTime.now();
        Shipment shipment = Shipment.builder()
                .shipmentNo(generateShipmentNo(shipmentDate.toLocalDate()))
                .shipmentDate(shipmentDate)
                .customerId(customerId)
                .customerName(slip.getCustomerName())
                .status("awaiting_payment")
                .ourTotalWeight(slip.getTotalNetWeight())
                .subtotalExclTax(subtotalExclTax)
                .taxAmount(taxAmount)
                .totalInclTax(totalInclTax)
                // V26/F8: 税率スナップショットは派生元伝票から転記（NULL=旧内税、再計算しない）
                .taxRate(slip.getTaxRate())
                .finalAmount(totalInclTax)
                .paymentDueDate(dueDate)
                .freightAmount(BigDecimal.ZERO)
                .operatorName(slip.getOperatorName())
                .notes(notes)
                .slipId(slip.getId())
                .source("SLIP")
                .createdAt(now)
                .updatedAt(now)
                .confirmedAt(now)
                .build();
        shipmentMapper.insert(shipment);

        insertItemsFromSlip(shipment.getId(), slip, loadSlipItems(slip));

        // 「独立トランザクションで確定」と明記する: このログが出た時点で伝票側は
        // まだコミットされていない。逆に伝票が消えてもこの行は残る可能性がある。
        log.info("SALE伝票 {} → 派生出荷作成（独立トランザクションで確定）: " +
                        "shipmentNo={}, total={}, tax={}, taxRate={}%, due={}",
                slip.getSlipNo(), shipment.getShipmentNo(), totalInclTax, taxAmount,
                SlipTaxCalculator.displayRate(slip.getTaxRate()), dueDate);
        return shipment;
    }

    /**
     * SALE伝票の作廃/削除に伴い派生出荷を削除する。
     * ガード: 既に入金消込がある、または請求書に紐付いている場合は削除せず
     * 警告メモを残して手動対応に委ねる。
     *
     * <p><b>{@code NESTED}（savepoint）</b>: createFromSaleSlip と同じ理由。
     * 呼び出し元のトランザクションにそのまま参加していると、削除の失敗が<b>作廃そのもの</b>を
     * 巻き戻し、操作員は「取消を押しても取り消せない 500」に当たる。savepoint なら失敗は
     * savepoint まで戻るだけ。呼び出し元が後でコミットに失敗すれば削除も一緒に巻き戻るので、
     * {@code REQUIRES_NEW} だった頃の「伝票は生きているのに派生出荷だけ消えた」状態も残らない。</p>
     *
     * @return true=削除完了（または派生出荷なし）, false=ガードにより保持
     */
    /**
     * <b>売り側の作廃の門番。</b> 仕入側 {@code CashManagementService.assertSlipVoidableForPayable}
     * の鏡で、<b>何も書き込む前に</b> 409 を投げる。
     *
     * <h2>なぜ「止める」を選んだか（大王の裁定 2026-08-09）</h2>
     * <p>従来は止めずに通し、{@link #removeDerivedShipmentBySlipId} の2ガードが
     * 派生出荷を<b>保持</b>していた。保持そのものは正しい（消すと請求書明細や
     * 入金割当が孤児になる）が、<b>保持したことが下流のどこにも伝わらなかった</b>:</p>
     * <ul>
     *   <li>{@code shipments.status} は awaiting_payment / partial_paid のまま</li>
     *   <li>{@code ShipmentMapper} は<b>1本も {@code slips} を JOIN していない</b>ので、
     *       売掛金の母数・毎朝9時の自動催収・税理士の売上CSV に生き残る</li>
     *   <li>{@code SlipController} は 204 を返し、痕跡は {@code shipments.notes} だけ。
     *       それは DTO にも API にも出ないので<b>操作者は永久に気づけない</b></li>
     * </ul>
     *
     * <p>大王の実運用は「<b>新しい請求書を出して古い請求書は作廃する</b>」。
     * つまり<b>古い請求書はどのみち取り消す</b>ので、機械が順序を
     * 「請求書を取消 →<!-- --> 作廃」に強制しても手間は増えない。
     * 仕入側と同じ形になるので、覚えることも増えない。</p>
     *
     * <p>⚠️ <b>ここを通すと、{@code removeDerivedShipmentBySlipId} の2ガードは
     * 作廃経路からは到達しなくなる</b>（＝保持は起きない）。ただしガードは<b>残す</b> —
     * 将来この門を通らない経路が生えたときの最終防護であり、
     * 「保持してでも孤児を作らない」という判断自体は正しいままだから。</p>
     */
    /** 派生出荷の「入金・請求書」の現在地。作廃の門と改単の守門が<b>同じ読み方</b>をするための 1 か所（A 指摘 2026-10-10）。 */
    public record ReceivableState(Shipment shipment, BigDecimal paid, String invoiceNo) {
        public boolean invoiced() { return shipment.getInvoiceId() != null; }
        public boolean settled() { return "settled".equals(shipment.getStatus()); }
        public boolean hasPayment() { return paid != null && paid.compareTo(BigDecimal.ZERO) > 0; }
    }

    public ReceivableState receivableState(Shipment shipment) {
        String invoiceNo = null;
        if (shipment.getInvoiceId() != null) {
            try {
                Invoice inv = invoiceMapper.selectById(shipment.getInvoiceId());
                invoiceNo = inv != null ? inv.getInvoiceNo() : null;
            } catch (Exception e) {
                // 番号が引けなくても止めること自体は変えない（文言が少し弱くなるだけ）
                log.warn("請求書番号の取得に失敗: invoiceId={}", shipment.getInvoiceId(), e);
            }
        }
        BigDecimal paid = paymentAllocationMapper.sumAllocatedByShipmentId(shipment.getId());
        return new ReceivableState(shipment, paid != null ? paid : BigDecimal.ZERO, invoiceNo);
    }

    public void assertSlipVoidableForReceivable(Slip slip) {
        if (slip == null || slip.getId() == null) {
            return;
        }
        // ⚠️ **slipType では判定しない。** 「SALE→PURCHASE の訂正」経路（SlipService の
        // update）が存在し、そこでも派生出荷は消込済み・請求書紐付きなら保持される。
        // slipType で門を閉じると「先に PURCHASE へ訂正 → それから作廃」で
        // <b>この門を素通りできてしまう</b>。
        // 判定材料は「その伝票に紐づく生きた派生出荷が在るか」— 本物の仕入伝票は
        // 派生出荷を持たないので、ここで弾かれることはない。
        Shipment shipment = findDerivedBySlipId(slip.getId());
        if (shipment == null || "voided".equals(shipment.getStatus())) {
            return;
        }

        ReceivableState state = receivableState(shipment);
        if (state.invoiced()) {
            String invoiceNo = state.invoiceNo();
            throw new IllegalStateException(String.format(
                    "伝票No.%s（%s）は請求書 %s に載っているため作廃できません。"
                            + "先に「請求書」画面で該当の請求書を取り消してから作廃してください"
                            + "（請求書の取消は管理者権限が必要です）。",
                    slip.getSlipNo(), nzName(shipment.getCustomerName()),
                    invoiceNo != null ? "No." + invoiceNo : "（番号不明・出荷 " + shipment.getShipmentNo() + "）"));
        }

        BigDecimal paid = state.paid();
        if (state.hasPayment()) {
            throw new IllegalStateException(String.format(
                    "伝票No.%s（%s）は出荷 %s に %s円 の入金が消込済みのため作廃できません。"
                            + "先に「売掛金」画面で該当の入金を取り消してから作廃してください"
                            + "（入金取消は管理者権限が必要です）。",
                    slip.getSlipNo(), nzName(shipment.getCustomerName()),
                    shipment.getShipmentNo(), paid.toPlainString()));
        }
    }

    /**
     * {@link #assertSlipVoidableForReceivable} と同じ判定を投げずに返す（事後の訂正の画面が先に「止まる」と見せるため・裁定 266）。
     * INVOICED＝請求書に載っている／PAID＝入金が消込済み／null＝止めない。止めるかどうかの正は assert の側
     */
    @Transactional(readOnly = true)
    public String receivableBlockReason(Slip slip) {
        if (slip == null || slip.getId() == null) return null;
        Shipment shipment = findDerivedBySlipId(slip.getId());
        if (shipment == null || "voided".equals(shipment.getStatus())) return null;
        ReceivableState state = receivableState(shipment);
        if (state.invoiced()) return "INVOICED";
        if (state.hasPayment()) return "PAID";
        return null;
    }

    private static String nzName(String s) {
        return s != null && !s.isBlank() ? s : "顧客不明";
    }

    @Transactional(propagation = Propagation.NESTED)
    public boolean removeDerivedShipmentBySlipId(Long slipId) {
        Shipment shipment = findDerivedBySlipId(slipId);
        if (shipment == null) {
            return true;
        }

        BigDecimal paid = paymentAllocationMapper.sumAllocatedByShipmentId(shipment.getId());
        if (paid != null && paid.compareTo(BigDecimal.ZERO) > 0) {
            flagForManualHandling(shipment,
                    "【要確認】元のSALE伝票が作廃されましたが、入金消込済みのため出荷を保持しています。");
            log.warn("派生出荷の削除をスキップ（消込済み）: shipmentNo={}, slipId={}, paid={}",
                    shipment.getShipmentNo(), slipId, paid);
            return false;
        }
        if (shipment.getInvoiceId() != null) {
            flagForManualHandling(shipment,
                    "【要確認】元のSALE伝票が作廃されましたが、請求書発行済みのため出荷を保持しています。");
            log.warn("派生出荷の削除をスキップ（請求書紐付き）: shipmentNo={}, slipId={}, invoiceId={}",
                    shipment.getShipmentNo(), slipId, shipment.getInvoiceId());
            return false;
        }

        LambdaQueryWrapper<ShipmentItem> itemWrapper = new LambdaQueryWrapper<>();
        itemWrapper.eq(ShipmentItem::getShipmentId, shipment.getId());
        shipmentItemMapper.delete(itemWrapper);
        shipmentMapper.deleteById(shipment.getId());
        log.info("派生出荷を削除: shipmentNo={}, slipId={}", shipment.getShipmentNo(), slipId);
        return true;
    }

    /**
     * SALE伝票の更新に伴い派生出荷の金額を更新する。
     * 派生出荷が無ければ新規作成。消込済み/請求書紐付きなら更新せず警告（unpaidガード）。
     *
     * <p><b>{@code NESTED}（savepoint）</b>: このメソッドは派生出荷が無いとき
     * {@code createFromSaleSlip} を呼ぶ = <b>採番経路に入る</b>ため、
     * 出荷番号の衝突がそのまま伝票更新を巻き戻す穴になっていた。savepoint なら衝突しても
     * savepoint まで戻るだけ（2026-09-25 までは REQUIRES_NEW で、2 本目の接続を要求していた）。</p>
     *
     * <p>なお内部呼び出し（{@code this.createFromSaleSlip}）はプロキシを通らないので、
     * <b>このメソッド自身の savepoint の中で</b>実行される — それで正しい。
     * 自己注入などでプロキシ経由に「直す」と savepoint が 1 段増えるだけで、隔離性は増えない。</p>
     *
     * @return true=更新（または新規作成）完了, false=ガードにより未更新
     */
    @Transactional(propagation = Propagation.NESTED)
    public boolean refreshDerivedShipmentFromSlip(Slip slip) {
        return doRefreshDerivedShipment(slip, false);
    }

    /**
     * Web の改単用（{@code ReceivableEditGuard} を通過した後に呼ぶ）。部分入金（新額 ≥ 既収）なら<b>金額を更新して状態を判り直す</b>。
     * 請求書・精算済みはガードが先に止めているので、ここに来たら防御として例外にする（黙って古い数を残さない）。
     * VBA 同期など<b>守門を通らない</b>呼び出しは、従来どおり 1 引数版（スキップして【要確認】を残す）。
     */
    @Transactional(propagation = Propagation.NESTED)
    public boolean refreshDerivedShipmentFromGuardedSlip(Slip slip) {
        return doRefreshDerivedShipment(slip, true);
    }

    private boolean doRefreshDerivedShipment(Slip slip, boolean guarded) {
        if (slip == null || slip.getId() == null) {
            return false;
        }
        Shipment shipment = findDerivedBySlipId(slip.getId());
        if (shipment == null) {
            createFromSaleSlip(slip);
            return true;
        }

        BigDecimal paid = paymentAllocationMapper.sumAllocatedByShipmentId(shipment.getId());
        if (guarded) {
            if (shipment.getInvoiceId() != null || "settled".equals(shipment.getStatus())) {
                throw new com.scrapmetalrecycling.exception.ReceivableLockedException(
                        shipment.getInvoiceId() != null ? com.scrapmetalrecycling.exception.ReceivableLockedException.INVOICED
                                : com.scrapmetalrecycling.exception.ReceivableLockedException.SETTLED,
                        "売掛金の側が請求書済み／精算済みのため、この伝票は直せません（守門を通らない経路）", java.util.Map.of());
            }
        } else if (paid != null && paid.compareTo(BigDecimal.ZERO) > 0) {
            flagForManualHandling(shipment,
                    "【要確認】元のSALE伝票が更新されましたが、入金消込済みのため出荷金額を更新していません。");
            log.warn("派生出荷の更新をスキップ（消込済み）: shipmentNo={}, slipId={}, paid={}",
                    shipment.getShipmentNo(), slip.getId(), paid);
            return false;
        }
        if (shipment.getInvoiceId() != null) {
            flagForManualHandling(shipment,
                    "【要確認】元のSALE伝票が更新されましたが、請求書発行済みのため出荷金額を更新していません。");
            log.warn("派生出荷の更新をスキップ（請求書紐付き）: shipmentNo={}, slipId={}, invoiceId={}",
                    shipment.getShipmentNo(), slip.getId(), shipment.getInvoiceId());
            return false;
        }

        // 伝票の確定金額を転記（createFromSaleSlip と同一ルール。ここでも再計算はしない）
        BigDecimal totalInclTax = slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO;
        BigDecimal taxAmount = slip.getTaxAmount() != null ? slip.getTaxAmount() : BigDecimal.ZERO;

        shipment.setCustomerName(slip.getCustomerName());
        if (slip.getCustomerId() != null) {
            shipment.setCustomerId(slip.getCustomerId());
        }
        shipment.setOurTotalWeight(slip.getTotalNetWeight());
        shipment.setSubtotalExclTax(totalInclTax.subtract(taxAmount));
        shipment.setTaxAmount(taxAmount);
        shipment.setTotalInclTax(totalInclTax);
        shipment.setTaxRate(slip.getTaxRate());
        shipment.setFinalAmount(totalInclTax);
        shipment.setOperatorName(slip.getOperatorName());
        if (guarded) {
            LocalDate due = redrawnDueDate(shipment, slip, totalInclTax);
            if (due != null) shipment.setPaymentDueDate(due);
        }
        shipment.setUpdatedAt(LocalDateTime.now());
        shipmentMapper.updateById(shipment);

        LambdaQueryWrapper<ShipmentItem> itemWrapper = new LambdaQueryWrapper<>();
        itemWrapper.eq(ShipmentItem::getShipmentId, shipment.getId());
        shipmentItemMapper.delete(itemWrapper);
        insertItemsFromSlip(shipment.getId(), slip, loadSlipItems(slip));
        if (guarded && paid != null && paid.compareTo(BigDecimal.ZERO) > 0) {
            updatePaymentStatus(shipment.getId());   // 部分入金のまま額が変わった: 残高・状態（新額＝既収なら精算済み）を判り直す
        }

        log.info("派生出荷を更新: shipmentNo={}, slipId={}, total={}, taxRate={}%",
                shipment.getShipmentNo(), slip.getId(), totalInclTax,
                SlipTaxCalculator.displayRate(slip.getTaxRate()));
        return true;
    }

    /** 人が入金予定日を変えた印（{@link #changePaymentDueDate} が備考へ書く）。これが在る出荷の期日は自動で引き直さない */
    static final String DUE_DATE_CHANGED_STAMP = "[期日変更]";

    /**
     * 検収訂正など守門を通った更新の後の入金予定日（売鉄記録 v7 第 2 便）。額が変われば請求ルール（AMOUNT 条件）の当たりも変わるし、
     * 買主の締め・支払の条件が後から入っていれば作った時の「+30 日」は古い。null＝今の値のまま（人が変えた／買主が分からない）。
     */
    private LocalDate redrawnDueDate(Shipment shipment, Slip slip, BigDecimal totalInclTax) {
        if (shipment.getNotes() != null && shipment.getNotes().contains(DUE_DATE_CHANGED_STAMP)) return null;
        Long customerId = shipment.getCustomerId();
        LocalDateTime date = shipment.getShipmentDate() != null ? shipment.getShipmentDate() : slip.getTransactionDate();
        if (customerId == null || date == null) return null;
        return resolvePaymentDueDate(customerId, date.toLocalDate(), totalInclTax);
    }

    /**
     * confirmed で停止している出荷を awaiting_payment へ前進させる。
     * PaymentService の消込前処理から呼ばれる（消込が必ず支払ステータス更新対象になるように）。
     */
    public void ensureAwaitingPayment(Long shipmentId) {
        Shipment shipment = shipmentMapper.selectById(shipmentId);
        if (shipment == null) return;
        if ("confirmed".equals(shipment.getStatus())) {
            shipment.setStatus("awaiting_payment");
            shipment.setUpdatedAt(LocalDateTime.now());
            shipmentMapper.updateById(shipment);
            log.info("消込前処理: shipmentNo={} を confirmed → awaiting_payment に前進", shipment.getShipmentNo());
        }
    }

    // ========== 入金予定日の単筆変更（F8 要求の未済分） ==========

    /** 入金予定日を変更してよいステータス。精算済み・作廃の期日を動かすと超過統計を汚すだけなので拒否 */
    private static final Set<String> DUE_DATE_EDITABLE_STATUSES =
            Set.of("awaiting_payment", "partial_paid", "confirmed");

    /**
     * 入金予定日を1件だけ変更する。PATCH 語義 — 触るのは期日・notes・updated_at の3列のみ
     * （PUT の全量再構築で明細を壊す事故経路を踏まない）。
     *
     * <p>{@code newDueDate = null} は「自動計算に戻す」— {@link #resolvePaymentDueDate} を
     * その場で再実行して結果を保存する。NULL は保存しない: 期日 NULL の行は FIFO で最後尾に
     * 沈み、期日超過にも本日期日にも入らず実質行方不明になる。</p>
     *
     * <p>専用監査表が無いため notes に旧値→新値を追記して痕跡を残す。</p>
     */
    public ShipmentDTO changePaymentDueDate(Long id, LocalDate newDueDate, String operator) {
        Shipment shipment = shipmentMapper.selectById(id);
        if (shipment == null) {
            throw new ResourceNotFoundException("出荷伝票が見つかりません: " + id);
        }
        if (!DUE_DATE_EDITABLE_STATUSES.contains(shipment.getStatus())) {
            throw new IllegalStateException(String.format(
                    "出荷伝票 %s は入金予定日を変更できない状態です（現状: %s）",
                    shipment.getShipmentNo(), shipment.getStatus()));
        }

        LocalDate shipDate = shipment.getShipmentDate() != null
                ? shipment.getShipmentDate().toLocalDate() : null;

        LocalDate resolved = newDueDate;
        if (resolved == null) {
            if (shipDate == null) {
                throw new IllegalStateException("出荷日が無いため入金予定日を自動計算できません: " + id);
            }
            resolved = resolvePaymentDueDate(shipment.getCustomerId(), shipDate, shipment.getTotalInclTax());
        }
        if (shipDate != null) {
            if (resolved.isBefore(shipDate)) {
                throw new IllegalArgumentException("入金予定日は出荷日より前にできません");
            }
            if (resolved.isAfter(shipDate.plusYears(2))) {
                // 2027年typo（findFutureYearAnomalies が本番で拾った実傷）型の年打ち間違いを止める
                throw new IllegalArgumentException("入金予定日が出荷日から2年以上先です。年の入力を確認してください");
            }
        }

        String oldLabel = shipment.getPaymentDueDate() != null
                ? shipment.getPaymentDueDate().toString() : "未設定";
        String stamp = String.format(DUE_DATE_CHANGED_STAMP + " %s → %s (%s %s)",
                oldLabel, resolved,
                (operator != null && !operator.isBlank()) ? operator : "操作者不明",
                LocalDate.now());

        // notes の追記は SQL 側（CASE + ||）で原子的に行う。Java で読んで結合すると
        // 複数タブの同時変更で片方の監査スタンプが消える（read-modify-write 競合）
        shipmentMapper.updateDueDateWithStamp(id, resolved, stamp, LocalDateTime.now());

        log.info("入金予定日変更: shipmentNo={} {} → {} operator={}",
                shipment.getShipmentNo(), oldLabel, resolved, operator);
        return getById(id);
    }

    /**
     * 派生出荷が<b>いま実際に存在するか</b>を、MyBatis の一次キャッシュを通さずに読み直す。
     *
     * <h2>なぜ {@link #findDerivedBySlipId} を直接呼んではいけないのか</h2>
     * <p>MyBatis の一次キャッシュは <b>SqlSession 単位</b>。同じ session で同じ問い合わせを
     * 二度すると、二度目は DB を見ずに<b>一度目の結果</b>を返す。</p>
     *
     * <p>これが修復経路で牙を剥く。{@code SlipService.correctSlipType} は早期 return より前に
     * {@link #assertSlipVoidableForReceivable} を通り、そこで
     * {@code findDerivedBySlipId} が<b>まだ出荷が無い時点の null</b> をキャッシュする。
     * その後に出荷が作られても、キャッシュした null を返せば<b>実際には在る行が「無い」に見える</b>
     * （2026-08-22・実 PostgreSQL で実測。CI の統合テストが捕まえた）。</p>
     *
     * <h2>🔴 別トランザクション（REQUIRES_NEW）で読み直してはいけない</h2>
     * <p>2026-09-25 までは REQUIRES_NEW の新しい session で読み直していた。派生出荷の作成が
     * savepoint（{@code NESTED}）になった今、出荷は<b>まだコミットされていない同じ取引の中</b>に在る。
     * 別接続からは見えないので「無い」と誤判定し、訂正ごと巻き戻してしまう。しかも 2 本目の
     * 接続を要求する（P1 ACC-002 の形）。だから<b>同じ接続・キャッシュ無視</b>で読む
     * （{@link ShipmentMapper#existsDerivedBySlipIdUncached} は {@code flushCache=TRUE}）。</p>
     */
    public boolean existsDerivedBySlipIdFresh(Long slipId) {
        return slipId != null && shipmentMapper.existsDerivedBySlipIdUncached(slipId);
    }

    /**
     * 派生出荷（source='SLIP'）を slipId で検索。
     *
     * <p><b>作廃済み（status='voided'）の行もそのまま返す。</b>
     * 部分ユニーク索引 {@code uk_shipment_slip_derived}（V6）に status 条件は無いので、
     * 作廃済みでも「その伝票の派生出荷はもう埋まっている」— 作り直しは索引に拒まれる。
     * 呼び出し側は状態を見て判断すること（{@link TaxReportService#backfillMissingShipments}
     * は作廃済みを「補完できた」と数えず、手動対応として人へ返す）。</p>
     */
    public Shipment findDerivedBySlipId(Long slipId) {
        if (slipId == null) return null;
        LambdaQueryWrapper<Shipment> qw = new LambdaQueryWrapper<>();
        qw.eq(Shipment::getSlipId, slipId)
          .eq(Shipment::getSource, "SLIP")
          .last("LIMIT 1");
        return shipmentMapper.selectOne(qw);
    }

    /** ガード時の警告メモ追記（手動対応フラグ） */
    private void flagForManualHandling(Shipment shipment, String message) {
        String notes = shipment.getNotes() != null ? shipment.getNotes() : "";
        if (!notes.contains(message)) {
            shipment.setNotes(notes.isEmpty() ? message : notes + "\n" + message);
        }
        shipment.setUpdatedAt(LocalDateTime.now());
        shipmentMapper.updateById(shipment);
    }

    /** 伝票明細を取得（未ロードならDBから） */
    private List<SlipItem> loadSlipItems(Slip slip) {
        List<SlipItem> items = slip.getItems();
        if (items == null || items.isEmpty()) {
            LambdaQueryWrapper<SlipItem> qw = new LambdaQueryWrapper<>();
            qw.eq(SlipItem::getSlipId, slip.getId()).orderByAsc(SlipItem::getLineNo);
            items = slipItemMapper.selectList(qw);
        }
        return items != null ? items : List.of();
    }

    /**
     * V25 以前に確定した SALE 伝票か（{@code tax_rate} が NULL = 内税10%で確定済み）。
     * この伝票の明細単価は<b>税込</b>で、出荷明細の単価列（税抜）とは意味がズレる。
     */
    private static boolean isLegacyInclusiveSale(Slip slip) {
        return slip != null
                && SlipTaxCalculator.isSale(slip.getSlipType())
                && slip.getTaxRate() == null;
    }

    /** 原単価・区分・行金額を転記する。旧内税の区分判定は元伝票 tax_rate NULL を維持する。 */
    private void insertItemsFromSlip(Long shipmentId, Slip slip, List<SlipItem> slipItems) {
        if (isLegacyInclusiveSale(slip) && !slipItems.isEmpty()) {
            log.warn("派生出荷 id={} の明細単価は【税込】（伝票 No.{} は V25 以前の内税SALE = tax_rate NULL）。"
                            + "税理士CSVは元伝票の旧内税規則で読む。"
                            + "金額の作り直しはしない — 元伝票の税率で判別すること。",
                    shipmentId, slip.getSlipNo());
        }
        int lineNo = 1;
        for (SlipItem si : slipItems) {
            BigDecimal netWeight = si.getNetWeight() != null ? si.getNetWeight() : BigDecimal.ZERO;
            BigDecimal unitPrice = si.getUnitPrice() != null ? si.getUnitPrice() : BigDecimal.ZERO;
            BigDecimal amount = si.getAmount() != null ? si.getAmount() : BigDecimal.ZERO;
            ShipmentItem item = ShipmentItem.builder()
                    .shipmentId(shipmentId)
                    .lineNo(lineNo++)
                    .productId(si.getProductId())
                    .productName(si.getProductName())
                    .agreedUnitPrice(unitPrice)
                    .priceTaxMode(slip.getTaxRate() == null ? "EXCL" : PriceTaxMode.normalize(si.getPriceTaxMode()))
                    .finalUnitPrice(unitPrice)
                    .ourWeight(netWeight)
                    .tareWeight(si.getEmptyWeight() != null ? si.getEmptyWeight() : BigDecimal.ZERO)  // 空車重量（税理士CSVの空車/重量/ダスト引きの元）
                    .grossWeight(si.getGrossWeight())
                    .netWeight(netWeight)
                    .finalWeight(netWeight)
                    .lineAmount(amount)
                    .build();
            shipmentItemMapper.insert(item);
        }
    }

    // ========== ヘルパーメソッド ==========

    /** 旧クライアントの無指定は、同じ商品・原単価なら税込を税抜へ読み替えない。 */
    static String resolveUpdatedPriceMode(CreateShipmentRequest.CreateShipmentItemRequest request, ShipmentItem original) {
        if (request.getPriceTaxMode() != null) return PriceTaxMode.normalize(request.getPriceTaxMode());
        if (original != null && java.util.Objects.equals(original.getProductId(), request.getProductId())
                && java.util.Objects.equals(original.getProductName(), request.getProductName())
                && original.getAgreedUnitPrice() != null && request.getAgreedUnitPrice() != null
                && original.getAgreedUnitPrice().compareTo(request.getAgreedUnitPrice()) == 0)
            return PriceTaxMode.normalize(original.getPriceTaxMode());
        return "EXCL";
    }

    /**
     * 明細行を計算して構築する。
     * netWeight = ourWeight - tareWeight
     * lineAmount = floor(netWeight * agreedUnitPrice)
     */
    private ShipmentItem buildItem(int lineNo, CreateShipmentRequest.CreateShipmentItemRequest req) {
        BigDecimal ourWeight = req.getOurWeight() != null ? req.getOurWeight() : BigDecimal.ZERO;
        BigDecimal tareWeight = req.getTareWeight() != null ? req.getTareWeight() : BigDecimal.ZERO;
        BigDecimal netWeight = ourWeight.subtract(tareWeight);

        BigDecimal lineAmount = netWeight.multiply(req.getAgreedUnitPrice())
                .setScale(0, RoundingMode.FLOOR);

        return ShipmentItem.builder()
                .lineNo(lineNo)
                .productId(req.getProductId())
                .productName(req.getProductName())
                .agreedUnitPrice(req.getAgreedUnitPrice())
                .priceTaxMode(PriceTaxMode.normalize(req.getPriceTaxMode()))
                .finalUnitPrice(req.getAgreedUnitPrice())
                .ourWeight(ourWeight)
                .theirWeight(req.getTheirWeight())
                .tareWeight(tareWeight)
                .grossWeight(req.getGrossWeight())
                .netWeight(netWeight)
                .finalWeight(netWeight)
                .lineAmount(lineAmount)
                .qualityNotes(req.getQualityNotes())
                .build();
    }

    /**
     * 支払期日の解決（優先順位）:
     *   0. 顧客の売掛回収条件（sales_closing_day + sales_payment_day 両方設定, V26/F8）
     *      → PaymentDueDateCalculator で締日→翌月入金日を計算。片方だけでは使わない
     *   1. 顧客に有効な請求ルール（customer_billing_rules, isActive=true, priority昇順）があり、
     *      条件（AMOUNT GTE/LTE/EQ、OTHER=無条件）に合致し、actionDescription から
     *      期日パターンが解釈できる場合 → ルールから計算
     *   2. それ以外 → 従来の顧客 paymentTerms 文字列解析（フォールバック）
     *
     * public: InvoiceService（請求書期日）からも共有ロジックとして利用する。
     */
    public LocalDate resolvePaymentDueDate(Long customerId, LocalDate shipmentDate, BigDecimal totalAmount) {
        if (customerId != null) {
            Customer customer = customerMapper.selectById(customerId);
            if (customer != null
                    && customer.getSalesClosingDay() != null
                    && customer.getSalesPaymentDay() != null) {
                // MONTHLY 固定で渡す: computeDueDate は締日/支払日の月末クランプ込みの
                // 共通算法（AP側と同一、方向無関係）。買掛側の closing_day/payment_day とは別列
                return PaymentDueDateCalculator.computeDueDate(shipmentDate, "MONTHLY",
                        customer.getSalesClosingDay(), customer.getSalesPaymentDay());
            }
        }
        try {
            LambdaQueryWrapper<CustomerBillingRule> qw = new LambdaQueryWrapper<>();
            qw.eq(CustomerBillingRule::getCustomerId, customerId)
              .eq(CustomerBillingRule::getIsActive, true)
              .orderByAsc(CustomerBillingRule::getPriority);
            List<CustomerBillingRule> rules = customerBillingRuleMapper.selectList(qw);

            for (CustomerBillingRule rule : rules) {
                if (!billingRuleMatches(rule, totalAmount)) {
                    continue;
                }
                LocalDate due = parseTermsToDueDate(rule.getActionDescription(), shipmentDate);
                if (due != null) {
                    log.info("請求ルールから支払期日を計算: customerId={} ruleId={} due={}",
                            customerId, rule.getId(), due);
                    return due;
                }
            }
        } catch (Exception e) {
            log.warn("請求ルールによる支払期日計算に失敗（paymentTermsへフォールバック）: {}", e.getMessage());
        }
        return calculatePaymentDueDate(customerId, shipmentDate);
    }

    /** 請求ルールの条件判定。AMOUNT: 税込合計 vs conditionValue、OTHER/条件なし: 常に合致 */
    private boolean billingRuleMatches(CustomerBillingRule rule, BigDecimal totalAmount) {
        String type = rule.getConditionType();
        if (type == null || type.isBlank() || "OTHER".equals(type)) {
            return true;
        }
        if ("AMOUNT".equals(type)) {
            if (totalAmount == null || rule.getConditionValue() == null) return false;
            int cmp = totalAmount.compareTo(rule.getConditionValue());
            return switch (rule.getConditionOperator() != null ? rule.getConditionOperator() : "") {
                case "GTE" -> cmp >= 0;
                case "LTE" -> cmp <= 0;
                case "EQ" -> cmp == 0;
                default -> false;
            };
        }
        // PRODUCT 等はこの文脈（出荷全体の期日）では判定不能 → 不一致扱い
        return false;
    }

    /**
     * 支払条件文字列 → 支払期日。解釈不能なら null。
     *   "30" → 30日後 / "翌々月末"を含む → 翌々月末 / "翌月末"を含む → 翌月末
     */
    private LocalDate parseTermsToDueDate(String terms, LocalDate shipmentDate) {
        if (terms == null || terms.isBlank()) return null;
        String t = terms.trim();

        // 数値のみの場合は日数として解釈
        try {
            int days = Integer.parseInt(t);
            return shipmentDate.plusDays(days);
        } catch (NumberFormatException ignored) {
            // pass
        }

        // "翌々月末" を含む場合（"翌月末" より先に判定）
        if (t.contains("翌々月末")) {
            LocalDate twoMonths = shipmentDate.plusMonths(2);
            return twoMonths.withDayOfMonth(twoMonths.lengthOfMonth());
        }

        // "翌月末" を含む場合
        if (t.contains("翌月末")) {
            LocalDate nextMonth = shipmentDate.plusMonths(1);
            return nextMonth.withDayOfMonth(nextMonth.lengthOfMonth());
        }

        return null;
    }

    /**
     * 顧客の支払条件から支払期日を計算する（フォールバック経路）。
     * paymentTerms の例: "月末締め翌月末払い" → 翌月末, "30" → 30日後
     */
    private LocalDate calculatePaymentDueDate(Long customerId, LocalDate shipmentDate) {
        Customer customer = customerMapper.selectById(customerId);
        LocalDate parsed = customer != null
                ? parseTermsToDueDate(customer.getPaymentTerms(), shipmentDate)
                : null;
        if (parsed != null) {
            return parsed;
        }
        // デフォルト: 翌月末払い
        return shipmentDate.plusMonths(1).withDayOfMonth(
                shipmentDate.plusMonths(1).lengthOfMonth());
    }

    private ShipmentDTO toDTO(Shipment s, int photoCount, BigDecimal paidAmount) {
        BigDecimal total = s.getTotalInclTax() != null ? s.getTotalInclTax() : BigDecimal.ZERO;
        BigDecimal paid = paidAmount != null ? paidAmount : BigDecimal.ZERO;
        BigDecimal unpaid = total.subtract(paid).max(BigDecimal.ZERO);

        return ShipmentDTO.builder()
                .id(s.getId())
                .shipmentNo(s.getShipmentNo())
                .shipmentDate(s.getShipmentDate())
                .customerId(s.getCustomerId())
                .customerName(s.getCustomerName())
                .status(s.getStatus())
                .ourTotalWeight(s.getOurTotalWeight())
                .theirTotalWeight(s.getTheirTotalWeight())
                .subtotalExclTax(s.getSubtotalExclTax())
                .taxAmount(s.getTaxAmount())
                .totalInclTax(s.getTotalInclTax())
                .taxRate(s.getTaxRate())
                .finalAmount(s.getFinalAmount())
                .paymentDueDate(s.getPaymentDueDate())
                .vehiclePlate(s.getVehiclePlate())
                .driverInfo(s.getDriverInfo())
                .transportType(s.getTransportType())
                .freightBearer(s.getFreightBearer())
                .freightAmount(s.getFreightAmount())
                .operatorName(s.getOperatorName())
                .notes(s.getNotes())
                .tags(s.getTags())
                .createdAt(s.getCreatedAt())
                .updatedAt(s.getUpdatedAt())
                .confirmedAt(s.getConfirmedAt())
                .slipId(s.getSlipId())
                .source(s.getSource())
                .invoiceId(s.getInvoiceId())
                .voidedAt(s.getVoidedAt())
                .voidedBy(s.getVoidedBy())
                .voidReason(s.getVoidReason())
                .items(s.getItems() != null
                        ? s.getItems().stream().map(this::toItemDTO).collect(Collectors.toList())
                        : List.of())
                .adjustments(s.getAdjustments() != null
                        ? s.getAdjustments().stream().map(this::toAdjustmentDTO).collect(Collectors.toList())
                        : List.of())
                .photoCount(photoCount)
                .paidAmount(paid)
                .unpaidAmount(unpaid)
                .build();
    }

    private ShipmentItemDTO toItemDTO(ShipmentItem item) {
        return ShipmentItemDTO.builder()
                .id(item.getId())
                .lineNo(item.getLineNo())
                .productId(item.getProductId())
                .productName(item.getProductName())
                .agreedUnitPrice(item.getAgreedUnitPrice())
                .priceTaxMode(PriceTaxMode.normalize(item.getPriceTaxMode()))
                .finalUnitPrice(item.getFinalUnitPrice())
                .ourWeight(item.getOurWeight())
                .theirWeight(item.getTheirWeight())
                .tareWeight(item.getTareWeight())
                .grossWeight(item.getGrossWeight())
                .netWeight(item.getNetWeight())
                .finalWeight(item.getFinalWeight())
                .lineAmount(item.getLineAmount())
                .qualityNotes(item.getQualityNotes())
                .build();
    }

    private ShipmentAdjustmentDTO toAdjustmentDTO(ShipmentAdjustment adj) {
        return ShipmentAdjustmentDTO.builder()
                .id(adj.getId())
                .shipmentId(adj.getShipmentId())
                .lineId(adj.getLineId())
                .adjustmentType(adj.getAdjustmentType())
                .originalValue(adj.getOriginalValue())
                .adjustedValue(adj.getAdjustedValue())
                .reason(adj.getReason())
                .operatorName(adj.getOperatorName())
                .createdAt(adj.getCreatedAt())
                .build();
    }
}
