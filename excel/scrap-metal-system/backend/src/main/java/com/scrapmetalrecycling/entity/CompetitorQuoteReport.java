package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 店員が客から聞いた相手の店頭価格（V223〔仮番〕・裁定 306 卡答 6「官网价＋店員補録・新しい方を優先」）。
 * 円/kg・税込。誤入力は消さずに取り消し印（voidedAt）。
 */
@TableName("competitor_quote_reports")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CompetitorQuoteReport {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String competitorCode;
    private Long productId;
    private BigDecimal pricePerKg;
    private LocalDate quotedOn;
    /** 誰から聞いたか（任意） */
    private Long customerId;
    private String note;
    private String recordedBy;
    private LocalDateTime recordedAt;
    private String voidedBy;
    private LocalDateTime voidedAt;
}
