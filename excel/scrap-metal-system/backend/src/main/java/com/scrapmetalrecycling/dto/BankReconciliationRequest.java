package com.scrapmetalrecycling.dto;

import jakarta.validation.constraints.NotNull;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;

/** 銀行明細に実際に記載された金額。差異時は理由・次の処理を note に残す。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class BankReconciliationRequest {
    @NotNull(message = "statementAmount is required")
    private BigDecimal statementAmount;
    private String note;
}
