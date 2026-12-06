package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.NotificationDelivery;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

@Mapper
public interface NotificationDeliveryMapper extends BaseMapper<NotificationDelivery> {

    @Insert("""
            INSERT INTO notification_deliveries
              (event_key, event_type, channel, subject, body, html_body)
            VALUES
              (#{eventKey}, #{eventType}, #{channel}, #{subject}, #{body}, #{htmlBody})
            ON CONFLICT (event_key, channel) DO NOTHING
            """)
    @Options(useGeneratedKeys = true, keyProperty = "id")
    int insertClaim(NotificationDelivery delivery);

    @Select("""
            SELECT * FROM notification_deliveries
            WHERE event_key = #{eventKey} AND channel = #{channel}
            """)
    NotificationDelivery findByEventAndChannel(@Param("eventKey") String eventKey,
                                                @Param("channel") String channel);

    @Select("""
            SELECT * FROM notification_deliveries
            ORDER BY created_at DESC, id DESC
            LIMIT #{limit}
            """)
    List<NotificationDelivery> findRecent(@Param("limit") int limit);

    @Update("""
            UPDATE notification_deliveries
            SET status = 'SENT', sent_at = CURRENT_TIMESTAMP, last_error = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = #{id} AND status = 'IN_PROGRESS'
            """)
    int markSent(@Param("id") long id);

    @Update("""
            UPDATE notification_deliveries
            SET status = 'FAILED', last_error = #{reason}, updated_at = CURRENT_TIMESTAMP
            WHERE id = #{id} AND status = 'IN_PROGRESS'
            """)
    int markFailed(@Param("id") long id, @Param("reason") String reason);

    @Update("""
            UPDATE notification_deliveries
            SET status = 'IN_PROGRESS', attempt_count = attempt_count + 1,
                last_attempt_at = CURRENT_TIMESTAMP, last_error = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = #{id} AND status = 'FAILED'
            """)
    int claimRetry(@Param("id") long id);

    @Update("""
            UPDATE notification_deliveries
            SET status = 'FAILED',
                last_error = '送信処理が中断されました。送信先を確認してから再送してください',
                updated_at = CURRENT_TIMESTAMP
            WHERE status = 'IN_PROGRESS'
              AND last_attempt_at < CURRENT_TIMESTAMP - INTERVAL '15 minutes'
            """)
    int recoverStaleInProgress();
}
