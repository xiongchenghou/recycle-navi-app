package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("payment_allocations")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PaymentAllocation {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long paymentId;

    private Long shipmentId;

    private BigDecimal allocatedAmount;

    private LocalDateTime createdAt;

    /**
     * {@link #KIND_PAYMENT}＝通帳の入金を充てた分（既定・null で insert すれば DB の既定）／
     * {@link #KIND_FEE}＝入金が少なかった時に人が「振込手数料として締める」を選んだ差額（V210・売鉄記録 裁定 261③）。
     * 出荷の側の消込合計には数え、入金の側の充当合計・未充当には数えない。
     */
    private String kind;

    public static final String KIND_PAYMENT = "PAYMENT";
    public static final String KIND_FEE = "FEE";
}
