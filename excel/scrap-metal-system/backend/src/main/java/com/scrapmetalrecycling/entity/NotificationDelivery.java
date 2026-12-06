package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("notification_deliveries")
public class NotificationDelivery {
    @TableId(type = IdType.AUTO)
    private Long id;
    private String eventKey;
    private String eventType;
    private String channel;
    private String subject;
    private String body;
    private String htmlBody;
    private String status;
    private Integer attemptCount;
    private String lastError;
    private LocalDateTime lastAttemptAt;
    private LocalDateTime sentAt;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
