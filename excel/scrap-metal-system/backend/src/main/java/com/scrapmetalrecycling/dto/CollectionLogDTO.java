package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CollectionLogDTO {

    private Long id;
    private Long customerId;
    private Long shipmentId;

    @JsonFormat(pattern = "yyyy-MM-dd")
    private LocalDate actionDate;

    /** 督促方法: PHONE, EMAIL, VISIT, LETTER, FAX */
    private String method;

    private String content;
    private String response;
    private String nextAction;
    private String operatorName;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime createdAt;
}
