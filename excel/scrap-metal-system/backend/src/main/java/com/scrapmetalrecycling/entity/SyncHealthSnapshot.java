package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 同期健全性スナップショット（V13 / F5）。
 * 1営業日1行。再生成は business_date の UPSERT で冪等に上書きする。
 *
 * <p>API（日次詳細・range・summary）はすべて常にライブ再計算で返す。本テーブルは
 * <b>監査証跡</b>（その夜 23:30 に何が見えていたか）専用であり、画面の権威ではない。
 * 凍結値を画面に出すと、同じ日が詳細では OK・トレンドでは ALERT のように
 * 1画面で食い違うため。</p>
 */
@TableName("sync_health_snapshots")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class SyncHealthSnapshot {

    @TableId(type = IdType.AUTO)
    private Long id;

    private LocalDate businessDate;

    private LocalDateTime generatedAt;

    /** 当日伝票の最小/最大番号（VOIDも番号を占有するため含む。伝票0件なら NULL） */
    private Integer slipNoMin;
    private Integer slipNoMax;

    /**
     * 実際に走査した番号窓 = [前日までの高水位 + 1, 当日の最大番号]。
     * slipNoMin〜slipNoMax ではなくこちらが検査の実効範囲（走査省略時は NULL）。
     */
    private Integer scanFrom;
    private Integer scanTo;

    /** 走査を省略した（幅の上限超過・窓が空）。true なら gapCount=0 は「問題なし」ではない */
    private Boolean scanSkipped;

    /** 走査窓内で伝票も有効予約も無い番号の総数 */
    private Integer gapCount;

    /** 上記番号のカンマ区切り（最大 {@code GAP_NUMBERS_CAP} 件。超過分は notes に件数のみ） */
    private String gapNumbers;

    private Integer vbaSyncedCount;
    private Integer webCreatedCount;
    private Integer vbaErrorCount;

    private LocalDateTime lastVbaSyncAt;

    /** 最後の成功同期からの経過分（表示用。状態判定には使わない） */
    private Integer staleMinutes;

    /** 状態判定に使った同期ラグ = max(0, lastSlipAt - lastVbaSyncAt)。測れなければ NULL */
    private Integer syncLagMinutes;

    /** OK / WARN / ALERT */
    private String status;

    /** 判定理由・打ち切り件数などの人間向け説明（改行区切り） */
    private String notes;

    /**
     * この業務日について最後にアラート通知した時刻（V14/B2）。NULL = 未通知。
     * 営業時間ポーリング（15〜30分間隔）が同じ欠番で毎回 LINE を投げないための状態。
     */
    private LocalDateTime notifiedAt;

    /**
     * 最後に<b>通知した</b>ときの状態（WARN/ALERT）。NULL = 未通知。
     * {@code status}（今の状態）とは別物 — WARN で通知した日が ALERT に悪化したら
     * クールダウン中でも即通知したいので、その判定にこちらを使う。
     */
    private String notifiedStatus;

    private LocalDateTime createdAt;
}
