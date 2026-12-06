package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.SlipSearchCriteria;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.util.NameSearchKey;
import com.scrapmetalrecycling.util.SlipIdEvidenceSql;
import com.scrapmetalrecycling.util.SlipSearchSql;
import com.scrapmetalrecycling.util.SlipSequenceSql;
import com.scrapmetalrecycling.util.SlipTestScope;
import com.scrapmetalrecycling.util.VbaOriginSql;

import java.util.List;
import java.util.stream.Collectors;

/**
 * 取引履歴の検索条件を {@link LambdaQueryWrapper} に組む<b>唯一の場所</b>。
 *
 * <p>一覧（{@code SlipService.searchPaged}）・期間集計・CSV が同じ条件で同じ行を数えるよう、
 * 条件の組み立てはここだけにする。並び順は付けない（呼び出し側が付ける）。
 * 件数の食い違いは「片方だけ条件が抜けた」ときに起きるので、書き写さない。</p>
 */
public final class SlipSearchConditions {

    private SlipSearchConditions() {}

    /** 組み上がった条件と、画面の「現：○○」印の判定に要る材料 */
    /**
     * @param candidatesTruncated 名前・車号・電話の「顧客を先に引く」問い合わせのどれかが上限（{@link #CANDIDATE_LIMIT}）に
     *                            達した。達したときは顧客 id 経由の伝票が一部出ていないかもしれない —— 黙らず画面に知らせる
     */
    public record BuiltSearch(LambdaQueryWrapper<Slip> wrapper, List<String> matchedNames, boolean candidatesTruncated) {}

    /** 顧客を先に引く問い合わせの上限（CustomerMapper の LIMIT と同じ値） */
    public static final int CANDIDATE_LIMIT = 500;

    public static BuiltSearch build(SlipSearchCriteria c, CustomerMapper customerMapper) {
        return build(c, customerMapper, null);
    }

