package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 現金日結の「今日の開始残高」を手で決めた記録（V122・Q-20260926-16）。
 *
 * <p>1 日 1 行。行が無い日は前回の実測（{@link DailyCashCount#getCountedTotal()}）を引き継ぐ。
 * 翌日の繰越はこの値ではなく、その日の実測から取る。</p>
 *
 * <p>{@code carriedAmount} / {@code carriedFrom} は「手で決めた瞬間に自動で引き継いでいた額と、その実測の日」。
 * 自由入力にした代価（金が合わなくなった日を後から追いにくい）を埋めるための控えで、画面の「昨日の実測より ±X」の元。</p>
 */
@TableName("daily_cash_openings")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class DailyCashOpening {

    @TableId(type = IdType.INPUT)
    private LocalDate businessDate;

    private BigDecimal amount;
    /** 面額で手填した行か（V139）。true のとき amount は面額×枚数の合計（DB の CHECK が固定）。false＝合計だけの旧行 */
    @Builder.Default
    private Boolean hasDenominations = Boolean.FALSE;
    /*
     * 金種の列名は yen_10000（数字の前にアンダースコア）。camel→snake 変換では出ないので @TableField で明示する
     * （DailyCashCount と同じ。EntityColumnMappingTest が再発を止める）。
     */
    @Builder.Default @TableField("yen_10000") private Integer yen10000 = 0;
    @Builder.Default @TableField("yen_5000") private Integer yen5000 = 0;
    @Builder.Default @TableField("yen_1000") private Integer yen1000 = 0;
    @Builder.Default @TableField("yen_500") private Integer yen500 = 0;
    @Builder.Default @TableField("yen_100") private Integer yen100 = 0;
    @Builder.Default @TableField("yen_50") private Integer yen50 = 0;
    @Builder.Default @TableField("yen_10") private Integer yen10 = 0;
    @Builder.Default @TableField("yen_5") private Integer yen5 = 0;
    @Builder.Default @TableField("yen_1") private Integer yen1 = 0;

    private BigDecimal carriedAmount;

    private LocalDate carriedFrom;

    private String notes;

    private String setBy;

    /** アプリが JST で書く（DB DEFAULT を置いていない） */
    private LocalDateTime setAt;
}
