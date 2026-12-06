package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.PrintTask;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;

@Mapper
public interface PrintTaskMapper extends BaseMapper<PrintTask> {

    /**
     * 伝票の未処理タスク（dedupe用）: 1伝票につき未処理（FAILED）は1件のみという
     * 規約の照会入口。新規失敗はここで既存行が見つかれば更新に切り替える。
     */
    @Select("SELECT * FROM print_tasks WHERE slip_id = #{slipId} AND status = 'FAILED' " +
            "ORDER BY id LIMIT 1")
    PrintTask findOpenBySlipId(@Param("slipId") Long slipId);

    /**
     * 伝票が作廃されたとき、その伝票の未処理（FAILED）タスクを閉じる。
     *
     * <p><b>なぜ要るか</b>: 大王の裁定（2026-08-11）で<b>作廃伝票は印刷できない</b>
     * （{@code SlipService.assertPrintable} が 409）。よって補打キューに残った行は
     * <b>押しても必ず失敗する死に行</b>になり、手動クローズ以外に消す手段が無かった
     * （{@code status='CLOSED'} を書くのは {@code closeTask} 1箇所だけで、
     * 作廃経路は print_tasks に一切触れていなかった）。</p>
     *
     * <p><b>消さないこと</b>: これは削除ではなく状態遷移で、{@code closed_reason} と
     * 操作者が残る。「印刷に失敗し、のちに作廃された」という経緯は
     * {@code CLOSED} 一覧でそのまま追える。</p>
     *
     * <p>{@code closeTask} と同じく <b>FAILED のものだけ</b>を対象にする —
     * COMPLETED を書き換えると「刷れた」という事実を失う。</p>
     *
     * @return 閉じた件数（0 件でも正常。dedupe 規約により通常は 0 か 1）
     */
    @Update("UPDATE print_tasks SET status = 'CLOSED', closed_reason = #{reason}, " +
            "operator_name = #{operator}, updated_at = #{now} " +
            "WHERE slip_id = #{slipId} AND status = 'FAILED'")
    int closeOpenTasksBySlipId(@Param("slipId") Long slipId,
                               @Param("reason") String reason,
                               @Param("operator") String operator,
                               @Param("now") LocalDateTime now);

    /**
     * 自動クローズの理由文。<b>これが「機械が閉じた」印であり、復元時に戻す対象の判定キー</b>。
     * 人が {@code closeTask} で書いた理由（「手書きで再発行済み」等）とはこの文字列で区別する。
     * <b>変更すると、変更前に閉じた行が復元で戻らなくなる。</b>
     */
    String AUTO_CLOSED_ON_VOID = "伝票が作廃されたため自動クローズ（作廃伝票は印刷できません）";

    /**
     * 作廃を復元したとき、作廃時に<b>自動で</b>閉じた補打タスクを未処理へ戻す。
     *
     * <p><b>なぜ要るか</b>: 作廃は復元できる（画面が「※伝票番号は保持され、後から復元できます。」
     * と明示している一級操作）。復元は顧客統計・在庫・派生出荷・previous_status を全て対称に戻すのに、
     * 自動クローズだけ戻らないと <b>紙が一度も出ていない伝票が「印刷済」で復活し、
     * それを思い出させる唯一の仕組み（補打キュー）が消えたまま</b>になる。</p>
     *
     * <p><b>手動クローズは戻さない</b> — 人が「手書きで再発行済み」と判断して閉じたものを
     * 機械が勝手に開け直すと、対応済みの作業がキューに蘇る。判定は
     * {@link #AUTO_CLOSED_ON_VOID} の完全一致のみ。</p>
     *
     * @return 戻した件数（0 件でも正常）
     */
    @Update("UPDATE print_tasks SET status = 'FAILED', closed_reason = NULL, updated_at = #{now} " +
            "WHERE slip_id = #{slipId} AND status = 'CLOSED' AND closed_reason = #{autoReason}")
    int reopenAutoClosedTasksBySlipId(@Param("slipId") Long slipId,
                                      @Param("autoReason") String autoReason,
                                      @Param("now") LocalDateTime now);
}
