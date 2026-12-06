package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;

@TableName("shipment_items")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ShipmentItem {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long shipmentId;

    private Integer lineNo;

    private Long productId;

    private String productName;

    /** 合意単価 */
    private BigDecimal agreedUnitPrice;
    /** 単価の税区分。派生伝票の原価を保持する。 */
    private String priceTaxMode;

    /** 最終確定単価（調整後） */
    private BigDecimal finalUnitPrice;

    /** 当方計量重量 */
    private BigDecimal ourWeight;

    /** 先方計量重量 */
    private BigDecimal theirWeight;

    /** 風袋重量 */
    private BigDecimal tareWeight;

    /** 総重量 */
    private BigDecimal grossWeight;

    /** 正味重量（当方計量 - 風袋） */
    private BigDecimal netWeight;

    /** 最終確定重量（調整後） */
    private BigDecimal finalWeight;

    /** 行金額 = floor(netWeight * agreedUnitPrice) */
    private BigDecimal lineAmount;

    /** 品質メモ */
    private String qualityNotes;
}
