package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.SlipAuditLog;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface SlipAuditLogMapper extends BaseMapper<SlipAuditLog> {

    /**
     * 1 枚の伝票に起きたことを古い順に返す（取引履歴の詳細に出す時系列）。
     *
     * <p>大王の要望（2026-08-09）:「取引履歴は流水。途中で取消されたり状態が変わったりした
     * 過程も、ちゃんと反映されないといけない」。記録自体は {@code SlipAuditService} が
     * 作成・修正・印刷・印刷取消・記帳・記帳取消・作廃・復元・物理削除・VBA 同期の
     * 10 種類以上を書いていたが、<b>読む口が 1 つも無かった</b>（この Mapper は
     * 空殻、端点ゼロ、画面ゼロ）。書くだけで誰も見られない状態だった。</p>
     *
     * <p>{@code old_data} / {@code new_data} は伝票まるごとの JSON で重い。時系列に
     * 必要なのは「いつ・何を・誰が」だけなので<b>ここでは選ばない</b> — 1 伝票あたり
     * 10 行程度でも JSON を積むと応答が数百 KB になる。</p>
     *
     * <p>索引は {@code idx_audit_slip (slip_id)} が既にある。</p>
     */
    @Select("SELECT id, slip_id, slip_no, action, operator_name, created_at "
          + "FROM slip_audit_log WHERE slip_id = #{slipId} "
          + "ORDER BY created_at, id")
    List<SlipAuditLog> findBySlipId(@Param("slipId") Long slipId);

    /** その操作の回数。印刷取消の回数＝ Slack 伝票カードの版（NotificationService#cardGeneration）。 */
    @Select("SELECT COUNT(*) FROM slip_audit_log WHERE slip_id = #{slipId} AND action = #{action}")
    int countByAction(@Param("slipId") Long slipId, @Param("action") String action);

    /** その操作のいちばん新しい old_data（印刷取消の直前の中身＝前の版のカードに載った中身）。 */
    @Select("SELECT old_data FROM slip_audit_log WHERE slip_id = #{slipId} AND action = #{action} "
          + "ORDER BY created_at DESC, id DESC LIMIT 1")
    String latestOldData(@Param("slipId") Long slipId, @Param("action") String action);
}
