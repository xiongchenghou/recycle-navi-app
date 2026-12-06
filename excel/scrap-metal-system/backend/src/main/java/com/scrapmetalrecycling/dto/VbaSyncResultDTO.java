package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class VbaSyncResultDTO {
    private String status; // CREATED, EXISTED, UPDATED, ERROR
    private String message;
    private Integer slipNo;
    private Long slipId;
    private SlipDTO slip;
}
