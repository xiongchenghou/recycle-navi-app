package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CompanyNameReview;
import com.scrapmetalrecycling.mapper.CompanyNameReviewMapper;
import com.scrapmetalrecycling.util.CompanyNameReviewGrade;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 既存の法人客の社名を国税庁で裏から点検し、一覧にする（BOARD #55/#61 ④・草稿 v2）。
 *
 * <p><b>読むだけ</b>（大王 2026-09-26「先只读，给大王看」）。顧客マスタには 1 文字も書かない ——
 * 反映は大王が一覧を見て 1 件ずつ決める（別の便）。</p>
 *
 * <p>1 回の {@link #step()} で法人を<b>最多 1 社</b>だけ国税庁へ問い合わせる（ジョブが 8 秒ごとに呼ぶ）。
 * 車道は {@link NtaLookupService.Lane#BATCH}（8/分・200/日）なので、業務と会社しらべの枠は食わない。
 * 日の枠を使い切ったら、その日は問い合わせずに止まり、翌日続きから進む。</p>
 */
@Slf4j
@Service
public class CompanyNameReviewService {

    static final String ACTOR = "batch:company-review";
    /** 1 回の step で法人かどうかだけ見て飛ばす顧客の上限（国税庁へは出ない） */
    static final int SCAN_PAGE = 50;

    public enum StepOutcome { DISABLED, NOT_CONFIGURED, DAY_LIMIT, CHECKED, SKIPPED_ONLY, INTERRUPTED, IDLE }

    private final CompanyNameReviewMapper mapper;
    private final CompanyCandidateService candidates;
    private final NtaLookupService nta;
    /** AI の読みの別枠（一覧の点検は開単・柜台の枠を食わない）を画面へ出すためだけ */
    private final CompanyNameReadingClient ai;
    private final boolean enabled;
    /** どこまで見たか（id）。JVM の中だけ —— 再起動しても控えのある顧客は SQL が外すので二度は問い合わせない */
    private long cursor;

    public CompanyNameReviewService(CompanyNameReviewMapper mapper, CompanyCandidateService candidates,
                                    NtaLookupService nta, CompanyNameReadingClient ai,
                                    @Value("${app.company-lookup.batch.enabled:false}") boolean enabled) {
        this.mapper = mapper;
        this.candidates = candidates;
        this.nta = nta;
        this.ai = ai;
        this.enabled = enabled;
    }

    public boolean isEnabled() {
        return enabled;
    }

    /** 1 歩進める。国税庁へは最多 1 社ぶん。ジョブからだけ呼ぶ */
    public synchronized StepOutcome step() {
        if (!enabled) return StepOutcome.DISABLED;
        if (!nta.isConfigured()) return StepOutcome.NOT_CONFIGURED;
        List<Map<String, Object>> rows = mapper.findNextToReview(cursor, SCAN_PAGE);
        if (rows.isEmpty()) {
            if (cursor == 0) return StepOutcome.IDLE;
            cursor = 0; // 一周した。次の step で頭から（名前が変わった顧客を拾う）
            return StepOutcome.IDLE;
        }
        for (Map<String, Object> row : rows) {
            long id = ((Number) row.get("id")).longValue();
            String name = (String) row.get("name");
            String invoice = (String) row.get("invoiceRegistration");
            if (!CustomerCategoryResolver.isCorporate((String) row.get("customerKind"), name, invoice)) {
                save(notCorporate(id, name));
                cursor = id;
                continue;
            }
            if (nta.batchRemainingToday() <= 0) return StepOutcome.DAY_LIMIT;
            CompanyCandidateService.Result r = candidates.find(
                    new NtaLookupService.Caller(ACTOR, NtaLookupService.Lane.BATCH),
                    name, invoice, null, (String) row.get("regionHint"));
            if (CompanyNameReviewGrade.interrupted(r)) {
                // 混雑・日の枠切れ。記録しない（「見つからない」に化けさせない）・この顧客からやり直す
                return StepOutcome.INTERRUPTED;
            }
            save(toReview(id, name, CompanyNameReviewGrade.grade(r)));
            cursor = id;
            return StepOutcome.CHECKED;
        }
        return StepOutcome.SKIPPED_ONLY;
    }

    static CompanyNameReview toReview(long customerId, String name, CompanyNameReviewGrade.Graded g) {
        var top = g.top();
        return CompanyNameReview.builder()
                .customerId(customerId)
                .checkedName(name)
                .grade(g.grade())
                .hitStep(g.hitStep())
                .officialName(top == null ? null : top.name())
                .corporateNumber(top == null ? null : top.corporateNumber())
                .registrationNumber(top == null ? null : top.registrationNumber())
                .invoiceRegistered(top == null ? null : top.invoiceRegistered())
                .address(top == null ? null : blankToNull(top.address()))
                .closed(top != null && top.closed())
                .candidateCount(g.candidateCount())
                .reasons(truncate(g.reasons(), 200))
                .attempts(truncate(g.attempts(), 500))
                .ntaCalls(g.ntaCalls())
                .checkedAt(LocalDateTime.now(JstBusinessDate.ZONE))
                .build();
    }

    private static CompanyNameReview notCorporate(long customerId, String name) {
        return CompanyNameReview.builder()
                .customerId(customerId).checkedName(name).grade(CompanyNameReview.NOT_CORPORATE)
                .closed(false).candidateCount(0).ntaCalls(0)
                .checkedAt(LocalDateTime.now(JstBusinessDate.ZONE)).build();
    }

    /**
     * 消してから入れる。{@code updateById} は null の欄を SET から落とすので、点検し直して
     * 「候補なし」になった行に前回の正式名が残ってしまう（既知の坑）。
     */
    @Transactional
    void save(CompanyNameReview review) {
        mapper.deleteById(review.getCustomerId());
        mapper.insert(review);
    }

    /** 画面の一覧。法人でない行は出さない。進み具合と今日の残り回数も返す */
    public Map<String, Object> list() {
        Map<String, Long> byGrade = new HashMap<>();
        for (Map<String, Object> m : mapper.countByGrade()) {
            byGrade.put((String) m.get("grade"), ((Number) m.get("n")).longValue());
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("enabled", enabled);
        out.put("configured", nta.isConfigured());
        out.put("dailyLimit", nta.batchDailyLimit());
        out.put("remainingToday", nta.batchRemainingToday());
        // AI の読み（規則で 0 件の社だけ・1 社 1 回）: 一覧の点検は別枠で、開単・柜台の枠（既定 300/日）は減らない
        out.put("aiDailyLimit", ai.dailyLimit(true));
        out.put("aiRemainingToday", ai.remainingToday(true));
        out.put("aiBusinessDailyLimit", ai.dailyLimit(false));
        out.put("liveCustomers", mapper.countLiveCustomers());
        out.put("countsByGrade", byGrade);
        out.put("rows", mapper.findListRows());
        return out;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }

    private static String truncate(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max);
    }
}
