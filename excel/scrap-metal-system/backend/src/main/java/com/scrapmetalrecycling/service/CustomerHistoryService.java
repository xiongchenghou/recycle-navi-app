package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CustomerHistoryDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper.HistoryItemRow;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper.HistorySlipRow;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 伝票録入画面の「この客の全履歴」パネル（{@code GET /customers/{id}/history}）。
 *
 * <h2>なぜ {@code /transactions} で足りないか</h2>
 * <p>既存の取引履歴は {@code public.slips} しか読まず、明細も返さない。
 * 2026-09-01 のリセットで<b>それ以前の伝票は退避スキーマへ移った</b>ので、
 * 録入中に「この客、前は何をいくらで持ってきたか」を見ようとすると
 * 常連ほど何も出てこない、という形になる。ここは退避と現行を 1 本に束ねて、
 * 明細まで付けて返す。</p>
 *
 * <h2>境界</h2>
 * <ul>
 *   <li><b>読むだけ。</b> 1 行も書かない。キャッシュも持たない（録入中に鮮度が落ちると意味が無い）。</li>
 *   <li><b>退避スキーマの命名を知らない。</b> どのスキーマから来たかは Mapper が行に載せてくる。
 *       {@code CustomerHistorySqlScopeTest} が固定している。</li>
 *   <li>統合で吸収した旧顧客の伝票も拾う（{@code merged_into_customer_id} の連鎖）。
 *       退避側の伝票は統合前の {@code customer_id} を持ったままなので、辿らないと丸ごと消える。</li>
 * </ul>
 *
 * <h2>自己点検</h2>
 * <p>{@code summary.settledCount} は定義上 {@code customers.total_transactions}
 * （= public の成立数 + {@code archived_transactions}）と一致するはず。
 * ずれていたら「退避側の伝票が拾えていない」か「統合の連鎖を辿り損ねている」のどちらか。
 * <b>ここでは断言しない</b> —— 画面が数を出せなくなるより、ずれたまま見せて気づけるほうがよい。</p>
 */
@Service
@RequiredArgsConstructor
public class CustomerHistoryService {

    /** 既定の打ち切り。本番で最も伝票の多い客でも 600 枚に届かないので、通常は当たらない */
    public static final int DEFAULT_CAP = 2000;

    /** これ以上は返さない。画面が固まるより欠けたと分かるほうがよい */
    public static final int MAX_CAP = 5000;

    private static final String VOID_STATUS = "VOID";
    private static final String DRAFT_STATUS = "SAVED";

    private final CustomerMapper customerMapper;
    private final CustomerHistoryMapper historyMapper;

    public CustomerHistoryDTO history(Long customerId, LocalDate from, LocalDate to,
                                      boolean includeVoid, int cap) {
        Customer customer = customerMapper.selectById(customerId);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + customerId);

        List<Long> ids = new ArrayList<>();
        ids.add(customerId);
        ids.addAll(historyMapper.mergeSourceIds(customerId));

        // 集計は全期間が母数（画面の「累計」が期間で動くと、同じ客の数字が見るたび変わる）。
        // 期間指定が無いときは 1 回で済ませる —— 退避表には索引が無く、1 回が 1 回の全走査になる。
        List<HistorySlipRow> everything = historyMapper.historySlips(ids, null, null);
        List<HistorySlipRow> window = (from == null && to == null)
                ? everything
                : historyMapper.historySlips(ids, from, to);

        List<HistorySlipRow> visible = new ArrayList<>();
        for (HistorySlipRow row : window) {
            if (!includeVoid && VOID_STATUS.equals(row.status())) continue;
            visible.add(row);
        }
        int effectiveCap = Math.min(Math.max(cap, 1), MAX_CAP);
        boolean truncated = visible.size() > effectiveCap;
        List<HistorySlipRow> kept = truncated ? visible.subList(0, effectiveCap) : visible;

