package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.PurchasePeriodSummaryDTO;
import com.scrapmetalrecycling.dto.PurchasePeriodSummaryDTO.*;
import com.scrapmetalrecycling.mapper.PurchasePeriodSummaryMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;

/**
 * 現金日結の「月／四半期／年」まとめ（大王 2026-10-25 問答卡・D 草稿 81QaHsgRBDSgEtiSK6jo2v）。
 *
 * <p>期間は暦どおり: 月、四半期（1-3／4-6／7-9／10-12 月）、年（1/1〜12/31）。
 * 今日を含む期間は今日までを数え、比べる相手は前の期間の同じ長さ（10/1〜10/25 なら 9/1〜9/25）。
 * まだ始まっていない期間は 400。</p>
 */
@Service
@Transactional(readOnly = true)
@RequiredArgsConstructor
public class PurchasePeriodSummaryService {

    static final int TOP_N = 10;
    /** 未印刷の一覧に載せる上限（枚数と金額は上限に関係なく全部数える） */
    static final int UNPRINTED_LIMIT = 200;
    /** 4 つの格の順（大王 問答卡: 現金／月結／振込／後払い） */
    static final List<String> PAYMENT_ORDER = List.of("CASH", "MONTHLY", "TRANSFER", "PAY_LATER");

    private final PurchasePeriodSummaryMapper mapper;

    public enum Unit {
        MONTH(1), QUARTER(3), YEAR(12);

        final int months;

        Unit(int months) {
            this.months = months;
        }

        public static Unit parse(String raw) {
            if (raw == null) throw new IllegalArgumentException("unit は MONTH / QUARTER / YEAR のどれかです");
            try {
                return Unit.valueOf(raw.trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw new IllegalArgumentException("unit は MONTH / QUARTER / YEAR のどれかです");
            }
        }
    }

    /** 期間の暦（純関数・テストで固定） */
    record Period(LocalDate from, LocalDate to, LocalDate end, LocalDate compareFrom, LocalDate compareTo) {}

    static LocalDate startOf(Unit unit, LocalDate anchor) {
        return switch (unit) {
            case MONTH -> anchor.withDayOfMonth(1);
            case QUARTER -> LocalDate.of(anchor.getYear(), ((anchor.getMonthValue() - 1) / 3) * 3 + 1, 1);
            case YEAR -> LocalDate.of(anchor.getYear(), 1, 1);
        };
    }

    static Period periodOf(Unit unit, LocalDate anchor, LocalDate today) {
        LocalDate from = startOf(unit, anchor);
        if (from.isAfter(today)) {
            throw new IllegalArgumentException("まだ始まっていない期間です");
        }
        LocalDate end = from.plusMonths(unit.months).minusDays(1);
        LocalDate to = end.isAfter(today) ? today : end;
        LocalDate compareFrom = from.minusMonths(unit.months);
        LocalDate compareEnd = from.minusDays(1);
        // 期間が終わっていれば前の期間も丸ごと（2/28 → 1/31）。途中なら同じ日まで（月末を越えない）
        LocalDate compareTo = to.equals(end) ? compareEnd : min(to.minusMonths(unit.months), compareEnd);
        return new Period(from, to, end, compareFrom, compareTo);
    }

    private static LocalDate min(LocalDate a, LocalDate b) {
        return a.isAfter(b) ? b : a;
    }

