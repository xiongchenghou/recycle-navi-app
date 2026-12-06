package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.scrapmetalrecycling.dto.RetentionVisitRow;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.mapper.RetentionAbsenceEpisodeMapper.EpisodeReturn;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.RetentionMath;
import com.scrapmetalrecycling.util.RetentionMath.Cadence;
import com.scrapmetalrecycling.util.RetentionMath.CompetitorPoint;
import com.scrapmetalrecycling.util.RetentionMath.PriceChange;
import com.scrapmetalrecycling.util.RetentionMath.Visit;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.stream.Collectors;

/**
 * 価格に敏感な客の引き留め 第①便（裁定 306〔仮番〕・V223〔仮番〕）。
 *
 * <p>大王 2026-11-21 問答卡で決まったこと（もう聞かない）:</p>
 * <ol>
 *   <li>値段は<b>提示＋店員の手直しだけ</b>。一人一価・自動特価は作らない —— ここは単価・伝票に一切書かない</li>
 *   <li>重点品目 = 銅（ピカ／A／B）・真鍮・砲金（「抛筋」は砲金の聞き違い）</li>
 *   <li>候補 = 重点品目で 3 回以上の常連が、当社が安かった期間に本人の間隔の 2 倍を超えて来ていない。店員が確かめるだけ</li>
 *   <li>朝の Slack は重点品目のどれかが相手より ¥20/kg 以上安い日だけ（{@link RetentionAlertService}）</li>
 *   <li>相手の価格 = 新栄の官网価（毎朝 09:30 取得）＋店員の補録。新しい方を優先</li>
 *   <li>「拉回」= 一覧に入ってから 30 日以内に買取で来た（どの品目でも）</li>
 * </ol>
 * <p>D 稿（2026-11-21 大王点頭）の技術の既定: 候補の「安かった」は<b>その客が売る重点品目</b>で ¥20 以上・
 * 間隔の中央値 21 日以内・「ちがう」は 90 日出さない・「あとで」は翌朝また出る・並びは 来ない倍率 × 直近 90 日の売上。
 * 倍率は卡答どおり 2 倍（D 稿の 1.5 倍は採らない）。</p>
 * <p>外への送信（LINE・SMS）はこの便に無い（同意の記録＝第③便より前に作らない）。</p>
 */
@Service
@Slf4j
public class RetentionService {

    static final Set<String> KEY_CATEGORIES = Set.of("銅類", "真鍮・砲金", "真鍮類", "砲金類");
    static final Set<String> REVIEW_DECISIONS = Set.of("YES", "NO", "LATER");
    static final Set<String> CONTACT_CHANNELS = Set.of("PHONE", "LINE", "SMS", "IN_PERSON", "OTHER");
    static final Set<String> CONTACT_RESULTS = Set.of("REACHED", "NO_ANSWER", "WILL_COME", "DECLINED", "OTHER");
    /** 購入単価の変更ではない price_history の行（PriceHistoryMapper.findRecentChanges と同じ除外） */
    static final Set<String> NON_PRICE_CHANGES =
            Set.of("RENAME", "CATEGORY", "SALE_PRICE", "DEACTIVATE", "ACTIVATE", "MERGE", "UNMERGE");
    /** 「拉回」の窓（大王 11-21 卡答: 一覧に入ってから 30 日以内） */
    static final int RETURN_WINDOW_DAYS = 30;
    /** 戻った人を一覧に灰色で残す日数（D 稿） */
    static final int RETURNED_SHOW_DAYS = 7;
    static final int TOP_PRODUCTS = 2;

    private final RetentionVisitMapper visitMapper;
    private final RetentionWatchCustomerMapper watchMapper;
    private final RetentionCandidateReviewMapper reviewMapper;
    private final RetentionContactMapper contactMapper;
    private final CompetitorQuoteReportMapper quoteMapper;
    private final CompetitorPriceMapper competitorPriceMapper;
    private final CompetitorProductMappingMapper mappingMapper;
    private final ProductMapper productMapper;
    private final PriceHistoryMapper priceHistoryMapper;
    private final CustomerMapper customerMapper;
    private final RetentionAbsenceEpisodeMapper episodeMapper;

    @Value("${app.retention.competitor-code:SHINEI}")
    String competitorCode = "SHINEI";
    @Value("${app.retention.lookback-days:90}")
    int lookbackDays = 90;
    @Value("${app.retention.min-key-visits:3}")
    int minKeyVisits = 3;
    @Value("${app.retention.absence-multiplier:2.0}")
    double absenceMultiplier = 2.0;
    /** 候補は間隔の中央値がこの日数以内の人だけ（D 稿の技術の既定。たまにしか来ない人を候補にしない） */
    @Value("${app.retention.max-median-gap-days:21}")
    double maxMedianGapDays = 21;
    @Value("${app.retention.report-valid-days:7}")
    int reportValidDays = 7;
    /** 候補の「当社が安かった日」の線（D 稿: その客が売る重点品目で ¥20 以上） */
    @Value("${app.retention.candidate-min-gap-yen:20}")
    BigDecimal candidateMinGap = BigDecimal.valueOf(20);
    /** 朝の Slack・開単の提示の線（卡答 5） */
    @Value("${app.retention.alert-threshold-yen:20}")
    BigDecimal alertThreshold = BigDecimal.valueOf(20);
    /** 「ちがう」と答えた人を候補に出さない日数（D 稿） */
    @Value("${app.retention.no-suppress-days:90}")
    int noSuppressDays = 90;

    public RetentionService(RetentionVisitMapper visitMapper, RetentionWatchCustomerMapper watchMapper,
                            RetentionCandidateReviewMapper reviewMapper, RetentionContactMapper contactMapper,
                            CompetitorQuoteReportMapper quoteMapper, CompetitorPriceMapper competitorPriceMapper,
                            CompetitorProductMappingMapper mappingMapper, ProductMapper productMapper,
                            PriceHistoryMapper priceHistoryMapper, CustomerMapper customerMapper,
                            RetentionAbsenceEpisodeMapper episodeMapper) {
        this.visitMapper = visitMapper;
        this.watchMapper = watchMapper;
        this.reviewMapper = reviewMapper;
        this.contactMapper = contactMapper;
        this.quoteMapper = quoteMapper;
        this.competitorPriceMapper = competitorPriceMapper;
        this.mappingMapper = mappingMapper;
        this.productMapper = productMapper;
        this.priceHistoryMapper = priceHistoryMapper;
        this.customerMapper = customerMapper;
        this.episodeMapper = episodeMapper;
    }

