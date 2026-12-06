package com.scrapmetalrecycling.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.Data;

/** 別収費用の種類を足す・直す（管理者） */
@Data
public class OffSlipChargeTypeRequest {
    @NotBlank(message = "名前を入れてください")
    @Size(max = 40, message = "名前は 40 字までです")
    private String name;

    @NotNull
    @Pattern(regexp = "KG|PIECE", message = "数え方は kg か 件 です")
    private String unitKind;

    /** 件で数えるときの単位（本・台…）。kg のときは無視して「kg」 */
    @Size(max = 8, message = "単位は 8 字までです")
    private String unitLabel;

    @NotNull(message = "既定の単価を入れてください")
    @Min(value = 0, message = "単価は 0〜999999 円です")
    @Max(value = 999999, message = "単価は 0〜999999 円です")
    private Integer defaultPrice;

    private Boolean showOnEntry;

    private Integer sortOrder;
}
