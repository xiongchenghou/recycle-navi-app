package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.InventoryDTO;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.mapper.*;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

@Slf4j
@Service
@Transactional
@RequiredArgsConstructor
public class InventoryService {

    private final InventoryTransactionMapper transactionMapper;
    private final OutboundShipmentMapper shipmentMapper;
    private final OutboundShipmentItemMapper shipmentItemMapper;
    private final InventorySnapshotMapper snapshotMapper;
    private final InventorySnapshotItemMapper snapshotItemMapper;
    private final ProductMapper productMapper;
    private final SlipItemMapper slipItemMapper;

    @Autowired(required = false)
    private VbaWriteAuditService vbaWriteAuditService;

    // ========== 在庫レベル ==========

    /**
     * 商品別在庫レベル取得（カテゴリフィルター対応）
     */
    public List<InventoryDTO.StockLevelResponse> getStockLevels(String category) {
        List<Map<String, Object>> raw = transactionMapper.getStockLevels();

        // 商品マスタからカテゴリ情報を取得
        Map<Long, Product> productMap = new HashMap<>();
        List<Product> products = productMapper.selectList(null);
        for (Product p : products) {
            productMap.put(p.getId(), p);
        }

        List<InventoryDTO.StockLevelResponse> result = new ArrayList<>();
        for (Map<String, Object> row : raw) {
            Long productId = ((Number) row.get("product_id")).longValue();
            String productName = (String) row.get("product_name");
            BigDecimal inbound = toBigDecimal(row.get("inbound_weight"));
            BigDecimal outbound = toBigDecimal(row.get("outbound_weight"));
            BigDecimal adjustment = toBigDecimal(row.get("adjustment_weight"));
            BigDecimal currentStock = inbound.subtract(outbound).add(adjustment);

            Product product = productMap.get(productId);
            String cat = product != null ? product.getCategory() : "";

            // カテゴリフィルター
            if (category != null && !category.isEmpty() && !category.equals(cat)) {
                continue;
            }

            result.add(InventoryDTO.StockLevelResponse.builder()
                    .productId(productId)
                    .productName(productName)
                    .category(cat)
                    .inboundWeight(inbound)
                    .outboundWeight(outbound)
                    .adjustmentWeight(adjustment)
                    .currentStock(currentStock)
                    .build());
        }

        return result;
    }

    // ========== 入出庫履歴 ==========

    /**
     * 入出庫取引一覧（日付範囲・種別フィルター）
     */
    public List<InventoryTransaction> getMovement(LocalDate from, LocalDate to, String type) {
        return transactionMapper.findByDateRange(from, to, type);
    }

    /**
     * ページング付き取引一覧
     */
    public InventoryDTO.PagedResult<InventoryTransaction> getTransactions(
            LocalDate from, LocalDate to, String type, int page, int size) {
        long total = transactionMapper.countByDateRange(from, to, type);
        int offset = (page - 1) * size;
        List<InventoryTransaction> list = transactionMapper.findByDateRangePaged(from, to, type, size, offset);
        int totalPages = (int) Math.ceil((double) total / size);

        return InventoryDTO.PagedResult.<InventoryTransaction>builder()
                .total(total)
                .page(page)
                .size(size)
                .totalPages(totalPages)
                .list(list)
                .build();
    }

    // ========== 入庫（出納帳連動） ==========

    /**
     * 出納帳確認時 → 入庫トランザクション生成
     */
    public void createInboundFromLedger(Long ledgerEntryId, Slip slip) {
        // 伝票明細を取得
        LambdaQueryWrapper<SlipItem> qw = new LambdaQueryWrapper<>();
        qw.eq(SlipItem::getSlipId, slip.getId());
        List<SlipItem> items = slipItemMapper.selectList(qw);

        for (SlipItem item : items) {
            if (item.getNetWeight() == null || item.getNetWeight().compareTo(BigDecimal.ZERO) <= 0) {
                continue;
            }

            InventoryTransaction tx = InventoryTransaction.builder()
                    .productId(item.getProductId())
                    .productName(item.getProductName())
                    .transactionType("INBOUND")
                    .weight(item.getNetWeight())
                    .ledgerEntryId(ledgerEntryId)
                    .slipId(slip.getId())
                    .slipItemId(item.getId())
                    .operatorName(slip.getOperatorName())
                    .notes("伝票No." + slip.getSlipNo() + " 出納帳確認")
                    .createdAt(LocalDateTime.now())
                    .build();
            transactionMapper.insert(tx);
        }

        log.info("入庫トランザクション作成: ledgerEntryId={}, slipId={}, items={}", ledgerEntryId, slip.getId(), items.size());
    }