    // ========================================================================
    // 読み取り
    // ========================================================================

    /** 重点品目 1 つの今日の価格差。gap = 相手 − 当社（正なら当社が安い） */
    public record ProductGap(Long productId, String productName, BigDecimal ourPrice,
                             BigDecimal competitorPrice, String competitorSource, LocalDate competitorDay,
                             BigDecimal gap, boolean overThreshold) {}

    /** 前回の来場の後に、その品目で当社が最大いくら安かったか（正の差だけ） */
    public record ProductMaxGap(String productName, BigDecimal maxGap) {}

    /**
     * 来ていない常連 1 人。
     *
     * @param visits         直近 {@code since} からの来場日の数（どの品目でも）
     * @param totalAmount    直近 {@code since} からの買取額（並べ替えの重み）
     * @param topProducts    よく売る重点品目（額の大きい順に 2 つまで）
     * @param gapsSinceLast  前回の来場の後、その客の品目で当社が安かった最大の差（大きい順）
     */
    public record AbsentCustomer(Long customerId, String name, String phone, boolean watched, boolean candidate,
                                 LocalDate lastVisit, Double medianGapDays, long daysAbsent, Double absenceRatio,
                                 int visits, int keyVisits, BigDecimal keyAmount, BigDecimal totalAmount,
                                 List<String> topProducts, List<ProductMaxGap> gapsSinceLast,
                                 LocalDateTime lastContactAt, String lastContactResult) {}

    /** 一覧に入った後に戻ってきた人（D 稿: 7 日間は灰色で残す） */
    public record ReturnedCustomer(Long customerId, String name, String phone, boolean watched,
                                   LocalDate flaggedOn, LocalDate returnedOn, Double medianGapDays,
                                   BigDecimal totalAmount, List<String> topProducts,
                                   LocalDateTime lastContactAt, String lastContactResult) {}

    /**
     * @param officialFetchedToday 今日の相手の官網価が 1 行でも取れたか（取れていない日は「価格差なし」と区別する）
     * @param noPriceProducts      今日の相手の価格が無い重点品目（例: 砲金）
     */
    public record Overview(LocalDate today, LocalDate since, String competitorCode, BigDecimal alertThreshold,
                           boolean officialFetchedToday, List<ProductGap> gaps, List<String> noPriceProducts,
                           List<AbsentCustomer> absent, List<ReturnedCustomer> returned,
                           int candidateCount, int watchedCount) {}

    /** 一覧の画面と朝の Slack が読む 1 回分の答え。中で計算を 2 通りに分けない */
    @Transactional(readOnly = true)
    public Overview overview() {
        LocalDate today = JstBusinessDate.today();
        LocalDate since = today.minusDays(lookbackDays);
        PriceBook book = loadPriceBook(since, today);

        Map<Long, List<Visit>> visitsByCustomer = new LinkedHashMap<>();
        Map<Long, BigDecimal> totalByCustomer = new HashMap<>();
        for (RetentionVisitRow r : visitMapper.visitsBetween(since.atStartOfDay(), today.plusDays(1).atStartOfDay())) {
            visitsByCustomer.computeIfAbsent(r.getCustomerId(), k -> new ArrayList<>())
                    .add(new Visit(r.getVisitDay(), Boolean.TRUE.equals(r.getKeyItem()), r.getKeyAmount()));
            if (r.getTotalAmount() != null) totalByCustomer.merge(r.getCustomerId(), r.getTotalAmount(), BigDecimal::add);
        }
        Map<Long, RetentionWatchCustomer> watchRows = watchMapper.selectList(null).stream()
                .collect(Collectors.toMap(RetentionWatchCustomer::getCustomerId, w -> w, (a, b) -> a));

        Map<Long, Cadence> overdue = new LinkedHashMap<>();
        for (Map.Entry<Long, List<Visit>> e : visitsByCustomer.entrySet()) {
            Cadence c = RetentionMath.cadenceOf(e.getValue());
            boolean watched = isActive(watchRows.get(e.getKey()));
            if ((c.keyVisits() >= minKeyVisits || watched) && RetentionMath.isOverdue(c, today, absenceMultiplier)) {
                overdue.put(e.getKey(), c);
            }
        }

        // 戻った人（一覧に入った後に来た）: 直近 7 日に戻った分だけ
        List<EpisodeReturn> recentReturns = episodeMapper.episodesWithReturn(
                        today.minusDays(RETURN_WINDOW_DAYS + RETURNED_SHOW_DAYS), today, RETURN_WINDOW_DAYS).stream()
                .filter(r -> r.returnedOn() != null && !r.returnedOn().isBefore(today.minusDays(RETURNED_SHOW_DAYS - 1)))
                .toList();
        Map<Long, EpisodeReturn> returnedById = new LinkedHashMap<>();
        for (EpisodeReturn r : recentReturns) {
            if (overdue.containsKey(r.customerId())) continue;   // また来なくなった人は「離れそう」の側
            returnedById.merge(r.customerId(), r, (a, b) -> a.returnedOn().isAfter(b.returnedOn()) ? a : b);
        }

        Set<Long> ids = new LinkedHashSet<>(overdue.keySet());
        ids.addAll(returnedById.keySet());
        Map<Long, Customer> customers = ids.isEmpty() ? Map.of()
                : customerMapper.selectBatchIds(ids).stream()
                .filter(c -> c.getMergedIntoCustomerId() == null)
                .collect(Collectors.toMap(Customer::getId, c -> c));
        Map<Long, RetentionCandidateReview> latestReview = latestReviews(customers.keySet());
        Map<Long, RetentionContact> latestContact = latestContacts(customers.keySet());
        Map<Long, List<String>> productsByCustomer = keyProductsOf(customers.keySet(), since);

        List<AbsentCustomer> absent = new ArrayList<>();
        int candidates = 0;
        for (Map.Entry<Long, Cadence> e : overdue.entrySet()) {
            Customer cu = customers.get(e.getKey());
            if (cu == null) continue;
            Cadence c = e.getValue();
            boolean watched = isActive(watchRows.get(cu.getId()));
            List<String> sold = productsByCustomer.getOrDefault(cu.getId(), List.of());
            Set<String> names = book.relevantNames(sold);
            boolean candidate = !watchRows.containsKey(cu.getId())
                    && !suppressedByReview(latestReview.get(cu.getId()), today, noSuppressDays)
                    && c.medianGapDays() != null && c.medianGapDays() <= maxMedianGapDays
                    && RetentionMath.isCandidate(c, today, absenceMultiplier, minKeyVisits,
                    book.lowerDays(names, candidateMinGap));
            if (candidate) candidates++;
            RetentionContact lc = latestContact.get(cu.getId());
            absent.add(new AbsentCustomer(cu.getId(), cu.getName(), cu.getPhone(), watched, candidate,
                    c.lastVisit(), c.medianGapDays(), ChronoUnit.DAYS.between(c.lastVisit(), today),
                    RetentionMath.absenceRatio(c, today), c.visits(), c.keyVisits(), c.keyAmount(),
                    totalByCustomer.getOrDefault(cu.getId(), BigDecimal.ZERO), top(sold),
                    book.maxGapsBetween(names, c.lastVisit(), today),
                    lc == null ? null : lc.getContactedAt(), lc == null ? null : lc.getResult()));
        }
        absent.sort(ABSENT_ORDER);

        List<ReturnedCustomer> returned = new ArrayList<>();
        for (EpisodeReturn r : returnedById.values()) {
            Customer cu = customers.get(r.customerId());
            if (cu == null) continue;
            List<Visit> v = visitsByCustomer.get(cu.getId());
            Double median = v == null ? null : RetentionMath.cadenceOf(v).medianGapDays();
            RetentionContact lc = latestContact.get(cu.getId());
            returned.add(new ReturnedCustomer(cu.getId(), cu.getName(), cu.getPhone(),
                    isActive(watchRows.get(cu.getId())), r.flaggedOn(), r.returnedOn(), median,
                    totalByCustomer.getOrDefault(cu.getId(), BigDecimal.ZERO),
                    top(productsByCustomer.getOrDefault(cu.getId(), List.of())),
                    lc == null ? null : lc.getContactedAt(), lc == null ? null : lc.getResult()));
        }
        returned.sort(Comparator.comparing(ReturnedCustomer::returnedOn).reversed()
                .thenComparing(ReturnedCustomer::customerId));

        Set<Long> activeWatch = watchRows.values().stream().filter(RetentionService::isActive)
                .map(RetentionWatchCustomer::getCustomerId).collect(Collectors.toCollection(HashSet::new));
        activeWatch.removeAll(mergedAmong(activeWatch));
        int watchedCount = activeWatch.size();
        return new Overview(today, since, competitorCode, alertThreshold, book.officialFetchedToday(),
                book.gapsToday(), book.noPriceProducts(), absent, returned, candidates, watchedCount);
    }

