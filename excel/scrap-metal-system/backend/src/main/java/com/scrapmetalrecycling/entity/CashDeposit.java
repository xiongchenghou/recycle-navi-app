package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("cash_deposits")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CashDeposit {

    @TableId(type = IdType.AUTO)
    private Long id;

    private LocalDate depositDate;

    private LocalDateTime depositTime;

    private BigDecimal amount;

    /**
     * OPENING(朝の準備金・仕入用) / ADDITIONAL(日中の追加補充・仕入用) /
     * EXPENSE_FUND(経費用の補充)。
     *
     * <p>前2つは<b>仕入代金を払うための現金</b>であり、同じ現金は仕入記録側で既に
     * 計上されている。税理士の経費一覧の借方に並べると二重計上になるため、
     * 経費一覧に載るのは EXPENSE_FUND だけ（V23 / オーナー確認 2026-08-02）。</p>
     */
    private String depositType;

    /*
     * 金種内訳（V23）。現場は帯封のまま入れる — 紙幣100枚1束、硬貨50枚1本（棒金）。
     * 束を入れるたびに1件記録する運用なので、金額だけでは後から追えない。
     * 保持するのは枚数。束数は画面で換算する。内訳なしの旧データは NULL。
     * 列名は yen_10000 形式（daily_cash_counts と同じ落とし穴があるので @TableField 必須）。
     */
    @TableField("yen_10000") private Integer yen10000;
    @TableField("yen_5000")  private Integer yen5000;
    @TableField("yen_1000")  private Integer yen1000;
    @TableField("yen_500")   private Integer yen500;
    @TableField("yen_100")   private Integer yen100;
    @TableField("yen_50")    private Integer yen50;
    @TableField("yen_10")    private Integer yen10;
    @TableField("yen_5")     private Integer yen5;
    @TableField("yen_1")     private Integer yen1;

    private String operatorName;

    private String notes;

    private LocalDateTime createdAt;

    /** 補充の累計更新（POST /cash/replenish）の冪等キー（V140）。旧来の入金は null */
    private String idempotencyKey;

    /*
     * 消した＝隠すだけ（V167・大王 2026-10-19「误删了也能撤回」）。NULL＝生きている。
     * 読む側の SQL は全部 deleted_at IS NULL で絞る（CashDepositMapper・守りは CashDepositSoftDeleteScopeTest）。
     */
    private LocalDateTime deletedAt;
    private String deletedBy;
    private String deleteReason;

    /** ② の記録の種類（V168）: IN=入れる / OUT=取り出す / EXCHANGE=両替。NULL＝V168 より前（枚数の符号で読む） */
    private String entryKind;

    /** ② の記録の行（V168・JSON 配列）。NULL＝V168 より前（yen_* で読む）。読み書きは CashReplenishLines */
    private String entryLines;
}
