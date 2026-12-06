package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 別収費用の種類（V184・大王 2026-10-26）。ゴミ（混入物）・タイヤ など。管理者が足し・直し、開単では選ぶだけ。
 *
 * <p>消さない（使った記録が残るため）。使わない種類は {@code showOnEntry = false} にして開単に出さない。</p>
 */
@TableName("off_slip_charge_types")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class OffSlipChargeType {

    public static final String UNIT_KG = "KG";
    public static final String UNIT_PIECE = "PIECE";

    @TableId(type = IdType.AUTO)
    private Long id;

    private String name;

    /** KG（公斤で数える）／PIECE（件で数える） */
    private String unitKind;

    /** 画面に出す単位（kg・本・台…） */
    private String unitLabel;

    /** 既定の単価（円）。開単で 1 件ごとに変えられる */
    private Integer defaultPrice;

    /** 開単の「＋ 別収費用」に出すか */
    private Boolean showOnEntry;

    private Integer sortOrder;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;

    private String updatedBy;
}