    /** 「来ていない倍率 × 直近の売上」の大きい順（D 稿）。札の有無で分けるのは画面の切り替え */
    static final Comparator<AbsentCustomer> ABSENT_ORDER = Comparator
            .comparingDouble(RetentionService::weight).reversed()
            .thenComparing(AbsentCustomer::customerId);

    private static double weight(AbsentCustomer a) {
        double ratio = a.absenceRatio() == null ? 0 : a.absenceRatio();
        return ratio * (a.totalAmount() == null ? 0 : a.totalAmount().doubleValue());
    }

    private static List<String> top(List<String> sold) {
        return sold.size() <= TOP_PRODUCTS ? sold : sold.subList(0, TOP_PRODUCTS);
    }

    /** 客ごとの重点品目の品名（額の大きい順・全部） */
    private Map<Long, List<String>> keyProductsOf(Collection<Long> ids, LocalDate since) {
        if (ids.isEmpty()) return Map.of();
        Map<Long, List<String>> out = new HashMap<>();
        for (Map<String, Object> row : visitMapper.keyProductsByAmount(ids, since.atStartOfDay())) {
            Object id = row.get("customer_id");
            Object name = row.get("product_name");
            if (id == null || name == null) continue;
            out.computeIfAbsent(((Number) id).longValue(), k -> new ArrayList<>()).add(name.toString());
        }
        return out;
    }

    /**
     * 一覧に入った日を記録する（朝の知らせの前に毎回呼ぶ・何度呼んでも同じ不在は 1 行）。
     * 「拉回」はこの日から 30 日以内に来たかで数える。
     *
     * <p>⚠️ 初めて配布した日は、すでに来ていない人が全員その日付で入る（それ以前の日付は推測で作らない）。</p>
     *
     * @return 新しく書いた行数
     */
    @Transactional
    public int recordEpisodes(Overview o) {
        LocalDateTime now = JstBusinessDate.now();
        int written = 0;
        for (AbsentCustomer a : o.absent()) {
            LocalDate since = RetentionMath.overdueSince(
                    new Cadence(a.visits(), a.keyVisits(), a.medianGapDays(), a.lastVisit(), a.keyAmount()),
                    absenceMultiplier);
            if (since == null || since.isAfter(o.today())) continue;
            written += episodeMapper.insertIfAbsent(a.customerId(), a.lastVisit(), since, o.today(), now);
        }
        return written;
    }

    /** 今日の価格差だけ（開単の提示・朝の Slack） */
    @Transactional(readOnly = true)
    public List<ProductGap> gapsToday() {
        LocalDate today = JstBusinessDate.today();
        return loadPriceBook(today, today).gapsToday();
    }

    public record CustomerStatus(Long customerId, boolean watched, String origin, String competitorLabel,
                                 List<Long> focusProductIds, String note, LocalDateTime markedAt, String markedBy,
                                 List<ProductGap> gaps) {}

    /** 1 客の札と今日の価格差（顧客の画面の「価格に敏感」・第②便の開単の提示が読む） */
    @Transactional(readOnly = true)
    public CustomerStatus customerStatus(Long customerId) {
        RetentionWatchCustomer w = watchMapper.selectById(customerId);
        boolean active = isActive(w);
        return new CustomerStatus(customerId, active, active ? w.getOrigin() : null,
                active ? w.getCompetitorLabel() : null, active ? parseIds(w.getFocusProductIds()) : List.of(),
                active ? w.getNote() : null, active ? w.getMarkedAt() : null, active ? w.getMarkedBy() : null,
                active ? gapsToday() : List.of());
    }

