package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** 朝の Slack（価格差の知らせ）を 1 日 1 回にする控え（V223〔仮番〕）。送れた日だけ行がある。 */
@TableName("retention_alert_log")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class RetentionAlertLog {

    @TableId(type = IdType.INPUT)
    private LocalDate alertDate;

    private LocalDateTime sentAt;
    private String summary;
}
