package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.scrapmetalrecycling.handler.StringArrayTypeHandler;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@TableName("shipments")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Shipment {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String shipmentNo;

    private LocalDateTime shipmentDate;

    private Long customerId;

    private String customerName;

    /** ステータス: draft, shipped, pending_confirm, adjusting, confirmed, awaiting_payment, partial_paid, settled, voided */
    private String status;

    /** 当方計量重量合計 */
    private BigDecimal ourTotalWeight;

    /** 先方計量重量合計 */
    private BigDecimal theirTotalWeight;

    /** 税抜小計 */
    private BigDecimal subtotalExclTax;

    /** 消費税額 */
    private BigDecimal taxAmount;

    /** 税込合計 */
    private BigDecimal totalInclTax;

    /**
     * 出荷時点の消費税率(%)スナップショット（V26/F8）。派生行は slips.tax_rate の転記。
     * NULL = 旧内税10%確定/手動行（10%解釈）。金額は転記値が権威 — この列から再計算しない。
     */
    private BigDecimal taxRate;

    /** 最終確定金額 */
    private BigDecimal finalAmount;

    /** 支払期日 */
    private LocalDate paymentDueDate;

    private String vehiclePlate;

    private String driverInfo;

    /** 輸送方法: OWN_VEHICLE, PICKUP, THIRD_PARTY */
    private String transportType;

    /** 運賃負担者: OURS, THEIRS */
    private String freightBearer;

    private BigDecimal freightAmount;

    private String operatorName;

    private String notes;

    @TableField(typeHandler = StringArrayTypeHandler.class)
    private String[] tags;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;

    private LocalDateTime confirmedAt;

    /** 派生元のSALE伝票ID（source='SLIP' の場合のみ設定） */
    private Long slipId;

    /** 作成経路: MANUAL（手動作成）| SLIP（SALE伝票から自動派生） */
    private String source;

    /** 紐付く請求書ID（未請求は NULL） */
    private Long invoiceId;

    private LocalDateTime voidedAt;

    private String voidedBy;

    private String voidReason;

    // ── 売掛金リマインダの防重複標記（V41）──
    /** 最後にリマインド通知した日時。書き手は ShipmentMapper.markReminderNotified のみ */
    private LocalDateTime reminderNotifiedAt;

    /**
     * 最後に通知した時点の段階（UPCOMING/DUE_TODAY/WARN/ALERT/SEVERE）。
     * <b>現在の段階とは別物</b> — 段階が上がったときだけ再通知するための比較対象
     * （sync_health_snapshots.notified_status と同構、V14/V41）。
     */
    private String reminderNotifiedSeverity;

    /**
     * 最後に通知した時点の支払期日。現在の期日と食い違ったら（＝再約定で延ばした/早めた）
     * 標記を未通知として扱う — これが無いと SEVERE 通知後に期日を延ばした欠款が永久に沈黙する。
     */
    private LocalDate reminderNotifiedDueDate;

    /** 明細一覧（DB列ではない、Service層で手動ロード） */
    @TableField(exist = false)
    @Builder.Default
    private List<ShipmentItem> items = new ArrayList<>();

    /** 調整記録（DB列ではない、Service層で手動ロード） */
    @TableField(exist = false)
    @Builder.Default
    private List<ShipmentAdjustment> adjustments = new ArrayList<>();
}
