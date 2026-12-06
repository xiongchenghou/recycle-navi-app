package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.entity.CompetitorSetting;
import com.scrapmetalrecycling.mapper.CompetitorSettingMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 競合先の「比較する／しない」（大王 2026-12-03 問答卡）。
 *
 * <p>オフ＝<b>取得しない・画面に出さない・日報に入れない</b>。過去に取った価格は
 * {@code competitor_prices} に残したまま（消さない）で、オンに戻せば次の取得から続く。</p>
 */
@Service
@RequiredArgsConstructor
public class CompetitorSettingService {

    private final CompetitorSettingMapper mapper;

    public List<CompetitorSetting> list() {
        return mapper.selectList(new LambdaQueryWrapper<CompetitorSetting>()
                .orderByAsc(CompetitorSetting::getSortOrder));
    }

    /** 比較する社のコード（並び順どおり） */
    public Set<String> enabledCodes() {
        Set<String> codes = new LinkedHashSet<>();
        for (CompetitorSetting s : list()) {
            if (Boolean.TRUE.equals(s.getEnabled())) codes.add(s.getCode());
        }
        return codes;
    }

    public boolean isEnabled(String code) {
        return enabledCodes().contains(code);
    }

    public CompetitorSetting setEnabled(String code, boolean enabled, String operatorName) {
        CompetitorSetting s = mapper.selectById(code);
        if (s == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "競合先が見つかりません: " + code);
        }
        s.setEnabled(enabled);
        // 時刻は応用側で JST を明示して書く（DB の DEFAULT は RDS で UTC になる）
        s.setUpdatedAt(LocalDateTime.now(JstBusinessDate.ZONE));
        s.setUpdatedBy(operatorName);
        mapper.updateById(s);
        return s;
    }
}