    /**
     * 後日払い（PAY_LATER）の入庫を伝票の状態に合わせる（大王 2026-09-27 12:5x「印刷当天就入库」）。
     *
     * <p>現金・月結・振込は従来どおり「出納帳へ記入」で入庫する（{@link #createInboundFromLedger}）。
     * 後日払いは記入が何日も後（お客様が伝票を持って来た日）なので、それを待つと品物は庭に在るのに在庫に無い。
     * だから<b>印刷した時点</b>で出納帳に結び付けずに入庫を立て、印刷取消・作廃で消す。支払（記入）では立てない。</p>
     *
     * <ul>
     *   <li>後日払いの仕入で、印刷済み・記入済み（テストの伝票を除く）→ 入庫が 1 行も無ければ立てる
     *       （この便より前に払った伝票は出納帳由来の入庫を持っているので二重にしない）</li>
     *   <li>それ以外（未印刷へ戻した・作廃・後日払いでなくなった）→ 出納帳に結び付かない入庫を消す</li>
     * </ul>
     */
    public void syncPayLaterInbound(Slip slip) {
        if (slip == null || slip.getId() == null) return;
        boolean wanted = com.scrapmetalrecycling.util.PayLaterRule.isPayLater(slip.getPaymentMethod())
                && !"SALE".equals(slip.getSlipType())
                && !Boolean.TRUE.equals(slip.getIsTest())
                && ("PRINTED".equals(slip.getStatus()) || "LEDGER_CONFIRMED".equals(slip.getStatus()));
        if (!wanted) {
            int removed = transactionMapper.deleteUnledgeredInboundBySlipId(slip.getId());
            if (removed > 0) log.info("後日払いの入庫を取消: slipId={} 削除件数={}", slip.getId(), removed);
            return;
        }
        if (transactionMapper.countInboundBySlipId(slip.getId()) > 0) return;

        LambdaQueryWrapper<SlipItem> qw = new LambdaQueryWrapper<>();
        qw.eq(SlipItem::getSlipId, slip.getId());
        int n = 0;
        for (SlipItem item : slipItemMapper.selectList(qw)) {
            if (item.getNetWeight() == null || item.getNetWeight().compareTo(BigDecimal.ZERO) <= 0) continue;
            transactionMapper.insert(InventoryTransaction.builder()
                    .productId(item.getProductId())
                    .productName(item.getProductName())
                    .transactionType("INBOUND")
                    .weight(item.getNetWeight())
                    .slipId(slip.getId())
                    .slipItemId(item.getId())
                    .operatorName(slip.getOperatorName())
                    .notes("伝票No." + slip.getSlipNo() + " 後日払い・印刷")
                    .createdAt(LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE))
                    .build());
            n++;
        }
        log.info("後日払いの入庫を作成（印刷）: slipId={} 行数={}", slip.getId(), n);
    }

    /**
     * 出納帳取消時 → 入庫トランザクション削除
     */
    public int reverseInboundByLedgerEntry(Long ledgerEntryId) {
        List<InventoryTransaction> txs = transactionMapper.findByLedgerEntryId(ledgerEntryId);
        for (InventoryTransaction tx : txs) {
            transactionMapper.deleteById(tx.getId());
        }
        log.info("入庫トランザクション取消: ledgerEntryId={}, 削除件数={}", ledgerEntryId, txs.size());
        return txs.size();
    }

    // ========== 出荷管理 ==========

    /**
     * 出荷作成（出荷 + 明細 + OUTBOUNDトランザクション）
     */
    public OutboundShipment createOutboundShipment(InventoryDTO.OutboundShipmentRequest request) {
        // 出荷番号採番
        Integer maxNo = shipmentMapper.findMaxShipmentNo();
        int nextNo = (maxNo != null ? maxNo : 0) + 1;
        String shipmentNo = String.format("OS-%06d", nextNo);

        BigDecimal totalWeight = BigDecimal.ZERO;
        BigDecimal totalAmount = BigDecimal.ZERO;

        OutboundShipment shipment = OutboundShipment.builder()
                .shipmentNo(shipmentNo)
                .shipmentDate(LocalDate.parse(request.getShipmentDate()))
                .buyerName(request.getBuyerName())
                .operatorName(request.getOperatorName())
                .notes(request.getNotes())
                .totalWeight(BigDecimal.ZERO)
                .totalAmount(BigDecimal.ZERO)
                .createdAt(LocalDateTime.now())
                .build();
        shipmentMapper.insert(shipment);

        // 明細作成
        List<OutboundShipmentItem> savedItems = new ArrayList<>();
        for (InventoryDTO.OutboundItemRequest itemReq : request.getItems()) {
            BigDecimal itemAmount = itemReq.getAmount() != null ? itemReq.getAmount()
                    : itemReq.getWeight().multiply(itemReq.getUnitPrice() != null ? itemReq.getUnitPrice() : BigDecimal.ZERO);

            OutboundShipmentItem item = OutboundShipmentItem.builder()
                    .shipmentId(shipment.getId())
                    .productId(itemReq.getProductId())
                    .productName(itemReq.getProductName())
                    .weight(itemReq.getWeight())
                    .unitPrice(itemReq.getUnitPrice())
                    .amount(itemAmount)
                    .build();
            shipmentItemMapper.insert(item);
            savedItems.add(item);

            totalWeight = totalWeight.add(itemReq.getWeight());
            totalAmount = totalAmount.add(itemAmount);

            // OUTBOUNDトランザクション作成
            InventoryTransaction tx = InventoryTransaction.builder()
                    .productId(itemReq.getProductId())
                    .productName(itemReq.getProductName())
                    .transactionType("OUTBOUND")
                    .weight(itemReq.getWeight())
                    .outboundShipmentId(shipment.getId())
                    .operatorName(request.getOperatorName())
                    .notes("出荷 " + shipmentNo + " → " + request.getBuyerName())
                    .createdAt(LocalDateTime.now())
                    .build();
            transactionMapper.insert(tx);
        }

        // 出荷合計更新
        shipment.setTotalWeight(totalWeight);
        shipment.setTotalAmount(totalAmount);
        shipmentMapper.updateById(shipment);

        shipment.setItems(savedItems);
        return shipment;
    }

    public OutboundShipment createOutboundShipmentFromVba(
            InventoryDTO.OutboundShipmentRequest request) {
        OutboundShipment shipment = createOutboundShipment(request);
        if (vbaWriteAuditService != null) {
            vbaWriteAuditService.record("OUTBOUND_SYNC", "excel-vba",
                    shipment.getShipmentNo(), "CREATED", LocalDateTime.now());
        }
        return shipment;
    }

    /**
     * 販売伝票(SALE)から出荷レコードを自動作成。slipId重複時はスキップ(幂等)。
     *
     * <h2>⚠️ トランザクション境界（{@link ShipmentService#createFromSaleSlip} と同じ理由）</h2>
     * <p><b>{@code NESTED} — 呼び出し元の伝票トランザクションの中の savepoint</b>で走る。</p>
     * <ul>
     *   <li>既定の {@code REQUIRED} に戻さないこと: 例外が飛ぶと呼び出し元の {@code try/catch} が
     *       握っても参加トランザクションは rollback-only のままで、<b>伝票ごと巻き戻っていた</b>
     *       （slip_no_seq は戻らないので伝票番号だけ消費され永久欠番になる）。
     *       savepoint なら失敗は savepoint まで戻るだけで、伝票は保存される。</li>
     *   <li>{@code REQUIRES_NEW} に戻さないこと（2026-09-25 まではそうだった）: 伝票の接続を握ったまま
     *       <b>2 本目の接続</b>を要求するので、同時保存がプール上限に達すると全員が固まる
     *       （P1 ACC-002 と同じ形）。しかも別接続なので、呼び出し元が後でコミットに失敗すると
     *       <b>伝票の無い OUTBOUND</b> が残っていた。savepoint なら伝票と一緒に巻き戻る。</li>
     * </ul>
     * <p>同じ接続なので未コミットの伝票行・明細行も見える（別接続だった頃の
     * 「fallback 読みは未コミット明細を読めない」制約は無くなった）。</p>
     */
    @Transactional(propagation = Propagation.NESTED)
    public OutboundShipment createOutboundFromSaleSlip(Slip slip) {
        return createOutboundFromSaleSlipInternal(slip);
    }

    /** 本体（トランザクション注釈なし）。refreshOutboundFromSaleSlip が同じ savepoint の中で再利用する */
    private OutboundShipment createOutboundFromSaleSlipInternal(Slip slip) {
        // 幂等チェック: 既にこのslipIdの出荷があればスキップ
        LambdaQueryWrapper<OutboundShipment> dupCheck = new LambdaQueryWrapper<>();
        dupCheck.eq(OutboundShipment::getSlipId, slip.getId());
        if (shipmentMapper.selectCount(dupCheck) > 0) {
            log.info("SALE slip {} already has outbound shipment, skipping", slip.getSlipNo());
            return shipmentMapper.selectOne(dupCheck);
        }

        // 出荷番号採番
        Integer maxNo = shipmentMapper.findMaxShipmentNo();
        int nextNo = (maxNo != null ? maxNo : 0) + 1;
        String shipmentNo = String.format("OS-%06d", nextNo);

        LocalDate shipDate = slip.getTransactionDate() != null
                ? slip.getTransactionDate().toLocalDate() : LocalDate.now();

        OutboundShipment shipment = OutboundShipment.builder()
                .shipmentNo(shipmentNo)
                .shipmentDate(shipDate)
                .buyerName(slip.getCustomerName())
                .operatorName(slip.getOperatorName())
                .notes("伝票No." + slip.getSlipNo() + " からの自動作成")
                .totalWeight(slip.getTotalNetWeight() != null ? slip.getTotalNetWeight() : BigDecimal.ZERO)
                .totalAmount(slip.getTotalAmount() != null ? slip.getTotalAmount() : BigDecimal.ZERO)
                .slipId(slip.getId())
                .createdAt(LocalDateTime.now())
                .build();
        shipmentMapper.insert(shipment);

        // SlipItemから出荷明細を作成
        List<SlipItem> slipItems = slip.getItems();
        if (slipItems == null || slipItems.isEmpty()) {
            LambdaQueryWrapper<SlipItem> qw = new LambdaQueryWrapper<>();
            qw.eq(SlipItem::getSlipId, slip.getId()).orderByAsc(SlipItem::getLineNo);
            slipItems = slipItemMapper.selectList(qw);
        }

        List<OutboundShipmentItem> savedItems = new ArrayList<>();
        for (SlipItem si : slipItems) {
            OutboundShipmentItem item = OutboundShipmentItem.builder()
                    .shipmentId(shipment.getId())
                    .productId(si.getProductId())
                    .productName(si.getProductName())
                    .weight(si.getNetWeight() != null ? si.getNetWeight() : BigDecimal.ZERO)
                    .unitPrice(si.getUnitPrice())
                    .amount(si.getAmount())
                    .build();
            shipmentItemMapper.insert(item);
            savedItems.add(item);

            // 品目マスタに無い売りの行（手打ちの品名・09-07 以降 SALE では品目を自動作成しない）は
            // 出荷明細には品名・重量・金額のまま載せるが、どの品目の在庫も減らさない
            // （大王 2026-10-22 問答卡「照记出货，不扣库存」）。
            if (si.getProductId() == null) continue;

            // OUTBOUNDトランザクション作成（在庫減）
            InventoryTransaction tx = InventoryTransaction.builder()
                    .productId(si.getProductId())
                    .productName(si.getProductName())
                    .transactionType("OUTBOUND")
                    .weight(si.getNetWeight() != null ? si.getNetWeight() : BigDecimal.ZERO)
                    .outboundShipmentId(shipment.getId())
                    .operatorName(slip.getOperatorName())
                    .notes("販売 " + shipmentNo + " → " + slip.getCustomerName())
                    .createdAt(LocalDateTime.now())
                    .build();
            transactionMapper.insert(tx);
        }

        shipment.setItems(savedItems);
        log.info("SALE slip {} → outbound {} created ({} items)", slip.getSlipNo(), shipmentNo, savedItems.size());
        return shipment;
    }

    /**
     * SALE伝票の更新時: 出荷・OUTBOUND を削除してから作り直す（金額・重量の更新）。
     *
     * <p><b>削除と再作成を 1 つの savepoint に閉じ込める</b>（{@code NESTED}）。途中で失敗しても
     * 両方まとめて savepoint まで戻るので、「消したのに作れていない」半端な状態が残らない。
     * 呼び出し元の伝票更新が後で失敗すれば在庫も一緒に巻き戻る（{@code REQUIRES_NEW} だった
     * 2026-09-25 までは在庫だけ新しい値で残り、しかも 2 本目の接続を要求していた）。</p>
     */
    @Transactional(propagation = Propagation.NESTED)
    public OutboundShipment refreshOutboundFromSaleSlip(Slip slip) {
        removeOutboundBySlipId(slip.getId());
        return createOutboundFromSaleSlipInternal(slip);
    }

    /**
     * SALE伝票の作廃(void)・更新時のロールバック:
     * slipId に紐づく出荷レコード（明細含む）と OUTBOUND 在庫トランザクションを削除する。
     * 出荷が存在しなければ何もしない（冪等）。
     */
    public void removeOutboundBySlipId(Long slipId) {
        LambdaQueryWrapper<OutboundShipment> qw = new LambdaQueryWrapper<>();
        qw.eq(OutboundShipment::getSlipId, slipId);
        List<OutboundShipment> shipments = shipmentMapper.selectList(qw);
        for (OutboundShipment s : shipments) {
            deleteOutboundShipment(s.getId());
        }
        log.info("SALE伝票出荷ロールバック: slipId={}, 削除出荷数={}", slipId, shipments.size());
    }

    /**
     * 出荷一覧取得
     */
    public List<OutboundShipment> getOutboundShipments(LocalDate from, LocalDate to) {
        List<OutboundShipment> shipments = shipmentMapper.findByDateRange(from, to);
        for (OutboundShipment s : shipments) {
            LambdaQueryWrapper<OutboundShipmentItem> qw = new LambdaQueryWrapper<>();
            qw.eq(OutboundShipmentItem::getShipmentId, s.getId());
            s.setItems(shipmentItemMapper.selectList(qw));
        }
        return shipments;
    }

    /**
     * 出荷削除（明細 + トランザクション含む）
     */
    public void deleteOutboundShipment(Long id) {
        // OUTBOUNDトランザクション削除
        LambdaQueryWrapper<InventoryTransaction> txQw = new LambdaQueryWrapper<>();
        txQw.eq(InventoryTransaction::getOutboundShipmentId, id)
            .eq(InventoryTransaction::getTransactionType, "OUTBOUND");
        transactionMapper.delete(txQw);

        // 明細削除（CASCADE設定済みだが明示的に削除）
        LambdaQueryWrapper<OutboundShipmentItem> itemQw = new LambdaQueryWrapper<>();
        itemQw.eq(OutboundShipmentItem::getShipmentId, id);
        shipmentItemMapper.delete(itemQw);

        // 出荷本体削除
        shipmentMapper.deleteById(id);
        log.info("出荷削除: shipmentId={}", id);
    }

    // ========== 棚卸 ==========

    /**
     * 棚卸スナップショット作成（システム在庫自動計算）
     *
     * periodEnd が指定されている場合は「期末（periodEnd）時点」のシステム在庫を計算する
     * （期首からの全トランザクション累計 ≤ periodEnd）。実地棚卸は期末在庫との突き合わせのため、
     * 期間内の増減だけでなく期末までの累計を使う。periodEnd 未指定時は従来通り全期間累計。
     */
    public InventorySnapshot createStocktaking(LocalDate periodStart, LocalDate periodEnd, String operatorName) {
        InventorySnapshot snapshot = InventorySnapshot.builder()
                .snapshotDate(LocalDate.now())
                .periodStart(periodStart)
                .periodEnd(periodEnd)
                .status("DRAFT")
                .operatorName(operatorName)
                .createdAt(LocalDateTime.now())
                .build();
        snapshotMapper.insert(snapshot);

        // システム在庫を計算してスナップショットアイテム作成（periodEnd時点）
        List<Map<String, Object>> stockData = periodEnd != null
                ? transactionMapper.getSystemStockByProductAsOf(periodEnd)
                : transactionMapper.getSystemStockByProduct();
        List<InventorySnapshotItem> items = new ArrayList<>();
        for (Map<String, Object> row : stockData) {
            Long productId = ((Number) row.get("product_id")).longValue();
            String productName = (String) row.get("product_name");
            BigDecimal systemWeight = toBigDecimal(row.get("system_weight"));

            InventorySnapshotItem item = InventorySnapshotItem.builder()
                    .snapshotId(snapshot.getId())
                    .productId(productId)
                    .productName(productName)
                    .systemWeight(systemWeight)
                    .actualWeight(systemWeight) // 初期値はシステム値
                    .difference(BigDecimal.ZERO)
                    .build();
            snapshotItemMapper.insert(item);
            items.add(item);
        }

        snapshot.setItems(items);
        log.info("棚卸スナップショット作成: id={}, items={}", snapshot.getId(), items.size());
        return snapshot;
    }

    /**
     * 棚卸確認（実地入力 + 調整トランザクション生成）
     */
    public InventorySnapshot confirmStocktaking(Long id, List<InventoryDTO.StocktakingItemInput> actualWeights) {
        InventorySnapshot snapshot = snapshotMapper.selectById(id);
        if (snapshot == null) {
            throw new IllegalArgumentException("棚卸スナップショットが見つかりません: " + id);
        }
        if ("CONFIRMED".equals(snapshot.getStatus())) {
            throw new IllegalStateException("この棚卸は既に確認済みです");
        }

        // 実地重量マップ作成
        Map<Long, BigDecimal> actualMap = new HashMap<>();
        for (InventoryDTO.StocktakingItemInput input : actualWeights) {
            actualMap.put(input.getProductId(), input.getActualWeight());
        }

        // スナップショットアイテム更新 + 調整トランザクション生成
        LambdaQueryWrapper<InventorySnapshotItem> qw = new LambdaQueryWrapper<>();
        qw.eq(InventorySnapshotItem::getSnapshotId, id);
        List<InventorySnapshotItem> items = snapshotItemMapper.selectList(qw);

        for (InventorySnapshotItem item : items) {
            BigDecimal actual = actualMap.getOrDefault(item.getProductId(), item.getSystemWeight());
            BigDecimal diff = actual.subtract(item.getSystemWeight());

            item.setActualWeight(actual);
            item.setDifference(diff);
            snapshotItemMapper.updateById(item);

            // 差異がある場合のみ調整トランザクション
            if (diff.compareTo(BigDecimal.ZERO) != 0) {
                InventoryTransaction tx = InventoryTransaction.builder()
                        .productId(item.getProductId())
                        .productName(item.getProductName())
                        .transactionType("ADJUSTMENT")
                        .weight(diff)
                        .snapshotId(id)
                        .operatorName(snapshot.getOperatorName())
                        .notes("棚卸調整 (" + snapshot.getPeriodStart() + "〜" + snapshot.getPeriodEnd() + ")")
                        .createdAt(LocalDateTime.now())
                        .build();
                transactionMapper.insert(tx);
            }
        }

        // スナップショットステータス更新
        snapshot.setStatus("CONFIRMED");
        snapshot.setConfirmedAt(LocalDateTime.now());
        snapshotMapper.updateById(snapshot);

        snapshot.setItems(items);
        log.info("棚卸確認: id={}, 調整件数={}", id, items.stream().filter(i -> i.getDifference().compareTo(BigDecimal.ZERO) != 0).count());
        return snapshot;
    }

    /**
     * 棚卸履歴取得
     */
    public List<InventorySnapshot> getStocktakingHistory() {
        LambdaQueryWrapper<InventorySnapshot> qw = new LambdaQueryWrapper<>();
        qw.orderByDesc(InventorySnapshot::getCreatedAt);
        List<InventorySnapshot> snapshots = snapshotMapper.selectList(qw);
        for (InventorySnapshot s : snapshots) {
            LambdaQueryWrapper<InventorySnapshotItem> itemQw = new LambdaQueryWrapper<>();
            itemQw.eq(InventorySnapshotItem::getSnapshotId, s.getId());
            s.setItems(snapshotItemMapper.selectList(itemQw));
        }
        return snapshots;
    }

    // ========== KPI ==========

    /**
     * KPIデータ取得
     */
    public Map<String, Object> getKpiData() {
        BigDecimal todayInbound = transactionMapper.getTodayInboundTotal();
        BigDecimal todayOutbound = transactionMapper.getTodayOutboundTotal();
        List<InventoryDTO.StockLevelResponse> stocks = getStockLevels(null);
        BigDecimal totalStock = stocks.stream()
                .map(InventoryDTO.StockLevelResponse::getCurrentStock)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        long productCount = stocks.stream().filter(s -> s.getCurrentStock().compareTo(BigDecimal.ZERO) > 0).count();

        Map<String, Object> kpi = new HashMap<>();
        kpi.put("totalStock", totalStock);
        kpi.put("productCount", productCount);
        kpi.put("todayInbound", todayInbound);
        kpi.put("todayOutbound", todayOutbound);
        return kpi;
    }

    // ========== Utility ==========

    private BigDecimal toBigDecimal(Object value) {
        if (value == null) return BigDecimal.ZERO;
        if (value instanceof BigDecimal) return (BigDecimal) value;
        return new BigDecimal(value.toString());
    }
}