    /**
     * 開単の提示（第②便・D 稿 ④）が読む 1 客分。札の無い客は {@code watched=false} だけ（価格は読まない・開単のたびに来るので軽く）。
     *
     * @param soldProducts 直近 {@code lookbackDays} 日に売った重点品目の品名（額の大きい順）
     * @param gaps         重点品目ごとの差。今日の官網価がまだ無ければ近い過去の官網価（{@code competitorDay} が今日より前）
     */
    public record OrderHint(Long customerId, boolean watched, LocalDate today, String competitorCode,
                            boolean officialFetchedToday, List<Long> focusProductIds, List<String> soldProducts,
                            List<ProductGap> gaps) {}

    /** 今日の官網価が無いとき、何日前まで遡って比べるか（連休明けの朝でも前の営業日の値が届く幅） */
    static final int HINT_OFFICIAL_CARRY_DAYS = 7;

    @Transactional(readOnly = true)
    public OrderHint orderHint(Long customerId) {
        LocalDate today = JstBusinessDate.today();
        RetentionWatchCustomer w = watchMapper.selectById(customerId);
        if (!isActive(w)) {
            return new OrderHint(customerId, false, today, competitorCode, false, List.of(), List.of(), List.of());
        }
        PriceBook book = loadPriceBook(today.minusDays(HINT_OFFICIAL_CARRY_DAYS), today, true);
        List<String> sold = keyProductsOf(List.of(customerId), today.minusDays(lookbackDays))
                .getOrDefault(customerId, List.of());
        return new OrderHint(customerId, true, today, competitorCode, book.officialFetchedToday(),
                parseIds(w.getFocusProductIds()), sold, book.gapsToday());
    }

    // ========================================================================
    // 価格の帳簿（官网価＋補録＋自社の変更）
    // ========================================================================

    /**
     * @param gapsByDay 日 → 品名 → 差（相手 − 当社）。相手の価格がある日・品目だけ
     */
    record PriceBook(List<ProductGap> gapsToday, Map<LocalDate, Map<String, BigDecimal>> gapsByDay,
                     List<String> noPriceProducts, Set<String> pricedNames, boolean officialFetchedToday) {

        /** その客の品目のうち価格を比べられるもの。1 つも重ならなければ（改名など）全部で見る */
        Set<String> relevantNames(List<String> sold) {
            Set<String> s = new HashSet<>(sold);
            s.retainAll(pricedNames);
            return s.isEmpty() ? pricedNames : s;
        }

        Set<LocalDate> lowerDays(Set<String> names, BigDecimal minGap) {
            Set<LocalDate> out = new TreeSet<>();
            gapsByDay.forEach((day, byName) -> {
                for (String n : names) {
                    BigDecimal g = byName.get(n);
                    if (g != null && g.compareTo(minGap) >= 0) {
                        out.add(day);
                        return;
                    }
                }
            });
            return out;
        }

        /** (after, until] の日に、品目ごとの最大の差（正のものだけ・大きい順） */
        List<ProductMaxGap> maxGapsBetween(Set<String> names, LocalDate after, LocalDate until) {
            Map<String, BigDecimal> max = new HashMap<>();
            gapsByDay.forEach((day, byName) -> {
                if (!day.isAfter(after) || day.isAfter(until)) return;
                for (String n : names) {
                    BigDecimal g = byName.get(n);
                    if (RetentionMath.isCheaper(g)) max.merge(n, g, BigDecimal::max);
                }
            });
            return max.entrySet().stream()
                    .map(e -> new ProductMaxGap(e.getKey(), e.getValue()))
                    .sorted(Comparator.comparing(ProductMaxGap::maxGap).reversed().thenComparing(ProductMaxGap::productName))
                    .toList();
        }
    }

    PriceBook loadPriceBook(LocalDate since, LocalDate today) {
        return loadPriceBook(since, today, false);
    }

    /**
     * @param carryOfficialToday 今日の差だけ、今日の官網価が無ければ近い過去の官網価で比べる（開単の提示だけ・
     *                           {@link RetentionMath#competitorCarried}）。過去の日の差（候補の判定）は変わらない
     */
    PriceBook loadPriceBook(LocalDate since, LocalDate today, boolean carryOfficialToday) {
        boolean fetchedToday = competitorPriceMapper.selectCount(new LambdaQueryWrapper<CompetitorPrice>()
                .eq(CompetitorPrice::getCompetitorCode, competitorCode)
                .eq(CompetitorPrice::getPriceDate, today)) > 0;
        List<Product> keyProducts = keyProducts();
        if (keyProducts.isEmpty()) return new PriceBook(List.of(), Map.of(), List.of(), Set.of(), fetchedToday);
        Map<Long, Product> byId = keyProducts.stream().collect(Collectors.toMap(Product::getId, p -> p));

        Map<Long, Map<LocalDate, BigDecimal>> official = loadOfficial(since, today, byId);
        Map<Long, List<CompetitorPoint>> reports = new HashMap<>();
        for (CompetitorQuoteReport q : quoteMapper.selectList(new LambdaQueryWrapper<CompetitorQuoteReport>()
                .eq(CompetitorQuoteReport::getCompetitorCode, competitorCode)
                .in(CompetitorQuoteReport::getProductId, byId.keySet())
                .isNull(CompetitorQuoteReport::getVoidedAt)
                .ge(CompetitorQuoteReport::getQuotedOn, since.minusDays(reportValidDays))
                .le(CompetitorQuoteReport::getQuotedOn, today))) {
            reports.computeIfAbsent(q.getProductId(), k -> new ArrayList<>())
                    .add(new CompetitorPoint(q.getQuotedOn(), q.getPricePerKg(), RetentionMath.REPORTED));
        }
        Map<Long, List<PriceChange>> changes = priceChanges(byId.keySet(), since);

        List<ProductGap> gaps = new ArrayList<>();
        List<String> noPrice = new ArrayList<>();
        Map<LocalDate, Map<String, BigDecimal>> gapsByDay = new TreeMap<>();
        Set<String> priced = new LinkedHashSet<>();
        for (Product p : keyProducts) {
            Map<LocalDate, BigDecimal> off = official.getOrDefault(p.getId(), Map.of());
            List<CompetitorPoint> rep = reports.getOrDefault(p.getId(), List.of());
            boolean pricedToday = false;
            if (!off.isEmpty() || !rep.isEmpty()) {
                List<PriceChange> ch = changes.getOrDefault(p.getId(), List.of());
                for (LocalDate day = since; !day.isAfter(today); day = day.plusDays(1)) {
                    Optional<CompetitorPoint> comp = carryOfficialToday && day.equals(today)
                            ? RetentionMath.competitorCarried(day, off, rep, reportValidDays)
                            : RetentionMath.competitorOn(day, off, rep, reportValidDays);
                    if (comp.isEmpty()) continue;
                    // 今日は今の単価（今日の変更は price_history にも載っているが、未記録の変更があっても今の値が正）
                    BigDecimal ours = day.equals(today) ? p.getUnitPrice()
                            : RetentionMath.ourPriceOn(day, ch, p.getUnitPrice());
                    if (ours == null) continue;
                    BigDecimal gap = comp.get().price().subtract(ours);
                    priced.add(p.getName());
                    gapsByDay.computeIfAbsent(day, k -> new HashMap<>()).merge(p.getName(), gap, BigDecimal::max);
                    if (day.equals(today)) {
                        pricedToday = true;
                        gaps.add(new ProductGap(p.getId(), p.getName(), ours, comp.get().price(),
                                comp.get().source(), comp.get().day(), gap, gap.compareTo(alertThreshold) >= 0));
                    }
                }
            }
            if (!pricedToday) noPrice.add(p.getName());
        }
        gaps.sort(Comparator.comparing(ProductGap::gap).reversed().thenComparing(ProductGap::productId));
        return new PriceBook(gaps, gapsByDay, noPrice, priced, fetchedToday);
    }

