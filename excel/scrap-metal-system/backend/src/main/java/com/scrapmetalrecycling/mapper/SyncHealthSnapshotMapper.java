package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.SyncHealthSnapshot;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface SyncHealthSnapshotMapper extends BaseMapper<SyncHealthSnapshot> {

    /**
     * 冪等な保存（1営業日1行）。同じ日を何度検査しても行は増えず、
     * 最新の検査結果で上書きされる（created_at だけは初回の値を保つ）。
     */
    @Insert("INSERT INTO sync_health_snapshots (" +
            "business_date, generated_at, slip_no_min, slip_no_max, scan_from, scan_to, scan_skipped, " +
            "gap_count, gap_numbers, " +
            "vba_synced_count, web_created_count, vba_error_count, last_vba_sync_at, " +
            "stale_minutes, sync_lag_minutes, status, notes) VALUES (" +
            "#{businessDate}, #{generatedAt}, #{slipNoMin}, #{slipNoMax}, #{scanFrom}, #{scanTo}, " +
            "#{scanSkipped}, #{gapCount}, #{gapNumbers}, " +
            "#{vbaSyncedCount}, #{webCreatedCount}, #{vbaErrorCount}, #{lastVbaSyncAt}, " +
            "#{staleMinutes}, #{syncLagMinutes}, #{status}, #{notes}) " +
            "ON CONFLICT (business_date) DO UPDATE SET " +
            "generated_at = EXCLUDED.generated_at, " +
            "slip_no_min = EXCLUDED.slip_no_min, " +
            "slip_no_max = EXCLUDED.slip_no_max, " +
            "scan_from = EXCLUDED.scan_from, " +
            "scan_to = EXCLUDED.scan_to, " +
            "scan_skipped = EXCLUDED.scan_skipped, " +
            "gap_count = EXCLUDED.gap_count, " +
            "gap_numbers = EXCLUDED.gap_numbers, " +
            "vba_synced_count = EXCLUDED.vba_synced_count, " +
            "web_created_count = EXCLUDED.web_created_count, " +
            "vba_error_count = EXCLUDED.vba_error_count, " +
            "last_vba_sync_at = EXCLUDED.last_vba_sync_at, " +
            "stale_minutes = EXCLUDED.stale_minutes, " +
            "sync_lag_minutes = EXCLUDED.sync_lag_minutes, " +
            "status = EXCLUDED.status, " +
            "notes = EXCLUDED.notes")
    int upsert(SyncHealthSnapshot snapshot);
    // ⚠️ notified_at / notified_status は<b>意図的に UPDATE 対象へ入れない</b>（V14/B2）。
    //    再検査のたびに通知履歴が消えると、営業時間ポーリングが同じ欠番で
    //    15分おきに鳴り続ける。通知履歴を書くのは markNotified だけ（単一の書き手）。

    /**
     * 通知の重複抑止（V14/B2）に使う1行読み。
     * 判定に必要なのは {@code notified_at} と {@code notified_status} だけだが、
     * 行そのものが無い（＝一度も検査していない日）ことも区別したいので行を返す。
     */
    @Select("SELECT * FROM sync_health_snapshots WHERE business_date = #{businessDate}")
    SyncHealthSnapshot findByBusinessDate(@Param("businessDate") LocalDate businessDate);

    /**
     * 通知を実際に送った事実を刻む（V14/B2）。upsert とは別トランザクション上の
     * 別の書き手にせず、必ず「送信に成功した直後」に呼ぶ。
     * 対象行が無ければ 0 行更新（＝スナップショット未保存の日には通知履歴を作らない）。
     */
    @Update("UPDATE sync_health_snapshots SET notified_at = #{notifiedAt}, " +
            "notified_status = #{notifiedStatus} WHERE business_date = #{businessDate}")
    int markNotified(@Param("businessDate") LocalDate businessDate,
                     @Param("notifiedStatus") String notifiedStatus,
                     @Param("notifiedAt") LocalDateTime notifiedAt);

    /**
     * 監査証跡の参照。range エンドポイントは値そのものではなく
     * 「いつ保存されたか（generated_at）」だけを使う（表示は常にライブ再計算）。
     */
    @Select("SELECT * FROM sync_health_snapshots " +
            "WHERE business_date >= #{from} AND business_date <= #{to} ORDER BY business_date")
    List<SyncHealthSnapshot> findByDateRange(@Param("from") LocalDate from, @Param("to") LocalDate to);
}
