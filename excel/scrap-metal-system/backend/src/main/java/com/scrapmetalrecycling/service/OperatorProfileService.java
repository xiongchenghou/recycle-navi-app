package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.OperatorProfile;
import com.scrapmetalrecycling.mapper.OperatorProfileMapper;
import com.scrapmetalrecycling.mapper.OperatorStatsMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 操作員の人事档案の読み書きと、業務実績の取りまとめ。
 */
@Service
@RequiredArgsConstructor
public class OperatorProfileService {

    /** 月別推移で遡る月数 */
    private static final int MONTHLY_WINDOW = 12;

    private final OperatorProfileMapper profileMapper;
    private final OperatorStatsMapper statsMapper;

    /** 档案が無い操作員でも空の器を返す（画面が null を踏まないように） */
    public OperatorProfile getOrEmpty(Long operatorId) {
        OperatorProfile p = profileMapper.selectById(operatorId);
        return p != null ? p : OperatorProfile.builder().operatorId(operatorId).build();
    }

    /**
     * 档案を保存する。
     *
     * <p><b>既存行は消して入れ直す。{@code updateById} を使わない。</b>
     * MyBatis Plus の既定の更新戦略は NOT_NULL で、<b>null の項目を UPDATE 文に含めない</b>。
     * そのままだと「一度入れた住所を空にする」ができず、消したつもりの値が黙って残る。
     * このリポジトリは同じ穴で 3 回事故を起こしている（写真の最後 1 枚が消せない件、
     * {@code ledger_confirmed_at} が取消で消えない件、本件）。1:1 の小さな表なので
     * 消して入れ直すのが最も単純で、取りこぼしが原理的に起きない。
     * 作成時刻だけは引き継ぐ。</p>
     */
    @Transactional
    public void save(Long operatorId, OperatorProfile incoming) {
        OperatorProfile existing = profileMapper.selectById(operatorId);
        LocalDateTime now = LocalDateTime.now();

        incoming.setOperatorId(operatorId);
        incoming.setUpdatedAt(now);

        if (existing == null) {
            incoming.setCreatedAt(now);
            profileMapper.insert(incoming);
            return;
        }
        incoming.setCreatedAt(existing.getCreatedAt() != null ? existing.getCreatedAt() : now);
        profileMapper.deleteById(operatorId);
        profileMapper.insert(incoming);
    }

    /**
     * 業務実績。
     *
     * <p>⚠️ <b>名前で束ねている</b>（{@code slips} に {@code operator_id} は無い）。
     * 改名した人は改名前が出ず、同姓同名は合算される。画面にその旨を出すこと。</p>
     */
    public Map<String, Object> workStats(String operatorName) {
        return workStats(null, operatorName);
    }

    /**
     * 業務実績。旧い名前（V222〔仮番〕）の伝票も同じ人として数える。
     * {@code formerNames} は旧い名前ごとの枚数（画面の注「旧い名前「…」の N 枚を含む」）。
     */
    public Map<String, Object> workStats(Long operatorId, String operatorName) {
        Map<String, Object> result = new LinkedHashMap<>();
        if (operatorName == null || operatorName.isBlank()) {
            result.put("byType", List.of());
            result.put("monthly", List.of());
            result.put("matchedByName", operatorName);
            return result;
        }

        List<Map<String, Object>> byType = new ArrayList<>(statsMapper.aggregateByType(operatorId, operatorName));
        List<Map<String, Object>> monthly = new ArrayList<>(statsMapper.aggregateMonthly(
                operatorId, operatorName, LocalDateTime.now().minusMonths(MONTHLY_WINDOW).withDayOfMonth(1)));

        long totalSlips = byType.stream().mapToLong(m -> asLong(m.get("slip_count"))).sum();

        result.put("byType", byType);
        result.put("monthly", monthly);
        result.put("totalSlips", totalSlips);
        result.put("matchedByName", operatorName);
        result.put("formerNames", operatorId == null ? List.of() : statsMapper.countByFormerName(operatorId));
        return result;
    }

    /** 直近 30 日の開単枚数（一覧の列）。旧い名前も数える */
    public long slipsLast30Days(Long operatorId, String operatorName) {
        if (operatorName == null || operatorName.isBlank()) return 0L;
        return statsMapper.countSince(operatorId, operatorName,
                LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE).toLocalDate().minusDays(30).atStartOfDay());
    }

    private long asLong(Object o) {
        if (o == null) return 0L;
        if (o instanceof Number n) return n.longValue();
        if (o instanceof BigDecimal b) return b.longValue();
        return 0L;
    }
}
