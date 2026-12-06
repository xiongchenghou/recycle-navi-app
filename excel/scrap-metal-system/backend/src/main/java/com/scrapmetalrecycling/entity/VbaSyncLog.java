package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

@TableName("vba_sync_logs")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class VbaSyncLog {
    @TableId(type = IdType.AUTO)
    private Long id;

    private Integer slipNo;
    private Long slipId;
    private String status;
    private String source;
    private Boolean updateIfExists;
    private String message;
    private String requestSummary;
    private String responseSummary;

    /**
     * この push 時点で判明した欠番の件数（V14 / F5-B1）。
     *
     * <p><b>NULL は「0件」ではなく「評価していない」</b>。評価しないのは
     * (a) CREATED 以外、(b) 後追いの穴埋め push（既存の最先端より下に着地）、
     * (c) 走査幅が異常に広い場合。0 と NULL を区別できないと、後から
     * 「検出が動いていたのか、動いた上で0件だったのか」が分からなくなる。</p>
     */
    private Integer gapDetectedCount;

    /** 上記番号のカンマ区切り（先頭N件で打ち切り。実数は {@code gapDetectedCount}） */
    private String gapDetectedNumbers;

    /** Web 日常主系统への切替後に受け入れた Excel/VBA 同期。拒否せず提醒する。 */
    private Boolean emergencyAfterWebPrimary;

    private LocalDateTime createdAt;
}
