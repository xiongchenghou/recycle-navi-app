package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/** 取引相手の明示設定と記録済み分布。今回の支払方法を変更する命令ではない。 */
@JsonInclude(JsonInclude.Include.ALWAYS)
public record PaymentMethodReminderDTO(
        long customerId,
        String slipType,
        LocalDateTime observedAt,
        String masterMethod,
        boolean masterApplicable,
        LocalDateTime masterRecordUpdatedAt,
        String recommendedMethod,
        String recommendationSource,
        History history,
        List<String> limitations) {

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record History(
            String source,
            LocalDate dateFrom,
            LocalDate dateTo,
            String timeZone,
            int limit,
            boolean truncated,
            boolean available,
            int transactionCount,
            int unknownTransactionCount,
            LocalDateTime latestTransactionAt,
            List<MethodCount> counts) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record MethodCount(String paymentMethod, int transactionCount, LocalDateTime latestTransactionAt) {}
}
