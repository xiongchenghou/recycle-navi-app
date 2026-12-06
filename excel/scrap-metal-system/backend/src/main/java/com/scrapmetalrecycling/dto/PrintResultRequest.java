package com.scrapmetalrecycling.dto;

import lombok.*;

/**
 * 印刷結果報告（F3）— POST /slips/{id}/print-result
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PrintResultRequest {

    /** SUCCESS / FAILED / MANUAL_FAILED / SKIPPED（意図して印刷しなかった — ログのみ、タスクは積まない） */
    private String result;

    /** FIRST / REPRINT */
    private String printType;

    private String errorMessage;
}
