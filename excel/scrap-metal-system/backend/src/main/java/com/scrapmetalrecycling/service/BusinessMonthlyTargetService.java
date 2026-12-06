package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.BusinessMonthlyTargetMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 今月の仕入目標（大王 2026-10-22 問答卡 Q1）。営業日報・月報が進みを測る物差し。
 * 空にすれば「目標 未設定」に戻り、日報は先月同日比だけ出す（0 を目標として保存しない）。
 */
@Service
@RequiredArgsConstructor
public class BusinessMonthlyTargetService {

    /** 打ち間違いの上限（14 桁＝100 兆円未満・NUMERIC(14,0) の幅）。 */
    static final BigDecimal MAX = new BigDecimal("99999999999999");

    private final BusinessMonthlyTargetMapper mapper;

    public Map<String, Object> get(String month) {
        YearMonth ym = parseMonth(month);
        Map<String, Object> row = mapper.find(ym.atDay(1));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("month", ym.toString());
        out.put("purchaseAmount", row == null ? null : row.get("purchase_amount"));
        out.put("updatedBy", row == null ? null : row.get("updated_by"));
        out.put("updatedAt", row == null ? null : row.get("updated_at"));
        return out;
    }

    /** {@code amount} が null なら目標を外す。 */
    public Map<String, Object> save(String month, BigDecimal amount, CurrentActor actor) {
        YearMonth ym = parseMonth(month);
        String by = actor == null ? null : actor.loginCode();
        if (by == null || by.isBlank()) throw new IllegalArgumentException("設定した操作員が特定できません");
        if (amount == null) {
            mapper.delete(ym.atDay(1));
        } else {
            if (amount.signum() <= 0) throw new IllegalArgumentException("目標は 1 円以上で入れてください（外すときは空にします）");
            if (amount.stripTrailingZeros().scale() > 0) throw new IllegalArgumentException("目標は円単位で入れてください");
            if (amount.compareTo(MAX) > 0) throw new IllegalArgumentException("目標の桁が多すぎます");
            mapper.upsert(ym.atDay(1), amount, by, LocalDateTime.now(JstBusinessDate.ZONE));
        }
        return get(ym.toString());
    }

    static YearMonth parseMonth(String month) {
        if (month == null || month.isBlank()) return YearMonth.from(LocalDate.now(JstBusinessDate.ZONE));
        try {
            return YearMonth.parse(month.strip());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("月は YYYY-MM で指定してください");
        }
    }
}