    /**
     * @param slipMapper お客さんの区分の絞り込み（推定を含む）にだけ要る。区分を指定しない呼び出しは null でよい
     */
    public static BuiltSearch build(SlipSearchCriteria c, CustomerMapper customerMapper,
                                    com.scrapmetalrecycling.mapper.SlipMapper slipMapper) {
        LambdaQueryWrapper<Slip> wrapper = new LambdaQueryWrapper<>();

        List<String> matchedNames = List.of();
        boolean[] truncated = {false};
        String customerName = c.getCustomerName();
        if (customerName != null && !customerName.trim().isEmpty()) {
            String cn = customerName.trim();
            // 打った語を両側とも同じ鍵に畳んで比べる（空白の位置・全半角・ひらカタ・異体字・法人の語を問わない）
            List<String> patterns = NameSearchKey.likePatterns(cn);
            Object[] params = patterns.toArray();
            List<Long> matchedCustomerIds = List.of();
            if (!patterns.isEmpty()) {
                matchedNames = customerMapper.selectList(
                        new LambdaQueryWrapper<Customer>()
                                .select(Customer::getName)
                                .and(w -> w
                                        .apply(NameSearchKey.allMatchSql("name", params.length), params)
                                        .or().apply(NameSearchKey.allMatchSql("pinyin", params.length), params)
                                        .or().apply(NameSearchKey.allMatchSql("pinyin_initial", params.length), params)
                                )
                                .last("LIMIT " + CANDIDATE_LIMIT)
                ).stream().map(Customer::getName).distinct().collect(Collectors.toList());

                // 今日の名前で昨日の伝票に届く（大王裁定 2026-09-16 Q6）: 伝票の顧客名は開単時の控えなので、
                // 改名後は控えが旧名のまま。現名・旧識別子で引けた顧客 id の伝票も OR で拾う。
                // customer_id が無い旧伝票（本番約 1,200 枚）は従来どおり控えでしか当たらない
                matchedCustomerIds = customerMapper.findLiveCustomerIdsByNameOrFormerName(patterns);
            }
            List<String> names = matchedNames;
            List<Long> customerIds = matchedCustomerIds;
            if (names.size() >= CANDIDATE_LIMIT || (customerIds != null && customerIds.size() >= CANDIDATE_LIMIT)) {
                truncated[0] = true;
            }
            wrapper.and(w -> {
                // 打ったままの文字にも当てる: 法人の語は鍵から消えるので「株式会社」「会社」はここでしか当たらない
                w.apply("slips.customer_name LIKE {0}", NameSearchKey.containsLike(cn));
                if (!patterns.isEmpty()) {
                    w.or().apply(NameSearchKey.allMatchSql("slips.customer_name", params.length), params);
                }
                if (!names.isEmpty()) {
                    w.or().in(Slip::getCustomerName, names);
                }
                if (customerIds != null && !customerIds.isEmpty()) {
                    w.or().in(Slip::getCustomerId, customerIds);
                }
            });
        }
        String plateNo = c.getPlateNo();
        if (plateNo != null && !plateNo.trim().isEmpty()) {
            // 伝票に書かれた車号だけ（裁定 189〔仮番〕・Q6 の車号側を覆す）。客のほかの車の伝票は名前で探す
            wrapper.eq(Slip::getPlateNo, plateNo.trim());
        }
        String provisionalNo = c.getProvisionalNo();
        if (provisionalNo != null && !provisionalNo.isBlank()) {
            wrapper.eq(Slip::getExcelProvisionalNo, provisionalNo.strip().toUpperCase(java.util.Locale.ROOT));
        }
        String operatorName = c.getOperatorName();
        if (operatorName != null && !operatorName.trim().isEmpty()) {
            wrapper.like(Slip::getOperatorName, operatorName.trim());
        }
        if (applyPhone(wrapper, c.getPhone(), customerMapper)) truncated[0] = true;
        applyStatus(wrapper, c.getStatus());
        applySlipType(wrapper, c.getSlipType(), customerMapper);
        // 支払方法フィルタ。白名单外は 400。
        // V7 で列を足したとき DEFAULT は既存行に回っていないので、slip_type と同じく
        // COALESCE(payment_method,'CASH') の口径で読む — 記帳分流（出納帳の理論残高）と
        // 同じ規約。eq だけだと「現金」で絞った瞬間に旧伝票が丸ごと消える。
        String pm = SlipService.normalizeAndValidatePaymentMethod(c.getPaymentMethod());
        if (pm != null) {
            wrapper.apply("COALESCE(payment_method,'CASH') = {0}", pm);
        }
        applySlipNoRange(wrapper, c.getSlipNoFrom(), c.getSlipNoTo());
        if (c.getDateFrom() != null) {
            wrapper.ge(Slip::getTransactionDate, c.getDateFrom());
        }
        if (c.getDateTo() != null) {
            wrapper.lt(Slip::getTransactionDate, c.getDateTo());
        }
        applyNewFilters(wrapper, c, customerMapper, slipMapper);
        return new BuiltSearch(wrapper, matchedNames, truncated[0]);
    }

    /** その名前（{@link NameSearchKey} の判定）に当たる現役のお客様が居るか。0 件の画面の「登録はあります」に使う */
    public static boolean customerKnown(String customerName, CustomerMapper customerMapper) {
        List<String> patterns = NameSearchKey.likePatterns(customerName);
        return !patterns.isEmpty() && !customerMapper.findLiveCustomerIdsByNameOrFormerName(patterns).isEmpty();
    }

