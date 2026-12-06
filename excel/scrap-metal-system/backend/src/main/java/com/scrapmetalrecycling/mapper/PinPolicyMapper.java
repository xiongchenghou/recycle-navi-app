package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.PinPolicy;
import com.scrapmetalrecycling.handler.StringArrayTypeHandler;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Result;
import org.apache.ibatis.annotations.Results;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface PinPolicyMapper extends BaseMapper<PinPolicy> {

    /**
     * 🔴 <b>方針の読み出しは必ずこちらを使う（{@code selectById} を使わない）。</b>
     *
     * <p>{@code BaseMapper.selectById()} が自動生成する resultMap は、実機検証で
     * {@code protectedPaths}（{@code @TableField(typeHandler=StringArrayTypeHandler.class)}）を
     * <b>書き込み側では効くが読み出し側では効かない</b>ことを確認した —— 保存(UPDATE)は
     * 正しく DB へ書けているのに、直後に {@code selectById} で読み返すと
     * {@code protectedPaths} だけが常に {@code null} になる（idle/maxAge 等の
     * 通常型の列は正しく読める）。呼び出し側 {@link com.scrapmetalrecycling.service.PinPolicyService#get()}
     * は「読めなかった＝既定で保護する」の fail-closed 設計で null を既定値へ差し替えるため、
     * この読み出し欠陥が<b>「保存しても毎回既定へ戻る」というユーザ体感のバグ</b>に直結していた。
     *
     * <p>ここで {@code @Results} により typeHandler を<b>明示</b>すると正しく読める
     * （実機で確認済み）。原因は MyBatis-Plus の自動 resultMap 生成側の挙動と見られるが、
     * 深追いはせず、方針読み出しの唯一の入口をこの明示 resultMap 付きメソッドに統一した。</p>
     */
    @Select("SELECT id, protected_paths, idle_lock_seconds, pin_max_age_days, "
            + "updated_at, updated_by, paused_until, paused_by, paused_at "
            + "FROM pin_policy WHERE id = #{id}")
    @Results({
            @Result(column = "id", property = "id"),
            @Result(column = "protected_paths", property = "protectedPaths", typeHandler = StringArrayTypeHandler.class),
            @Result(column = "idle_lock_seconds", property = "idleLockSeconds"),
            @Result(column = "pin_max_age_days", property = "pinMaxAgeDays"),
            @Result(column = "updated_at", property = "updatedAt"),
            @Result(column = "updated_by", property = "updatedBy"),
            @Result(column = "paused_until", property = "pausedUntil"),
            @Result(column = "paused_by", property = "pausedBy"),
            @Result(column = "paused_at", property = "pausedAt"),
    })
    PinPolicy selectPolicyRow(short id);
}
