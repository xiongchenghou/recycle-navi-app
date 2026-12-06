package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;

/**
 * 現金外の経費「支払手数料」の 1 行（裁定 275）。売りの入金が残より少なく、人が「振込手数料として締める」を選んだ差額
 * （{@code payment_allocations.kind = 'FEE'}・V210）を、伝票 1 枚ずつ入金日で並べたもの。
 *
 * <p>🔴 <b>保存しない・派生だけ</b>。唯一の出どころは FEE の行で、入金を取り消すと FEE の行ごと消える（＝ここからも消える）。
 * 経費（{@code cash_expenses}）は小口現金の財布なので、ここへ書くと金庫の残高・日結・税理士の経費一覧の差引残高が
 * 手数料の分だけ狂う —— 現金は 1 円も動いていない。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class TransferFeeExpenseRow {
    /** 入金日（＝この手数料が属する日・月） */
    private LocalDate paymentDate;
    private BigDecimal amount;
    private Long paymentId;
    private Long allocationId;
    private Integer slipNo;
    /** 買主（主档の名前・無ければ伝票／出荷の名前） */
    private String buyerName;
}