    private List<Product> keyProducts() {
        return productMapper.selectList(null).stream()
                .filter(p -> p.getCategory() != null && KEY_CATEGORIES.contains(p.getCategory()))
                .filter(p -> !Boolean.FALSE.equals(p.getIsActive()))
                .sorted(Comparator.comparing(Product::getId))
                .toList();
    }

    private Map<Long, List<PriceChange>> priceChanges(Collection<Long> productIds, LocalDate since) {
        Map<Long, List<PriceChange>> changes = new HashMap<>();
        if (productIds.isEmpty()) return changes;
        for (PriceHistory h : priceHistoryMapper.selectList(new LambdaQueryWrapper<PriceHistory>()
                .in(PriceHistory::getProductId, productIds)
                .ge(PriceHistory::getCreatedAt, since.atStartOfDay())
                .orderByAsc(PriceHistory::getCreatedAt))) {
            if (h.getChangeType() != null && NON_PRICE_CHANGES.contains(h.getChangeType())) continue;
            changes.computeIfAbsent(h.getProductId(), k -> new ArrayList<>())
                    .add(new PriceChange(h.getCreatedAt(), h.getOldPrice(), h.getNewPrice()));
        }
        return changes;
    }

    /**
     * 官网価: 確認済みの対照で自社品目へ結び、日報と同じ 6 つの門（{@link CompetitorComparabilityGate}）を
     * <b>その日を「今日」として</b>通した行だけ。同じ日・同じ品目に 2 行あれば高い方。
     */
    private Map<Long, Map<LocalDate, BigDecimal>> loadOfficial(LocalDate since, LocalDate today, Map<Long, Product> byId) {
        Map<String, CompetitorProductMapping> mapping = new HashMap<>();
        for (CompetitorProductMapping m : mappingMapper.selectList(new LambdaQueryWrapper<CompetitorProductMapping>()
                .eq(CompetitorProductMapping::getCompetitorCode, competitorCode))) {
            if (m.getOurProductId() != null && byId.containsKey(m.getOurProductId())) {
                mapping.put(m.getCompetitorProductName(), m);
            }
        }
        Map<Long, Map<LocalDate, BigDecimal>> out = new HashMap<>();
        if (mapping.isEmpty()) return out;
        for (CompetitorPrice cp : competitorPriceMapper.selectList(new LambdaQueryWrapper<CompetitorPrice>()
                .eq(CompetitorPrice::getCompetitorCode, competitorCode)
                .ge(CompetitorPrice::getPriceDate, since)
                .le(CompetitorPrice::getPriceDate, today))) {
            CompetitorProductMapping m = mapping.get(cp.getProductName());
            if (m == null || cp.getNormalizedPrice() == null || cp.getPriceDate() == null) continue;
            Product p = byId.get(m.getOurProductId());
            if (!CompetitorComparabilityGate.evaluate(cp, m.getConfirmationStatus(), p.getUnit(), cp.getPriceDate())
                    .comparable()) continue;
            out.computeIfAbsent(p.getId(), k -> new HashMap<>())
                    .merge(cp.getPriceDate(), cp.getNormalizedPrice(), BigDecimal::max);
        }
        return out;
    }

    // ========================================================================
    // 書き込み（どれも単価・伝票には触れない）
    // ========================================================================

    /**
     * 札を付ける。もう付いている客なら<b>付けた人・時刻はそのまま</b>で、比べている店・主に売る品目・メモだけ直す。
     *
     * @param focusProductIds 主に売る重点品目（null・空なら無し）
     */
    @Transactional
    public RetentionWatchCustomer mark(Long customerId, String origin, String competitorLabel,
                                       List<Long> focusProductIds, String note, String actor) {
        requireLiveCustomer(customerId);
        LocalDateTime now = JstBusinessDate.now();
        String label = trim(competitorLabel, 60, "比べている店");
        String focus = focusIds(focusProductIds);
        String memo = trim(note, 500, "メモ");
        RetentionWatchCustomer existing = watchMapper.selectById(customerId);
        if (existing == null) {
            watchMapper.insert(RetentionWatchCustomer.builder()
                    .customerId(customerId).active(true).origin(origin)
                    .competitorLabel(label).focusProductIds(focus).note(memo)
                    .markedBy(actor).markedAt(now).updatedAt(now).build());
        } else if (isActive(existing)) {
            // 付いている札の中身だけ直す。null に戻す列は明示する（updateById は null を落とす）
            watchMapper.update(null, new LambdaUpdateWrapper<RetentionWatchCustomer>()
                    .eq(RetentionWatchCustomer::getCustomerId, customerId)
                    .set(RetentionWatchCustomer::getCompetitorLabel, label)
                    .set(RetentionWatchCustomer::getFocusProductIds, focus)
                    .set(RetentionWatchCustomer::getNote, memo)
                    .set(RetentionWatchCustomer::getUpdatedAt, now));
        } else {
            // 付け直し: 外した記録は上書きでよい（いま付いているかが事実）。null に戻す列は明示する
            watchMapper.update(null, new LambdaUpdateWrapper<RetentionWatchCustomer>()
                    .eq(RetentionWatchCustomer::getCustomerId, customerId)
                    .set(RetentionWatchCustomer::getActive, true)
                    .set(RetentionWatchCustomer::getOrigin, origin)
                    .set(RetentionWatchCustomer::getCompetitorLabel, label)
                    .set(RetentionWatchCustomer::getFocusProductIds, focus)
                    .set(RetentionWatchCustomer::getNote, memo)
                    .set(RetentionWatchCustomer::getMarkedBy, actor)
                    .set(RetentionWatchCustomer::getMarkedAt, now)
                    .set(RetentionWatchCustomer::getUnmarkedBy, null)
                    .set(RetentionWatchCustomer::getUnmarkedAt, null)
                    .set(RetentionWatchCustomer::getUpdatedAt, now));
        }
        return watchMapper.selectById(customerId);
    }

