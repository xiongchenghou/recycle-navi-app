package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ShipmentAdjustmentDTO {

    private Long id;
    private Long shipmentId;
    private Long lineId;
    private String adjustmentType;
    private BigDecimal originalValue;
    private BigDecimal adjustedValue;
    private String reason;
    private String operatorName;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime createdAt;
}
