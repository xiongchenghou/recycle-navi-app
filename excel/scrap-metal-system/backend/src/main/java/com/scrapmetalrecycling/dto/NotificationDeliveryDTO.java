package com.scrapmetalrecycling.dto;

import com.scrapmetalrecycling.entity.NotificationDelivery;

import java.time.LocalDateTime;

/** 管理画面用。再送本文や宛先設定は返さない。 */
public record NotificationDeliveryDTO(
        Long id,
        String eventType,
        String channel,
        String status,
        int attemptCount,
        String lastError,
        LocalDateTime lastAttemptAt,
        LocalDateTime sentAt,
        LocalDateTime createdAt) {

    public static NotificationDeliveryDTO from(NotificationDelivery row) {
        return new NotificationDeliveryDTO(
                row.getId(), row.getEventType(), row.getChannel(), row.getStatus(),
                row.getAttemptCount() == null ? 0 : row.getAttemptCount(),
                row.getLastError(), row.getLastAttemptAt(), row.getSentAt(), row.getCreatedAt());
    }
}
