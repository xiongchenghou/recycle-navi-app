package com.scrapmetalrecycling.dto;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;

/**
 * 伝票の別収費用の 1 行（保存の要求と返事の両方で使う・大王 2026-10-26）。
 *
 * <p>要求では chargeTypeId・quantity・unitPrice だけを読む（名前・数え方・単位・既定単価は種類から写す）。
 * amount はサーバーが floor(数量 × 単価) で決める（送られた値は使わない）。</p>
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class OffSlipChargeLine {
    private Long id;

    @NotNull(message = "別収費用の種類を選んでください")
    private Long chargeTypeId;

    @Size(max = 40)
    private String name;
    private String unitKind;
    private String unitLabel;

    @NotNull(message = "別収費用の数量を入れてください")
    @DecimalMin(value = "0.1", message = "別収費用の数量は 0.1〜99999.9 で入れてください")
    @DecimalMax(value = "99999.9", message = "別収費用の数量は 0.1〜99999.9 で入れてください")
    private BigDecimal quantity;

    @NotNull(message = "別収費用の単価を入れてください")
    @Min(value = 0, message = "別収費用の単価は 0〜999999 円で入れてください")
    @Max(value = 999999, message = "別収費用の単価は 0〜999999 円で入れてください")
    private Integer unitPrice;

    /**
     * 総重量・皮重（V187・任意・対で送る）。外場がゴミを量った行（D 草稿 3DUeBkSR 案 1）。
     * 入っていれば数量はサーバーが総重量 − 皮重で決める（送られた quantity は使わない）。重さで数える種類だけ。
     */
    @DecimalMin(value = "0", message = "別収費用の総重量は 0〜99999.9 で入れてください")
    @DecimalMax(value = "99999.9", message = "別収費用の総重量は 0〜99999.9 で入れてください")
    private BigDecimal grossWeight;

    @DecimalMin(value = "0", message = "別収費用の皮重は 0〜99999.9 で入れてください")
    @DecimalMax(value = "99999.9", message = "別収費用の皮重は 0〜99999.9 で入れてください")
    private BigDecimal tareWeight;

    private Integer defaultPrice;
    private Integer amount;
}
