package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 伝票番号予約。
 * /slips/reserve-slip-no で nextval('slip_no_seq') した番号を記録し、
 * その番号で伝票が作成された時点で行を削除する（消し込み）。
 * 24時間を超えて未使用の予約番号は次回採番時に再利用され、恒久欠番を防ぐ。
 */
@TableName("slip_no_reservations")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class SlipNoReservation {

    @TableId(value = "slip_no", type = IdType.INPUT)
    private Integer slipNo;

    private LocalDateTime reservedAt;
}