        return CustomerHistoryDTO.builder()
                .customer(customerBlock(customer))
                .summary(summary(everything))
                .slips(withItems(kept))
                .truncated(truncated)
                .build();
    }

    /** 主档の現在値。伝票側の控え（当時の名前・車号）とは別物なので混ぜない */
    private CustomerHistoryDTO.Customer customerBlock(Customer customer) {
        return CustomerHistoryDTO.Customer.builder()
                .id(customer.getId())
                .name(customer.getName())
                .nameKana(customer.getNameKana())
                .plateNo(customer.getPlateNo())
                .plateRegion(customer.getPlateRegion())
                .plateClass(customer.getPlateClass())
                .plateKana(customer.getPlateKana())
                .region(customer.getRegion())
                .build();
    }

    /**
     * 成立伝票だけを数える。口径は V79 の
     * {@code recompute_customer_archived_baseline()} と同じ
     * （{@code COALESCE(status,'SAVED') NOT IN ('VOID','SAVED')}）。
     */
    private CustomerHistoryDTO.Summary summary(List<HistorySlipRow> rows) {
        long settledCount = 0;
        long archivedCount = 0;
        BigDecimal amount = BigDecimal.ZERO;
        BigDecimal netWeight = BigDecimal.ZERO;
        LocalDateTime firstAt = null;
        LocalDateTime lastAt = null;
        for (HistorySlipRow row : rows) {
            if (!isSettled(row.status())) continue;
            settledCount++;
            if (isArchived(row)) archivedCount++;
            if (row.totalAmount() != null) amount = amount.add(row.totalAmount());
            if (row.totalNetWeight() != null) netWeight = netWeight.add(row.totalNetWeight());
            LocalDateTime at = row.transactionDate();
            if (at == null) continue;
            if (firstAt == null || at.isBefore(firstAt)) firstAt = at;
            if (lastAt == null || at.isAfter(lastAt)) lastAt = at;
        }
        return CustomerHistoryDTO.Summary.builder()
                .settledCount(settledCount).archivedCount(archivedCount)
                .amount(amount).netWeight(netWeight)
                .firstAt(firstAt).lastAt(lastAt)
                .build();
    }

    /** 下書き（SAVED）も status なしも「まだ取引になっていない」ので数えない */
    private static boolean isSettled(String status) {
        return status != null && !VOID_STATUS.equals(status) && !DRAFT_STATUS.equals(status);
    }

    private static boolean isArchived(HistorySlipRow row) {
        return "A".equals(row.src());
    }

    /**
     * 明細を出どころごとにまとめて引く（伝票 1 枚ずつ引かない）。
     * 退避表と public は id 空間が重なっているので、引き当ても出どころ込みの鍵で行う。
     */
    private List<CustomerHistoryDTO.Slip> withItems(List<HistorySlipRow> rows) {
        Map<String, List<Long>> idsBySource = new LinkedHashMap<>();
        for (HistorySlipRow row : rows) {
            idsBySource.computeIfAbsent(sourceKey(row), ignored -> new ArrayList<>()).add(row.id());
        }
        Map<String, List<CustomerHistoryDTO.Item>> itemsBySlip = new LinkedHashMap<>();
        for (Map.Entry<String, List<Long>> entry : idsBySource.entrySet()) {
            String[] source = entry.getKey().split("\\|", -1);
            String schema = source[1].isEmpty() ? null : source[1];
            for (HistoryItemRow item : historyMapper.historyItems(source[0], schema, entry.getValue())) {
                itemsBySlip.computeIfAbsent(entry.getKey() + "|" + item.slipId(), ignored -> new ArrayList<>())
                        .add(CustomerHistoryDTO.Item.builder()
                                .lineNo(item.lineNo()).productName(item.productName())
                                .category(item.category()).netWeight(item.netWeight())
                                .unit(item.unit()).unitPrice(item.unitPrice()).amount(item.amount())
                                .priceTaxMode(com.scrapmetalrecycling.util.PriceTaxMode.normalize(item.priceTaxMode()))
                                .build());
            }
        }

        List<CustomerHistoryDTO.Slip> slips = new ArrayList<>(rows.size());
        for (HistorySlipRow row : rows) {
            slips.add(CustomerHistoryDTO.Slip.builder()
                    .key(row.src() + ":" + row.id())
                    .source(isArchived(row) ? "ARCHIVE" : "PUBLIC")
                    .id(row.id()).slipNo(row.slipNo()).transactionDate(row.transactionDate())
                    .slipType(row.slipType()).status(row.status()).paymentMethod(row.paymentMethod())
                    .totalAmount(row.totalAmount()).taxAmount(row.taxAmount())
                    .totalNetWeight(row.totalNetWeight())
                    .operatorName(row.operatorName()).remarks(row.remarks())
                    .customerName(row.customerName()).plateNo(row.plateNo())
                    .items(itemsBySlip.getOrDefault(sourceKey(row) + "|" + row.id(), List.of()))
                    .build());
        }
        return slips;
    }

    private static String sourceKey(HistorySlipRow row) {
        return row.src() + "|" + (row.schema() == null ? "" : row.schema());
    }
}
