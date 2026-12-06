package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** 銀行明細との照合一覧。照合が無い行は outcome=PENDING。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class BankReconciliationDTO {
    private Long paymentId;
    private Long customerId;
    private String customerName;
    private LocalDate paymentDate;
    private String bankName;
    private BigDecimal systemAmount;
    /** 取消前を含む支払記録そのものの金額。取消済みの照合期待額は systemAmount=0。 */
    private BigDecimal recordedAmount;
    private String paymentStatus;
    private Long reconciliationId;
    private String outcome;
    private BigDecimal statementAmount;
    private BigDecimal differenceAmount;
    private String note;
    private String reconciledBy;
    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime reconciledAt;
    private Integer reconciliationCount;
}
