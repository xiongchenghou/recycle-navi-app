package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CustomerDataStatusSql;

import com.scrapmetalrecycling.util.CustomerCategoryResolver;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.dto.CustomerContactInfoUpdateRequest;
import com.scrapmetalrecycling.dto.CustomerDeclaredFillRequest;
import com.scrapmetalrecycling.dto.CustomerDeclaredFillResult;
import com.scrapmetalrecycling.dto.CustomerDetailDTO;
import com.scrapmetalrecycling.dto.CustomerFormerIdentityDTO;
import com.scrapmetalrecycling.dto.CustomerPlateDetailsUpdateRequest;
import com.scrapmetalrecycling.dto.PlateHistoryEntry;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.scrapmetalrecycling.util.FuriganaUtil;
import com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer;
import com.scrapmetalrecycling.util.SameNameKey;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import com.scrapmetalrecycling.util.NameSearchKey;
import com.scrapmetalrecycling.util.PinyinUtil;
import com.scrapmetalrecycling.util.PlateHistoryMerger;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;
import java.util.function.UnaryOperator;
import java.util.stream.Collectors;

@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class CustomerService {

    private final CustomerMapper customerMapper;
    private final SlipMapper slipMapper;
    private final CustomerFormerIdentityMapper formerIdentityMapper;
    private final CustomerHistoryMapper customerHistoryMapper;
    /** 削除の門だけが使う。MyBatis Plus の Wrapper では他表の件数を数えられない */
    private final org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;
    /**
     * 開単軌跡（客の資料を原样で持つ表）の掃除だけが使う。🔴 コンストラクタ引数にしない:
     * 手で {@code new CustomerService(...)} する試験が 10 本あり、足すと全部壊れる。無ければ（試験）何もしない。
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private PcTraceService pcTraceService;
    /**
     * 候補の「可直接確認」を、押した後の自動採用と同じ判定にする（大王 2026-12-06）。🔴 コンストラクタ引数にしない（上と同じ理由）。
     * {@code @Lazy}: 受付側のサービス群との循環を作らない。無ければ（試験）旧来の粗い SQL の値のまま。
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    @org.springframework.context.annotation.Lazy
    private CounterStoredFrontDocumentService storedFrontDocuments;

    // ========== 基本CRUD ==========

    @Transactional(readOnly = true)
    public List<CustomerDTO> getAll() {
        LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
        // V11/F4: 統合済み顧客は通常の一覧に出さない（行は残るが現役ではない）
        wrapper.isNull(Customer::getMergedIntoCustomerId);
        wrapper.isNull(Customer::getDormantAt);   // 休眠档は既定の一覧／検索に出さない（V149）
        wrapper.orderByDesc(Customer::getLastTransactionAt);
        return customerMapper.selectList(wrapper).stream()
                .map(this::toDTO)
                .collect(Collectors.toList());
    }

    /** 休眠中の顧客の一覧（客户管理の「休眠を表示」。休眠は既定の一覧・検索に出ない）。q＝名前／車号の部分一致 */
    @Transactional(readOnly = true)
    public Map<String, Object> listDormant(int page, int size, String q) {
        LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
        wrapper.isNull(Customer::getMergedIntoCustomerId).isNotNull(Customer::getDormantAt);
        if (q != null && !q.isBlank()) {
            wrapper.and(w -> w.like(Customer::getName, q.trim()).or().like(Customer::getPlateNo, q.trim()));
        }
        wrapper.orderByDesc(Customer::getDormantAt).orderByDesc(Customer::getId);
        IPage<Customer> result = customerMapper.selectPage(new Page<>(Math.max(page, 1), Math.max(size, 1)), wrapper);
        Map<String, Object> map = toPageResult(result);
        @SuppressWarnings("unchecked")
        List<CustomerDTO> rows = (List<CustomerDTO>) map.get("list");
        fillDataStatus(rows);   // 隠した顧客の一覧も通常の一覧と同じ印（証件画像・氏名・住所・電話）を出す
        return map;
    }

    // ========== 分页查詢 ==========

    /** 全件一覧（分页版） */
    @Transactional(readOnly = true)
    public Map<String, Object> getAllPaged(int page, int size, String sortBy) {
        return getAllPaged(page, size, sortBy, null);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getAllPaged(int page, int size, String sortBy, String sortDir) {
        Page<Customer> pageParam = new Page<>(page, size);
        LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
        wrapper.isNull(Customer::getMergedIntoCustomerId);
        wrapper.isNull(Customer::getDormantAt);   // 休眠档は既定の一覧／検索に出さない（V149）
        applySortOrder(wrapper, sortBy, sortDir);
        IPage<Customer> result = customerMapper.selectPage(pageParam, wrapper);
        Map<String, Object> map = toPageResult(result);
        @SuppressWarnings("unchecked")
        List<CustomerDTO> rows = (List<CustomerDTO>) map.get("list");
        fillDataStatus(rows);
        // 顧客管理の既定一覧（絞り込みなし）でも「資料の状態」の各選択肢に人数を出す。
        // 分页一覧を呼ぶのは顧客管理画面だけ（2026-10-22 grep）
        map.put("statusCounts", statusCounts(() -> {
            LambdaQueryWrapper<Customer> w = new LambdaQueryWrapper<>();
            w.isNull(Customer::getMergedIntoCustomerId);
            w.isNull(Customer::getDormantAt);
            return w;
        }, CustomerDataStatusSql.Filter.NONE));
        map.put("hiddenCount", hiddenCount());
        fillPlateHistory(rows);   // 一覧の「+N」（裁定 192）。読めないと取引が壊れるので必ず最後
        return map;
    }

    /**
     * 高級検索（分页版）。<strong>顧客管理画面が実際に叩く経路</strong>
     * （{@code customerApi.advancedSearchPaged} → {@code GET /customers/search?name=&page=}）。
     *
     * <p>V11/F4: {@code ?q=} 経路（{@link #searchByNamePaged}）と同じく、旧名・旧車号は
     * 統合先（本人）に解決して直接ヒットの後ろに連結する。統合ウィザードが
     * 「旧顧客名・旧車番でも統合先が検索できます」と約束する以上、この画面でも
     * 引けなければ約束が嘘になる。</p>
     *
     * <p><strong>併用フィルタの扱い</strong>: 旧識別子ヒットも region / plateClass /
     * plateKana / 期間 のフィルタを<strong>統合先の現在値</strong>で満たすことを要求する。
     * 素通しにすると「地域=北区で絞ったのに南区の顧客が出る」ことになり、
     * 絞り込みを掛けた操作員をより強く裏切る。</p>
     */
    @Transactional(readOnly = true)
    public Map<String, Object> advancedSearchPaged(String plateNo, String name, String region,
                                                    String plateClass, String plateKana,
                                                    LocalDateTime dateFrom, LocalDateTime dateTo,
                                                    Boolean isSalesPartner,
                                                    /** 「見分けがつかない客」だけに絞る（{@link #HARD_TO_TELL_SQL}） */
                                                    Boolean hardToTell,
                                                    /** 身分証写しの有無で絞る（V74）。true=取得済み / false=未取得 / null=絞らない */
                                                    Boolean idDocumentCopied,
                                                    int page, int size, String sortBy) {
        return advancedSearchPaged(plateNo, name, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, null, page, size, sortBy);
    }

    /** 住所欠落フィルタを追加。旧呼出しは上の互換オーバーロードで従来の挙動を保つ。 */
    @Transactional(readOnly = true)
    public Map<String, Object> advancedSearchPaged(String plateNo, String name, String region,
                                                    String plateClass, String plateKana,
                                                    LocalDateTime dateFrom, LocalDateTime dateTo,
                                                    Boolean isSalesPartner, Boolean hardToTell,
                                                    Boolean idDocumentCopied, Boolean addressMissing,
                                                    int page, int size, String sortBy) {
        return advancedSearchPaged(plateNo, name, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, addressMissing, page, size, sortBy, null);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> advancedSearchPaged(String plateNo, String name, String region,
                                                    String plateClass, String plateKana,
                                                    LocalDateTime dateFrom, LocalDateTime dateTo,
                                                    Boolean isSalesPartner, Boolean hardToTell,
                                                    Boolean idDocumentCopied, Boolean addressMissing,
                                                    int page, int size, String sortBy, String sortDir) {
        return advancedSearchPaged(plateNo, name, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, addressMissing, page, size, sortBy, sortDir, null);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> advancedSearchPaged(String plateNo, String name, String region,
                                                    String plateClass, String plateKana,
                                                    LocalDateTime dateFrom, LocalDateTime dateTo,
                                                    Boolean isSalesPartner, Boolean hardToTell,
                                                    Boolean idDocumentCopied, Boolean addressMissing,
                                                    int page, int size, String sortBy, String sortDir,
                                                    Boolean addressMissingRecent) {
        return advancedSearchPaged(plateNo, name, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, addressMissing, page, size, sortBy,
                sortDir, addressMissingRecent, null);
    }

    /** 支払方法を明示設定した顧客だけを出す。月結名簿の確認用で、顧客情報は変更しない。 */
    @Transactional(readOnly = true)
    public Map<String, Object> advancedSearchPaged(String plateNo, String name, String region,
                                                    String plateClass, String plateKana,
                                                    LocalDateTime dateFrom, LocalDateTime dateTo,
                                                    Boolean isSalesPartner, Boolean hardToTell,
                                                    Boolean idDocumentCopied, Boolean addressMissing,
                                                    int page, int size, String sortBy, String sortDir,
                                                    Boolean addressMissingRecent,
                                                    String defaultPaymentMethod) {
        return advancedSearchPaged(plateNo, name, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, addressMissing, page, size, sortBy,
                sortDir, addressMissingRecent, defaultPaymentMethod, CustomerDataStatusSql.Filter.NONE, false);
    }

    /**
     * 資料の状態 4 項（証件画像・氏名・住所・電話）の絞り込みと各選択肢の人数（大王 2026-10-22 客户页大改）。
     *
     * <p>{@code withStatusCounts} のとき {@code statusCounts} に 4 項 ×「有／欠」の人数を載せる。
     * 人数は<b>その項目自身の条件だけ外し、他の絞り込み（他の 3 項を含む）は掛けたまま</b>数える ——
     * 押せばその人数になる、という数。旧名・旧車号の連結ヒット（数件）は人数に入れない。</p>
     */
    @Transactional(readOnly = true)
    public Map<String, Object> advancedSearchPaged(String plateNo, String name, String region,
                                                    String plateClass, String plateKana,
                                                    LocalDateTime dateFrom, LocalDateTime dateTo,
                                                    Boolean isSalesPartner, Boolean hardToTell,
                                                    Boolean idDocumentCopied, Boolean addressMissing,
                                                    int page, int size, String sortBy, String sortDir,
                                                    Boolean addressMissingRecent,
                                                    String defaultPaymentMethod,
                                                    CustomerDataStatusSql.Filter status,
                                                    boolean withStatusCounts) {
        CustomerDataStatusSql.Filter dataStatus = status != null ? status : CustomerDataStatusSql.Filter.NONE;
        boolean recent = Boolean.TRUE.equals(addressMissingRecent);
        if (recent && !Boolean.TRUE.equals(addressMissing)) {
            throw new IllegalArgumentException("addressMissingRecent=true は addressMissing=true と併用してください");
        }
        String cleanPlateNo = emptyToNull(plateNo);
        String cleanName = emptyToNull(name);
        String cleanRegion = emptyToNull(region);
        String cleanPlateClass = emptyToNull(plateClass);
        String cleanPlateKana = emptyToNull(plateKana);
        String cleanDefaultPaymentMethod = normalizePaymentMethodFilter(defaultPaymentMethod);

        List<Long> foldedNameIds = foldedNameHitIds(cleanName);
        LambdaQueryWrapper<Customer> wrapper = advancedWrapper(
                cleanPlateNo, cleanName, cleanRegion, cleanPlateClass, cleanPlateKana,
                dateFrom, dateTo, isSalesPartner, hardToTell, idDocumentCopied, addressMissing,
                cleanDefaultPaymentMethod, foldedNameIds);
        if (recent) wrapper.apply(CustomerProfileGapService.RECENT_TRANSACTION_PREDICATE);
        applyDataStatus(wrapper, dataStatus);
        applySortOrder(wrapper, sortBy, sortDir);
        IPage<Customer> result = customerMapper.selectPage(new Page<>(page, size), wrapper);

        List<CustomerDTO> rows = result.getRecords().stream()
                .map(this::toDTO)
                .collect(Collectors.toCollection(ArrayList::new));
        long directTotal = result.getTotal();

        List<FormerIdentityHit> formerHits = resolveFormerIdentityHits(
                cleanName, cleanPlateNo,
                ids -> {
                    // 1) 識別子以外のフィルタを統合先の現在値で適用
                    List<Long> gated = retainMatchingNonIdentity(
                            ids, cleanRegion, cleanPlateClass, cleanPlateKana, dateFrom, dateTo,
                            isSalesPartner, hardToTell, idDocumentCopied, addressMissing,
                            cleanDefaultPaymentMethod);
                    if (recent && !gated.isEmpty()) {
                        LambdaQueryWrapper<Customer> recentWrapper = new LambdaQueryWrapper<>();
                        recentWrapper.in(Customer::getId, gated)
                                .apply(CustomerProfileGapService.RECENT_TRANSACTION_PREDICATE);
                        gated = customerMapper.selectList(recentWrapper).stream()
                                .map(Customer::getId).toList();
                    }
                    if (!dataStatus.isEmpty() && !gated.isEmpty()) {
                        LambdaQueryWrapper<Customer> statusWrapper = new LambdaQueryWrapper<>();
                        statusWrapper.in(Customer::getId, gated);
                        applyDataStatus(statusWrapper, dataStatus);
                        gated = customerMapper.selectList(statusWrapper).stream()
                                .map(Customer::getId).toList();
                    }
                    // 2) 直接ヒットにも出る顧客は落とす（同じ顧客が2行出るのを防ぐ）
                    return minus(gated, matchingAdvanced(gated, cleanPlateNo, cleanName,
                            cleanRegion, cleanPlateClass, cleanPlateKana, dateFrom, dateTo,
                            isSalesPartner, hardToTell, idDocumentCopied, addressMissing,
                            cleanDefaultPaymentMethod));
                });

        long pageSize = result.getSize();
        appendFormerHitsForPage(rows, formerHits, result.offset(), directTotal, pageSize);
        fillDataStatus(rows);
        fillSearchedPlate(rows, cleanPlateNo);

        long total = directTotal + formerHits.size();
        Map<String, Object> map = new HashMap<>();
        map.put("total", total);
        map.put("page", result.getCurrent());
        map.put("size", pageSize);
        // 件数に旧識別子ヒットを足した以上、ページ数も足した総数から数え直す
        map.put("totalPages", pageSize > 0 ? (total + pageSize - 1) / pageSize : 0L);
        map.put("list", rows);
        if (withStatusCounts) {
            map.put("statusCounts", statusCounts(() -> {
                LambdaQueryWrapper<Customer> w = advancedWrapper(
                        cleanPlateNo, cleanName, cleanRegion, cleanPlateClass, cleanPlateKana,
                        dateFrom, dateTo, isSalesPartner, hardToTell, idDocumentCopied, addressMissing,
                        cleanDefaultPaymentMethod, foldedNameIds);
                if (recent) w.apply(CustomerProfileGapService.RECENT_TRANSACTION_PREDICATE);
                return w;
            }, dataStatus));
            map.put("hiddenCount", hiddenCount());
        }
        // 車号で探した行は探した車だけ（裁定 191）。名前で探した行と既定の一覧にだけ「+N」の材料を添える（裁定 192）
        if (cleanPlateNo == null) fillPlateHistory(rows);
        return map;
    }

    /** 隠した（休眠の）顧客の総数。資料の状態の右端「隠した顧客 N 人」の入口に出す。他の絞り込みは掛けない（入口の先は全員の一覧） */
    private long hiddenCount() {
        LambdaQueryWrapper<Customer> w = new LambdaQueryWrapper<>();
        w.isNull(Customer::getMergedIntoCustomerId).isNotNull(Customer::getDormantAt);
        return customerMapper.selectCount(w);
    }

    /**
     * 4 項 × 各選択肢（有／欠、氏名は全名／姓だけ／不確定）の人数。{@code base} は他の絞り込みを掛けた新しい wrapper を毎回返すこと
     * （wrapper は使い回すと条件が積み重なる）。各項目は自身の条件だけ外して数える。
     */
    private Map<String, Map<String, Long>> statusCounts(
            java.util.function.Supplier<LambdaQueryWrapper<Customer>> base, CustomerDataStatusSql.Filter dataStatus) {
        Map<String, Map<String, Long>> counts = new java.util.LinkedHashMap<>();
        for (CustomerDataStatusSql.Field f : CustomerDataStatusSql.Field.values()) {
            Map<String, Long> pair = new java.util.LinkedHashMap<>();
            for (CustomerDataStatusSql.Choice c : f.choices()) {
                LambdaQueryWrapper<Customer> w = base.get();
                applyDataStatus(w, dataStatus.without(f));
                w.apply(c.sql());
                pair.put(c.countKey(), customerMapper.selectCount(w));
            }
            counts.put(f.key(), pair);
        }
        return counts;
    }

    /** 資料の状態 4 項の絞り込みを掛ける（式は {@link CustomerDataStatusSql} の 1 か所だけ） */
    private static void applyDataStatus(LambdaQueryWrapper<Customer> wrapper, CustomerDataStatusSql.Filter status) {
        for (CustomerDataStatusSql.Field f : CustomerDataStatusSql.Field.values()) {
            CustomerDataStatusSql.Choice want = status.get(f);
            if (want != null) wrapper.apply(want.sql());
        }
    }

    /**
     * 一覧の各行に資料の状態 4 項を載せる。絞り込みと同じ式を SELECT して読む
     * （Java で組み直すと絞り込みと印が食い違う）。
     */
    private void fillDataStatus(List<CustomerDTO> rows) {
        // 古い純単体テストは JDBC を渡さずに組み立てる（fillContactEvidence と同じ扱い）。印は出さないだけ
        if (rows == null || rows.isEmpty() || jdbcTemplate == null) return;
        List<Long> ids = rows.stream().map(CustomerDTO::getId).filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return;
        String marks = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        Map<Long, CustomerDTO.DataStatus> byId = new HashMap<>();
        jdbcTemplate.query("SELECT id, " + CustomerDataStatusSql.ID_IMAGE_COUNT + " AS id_images, "
                        + CustomerDataStatusSql.CORPORATE + " AS corporate, "
                        + CustomerDataStatusSql.NAME_FULL + " AS full_name, "
                        + CustomerDataStatusSql.NAME_IS_SURNAME_ONLY + " AS surname_only, "
                        + CustomerDataStatusSql.ADDRESS_HAS + " AS address_has, "
                        + CustomerDataStatusSql.PHONE_HAS + " AS phone_has "
                        + "FROM customers WHERE id IN (" + marks + ")",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> byId.put(rs.getLong("id"),
                        new CustomerDTO.DataStatus(
                                rs.getInt("id_images"),
                                rs.getBoolean("corporate") ? "CORPORATE"
                                        : rs.getBoolean("full_name") ? "FULL"
                                        : rs.getBoolean("surname_only") ? "SURNAME_ONLY" : "UNSURE",
                                rs.getBoolean("address_has"),
                                rs.getBoolean("phone_has"))),
                ids.toArray());
        rows.forEach(r -> r.setDataStatus(byId.get(r.getId())));
    }

    /**
     * 高級検索の述語ビルダー。直接ヒットの取得・旧識別子ヒットの絞り込み・重複判定が
     * <strong>同じ1つのビルダー</strong>を通ることで、述語のズレ（拼音・ふりがな・
     * 大文字小文字の扱い）が原理的に起きないようにしている。
     *
     * <p>引数はすべて {@link #emptyToNull} 済みであること。name / plateNo に null を
     * 渡せば「識別子条件を外した版」＝併用フィルタだけの述語になる。</p>
     */
    /**
     * 「見分けがつかない客」の定義。
     *
     * <p>同じ車号に他の人が居て、<b>かつ手がかりが 1 つも無い</b>客。
     * 開単で車号を打つと候補が並ぶが、名前しか出ないので誰だか分からず、
     * 大王は毎日その確認に時間を使っている（一日 60〜100 単・客 1 万人超）。</p>
     *
     * <p>手がかりとは <b>目の前のトラックを見て確かめられるもの</b> —
     * ナンバーの地名・分類番号・特徴メモ。金額や取引回数は画面に出ていても
     * 相手を見て確かめようがないので、ここでは手がかりに数えない。</p>
     *
     * <p>本番ミラー実測で <b>5,757 人</b>。多すぎて一覧を上から潰す類ではないので、
     * 画面は取引回数の多い順に並べる（＝実際に会う相手が上へ来る）。
     * 取引 11 回以上は 390 人で、そこまで埋まれば日常の困りごとはほぼ消える。</p>
     */
    private static final String HARD_TO_TELL_SQL =
            // 手がかりが 1 つも無い
            "COALESCE(plate_region,'') = '' AND COALESCE(region,'') = '' "
            + "AND COALESCE(plate_class,'') = '' AND COALESCE(features,'') = '' "
            // かつ、同じ車号に他の人が居る（1 人しか居ない車号は迷いようがない）
            + "AND plate_no IN (SELECT plate_no FROM customers "
            + "                 WHERE merged_into_customer_id IS NULL AND COALESCE(plate_no,'') <> '' "
            + "                 GROUP BY plate_no HAVING COUNT(*) > 1)";

    private LambdaQueryWrapper<Customer> advancedWrapper(String plateNo, String name, String region,
                                                         String plateClass, String plateKana,
                                                         LocalDateTime dateFrom, LocalDateTime dateTo,
                                                         Boolean isSalesPartner, Boolean hardToTell,
                                                         Boolean idDocumentCopied, Boolean addressMissing) {
        return advancedWrapper(plateNo, name, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, addressMissing, null);
    }

    private static final String HIRAGANA = "ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろゎわゐゑをんゔゕゖ";
    private static final String KATAKANA = "ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴヵヶ";
    /** 本人か担当者の電話が、数字だけにしたとき {0} と等しい（取引履歴の電話検索と同じ比べ方）。 */
    private static final String PHONE_DIGITS_SQL =
            "(regexp_replace(translate(COALESCE(phone,''),'０１２３４５６７８９','0123456789'),'[^0-9]','','g') = {0} "
            + "OR EXISTS (SELECT 1 FROM customer_contacts cc WHERE cc.customer_id = customers.id AND "
            + "regexp_replace(translate(COALESCE(cc.phone,''),'０１２３４５６７８９','0123456789'),'[^0-9]','','g') = {0}))";

    /**
     * 検索語が電話に見えるときだけ数字だけの形を返す。全角数字は半角にし、ハイフン・空白・括弧は捨てる。
     * それ以外の字が混じる・5 桁未満（4 桁までは画面が車号として送る）なら null。
     */
    static String searchPhoneDigits(String keyword) {
        if (keyword == null) return null;
        StringBuilder digits = new StringBuilder();
        for (char c : keyword.toCharArray()) {
            if (c >= '0' && c <= '9') digits.append(c);
            else if (c >= '０' && c <= '９') digits.append((char) ('0' + (c - '０')));
            else if ("-‐－ー―  ()（）".indexOf(c) < 0) return null;
        }
        return digits.length() >= 5 ? digits.toString() : null;
    }

    private LambdaQueryWrapper<Customer> advancedWrapper(String plateNo, String name, String region,
                                                         String plateClass, String plateKana,
                                                         LocalDateTime dateFrom, LocalDateTime dateTo,
                                                         Boolean isSalesPartner, Boolean hardToTell,
                                                         Boolean idDocumentCopied, Boolean addressMissing,
                                                         String defaultPaymentMethod) {
        return advancedWrapper(plateNo, name, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, addressMissing, defaultPaymentMethod,
                foldedNameHitIds(name));
    }

    /**
     * 名前とふりがなを取引履歴と同じ鍵で比べて当たった顧客（空白の位置・全半角・ひらカタ・異体字・法人の語は同じ人・裁定 189〔仮番〕）。
     * 鍵の計算は 1 万行で約 100ms かかるので 1 回の検索で 1 度だけ引き、一覧と人数（9 回）には id で渡す。
     */
    private List<Long> foldedNameHitIds(String name) {
        if (name == null) return List.of();
        Object[] tokens = NameSearchKey.likePatterns(name).toArray();
        if (tokens.length == 0) return List.of();
        LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
        wrapper.select(Customer::getId);
        wrapper.isNull(Customer::getMergedIntoCustomerId);
        wrapper.isNull(Customer::getDormantAt);
        wrapper.and(w -> w.apply(NameSearchKey.allMatchSql("name", tokens.length), tokens)
                .or().apply(NameSearchKey.allMatchSql("name_kana", tokens.length), tokens));
        return customerMapper.selectObjs(wrapper).stream().map(id -> ((Number) id).longValue()).toList();
    }

    private LambdaQueryWrapper<Customer> advancedWrapper(String plateNo, String name, String region,
                                                         String plateClass, String plateKana,
                                                         LocalDateTime dateFrom, LocalDateTime dateTo,
                                                         Boolean isSalesPartner, Boolean hardToTell,
                                                         Boolean idDocumentCopied, Boolean addressMissing,
                                                         String defaultPaymentMethod, List<Long> foldedNameIds) {
        LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
        wrapper.isNull(Customer::getMergedIntoCustomerId);
        wrapper.isNull(Customer::getDormantAt);   // 休眠档は既定の一覧／検索に出さない（V149）
        if (Boolean.TRUE.equals(addressMissing)) {
            wrapper.and(w -> w.isNull(Customer::getAddress).or().eq(Customer::getAddress, ""));
        }
        // 取引区分ビュー（F8-B2）。null = 絞らない（既存の全件挙動）
        if (isSalesPartner != null) wrapper.eq(Customer::getIsSalesPartner, isSalesPartner);
        if (defaultPaymentMethod != null) {
            wrapper.eq(Customer::getDefaultPaymentMethod, defaultPaymentMethod);
        }
        // 身分証写しの有無（V74）。真偽値の列は無いので「時刻列が入っているか」で絞る
        if (Boolean.TRUE.equals(idDocumentCopied)) {
            wrapper.isNotNull(Customer::getIdDocumentCopiedAt);
        } else if (Boolean.FALSE.equals(idDocumentCopied)) {
            wrapper.isNull(Customer::getIdDocumentCopiedAt);
        }
        if (plateNo != null) {
            // 🔴 档案の車号でなくても、その車号で伝票を切ったことがある客は出す（大王 2026-11-04・裁定 188〔仮番〕・開単の 187 と同じ）。
            //    作廃・テストは数えない。0 号（徒歩）は「来た車」ではないので档案の一致だけ
            if ("0".equals(plateNo)) {
                wrapper.eq(Customer::getPlateNo, plateNo);
            } else {
                wrapper.and(w -> w.eq(Customer::getPlateNo, plateNo).or().apply(
                        "id IN (SELECT s.customer_id FROM slips s WHERE s.plate_no = {0} AND s.customer_id IS NOT NULL "
                                + "AND COALESCE(s.status,'SAVED') != 'VOID' AND "
                                + com.scrapmetalrecycling.util.SlipTestScope.NOT_TEST_S + ")", plateNo));
            }
        }
        if (name != null) {
            // 一覧の検索欄 1 つ（裁定 170〔仮番〕③）: 氏名・ふりがな（ひらがな／カタカナを区別しない）・登録番号・電話。
            // 誕生日・証件番号では探さない
            String phoneDigits = searchPhoneDigits(name);
            wrapper.and(w -> {
                w.apply("UPPER(name) LIKE UPPER({0})", "%" + name + "%")
                        .or().apply("LOWER(pinyin) LIKE LOWER({0})", "%" + name + "%")
                        .or().apply("LOWER(pinyin_initial) LIKE LOWER({0})", "%" + name + "%")
                        // 列もカタカナへ寄せる: 自動のふりがな（FuriganaUtil.toReliableHiragana）はひらがなで入っている
                        .or().apply("UPPER(translate(name_kana, '" + HIRAGANA + "', '" + KATAKANA + "'))"
                                + " LIKE UPPER(CONCAT('%', translate({0}, '" + HIRAGANA + "', '" + KATAKANA + "'), '%'))", name)
                        .or().apply("UPPER(invoice_registration) LIKE UPPER({0})", "%" + name + "%");
                if (!foldedNameIds.isEmpty()) {
                    w.or().in(Customer::getId, foldedNameIds);
                }
                if (phoneDigits != null) {
                    w.or().apply(PHONE_DIGITS_SQL, phoneDigits);
                }
            });
        }
        if (region != null) wrapper.eq(Customer::getRegion, region);
        if (plateClass != null) wrapper.eq(Customer::getPlateClass, plateClass);
        if (plateKana != null) wrapper.eq(Customer::getPlateKana, plateKana);
        if (dateFrom != null) wrapper.ge(Customer::getLastTransactionAt, dateFrom);
        if (dateTo != null) wrapper.lt(Customer::getLastTransactionAt, dateTo);
        if (Boolean.TRUE.equals(hardToTell)) wrapper.apply(HARD_TO_TELL_SQL);
        return wrapper;
    }

    /** 与えたIDのうち「識別子以外のフィルタ」を満たすものだけ残す（条件が無ければ素通し） */
    private List<Long> retainMatchingNonIdentity(List<Long> ids, String region, String plateClass,
                                                 String plateKana, LocalDateTime dateFrom,
                                                 LocalDateTime dateTo, Boolean isSalesPartner,
                                                 Boolean hardToTell, Boolean idDocumentCopied) {
        return retainMatchingNonIdentity(ids, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, null);
    }

    private List<Long> retainMatchingNonIdentity(List<Long> ids, String region, String plateClass,
                                                 String plateKana, LocalDateTime dateFrom,
                                                 LocalDateTime dateTo, Boolean isSalesPartner,
                                                 Boolean hardToTell, Boolean idDocumentCopied,
                                                 Boolean addressMissing) {
        return retainMatchingNonIdentity(ids, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, addressMissing, null);
    }

    private List<Long> retainMatchingNonIdentity(List<Long> ids, String region, String plateClass,
                                                 String plateKana, LocalDateTime dateFrom,
                                                 LocalDateTime dateTo, Boolean isSalesPartner,
                                                 Boolean hardToTell, Boolean idDocumentCopied,
                                                 Boolean addressMissing, String defaultPaymentMethod) {
        if (ids == null || ids.isEmpty()) return List.of();
        if (region == null && plateClass == null && plateKana == null
                && dateFrom == null && dateTo == null && isSalesPartner == null
                && idDocumentCopied == null
                && defaultPaymentMethod == null
                && !Boolean.TRUE.equals(addressMissing)
                && !Boolean.TRUE.equals(hardToTell)) {
            return ids;
        }
        return matchingAdvanced(ids, null, null, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, addressMissing, defaultPaymentMethod);
    }

    /** 与えたIDのうち高級検索の述語に一致するものを返す（直接ヒット判定・フィルタ判定の共通実装） */
    private List<Long> matchingAdvanced(List<Long> ids, String plateNo, String name, String region,
                                        String plateClass, String plateKana,
                                        LocalDateTime dateFrom, LocalDateTime dateTo,
                                        Boolean isSalesPartner, Boolean hardToTell,
                                        Boolean idDocumentCopied, Boolean addressMissing) {
        return matchingAdvanced(ids, plateNo, name, region, plateClass, plateKana, dateFrom, dateTo,
                isSalesPartner, hardToTell, idDocumentCopied, addressMissing, null);
    }

    private List<Long> matchingAdvanced(List<Long> ids, String plateNo, String name, String region,
                                        String plateClass, String plateKana,
                                        LocalDateTime dateFrom, LocalDateTime dateTo,
                                        Boolean isSalesPartner, Boolean hardToTell,
                                        Boolean idDocumentCopied, Boolean addressMissing,
                                        String defaultPaymentMethod) {
        if (ids == null || ids.isEmpty()) return List.of();
        LambdaQueryWrapper<Customer> wrapper =
                advancedWrapper(plateNo, name, region, plateClass, plateKana, dateFrom, dateTo,
                        isSalesPartner, hardToTell, idDocumentCopied, addressMissing,
                        defaultPaymentMethod);
        wrapper.in(Customer::getId, ids);
        return customerMapper.selectList(wrapper).stream()
                .map(Customer::getId)
                .collect(Collectors.toList());
    }

    private String normalizePaymentMethodFilter(String value) {
        String clean = emptyToNull(value);
        if (clean == null) return null;
        clean = clean.toUpperCase(Locale.ROOT);
        if (!Set.of("CASH", "MONTHLY", "TRANSFER").contains(clean)) {
            throw new IllegalArgumentException("defaultPaymentMethod は CASH、MONTHLY、TRANSFER のいずれかです");
        }
        return clean;
    }

    private void applySortOrder(LambdaQueryWrapper<Customer> wrapper, String sortBy, String sortDir) {
        // SQL へ入れる列名・方向は以下の定数だけ。未知キーは従来どおり最終取引日へ戻す。
        String column = switch (sortBy == null ? "" : sortBy) {
            case "plateNo" -> "plate_no";
            case "name" -> "name";
            case "region" -> "region";
            case "invoiceRegistration" -> "invoice_registration";
            case "createdAt" -> "created_at";
            case "lastTransactionAt" -> "last_transaction_at";
            case "totalTransactions" -> "total_transactions";
            case "totalAmount" -> "total_amount";
            case "features" -> "features";
            default -> "last_transaction_at";
        };
        String direction = sortDir == null
                ? (Set.of("plate_no", "name", "region", "invoice_registration", "features").contains(column)
                    ? "ASC" : "DESC")
                : switch (sortDir.trim().toLowerCase(Locale.ROOT)) {
                    case "asc" -> "ASC";
                    case "desc" -> "DESC";
                    default -> throw new IllegalArgumentException("sortDir は asc または desc で指定してください");
                };
        String order;
        if (column.equals("plate_no")) {
            // 2 と 0002 は同じ数、10 はその後。VARCHAR(20) を無精度 numeric へ変換し整数溢れを防ぐ。
            // 数字以外の旧車号は別の文字列群で並べ、NULL はどちらの方向でも最後にする。
            order = "CASE WHEN plate_no ~ '^[0-9]+$' THEN plate_no::numeric END " + direction + " NULLS LAST, "
                    + "CASE WHEN plate_no !~ '^[0-9]+$' THEN plate_no END " + direction + " NULLS LAST";
        } else {
            order = column + " " + direction + " NULLS LAST";
            if (column.equals("total_transactions")) {
                // 取引回数が同じなら最近来た顧客を優先する既存の順序も残す。
                order += ", last_transaction_at DESC NULLS LAST";
            }
        }
        wrapper.last("ORDER BY " + order + ", id DESC");
    }

    private Map<String, Object> toPageResult(IPage<Customer> result) {
        Map<String, Object> map = new HashMap<>();
        map.put("total", result.getTotal());
        map.put("page", result.getCurrent());
        map.put("size", result.getSize());
        map.put("totalPages", result.getPages());
        map.put("list", result.getRecords().stream().map(this::toDTO).collect(Collectors.toList()));
        return map;
    }

    @Transactional(readOnly = true)
    public CustomerDTO getById(Long id) {
        Customer customer = customerMapper.selectById(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);
        CustomerDTO result = toDTO(customer);
        fillContactEvidence(List.of(result));
        return result;
    }

    /**
     * この客が来た車（伝票の車＋档案の車）を<b>来た回数の多い順</b>に（C・顔で探した候補カードの「車を選んで開く」・大王 2026-11-18）。
     * 読めなければ空（候補カードは車なしで出る＝止めない）。
     */
    @Transactional(readOnly = true)
    public List<PlateHistoryEntry> platesByUseCount(Long id) {
        Customer customer = customerMapper.selectById(id);
        if (customer == null) return List.of();
        CustomerDTO dto = toDTO(customer);
        fillPlateHistory(List.of(dto));
        List<PlateHistoryEntry> cars = dto.getPlateHistory() == null ? new ArrayList<>() : new ArrayList<>(dto.getPlateHistory());
        cars.sort(java.util.Comparator.comparingInt(PlateHistoryEntry::getUseCount).reversed()
                .thenComparing(PlateHistoryEntry::getLastUsedAt, java.util.Comparator.nullsLast(java.util.Comparator.reverseOrder())));
        return cars;
    }

    /** 登録番号で探す候補の上限（同じ番号が何十件もある日に画面と DB を重くしない） */
    private static final int REGISTRATION_LOOKUP_MAX = 20;

    /**
     * 🔴 同じ登録番号の既存客を探す（BOARD #98 ⑤・大王 2026-09-26「同じ登録番号の Cools が 11 条」）。
     *
     * <p>新しい会社を作る<b>前</b>に開単頁が呼ぶ。探すだけ —— 合併・削除・自動の差し替えはしない。
     * 使うか、それでも新しく作るかは操作員が選ぶ（指揮官の境界 2026-10-04）。</p>
     *
     * <ul>
     *   <li>番号は既存の {@link InvoiceRegistrationNormalizer} で正規化する（全角・小文字・ハイフンを吸収）。
     *       空・形の違う番号は<b>何も探さない</b>（全件を返さない・例外にもしない）</li>
     *   <li>合併済み（{@code merged_into_customer_id}）とテストの客は返さない</li>
     *   <li>同じ登録番号＝同じ会社であって、<b>同じ車号ではない</b>。客ごとの車号はそのまま返し、
     *       今回の車号を保つのは呼び出し側（{@code currentVisitVehicle}）</li>
     *   <li>{@value #REGISTRATION_LOOKUP_MAX} 件まで</li>
     * </ul>
     */
    public List<CustomerDTO> findByInvoiceRegistration(String registration) {
        String normalized;
        try {
            normalized = InvoiceRegistrationNormalizer.normalizeForStorage(registration);
        } catch (IllegalArgumentException malformed) {
            return List.of();
        }
        if (normalized == null || normalized.isEmpty()) return List.of();
        List<CustomerDTO> found = customerMapper.selectList(new LambdaQueryWrapper<Customer>()
                        .eq(Customer::getInvoiceRegistration, normalized)
                        .isNull(Customer::getMergedIntoCustomerId)
                        .and(w -> w.isNull(Customer::getIsTest).or().eq(Customer::getIsTest, false))
                        .orderByAsc(Customer::getId)
                        .last("LIMIT " + REGISTRATION_LOOKUP_MAX))
                .stream().map(this::toDTO).collect(Collectors.toCollection(ArrayList::new));
        fillLastVisit(found);
        fillHasMonthlyHistory(found);   // 重複弾窓の「使う」から選んでも付款方式の既定値が履歴で決まるように（Q-20261008-18 A の P2）
        return found;
    }

    /**
     * 開単の同名確認（裁定 227〔仮番〕）。同じ名前（{@link SameNameKey}）の<b>売り先と法人だけ</b>を、
     * 最近来た順に {@value #REGISTRATION_LOOKUP_MAX} 件まで返す。探すだけで、選ぶのは操作員。
     */
    public List<CustomerDTO> findSameName(String name) {
        String key = SameNameKey.of(name);
        if (key.isEmpty()) return List.of();
        List<CustomerDTO> found = customerMapper.findBySameNameKey(key).stream().map(this::toDTO)
                .collect(Collectors.toCollection(ArrayList::new));
        fillHasSales(found);
        fillDataStatus(found);
        List<CustomerDTO> asked = found.stream()
                .filter(c -> Boolean.TRUE.equals(c.getIsSalesPartner()) || Boolean.TRUE.equals(c.getHasSales())
                        || (c.getDataStatus() != null && "CORPORATE".equals(c.getDataStatus().name())))
                .limit(REGISTRATION_LOOKUP_MAX)
                .collect(Collectors.toCollection(ArrayList::new));
        fillLastVisit(asked);
        fillHasMonthlyHistory(asked);   // 選んだときの付款方式の既定を登録番号の窓と同じにする
        return asked;
    }

    /**
     * 登録番号の候補に「全期間の最終来店日時」（{@code public ∪ archive}）を足す（大王 2026-10-06「最終取引・伝票件数を候補カードに」）。
     *
     * <p>{@code customers.last_transaction_at} は 9/1 リセット以降だけなので、退避前に最後に来た客が「取引なし」に見える。
     * 件数は {@code totalTransactions}（V79 から public＋退避基線）をそのまま使い、日付だけをここで補う。
     * <b>並べ替えない</b>（候補は id 順のまま・先頭を選ばない）／{@code customers} の列へ書き戻さない（9/1 の裁定を動かさない）。</p>
     */
    private void fillLastVisit(List<CustomerDTO> candidates) {
        List<Long> ids = candidates.stream().map(CustomerDTO::getId).filter(java.util.Objects::nonNull)
                .distinct().collect(Collectors.toList());
        if (ids.isEmpty()) return;
        Map<Long, CustomerHistoryMapper.Prior> priors = customerHistoryMapper.priors(ids);
        for (CustomerDTO c : candidates) {
            CustomerHistoryMapper.Prior prior = c.getId() == null ? null : priors.get(c.getId());
            if (prior != null) c.setLastVisitAt(prior.lastVisitAt());
        }
    }

    public CustomerDTO create(CustomerDTO dto) {
        validatePaymentConfig(dto);
        // toEntity は bulkImport とも共有するため、そちらを壊さないよう触らず、
        // 正規化済みの値をここで上書きする（bulkImport 側は別途寛容な扱いをする）。
        String registration = InvoiceRegistrationNormalizer.normalizeForStorage(dto.getInvoiceRegistration());
        InvoiceRegistrationNormalizer.requireCheckDigit(registration);
        Customer customer = toEntity(dto);
        customer.setInvoiceRegistration(registration);
        applyInvoiceRegistrationVerification(customer, dto, registration);
        customer.setTradeName(tradeNameOrNull(dto.getTradeName()));
        if (registration != null) customer.setInvoiceRegistrationEnteredAt(LocalDateTime.now());
        customer.setCreatedAt(LocalDateTime.now());
        customer.setUpdatedAt(LocalDateTime.now());
        fillPinyin(customer);
        fillNameKana(customer);
        // 休眠档（V149）は候補に出ないので、同じ車牌五項＋名前で登録しようとしたら<b>新規作成せず休眠を解いて使い回す</b>
        // （索引の衝突で「既に登録されています」にしない）。休眠の客は同じ人が戻ってきたと見なす
        Customer dormantTwin = findDormantTwin(customer);
        if (dormantTwin != null) {
            wakeDormant(dormantTwin.getId(), "REGISTER");
            return toDTO(customerMapper.selectById(dormantTwin.getId()));
        }
        try {
            customerMapper.insert(customer);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            // 同一人物を新しい顧客として増やそうとした場合は、DB の索引名を隠したまま
            // 409 にする。伝票入力側はこの応答を受けて既存候補を選び直せる。
            throw new IllegalStateException(
                    "同じ車番・名前のお客様が既に登録されています。"
                            + "候補から既存のお客様を選ぶか、地域・分類番号・かなを指定して区別してください。");
        }
        return toDTO(customer);
    }

    /** 屋号の保存値（前後の空白を落とし、空は null・100 字まで） */
    static String tradeNameOrNull(String raw) {
        if (raw == null) return null;
        String v = raw.strip();
        if (v.isEmpty()) return null;
        if (v.length() > 100) throw new IllegalArgumentException("屋号は 100 文字以内で入力してください");
        return v;
    }

    /** 同じ車牌五項＋名前（唯一索引の鍵）の現役の休眠档。無ければ null */
    private Customer findDormantTwin(Customer c) {
        if (c.getName() == null || c.getName().isBlank()) return null;
        return customerMapper.findByPlateKey(c.getPlateRegion(), c.getPlateClass(), c.getPlateKana(), c.getPlateNo(), c.getName(), -1L)
                .stream().filter(x -> x.getMergedIntoCustomerId() == null && x.getDormantAt() != null).findFirst().orElse(null);
    }

    /** 休眠を解く（登録で同じ鍵に当たったとき）。DB のトリガーと同じ事件を残す */
    private void wakeDormant(Long id, String source) {
        int n = jdbcTemplate.update("UPDATE customers SET dormant_at = NULL, dormant_batch_id = NULL WHERE id = ? AND dormant_at IS NOT NULL", id);
        if (n > 0) {
            jdbcTemplate.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) VALUES (?, 'DORMANT_WAKE', ?, 'system', now())",
                    id, "{\"source\":\"" + source + "\"}");
        }
    }

    public CustomerDTO update(Long id, CustomerDTO dto) {
        return update(id, dto, null);
    }

    /**
     * @param changedBy 操作者名（JWT の {@code operatorName}）。改名・換車の留痕（{@link #recordIdentityChange}）に
     *                  「誰が」として残す。不明なら {@code null}（留痕自体は行う）
     */
    public CustomerDTO update(Long id, CustomerDTO dto, String changedBy) {
        validatePaymentConfig(dto);
        // DB を1行も読み書きする前に検証する — 不正な登録番号なら selectById すら呼ばない。
        String registration = InvoiceRegistrationNormalizer.normalizeForStorage(dto.getInvoiceRegistration());
        String tradeName = tradeNameOrNull(dto.getTradeName());   // 長すぎる屋号は DB に触る前に断る
        Customer customer = customerMapper.selectById(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);
        IdentityBefore before = IdentityBefore.of(customer);   // 留痕の比較元（書き換える前に控える）
        boolean registrationChanged = registration != null
                && !Objects.equals(registration, customer.getInvoiceRegistration());
        // 検査用数字は<b>変えた番号だけ</b>見る（既に入っている番号のまま保存し直すのは止めない —— 営業を挡めない）
        if (registrationChanged) InvoiceRegistrationNormalizer.requireCheckDigit(registration);
        boolean invoiceVerificationUpdate = Boolean.TRUE.equals(dto.getInvoiceRegistrationVerificationUpdate());

        if (dto.getRegion() != null) customer.setRegion(dto.getRegion());
        if (dto.getPlateNo() != null) customer.setPlateNo(dto.getPlateNo());
        if (dto.getPlateRegion() != null) customer.setPlateRegion(dto.getPlateRegion());
        if (dto.getPlateClass() != null) customer.setPlateClass(dto.getPlateClass());
        if (dto.getPlateKana() != null) customer.setPlateKana(dto.getPlateKana());
        boolean kanaRegenerated = false;
        if (dto.getName() != null) {
            customer.setName(dto.getName());
            fillPinyin(customer);
            // 名前変更時: nameKana が明示指定されていなければ自動再生成
            // ⚠️ 空文字も「指定なし」として扱う。前端は未入力を null ではなく
            //    空文字で送ってくるため（CustomerManagement.tsx の nameKana || ''）、
            //    null だけを見ていると再生成されないまま下の行で "" が焼き付き、
            //    <b>備考だけ直して保存しただけでも既存のふりがなが消えていた</b>。
            if (isBlank(dto.getNameKana())) {
                customer.setNameKana(null); // clear old kana to trigger regeneration
                fillNameKana(customer);
                // 再生成を試みた事実を覚えておく。番人が弾いて null のままなら、
                // 下で UpdateWrapper を使って**明示的に NULL を書き込む**必要がある
                kanaRegenerated = true;
            }
        }
        // 明示的に読みが送られてきたときだけ上書きする（空文字は「指定なし」）
        if (!isBlank(dto.getNameKana())) customer.setNameKana(dto.getNameKana());
        if (dto.getFeatures() != null) customer.setFeatures(dto.getFeatures());
        if (dto.getTags() != null) customer.setTags(dto.getTags());
        if (dto.getPaymentTerms() != null) customer.setPaymentTerms(dto.getPaymentTerms());
        if (dto.getCreditLimit() != null) customer.setCreditLimit(dto.getCreditLimit());
        if (dto.getCreditRating() != null) customer.setCreditRating(dto.getCreditRating());
        if (registration != null) customer.setInvoiceRegistration(registration);
        if (registrationChanged) {
            // 誰がいつ番号を登録したか（V192〔仮番〕・番号が変わったときだけ）
            customer.setInvoiceRegistrationEnteredAt(LocalDateTime.now());
            customer.setInvoiceRegistrationEnteredBy(changedBy);
        }
        if (invoiceVerificationUpdate || registrationChanged) {
            applyInvoiceRegistrationVerification(customer, dto,
                    registration != null ? registration : customer.getInvoiceRegistration());
        }
        if (dto.getQualityRequirements() != null) customer.setQualityRequirements(dto.getQualityRequirements());
        // 取引区分（V19/M1）: 明示的に true/false が来たときだけ書き込む。
        // 未指定（null）では触らない — 車牌 inline 編集や特徴の autosave のように
        // この項目を知らない部分更新が、売り先フラグを黙って落とすのを防ぐ。
        // クリアは null ではなく false で表現されるため、支払条件3項目のような
        // 意図フラグ（paymentTermsUpdate）は不要。
        if (dto.getIsSalesPartner() != null) customer.setIsSalesPartner(dto.getIsSalesPartner());
        // V7契約（Fix1改訂）: 支払条件3項目は paymentTermsUpdate=true のときのみ書き込む。
        // その場合は「明示null=クリア」セマンティクス（編集モーダルは常に3項目+フラグを送信）。
        // フラグなしの部分更新（features単独更新・車牌inline編集等）では3項目に一切触れない。
        boolean paymentTermsUpdate = Boolean.TRUE.equals(dto.getPaymentTermsUpdate());
        if (paymentTermsUpdate) {
            customer.setDefaultPaymentMethod(dto.getDefaultPaymentMethod());
            customer.setClosingDay(dto.getClosingDay());
            customer.setPaymentDay(dto.getPaymentDay());
        }
        // V26/F8: 販売条件3項目も同じ意図フラグ方式（明示null=クリア）。
        // salesTaxRate は V25 で列だけ増え Service が map しておらず永遠に NULL だった —
        // ここで販売条件グループとして書き込み線を通す。
        boolean salesTermsUpdate = Boolean.TRUE.equals(dto.getSalesTermsUpdate());
        if (salesTermsUpdate) {
            customer.setSalesClosingDay(dto.getSalesClosingDay());
            customer.setSalesPaymentDay(dto.getSalesPaymentDay());
            customer.setSalesTaxRate(dto.getSalesTaxRate());
        }
        // V74: 住所・生年月日も同じ意図フラグ方式（明示null=クリア）。
        // ⚠️ 身分証写しの 3 列（idDocumentCopiedAt / By / Type）はここに<b>一切現れない</b>。
        // 伝票画面は選んだ顧客を丸ごと持ち回って PUT へ返すので、ここで DTO から
        // 書けるようにすると「顧客を選び直しただけで写しの標記が巻き戻る」。
        // 標記を動かすのは CustomerIdDocumentService（mark / upload / scan）だけ。
        boolean profileFieldsUpdate = Boolean.TRUE.equals(dto.getProfileFieldsUpdate());
        if (profileFieldsUpdate) {
            customer.setAddress(dto.getAddress());
            customer.setBirthDate(dto.getBirthDate());
            customer.setPostalCode(dto.getPostalCode());
            customer.setPhone(dto.getPhone());
            customer.setIdDocumentNo(dto.getIdDocumentNo());
        }
        // V77: 顧客区分は<b>独自の意図フラグ</b>で書く。
        // profileFieldsUpdate へ相乗りさせると、読み取り結果の反映（住所・生年月日・証件番号の 3 項目を
        // そのフラグ付きで送る）のたびに顧客区分が黙って消える。
        boolean customerKindUpdate = Boolean.TRUE.equals(dto.getCustomerKindUpdate());
        if (customerKindUpdate) {
            customer.setCustomerKind(normalizeCustomerKind(dto.getCustomerKind()));
        }
        customer.setUpdatedAt(LocalDateTime.now());

        if (invoiceVerificationUpdate || registrationChanged) {
            // UNVERIFIED へ戻すと verified_at は NULL になる。updateById は NULL 列を
            // SET 句から落とすため、先に3列を一貫した状態へ書く。後に回すと
            // updateById が「UNVERIFIED + 旧 verified_at」を一瞬作り、DB の CHECK で落ちる。
            customerMapper.update(null,
                    new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                            .eq("id", id)
                            .set("invoice_registration_status", customer.getInvoiceRegistrationStatus())
                            .set("invoice_registration_verified_at", customer.getInvoiceRegistrationVerifiedAt())
                            .set("invoice_registration_verification_source",
                                    customer.getInvoiceRegistrationVerificationSource()));
        }

        // 改名・換車・車牌詳細の変更は唯一索引の鍵を動かす — 書く前に相手を探す（Q3）
        boolean keyTouched = (dto.getName() != null && !Objects.equals(before.name(), customer.getName()))
                || (dto.getPlateNo() != null && !Objects.equals(before.plateNo(), customer.getPlateNo()))
                || (dto.getPlateRegion() != null && !Objects.equals(before.plateRegion(), customer.getPlateRegion()))
                || (dto.getPlateClass() != null && !Objects.equals(before.plateClass(), customer.getPlateClass()))
                || (dto.getPlateKana() != null && !Objects.equals(before.plateKana(), customer.getPlateKana()));
        if (keyTouched) {
            assertPlateKeyFree(id, customer.getPlateRegion(), customer.getPlateClass(), customer.getPlateKana(),
                    customer.getPlateNo(), customer.getName());
        }

        try {
            customerMapper.updateById(customer);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            // uk_customer_plate_full は (地名, 分類番号, かな, 車号, 名前) の一意索引。
            // ナンバーの一部を空にすると鍵が短くなり、同名・同車号でナンバーが空の
            // 既存行と衝突しうる（本番ミラーで該当 4 組）。
            // 素通しすると 500「サーバーエラーが発生しました」になり、
            // 何が起きたのか画面から一切分からない。409 + 人が読める文へ翻訳する。
            throw new IllegalStateException(
                    "同じ名前・車号のお客様が既に登録されています。"
                            + "ナンバーを空にすると区別が付かなくなるため保存できません。"
                            + "重複しているお客様は顧客統合で1件にまとめてください。");
        }
        recordIdentityChange(customer, before, dto, changedBy);

        if (dto.getTradeName() != null) {
            // 屋号（V192〔仮番〕）: 送られてきたら空も含めて書く（空＝屋号を外す）。null は「知らない」で触らない
            customerMapper.update(null,
                    new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                            .eq("id", id)
                            .set("trade_name", tradeName));
            customer.setTradeName(tradeName);
        }

        if (kanaRegenerated && customer.getNameKana() == null) {
            // ⚠️ 番人が「この読みは信用できない」と判断した場合、ここへ来る。
            // updateById は null 列を SET 句から落とすので、**古い誤読が残ってしまう**
            // （中国語字形の顧客50件が「渡边→わたり」を抱えたままだったのが実例）。
            // 支払条件と同じく UpdateWrapper で明示的に NULL を書く。
            // 空欄は正直だが、誤読は正しい読みのふりをして検索索引にも乗る。
            customerMapper.update(null,
                    new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                            .eq("id", id)
                            .set("name_kana", null));
        }

        if (paymentTermsUpdate) {
            // MyBatis Plus updateById は null フィールドを SET 句からスキップするため、
            // 支払方法3列は UpdateWrapper で常に書き込む（null → NULL クリアを保証）
            customerMapper.update(null,
                    new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                            .eq("id", id)
                            .set("default_payment_method", customer.getDefaultPaymentMethod())
                            .set("closing_day", customer.getClosingDay())
                            .set("payment_day", customer.getPaymentDay()));
        }
        if (salesTermsUpdate) {
            customerMapper.update(null,
                    new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                            .eq("id", id)
                            .set("sales_closing_day", customer.getSalesClosingDay())
                            .set("sales_payment_day", customer.getSalesPaymentDay())
                            .set("sales_tax_rate", customer.getSalesTaxRate()));
        }
        if (profileFieldsUpdate) {
            // updateById は null を SET 句から落とすので「住所を消す」が効かない
            //（写真の最後の 1 枚が消せなかったのと同じ形）。UpdateWrapper で列を明示する。
            customerMapper.update(null,
                    new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                            .eq("id", id)
                            .set("address", customer.getAddress())
                            .set("birth_date", customer.getBirthDate())
                            .set("id_document_no", customer.getIdDocumentNo())
                            // V111（便6 E-3）。⚠️ ここへ足したら DTO→entity の写しも足すこと ——
                            //    片方だけだと「画面では直ったのに保存で消える」形になる
                            .set("postal_code", customer.getPostalCode())
                            .set("phone", customer.getPhone()));
        }
        if (customerKindUpdate) {
            // 「推定に戻す」= NULL を書く操作。updateById では表現できないので同じく UpdateWrapper。
            customerMapper.update(null,
                    new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                            .eq("id", id)
                            .set("customer_kind", customer.getCustomerKind()));
        }
        return toDTO(customer);
    }

    /**
     * 顧客の旧識別子一覧（新しい順）。統合由来（{@code kind=MERGE}）と本人の改名・換車
     * （{@code kind=CHANGE}）を種別で言い分け、CHANGE には {@code customer_events} から「誰が」を付ける。
     * 取引履歴の「⚠️ 車号 12 → 15（2026-09-16 変更）」の材料。閲覧は監査を書かない（REQ 21-4）。
     */
    @Transactional(readOnly = true)
    public List<CustomerFormerIdentityDTO> listFormerIdentities(Long customerId) {
        if (customerMapper.selectById(customerId) == null) {
            throw new ResourceNotFoundException("客户未找到: " + customerId);
        }
        List<CustomerFormerIdentity> rows = formerIdentityMapper.findByCustomerId(customerId);
        if (rows == null || rows.isEmpty()) return List.of();

        java.util.Map<Long, String> actorByFormerId = new java.util.HashMap<>();
        List<java.util.Map<String, Object>> events = jdbcTemplate.queryForList(
                "SELECT event_content, operator_name FROM customer_events "
                        + "WHERE customer_id = ? AND event_type = 'IDENTITY_CHANGE' ORDER BY id",
                customerId);
        for (java.util.Map<String, Object> event : events) {
            Long formerId = parseFormerIdentityId(String.valueOf(event.get("event_content")));
            Object operator = event.get("operator_name");
            if (formerId != null && operator != null) actorByFormerId.putIfAbsent(formerId, operator.toString());
        }
        return rows.stream().map(r -> CustomerFormerIdentityDTO.builder()
                        .id(r.getId())
                        .formerName(r.getFormerName())
                        .formerPlateNo(r.getFormerPlateNo())
                        .formerRegion(r.getFormerRegion())
                        .changedAt(r.getCreatedAt())
                        .kind(customerId.equals(r.getSourceCustomerId()) ? "CHANGE" : "MERGE")
                        .sourceCustomerId(r.getSourceCustomerId())
                        .changedBy(actorByFormerId.get(r.getId()))
                        .build())
                .collect(Collectors.toList());
    }

    private static final java.util.regex.Pattern FORMER_IDENTITY_ID_IN_EVENT =
            java.util.regex.Pattern.compile("\"formerIdentityId\"\\s*:\\s*(\\d+)");

    private static Long parseFormerIdentityId(String eventContent) {
        if (eventContent == null) return null;
        java.util.regex.Matcher m = FORMER_IDENTITY_ID_IN_EVENT.matcher(eventContent);
        return m.find() ? Long.valueOf(m.group(1)) : null;
    }

    // ========== 改名・換車の留痕（大王裁定 2026-09-16 Q4／REQ Q5・43-3・66-2） ==========

    /** {@link #update} が書き換える前の識別子。留痕の比較元 */
    private record IdentityBefore(String name, String plateNo, String region,
                                  String plateRegion, String plateClass, String plateKana) {
        static IdentityBefore of(Customer c) {
            return new IdentityBefore(c.getName(), c.getPlateNo(), c.getRegion(),
                    c.getPlateRegion(), c.getPlateClass(), c.getPlateKana());
        }
    }

    /**
     * 10 分以内の続けざまの訂正は旧識別子 1 行にまとめる。取引履歴の「この客の今」は顧客名を
     * 打鍵ごと（800ms 防抖）保存するので、まとめないと「鈴」「鈴木」…が全部旧名として積まる。
     * 主档の現値が最終値なので、失うのは 10 分以内の中間値だけ。
     */
    private static final java.time.Duration IDENTITY_CHANGE_COALESCE = java.time.Duration.ofMinutes(10);

    /**
     * 名前・4 桁車号が<b>本当に</b>変わったときだけ旧値を {@code customer_former_identities} へ
     * （統合と同じ表 — 紫標「旧: ○○」・旧値検索・VBA 第四段の反査がそのまま効く）、
     * 「誰が・何時」を {@code customer_events} へ残す。
     *
     * <ul>
     *   <li>改名の判定は {@link JapaneseNameNormalizer#identityKey}（記号の全半角・空白・登録番号の
     *       かたまりは無視）。画面が番号を外すために送る name を改名と数えない</li>
     *   <li>空→有値は書かない（遡れる旧身分が無い）。有→空（車号を消す）は書く（旧号で人が引ける）</li>
     *   <li>地名・分類番号・かなの変更は換車ではない（Q8）— 旧識別子は書かず事件だけ残す。
     *       今日この 3 列で人を探す経路は無い</li>
     *   <li>{@code source_customer_id = 本人} が「本人の訂正」の印。統合行は source ≠ 本人</li>
     *   <li>事件の本文は<b>字段名だけ</b>（名前・車号そのものは書かない）</li>
     *   <li>{@code created_at} は応用側で書く — DB DEFAULT は UTC で 9 時間ずれる</li>
     * </ul>
     */
    private void recordIdentityChange(Customer after, IdentityBefore before, CustomerDTO dto, String changedBy) {
        recordIdentityChange(after, before, dto, changedBy, true);
    }

    /** @param coalesce false なら 10 分以内の続けざまの訂正でも旧名を必ず 1 行残す（客户资料弹窗＝人が押した保存） */
    private void recordIdentityChange(Customer after, IdentityBefore before, CustomerDTO dto, String changedBy, boolean coalesce) {
        List<String> identityFields = new ArrayList<>();
        boolean nameChanged = dto.getName() != null && !JapaneseNameNormalizer.identityKey(before.name())
                .equals(JapaneseNameNormalizer.identityKey(after.getName()));
        boolean plateChanged = dto.getPlateNo() != null
                && !cleanPlateValue(before.plateNo()).equals(cleanPlateValue(after.getPlateNo()));
        if (nameChanged) identityFields.add("name");
        if (plateChanged) identityFields.add("plateNo");

        List<String> detailFields = new ArrayList<>();
        if (dto.getPlateRegion() != null
                && !cleanPlateValue(before.plateRegion()).equals(cleanPlateValue(after.getPlateRegion()))) {
            detailFields.add("plateRegion");
        }
        if (dto.getPlateClass() != null
                && !cleanPlateValue(before.plateClass()).equals(cleanPlateValue(after.getPlateClass()))) {
            detailFields.add("plateClass");
        }
        if (dto.getPlateKana() != null
                && !cleanPlateValue(before.plateKana()).equals(cleanPlateValue(after.getPlateKana()))) {
            detailFields.add("plateKana");
        }

        if (!identityFields.isEmpty()) {
            Long formerIdentityId = null;
            boolean hadIdentity = (nameChanged && !isBlank(before.name()))
                    || (plateChanged && !isBlank(before.plateNo()));
            if (hadIdentity && (!coalesce || !hasRecentSelfChange(after.getId()))) {
                CustomerFormerIdentity former = CustomerFormerIdentity.builder()
                        .customerId(after.getId())
                        .formerName(isBlank(before.name()) ? null : before.name())
                        .formerPlateNo(isBlank(before.plateNo()) ? null : before.plateNo())
                        .formerRegion(before.region())
                        .sourceCustomerId(after.getId())
                        .createdAt(LocalDateTime.now())
                        .build();
                formerIdentityMapper.insert(former);
                formerIdentityId = former.getId();
            }
            writeCustomerEvent(after.getId(), "IDENTITY_CHANGE", identityFields, formerIdentityId, changedBy);
        }
        if (!detailFields.isEmpty()) {
            writeCustomerEvent(after.getId(), "PLATE_DETAILS_CHANGE", detailFields, null, changedBy);
        }
    }

    private boolean hasRecentSelfChange(Long customerId) {
        List<CustomerFormerIdentity> rows = formerIdentityMapper.findByCustomerId(customerId);
        if (rows == null) return false;
        LocalDateTime threshold = LocalDateTime.now().minus(IDENTITY_CHANGE_COALESCE);
        return rows.stream().anyMatch(r -> customerId.equals(r.getSourceCustomerId())
                && r.getCreatedAt() != null && r.getCreatedAt().isAfter(threshold));
    }

    /**
     * {@code customer_events} は V1 からある表だが業務からの書き込みは今まで 0 件だった。
     * 個人情報は書かない（字段名と旧識別子行の id だけ）。先例は {@code CustomerContactService.audit}。
     */
    private void writeCustomerEvent(Long customerId, String eventType, List<String> fields,
                                    Long formerIdentityId, String changedBy) {
        String content = "{\"fields\":["
                + fields.stream().map(f -> "\"" + f + "\"").collect(Collectors.joining(","))
                + "],\"formerIdentityId\":" + formerIdentityId + "}";
        jdbcTemplate.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) "
                        + "VALUES (?, ?, ?, ?, ?)",
                customerId, eventType, content, changedBy, LocalDateTime.now());
    }


    private static final com.fasterxml.jackson.databind.ObjectMapper EVENT_JSON = new com.fasterxml.jackson.databind.ObjectMapper();
    /** 氏名・住所・電話の旧→新を残す事件の種別（{@code customer_events.event_content} に {"field","from","to"}。ログには出さない） */
    public static final String CONTACT_INFO_CHANGE = "CONTACT_INFO_CHANGE";

    /**
     * 🔴 受付の「客户资料」弹窗が<b>押した保存</b>で、個人客の氏名・住所・電話を主档へ書く（大王 2026-10-08 晩・⑦）。
     *
     * <p>主档をここ以外の「開単の暗黙の道」で書き換えない（10-04 裁定）。法人は対象外（客户管理から）。
     * 統合済み・証件で別人と確かめた受付・別訪問者の受付は断る。{@code expected*} が今の主档と違えば 409。
     * 氏名が変わるときは {@code update} と同じく旧名を {@code customer_former_identities} へ<b>必ず</b>残す
     * （VBA 同期が旧名で送ってきても同じ客に当たる。10 分の畳み込みはしない）。変更は 1 項目ごとに
     * {@code customer_events} へ「誰が・何時・どの項目・旧→新」。証件の行（customer_id_documents）には触れない。</p>
     */
    public CustomerDTO updateContactInfo(Long id, CustomerContactInfoUpdateRequest req, String changedBy) {
        return updateContactInfo(id, req, changedBy, false, SOURCE_COUNTER_CONTACT);
    }

    /**
     * @param allowCorporate 開単の「✎ 修正」（大王 2026-10-27・D 草稿 FQuHo5）だけ true —— 法人は会社名・本店所在地・会社電話を直す
     *                       （司机本人の資料は iPad 側）。受付の弹窗は従来どおり法人を断る
     * @param source         変更履歴の来源コード（画面が三言語に訳す）
     */
    public CustomerDTO updateContactInfo(Long id, CustomerContactInfoUpdateRequest req, String changedBy,
                                         boolean allowCorporate, String source) {
        if (req == null) throw new IllegalArgumentException("更新内容がありません");
        Customer customer = customerMapper.selectByIdForUpdate(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);
        if (isMerged(customer))
            throw new IllegalStateException("統合済みのお客様は更新できません");
        if (!allowCorporate && CustomerCategoryResolver.isCorporate(customer.getCustomerKind(), customer.getName(), customer.getInvoiceRegistration()))
            throw new IllegalStateException("法人のお客様の資料は客户管理から修正してください");
        if (Boolean.TRUE.equals(customer.getIsTest()) && allowCorporate)
            throw new IllegalStateException("テストのお客様の資料は更新できません");
        refuseCollectedWriteToAnotherPerson(req.getCounterSessionId(), id);
        if (!Objects.equals(cleanPlateValue(customer.getName()), cleanPlateValue(req.getExpectedName()))
                || !Objects.equals(cleanPlateValue(customer.getAddress()), cleanPlateValue(req.getExpectedAddress()))
                || !Objects.equals(cleanPlateValue(customer.getPhone()), cleanPlateValue(req.getExpectedPhone()))) {
            throw new IllegalStateException("お客様の資料が他で更新されています。開き直して確認してください");
        }
        String name = contactValue(req.getName(), 100, "氏名");
        String address = contactValue(req.getAddress(), 200, "住所");   // customers.address は VARCHAR(200)
        String phone = contactValue(req.getPhone(), 30, "電話");
        if (phone != null && !phone.matches("[0-9+()\\- 　－ー]+")) throw new IllegalArgumentException("電話番号を確認してください");

        boolean nameChanged = name != null && !Objects.equals(cleanPlateValue(customer.getName()), name);
        boolean addressChanged = address != null && !Objects.equals(cleanPlateValue(customer.getAddress()), address);
        boolean phoneChanged = phone != null && !Objects.equals(cleanPlateValue(customer.getPhone()), phone);
        if (!nameChanged && !addressChanged && !phoneChanged) return toDTO(customer);

        IdentityBefore before = IdentityBefore.of(customer);
        String oldName = customer.getName(), oldAddress = customer.getAddress(), oldPhone = customer.getPhone();
        boolean kanaRegenerated = false;
        if (nameChanged) {
            customer.setName(name);
            fillPinyin(customer);
            customer.setNameKana(null);
            fillNameKana(customer);
            kanaRegenerated = true;
            assertPlateKeyFree(id, customer.getPlateRegion(), customer.getPlateClass(), customer.getPlateKana(),
                    customer.getPlateNo(), customer.getName());
        }
        if (addressChanged) customer.setAddress(address);
        if (phoneChanged) customer.setPhone(phone);
        customer.setUpdatedAt(LocalDateTime.now());
        try {
            customerMapper.updateById(customer);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw new IllegalStateException("同じ名前・車号のお客様が既に登録されています。顧客統合で1件にまとめてください。");
        }
        if (kanaRegenerated && customer.getNameKana() == null) {
            customerMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                    .eq("id", id).set("name_kana", null));
        }
        if (nameChanged) {
            CustomerDTO nameOnly = new CustomerDTO();
            nameOnly.setName(name);
            recordIdentityChange(customer, before, nameOnly, changedBy, false);
            writeContactChange(id, "name", oldName, name, changedBy, source);
        }
        if (addressChanged) writeContactChange(id, "address", oldAddress, address, changedBy, source);
        if (phoneChanged) writeContactChange(id, "phone", oldPhone, phone, changedBy, source);
        return toDTO(customer);
    }

    /**
     * 🔴 OCR の「会社名の確認」で直した会社名を主档へ書く（大王 2026-10-18 問答卡①「直接覆盖主档」・草稿 v2）。
     *
     * <p>呼び出し側は {@code CounterCompanyCheckService} だけ（客が直した／「違います」の後に係員が直した）。
     * 法人だけ・統合済みは断る。{@code expectedName} が今の主档と違えば 409（他で直された）。
     * 旧名は {@code customer_former_identities} へ<b>必ず</b>残し（畳み込まない —— VBA 同期が旧名で送ってきても同じ会社に当たる）、
     * {@code customer_events} へ「誰が・いつ・旧→新」を {@code source} 付きで 1 行。種別が空の档案は法人へ写す
     * （名前から「株式会社」が外れても PC の会社指定が外れないように）。</p>
     */
    public CustomerDTO renameCompanyFromCounter(Long id, String expectedName, String newName, String changedBy, String source) {
        Customer customer = customerMapper.selectByIdForUpdate(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);
        if (isMerged(customer)) throw new IllegalStateException("統合済みの会社は更新できません");
        if (!CustomerCategoryResolver.isCorporate(customer.getCustomerKind(), customer.getName(), customer.getInvoiceRegistration()))
            throw new IllegalStateException("法人ではないお客様の名前はここから直せません");
        if (!Objects.equals(cleanPlateValue(customer.getName()), cleanPlateValue(expectedName)))
            throw new IllegalStateException("会社名が他で更新されています。開き直して確認してください");
        String name = contactValue(newName, 100, "会社名");
        if (name == null) throw new IllegalArgumentException("会社名を入れてください");
        if (Objects.equals(cleanPlateValue(customer.getName()), name)) return toDTO(customer);
        IdentityBefore before = IdentityBefore.of(customer);
        String oldName = customer.getName();
        boolean kindBlank = isBlank(customer.getCustomerKind());
        customer.setName(name);
        fillPinyin(customer);
        customer.setNameKana(null);
        fillNameKana(customer);
        if (kindBlank) customer.setCustomerKind("CORPORATE");
        assertPlateKeyFree(id, customer.getPlateRegion(), customer.getPlateClass(), customer.getPlateKana(),
                customer.getPlateNo(), customer.getName());
        customer.setUpdatedAt(LocalDateTime.now());
        try {
            customerMapper.updateById(customer);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw new IllegalStateException("同じ名前・車号のお客様が既に登録されています。顧客統合で1件にまとめてください。");
        }
        if (customer.getNameKana() == null) {
            customerMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                    .eq("id", id).set("name_kana", null));
        }
        CustomerDTO nameOnly = new CustomerDTO();
        nameOnly.setName(name);
        recordIdentityChange(customer, before, nameOnly, changedBy, false);
        writeContactChange(id, "name", oldName, name, changedBy, source);
        if (kindBlank) writeContactChange(id, "customerKind", "", "CORPORATE", changedBy, source);
        return toDTO(customer);
    }

    /**
     * 🔴 証件の読み取り値を、操作員が<b>並べて確認し、客の同意を取って</b>主档へ転記する（裁定 14-2・E）。
     *
     * <p>呼び出し側（{@code CustomerIdDocumentFillService}）が同意・マイナンバー・値の検証を済ませる。ここは
     * 主档の書き込み 1 か所: 個人客だけ（法人・テスト・統合済みは断る）、{@code expected*} の乐観ロック、
     * 氏名が変わるときは旧名を {@code customer_former_identities} へ必ず残す（畳み込まない）、
     * 変更は 1 項目ずつ {@code customer_events} へ「誰が・いつ・どの項目・旧→新」。証件の行（id_*）には触れない。
     * 証件番号の旧新は<b>伏せ字</b>で残す。</p>
     */
    public CustomerDTO applyIdDocumentFill(Long id, IdDocumentFill fill, String changedBy) {
        if (fill == null) throw new IllegalArgumentException("更新内容がありません");
        Customer customer = customerMapper.selectByIdForUpdate(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);
        if (isMerged(customer)) throw new IllegalStateException("統合済みのお客様は更新できません");
        if (Boolean.TRUE.equals(customer.getIsTest())) throw new IllegalStateException("テストのお客様の資料は更新できません");
        if (CustomerCategoryResolver.isCorporate(customer.getCustomerKind(), customer.getName(), customer.getInvoiceRegistration()))
            throw new IllegalStateException("法人のお客様の資料は客户管理から修正してください");
        if (!Objects.equals(cleanPlateValue(customer.getName()), cleanPlateValue(fill.expectedName()))
                || !Objects.equals(cleanPlateValue(customer.getAddress()), cleanPlateValue(fill.expectedAddress()))
                || !Objects.equals(customer.getBirthDate(), fill.expectedBirthDate())
                || !Objects.equals(cleanPlateValue(customer.getIdDocumentNo()), cleanPlateValue(fill.expectedDocNo()))) {
            throw new IllegalStateException("お客様の資料が他で更新されています。開き直して確認してください");
        }
        boolean nameChanged = fill.name() != null && !Objects.equals(cleanPlateValue(customer.getName()), fill.name());
        boolean addressChanged = fill.address() != null && !Objects.equals(cleanPlateValue(customer.getAddress()), fill.address());
        boolean birthChanged = fill.birthDate() != null && !fill.birthDate().equals(customer.getBirthDate());
        boolean docNoChanged = fill.docNo() != null && !Objects.equals(cleanPlateValue(customer.getIdDocumentNo()), fill.docNo());
        if (!nameChanged && !addressChanged && !birthChanged && !docNoChanged) return toDTO(customer);

        IdentityBefore before = IdentityBefore.of(customer);
        String oldName = customer.getName(), oldAddress = customer.getAddress(), oldDocNo = customer.getIdDocumentNo();
        java.time.LocalDate oldBirth = customer.getBirthDate();
        if (nameChanged) {
            customer.setName(fill.name());
            fillPinyin(customer);
            customer.setNameKana(null);
            fillNameKana(customer);
            assertPlateKeyFree(id, customer.getPlateRegion(), customer.getPlateClass(), customer.getPlateKana(),
                    customer.getPlateNo(), customer.getName());
        }
        if (addressChanged) customer.setAddress(fill.address());
        if (birthChanged) customer.setBirthDate(fill.birthDate());
        if (docNoChanged) customer.setIdDocumentNo(fill.docNo());
        if (addressChanged && fill.setPostalCode() && fill.postalCode() != null) customer.setPostalCode(fill.postalCode());
        customer.setUpdatedAt(LocalDateTime.now());
        try {
            customerMapper.updateById(customer);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw new IllegalStateException("同じ名前・車号のお客様が既に登録されています。顧客統合で1件にまとめてください。");
        }
        if (nameChanged && customer.getNameKana() == null) {
            customerMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                    .eq("id", id).set("name_kana", null));
        }
        if (addressChanged && fill.setPostalCode() && fill.postalCode() == null) {
            // 新しい住所から一意に引けなければ空にする（「新しい住所＋古い郵便番号」の組を税理士 CSV へ出さない）
            customerMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                    .eq("id", id).set("postal_code", null));
            customer.setPostalCode(null);
        }
        if (nameChanged) {
            CustomerDTO nameOnly = new CustomerDTO();
            nameOnly.setName(fill.name());
            recordIdentityChange(customer, before, nameOnly, changedBy, false);
            writeContactChange(id, "name", oldName, fill.name(), changedBy, SOURCE_ID_FILL);
        }
        if (addressChanged) writeContactChange(id, "address", oldAddress, fill.address(), changedBy, SOURCE_ID_FILL);
        if (birthChanged) writeContactChange(id, "birthDate", oldBirth == null ? "" : oldBirth.toString(), fill.birthDate().toString(), changedBy, SOURCE_ID_FILL);
        if (docNoChanged) writeContactChange(id, "idDocumentNo",
                oldDocNo == null ? "" : com.scrapmetalrecycling.util.IdDocumentMask.mask(oldDocNo),
                com.scrapmetalrecycling.util.IdDocumentMask.mask(fill.docNo()), changedBy, SOURCE_ID_FILL);
        return toDTO(customer);
    }

    /** 「統合先が現役でない（＝統合済み）」の判定はここ 1 か所（CustomerSearchFormerIdentityGuardTest が数える） */
    private static boolean isMerged(Customer customer) {
        return customer.getMergedIntoCustomerId() != null;
    }

    /** null = 触らない。空白だけ・長すぎる値は断る（消す操作は客户管理から） */
    private static String contactValue(String raw, int max, String label) {
        if (raw == null) return null;
        String t = raw.trim();
        if (t.isEmpty()) throw new IllegalArgumentException(label + "は空にできません");
        if (t.length() > max) throw new IllegalArgumentException(label + "が長すぎます");
        return t;
    }

    /** 事件の来源コード（画面が三言語に訳す。文言を DB に焼かない）。工作台の書き口は DUP_WORKBENCH（DuplicateCustomerWorkbenchService） */
    public static final String SOURCE_COUNTER_CONTACT = "COUNTER_CONTACT";
    public static final String SOURCE_ID_FILL = "ID_FILL";
    /** 開単の「✎ 修正」で操作員がその場で直した（大王 2026-10-27） */
    public static final String SOURCE_SLIP_CORRECTION = "SLIP_CORRECTION";
    /** 開単で操作員が選んだ種別を、空だった档案へ写した（大王 2026-10-14・裁定 Q2） */
    public static final String SOURCE_SLIP_ENTRY = "SLIP_ENTRY";
    /** OCR の「会社名の確認」でお客様が会社名を直した（大王 2026-10-18） */
    public static final String SOURCE_OCR_COMPANY = "OCR_COMPANY";
    /** OCR で客が「違います」を押し、係員が PC で会社名を直した（同上） */
    public static final String SOURCE_OCR_COMPANY_STAFF = "OCR_COMPANY_STAFF";
    /** 伝票保存のとき証件の内容で自動に揃えた（{@code CounterIdAutoTranscribeService}・護欄を通った便） */
    public static final String SOURCE_ID_FILL_AUTO = "ID_FILL_AUTO";

    /** 項目ごとの変更履歴を 1 行（{@code CONTACT_INFO_CHANGE}）。証件の自動更新・「証件に合わせる」が使う */
    public void recordContactChange(Long customerId, String field, String from, String to, String changedBy, String source) {
        writeContactChange(customerId, field, from, to, changedBy, source);
    }

    private void writeContactChange(Long customerId, String field, String from, String to, String changedBy, String source) {
        insertContactChange(jdbcTemplate, customerId, field, from, to, changedBy, source);
    }

    /** 変更履歴 1 行の書き方はここ 1 か所（伝票の保存から書く「開単で記入」もこれを通す）。 */
    public static void insertContactChange(org.springframework.jdbc.core.JdbcTemplate jdbc, Long customerId, String field,
                                           String from, String to, String changedBy, String source) {
        String content;
        try {
            content = EVENT_JSON.writeValueAsString(java.util.Map.of("field", field, "from", from == null ? "" : from, "to", to, "source", source));
        } catch (Exception e) {
            throw new IllegalStateException("留痕を作れません", e);
        }
        jdbc.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) "
                + "VALUES (?, ?, ?, ?, ?)", customerId, CONTACT_INFO_CHANGE, content, changedBy, LocalDateTime.now());
    }

    /**
     * 開単画面の車牌補完。3項目のうち送られた新値だけを書き、開始時の3項目が
     * ひとつでも変わっていれば更新しない。これで別端末の補完を黙って消さない。
     */
    public CustomerDTO updatePlateDetails(Long id, CustomerPlateDetailsUpdateRequest request) {
        return updatePlateDetails(id, request, null);
    }

    /** @param changedBy 操作者名。地名・分類番号・かなの変更は事件だけ残す（旧識別子は書かない。Q8） */
    public CustomerDTO updatePlateDetails(Long id, CustomerPlateDetailsUpdateRequest request, String changedBy) {
        if (request == null) throw new IllegalArgumentException("車牌情報がありません");
        Customer customer = customerMapper.selectByIdForUpdate(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);
        // 楽観錠の食い違い（下の 409）より先に見る —— 別人の申告なら、値が合っていても書かない
        refuseCollectedWriteToAnotherPerson(request.getCounterSessionId(), id);

        String currentRegion = cleanPlateValue(!isBlank(customer.getPlateRegion())
                ? customer.getPlateRegion() : customer.getRegion());
        String currentClass = cleanPlateValue(customer.getPlateClass());
        String currentKana = cleanPlateValue(customer.getPlateKana());
        if (!Objects.equals(currentRegion, cleanPlateValue(request.getExpectedPlateRegion()))
                || !Objects.equals(currentClass, cleanPlateValue(request.getExpectedPlateClass()))
                || !Objects.equals(currentKana, cleanPlateValue(request.getExpectedPlateKana()))) {
            throw new CustomerPlateConflictException(toDTO(customer));
        }

        String nextRegion = request.getPlateRegion() == null ? null : cleanPlateValue(request.getPlateRegion());
        String nextClass = request.getPlateClass() == null ? null : cleanPlateValue(request.getPlateClass()).toUpperCase(Locale.ROOT);
        String nextKana = request.getPlateKana() == null ? null : cleanPlateValue(request.getPlateKana());
        // 🔴 かなは<b>新しく書く値だけ</b>を確かめる（お・し・へ・ん は使わない・2026-09-26 に へ を外した）。
        //    既に持っている値のまま他の項目を直す保存まで断ると、古い記録が直せなくなる
        validatePlateDetails(nextRegion, nextClass, Objects.equals(nextKana, currentKana) ? null : nextKana);

        if (nextRegion == null && nextClass == null && nextKana == null) return toDTO(customer);
        // 書く前に唯一索引の相手を探す（Q3）。同じ人・同じ車号でも地名などが変わると別の鍵になる
        assertPlateKeyFree(id,
                nextRegion != null ? nextRegion : customer.getPlateRegion(),
                nextClass != null ? nextClass : customer.getPlateClass(),
                nextKana != null ? nextKana : customer.getPlateKana(),
                customer.getPlateNo(), customer.getName());
        var update = new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                .eq("id", id).set("updated_at", LocalDateTime.now());
        if (nextRegion != null) update.set("region", nextRegion).set("plate_region", nextRegion);
        if (nextClass != null) update.set("plate_class", nextClass);
        if (nextKana != null) update.set("plate_kana", nextKana);
        try {
            customerMapper.update(null, update);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw new IllegalStateException("同じ名前・車号・車牌情報のお客様が既に登録されています。候補を確認してください。");
        }
        List<String> changedDetails = new ArrayList<>();
        if (nextRegion != null && !nextRegion.equals(currentRegion)) changedDetails.add("plateRegion");
        if (nextClass != null && !nextClass.equals(currentClass)) changedDetails.add("plateClass");
        if (nextKana != null && !nextKana.equals(currentKana)) changedDetails.add("plateKana");
        if (!changedDetails.isEmpty()) {
            writeCustomerEvent(id, "PLATE_DETAILS_CHANGE", changedDetails, null, changedBy);
        }
        if (nextRegion != null) { customer.setRegion(nextRegion); customer.setPlateRegion(nextRegion); }
        if (nextClass != null) customer.setPlateClass(nextClass);
        if (nextKana != null) customer.setPlateKana(nextKana);
        customer.setUpdatedAt(LocalDateTime.now());
        return toDTO(customer);
    }

    /**
     * 受付で客が申告した連絡先を、顧客主档の<b>空欄だけ</b>へ埋める（便6・2026-09-20）。
     *
     * <h2>🔴 なぜ「空欄だけ」なのか</h2>
     *
     * <p>申告は<b>いま目の前の客が言った値</b>だが、主档に既に入っている値は
     * 「会社の代表番号」かもしれない。運転手の携帯で黙って上書きすると、
     * 請求の連絡先が個人の携帯に化ける。埋めるのは空欄だけにして、
     * 食い違いは {@code kept} で画面へ返して人に見せる。</p>
     *
     * <p>⚠️ <b>クリアはできない。</b>空文字・null は「申告なし」であって「消せ」ではない
     * （編集画面の {@code profileFieldsUpdate} とはそこが違う。あちらは 5 項目まとめて
     * 明示 null でクリアできる）。</p>
     *
     * <p>⚠️ 書き込みは {@code UpdateWrapper} で<b>触る列だけ</b>を SET する。
     * {@code updateById} は行ごと書くので、開単中の別の PUT と competing すると
     * 相手の列を巻き戻す（`concurrent-puts-clobber-whole-row`）。</p>
     *
     * @param changedBy 操作者名。誰の受付で埋まったかを {@code customer_events} に残す
     */
    public CustomerDeclaredFillResult fillDeclaredFields(Long id, CustomerDeclaredFillRequest request,
                                                         String changedBy) {
        if (request == null) throw new IllegalArgumentException("申告がありません");
        Customer customer = customerMapper.selectByIdForUpdate(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);
        refuseCollectedWriteToAnotherPerson(request.getCounterSessionId(), id);

        String address = trimToNull(request.getAddress());
        String phone = trimToNull(request.getPhone());

        List<String> filled = new ArrayList<>();
        List<String> kept = new ArrayList<>();
        var update = new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                .eq("id", id);
        if (address != null) {
            if (isBlank(customer.getAddress())) {
                update.set("address", address);
                customer.setAddress(address);
                filled.add("address");
            } else {
                kept.add("address");
            }
        }
        if (phone != null) {
            if (isBlank(customer.getPhone())) {
                update.set("phone", phone);
                customer.setPhone(phone);
                filled.add("phone");
            } else {
                kept.add("phone");
            }
        }
        /*
         * 職業（V118・本人確認書 ②）。🔴 住所・電話と違い<b>空欄埋めではなく上書き</b> ——
         * 大王の裁定「客人改了就更新档案」。iPad は前回の答えを出して客に確かめさせているので、
         * 送られて来た値が<b>いまの答え</b>。法人の顧客には書かない（来店者には聞かない・12:0x）。
         */
        String occupation = trimToNull(request.getOccupation());
        // 🔴 法人の判定は isCorporate（区分が空なら名称・登録番号で推定）。本番の customer_kind は全員 NULL なので、
        //    区分だけを見ると法人の主档へ職業が入る（A の査読 2026-09-26）
        if (occupation != null
                && !com.scrapmetalrecycling.util.CustomerCategoryResolver.isCorporate(
                        customer.getCustomerKind(), customer.getName(), customer.getInvoiceRegistration())
                && !occupation.equals(trimToNull(customer.getOccupation()))) {
            String clipped = occupation.length() > 40 ? occupation.substring(0, 40) : occupation;
            update.set("occupation", clipped);
            customer.setOccupation(clipped);
            filled.add("occupation");
        }
        if (!filled.isEmpty()) {
            update.set("updated_at", LocalDateTime.now());
            customerMapper.update(null, update);
            customer.setUpdatedAt(LocalDateTime.now());
            writeCustomerEvent(id, "DECLARED_FIELDS_FILL", filled, null, changedBy);
        }
        return new CustomerDeclaredFillResult(toDTO(customer), filled, kept);
    }

    /**
     * 🔴 受付を名乗る書き戻し（「受け取る」から来る申告の連絡先・ナンバー）は、その受付が<b>証件で確かめた人</b>の
     * 顧客へしか書かない（2026-09-25 本地 E2E ①）。
     *
     * <p>証件で A と一意に確かめた受付のタブで操作員が B を選んだまま「受け取る」を押すと、A の申告電話が
     * B の主档の空欄へ入っていた。保存は HOLD で止まるが主档の電話は戻らず、#268 以後は B の次の来店で
     * iPad が A の電話を B に見せる。</p>
     *
     * <p>判断は {@link CounterSessionService#verifiedOtherPerson}（伝票の結び付けと同じ 1 本）。
     * 受付を名乗らない呼び出し（開単中の車牌補完など）は素通し —— これまでどおり。</p>
     *
     * <p>⚠️ 呼ぶのは顧客の行を {@code selectByIdForUpdate} で押さえた<b>後</b>（受付の行はその次）。
     * 顧客統合も「顧客 → 受付」の順で押さえるので、逆にすると統合と同時に来たとき互いを待つ。</p>
     */
    private void refuseCollectedWriteToAnotherPerson(UUID counterSessionId, Long customerId) {
        if (counterSessionId == null) return;
        CounterSeparateVisitorService.refuseMasterWrite(jdbcTemplate,counterSessionId);
        Long verified = CounterSessionService.verifiedOtherPerson(jdbcTemplate, counterSessionId, customerId);
        if (verified != null) {
            throw CounterSessionService.CounterIdentityMismatchException.collectedWrite(verified, customerId);
        }
    }

    private static String trimToNull(String value) {
        if (value == null) return null;
        String t = value.trim();
        return t.isEmpty() ? null : t;
    }

    private static String cleanPlateValue(String value) {
        return value == null ? "" : value.trim();
    }

    private static void validatePlateDetails(String region, String plateClass, String kana) {
        if (region != null && !region.isEmpty()
                && (region.length() > 12 || !region.matches("[\\p{L}\\p{N}ー・]+"))) {
            throw new IllegalArgumentException("地域名を確認してください");
        }
        if (plateClass != null && !plateClass.isEmpty()
                && !plateClass.matches("[0-9][0-9ACFHKLMPXY]{0,2}")) {
            throw new IllegalArgumentException("分類番号は数字1〜3桁（2・3桁目は指定英字）で入力してください");
        }
        if (kana != null && !kana.isEmpty()
                && !"あいうえかきくけこさすせそたちつてとなにぬねのはひふほまみむめもやゆよらりるれろわを".contains(kana)) {
            throw new IllegalArgumentException("車牌に使えるひらがなを1文字入力してください");
        }
        if (kana != null && kana.length() > 1) throw new IllegalArgumentException("かなは1文字で入力してください");
    }

    /**
     * 既定支払方法を「以後ずっと」現金／月結へ直す（Q-20261008-15・大王 2026-10-08）。
     *
     * <p>提醒（C04）の帯で操作員が<b>明示的に押したときだけ</b>呼ばれる。書くのは default_payment_method と updated_at の 2 列だけ
     * （締日・支払日・金額・税には触れない）。画面が見ていた値（expected）と違えば他の人が先に直したので 409。
     * すでにその値なら何もしない。誰が・いつ・何から何へ は customer_events に残す（個人情報は載せない）。</p>
     */
    public com.scrapmetalrecycling.dto.CustomerDefaultPaymentMethodResult changeDefaultPaymentMethod(
            Long id, com.scrapmetalrecycling.dto.CustomerDefaultPaymentMethodRequest request, String changedBy) {
        if (request == null) throw new IllegalArgumentException("支払方法がありません");
        String next = request.getMethod() == null ? null : request.getMethod().trim().toUpperCase(Locale.ROOT);
        if (!"CASH".equals(next) && !"MONTHLY".equals(next)) {
            throw new IllegalArgumentException("既定の支払方法は CASH か MONTHLY のどちらかです");
        }
        Customer customer = customerMapper.selectByIdForUpdate(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);
        String current = customer.getDefaultPaymentMethod();
        String expected = request.getExpected() == null || request.getExpected().isBlank()
                ? null : request.getExpected().trim().toUpperCase(Locale.ROOT);
        if (!Objects.equals(current, expected)) throw new CustomerPaymentMethodConflictException(current);
        // 判断した記録は、答えが主档と同じでも残す（「判断済み」の根拠。以後その客には二度と聞かない）
        boolean changed = !next.equals(current);
        if (changed) {
            customerMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                    .eq("id", id).set("default_payment_method", next).set("updated_at", LocalDateTime.now()));
        }
        jdbcTemplate.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) "
                        + "VALUES (?, 'PAYMENT_DEFAULT', ?, ?, ?)",
                id, "{\"field\":\"default_payment_method\",\"from\":" + (current == null ? "null" : "\"" + current + "\"")
                        + ",\"to\":\"" + next + "\"}", changedBy, LocalDateTime.now());
        return new com.scrapmetalrecycling.dto.CustomerDefaultPaymentMethodResult(changed, next);
    }

    /** 画面が見ていた既定支払方法と、主档のいまの値が違う（他の人が先に直した）。 */
    public static class CustomerPaymentMethodConflictException extends IllegalStateException {
        private final String current;
        public CustomerPaymentMethodConflictException(String current) {
            super("既定の支払方法は別の操作で更新されています。最新の内容を確認してください。");
            this.current = current;
        }
        public String getCurrent() { return current; }
    }

    public static class CustomerPlateConflictException extends IllegalStateException {
        private final CustomerDTO current;
        public CustomerPlateConflictException(CustomerDTO current) {
            super("車牌情報は別の操作で更新されています。最新内容を確認して、もう一度保存してください。");
            this.current = current;
        }
        public CustomerDTO getCurrent() { return current; }
    }

    /**
     * 改名・換車が唯一索引 {@code uk_customer_plate_full} の相手にぶつかった（大王裁定 2026-09-16 Q3）。
     * 相手の身元を載せて 409 にし、画面が「この客を選ぶ／顧客統合へ／元に戻す」の出口を出せるようにする。
     * 相手が統合済みの幽霊行（{@code merged} = true）なら統合の出口は出せない — 統合元は既に統合済みで
     * {@code merge()} が 409 を返すため、文案は「整理を依頼」に変える。
     */
    public static class CustomerIdentityConflictException extends IllegalStateException {
        private final Long conflictId;
        private final String conflictName;
        private final String conflictPlateNo;
        private final boolean conflictMerged;
        private final Long mergedIntoCustomerId;

        public CustomerIdentityConflictException(String message, Customer rival) {
            super(message);
            Long mergedInto = rival.getMergedIntoCustomerId();
            this.conflictId = rival.getId();
            this.conflictName = rival.getName();
            this.conflictPlateNo = rival.getPlateNo();
            this.conflictMerged = mergedInto != null;
            this.mergedIntoCustomerId = mergedInto;
        }
        public Long getConflictId() { return conflictId; }
        public String getConflictName() { return conflictName; }
        public String getConflictPlateNo() { return conflictPlateNo; }
        public boolean isConflictMerged() { return conflictMerged; }
        public Long getMergedIntoCustomerId() { return mergedIntoCustomerId; }
    }

    /**
     * 唯一索引と同じ 5 列の鍵で<b>書く前に</b>衝突相手を探す。索引に弾かれてから翻訳する
     * 従来の catch は並行更新の兜底として残す（弾かれた後の事務では相手を探せない）。
     * 車号が空の行は索引の対象外なので探さない。
     */
    /**
     * 認人で当日の車牌詳細を老客の主档へ写してよいか（大王 10-11 裁定 3）—— <b>例外を投げない</b>版。
     * 新しく書く値の形（validatePlateDetails と同じ）と、唯一索引（地名・分類・かな・車号・氏名）の相手が居ないことを見る。
     * 認人の取引の中で使うので投げない（投げると受付ごと巻き戻る＝営業を止める）。偽なら写さない。
     */
    public boolean plateDetailsWritable(Long selfId, String nextRegion, String nextClass, String nextKana,
                                        String keyRegion, String keyClass, String keyKana) {
        Customer customer = customerMapper.selectById(selfId);
        if (customer == null) return false;
        try {
            validatePlateDetails(nextRegion, nextClass, nextKana);
        } catch (IllegalArgumentException e) {
            return false;
        }
        if (isBlank(customer.getPlateNo())) return true;
        List<Customer> rivals = plateKeyRivals(selfId, keyRegion, keyClass, keyKana, customer.getPlateNo(), customer.getName());
        return rivals == null || rivals.isEmpty();
    }

    /**
     * 唯一索引の相手を探す。🔴 修法 8（Q 交接 2026-10-11 追記）: <b>自分へ統合済みの退役行は相手にしない</b>。
     *
     * <p>統合向導（{@link CustomerMergeService}）は統合元の行に車牌の鍵（地名・分類・かな・車号・氏名）を残す。以前は索引も
     * 統合済みの行を数えたので、残した客を統合元と同じ氏名・車牌へ直せなかった（本番 37072 ← 47159「渡邉 謙成／10／湘南 131 ら」）。
     * V149 で索引は生きている行だけになったので、自分へ統合された行は DB では衝突しない —— ここで止める理由も無い。
     * 退役行の値は書き換えない（統合の記録はそのまま）。現役の行・他の客へ統合された行は従来どおり相手。
     * 外すのは {@link CustomerMapper#findByPlateKey} の SQL（{@code LIMIT 2} の枠を退役行に食われないように）。</p>
     */
    private List<Customer> plateKeyRivals(Long selfId, String plateRegion, String plateClass, String plateKana,
                                          String plateNo, String name) {
        return customerMapper.findByPlateKey(plateRegion, plateClass, plateKana, plateNo, name, selfId);
    }

    private void assertPlateKeyFree(Long selfId, String plateRegion, String plateClass, String plateKana,
                                    String plateNo, String name) {
        if (isBlank(plateNo)) return;
        List<Customer> rivals = plateKeyRivals(selfId, plateRegion, plateClass, plateKana, plateNo, name);
        if (rivals == null || rivals.isEmpty()) return;
        Customer rival = rivals.get(0);
        Long mergedInto = rival.getMergedIntoCustomerId();
        String message = mergedInto != null
                ? String.format("統合済みの旧データ「%s（車号 %s）」と同じ名前・車号になるため保存できません。"
                        + "管理者に旧データの整理（顧客統合の記録）を依頼してください。",
                        rival.getName(), rival.getPlateNo())
                : String.format("登録済みのお客様「%s（車号 %s）」と同じ名前・車号になります。"
                        + "別人なら地名・分類番号・かなで区別してください。同じ人なら顧客統合で 1 件にまとめてください。",
                        rival.getName(), rival.getPlateNo());
        throw new CustomerIdentityConflictException(message, rival);
    }

    /**
     * 顧客の<b>物理削除</b>。<b>止めない</b>（大王 2026-11-02 問答卡「不管如何都应该让删除，可以提醒，但是不能让我无法删除」）。
     *
     * <p>何が一緒に消えるかは {@link #deleteCheck} が数字で返し、画面が押す前に見せる（提醒）。押されたら消す ——
     * 本人確認の記録（V74 の 3 表は {@code ON DELETE CASCADE}）・請求書（{@code invoices} も CASCADE）・
     * 来店時の本人確認（V131）も一緒に消える。大王は「证件记录一起消失」「有未结清账款或请款书也放开」を選んだ
     * （2026-09-03「3 年内不让删」・2026-10-22「未结清/请款书只能隐藏」をこの日に覆した）。</p>
     *
     * <p>🔴 消す<b>前に</b>同じトランザクションで「誰が・いつ・どこから・誰を」を {@code customer_deletion_audit} へ控える
     * （外部キーを持たないので CASCADE でも残る）。</p>
     *
     * <p>⚠️ {@code customers} を ON DELETE なしで参照する表は、ここで先に外す／消す
     * （外部キーで 500 にしない。網は {@code CustomerDeleteForeignKeysIntegrationTest}）。</p>
     */
    public void delete(Long id, com.scrapmetalrecycling.util.CustomerDeletionAudit.Actor actor) {
        DeleteCheck check = deleteCheck(id);
        com.scrapmetalrecycling.util.CustomerDeletionAudit.record(jdbcTemplate, id, actor);
        releaseIdentityExclusions(id);
        releaseVisitVerifications(id);
        releaseIdIntakes(id);
        log.warn("顧客を物理削除: customerId={} by={} warnings={} — 身分証の写し・スキャン作業・閲覧監査・請求書も CASCADE で消える（削除の控えは customer_deletion_audit に残る）",
                id, actor == null ? null : actor.operatorName(), check == null ? null : check.warnings());
        customerMapper.deleteById(id);
        purgePcTraceBestEffort(id);
    }

    /**
     * 客の伝票に紐付いた開単軌跡を消す（客の資料を原样で持つ表なので、客が消えたら残さない）。
     * 🔴 <b>顧客の削除は止めない</b>: 別の取引で動き、失敗は握りつぶして警告だけ残す。
     * 残ってしまっても 90 日の自動削除（{@code PcTraceService.purgeExpired}）が最後に消す。
     */
    private void purgePcTraceBestEffort(Long customerId) {
        if (pcTraceService == null || customerId == null) return;
        try {
            int n = pcTraceService.purgeForCustomer(customerId);
            if (n > 0) log.info("顧客削除に伴い開単軌跡を {} 件削除: customerId={}", n, customerId);
        } catch (RuntimeException ex) {
            log.warn("顧客削除に伴う開単軌跡の削除に失敗（顧客の削除は続行）: customerId={} {}", customerId, ex.toString());
        }
    }

    /**
     * 「この証件の人ではない」の除外（V144 {@code customer_identity_exclusions}・ON DELETE なし）を外してから消す。
     * 除外は「この候補を不確かな候補から外す」ための目印で、候補そのものが消えれば役目は無い。
     * 残すと外部キーが削除を 500 で止める（2026-10-22 04:50 本番 customerId=37438、四本松さんが 2 回押して 2 回とも 500）。
     * 選んだ側（chosen）だけがこの顧客なら、除外そのものは他の顧客について生きているので行は残し、参照だけ外す。
     */
    private void releaseIdentityExclusions(Long id) {
        jdbcTemplate.update("DELETE FROM customer_identity_exclusions WHERE excluded_customer_id = ?", id);
        jdbcTemplate.update("UPDATE customer_identity_exclusions SET chosen_customer_id = NULL WHERE chosen_customer_id = ?", id);
    }

    /**
     * 来店時の本人確認（V131 {@code counter_visit_verifications}・customer_id は ON DELETE なし）を消す。
     * 受付（{@code counter_sessions}）と伝票側の控え（{@code slip_visit_verifications}）はこの行を指しているので先に参照だけ外す ——
     * 伝票側の {@code snapshot_json} はそのまま残る。
     */
    private void releaseVisitVerifications(Long id) {
        String mine = "SELECT v.id FROM counter_visit_verifications v WHERE v.customer_id = ?";
        jdbcTemplate.update("UPDATE counter_sessions SET verification_id = NULL WHERE verification_id IN (" + mine + ")", id);
        jdbcTemplate.update("UPDATE slip_visit_verifications SET verification_id = NULL WHERE verification_id IN (" + mine + ")", id);
        jdbcTemplate.update("DELETE FROM counter_visit_verifications WHERE customer_id = ?", id);
    }

    /**
     * この顧客へ付けた証件の預かり（V77 {@code customer_id_document_intake}）を始末する。
     * 外部キーは {@code ON DELETE SET NULL} だが、{@code ck_cid_intake_attached_pair} が「付けた先と時刻は一対」を求めるので、
     * そのまま顧客を消すと制約違反で削除が落ちる。
     * <ul>
     *   <li>伝票の本人確認記録（{@code slip_legal_ledger}・ON DELETE RESTRICT）が使っている預かりは残し、付け先だけ一対で外す ——
     *       伝票側で法定期間保存→自動で消す（裁定 169）。面板には出ない（{@code IdDocumentIntakeTriageService} の used_by_ledger）</li>
     *   <li>それ以外は消す（大王 2026-11-02「证件记录一起消失」）。残すと「登録が必要な写し」の面板に浮いて出てくる</li>
     * </ul>
     */
    private void releaseIdIntakes(Long id) {
        String ledger = "EXISTS (SELECT 1 FROM slip_legal_ledger l WHERE l.id_front_intake_id = i.id)";
        jdbcTemplate.update("UPDATE customer_id_document_intake i SET attached_customer_id = NULL, attached_at = NULL "
                + "WHERE i.attached_customer_id = ? AND " + ledger, id);
        jdbcTemplate.update("DELETE FROM customer_id_document_intake i WHERE i.attached_customer_id = ? AND NOT " + ledger, id);
    }

    /** 本人確認記録の保存期間。オーナー裁定 2026-09-03「三年」 */
    static final int ID_DOCUMENT_RETENTION_YEARS = 3;

    /**
     * 削除で<b>一緒に消える物</b>の事実と、押す前に見せる提醒（{@code warnings}・空＝提醒なし）。判定はここ 1 か所 ——
     * 単件の削除・一括の削除・削除確認の画面に出す数字が同じ値を読む。<b>削除は止めない</b>（{@link #delete}・大王 2026-11-02）。
     *
     * <p>提醒の並び（固定）: ① {@link #WARN_ID_RETENTION} 本人確認の記録（画像か完了したスキャン）が保存期間（3 年）内 ——
     * 印（copied_at）・監査の行数は見ない（2026-09-04 の裁定・印は約 9,300 人に一括で立つ）②
     * {@link #WARN_VISIT_VERIFICATION} 来店時の本人確認（V131）③ {@link #WARN_OUTSTANDING} 未結清（休眠と同じ式
     * {@link CustomerDormancyService#OUTSTANDING}）④ {@link #WARN_INVOICES} 請求書（{@code ON DELETE CASCADE} で一緒に消える）。
     * 伝票の枚数は提醒にしない（伝票は残る）—— 説明のためだけに返す。</p>
     */
    public record DeleteCheck(long slips, long invoices, long idImages, long scanJobs, long audits,
                              long visits, boolean outstanding, java.time.LocalDate idKeepUntil, List<String> warnings) {}

    public static final String WARN_ID_RETENTION = "ID_RETENTION";
    public static final String WARN_VISIT_VERIFICATION = "VISIT_VERIFICATION";
    public static final String WARN_OUTSTANDING = "OUTSTANDING";
    public static final String WARN_INVOICES = "INVOICES";

    /** 居ない顧客は null */
    @Transactional(readOnly = true)
    public DeleteCheck deleteCheck(Long id) {
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT c.id_document_copied_at AS copied_at, "
                        + "(SELECT count(*) FROM customer_id_documents d WHERE d.customer_id = c.id) AS images, "
                        + "(SELECT count(*) FROM customer_id_scan_jobs j WHERE j.customer_id = c.id "
                        + "   AND j.status = 'DONE') AS scan_jobs, "
                        + "(SELECT count(*) FROM customer_id_document_audit a WHERE a.customer_id = c.id) AS audits, "
                        + "(SELECT count(*) FROM slips s WHERE s.customer_id = c.id) AS slips, "
                        + "(SELECT count(*) FROM invoices i WHERE i.customer_id = c.id) AS invoices, "
                        + "(SELECT count(*) FROM counter_visit_verifications v WHERE v.customer_id = c.id) AS visits, "
                        + CustomerDormancyService.OUTSTANDING + " AS outstanding "
                        + "FROM customers c WHERE c.id = ?",
                id);
        if (rows.isEmpty()) return null;

        Map<String, Object> row = rows.getFirst();
        LocalDateTime copiedAt = toLocalDateTime(row.get("copied_at"));
        long images = count(row, "images");
        long scanJobs = count(row, "scan_jobs");
        long audits = count(row, "audits");
        long slips = count(row, "slips");
        long invoices = count(row, "invoices");
        long visits = count(row, "visits");
        boolean outstanding = Boolean.TRUE.equals(row.get("outstanding"));

        // 実体（画像・完了したスキャン）が 1 つも無ければ保存期間の提醒は出さない。印（copied_at）は見ない —— 上の javadoc の裁定
        java.time.LocalDate keepUntil = null;
        if (images > 0 || scanJobs > 0) {
            LocalDateTime until = (copiedAt != null ? copiedAt : LocalDateTime.now()).plusYears(ID_DOCUMENT_RETENTION_YEARS);
            if (until.isAfter(LocalDateTime.now())) keepUntil = until.toLocalDate();
        }
        List<String> warnings = new ArrayList<>(4);
        if (keepUntil != null) warnings.add(WARN_ID_RETENTION);
        if (visits > 0) warnings.add(WARN_VISIT_VERIFICATION);
        if (outstanding) warnings.add(WARN_OUTSTANDING);
        if (invoices > 0) warnings.add(WARN_INVOICES);
        return new DeleteCheck(slips, invoices, images, scanJobs, audits, visits, outstanding, keepUntil, List.copyOf(warnings));
    }

    private static long count(Map<String, Object> row, String key) {
        Object v = row.get(key);
        return v instanceof Number n ? n.longValue() : 0L;
    }

    /**
     * 顧客写真を更新。**null / 空 = 全部消す**、という意味で通す。
     *
     * <p>以前は {@code updateById} を使っていたが、**MyBatis Plus は null を SET 句から落とす**ので
     * 「最後の 1 枚を消す」が効かなかった。前端は空配列を null にして送る
     * （{@code imageCompress.ts} の {@code serializePhotos}）ため、
     * <b>画面は「写真を削除しました」と出るのに DB は無傷</b>、開き直すと写真が戻る、という状態だった
     * （2026-08-16 実測: 2 枚→1 枚は効くのに 1 枚→0 枚だけ効かない）。</p>
     *
     * <p>直し方は同じファイルの支払条件 3 列と揃える — <b>UpdateWrapper で列を明示</b>すれば
     * null でも SET 句に載る。前端だけ直すと curl や将来の呼び出しが同じ穴に落ちるので後端で塞ぐ。</p>
     */
    public void updatePhoto(Long id, String photo) {
        Customer customer = customerMapper.selectById(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);
        customerMapper.update(null,
                new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                        .eq("id", id)
                        .set("photo", photo)
                        .set("updated_at", LocalDateTime.now()));
    }

    // ========== 検索 ==========

    /**
     * 顧客名あいまい検索の総件数。
     * V11/F4: 直接ヒット（統合済みは SQL 側で除外）＋ 旧名・旧車号でしか引けない
     * 統合先の件数。<strong>searchByNamePaged が返す集合と必ず一致する</strong> —
     * 一致していないと最終ページが空になったり件数表示が嘘になる。
     */
    @Transactional(readOnly = true)
    public int countByName(String keyword) {
        return customerMapper.countByName(keyword) + resolveFormerNameHits(keyword).size();
    }

    /**
     * 顧客名あいまい検索（ページング）。
     *
     * <p>V11/F4: 統合すると統合元は SQL 側の {@code merged_into_customer_id IS NULL}
     * で消えるが、現場は旧名で探し続ける。旧名で一致した分は
     * <strong>統合先（本人）</strong>に解決して直接ヒットの後ろに連結し、
     * 「旧: ○○」の印を付ける。</p>
     *
     * <p>ページングの並び: [直接ヒット（last_transaction_at DESC）] → [旧名ヒット]。
     * 旧名ヒットのうち直接ヒットにも出る顧客は除いてあるので重複しない。</p>
     */
    @Transactional(readOnly = true)
    public List<CustomerDTO> searchByNamePaged(String keyword, int page, int size) {
        int safePage = Math.max(page, 0);
        int safeSize = Math.max(size, 1);
        int offset = safePage * safeSize;

        List<CustomerDTO> results = new ArrayList<>();
        int directTotal = customerMapper.countByName(keyword);
        if (offset < directTotal) {
            customerMapper.searchByNamePaged(keyword, safeSize, offset).stream()
                    .map(this::toDTO)
                    .forEach(results::add);
        }
        if (results.size() < safeSize) {
            appendFormerHitsForPage(results, resolveFormerNameHits(keyword), offset, directTotal, safeSize);
        }
        fillContactEvidence(results);
        return results;
    }

    // ================================================================
    // 旧名・旧車号（統合前の識別子）の解決 — 全検索ブランチ共通
    //
    // 名前または車号を受け取る検索は【すべて】ここを通す。1ブランチだけ配線して
    // 「直したつもり」になったのが F4 の最初の取りこぼしだった:
    // ?q= だけ配線し、顧客管理画面が実際に叩く ?name= を素通ししていた。
    // 新しい検索経路を足すときは必ずこの解決を通すこと
    // （CustomerSearchFormerIdentityGuardTest が未配線を検出して落ちる）。
    // ================================================================

    /**
     * 旧識別子ヒットの解決 — <strong>唯一の実装</strong>。
     *
     * <p>共通の責務: ① 統合先ごとに1件へ重複排除 ② 統合先が現役（さらに統合されていない）
     * ことの確認 ③ ブランチ固有の残存判定 ④「旧: ○○」の印付け。</p>
     *
     * @param candidates       ブランチの識別子条件で引いた旧識別子行
     * @param retainTargetIds  解決後の統合先IDのうち<strong>返してよいもの</strong>を返す関数。
     *                         ブランチごとの重複排除・併用フィルタはここに閉じ込める。
     */
    private List<FormerIdentityHit> resolveFormerIdentityHits(
            List<CustomerFormerIdentity> candidates,
            UnaryOperator<List<Long>> retainTargetIds) {
        if (candidates == null || candidates.isEmpty()) {
            return List.of();
        }

        // 1) customer_id で重複排除しつつ、統合先が現役であることを確認
        Map<Long, FormerIdentityHit> byTargetId = new LinkedHashMap<>();
        for (CustomerFormerIdentity fi : candidates) {
            if (fi.getCustomerId() == null || byTargetId.containsKey(fi.getCustomerId())) {
                continue;
            }
            Customer target = customerMapper.selectById(fi.getCustomerId());
            // 統合先がさらに統合されている・消えている場合は出さない（辿り先が現役でない）
            // 休眠档は候補に出さない（V149・大王「録入ページの候補に出ない」）。旧識別子で引いても同じ
            if (target == null || isMerged(target) || target.getDormantAt() != null) {
                continue;
            }
            byTargetId.put(fi.getCustomerId(), new FormerIdentityHit(target, fi));
        }
        if (byTargetId.isEmpty()) {
            return List.of();
        }

        // 2) ブランチ固有の残存判定（重複排除・併用フィルタ）
        List<Long> keep = retainTargetIds.apply(new ArrayList<>(byTargetId.keySet()));
        byTargetId.keySet().retainAll(keep == null ? Set.of() : new HashSet<>(keep));
        return new ArrayList<>(byTargetId.values());
    }

    /**
     * 名前欄・車号欄が分かれている画面（高級検索）向けの解決。
     * 識別子入力が1つも無ければ旧識別子は引かない — 絞り込みの手がかりが無いのに
     * 旧識別子を総なめするのは誤爆でしかない。
     */
    private List<FormerIdentityHit> resolveFormerIdentityHits(
            String cleanName, String cleanPlateNo, UnaryOperator<List<Long>> retainTargetIds) {
        if (cleanName == null && cleanPlateNo == null) {
            return List.of();
        }
        return resolveFormerIdentityHits(
                formerIdentityMapper.searchByFormerIdentity(cleanName, cleanPlateNo), retainTargetIds);
    }

    /**
     * 1つの入力欄（名前 OR 車号）で引く経路の解決。{@code ?q=} と {@code ?q=&region=} が使う。
     *
     * <p>直接ヒットとの重複判定は Java で書き直さず、SQL の同じ述語
     * （{@link CustomerMapper#filterIdsMatchingName}）に委ねる —
     * 拼音・ふりがな・大文字小文字の扱いを二重実装するとズレるため。</p>
     */
    private List<FormerIdentityHit> resolveFormerNameHits(String keyword) {
        return resolveFormerIdentityHits(
                formerIdentityMapper.searchByKeyword(keyword),
                ids -> minus(ids, customerMapper.filterIdsMatchingName(ids, keyword)));
    }

    /** 旧識別子ヒットを結果末尾に連結（非ページング経路） */
    private void appendFormerHits(List<CustomerDTO> results, List<FormerIdentityHit> formerHits) {
        for (FormerIdentityHit hit : formerHits) {
            results.add(hit.toMarkedDto());
        }
    }

    /**
     * 旧識別子ヒットでページの残り枠を埋める（ページング経路）。
     *
     * <p>並びは [直接ヒット] → [旧識別子ヒット] で固定。総件数は
     * 「直接ヒット数 + 旧識別子ヒット数」なので、この詰め方だと
     * <strong>返却行の総和が総件数と必ず一致する</strong>（最終ページが空になったり
     * 件数表示が嘘になったりしない）。</p>
     */
    private void appendFormerHitsForPage(List<CustomerDTO> results, List<FormerIdentityHit> formerHits,
                                         long offset, long directTotal, long size) {
        for (long i = Math.max(0, offset - directTotal);
             i < formerHits.size() && results.size() < size; i++) {
            results.add(formerHits.get((int) i).toMarkedDto());
        }
    }

    /** base から remove を除いた並び（順序保持） */
    private static List<Long> minus(List<Long> base, List<Long> remove) {
        if (base == null || base.isEmpty()) return List.of();
        if (remove == null || remove.isEmpty()) return base;
        Set<Long> drop = new HashSet<>(remove);
        return base.stream().filter(id -> !drop.contains(id)).collect(Collectors.toList());
    }

    /** 既に結果に出ている顧客ID（非ページング経路の重複排除に使う） */
    private static List<Long> idsOf(List<CustomerDTO> results) {
        return results.stream()
                .map(CustomerDTO::getId)
                .filter(Objects::nonNull)
                .collect(Collectors.toList());
    }

    /** 旧名・旧車号で解決した1件（統合先の現在値 + 一致した旧識別子） */
    private final class FormerIdentityHit {
        private final Customer target;
        private final com.scrapmetalrecycling.entity.CustomerFormerIdentity identity;

        private FormerIdentityHit(Customer target,
                                  com.scrapmetalrecycling.entity.CustomerFormerIdentity identity) {
            this.target = target;
            this.identity = identity;
        }

        private CustomerDTO toMarkedDto() {
            CustomerDTO dto = toDTO(target);
            dto.setMatchedFormerIdentity(true);
            dto.setFormerName(identity.getFormerName());
            dto.setFormerPlateNo(identity.getFormerPlateNo());
            return dto;
        }
    }

    /** 車号完全一致検索（CustomerManagement + SlipForm 共通） */
    /**
     * 「いつも○○」と言ってよいか。言えないなら null。
     *
     * <p><b>過半に満たないものを「いつも」と出すと、見分けの材料どころか誤認の材料になる。</b>
     * 1 回しか来ていない客に「いつも銅」と出せば、それは単に「前回」であって癖ではない。
     * 実測では 2 回以上来た客の 94.6% が過半を占める品目を持つので、
     * この線を引いても大半の客には出る。</p>
     */
    static String pickUsualProduct(String productName, int hits, int total) {
        if (productName == null || productName.isBlank()) return null;
        if (total < 2) return null;          // 1 回きりは「いつも」ではない
        if (hits * 2 < total) return null;   // 過半に満たない
        return productName;
    }

    /**
     * 候補一覧に「いつも持ってくる品目」を詰める。
     *
     * <p>車号を打った直後の候補は多くても数十件なので、その場でまとめて集計する
     * （実測 5 件で 1.5ms）。<b>顧客一覧 9,000 行の経路では呼ばない</b> — あちらに必要な値ではないし、
     * 毎回の集計が効いてくる。</p>
     */
    private void fillUsualProducts(List<CustomerDTO> candidates) {
        if (candidates == null || candidates.isEmpty()) return;
        List<Long> ids = candidates.stream()
                .map(CustomerDTO::getId).filter(java.util.Objects::nonNull)
                .distinct().collect(Collectors.toList());
        if (ids.isEmpty()) return;
        Map<Long, String> byId = new java.util.HashMap<>();
        // Phase 0（vehicle-plate-customer-matching）: 9/1 リセット後も archive_YYYYMMDD へ
        // 只読で広げた集計を使う。行の形（customer_id/product_name/hits/total）は
        // customerMapper.findUsualProducts と完全に同じなので、下のループは変更不要
        for (Map<String, Object> row : customerHistoryMapper.usualProducts(ids)) {
            Long cid = ((Number) row.get("customer_id")).longValue();
            String name = (String) row.get("product_name");
            int hits = ((Number) row.get("hits")).intValue();
            int total = ((Number) row.get("total")).intValue();
            String usual = pickUsualProduct(name, hits, total);
            if (usual != null) byId.put(cid, usual);
        }
        candidates.forEach(c -> c.setUsualProduct(byId.get(c.getId())));
    }

    /** 車号候補の少数件だけに主担当と画像の有無を一括で詰める（一覧全件では呼ばない）。 */
    /**
     * 候補・詳細の「売り先の実態」（hasSales）を<b>一括で</b>埋める。作廃でない販売伝票、または作廃でない出荷
     * （売掛の元。出荷は伝票を経ずに建てられる）が 1 件でもある客。例外は握りつぶさない（トランザクション内で
     * 握ると PostgreSQL の中止状態のまま以降の文が全部落ちる）。一覧系の素の toDTO には載せない（null）。
     */
    private void fillHasSales(List<CustomerDTO> candidates) {
        if (jdbcTemplate == null) return;
        List<Long> ids = candidates.stream().map(CustomerDTO::getId).filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return;
        String marks = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        Object[] args = new Object[ids.size() * 2];
        for (int k = 0; k < ids.size(); k++) { args[k] = ids.get(k); args[ids.size() + k] = ids.get(k); }
        java.util.Set<Long> withSales = new java.util.HashSet<>(jdbcTemplate.queryForList(
                "SELECT customer_id FROM slips WHERE customer_id IN (" + marks + ") AND slip_type = 'SALE' "
                        + "AND COALESCE(status, 'SAVED') <> 'VOID' "
                        + "UNION SELECT customer_id FROM shipments WHERE customer_id IN (" + marks + ") "
                        + "AND status <> 'voided'", Long.class, args));
        for (CustomerDTO dto : candidates) dto.setHasSales(dto.getId() != null && withSales.contains(dto.getId()));
    }

    /** 付款方式の既定値の根拠（Q-20261008-18）。主档の既定は読まず、収購の月結が履歴に 1 枚でもあるかだけ。 */
    private void fillHasMonthlyHistory(List<CustomerDTO> candidates) {
        // 古い純単体テストは履歴 Mapper を渡さずに組み立てる。Spring 実行時は必須 bean（fillContactEvidence の jdbcTemplate と同じ守り）
        if (customerHistoryMapper == null) return;
        List<Long> ids = candidates.stream().map(CustomerDTO::getId).filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return;
        java.util.Set<Long> monthly = customerHistoryMapper.monthlyPurchaseCustomerIds(ids);
        for (CustomerDTO dto : candidates) dto.setHasMonthlyHistory(dto.getId() != null && monthly.contains(dto.getId()));
        fillPaymentDefaultConfirmed(ids, candidates);
    }

    /** 「この会社の支払は月結／現金」を操作員が一度判断した（customer_events に PAYMENT_DEFAULT がある）か。判断済みの客には二度と聞かない。 */
    private void fillPaymentDefaultConfirmed(List<Long> ids, List<CustomerDTO> candidates) {
        if (jdbcTemplate == null) return;
        String marks = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        java.util.Set<Long> confirmed = new java.util.HashSet<>(jdbcTemplate.queryForList(
                "SELECT DISTINCT customer_id FROM customer_events WHERE event_type = 'PAYMENT_DEFAULT' AND customer_id IN (" + marks + ")",
                Long.class, ids.toArray()));
        for (CustomerDTO dto : candidates) dto.setPaymentDefaultConfirmed(dto.getId() != null && confirmed.contains(dto.getId()));
    }

    private void fillContactEvidence(List<CustomerDTO> candidates) {
        if (candidates == null || candidates.isEmpty()) return;
        fillHasSales(candidates);
        fillHasMonthlyHistory(candidates);
        // 古い純単体テストはこの任意表示用 JDBC 依存を渡さず CustomerService を直接組み立てる。
        // Spring 実行時は必須 bean なので null にならない。候補検索の本体を壊さず表示材料だけ省く。
        if (jdbcTemplate == null) return;
        List<Long> ids = candidates.stream().map(CustomerDTO::getId).filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return;
        String marks = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        Map<Long, Map<String, Object>> evidence = new HashMap<>();
        try {
            jdbcTemplate.query("SELECT c.id, cc.name AS contact_name, cc.phone AS contact_phone, "
                            + "(NULLIF(c.photo, '') IS NOT NULL OR EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = c.id AND COALESCE(OCTET_LENGTH(d.image_bytes), 0) > 0)) AS has_images, "
                            + "EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = c.id AND d.contact_id IS NULL AND d.side = 'FRONT' AND COALESCE(OCTET_LENGTH(d.image_bytes), 0) > 0) AS has_front, "
                            + "EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = c.id AND d.contact_id IS NULL AND d.side = 'BACK' AND COALESCE(OCTET_LENGTH(d.image_bytes), 0) > 0) AS has_back, "
                            + "NULLIF(BTRIM(c.phone), '') IS NOT NULL AS phone_present, "
                            + "EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = c.id AND "
                            + StoredFrontDocumentEligibility.forMode(false) + ") AS reusable_live, "
                            + "EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = c.id AND "
                            + StoredFrontDocumentEligibility.forMode(true) + ") AS reusable_test "
                            + "FROM customers c LEFT JOIN customer_contacts cc ON cc.customer_id = c.id AND cc.is_primary "
                            + "WHERE c.id IN (" + marks + ")",
                    (org.springframework.jdbc.core.RowCallbackHandler) rs -> evidence.put(rs.getLong("id"), Map.of(
                            "name", Objects.toString(rs.getString("contact_name"), ""),
                            "phone", Objects.toString(rs.getString("contact_phone"), ""),
                            "images", rs.getBoolean("has_images"),
                            "front", rs.getBoolean("has_front"), "back", rs.getBoolean("has_back"),
                            "phonePresent", rs.getBoolean("phone_present"),
                            "reusableLive", rs.getBoolean("reusable_live"),
                            "reusableTest", rs.getBoolean("reusable_test"))), ids.toArray());
        } catch (RuntimeException error) {
            // 主流程は車号候補を返すこと。ローリング中の未移行DB等で補助材料だけ欠けても止めない。
            log.warn("車号候補の連絡先補助情報を読めませんでした candidates={} type={} message={}",
                    ids.size(), error.getClass().getSimpleName(), error.getMessage());
            return;
        }
        // 粗い SQL は上限（それで落ちる客は確かに使えない）。通った客だけ、押した後と同じ判定で絞り直す。
        // 🔴 A 審査 c349: 1 人ずつ preview（画像を運んでデコード）すると 50 人で約 2 秒。一括・画像を運ばない判定で 1 回だけ読む
        Map<Long, String[]> refined = Map.of();
        if (storedFrontDocuments != null) {
            List<Long> refine = candidates.stream().filter(c -> !Boolean.TRUE.equals(c.getCorporate()))
                    .filter(c -> { var r = evidence.get(c.getId()); return r != null && Boolean.TRUE.equals(r.get("front"))
                            && (Boolean.TRUE.equals(r.get("reusableLive")) || Boolean.TRUE.equals(r.get("reusableTest"))); })
                    .map(CustomerDTO::getId).distinct().toList();
            if (!refine.isEmpty()) {
                try {
                    refined = storedFrontDocuments.candidateReasons(refine);
                } catch (RuntimeException error) {
                    log.warn("候補の写し再利用の予告を読めませんでした candidates={} type={}", refine.size(), error.getClass().getSimpleName());
                }
            }
        }
        for (CustomerDTO candidate : candidates) {
            Map<String, Object> row = evidence.get(candidate.getId());
            if (row == null) continue;
            candidate.setPrimaryContactName(emptyToNull((String) row.get("name")));
            candidate.setPrimaryContactPhone(emptyToNull((String) row.get("phone")));
            candidate.setHasRelatedImages((Boolean) row.get("images"));
            boolean requiresContact = Boolean.TRUE.equals(candidate.getCorporate());
            Boolean reusableLive = (Boolean) row.get("reusableLive");
            Boolean reusableTest = (Boolean) row.get("reusableTest");
            String reasonLive = null;
            String reasonTest = null;
            String[] reasons = requiresContact ? null : refined.get(candidate.getId());
            if (reasons != null) {
                // 粗い SQL で通った側だけ絞り直す（粗い SQL で落ちた側はそのまま false・理由は出さない）
                if (Boolean.TRUE.equals(reusableLive)) { reasonLive = reasons[0]; reusableLive = reasonLive == null; }
                if (Boolean.TRUE.equals(reusableTest)) { reasonTest = reasons[1]; reusableTest = reasonTest == null; }
            }
            candidate.setCounterEvidence(new CustomerDTO.CounterEvidence(
                    requiresContact ? null : (Boolean) row.get("front"),
                    requiresContact ? null : (Boolean) row.get("back"),
                    requiresContact ? null : (Boolean) row.get("phonePresent"),
                    requiresContact ? null : reusableLive,
                    requiresContact ? null : reusableTest, requiresContact,
                    requiresContact ? null : reasonLive, requiresContact ? null : reasonTest));
        }
        fillIdDocumentNames(candidates);
    }

    /**
     * 🔴 候補に存档の表面の写しの氏名と、客名との関係を添える（大王 2026-10-12 問答卡「照这个做」）。
     * 個人だけ（法人は運転手ごとの写しなので別の経路）。読み取りの氏名は確認済みの {@code id_name}、無ければ OCR の氏名。
     * 補助情報なので読めなくても候補は返す。
     */
    private void fillIdDocumentNames(List<CustomerDTO> candidates) {
        if (jdbcTemplate == null) return;
        List<Long> ids = candidates.stream().filter(c -> !Boolean.TRUE.equals(c.getCorporate()))
                .map(CustomerDTO::getId).filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return;
        String marks = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        Map<Long, String> names = new HashMap<>();
        java.util.Set<Long> birthConflicts = new java.util.HashSet<>();
        try {
            jdbcTemplate.query("SELECT DISTINCT ON (d.customer_id) d.customer_id, "
                            + "COALESCE(NULLIF(BTRIM(d.id_name), ''), NULLIF(BTRIM(d.ocr_json::json->>'name'), '')) AS id_name, "
                            // 証件と主档の生年月日が両方あって食い違う（10-10 自動転記の護栏と同じ物差し）。写しの日付は確認済みの
                            // id_birth_date、無ければ V96 以前の写しの OCR の birthDate（V116 と同じ）。YYYY-MM-DD の文字で比べる ——
                            // 在り得ない日付を ::date にすると 1 枚のせいで候補の照会ごと落ちるので、型変換はしない
                            + "(" + ID_BIRTH_TEXT_SQL.formatted("d") + " IS NOT NULL AND m.birth_date IS NOT NULL "
                            + "AND " + ID_BIRTH_TEXT_SQL.formatted("d") + " <> m.birth_date::text) AS birth_conflict "
                            + "FROM customer_id_documents d JOIN customers m ON m.id = d.customer_id "
                            + "WHERE d.customer_id IN (" + marks + ") AND d.side = 'FRONT' "
                            + "AND d.contact_id IS NULL AND NOT COALESCE(d.is_test, false) "
                            + "ORDER BY d.customer_id, d.created_at DESC, d.id DESC",
                    (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                        String name = rs.getString("id_name");
                        if (name == null) return;
                        names.put(rs.getLong("customer_id"), name);
                        if (rs.getBoolean("birth_conflict")) birthConflicts.add(rs.getLong("customer_id"));
                    }, ids.toArray());
        } catch (RuntimeException error) {
            log.warn("候補の証明書の氏名を読めませんでした candidates={} type={} message={}",
                    ids.size(), error.getClass().getSimpleName(), error.getMessage());
            return;
        }
        for (CustomerDTO candidate : candidates) {
            String idName = names.get(candidate.getId());
            if (idName == null || Boolean.TRUE.equals(candidate.getCorporate())) continue;
            candidate.setIdDocumentName(idName);
            candidate.setIdNameRelation(idNameRelation(candidate.getName(), idName, birthConflicts.contains(candidate.getId())));
        }
    }

    /**
     * 写しの生年月日を YYYY-MM-DD の文字で（{@code %s} は customer_id_documents の別名）。確認済みの {@code id_birth_date}、
     * 無ければ OCR の {@code birthDate}（形が YYYY-MM-DD のときだけ・V116 の凍結と同じ取り方）。候補と運転手の生年月日の護栏で共用
     */
    static final String ID_BIRTH_TEXT_SQL = "COALESCE(%1$s.id_birth_date::text, CASE WHEN (%1$s.ocr_json::jsonb ->> 'birthDate') ~ '^\\d{4}-\\d{2}-\\d{2}$' "
            + "THEN %1$s.ocr_json::jsonb ->> 'birthDate' END)";

    /**
     * 客名と証件の氏名の関係（{@link CustomerDTO#getIdNameRelation()}）。同じ人かどうかは柜台の認人と同じ物差しで測る ——
     * 異体字・空白・全半角を畳んだ {@code CounterDocumentMatch.foldedIdentityKey}、姓→全名は語の境界つき {@code CounterSurname.expandsAtWordBoundary}。
     */
    static String idNameRelation(String customerName, String idName) {
        return idNameRelation(customerName, idName, false);
    }

    /**
     * @param birthConflict 写しと档案の生年月日が両方あって食い違う。名前が直せる関係（NOTATION／EXPANDS）でも
     *                      {@code BIRTH_MISMATCH} にして直す釦を出さない —— 自動転記の「生年月日が違えば改めない」と同じ護栏（大王 2026-10-10）
     */
    static String idNameRelation(String customerName, String idName, boolean birthConflict) {
        String relation = nameRelation(customerName, idName);
        return birthConflict && ("NOTATION".equals(relation) || "EXPANDS".equals(relation)) ? "BIRTH_MISMATCH" : relation;
    }

    private static String nameRelation(String customerName, String idName) {
        if (idName == null || idName.isBlank()) return null;
        String a = com.scrapmetalrecycling.util.CounterDocumentMatch.foldedIdentityKey(customerName);
        String b = com.scrapmetalrecycling.util.CounterDocumentMatch.foldedIdentityKey(idName);
        if (!a.isEmpty() && a.equals(b))
            return Objects.toString(customerName, "").strip().equals(idName.strip()) ? "SAME" : "NOTATION";
        if (com.scrapmetalrecycling.util.CounterSurname.expandsAtWordBoundary(customerName, idName)) return "EXPANDS";
        return "DIFFERENT";
    }

    /**
     * 候補一覧を「archive を含めた直近12か月の来店回数」で並べ直す
     * （Phase 0, vehicle-plate-customer-matching, 2026-09-04）。
     *
     * <h2>なぜ要るか</h2>
     * <p>2026-09-01 のリセットで {@code customers.total_transactions / last_transaction_at} が
     * 0 に戻り、{@code findByExactPlateNo} の {@code ORDER BY total_transactions DESC} は
     * ほぼ全員が同点＝物理順（実質ランダム）になった。撞号（同じ4桁車号に複数客）の候補が
     * 毎回違う順で出ると、開単のたびにまた「あなたはどなたですか」を問い直すことになる
     * （本番実測: 活きている顧客の67%が撞号車号にぶら下がる）。</p>
     *
     * <h2>約束</h2>
     * <ul>
     *   <li><b>{@code customers.total_transactions/last_transaction_at} には一切書き戻さない</b>
     *       —— 9/1 リセットの裁定（アーカイブして隠す）を上書きしない。並び順の材料にするだけ。</li>
     *   <li><b>安定ソート。</b> archive にも記録が無い客同士（{@code visitCount12m=0}）は
     *       元の並び（= 9/1 以降の実績を反映した既存 SQL の順）をそのまま保つ
     *       —— この機能が無くても今までどおり動くべきだから。</li>
     * </ul>
     */
    private void fillHistoryPriors(List<CustomerDTO> candidates) {
        if (candidates == null || candidates.size() < 2) return; // 候補1件以下は並べ替える意味が無い
        List<Long> ids = candidates.stream()
                .map(CustomerDTO::getId).filter(java.util.Objects::nonNull)
                .distinct().collect(Collectors.toList());
        if (ids.isEmpty()) return;
        Map<Long, CustomerHistoryMapper.Prior> priors = customerHistoryMapper.priors(ids);
        int totalVisits = priors.values().stream()
                .mapToInt(CustomerHistoryMapper.Prior::visitCount12m).sum();
        for (CustomerDTO c : candidates) {
            CustomerHistoryMapper.Prior prior = c.getId() == null
                    ? CustomerHistoryMapper.Prior.EMPTY
                    : priors.getOrDefault(c.getId(), CustomerHistoryMapper.Prior.EMPTY);
            c.setVisitCount12m(prior.visitCount12m());
            c.setLastVisitAt(prior.lastVisitAt());
            c.setUsualWeekday(prior.usualWeekday());
            c.setPlateShare(totalVisits > 0 ? (double) prior.visitCount12m() / totalVisits : null);
        }
        candidates.sort(Comparator
                .comparingInt(CustomerDTO::getVisitCount12m).reversed()
                .thenComparing(CustomerDTO::getLastVisitAt, Comparator.nullsLast(Comparator.reverseOrder())));
    }

    /**
     * 🔴 開単の車号候補（大王 2026-10-22・裁定 107「没有图片就当失败的…不要让我查出来」）:
     * 証件の写し（画像）を 1 枚も持たない<b>個人</b>を候補から外す（{@link #searchByPlateNo(String)} の後に掛ける）。
     * 法人（{@code corporate}）・売り先（{@code isSalesPartner} または販売の実績あり）は今まで通り出す。
     * <b>消さずに隠すだけ</b> —— {@code searchByPlateNo} を直に呼ぶ経路（伝票の控え照合・作成競合の回復）と顧客管理は全員を引く。
     * 隠された老客も、柜台で証件を読めば認人／新規作成の経路で通る（この候補一覧を通らない）。
     */
    @Transactional(readOnly = true)
    public List<CustomerDTO> searchSlipPlateCandidates(String plateNo) {
        return hideIndividualsWithoutIdImage(searchByPlateNo(plateNo));
    }

    /**
     * 開単の名前検索で見る直接ヒットの上限（隠した後で数え直すため、頁ごとではなく一度に読む）。
     * 本番実測（2026-10-22・A 窓）で「a」3,258 件・「田」655 件当たる —— 500 を超えた分は
     * searchByNamePaged の並び（last_transaction_at DESC）の末尾＝最後の取引がいちばん古い客が候補から落ちる。開単は名前を絞って打つ前提で、これは受け入れた（A 窓）。
     */
    static final int SLIP_NAME_CANDIDATE_CAP = 500;
    /** 候補に添える「開いた車」の 1 客あたりの上限 */
    static final int PLATE_HISTORY_CAP = 50;

    /**
     * 🔴 開単の名前検索（大王 2026-10-22 問答卡「也藏掉」・裁定 107）: 車号候補と同じ判定
     * {@link #hideIndividualsWithoutIdImage} で、証件の写しを持たない個人を外す。
     * 頁ごとに隠すと件数と「続きあり」が狂う（最初の 50 件が全部隠れると「該当なし」に見える）ので、
     * 先に上限 {@value #SLIP_NAME_CANDIDATE_CAP} 件まで読んで隠し、残りを頁に切る。件数は隠した後の数。
     * 顧客管理・名寄せ・伝票の付け替えは旗なしで {@link #searchByNamePaged} を通る＝今まで通り全員。
     */
    @Transactional(readOnly = true)
    public SlipNameCandidates searchSlipNameCandidates(String keyword, int page, int size) {
        List<CustomerDTO> visible = hideIndividualsWithoutIdImage(searchByNamePaged(keyword, 0, SLIP_NAME_CANDIDATE_CAP));
        int safeSize = Math.max(size, 1);
        int from = Math.min(Math.max(page, 0) * safeSize, visible.size());
        int to = Math.min(from + safeSize, visible.size());
        List<CustomerDTO> pageRows = new ArrayList<>(visible.subList(from, to));
        fillPlateHistory(pageRows);
        return new SlipNameCandidates(pageRows, visible.size());
    }

    /**
     * 頁の客に「開いた車」を添える（大王 2026-11-04 問答卡）。読めなければ添えない＝画面は今まで通りで、候補も一覧も止めない。
     * 🔴 同じ取引の中で読む物の<b>最後</b>に呼ぶ（PostgreSQL は 1 文失敗すると以後の文も通らない）。
     */
    private void fillPlateHistory(List<CustomerDTO> rows) {
        List<Long> ids = rows.stream().map(CustomerDTO::getId).filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return;
        try {
            Map<Long, List<PlateHistoryMerger.Use>> uses = new HashMap<>();
            for (Map<String, Object> row : customerMapper.findSlipPlateUses(ids)) {
                Object lastAt = row.get("last_at");
                uses.computeIfAbsent(((Number) row.get("customer_id")).longValue(), id -> new ArrayList<>())
                        .add(new PlateHistoryMerger.Use((String) row.get("plate_no"), (String) row.get("plate_region"),
                                (String) row.get("plate_class"), (String) row.get("plate_kana"),
                                lastAt == null ? null : lastAt.toString().substring(0, Math.min(10, lastAt.toString().length())),
                                ((Number) row.get("use_count")).intValue()));
            }
            for (CustomerDTO row : rows) {
                String archiveRegion = row.getPlateRegion() != null && !row.getPlateRegion().isBlank() ? row.getPlateRegion() : row.getRegion();
                List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(uses.getOrDefault(row.getId(), List.of()),
                        new PlateHistoryMerger.Use(row.getPlateNo(), archiveRegion, row.getPlateClass(), row.getPlateKana(), null, 0));
                row.setPlateHistoryTotal(cars.size());
                row.setPlateHistory(new ArrayList<>(cars.subList(0, Math.min(PLATE_HISTORY_CAP, cars.size()))));
            }
        } catch (RuntimeException error) {
            log.warn("開いた車を読めませんでした customers={} type={} message={}",
                    ids.size(), error.getClass().getSimpleName(), error.getMessage());
        }
    }

    public record SlipNameCandidates(List<CustomerDTO> data, int totalCount) {}

    /**
     * 裁定 107 の判定の唯一の置き場（車号候補・名前検索の両方がここを通る）。個人＝法人でない・売り先でない・販売の実績なし。
     * 画像の有無＝{@code customer_id_documents} に画像バイトが 1 行でもあるか（表裏・運転手を問わない・手動の顧客写真は数えない）。
     */
    private List<CustomerDTO> hideIndividualsWithoutIdImage(List<CustomerDTO> results) {
        if (results.isEmpty() || jdbcTemplate == null) return results;
        List<Long> individuals = results.stream()
                .filter(c -> !Boolean.TRUE.equals(c.getCorporate()) && !Boolean.TRUE.equals(c.getIsSalesPartner())
                        && !Boolean.TRUE.equals(c.getHasSales()))
                .map(CustomerDTO::getId).filter(Objects::nonNull).distinct().toList();
        if (individuals.isEmpty()) return results;
        Set<Long> withImage;
        try {
            String marks = String.join(",", java.util.Collections.nCopies(individuals.size(), "?"));
            withImage = new HashSet<>(jdbcTemplate.queryForList(
                    "SELECT DISTINCT customer_id FROM customer_id_documents WHERE customer_id IN (" + marks + ") "
                            + "AND COALESCE(OCTET_LENGTH(image_bytes), 0) > 0", Long.class, individuals.toArray()));
        } catch (RuntimeException error) {
            // 読めないときは隠さない（候補が出ないより、余計に出るほうが営業を止めない）
            log.warn("開単候補の証明書画像の有無を読めませんでした candidates={} type={} message={}",
                    individuals.size(), error.getClass().getSimpleName(), error.getMessage());
            return results;
        }
        results.removeIf(c -> c.getId() != null && individuals.contains(c.getId()) && !withImage.contains(c.getId()));
        return results;
    }

    @Transactional(readOnly = true)
    public List<CustomerDTO> searchByPlateNo(String plateNo) {
        // 精確匹配（= ではなく LIKE ではない）
        List<CustomerDTO> results = customerMapper.findByExactPlateNo(plateNo).stream()
                .map(this::toDTO)
                .collect(Collectors.toCollection(ArrayList::new));
        // 旧車号でも引けるようにする（統合で車号が変わっても現場は旧番号で探す）
        appendFormerHits(results, resolveFormerIdentityHits(
                null, emptyToNull(plateNo),
                ids -> minus(ids, idsOf(results))));
        // 🔴 Q-29: 档案の車号が空でも、最近の伝票がその車号の客は候補に出す（読むだけ）
        String cleanPlate = emptyToNull(plateNo);
        // この車号を最後に伝票で使った順（0 が最新）。下の並べ替えで来店回数より先に効かせる
        Map<Long, Integer> plateUseRank = new java.util.HashMap<>();
        if (cleanPlate != null) {
            Set<Long> seen = new HashSet<>(idsOf(results));
            for (Customer c : customerMapper.findBlankPlateByLatestSlipPlate(cleanPlate)) {
                if (seen.add(c.getId())) results.add(toDTO(c));
            }
            // 🔴 この車号で伝票を切ったことがある客は、档案の車号が何であっても<b>全員出す</b>（大王 2026-11-04「假如他有十个车…
            //    我二零二六就应该能把这人查出来」・11-02 の 184「一律不列」を覆す。档案 4298・今日 2026 の個人が開単で引けなかった）。
            //    個人が何台で来ても・法人の 2 台目でも同じ。打ち間違いの 1 枚で出た客は、その伝票を作廃すれば消える（作廃は数えない）。
            //    候補に居る客には、この車号で最後に切った日と車牌詳細を添え、並び順に使う
            if (!"0".equals(cleanPlate)) {
                for (java.util.Map<String, Object> u : customerMapper.findSlipPlateUsers(cleanPlate)) {
                    Long id = ((Number) u.get("customer_id")).longValue();
                    if (!seen.contains(id)) {
                        Customer c = customerMapper.selectById(id);
                        if (c == null) continue;
                        seen.add(id);
                        results.add(toDTO(c));
                    }
                    plateUseRank.putIfAbsent(id, plateUseRank.size());
                    results.stream().filter(r -> id.equals(r.getId())).forEach(r -> slipPlateUse(r, cleanPlate, u));
                }
            }
            // 🔴 0 で探した行も車牌は探した 0（大王 2026-11-06「0 号就只搜 0 号」・東光金属に 88-01 が出ていた）。他の車は名前で探したときだけ（192）
            markFormerPlateHits(results, cleanPlate);
        }
        fillUsualProducts(results);
        fillContactEvidence(results);
        fillHistoryPriors(results);
        // 🔴 車号で引いたのだから、候補の中で<b>この車号で最後に伝票を切った客</b>が一番上（大王 2026-10-12「我是查车…第一位应该显示
        //    6988这个车，这个客户的数据」）。この車号で切ったことの無い客は後ろで、来店先験の順を保つ（安定ソート）
        if (!plateUseRank.isEmpty()) {
            results.sort(Comparator.comparingInt(r -> plateUseRank.getOrDefault(r.getId(), Integer.MAX_VALUE)));
        }
        return results;
    }

    /** この車号で伝票を切った客の行に、探した車号・最後に切った日・その車の詳細を添える（档案は書かない）。 */
    private void slipPlateUse(CustomerDTO dto, String plateNo, java.util.Map<String, Object> row) {
        Object lastAt = row.get("last_at");
        dto.setSlipPlateLastUsedAt(lastAt == null ? null : lastAt.toString().substring(0, Math.min(10, lastAt.toString().length())));
        dto.setSlipPlateNo(plateNo);
        slipPlateDetails(dto, row);
    }

    /** 合併前の档案の車号で当たった行にも探した車号を添える（大王 2026-11-04 問答卡・31 で探して 7317 を見せない）。詳細は持たない。 */
    private void markFormerPlateHits(List<CustomerDTO> rows, String plateNo) {
        rows.stream()
                .filter(r -> Boolean.TRUE.equals(r.getMatchedFormerIdentity()) && plateNo.equals(r.getFormerPlateNo()))
                .forEach(r -> r.setSlipPlateNo(plateNo));
    }

    /** 顧客一覧の車号検索の頁に、開単の候補と同じ「探した車号」を添える（0 号は档案だけなので添えない）。 */
    private void fillSearchedPlate(List<CustomerDTO> rows, String plateNo) {
        if (plateNo == null || "0".equals(plateNo) || rows.isEmpty()) return;
        for (java.util.Map<String, Object> u : customerMapper.findSlipPlateUsers(plateNo)) {
            Long id = ((Number) u.get("customer_id")).longValue();
            rows.stream().filter(r -> id.equals(r.getId())).forEach(r -> slipPlateUse(r, plateNo, u));
        }
        markFormerPlateHits(rows, plateNo);
    }

    private void slipPlateDetails(CustomerDTO dto, java.util.Map<String, Object> row) {
        dto.setSlipPlateRegion(emptyToNull((String) row.get("plate_region")));
        dto.setSlipPlateClass(emptyToNull((String) row.get("plate_class")));
        dto.setSlipPlateKana(emptyToNull((String) row.get("plate_kana")));
        Object lastVisitor = row.get("last_visitor_contact_id");
        dto.setSlipPlateLastContactId(lastVisitor instanceof Number n ? n.longValue() : null);
    }

    /**
     * 売り先（買い手）一覧（F8-B1 — 販売伝票のクイック選択パネル用）。
     *
     * <p>販売時に 9000 件超の仕入先から探させないための専用経路。数十件しか無いので
     * ページングは付けない。統合済みは Mapper 側で除外済み。
     * 旧車号の回溯（{@code customer_former_identities}）は行わない — ここは検索ではなく
     * 「今使える売り先の一覧」なので、統合で消えた表記を出す意味が無い。</p>
     */
    @Transactional(readOnly = true)
    public List<CustomerDTO> listSalesPartners() {
        List<CustomerDTO> results = customerMapper.findSalesPartners().stream()
                .map(this::toDTO)
                .collect(Collectors.toCollection(ArrayList::new));
        fillContactEvidence(results);
        return results;
    }

    /**
     * 車号前方一致検索（F8/P3-5 — SlipForm の車号入力が4桁未満のとき使う）。
     *
     * <p>一連番号は最大4桁なので、1-3桁では完全一致が必ず空になる。
     * 前方一致で上位20件を返す。</p>
     *
     * <p>旧車号の回溯（{@code customer_former_identities}）は行わない —
     * あれは完全一致経路の救済であり、前方一致の候補提示には過剰。</p>
     */
    @Transactional(readOnly = true)
    public List<CustomerDTO> searchByPlateNoPrefix(String prefix) {
        if (prefix == null) return new ArrayList<>();
        // LIKE ワイルドカード（% _）を含む文字を落とす — 全件マッチ／注入の防止
        String sanitized = prefix.replaceAll("[^A-Za-z0-9-]", "");
        if (sanitized.isEmpty()) return new ArrayList<>();
        List<CustomerDTO> results = customerMapper.findByPlateNoPrefix(sanitized).stream()
                .map(this::toDTO)
                .collect(Collectors.toCollection(ArrayList::new));
        // 前方一致も候補一覧（4 桁未満の入力）。完全一致と同じ材料を出す
        fillUsualProducts(results);
        fillContactEvidence(results);
        fillHistoryPriors(results);
        return results;
    }

    /** Q-29: その客の最近の伝票の車号（新しい順・最大 5 つ）。档案の車号が空の客を名前で選んだときの車号枠の補完に使う。 */
    @Transactional(readOnly = true)
    public List<String> recentPlateNos(Long customerId) {
        if (customerId == null) return new ArrayList<>();
        return new ArrayList<>(customerMapper.recentSlipPlateNos(customerId));
    }

    /** 後方互換: findByExactPlateNo */
    @Transactional(readOnly = true)
    public List<CustomerDTO> findByExactPlateNo(String plateNo) {
        return searchByPlateNo(plateNo);
    }

    /**
     * 高級組み合わせ検索（車号完全一致 + 名前あいまい + 地域 + 時間範囲）。
     * ページング無し版（{@code GET /customers/search?name=} — 出荷伝票の顧客補完が使う）。
     */
    @Transactional(readOnly = true)
    public List<CustomerDTO> advancedSearch(String plateNo, String name, String region,
                                             LocalDateTime dateFrom, LocalDateTime dateTo) {
        String cleanPlateNo = emptyToNull(plateNo);
        String cleanName = emptyToNull(name);
        String cleanRegion = emptyToNull(region);

        List<CustomerDTO> results = customerMapper.advancedSearch(
                cleanPlateNo, cleanName, cleanRegion, dateFrom, dateTo
        ).stream().map(this::toDTO).collect(Collectors.toCollection(ArrayList::new));

        // 旧名・旧車号ヒットも併用フィルタ（地域・期間）を統合先の現在値で満たすこと
        appendFormerHits(results, resolveFormerIdentityHits(
                cleanName, cleanPlateNo,
                ids -> minus(
                        retainMatchingNonIdentity(ids, cleanRegion, null, null, dateFrom, dateTo, null, null, null),
                        idsOf(results))));
        return results;
    }

    /** 地域検索 */
    @Transactional(readOnly = true)
    public List<CustomerDTO> searchByRegion(String region) {
        LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
        wrapper.isNull(Customer::getMergedIntoCustomerId);
        wrapper.isNull(Customer::getDormantAt);   // 休眠档は既定の一覧／検索に出さない（V149）
        wrapper.eq(Customer::getRegion, region);
        wrapper.orderByDesc(Customer::getLastTransactionAt);
        return customerMapper.selectList(wrapper).stream()
                .map(this::toDTO)
                .collect(Collectors.toList());
    }

    /** 地域+キーワード検索（{@code GET /customers/search?q=&region=}） */
    @Transactional(readOnly = true)
    public List<CustomerDTO> searchByRegionAndKeyword(String region, String keyword) {
        List<CustomerDTO> results = customerMapper.searchByRegionAndKeyword(region, keyword).stream()
                .map(this::toDTO)
                .collect(Collectors.toCollection(ArrayList::new));

        // キーワードは名前 OR 車号の1欄なので ?q= と同じ候補取得。地域フィルタは統合先の現在値で判定
        String cleanRegion = emptyToNull(region);
        appendFormerHits(results, resolveFormerIdentityHits(
                formerIdentityMapper.searchByKeyword(keyword),
                ids -> minus(
                        retainMatchingNonIdentity(ids, cleanRegion, null, null, null, null, null, null, null),
                        idsOf(results))));
        return results;
    }

    @Transactional(readOnly = true)
    public List<String> getAllRegions() {
        return customerMapper.findAllRegions();
    }

    @Transactional(readOnly = true)
    public List<String> getAllPlateRegions() {
        LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
        wrapper.isNotNull(Customer::getPlateRegion)
               .ne(Customer::getPlateRegion, "")
               .select(Customer::getPlateRegion)
               .groupBy(Customer::getPlateRegion)
               .orderByAsc(Customer::getPlateRegion);
        return customerMapper.selectList(wrapper).stream()
                .map(Customer::getPlateRegion)
                .distinct()
                .collect(Collectors.toList());
    }

    // ========== 顧客詳細・統計 ==========

    /** 顧客詳細情報（基本情報 + 取引統計 + 月別推移 + 品目構成） */
    @Transactional(readOnly = true)
    public CustomerDetailDTO getCustomerDetail(Long id) {
        Customer customer = customerMapper.selectById(id);
        if (customer == null) throw new ResourceNotFoundException("客户未找到: " + id);

        // 取引統計
        Map<String, Object> stats = customerMapper.getCustomerStats(id);
        CustomerQuantityAnalysis.Detail quantityAnalysis = new CustomerQuantityAnalysis(jdbcTemplate).detail(customer);

        // 月別推移
        List<Map<String, Object>> monthlyRaw = customerMapper.getCustomerMonthlyStats(id);
        List<CustomerDetailDTO.MonthlyStatItem> monthlyTrend = monthlyRaw.stream()
                .map(m -> CustomerDetailDTO.MonthlyStatItem.builder()
                        .month(String.valueOf(m.get("month")))
                        .txCount(((Number) m.get("tx_count")).intValue())
                        .totalAmount(toBigDecimal(m.get("total_amount")))
                        .totalWeight(toBigDecimal(m.get("total_weight")))
                        .quantityBreakdown(quantityAnalysis.months()
                                .getOrDefault((String) m.get("month"), new CustomerQuantityAnalysis.Aggregate()).quantities())
                        .build())
                .collect(Collectors.toList());

        // 品目構成
        List<Map<String, Object>> productRaw = customerMapper.getCustomerProductStats(id);
        List<CustomerDetailDTO.ProductStatItem> productComposition = productRaw.stream()
                .map(m -> CustomerDetailDTO.ProductStatItem.builder()
                        .productName(String.valueOf(m.get("product_name")))
                        .txCount(((Number) m.get("tx_count")).intValue())
                        .totalWeight(toBigDecimal(m.get("total_weight")))
                        .totalAmount(toBigDecimal(m.get("total_amount")))
                        .quantityBreakdown(quantityAnalysis.products()
                                .getOrDefault((String) m.get("product_name"), new CustomerQuantityAnalysis.Aggregate()).quantities())
                        .taxBasisGroups(quantityAnalysis.products()
                                .getOrDefault((String) m.get("product_name"), new CustomerQuantityAnalysis.Aggregate()).taxGroups())
                        .build())
                .collect(Collectors.toList());

        // Top5
        List<CustomerDetailDTO.ProductStatItem> topProducts = productComposition.stream()
                .limit(5)
                .collect(Collectors.toList());

        return CustomerDetailDTO.builder()
                .id(customer.getId())
                .region(customer.getRegion())
                .plateNo(customer.getPlateNo())
                .plateRegion(customer.getPlateRegion())
                .plateClass(customer.getPlateClass())
                .plateKana(customer.getPlateKana())
                .name(customer.getName())
                .nameKana(customer.getNameKana())
                .invoiceRegistration(customer.getInvoiceRegistration())
                .invoiceRegistrationStatus(customer.getInvoiceRegistrationStatus())
                .invoiceRegistrationVerifiedAt(customer.getInvoiceRegistrationVerifiedAt())
                .invoiceRegistrationVerificationSource(customer.getInvoiceRegistrationVerificationSource())
                .invoiceRegistrationEnteredAt(customer.getInvoiceRegistrationEnteredAt())
                .invoiceRegistrationEnteredBy(customer.getInvoiceRegistrationEnteredBy())
                .tradeName(customer.getTradeName())
                .features(customer.getFeatures())
                .createdAt(customer.getCreatedAt())
                .lastTransactionAt(customer.getLastTransactionAt())
                .tags(customer.getTags())
                .photo(customer.getPhoto())
                // 身分証欄。画像は別端点で ADMIN・OPERATOR の現在の DB 身元を確認し、閲覧を監査する。
                .idDocumentCopiedAt(customer.getIdDocumentCopiedAt())
                .idDocumentCopied(customer.getIdDocumentCopiedAt() != null)
                .address(customer.getAddress())
                .birthDate(customer.getBirthDate())
                .idDocumentNo(customer.getIdDocumentNo())
                // V111（便6）。⚠️ 返さないと編集画面が現在値を持てず、5 項目を送り返すときに
                //    null（＝クリア）になる —— 住所を直すたびに電話が消える形
                .postalCode(customer.getPostalCode())
                .phone(customer.getPhone())
                .customerKind(customer.getCustomerKind())
                .totalTransactions(((Number) stats.getOrDefault("tx_count", 0)).intValue())
                // V79: 上の回数のうち履歴退避分。画面が「うち移行前 N回」と言うため（明細は退避側にしか無い）
                .archivedTransactions(customer.getArchivedTransactions() != null ? customer.getArchivedTransactions() : 0)
                .totalAmount(toBigDecimal(stats.get("total_amt")))
                .totalWeight(toBigDecimal(stats.get("total_wt")))
                .quantityBreakdown(quantityAnalysis.quantityBreakdown())
                .archivedQuantityCoverage(quantityAnalysis.archivedQuantityCoverage())
                .firstTransactionDate(toLocalDateTime(stats.get("first_tx")))
                .lastTransactionDate(toLocalDateTime(stats.get("last_tx")))
                .topProducts(topProducts)
                .monthlyTrend(monthlyTrend)
                .productComposition(productComposition)
                .build();
    }

    /** 顧客の取引履歴（ページング対応） */
    @Transactional(readOnly = true)
    public Map<String, Object> getCustomerTransactions(Long id, int page, int size) {
        // customer_id で slips を取得
        LambdaQueryWrapper<Slip> countWrapper = new LambdaQueryWrapper<>();
        countWrapper.eq(Slip::getCustomerId, id);

        // 総件数（ORDER BY なしで COUNT）
        Long total = slipMapper.selectCount(countWrapper);

        // ページング（ORDER BY + LIMIT）
        LambdaQueryWrapper<Slip> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(Slip::getCustomerId, id);
        wrapper.orderByDesc(Slip::getTransactionDate);
        int cappedSize = Math.min(Math.max(size, 1), 500);
        wrapper.last("LIMIT " + cappedSize + " OFFSET " + (Math.max(page, 0) * cappedSize));
        List<Slip> slips = slipMapper.selectList(wrapper);

        // The legacy page is all-status. Aggregate this already-selected page in one query.
        var quantities = new CustomerQuantityAnalysis(jdbcTemplate).transactions(slips);

        Map<String, Object> result = new HashMap<>();
        result.put("total", total);
        result.put("page", page);
        result.put("size", size);
        result.put("list", slips.stream().map(slip -> {
            Map<String, Object> summary = toSlipSummary(slip);
            summary.put("quantityBreakdown", quantities.get(slip.getId()));
            return summary;
        }).collect(Collectors.toList()));
        return result;
    }

    // ========== 一括インポート ==========

    /**
     * 一括インポート（CSVデータ: region,plateNo,name,features の配列）
     * 既存顧客（同じplateNo+name）はスキップ
     */
    public int bulkImport(List<CustomerDTO> dtos) {
        int imported = 0;
        for (CustomerDTO dto : dtos) {
            LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
            wrapper.eq(Customer::getPlateNo, dto.getPlateNo());
            List<Customer> existing = customerMapper.selectList(wrapper);
            boolean alreadyExists = existing.stream()
                    .anyMatch(c -> c.getName().equals(dto.getName()));
            if (!alreadyExists) {
                Customer customer = toEntity(dto);
                // CSV 一括取込は create() の厳格な400とは意図的に違い、寛容にする——
                // 1行の打ち間違いでバッチ全体（他の正しい行）まで巻き込んで落とすと、
                // 数百行の取込のたびに人が原因の1行を探す羽目になる。不正な号は諦めて
                // null にし、警告ログだけ残してその行自体は取り込みを続行する。
                try {
                    customer.setInvoiceRegistration(
                            InvoiceRegistrationNormalizer.normalizeForStorage(dto.getInvoiceRegistration()));
                } catch (IllegalArgumentException e) {
                    log.warn("CSV取込: 不正なインボイス登録番号を無視しました name={} value={}",
                            dto.getName(), dto.getInvoiceRegistration());
                    customer.setInvoiceRegistration(null);
                }
                // CSV に確認状態が紛れ込んでも信用しない。番号の書式を取り込めても、
                // 国税庁照会または担当者確認の事実までは取込データから証明できない。
                customer.setInvoiceRegistrationStatus("UNVERIFIED");
                customer.setInvoiceRegistrationVerifiedAt(null);
                customer.setInvoiceRegistrationVerificationSource(
                        customer.getInvoiceRegistration() == null || customer.getInvoiceRegistration().isBlank()
                                ? null : "CSV_IMPORT");
                customer.setCreatedAt(LocalDateTime.now());
                customer.setUpdatedAt(LocalDateTime.now());
                fillPinyin(customer);
                fillNameKana(customer);
                customerMapper.insert(customer);
                imported++;
            }
        }
        return imported;
    }

    // ========== 取引更新（SlipService から呼び出し） ==========

    /** 伝票作成時に顧客の取引統計を更新 */
    public void updateTransactionStats(Long customerId, LocalDateTime txDate, BigDecimal amount) {
        if (customerId == null) return;
        customerMapper.updateTransactionStats(customerId, txDate, amount);
    }

    // ========== DTO 変換 ==========

    private CustomerDTO toDTO(Customer c) {
        return CustomerDTO.builder()
                .id(c.getId())
                .region(c.getRegion())
                .plateNo(c.getPlateNo())
                .plateRegion(c.getPlateRegion())
                .plateClass(c.getPlateClass())
                .plateKana(c.getPlateKana())
                .name(c.getName())
                .nameKana(c.getNameKana())
                .features(c.getFeatures())
                .pinyin(c.getPinyin())
                .pinyinInitial(c.getPinyinInitial())
                .createdAt(c.getCreatedAt())
                .updatedAt(c.getUpdatedAt())
                .lastTransactionAt(c.getLastTransactionAt())
                .tags(c.getTags())
                .photo(c.getPhoto())
                .totalTransactions(c.getTotalTransactions())
                .totalAmount(c.getTotalAmount())
                .paymentTerms(c.getPaymentTerms())
                .creditLimit(c.getCreditLimit())
                .creditRating(c.getCreditRating())
                .invoiceRegistration(c.getInvoiceRegistration())
                .invoiceRegistrationStatus(c.getInvoiceRegistrationStatus())
                .invoiceRegistrationVerifiedAt(c.getInvoiceRegistrationVerifiedAt())
                .invoiceRegistrationVerificationSource(c.getInvoiceRegistrationVerificationSource())
                .invoiceRegistrationEnteredAt(c.getInvoiceRegistrationEnteredAt())
                .invoiceRegistrationEnteredBy(c.getInvoiceRegistrationEnteredBy())
                .tradeName(c.getTradeName())
                .qualityRequirements(c.getQualityRequirements())
                .defaultPaymentMethod(c.getDefaultPaymentMethod())
                .closingDay(c.getClosingDay())
                .paymentDay(c.getPaymentDay())
                .isSalesPartner(c.getIsSalesPartner())
                .salesTaxRate(c.getSalesTaxRate())
                .salesClosingDay(c.getSalesClosingDay())
                .salesPaymentDay(c.getSalesPaymentDay())
                .mergedIntoCustomerId(c.getMergedIntoCustomerId())
                .mergedAt(c.getMergedAt())
                .dormantAt(c.getDormantAt())
                // V74: 写しの標記は読み取り専用（書き込み口は /id-document 側にしかない）
                .idDocumentCopiedAt(c.getIdDocumentCopiedAt())
                .idDocumentCopied(c.getIdDocumentCopiedAt() != null)
                .address(c.getAddress())
                .birthDate(c.getBirthDate())
                // V111（便6・E-3）。⚠️ ここを落とすと画面は 2 列を<b>一度も受け取れない</b> ——
                //    編集画面は受け取った値をそのまま送り返して 5 項目を揃える作りなので、
                //    出さないと保存のたびに郵便番号と電話が NULL へ戻る
                .postalCode(c.getPostalCode())
                .phone(c.getPhone())
                // 大王裁定 2026-09-03: 主档の証件番号は伏せずに返す
                .idDocumentNo(c.getIdDocumentNo())
                // V77: NULL = 未指定（画面側は推定を出す）
                .customerKind(c.getCustomerKind())
                .corporate(CustomerCategoryResolver.isCorporate(c.getCustomerKind(), c.getName(), c.getInvoiceRegistration()))
                .build();
    }

    private Customer toEntity(CustomerDTO dto) {
        return Customer.builder()
                .region(dto.getRegion())
                .plateNo(dto.getPlateNo())
                .plateRegion(dto.getPlateRegion())
                .plateClass(dto.getPlateClass())
                .plateKana(dto.getPlateKana())
                .name(dto.getName())
                .nameKana(dto.getNameKana())
                .features(dto.getFeatures())
                .paymentTerms(dto.getPaymentTerms())
                .creditLimit(dto.getCreditLimit())
                .creditRating(dto.getCreditRating())
                .invoiceRegistration(dto.getInvoiceRegistration())
                .invoiceRegistrationStatus(dto.getInvoiceRegistrationStatus())
                .invoiceRegistrationVerifiedAt(dto.getInvoiceRegistrationVerifiedAt())
                .invoiceRegistrationVerificationSource(dto.getInvoiceRegistrationVerificationSource())
                .qualityRequirements(dto.getQualityRequirements())
                .defaultPaymentMethod(dto.getDefaultPaymentMethod())
                .closingDay(dto.getClosingDay())
                .paymentDay(dto.getPaymentDay())
                // 新規作成時に未指定なら FALSE（＝仕入）。null のまま insert すると
                // NOT NULL 列に対して MyBatis-Plus が列自体を省略し DB DEFAULT に任せるが、
                // 戻り値の実体には反映されず、作成直後の応答だけ null になる。
                .isSalesPartner(dto.getIsSalesPartner() != null ? dto.getIsSalesPartner() : Boolean.FALSE)
                .salesTaxRate(dto.getSalesTaxRate())
                .salesClosingDay(dto.getSalesClosingDay())
                .salesPaymentDay(dto.getSalesPaymentDay())
                // V74: 住所・生年月日は新規作成でも受け取る。
                // 写しの 3 列（idDocumentCopiedAt/By/Type）は<b>意図的に写さない</b> ——
                // 標記は写しを実際に取ったときにだけ立つ。
                .address(dto.getAddress())
                .birthDate(dto.getBirthDate())
                .idDocumentNo(dto.getIdDocumentNo())
                // V111（便6）。新規登録の便でも取りこぼさない —— 編集フォームは
                // 新規でも 5 項目を送るので、ここに無いと「登録時に打った電話だけ消える」
                .postalCode(dto.getPostalCode())
                .phone(dto.getPhone())
                .customerKind(normalizeCustomerKind(dto.getCustomerKind()))
                .build();
    }

    private static final java.util.Set<String> VALID_INVOICE_REGISTRATION_STATUSES =
            java.util.Set.of("UNVERIFIED", "VERIFIED_REGISTERED", "VERIFIED_NOT_FOUND");
    private static final java.util.Set<String> VALID_INVOICE_VERIFICATION_SOURCES =
            java.util.Set.of("NTA_API", "MANUAL");

    /**
     * 番号の書式と登録確認は別の事実。通常入力は必ず未確認へ戻し、picker が
     * 明示フラグを付けたときだけ確認済みにする。確認時刻はクライアント値を信じず
     * サーバで刻む。
     */
    private static void applyInvoiceRegistrationVerification(Customer customer, CustomerDTO dto,
                                                               String registration) {
        boolean explicit = Boolean.TRUE.equals(dto.getInvoiceRegistrationVerificationUpdate());
        String status = explicit && dto.getInvoiceRegistrationStatus() != null
                ? dto.getInvoiceRegistrationStatus().trim().toUpperCase(java.util.Locale.ROOT)
                : "UNVERIFIED";
        if (!VALID_INVOICE_REGISTRATION_STATUSES.contains(status)) {
            throw new IllegalArgumentException("登録番号の確認状態が正しくありません: " + status);
        }
        if (!explicit || "UNVERIFIED".equals(status)) {
            customer.setInvoiceRegistrationStatus("UNVERIFIED");
            customer.setInvoiceRegistrationVerifiedAt(null);
            customer.setInvoiceRegistrationVerificationSource(
                    registration == null || registration.isBlank() ? null : "MANUAL_ENTRY");
            return;
        }
        if (registration == null || registration.isBlank()) {
            throw new IllegalArgumentException("登録番号が空のまま確認済みにはできません");
        }
        String source = dto.getInvoiceRegistrationVerificationSource() == null ? ""
                : dto.getInvoiceRegistrationVerificationSource().trim().toUpperCase(java.util.Locale.ROOT);
        if (!VALID_INVOICE_VERIFICATION_SOURCES.contains(source)) {
            throw new IllegalArgumentException("登録番号の確認元が正しくありません: " + source);
        }
        customer.setInvoiceRegistrationStatus(status);
        customer.setInvoiceRegistrationVerifiedAt(LocalDateTime.now());
        customer.setInvoiceRegistrationVerificationSource(source);
    }

    // ========== 支払方法設定バリデーション（V7） ==========

    private static final java.util.Set<String> VALID_PAYMENT_METHODS =
            java.util.Set.of("CASH", "MONTHLY", "TRANSFER");

    /**
     * V77: 人が明示できる顧客区分。DB の CHECK 制約
     * {@code ck_customers_customer_kind} と<b>同じ 3 値</b>。
     *
     * <p>ここで弾かないと DB の CHECK が 500 で跳ね返す —— 画面には
     * 「サーバーエラー」としか出ず、何が悪いのか分からない。</p>
     */
    private static final java.util.Set<String> VALID_CUSTOMER_KINDS =
            java.util.Set.of("CORPORATE", "SOLE_PROPRIETOR", "INDIVIDUAL");

    /**
     * 顧客区分を正規化する。空文字は「未指定へ戻す」と解釈して NULL にする
     *（画面の select は「推定に任せる」を空値で表すため）。
     *
     * @throws IllegalArgumentException 3 値以外が来たとき
     */
    private static String normalizeCustomerKind(String raw) {
        if (raw == null) return null;
        String v = raw.trim();
        if (v.isEmpty()) return null;
        if (!VALID_CUSTOMER_KINDS.contains(v)) {
            throw new IllegalArgumentException(
                    "customerKind は CORPORATE/SOLE_PROPRIETOR/INDIVIDUAL のいずれかを指定してください: " + raw);
        }
        return v;
    }

    /**
     * 支払方法設定の検証:
     *   - defaultPaymentMethod は CASH/MONTHLY/TRANSFER のいずれか（null可）
     *   - closingDay / paymentDay は 1〜31（31=月末扱い、null可）
     */
    private void validatePaymentConfig(CustomerDTO dto) {
        if (dto.getDefaultPaymentMethod() != null && !dto.getDefaultPaymentMethod().isBlank()
                && !VALID_PAYMENT_METHODS.contains(dto.getDefaultPaymentMethod())) {
            throw new IllegalArgumentException(
                    "defaultPaymentMethod は CASH/MONTHLY/TRANSFER のいずれかを指定してください: "
                            + dto.getDefaultPaymentMethod());
        }
        if (dto.getClosingDay() != null && (dto.getClosingDay() < 1 || dto.getClosingDay() > 31)) {
            throw new IllegalArgumentException("closingDay は 1〜31 の範囲で指定してください: " + dto.getClosingDay());
        }
        if (dto.getPaymentDay() != null && (dto.getPaymentDay() < 1 || dto.getPaymentDay() > 31)) {
            throw new IllegalArgumentException("paymentDay は 1〜31 の範囲で指定してください: " + dto.getPaymentDay());
        }
        // V26/F8: 売掛側の回収条件も同じ 1〜31 規約（31=月末扱い）
        if (dto.getSalesClosingDay() != null && (dto.getSalesClosingDay() < 1 || dto.getSalesClosingDay() > 31)) {
            throw new IllegalArgumentException("salesClosingDay は 1〜31 の範囲で指定してください: " + dto.getSalesClosingDay());
        }
        if (dto.getSalesPaymentDay() != null && (dto.getSalesPaymentDay() < 1 || dto.getSalesPaymentDay() > 31)) {
            throw new IllegalArgumentException("salesPaymentDay は 1〜31 の範囲で指定してください: " + dto.getSalesPaymentDay());
        }
    }

    private Map<String, Object> toSlipSummary(Slip s) {
        Map<String, Object> map = new HashMap<>();
        map.put("id", s.getId());
        map.put("slipNo", s.getSlipNo());
        map.put("transactionDate", s.getTransactionDate());
        map.put("customerName", s.getCustomerName());
        map.put("plateNo", s.getPlateNo());
        map.put("operatorName", s.getOperatorName());
        map.put("totalAmount", s.getTotalAmount());
        map.put("totalNetWeight", s.getTotalNetWeight());
        map.put("remarks", s.getRemarks());
        return map;
    }

    // ========== 拼音データ移行 ==========

    /** 既存顧客の拼音フィールドを一括更新（起動時 or 手動呼び出し） */
    public int migratePinyin() {
        LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
        wrapper.isNull(Customer::getPinyin).or().eq(Customer::getPinyin, "");
        List<Customer> customers = customerMapper.selectList(wrapper);
        int count = 0;
        for (Customer c : customers) {
            fillPinyin(c);
            customerMapper.updateById(c);
            count++;
        }
        return count;
    }

    /** 既存顧客のふりがなフィールドを一括自動生成（Kuromoji） */
    /**
     * 空欄のふりがなを埋める。
     *
     * <p>⚠️ <b>forceAll=true は既存の読みを全部作り直す。</b>
     * 操作員が手で正しく直した読みも機械読みに戻るので、
     * <b>通常は forceAll なしで呼ぶこと</b>。</p>
     *
     * <p>番人が弾いた行（中国語字形など、読めない漢字を捨てて作られた読み）は
     * <b>NULL で明示的に上書きする</b> — 誤読を残すより空欄のほうが安全。</p>
     */
    public int migrateNameKana(boolean forceAll) {
        LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
        if (!forceAll) {
            wrapper.and(w -> w
                .isNull(Customer::getNameKana)
                .or().eq(Customer::getNameKana, "")
            );
        }
        List<Customer> customers = customerMapper.selectList(wrapper);
        int count = 0;
        for (Customer c : customers) {
            String oldKana = c.getNameKana();
            if (forceAll) c.setNameKana(null); // clear for regeneration
            fillNameKana(c);
            String newKana = c.getNameKana();
            if (newKana != null && !newKana.equals(oldKana)) {
                customerMapper.updateById(c);
                count++;
            } else if (newKana == null && oldKana != null && !oldKana.isBlank()) {
                // ⚠️ 番人が「その読みは信用できない」と判断した行。
                // updateById は null 列を SET 句から落とすので、ここで明示的に消さないと
                // **古い誤読が残り続ける**（中国語字形の顧客が「渡边→わたり」を
                // 抱えたままだったのが実例）。空欄は正直だが、誤読は正しい読みのふりをする。
                customerMapper.update(null,
                        new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Customer>()
                                .eq("id", c.getId())
                                .set("name_kana", null));
                count++;
            }
        }
        return count;
    }

    /**
     * 全顧客の取引統計カウンターを実データと同期。
     *
     * <p><b>2本セットで1つの仕事</b>。再計算(内部結合)は「成立伝票がある顧客」しか直せず、
     * 成立伝票ゼロなのに累計が残った顧客（名寄せ済みの旧行・全部下書きの客・
     * <b>2026-09-01 の履歴退避後まだ来ていない客</b>）には永久に届かないため、
     * 基線戻しを必ず続けて回す。2026-08-14 実測では前 2 者だけで 85 件・¥635,936,100 あった。
     * V79 以降、どちらも「0」ではなく履歴退避の基線（archived_*）を床にする。</p>
     *
     * @return 直った顧客数（再計算＋基線戻しの合計）
     */
    public int syncTransactionStats() {
        return customerMapper.syncAllTransactionStats()
                + customerMapper.resetCustomersWithoutSettledSlipsToBaseline();
    }

    // ========== ユーティリティ ==========

    private void fillPinyin(Customer customer) {
        if (customer.getName() != null) {
            customer.setPinyin(PinyinUtil.toPinyin(customer.getName()));
            customer.setPinyinInitial(PinyinUtil.toPinyinInitial(customer.getName()));
        }
    }

    /**
     * 名前からふりがなを自動生成（Kuromoji形態素解析）。
     *
     * <p>⚠️ <b>読めない漢字を捨てて作られた読みは書き込まない。</b>
     * 中国語入力で打たれた名前（渡<b>边</b>・<b>泽</b>田 等）は、空ではなく
     * <b>間違った読み</b>を生む（渡边→わたり、泽田→た）。以前はここで
     * <code>isBlank()</code> しか見ていなかったので、その誤読がそのまま DB へ入り、
     * 画面のふりがなにも <code>name_kana LIKE</code> の検索索引にも乗っていた。
     * 空欄は「まだ読みが無い」と正直に見えるが、誤読は正しい読みのふりをする。</p>
     */
    void fillNameKana(Customer customer) {
        if (customer.getName() != null &&
            (customer.getNameKana() == null || customer.getNameKana().isBlank())) {
            String kana = FuriganaUtil.toReliableHiragana(customer.getName());
            if (kana != null) {
                customer.setNameKana(kana);
            }
        }
    }

    /** null と空白を同じ「指定なし」として扱う */
    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }

    private String emptyToNull(String s) {
        return (s == null || s.trim().isEmpty()) ? null : s.trim();
    }

    private BigDecimal toBigDecimal(Object obj) {
        if (obj == null) return BigDecimal.ZERO;
        if (obj instanceof BigDecimal) return (BigDecimal) obj;
        return new BigDecimal(obj.toString());
    }

    private LocalDateTime toLocalDateTime(Object obj) {
        if (obj == null) return null;
        if (obj instanceof LocalDateTime) return (LocalDateTime) obj;
        if (obj instanceof java.sql.Timestamp) return ((java.sql.Timestamp) obj).toLocalDateTime();
        return null;
    }
}
