package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Objects;

/** Excel/VBA を止めずに受け入れ、Web 日常運用切替後の緊急時書込みを独立して監査する。 */
@Service
@RequiredArgsConstructor
@Slf4j
public class VbaWriteAuditService {

    private final JdbcTemplate jdbcTemplate;
    private final CompanySettingsMapper companySettingsMapper;

    /**
     * 監査障害で現場の Excel 書込みを止めない。独立トランザクションで記録し、
     * 呼出元には切替後かどうかだけ返す。
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean record(String operation, String source, Object referenceNo,
                          String resultStatus, LocalDateTime receivedAt) {
        LocalDateTime effectiveAt = receivedAt != null ? receivedAt : LocalDateTime.now();
        boolean emergency = isAfterWebPrimaryCutover(effectiveAt);
        try {
            jdbcTemplate.update("INSERT INTO vba_write_events "
                            + "(operation, source, reference_no, result_status, "
                            + "emergency_after_web_primary, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    operation,
                    source == null || source.isBlank() ? "excel-vba" : source,
                    referenceNo != null ? String.valueOf(referenceNo) : null,
                    resultStatus == null || resultStatus.isBlank() ? "ACCEPTED" : resultStatus,
                    emergency,
                    effectiveAt);
        } catch (Exception unavailable) {
            log.warn("VBA書込み監査を記録できません。業務処理は継続します: operation={}, reason={}",
                    operation, unavailable.getMessage());
        }
        return emergency;
    }

    private boolean isAfterWebPrimaryCutover(LocalDateTime receivedAt) {
        try {
            return companySettingsMapper.selectList(null).stream()
                    .map(CompanySettings::getWebPrimarySince)
                    .filter(Objects::nonNull)
                    .findFirst()
                    .map(since -> !receivedAt.toLocalDate().isBefore(since))
                    .orElse(false);
        } catch (Exception unavailable) {
            log.warn("Web日常運用の開始日を確認できません。VBA書込みは通常監査として記録します: {}",
                    unavailable.getMessage());
            return false;
        }
    }
}