    public PurchasePeriodSummaryDTO summarize(Unit unit, LocalDate anchor, LocalDate today) {
        Period p = periodOf(unit, anchor, today);
        LocalDateTime dtFrom = p.from().atStartOfDay();
        LocalDateTime dtTo = p.to().plusDays(1).atStartOfDay();

        List<PaymentPart> payments = toPayments(mapper.sumByPayment(dtFrom, dtTo));
        BigDecimal total = payments.stream().map(PaymentPart::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        int slipCount = payments.stream().mapToInt(PaymentPart::getSlipCount).sum();

        List<PaymentPart> cmpPayments = toPayments(mapper.sumByPayment(
                p.compareFrom().atStartOfDay(), p.compareTo().plusDays(1).atStartOfDay()));
        BigDecimal cmpTotal = cmpPayments.stream().map(PaymentPart::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        int cmpCount = cmpPayments.stream().mapToInt(PaymentPart::getSlipCount).sum();

        String bucketUnit = unit == Unit.MONTH ? "day" : "month";
        List<Bucket> buckets = toBuckets(unit, p, mapper.sumByBucket(dtFrom, dtTo, bucketUnit));

        PurchasePeriodSummaryDTO.PurchasePeriodSummaryDTOBuilder out = PurchasePeriodSummaryDTO.builder()
                .unit(unit.name())
                .from(p.from().toString())
                .to(p.to().toString())
                .periodEnd(p.end().toString())
                .totalAmount(total)
                .slipCount(slipCount)
                .avgAmountPerSlip(avg(total, slipCount))
                .payments(payments)
                .comparison(Comparison.builder()
                        .from(p.compareFrom().toString())
                        .to(p.compareTo().toString())
                        .totalAmount(cmpTotal)
                        .slipCount(cmpCount)
                        .avgAmountPerSlip(avg(cmpTotal, cmpCount))
                        .build())
                .buckets(buckets);

        fillProducts(out, mapper.sumByProduct(dtFrom, dtTo));
        fillCustomers(out, mapper.sumByCustomer(dtFrom, dtTo), dtFrom);
        fillUnprinted(out, dtFrom, unprintedUntil(dtTo, today));
        return out.build();
    }

    /** 今日の未印刷は「お客様が待っている途中」なので数えない: 期間の終わりか今日の 0 時の早い方まで */
    static LocalDateTime unprintedUntil(LocalDateTime dtTo, LocalDate today) {
        LocalDateTime todayStart = today.atStartOfDay();
        return dtTo.isBefore(todayStart) ? dtTo : todayStart;
    }

    private void fillUnprinted(PurchasePeriodSummaryDTO.PurchasePeriodSummaryDTOBuilder out,
                               LocalDateTime dtFrom, LocalDateTime until) {
        if (!dtFrom.isBefore(until)) {
            out.unprintedSlipCount(0).unprintedAmount(BigDecimal.ZERO).unprintedSlips(List.of());
            return;
        }
        Map<String, Object> sum = mapper.sumUnprinted(dtFrom, until);
        List<UnprintedSlip> rows = new ArrayList<>();
        for (Map<String, Object> r : mapper.listUnprinted(dtFrom, until, UNPRINTED_LIMIT)) {
            LocalDate d = toLocalDate(r.get("transaction_date"));
            rows.add(UnprintedSlip.builder()
                    .id(r.get("id") instanceof Number n ? n.longValue() : null)
                    .slipNo(r.get("slip_no") instanceof Number n ? n.intValue() : null)
                    .date(d == null ? null : d.toString())
                    .amount(toBigDecimal(r.get("total_amount")))
                    .plateNo(r.get("plate_no") == null ? null : r.get("plate_no").toString())
                    .paymentMethod(r.get("method") == null ? null : r.get("method").toString())
                    .build());
        }
        out.unprintedSlipCount(sum == null ? 0 : toInt(sum.get("slip_count")))
                .unprintedAmount(sum == null ? BigDecimal.ZERO : toBigDecimal(sum.get("total_amount")))
                .unprintedSlips(rows);
    }

    static BigDecimal avg(BigDecimal total, int count) {
        if (count <= 0) return BigDecimal.ZERO;
        return total.divide(BigDecimal.valueOf(count), 0, RoundingMode.HALF_UP);
    }

    /** 4 つの格は 0 でも必ず並べる。それ以外の方法は後ろへ（足すと合計になるように落とさない） */
    static List<PaymentPart> toPayments(List<Map<String, Object>> rows) {
        Map<String, PaymentPart> byMethod = new LinkedHashMap<>();
        for (String m : PAYMENT_ORDER) {
            byMethod.put(m, PaymentPart.builder().method(m).slipCount(0).amount(BigDecimal.ZERO).build());
        }
        List<PaymentPart> others = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            String method = Objects.toString(row.get("method"), "CASH");
            PaymentPart part = PaymentPart.builder()
                    .method(method)
                    .slipCount(toInt(row.get("slip_count")))
                    .amount(toBigDecimal(row.get("total_amount")))
                    .build();
            if (byMethod.containsKey(method)) byMethod.put(method, part);
            else others.add(part);
        }
        others.sort(Comparator.comparing(PaymentPart::getMethod));
        List<PaymentPart> out = new ArrayList<>(byMethod.values());
        out.addAll(others);
        return out;
    }

    /** 月は期末までの毎日、四半期・年は毎月。伝票の無い日・月も 0 で並べる */
    static List<Bucket> toBuckets(Unit unit, Period p, List<Map<String, Object>> rows) {
        Map<LocalDate, Map<String, Object>> byStart = new HashMap<>();
        for (Map<String, Object> row : rows) {
            LocalDate d = toLocalDate(row.get("bucket"));
            if (d != null) byStart.put(d, row);
        }
        List<Bucket> out = new ArrayList<>();
        for (LocalDate d = p.from(); !d.isAfter(p.end()); d = unit == Unit.MONTH ? d.plusDays(1) : d.plusMonths(1)) {
            Map<String, Object> row = byStart.get(d);
            out.add(Bucket.builder()
                    .start(d.toString())
                    .slipCount(row == null ? 0 : toInt(row.get("slip_count")))
                    .amount(row == null ? BigDecimal.ZERO : toBigDecimal(row.get("total_amount")))
                    .cashAmount(row == null ? BigDecimal.ZERO : toBigDecimal(row.get("cash_amount")))
                    .future(d.isAfter(p.to()))
                    .build());
        }
        return out;
    }

    static void fillProducts(PurchasePeriodSummaryDTO.PurchasePeriodSummaryDTOBuilder out, List<Map<String, Object>> rows) {
        List<ProductRow> named = new ArrayList<>();
        BigDecimal unnamedAmount = BigDecimal.ZERO;
        BigDecimal unnamedKg = BigDecimal.ZERO;
        BigDecimal total = BigDecimal.ZERO;
        BigDecimal kgTotal = BigDecimal.ZERO;
        for (Map<String, Object> row : rows) {
            BigDecimal amount = toBigDecimal(row.get("total_amount"));
            BigDecimal kg = toBigDecimal(row.get("kg_weight"));
            total = total.add(amount);
            kgTotal = kgTotal.add(kg);
            String name = (String) row.get("product_name");
            if (name == null) {
                unnamedAmount = unnamedAmount.add(amount);
                unnamedKg = unnamedKg.add(kg);
                continue;
            }
            BigDecimal otherQty = toBigDecimal(row.get("other_quantity"));
            named.add(ProductRow.builder()
                    .name(name)
                    .amount(amount)
                    .kgWeight(kg)
                    .otherQuantity(otherQty)
                    .otherUnit(otherQty.signum() == 0 ? null : (String) row.get("other_unit"))
                    .build());
        }
        named.sort(Comparator.comparing(ProductRow::getAmount).reversed());
        List<ProductRow> top = named.subList(0, Math.min(TOP_N, named.size()));
        List<ProductRow> rest = named.subList(top.size(), named.size());
        BigDecimal restAmount = rest.stream().map(ProductRow::getAmount).reduce(unnamedAmount, BigDecimal::add);
        BigDecimal restKg = rest.stream().map(ProductRow::getKgWeight).reduce(unnamedKg, BigDecimal::add);
        boolean hasRest = !rest.isEmpty() || unnamedAmount.signum() != 0;
        out.topProducts(new ArrayList<>(top))
                .otherProducts(hasRest ? ProductRow.builder()
                        .name(null)
                        .amount(restAmount)
                        .kgWeight(restKg)
                        .otherQuantity(BigDecimal.ZERO)
                        .count(rest.size())
                        .build() : null)
                .productCount(named.size())
                .productsTotal(total)
                .kgWeight(kgTotal);
    }

    static void fillCustomers(PurchasePeriodSummaryDTO.PurchasePeriodSummaryDTOBuilder out,
                              List<Map<String, Object>> rows, LocalDateTime periodFrom) {
        List<CustomerRow> all = new ArrayList<>();
        int newCount = 0;
        for (Map<String, Object> row : rows) {
            Object id = row.get("customer_id");
            boolean isNew = isNewCustomer(toLocalDateTime(row.get("first_at")), periodFrom,
                    id != null ? toLocalDateTime(row.get("customer_created_at")) : null,
                    toLocalDateTime(row.get("history_from")));
            if (isNew) newCount++;
            all.add(CustomerRow.builder()
                    .customerId(id instanceof Number n ? n.longValue() : null)
                    .name((String) row.get("customer_name"))
                    .slipCount(toInt(row.get("slip_count")))
                    .amount(toBigDecimal(row.get("total_amount")))
                    .newCustomer(isNew)
                    .build());
        }
        all.sort(Comparator.comparing(CustomerRow::getAmount).reversed());
        out.customerCount(all.size())
                .newCustomerCount(newCount)
                .existingCustomerCount(all.size() - newCount)
                .topCustomers(new ArrayList<>(all.subList(0, Math.min(TOP_N, all.size()))));
    }

    /**
     * 新規＝最初の仕入伝票が期間内、かつ主档が Web の伝票の始まり以降に作られた客。
     * Web の伝票が始まる前から主档のある客は Excel 時代の老客なので既存（大王 2026-10-26 問答卡「Excel 老档算老客」）。
     * 主档の無い控え名だけの客は伝票だけで決める。
     * ⚠️ customers.created_at は DB の DEFAULT だと UTC の壁時計（9 時間早い）。境目の当日に作られた主档だけが揺れ得る。
     */
    static boolean isNewCustomer(LocalDateTime firstSlipAt, LocalDateTime periodFrom,
                                 LocalDateTime customerCreatedAt, LocalDateTime historyFrom) {
        if (firstSlipAt == null || firstSlipAt.isBefore(periodFrom)) return false;
        return customerCreatedAt == null || historyFrom == null || !customerCreatedAt.isBefore(historyFrom);
    }

    private static int toInt(Object obj) {
        return obj instanceof Number n ? n.intValue() : 0;
    }

    private static BigDecimal toBigDecimal(Object obj) {
        if (obj instanceof BigDecimal b) return b;
        if (obj instanceof Number n) return new BigDecimal(n.toString());
        return BigDecimal.ZERO;
    }

    private static LocalDate toLocalDate(Object obj) {
        if (obj instanceof java.sql.Date d) return d.toLocalDate();
        if (obj instanceof LocalDate d) return d;
        if (obj instanceof java.sql.Timestamp t) return t.toLocalDateTime().toLocalDate();
        if (obj instanceof LocalDateTime t) return t.toLocalDate();
        return null;
    }

    private static LocalDateTime toLocalDateTime(Object obj) {
        if (obj instanceof java.sql.Timestamp t) return t.toLocalDateTime();
        if (obj instanceof LocalDateTime t) return t;
        if (obj instanceof java.sql.Date d) return d.toLocalDate().atStartOfDay();
        if (obj instanceof LocalDate d) return d.atStartOfDay();
        return null;
    }
}
