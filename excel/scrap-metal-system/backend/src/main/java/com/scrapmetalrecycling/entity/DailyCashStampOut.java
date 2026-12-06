package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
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
 * 現金日結 STEP 1「印紙代を取り出しました」の記録（V163・大王 2026-10-18 D 草稿 v2）。1 日 1 行・取り消しは行を消す。
 *
 * <p>押した時の印紙代（額・件数）を残す。後から印紙代が変わった（伝票の追加・取消）ら、画面は今の額と比べて
 * もう一度 STEP 1 を出す。決算のとき、今の額と一致していれば {@link DailyCashCount} の行へ写す。</p>
 */
@TableName("daily_cash_stamp_outs")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class DailyCashStampOut {

    @TableId(type = IdType.INPUT)
    private LocalDate outDate;

    private BigDecimal amount;

    private Integer slipCount;

    private String takenBy;

    private LocalDateTime takenAt;
}
