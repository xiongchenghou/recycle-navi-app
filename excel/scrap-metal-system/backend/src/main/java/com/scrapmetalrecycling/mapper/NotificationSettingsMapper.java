package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.NotificationSettings;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface NotificationSettingsMapper extends BaseMapper<NotificationSettings> {

    /** 空表への同時初回保存も1行に直列化する固定トランザクションロック。 */
    @Select("SELECT 1 FROM (SELECT "
            + "pg_advisory_xact_lock(hashtext('notification_settings'), 1)) "
            + "notification_settings_lock")
    Integer lockSingleton();

    /** 読み取り経路を同じ行に統一する。 */
    @Select("SELECT * FROM notification_settings ORDER BY id LIMIT 1")
    NotificationSettings selectFirst();

    /** 正式送付と設定更新が同じ宛先行を共有するための行ロック。 */
    @Select("SELECT * FROM notification_settings ORDER BY id LIMIT 1 FOR UPDATE")
    NotificationSettings selectFirstForUpdate();
}