    @Transactional
    public void unmark(Long customerId, String actor) {
        RetentionWatchCustomer existing = watchMapper.selectById(customerId);
        if (!isActive(existing)) return;
        LocalDateTime now = JstBusinessDate.now();
        existing.setActive(false);
        existing.setUnmarkedBy(actor);
        existing.setUnmarkedAt(now);
        existing.setUpdatedAt(now);
        watchMapper.updateById(existing);
    }

    /**
     * 候補への答え。YES＝札を付ける／NO＝90 日は候補に出さない／LATER＝既定は翌朝また出る。
     */
    @Transactional
    public RetentionCandidateReview review(Long customerId, String decision, LocalDate snoozeUntil, String actor) {
        requireLiveCustomer(customerId);
        if (decision == null || !REVIEW_DECISIONS.contains(decision)) throw bad("答えは YES／NO／LATER のどれか");
        LocalDate today = JstBusinessDate.today();
        if ("LATER".equals(decision)) {
            if (snoozeUntil == null) snoozeUntil = today.plusDays(1);
            if (!snoozeUntil.isAfter(today)) throw bad("「あとで」の日付は明日以降");
        } else {
            snoozeUntil = null;
        }
        RetentionCandidateReview row = RetentionCandidateReview.builder()
                .customerId(customerId).decision(decision).snoozeUntil(snoozeUntil)
                .decidedBy(actor).decidedAt(JstBusinessDate.now()).build();
        reviewMapper.insert(row);
        // もう札が付いている客は中身（比べている店・重点品目・メモ）を空にしない —— 札はそのまま
        if ("YES".equals(decision) && !isActive(watchMapper.selectById(customerId))) {
            mark(customerId, "CANDIDATE", null, null, null, actor);
        }
        return row;
    }