    /** 取引履歴の改版で足した条件。どれも渡さなければ何も付けない */
    private static void applyNewFilters(LambdaQueryWrapper<Slip> wrapper, SlipSearchCriteria c,
                                        CustomerMapper customerMapper, com.scrapmetalrecycling.mapper.SlipMapper slipMapper) {
        if (c.getOperator() != null && !c.getOperator().isBlank()) {
            wrapper.eq(Slip::getOperatorName, c.getOperator().trim());
        }
        if (c.getAmountMin() != null && c.getAmountMax() != null && c.getAmountMin() > c.getAmountMax()) {
            throw new IllegalArgumentException("金額の下限が上限を超えています");
        }
        if (c.getAmountMin() != null) wrapper.ge(Slip::getTotalAmount, c.getAmountMin());
        if (c.getAmountMax() != null) wrapper.le(Slip::getTotalAmount, c.getAmountMax());
        if (c.getItemName() != null && !c.getItemName().isBlank()) {
            String q = c.getItemName().trim();
            if (q.length() > MAX_ITEM_NAME_LENGTH) {
                throw new IllegalArgumentException("品目は " + MAX_ITEM_NAME_LENGTH + " 文字以内で指定してください");
            }
            // ILIKE の既定の逃がし文字は \。% _ \ は文字そのものとして探す
            String escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
            wrapper.apply("EXISTS (SELECT 1 FROM slip_items i WHERE i.slip_id = slips.id AND i.product_name ILIKE {0})",
                    "%" + escaped + "%");
        }
        exists(wrapper, c.getHasPhoto(), "SELECT 1 FROM slip_photos p WHERE p.slip_id = slips.id");
        // この表は slip_id が一意（V124）。受付を通した伝票だけが載る
        exists(wrapper, c.getHasReception(), "SELECT 1 FROM counter_session_slips c WHERE c.slip_id = slips.id");
        // 署名は受付に付く。counter_signatures.slip_id は受付の最初の 1 枚しか指さないので使わない
        exists(wrapper, c.getHasSignature(),
                "SELECT 1 FROM counter_session_slips c JOIN counter_signatures g ON g.session_id = c.session_id"
                        + " WHERE c.slip_id = slips.id");
        // 台帳は販売にも行を書く。販売の相手方の電話・住所は本人確認の項目ではないので仕入だけを見る。
        // 台帳に行が無い伝票は「なし」ではない（まだ分からない）ので、false でも行のある伝票だけを返す
        ledgerField(wrapper, c.getHasLedgerPhone(), "counterparty_phone");
        ledgerField(wrapper, c.getHasLedgerAddress(), "counterparty_address");
        if (Boolean.TRUE.equals(c.getCopperUnpresented())) {
            wrapper.apply(PURCHASE_ONLY + " AND EXISTS (SELECT 1 FROM slip_legal_ledger WHERE slip_id = slips.id AND "
                    + SlipLegalLedgerService.COPPER_NOT_PRESENTED + ")");
        }
        applyCustomerCategory(wrapper, c, customerMapper, slipMapper);
        applyIdEvidence(wrapper, c.getIdEvidence());
        applySource(wrapper, c.getSource());
        if (Boolean.TRUE.equals(c.getFirstVisit())) wrapper.apply(SlipSequenceSql.FIRST_VISIT);
        if (Boolean.TRUE.equals(c.getCounted())) wrapper.apply(SlipSearchSql.IN_TOTALS);
        if (Boolean.TRUE.equals(c.getMissingDetail())) wrapper.apply(SlipSearchSql.MISSING_DETAIL);
        if (Boolean.TRUE.equals(c.getExcludeTest())) wrapper.apply(SlipTestScope.NOT_TEST);
    }

    private static final List<String> CATEGORIES = List.of("INDIVIDUAL", "SOLE_PROPRIETOR", "CORPORATE");
    /** 区分の推定に回す顧客の上限。超えたら黙って切らずに 400 で期間を絞らせる */
    static final int MAX_INFERENCE_CUSTOMERS = 5000;

    /** 画面の顧客の徽章と同じ優先順で見た「その伝票の区分」。人が設定した値 → 伝票の控え → （無ければ NULL＝推定へ） */
    private static final String EFFECTIVE_KIND =
            "(CASE WHEN UPPER(BTRIM((SELECT cc.customer_kind FROM customers cc WHERE cc.id = slips.customer_id))) "
            + "IN ('INDIVIDUAL','SOLE_PROPRIETOR','CORPORATE') "
            + "THEN UPPER(BTRIM((SELECT cc2.customer_kind FROM customers cc2 WHERE cc2.id = slips.customer_id))) "
            + "WHEN NULLIF(BTRIM(slips.customer_category),'') IS NOT NULL THEN UPPER(BTRIM(slips.customer_category)) "
            + "ELSE NULL END)";

