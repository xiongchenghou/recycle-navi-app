package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.NotificationDeliveryDTO;
import com.scrapmetalrecycling.entity.NotificationDelivery;
import com.scrapmetalrecycling.mapper.NotificationDeliveryMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
@RequiredArgsConstructor
public class NotificationDeliveryLedgerService {
    private final NotificationDeliveryMapper mapper;

    /** 外側の伝票事务とは別に claim を確定し、同じ event/channel の二重送信を防ぐ。 */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Claim claim(String eventKey, String eventType, String channel,
                       String subject, String body, String htmlBody) {
        NotificationDelivery row = new NotificationDelivery();
        row.setEventKey(eventKey);
        row.setEventType(eventType);
        row.setChannel(channel);
        row.setSubject(subject);
        row.setBody(body);
        row.setHtmlBody(htmlBody);
        boolean created = mapper.insertClaim(row) == 1;
        NotificationDelivery persisted = created ? mapper.selectById(row.getId())
                : mapper.findByEventAndChannel(eventKey, channel);
        if (persisted == null) throw new IllegalStateException("通知投递台账的取得失败");
        return new Claim(created, persisted);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void complete(long id, boolean sent, String failureReason) {
        if (sent) mapper.markSent(id);
        else mapper.markFailed(id, sanitizeReason(failureReason));
    }

    @Transactional
    public List<NotificationDeliveryDTO> recent(int requestedLimit) {
        int limit = Math.max(1, Math.min(requestedLimit, 100));
        // HTTP/SMTP は 10 秒以内で終わる契約。15 分残る IN_PROGRESS はプロセス中断とみなし、
        // 自動再送せず管理者が宛先側を確認してから再送できる FAILED へ戻す。
        mapper.recoverStaleInProgress();
        return mapper.findRecent(limit).stream().map(NotificationDeliveryDTO::from).toList();
    }

    /** event/channel の台帳行（無ければ null）。訂正カードの「原カードは届いたか」に使う。 */
    public NotificationDelivery find(String eventKey, String channel) {
        return mapper.findByEventAndChannel(eventKey, channel);
    }

    @Transactional(readOnly = true)
    public NotificationDelivery find(long id) {
        NotificationDelivery row = mapper.selectById(id);
        if (row == null) throw new IllegalArgumentException("通知投递记录が見つかりません: " + id);
        return row;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public NotificationDelivery claimRetry(long id) {
        if (mapper.claimRetry(id) != 1) {
            NotificationDelivery current = mapper.selectById(id);
            if (current == null) throw new IllegalArgumentException("通知投递记录が見つかりません: " + id);
            throw new IllegalStateException("失敗した通知だけ再送できます（現在: " + current.getStatus() + "）");
        }
        return mapper.selectById(id);
    }

    private static String sanitizeReason(String reason) {
        if (reason == null || reason.isBlank()) return "送信先サービスが失敗を返しました";
        String oneLine = reason.replace('\r', ' ').replace('\n', ' ').trim();
        return oneLine.length() <= 300 ? oneLine : oneLine.substring(0, 300);
    }

    public record Claim(boolean created, NotificationDelivery delivery) {}
}
