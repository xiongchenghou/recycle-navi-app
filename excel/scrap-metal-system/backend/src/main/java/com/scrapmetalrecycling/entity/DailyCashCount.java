package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.fasterxml.jackson.annotation.JsonSetter;
import com.scrapmetalrecycling.config.RetiredCashDenominationException;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("daily_cash_counts")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class DailyCashCount {

    @TableId(type = IdType.AUTO)
    private Long id;

    private LocalDate countDate;

    /*
     * 金種の列名は yen_10000（数字の前にアンダースコア）。
     * MyBatis-Plus の camel→snake 変換は「小文字→大文字」の境目でしか _ を入れないため、
     * yen10000 は yen10000 に化けて実在しない列を指す。@TableField で明示する。
     *
     * これが無かった間、精算確定（saveCashCount の insert/update）は本番で
     * 100% 500 エラーになっており、daily_cash_counts は 1 行も入っていなかった。
     * その結果「前日繰越」は常に 0、締め後変更の検知も基準を持てず、
     * 税理士報告の検査9（未締め営業日）は毎日全件 WARNING になっていた。
     * 2026-08-02 の受入テストで発覚。EntityColumnMappingTest が再発を止める。
     */
    @Builder.Default
    @TableField("yen_10000")
    private Integer yen10000 = 0;
    @Builder.Default
    @TableField("yen_5000")
    private Integer yen5000 = 0;
    @Builder.Default
    @TableField("yen_1000")
    private Integer yen1000 = 0;
    @Builder.Default
    @TableField("yen_500")
    private Integer yen500 = 0;
    @Builder.Default
    @TableField("yen_100")
    private Integer yen100 = 0;
    @Builder.Default
    @TableField("yen_50")
    private Integer yen50 = 0;
    @Builder.Default
    @TableField("yen_10")
    private Integer yen10 = 0;
    @Builder.Default
    @TableField("yen_5")
    private Integer yen5 = 0;
    @Builder.Default
    @TableField("yen_1")
    private Integer yen1 = 0;

    private BigDecimal countedTotal;

    /** 前日繰越金 = 前日（より前の直近）の counted_total。V3で追加 */
    @Builder.Default
    private BigDecimal openingBalance = BigDecimal.ZERO;

    private BigDecimal expectedTotal;

    private BigDecimal difference;

    private String closedBy;

    private LocalDateTime closedAt;

    private String notes;
    /** 式の版（V139・V163）。1＝旧式（既存の行すべて）、2＝手填の初期資金＋中途の補充−実付額、3＝…−伝票合計（印紙代は決算時に取り出す） */
    @Builder.Default
    private Integer formulaVersion = 1;
    /** 新式の結算の組成項（V139）。formulaVersion=2 の行だけに入る */
    private BigDecimal openingAmount;
    private BigDecimal midDeposits;
    private BigDecimal purchaseSpent;
    /** 第 3 版（V163）: 決算した時の印紙代（取り出す額）と件数、「取り出しました」を押した人と時刻（押さずに決算したら null） */
    private BigDecimal stampTotal;
    private Integer stampCount;
    private String stampOutBy;
    private LocalDateTime stampOutAt;
    /** 結算の送信時に画面が見ていた理論残高（保存しない）。サーバの再計算と違えば 409 EXPECTED_CHANGED */
    @com.baomidou.mybatisplus.annotation.TableField(exist = false)
    private BigDecimal expectedTotalSeen;

    /**
     * V60 で廃止した金種を旧クライアントが送った場合、未知項目として黙って捨てない。
     * 画面側の除去は Task 5 だが、backend は移行直後から九金種契約を守る。
     */
    @JsonSetter("yen2000")
    public void rejectYen2000(Object ignored) {
        throw new RetiredCashDenominationException("yen2000");
    }
}