    private static void applyCustomerCategory(LambdaQueryWrapper<Slip> wrapper, SlipSearchCriteria c,
                                              CustomerMapper customerMapper, com.scrapmetalrecycling.mapper.SlipMapper slipMapper) {
        List<String> wanted = c.getCustomerCategory() == null ? List.of()
                : c.getCustomerCategory().stream().filter(x -> x != null && !x.isBlank()).map(String::trim).distinct().toList();
        if (wanted.isEmpty()) return;
        for (String k : wanted) {
            if (!CATEGORIES.contains(k)) {
                throw new IllegalArgumentException("customerCategory は " + String.join("/", CATEGORIES)
                        + " のいずれかを指定してください: " + k);
            }
        }
        if (slipMapper == null) {
            throw new IllegalStateException("お客さんの区分で絞るには SlipMapper が要ります（推定の対象を数えるため）");
        }
        // 推定の対象 = 他の条件に当たり、人の設定も伝票の控えも無い顧客。推定は Java の CustomerCategoryResolver
        // でしかできない（SQL に規則を書き写さない）ので、ここで顧客を引いて判定した id を IN に渡す
        SlipSearchCriteria others = copyWithoutCustomerCategory(c);
        LambdaQueryWrapper<Slip> candidates = build(others, customerMapper, slipMapper).wrapper();
        candidates.apply(EFFECTIVE_KIND + " IS NULL").isNotNull(Slip::getCustomerId);
        List<Long> customerIds = slipMapper.selectDistinctCustomerIds(candidates, MAX_INFERENCE_CUSTOMERS + 1);
        if (customerIds.size() > MAX_INFERENCE_CUSTOMERS) {
            throw new IllegalArgumentException("顧客区分での絞り込みは対象が多すぎます。期間を短くしてください");
        }
        List<Long> inferredIds = new java.util.ArrayList<>();
        if (!customerIds.isEmpty()) {
            for (Customer cu : customerMapper.selectList(new LambdaQueryWrapper<Customer>()
                    .select(Customer::getId, Customer::getName, Customer::getInvoiceRegistration)
                    .in(Customer::getId, customerIds))) {
                String inferred = com.scrapmetalrecycling.util.CustomerCategoryResolver
                        .resolve(cu.getName(), cu.getInvoiceRegistration()).category().name();
                if (wanted.contains(inferred)) inferredIds.add(cu.getId());
            }
        }
        String in = wanted.stream().map(x -> "'" + x + "'").collect(Collectors.joining(","));
        wrapper.and(w -> {
            w.apply(EFFECTIVE_KIND + " IN (" + in + ")");
            if (!inferredIds.isEmpty()) {
                w.or(o -> o.apply(EFFECTIVE_KIND + " IS NULL").in(Slip::getCustomerId, inferredIds));
            }
        });
    }

    private static SlipSearchCriteria copyWithoutCustomerCategory(SlipSearchCriteria c) {
        SlipSearchCriteria copy = new SlipSearchCriteria();
        org.springframework.beans.BeanUtils.copyProperties(c, copy);
        copy.setCustomerCategory(null);
        return copy;
    }

    /** 証件の態。名前は白名単で確かめたものだけを SQL に直接書く（値の埋め込みはここだけ） */
    private static void applyIdEvidence(LambdaQueryWrapper<Slip> wrapper, List<String> states) {
        if (states == null) return;
        List<String> wanted = states.stream().filter(x -> x != null && !x.isBlank()).map(String::trim).distinct().toList();
        if (wanted.isEmpty()) return;
        for (String st : wanted) {
            if (!SlipIdEvidenceSql.ALL.contains(st)) {
                throw new IllegalArgumentException("idEvidence は " + String.join("/", SlipIdEvidenceSql.ALL)
                        + " のいずれかを指定してください: " + st);
            }
        }
        wrapper.apply("(" + SlipIdEvidenceSql.STATE + ") IN ("
                + wanted.stream().map(x -> "'" + x + "'").collect(Collectors.joining(",")) + ")");
    }

