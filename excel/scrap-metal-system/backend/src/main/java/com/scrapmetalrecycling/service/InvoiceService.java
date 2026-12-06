package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.scrapmetalrecycling.dto.InvoiceDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Invoice;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.InvoiceMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 請求書サービス — 月末締め一括請求・出荷紐付け・入金ロールアップ
 *
 * 請求書ライフサイクル: ISSUED → PARTIAL → PAID（+ CANCELLED）
 * 金額は紐付く出荷（shipments）の確定金額を合算する:
 *   subtotal   = Σ subtotal_excl_tax
 *   tax_amount = Σ tax_amount
 *   total      = Σ total_incl_tax
 * ※ 出荷金額は既に確定値（SALE伝票派生分は内税転記済み）— ここでは再計算しない。
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class InvoiceService {

    private final InvoiceMapper invoiceMapper;
    private final CustomerMapper customerMapper;
    private final ShipmentMapper shipmentMapper;
    private final PaymentAllocationMapper paymentAllocationMapper;
    private final ShipmentService shipmentService;

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final DateTimeFormatter YM_FMT = DateTimeFormatter.ofPattern("yyyyMM");

    /** 請求対象の出荷ステータス */
    private static final Set<String> INVOICEABLE_STATUSES = Set.of("awaiting_payment", "partial_paid");

    /** 発行済み系ステータス（削除ガード対象） */
    private static final Set<String> ISSUED_FAMILY = Set.of("ISSUED", "PARTIAL", "PAID");
    /** 顧客詳細の「請求書番号メモ」の行（旧・発票号マスタ）。null は状態列ができる前の旧行 */
    private static final Set<String> MEMO_STATUSES = Set.of("ACTIVE", "INACTIVE");

    // ========== 参照 ==========

    @Transactional(readOnly = true)
    public List<InvoiceDTO> getAll() {
        LambdaQueryWrapper<Invoice> wrapper = new LambdaQueryWrapper<>();
        wrapper.orderByDesc(Invoice::getUpdatedAt);
        return invoiceMapper.selectList(wrapper).stream().map(this::toDTO).collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public InvoiceDTO getById(Long id) {
        Invoice invoice = invoiceMapper.selectById(id);
        if (invoice == null) throw new ResourceNotFoundException("請求書が見つかりません: " + id);
        return toDTO(invoice);
    }

    @Transactional(readOnly = true)
    public List<InvoiceDTO> getByCustomerId(Long customerId) {
        return invoiceMapper.findByCustomerId(customerId).stream().map(this::toDTO).collect(Collectors.toList());
    }

    /**
     * 売掛金画面の請求書一覧 — 月末締めで発行した本物の請求書だけ（F8-D）。
     * 顧客詳細で手入力する「請求書番号メモ」(ACTIVE/INACTIVE) は含めない。
     */
    @Transactional(readOnly = true)
    public List<InvoiceDTO> listIssued() {
        List<Invoice> rows = invoiceMapper.findIssuedFamily();
        if (rows.isEmpty()) return List.of();

        Map<Long, Integer> counts = new LinkedHashMap<>();
        for (Map<String, Object> r : invoiceMapper.countShipmentsByInvoice()) {
            Object id = r.get("invoice_id");
            Object cnt = r.get("cnt");
            if (id instanceof Number n && cnt instanceof Number c) {
                counts.put(n.longValue(), c.intValue());
            }
        }
        return rows.stream().map(i -> {
            InvoiceDTO dto = toDTO(i);
            dto.setShipmentCount(counts.getOrDefault(i.getId(), 0));
            return dto;
        }).collect(Collectors.toList());
    }

    /** 請求書に紐付く出荷の一覧（一覧行の展開用）。金額は転記値をそのまま読む */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listShipments(Long invoiceId) {
        LambdaQueryWrapper<Shipment> qw = new LambdaQueryWrapper<>();
        qw.eq(Shipment::getInvoiceId, invoiceId).orderByAsc(Shipment::getShipmentDate);
        List<Shipment> shipments = shipmentMapper.selectList(qw);

        List<Map<String, Object>> out = new ArrayList<>();
        for (Shipment s : shipments) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", s.getId());
            row.put("shipmentNo", s.getShipmentNo());
            row.put("shipmentDate", s.getShipmentDate());
            row.put("status", s.getStatus());
            row.put("totalInclTax", nvl(s.getTotalInclTax()));
            // paidAmount は締まった額（振込手数料として締めた分も含む）。画面は feeAmount を引いて「入金」「手数料」の 2 行にする（裁定 275）
            row.put("paidAmount", nvl(paymentAllocationMapper.sumAllocatedByShipmentId(s.getId())));
            row.put("feeAmount", nvl(paymentAllocationMapper.sumFeeByShipmentId(s.getId())));
            row.put("slipId", s.getSlipId());
            out.add(row);
        }
        return out;
    }

    @Transactional(readOnly = true)
    public List<InvoiceDTO> search(String keyword) {
        if (keyword == null || keyword.trim().isEmpty()) return getAll();
        return invoiceMapper.search(keyword.trim()).stream().map(this::toDTO).collect(Collectors.toList());
    }

    // ========== 旧・発票号マスタ互換 CRUD ==========

    public InvoiceDTO create(InvoiceDTO dto) {
        Customer customer = customerMapper.selectById(dto.getCustomerId());
        if (customer == null) throw new ResourceNotFoundException("顧客が見つかりません: " + dto.getCustomerId());

        Invoice invoice = Invoice.builder()
                .invoiceNo(dto.getInvoiceNo())
                .customerId(dto.getCustomerId())
                .customerName(customer.getName())
                .status("ACTIVE")
                .notes(dto.getNotes())
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();
        invoiceMapper.insert(invoice);
        return toDTO(invoice);
    }

    /**
     * 旧・発票号マスタ用の更新。**発行済みの請求書には番号・ステータスを触らせない**（F8-D）。
     *
     * <p>この経路は顧客詳細の「請求書番号メモ」用に開いている(OPERATOR も使う)。だが
     * 発行済み請求書に対して status を渡せてしまうと、入金消込済みでも PUT 一発で
     * CANCELLED にでき、cancelInvoice() の「消込済みは取消不可」ガードも出荷の紐付け
     * 解除も丸ごと迂回できた。取消は cancel、金額の変化は消込のロールアップ経由が
     * 唯一の正しい経路なので、ここでは備考だけ通す。</p>
     */
    public InvoiceDTO update(Long id, InvoiceDTO dto) {
        Invoice invoice = invoiceMapper.selectById(id);
        if (invoice == null) throw new ResourceNotFoundException("請求書が見つかりません: " + id);

        boolean issued = invoice.getStatus() != null
                && (ISSUED_FAMILY.contains(invoice.getStatus()) || "CANCELLED".equals(invoice.getStatus()));
        if (issued) {
            boolean touchesNo = dto.getInvoiceNo() != null
                    && !dto.getInvoiceNo().equals(invoice.getInvoiceNo());
            boolean touchesStatus = dto.getStatus() != null
                    && !dto.getStatus().equals(invoice.getStatus());
            if (touchesNo || touchesStatus) {
                throw new IllegalStateException(
                        "発行済みの請求書は番号・ステータスを直接変更できません（取消は cancel、"
                        + "入金は消込から反映されます）: " + invoice.getInvoiceNo());
            }
        } else {
            if (dto.getInvoiceNo() != null) invoice.setInvoiceNo(dto.getInvoiceNo());
            if (dto.getStatus() != null) invoice.setStatus(dto.getStatus());
        }
        if (dto.getNotes() != null) invoice.setNotes(dto.getNotes());
        invoice.setUpdatedAt(LocalDateTime.now());

        invoiceMapper.updateById(invoice);
        return toDTO(invoice);
    }

    /**
     * 削除ガード: この経路（{@code DELETE /invoices/{id}}）は顧客詳細の「請求書番号メモ」用に開いている
     * （OPERATOR も使う）ので、<b>番号メモの行しか消せない</b>（P1-5・方案 b・2026-09-26）。
     *
     * <p>以前は発行済み（ISSUED/PARTIAL/PAID）だけを拒んでいて、<b>取消済み（CANCELLED）・下書き（DRAFT）の
     * 請求書はメモの削除で消せた</b> —— 取消の記録（何をいつ取り消したか）ごと消える。発行済みの請求書を
     * 消したいときは、先に cancelInvoice() で取消する（取消した請求書は記録として残す）。</p>
     */
    public void delete(Long id) {
        Invoice invoice = invoiceMapper.selectById(id);
        if (invoice == null) return;
        String status = invoice.getStatus();
        if (status != null && !MEMO_STATUSES.contains(status)) {
            throw new IllegalStateException(ISSUED_FAMILY.contains(status)
                    ? "発行済みの請求書は削除できません。先に取消（cancel）してください: " + invoice.getInvoiceNo()
                    : "請求書（" + status + "）は番号メモの削除では消せません: " + invoice.getInvoiceNo());
        }
        invoiceMapper.deleteById(id);
    }

    // ========== 請求書生成 ==========

    /**
     * 指定顧客の未請求出荷（invoice_id IS NULL, awaiting_payment/partial_paid,
     * 出荷日 <= 締日）を集約して請求書を発行する。
     *
     * @throws IllegalStateException 請求対象の出荷が1件もない場合
     */
    public InvoiceDTO generateForCustomer(Long customerId, LocalDate closingDate) {
        if (customerId == null || closingDate == null) {
            throw new IllegalArgumentException("customerId と closingDate は必須です");
        }
        Customer customer = customerMapper.selectById(customerId);
        if (customer == null) throw new ResourceNotFoundException("顧客が見つかりません: " + customerId);

        List<Shipment> eligible = findUninvoicedShipments(customerId, closingDate);
        if (eligible.isEmpty()) {
            throw new IllegalStateException(
                    String.format("請求対象の出荷がありません: customerId=%d, 締日=%s", customerId, closingDate));
        }

        BigDecimal subtotal = BigDecimal.ZERO;
        BigDecimal tax = BigDecimal.ZERO;
        BigDecimal total = BigDecimal.ZERO;
        for (Shipment s : eligible) {
            subtotal = subtotal.add(nvl(s.getSubtotalExclTax()));
            tax = tax.add(nvl(s.getTaxAmount()));
            total = total.add(nvl(s.getTotalInclTax()));
        }

        LocalDate issueDate = LocalDate.now(JST);
        // 支払期日: 出荷と同じ解決ロジック（請求ルール → paymentTerms → 翌月末）を締日基準で適用
        LocalDate dueDate = shipmentService.resolvePaymentDueDate(customerId, closingDate, total);

        LocalDateTime now = LocalDateTime.now();
        Invoice invoice = Invoice.builder()
                .invoiceNo(generateInvoiceNo(closingDate))
                .customerId(customerId)
                .customerName(customer.getName())
                .status("ISSUED")
                .issueDate(issueDate)
                .closingDate(closingDate)
                .dueDate(dueDate)
                .subtotal(subtotal)
                .taxAmount(tax)
                .totalAmount(total)
                .paidAmount(BigDecimal.ZERO)
                .createdAt(now)
                .updatedAt(now)
                .build();
        invoiceMapper.insert(invoice);

        // 出荷を請求書に紐付け
        for (Shipment s : eligible) {
            s.setInvoiceId(invoice.getId());
            s.setUpdatedAt(now);
            shipmentMapper.updateById(s);
        }

        log.info("請求書発行: invoiceNo={}, customer={}, shipments={}, total={}",
                invoice.getInvoiceNo(), customer.getName(), eligible.size(), total);

        InvoiceDTO dto = toDTO(invoice);
        dto.setShipmentCount(eligible.size());
        return dto;
    }

    /**
     * 月末一括発行: 未請求出荷を持つ全顧客に対して generateForCustomer を実行する。
     *
     * @return 顧客ごとの結果リスト（status=OK/ERROR）
     */
    public List<Map<String, Object>> generateMonthEnd(LocalDate closingDate) {
        if (closingDate == null) {
            throw new IllegalArgumentException("closingDate は必須です");
        }

        LambdaQueryWrapper<Shipment> qw = new LambdaQueryWrapper<>();
        qw.isNull(Shipment::getInvoiceId)
          .in(Shipment::getStatus, INVOICEABLE_STATUSES)
          .lt(Shipment::getShipmentDate, closingDate.plusDays(1).atStartOfDay())
          .isNotNull(Shipment::getCustomerId);
        List<Shipment> candidates = shipmentMapper.selectList(qw);

        Map<Long, List<Shipment>> byCustomer = candidates.stream()
                .collect(Collectors.groupingBy(Shipment::getCustomerId, LinkedHashMap::new, Collectors.toList()));

        List<Map<String, Object>> results = new ArrayList<>();
        for (Map.Entry<Long, List<Shipment>> entry : byCustomer.entrySet()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("customerId", entry.getKey());
            row.put("customerName", entry.getValue().get(0).getCustomerName());
            try {
                InvoiceDTO invoice = generateForCustomer(entry.getKey(), closingDate);
                row.put("status", "OK");
                row.put("invoiceId", invoice.getId());
                row.put("invoiceNo", invoice.getInvoiceNo());
                row.put("totalAmount", invoice.getTotalAmount());
                row.put("shipmentCount", invoice.getShipmentCount());
            } catch (Exception e) {
                row.put("status", "ERROR");
                row.put("message", e.getMessage());
                log.warn("月末請求書発行失敗: customerId={}, error={}", entry.getKey(), e.getMessage());
            }
            results.add(row);
        }

        log.info("月末一括請求: 締日={}, 対象顧客={}件", closingDate, results.size());
        return results;
    }

    // ========== 入金ロールアップ ==========

    /**
     * 出荷への入金消込を紐付く請求書へロールアップする。
     * PaymentService の消込パス（手動/FIFO）から呼ばれる。
     */
    public void rollUpPaymentToInvoice(Long shipmentId) {
        if (shipmentId == null) return;
        Shipment shipment = shipmentMapper.selectById(shipmentId);
        if (shipment == null || shipment.getInvoiceId() == null) return;
        recalcInvoicePayment(shipment.getInvoiceId());
    }

    /**
     * 請求書の paid_amount を紐付く出荷の消込合計から再計算し、
     * ステータスを ISSUED / PARTIAL / PAID に更新する。
     */
    public void recalcInvoicePayment(Long invoiceId) {
        Invoice invoice = invoiceMapper.selectById(invoiceId);
        if (invoice == null) return;
        if ("CANCELLED".equals(invoice.getStatus())) return;

        BigDecimal paid = sumPaidForInvoice(invoiceId);
        BigDecimal total = nvl(invoice.getTotalAmount());

        invoice.setPaidAmount(paid);
        if (total.compareTo(BigDecimal.ZERO) > 0 && paid.compareTo(total) >= 0) {
            invoice.setStatus("PAID");
        } else if (paid.compareTo(BigDecimal.ZERO) > 0) {
            invoice.setStatus("PARTIAL");
        } else if (ISSUED_FAMILY.contains(invoice.getStatus())) {
            invoice.setStatus("ISSUED");
        }
        invoice.setUpdatedAt(LocalDateTime.now());
        invoiceMapper.updateById(invoice);

        log.info("請求書入金ロールアップ: invoiceNo={}, paid={}/{}, status={}",
                invoice.getInvoiceNo(), paid, total, invoice.getStatus());
    }

    // ========== 取消 ==========

    /**
     * 請求書取消: 出荷の紐付けを解除（invoice_id=NULL）し、CANCELLED にする。
     * 入金消込済み（paid_amount > 0）の請求書は取消不可。
     */
    public InvoiceDTO cancelInvoice(Long id) {
        Invoice invoice = invoiceMapper.selectById(id);
        if (invoice == null) throw new ResourceNotFoundException("請求書が見つかりません: " + id);
        if ("CANCELLED".equals(invoice.getStatus())) {
            throw new IllegalStateException("既に取消済みの請求書です: " + invoice.getInvoiceNo());
        }

        BigDecimal paid = sumPaidForInvoice(id);
        if (paid.compareTo(BigDecimal.ZERO) > 0) {
            throw new IllegalStateException(String.format(
                    "入金消込済み（%s円）の請求書は取消できません: %s", paid, invoice.getInvoiceNo()));
        }

        // 紐付く出荷を一括で解除（updateById は null を無視するため UpdateWrapper で明示的に NULL 化）
        LambdaUpdateWrapper<Shipment> unlink = new LambdaUpdateWrapper<>();
        unlink.eq(Shipment::getInvoiceId, id)
              .set(Shipment::getInvoiceId, null)
              .set(Shipment::getUpdatedAt, LocalDateTime.now());
        shipmentMapper.update(null, unlink);

        invoice.setStatus("CANCELLED");
        invoice.setUpdatedAt(LocalDateTime.now());
        invoiceMapper.updateById(invoice);

        log.info("請求書取消: invoiceNo={}", invoice.getInvoiceNo());
        return toDTO(invoice);
    }

    // ========== ヘルパー ==========

    /** 顧客の未請求出荷（invoice_id IS NULL, 請求対象ステータス, 出荷日 <= 締日）を取得 */
    private List<Shipment> findUninvoicedShipments(Long customerId, LocalDate closingDate) {
        LambdaQueryWrapper<Shipment> qw = new LambdaQueryWrapper<>();
        qw.eq(Shipment::getCustomerId, customerId)
          .isNull(Shipment::getInvoiceId)
          .in(Shipment::getStatus, INVOICEABLE_STATUSES)
          .lt(Shipment::getShipmentDate, closingDate.plusDays(1).atStartOfDay())
          .orderByAsc(Shipment::getShipmentDate);
        return shipmentMapper.selectList(qw);
    }

    /** 請求書番号生成: INV-yyyyMM-NNN（締月内連番） */
    private String generateInvoiceNo(LocalDate closingDate) {
        String prefix = "INV-" + closingDate.format(YM_FMT) + "-";
        LambdaQueryWrapper<Invoice> qw = new LambdaQueryWrapper<>();
        qw.likeRight(Invoice::getInvoiceNo, prefix);
        Long count = invoiceMapper.selectCount(qw);
        return prefix + String.format("%03d", (count != null ? count : 0) + 1);
    }

    /** 請求書に紐付く出荷全体の消込済み合計 */
    private BigDecimal sumPaidForInvoice(Long invoiceId) {
        LambdaQueryWrapper<Shipment> qw = new LambdaQueryWrapper<>();
        qw.eq(Shipment::getInvoiceId, invoiceId);
        List<Shipment> shipments = shipmentMapper.selectList(qw);
        BigDecimal paid = BigDecimal.ZERO;
        for (Shipment s : shipments) {
            BigDecimal p = paymentAllocationMapper.sumAllocatedByShipmentId(s.getId());
            if (p != null) paid = paid.add(p);
        }
        return paid;
    }

    private static BigDecimal nvl(BigDecimal v) {
        return v != null ? v : BigDecimal.ZERO;
    }

    private InvoiceDTO toDTO(Invoice i) {
        return InvoiceDTO.builder()
                .id(i.getId())
                .invoiceNo(i.getInvoiceNo())
                .customerId(i.getCustomerId())
                .customerName(i.getCustomerName())
                .status(i.getStatus())
                .issueDate(i.getIssueDate())
                .closingDate(i.getClosingDate())
                .dueDate(i.getDueDate())
                .subtotal(i.getSubtotal())
                .taxAmount(i.getTaxAmount())
                .totalAmount(i.getTotalAmount())
                .paidAmount(i.getPaidAmount())
                .notes(i.getNotes())
                .createdAt(i.getCreatedAt())
                .updatedAt(i.getUpdatedAt())
                .build();
    }
}
