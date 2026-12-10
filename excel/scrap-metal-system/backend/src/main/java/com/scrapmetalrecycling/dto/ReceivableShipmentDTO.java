package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 未収出荷の一覧行（売掛金ワークベンチの母数）。
 *
 * <p>金額3フィールド（totalInclTax / paidAmount / remaining）は Service 層で
 * ZERO を詰めて<b>決して null にしない</b> — Jackson が non_null 設定のため
 * null だと欄ごと JSON から消え、前端の合計計算が NaN になる。</p>
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ReceivableShipmentDTO {

    private Long shipmentId;
    private String shipmentNo;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime shipmentDate;

    private Long customerId;
    private String customerName;

    /** 税込金額（null なら ZERO） */
    private BigDecimal totalInclTax;

    /** 消込済み合計（null なら ZERO） */
    private BigDecimal paidAmount;

    /** 残額 = totalInclTax - paidAmount（0 以下の行は一覧に出さない） */
    private BigDecimal remaining;

    @JsonFormat(pattern = "yyyy-MM-dd")
    private LocalDate paymentDueDate;

    /** awaiting_payment / partial_paid */
    private String status;

    /** 派生元の伝票（SALE伝票由来のときのみ） */
    private Long slipId;

    /** 派生元の伝票番号（slipId がある行のみ）。画面から元伝票へ飛ぶ導線用（2026-09-01 F-15②） */
    private Integer slipNo;

    /** 紐付いた請求書（未請求なら null） */
    private Long invoiceId;

    /** MANUAL / SLIP */
    private String source;

    /**
     * 最後にリマインド通知した段階（UPCOMING/DUE_TODAY/WARN/ALERT/SEVERE。未通知は null）。
     * ReceivableReminderService の防重複判定用（V41）— 画面は使わなくてよい。
     */
    private String reminderNotifiedSeverity;

    /** 最後に通知した時点の支払期日。現期日と食い違えば標記は無効（再約定済み）。 */
    private LocalDate reminderNotifiedDueDate;

    /** 元伝票がテスト伝票か。リマインドから除くためだけに使う（API には出さない）。 */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private Boolean testSlip;
}