    private static void applySource(LambdaQueryWrapper<Slip> wrapper, String source) {
        if (source == null || source.isBlank()) return;
        switch (source.trim()) {
            case "EXCEL" -> wrapper.apply(VbaOriginSql.CREATED_EXISTS);
            case "WEB" -> wrapper.apply("NOT " + VbaOriginSql.CREATED_EXISTS);
            default -> throw new IllegalArgumentException("source は WEB / EXCEL のいずれかを指定してください: " + source);
        }
    }

    private static final int MAX_ITEM_NAME_LENGTH = 100;
    private static final String PURCHASE_ONLY = "COALESCE(slips.slip_type,'PURCHASE') = 'PURCHASE'";

    private static void exists(LambdaQueryWrapper<Slip> wrapper, Boolean want, String subquery) {
        if (want == null) return;
        wrapper.apply((want ? "EXISTS (" : "NOT EXISTS (") + subquery + ")");
    }

    private static void ledgerField(LambdaQueryWrapper<Slip> wrapper, Boolean want, String column) {
        if (want == null) return;
        // 全角空白だけの値も空とみなす（BTRIM の文字集合は半角と全角のスペース）
        String blank = "NULLIF(BTRIM(l." + column + ",' \u3000'),'') IS " + (want ? "NOT NULL" : "NULL");
        wrapper.apply(PURCHASE_ONLY + " AND EXISTS (SELECT 1 FROM slip_legal_ledger l WHERE l.slip_id = slips.id AND "
                + blank + ")");
    }

    /** 全角数字・ハイフン混じりの入力から数字だけを取り出す。10〜11 桁でなければ 400 */
    public static String normalizePhone(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String digits = java.text.Normalizer.normalize(raw, java.text.Normalizer.Form.NFKC).replaceAll("[^0-9]", "");
        if (digits.length() < 10 || digits.length() > 11) {
            throw new IllegalArgumentException("電話番号は 10〜11 桁で入力してください");
        }
        return digits;
    }

    /** 台帳の電話が一致する伝票、または電話が一致する顧客の伝票 */
    private static boolean applyPhone(LambdaQueryWrapper<Slip> wrapper, String phone, CustomerMapper customerMapper) {
        String digits = normalizePhone(phone);
        if (digits == null) return false;
        List<Long> customerIds = customerMapper.findLiveCustomerIdsByPhoneDigits(digits);
        wrapper.and(w -> {
            w.apply("slips.id IN (SELECT l.slip_id FROM slip_legal_ledger l WHERE "
                    + "regexp_replace(translate(COALESCE(l.counterparty_phone,''),'０１２３４５６７８９','0123456789'),'[^0-9]','','g') = {0})", digits);
            if (customerIds != null && !customerIds.isEmpty()) w.or().in(Slip::getCustomerId, customerIds);
        });
        return customerIds != null && customerIds.size() >= CANDIDATE_LIMIT;
    }

    /**
     * 電話で探したとき、台帳の電話が一致していない（顧客 id 経由でだけ届いた）行に「現：○○」の印を立てる。
     * 名前の印（{@code SlipService#markMatchedViaCustomer}）は電話では何もしないので、ここで補う。
     */
    public static void markPhoneViaCustomer(List<com.scrapmetalrecycling.dto.SlipDTO> dtos, java.util.Set<Long> ledgerHits) {
        for (com.scrapmetalrecycling.dto.SlipDTO dto : dtos) {
            if (dto.getId() != null && !ledgerHits.contains(dto.getId())) dto.setMatchedViaCustomer(Boolean.TRUE);
        }
    }