    /**
     * 押し間違いの「取り消す」（D 稿）。その客の<b>いま効いている最新の答え</b>だけ取り消せる。行は消さずに印を付ける。
     * 「はい」で付いた札は、その答えで付いたまま（候補から来た・付けた時刻が答え以後）なら消す
     * —— 外した札として残すと、その客は二度と候補に出なくなるため。
     */
    @Transactional
    public void undoReview(Long customerId, Long reviewId, String actor) {
        RetentionCandidateReview r = reviewId == null ? null : reviewMapper.selectById(reviewId);
        if (r == null || !Objects.equals(r.getCustomerId(), customerId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "答えが見つかりません");
        }
        if (r.getUndoneAt() != null) return;
        RetentionCandidateReview latest = latestReviews(List.of(customerId)).get(customerId);
        if (latest == null || !Objects.equals(latest.getId(), r.getId())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "あとから別の答えがあります。最新の答えだけ取り消せます");
        }
        if ("YES".equals(r.getDecision())) {
            RetentionWatchCustomer w = watchMapper.selectById(customerId);
            // 答える前から付いていた札（この「はい」で付けたのではない）には触れない
            boolean markedBefore = w != null && isActive(w) && w.getMarkedAt() != null
                    && w.getMarkedAt().isBefore(r.getDecidedAt().minusSeconds(5));
            if (w != null && !markedBefore) {
                // 付けた後に誰かが中身（相手・重点品目・メモ）を直していたら消さない（直すと updatedAt だけが進む）
                boolean fromThisReview = isActive(w) && "CANDIDATE".equals(w.getOrigin())
                        && w.getMarkedAt() != null && !w.getMarkedAt().isBefore(r.getDecidedAt().minusSeconds(5))
                        && (w.getUpdatedAt() == null || !w.getUpdatedAt().isAfter(w.getMarkedAt()));
                if (!fromThisReview) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "札はあとから直されています。顧客の画面で外してください");
                }
                watchMapper.deleteById(customerId);
            }
        }
        reviewMapper.update(null, new LambdaUpdateWrapper<RetentionCandidateReview>()
                .eq(RetentionCandidateReview::getId, r.getId())
                .set(RetentionCandidateReview::getUndoneBy, actor)
                .set(RetentionCandidateReview::getUndoneAt, JstBusinessDate.now()));
    }

    @Transactional
    public CompetitorQuoteReport addQuote(String competitor, Long productId, BigDecimal pricePerKg, LocalDate quotedOn,
                                          Long customerId, String note, String actor) {
        if (productId == null || productMapper.selectById(productId) == null) throw bad("品目が見つかりません");
        if (pricePerKg == null || pricePerKg.signum() <= 0 || pricePerKg.compareTo(BigDecimal.valueOf(100_000)) > 0) {
            throw bad("単価（円/kg）は 0 より大きく 100,000 以下");
        }
        LocalDate today = JstBusinessDate.today();
        if (quotedOn == null) quotedOn = today;
        if (quotedOn.isAfter(today)) throw bad("聞いた日に未来の日付は入れられません");
        if (quotedOn.isBefore(today.minusDays(60))) throw bad("60 日より前の値段は入れられません");
        if (customerId != null) requireLiveCustomer(customerId);
        String code = competitor == null || competitor.isBlank() ? competitorCode : trim(competitor, 30, "相手").toUpperCase();
        CompetitorQuoteReport row = CompetitorQuoteReport.builder()
                .competitorCode(code).productId(productId).pricePerKg(pricePerKg).quotedOn(quotedOn)
                .customerId(customerId).note(trim(note, 500, "メモ"))
                .recordedBy(actor).recordedAt(JstBusinessDate.now()).build();
        quoteMapper.insert(row);
        return row;
    }

    @Transactional
    public void voidQuote(Long id, String actor) {
        CompetitorQuoteReport q = quoteMapper.selectById(id);
        if (q == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "補録が見つかりません");
        if (q.getVoidedAt() != null) return;
        q.setVoidedBy(actor);
        q.setVoidedAt(JstBusinessDate.now());
        quoteMapper.updateById(q);
    }

    @Transactional(readOnly = true)
    public List<CompetitorQuoteReport> recentQuotes(int days) {
        LocalDate from = JstBusinessDate.today().minusDays(Math.max(1, Math.min(days, 365)));
        return quoteMapper.selectList(new LambdaQueryWrapper<CompetitorQuoteReport>()
                .ge(CompetitorQuoteReport::getQuotedOn, from)
                .orderByDesc(CompetitorQuoteReport::getQuotedOn)
                .orderByDesc(CompetitorQuoteReport::getId));
    }

    /** 顧客の画面の「お客様から聞いた店頭価格」1 行。ourPrice はその日の最後の当社価格（店員は入れない） */
    public record CustomerQuote(Long id, String competitorCode, Long productId, String productName,
                                BigDecimal pricePerKg, LocalDate quotedOn, BigDecimal ourPrice, BigDecimal gap,
                                String recordedBy, LocalDateTime recordedAt, String note) {}

    /** その客から聞いた店頭価格（取り消したものを除く・新しい順） */
    @Transactional(readOnly = true)
    public List<CustomerQuote> quotesOf(Long customerId) {
        List<CompetitorQuoteReport> rows = quoteMapper.selectList(new LambdaQueryWrapper<CompetitorQuoteReport>()
                .eq(CompetitorQuoteReport::getCustomerId, customerId)
                .isNull(CompetitorQuoteReport::getVoidedAt)
                .orderByDesc(CompetitorQuoteReport::getQuotedOn)
                .orderByDesc(CompetitorQuoteReport::getId));
        if (rows.isEmpty()) return List.of();
        Set<Long> productIds = rows.stream().map(CompetitorQuoteReport::getProductId).collect(Collectors.toSet());
        Map<Long, Product> products = productMapper.selectBatchIds(productIds).stream()
                .collect(Collectors.toMap(Product::getId, p -> p));
        LocalDate oldest = rows.stream().map(CompetitorQuoteReport::getQuotedOn).min(Comparator.naturalOrder()).orElseThrow();
        Map<Long, List<PriceChange>> changes = priceChanges(productIds, oldest);
        LocalDate today = JstBusinessDate.today();
        List<CustomerQuote> out = new ArrayList<>();
        for (CompetitorQuoteReport q : rows) {
            Product p = products.get(q.getProductId());
            BigDecimal ours = p == null ? null : q.getQuotedOn().equals(today) ? p.getUnitPrice()
                    : RetentionMath.ourPriceOn(q.getQuotedOn(), changes.getOrDefault(p.getId(), List.of()), p.getUnitPrice());
            out.add(new CustomerQuote(q.getId(), q.getCompetitorCode(), q.getProductId(), p == null ? null : p.getName(),
                    q.getPricePerKg(), q.getQuotedOn(), ours, ours == null ? null : q.getPricePerKg().subtract(ours),
                    q.getRecordedBy(), q.getRecordedAt(), q.getNote()));
        }
        return out;
    }

    @Transactional
    public RetentionContact addContact(Long customerId, String channel, String result, LocalDateTime contactedAt,
                                       String note, String actor) {
        requireLiveCustomer(customerId);
        if (channel == null || !CONTACT_CHANNELS.contains(channel)) throw bad("連絡の方法が正しくありません");
        if (result == null || !CONTACT_RESULTS.contains(result)) throw bad("連絡の結果が正しくありません");
        LocalDateTime now = JstBusinessDate.now();
        if (contactedAt == null) contactedAt = now;
        if (contactedAt.isAfter(now.plusMinutes(5))) throw bad("連絡した時刻に未来は入れられません");
        RetentionContact row = RetentionContact.builder()
                .customerId(customerId).channel(channel).result(result).contactedAt(contactedAt)
                .note(trim(note, 500, "メモ")).recordedBy(actor).recordedAt(now).build();
        contactMapper.insert(row);
        return row;
    }

    @Transactional(readOnly = true)
    public List<RetentionContact> contactsOf(Long customerId) {
        return contactMapper.selectList(new LambdaQueryWrapper<RetentionContact>()
                .eq(RetentionContact::getCustomerId, customerId)
                .orderByDesc(RetentionContact::getContactedAt));
    }

    // ========================================================================
    // 効果（上線後の振り返り）
    // ========================================================================

    /**
     * その月に一覧に入った人の行方（大王 11-21 卡答「拉回」= 入ってから 30 日以内に来た）。
     *
     * @param entered   その月に一覧に入った人（重複なし）
     * @param returned  そのうち 30 日以内に戻った人
     * @param pending   まだ戻っておらず、30 日の窓が開いている人（結果待ち）
     * @param enteredWatched / returnedWatched / pendingWatched いま札が付いている人だけで数えたもの
     * @param contacts  その月の連絡の件数・contactedCustomers は人数
     */
    public record MonthStats(String month, int watchedNow, int entered, int returned, int pending,
                             int enteredWatched, int returnedWatched, int pendingWatched,
                             int contacts, int contactedCustomers) {}

    @Transactional(readOnly = true)
    public MonthStats monthStats(YearMonth month) {
        LocalDate today = JstBusinessDate.today();
        Set<Long> watched = watchMapper.selectList(new LambdaQueryWrapper<RetentionWatchCustomer>()
                        .eq(RetentionWatchCustomer::getActive, true)).stream()
                .map(RetentionWatchCustomer::getCustomerId).collect(Collectors.toCollection(HashSet::new));
        Map<Long, Integer> state = new LinkedHashMap<>();   // 2=戻った 1=結果待ち 0=戻らなかった（強い方を採る）
        for (EpisodeReturn e : episodeMapper.episodesWithReturn(month.atDay(1), month.atEndOfMonth(), RETURN_WINDOW_DAYS)) {
            int s = e.returnedOn() != null ? 2 : !e.flaggedOn().plusDays(RETURN_WINDOW_DAYS).isBefore(today) ? 1 : 0;
            state.merge(e.customerId(), s, Math::max);
        }
        // 統合元に残った行（統合先に同じ日の記録・札が在って運ばなかったもの）は数えない。統合先の側で 1 人として数える
        Set<Long> merged = mergedAmong(union(watched, state.keySet()));
        watched.removeAll(merged);
        state.keySet().removeAll(merged);
        int returned = 0, pending = 0, enteredW = 0, returnedW = 0, pendingW = 0;
        for (Map.Entry<Long, Integer> e : state.entrySet()) {
            boolean w = watched.contains(e.getKey());
            if (w) enteredW++;
            if (e.getValue() == 2) { returned++; if (w) returnedW++; }
            if (e.getValue() == 1) { pending++; if (w) pendingW++; }
        }
        LocalDateTime from = month.atDay(1).atStartOfDay();
        LocalDateTime to = month.plusMonths(1).atDay(1).atStartOfDay();
        List<RetentionContact> contacts = contactMapper.selectList(new LambdaQueryWrapper<RetentionContact>()
                .ge(RetentionContact::getContactedAt, from).lt(RetentionContact::getContactedAt, to));
        int contactedCustomers = (int) contacts.stream().map(RetentionContact::getCustomerId).distinct().count();
        return new MonthStats(month.toString(), watched.size(), state.size(), returned, pending,
                enteredW, returnedW, pendingW, contacts.size(), contactedCustomers);
    }

    // ========================================================================

    /** 渡した客のうち、統合されて消えた側（merged_into_customer_id あり）の id */
    private Set<Long> mergedAmong(Collection<Long> ids) {
        if (ids.isEmpty()) return Set.of();
        return customerMapper.selectList(new LambdaQueryWrapper<Customer>()
                        .select(Customer::getId)
                        .in(Customer::getId, ids)
                        .isNotNull(Customer::getMergedIntoCustomerId)).stream()
                .map(Customer::getId).collect(Collectors.toSet());
    }

    private static Set<Long> union(Set<Long> a, Set<Long> b) {
        Set<Long> u = new HashSet<>(a);
        u.addAll(b);
        return u;
    }

    static boolean isActive(RetentionWatchCustomer w) {
        return w != null && Boolean.TRUE.equals(w.getActive());
    }

    /**
     * 最新の答えで候補に出さないか。「はい」→ 札が付くので出さない／「いいえ」→ 答えた日から noDays 日／
     * 「あとで」→ 期日の前日まで（期日の朝にまた出る）。
     */
    static boolean suppressedByReview(RetentionCandidateReview r, LocalDate today, int noDays) {
        if (r == null) return false;
        if ("YES".equals(r.getDecision())) return true;
        if ("NO".equals(r.getDecision())) {
            return r.getDecidedAt() == null || r.getDecidedAt().toLocalDate().plusDays(noDays).isAfter(today);
        }
        return "LATER".equals(r.getDecision()) && r.getSnoozeUntil() != null && r.getSnoozeUntil().isAfter(today);
    }

    /** 客ごとの、取り消していない最新の答え */
    private Map<Long, RetentionCandidateReview> latestReviews(Collection<Long> ids) {
        if (ids.isEmpty()) return Map.of();
        Map<Long, RetentionCandidateReview> out = new HashMap<>();
        for (RetentionCandidateReview r : reviewMapper.selectList(new LambdaQueryWrapper<RetentionCandidateReview>()
                .in(RetentionCandidateReview::getCustomerId, ids)
                .isNull(RetentionCandidateReview::getUndoneAt)
                .orderByDesc(RetentionCandidateReview::getDecidedAt).orderByDesc(RetentionCandidateReview::getId))) {
            out.putIfAbsent(r.getCustomerId(), r);
        }
        return out;
    }

    private Map<Long, RetentionContact> latestContacts(Collection<Long> ids) {
        if (ids.isEmpty()) return Map.of();
        Map<Long, RetentionContact> out = new HashMap<>();
        for (RetentionContact c : contactMapper.selectList(new LambdaQueryWrapper<RetentionContact>()
                .in(RetentionContact::getCustomerId, ids)
                .orderByDesc(RetentionContact::getContactedAt).orderByDesc(RetentionContact::getId))) {
            out.putIfAbsent(c.getCustomerId(), c);
        }
        return out;
    }

    /** 主に売る品目: 重点品目に在る id だけ・重複なし・昇順のカンマ区切り。空なら null */
    private String focusIds(List<Long> ids) {
        if (ids == null || ids.isEmpty()) return null;
        Set<Long> known = keyProducts().stream().map(Product::getId).collect(Collectors.toSet());
        TreeSet<Long> picked = new TreeSet<>();
        for (Long id : ids) {
            if (id == null) continue;
            if (!known.contains(id)) throw bad("主に売る品目は銅・真鍮・砲金の品目から選んでください");
            picked.add(id);
        }
        if (picked.isEmpty()) return null;
        String s = picked.stream().map(String::valueOf).collect(Collectors.joining(","));
        if (s.length() > 200) throw bad("主に売る品目が多すぎます");
        return s;
    }

    static List<Long> parseIds(String csv) {
        if (csv == null || csv.isBlank()) return List.of();
        List<Long> out = new ArrayList<>();
        for (String part : csv.split(",")) {
            try {
                out.add(Long.parseLong(part.strip()));
            } catch (NumberFormatException ignored) {
                // 書くのは focusIds だけなので来ないはず。壊れた欠片は読み飛ばす（画面を止めない）
            }
        }
        return out;
    }

    private void requireLiveCustomer(Long customerId) {
        Customer c = customerId == null ? null : customerMapper.selectById(customerId);
        if (c == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "顧客が見つかりません");
        if (c.getMergedIntoCustomerId() != null) throw bad("統合済みの顧客です。統合先を開いてください");
    }

    private static String trim(String s, int max, String label) {
        if (s == null) return null;
        String t = s.strip();
        if (t.isEmpty()) return null;
        if (t.length() > max) throw bad(label + "は " + max + " 字まで");
        return t;
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
