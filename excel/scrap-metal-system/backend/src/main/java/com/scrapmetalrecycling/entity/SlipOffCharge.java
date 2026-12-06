package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 伝票に付いた別収費用の 1 行（V184・大王 2026-10-26）。
 *
 * <p>🔴 伝票の合計・消費税・紙・出納帳には入らない。客へ渡す額から差し引くだけ（表示）。
 * 名前・数え方・単位・既定単価は付けた時点の写し。作廃は伝票の status で判定する。</p>
 */
@TableName("slip_off_charges")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class SlipOffCharge {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long slipId;

    private Long chargeTypeId;

    private String name;

    private String unitKind;

    private String unitLabel;

    private BigDecimal quantity;

    /** 総重量（V187・外場がゴミを総重量・皮重で入れた行だけ。NULL＝数量＝正味だけの行） */
    private BigDecimal grossWeight;

    /** 皮重（V187・grossWeight と対。入っていれば quantity = grossWeight − tareWeight） */
    private BigDecimal tareWeight;

    private Integer unitPrice;

    /** 付けた時点の種類の既定単価（「既定 ¥300 から変更」を出すため） */
    private Integer defaultPrice;

    /** 金額 = floor(数量 × 単価) */
    private Integer amount;

    private Integer sortOrder;

    private LocalDateTime createdAt;

    private String createdBy;
}