    private static void applyStatus(LambdaQueryWrapper<Slip> wrapper, String status) {
        if (status == null || status.trim().isEmpty()) return;
        String s = status.trim();
        if ("COMPLETED".equals(s)) {
            // 検索専用の完了範囲。PDF生成やSAVEDを完了とせず、ページング前に絞る。
            wrapper.in(Slip::getStatus, List.of("PRINTED", "LEDGER_CONFIRMED"));
        } else if ("SALE_UNCONFIRMED".equals(s)) {
            // 状態そのものではなく「売りで、まだ計上していないもの」（V48）。
            // 大王が選んだ補計上の導線 — 一日の終わりに取りこぼしを拾うための絞り込み。
            // status の値を 1 つ増やすのではなくここで訳すのは、
            // <b>これは伝票の状態ではない</b>から（同じ PRINTED でも計上済と未計上が在る）。
            wrapper.eq(Slip::getSlipType, "SALE")
                   .isNull(Slip::getSaleConfirmedAt)
                   .ne(Slip::getStatus, "VOID");
        } else if ("SAVED".equals(s)) {
            // 旧データには status が NULL の行があり、集計はそれも「下書き」に数える。揃える
            wrapper.apply("COALESCE(status,'SAVED') = 'SAVED'");
        } else {
            wrapper.eq(Slip::getStatus, s);
        }
    }

    private static void applySlipType(LambdaQueryWrapper<Slip> wrapper, String slipType, CustomerMapper customerMapper) {
        if (slipType == null || slipType.trim().isEmpty()) return;
        // V3 で列を足したとき DEFAULT は既存行に回らなかったので、古い伝票は
        // slip_type IS NULL のまま。全システムが COALESCE(slip_type,'PURCHASE')
        // で読んでいるので、ここも同じ口径にする — eq だけだと「仕入」で絞った
        // 瞬間に 2026-07 以前の伝票が丸ごと消える。
        String t = slipType.trim();
        if (SlipService.SUSPECT_SLIP_TYPE.equals(t)) {
            // 「相手は売り先なのに伝票は仕入のまま」＝ Excel 由来の取りこぼし候補。
            // VBA は売買を送ってこないので、区分は顧客マスタの売り先フラグからの推定でしか
            // 入らない。フラグを後から立てても既に保存された伝票は PURCHASE のまま残るため、
            // ここで拾って人が 1 枚ずつ確定する（2026-08-12 大王裁定）。
            // findSalesPartners() は統合済み(merged_into_customer_id)を除いており、
            // 本番でも 9 社しか返らないので IN 句は短い。
            List<Long> partnerIds = customerMapper.findSalesPartners().stream()
                    .map(Customer::getId).filter(java.util.Objects::nonNull).collect(Collectors.toList());
            if (partnerIds.isEmpty()) {
                // 売り先が 1 社も登録されていないなら候補は原理的に 0 件。
                // ここで空 IN を組むと SQL エラーになるので、必ず偽になる条件を置く。
                wrapper.apply("1 = 0");
            } else {
                wrapper.and(w -> w.eq(Slip::getSlipType, "PURCHASE").or().isNull(Slip::getSlipType));
                wrapper.in(Slip::getCustomerId, partnerIds);
            }
        } else if ("PURCHASE".equals(t)) {
            wrapper.and(w -> w.eq(Slip::getSlipType, "PURCHASE").or().isNull(Slip::getSlipType));
        } else {
            wrapper.eq(Slip::getSlipType, t);
        }
    }

    /** slip_no 列は int。それを超える番号を入れても 400 にせず「0 件」にする（存在しない番号だから） */
    private static void applySlipNoRange(LambdaQueryWrapper<Slip> wrapper, Long from, Long to) {
        if (from != null) {
            if (from > Integer.MAX_VALUE) wrapper.apply("1 = 0");
            else wrapper.ge(Slip::getSlipNo, Math.max(from, Integer.MIN_VALUE));
        }
        if (to != null) {
            if (to < Integer.MIN_VALUE) wrapper.apply("1 = 0");
            else wrapper.le(Slip::getSlipNo, Math.min(to, Integer.MAX_VALUE));
        }
    }
}
