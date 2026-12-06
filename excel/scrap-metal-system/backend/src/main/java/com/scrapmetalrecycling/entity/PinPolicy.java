package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.annotation.TableField;
import com.scrapmetalrecycling.handler.StringArrayTypeHandler;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * PIN の関所の方針（V51）。<b>全社で 1 行</b>。
 *
 * <p>操作員ごとに持たせない。「どの画面を守るか」は会社の方針であって個人の好みではなく、
 * 個人に持たせると<b>守られる側が自分で外せる</b>ので保護が成立しない。編集は ADMIN のみ。</p>
 *
 * <p>⚠️ {@code protectedPaths} が空でも、<b>PIN 設定画面そのものは必ず守られる</b>。
 * 前端 {@code pinProtectedRoutes.ts} の ALWAYS_PROTECTED に焼いてあり、この表からは
 * 外せない —— 外せると「悪い人が設定画面へ入って保護を全部切る」が成立してしまう。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("pin_policy")
public class PinPolicy {

    @TableId
    private Short id;

    /** 守る画面のパス。PostgreSQL TEXT[]（顧客の tags と同じ TypeHandler） */
    @TableField(typeHandler = StringArrayTypeHandler.class)
    private String[] protectedPaths;

    /** 無操作でこの秒数が経ったら鍵を掛け直す（既定 180 = 3 分。DB の CHECK で 30〜3600） */
    private Integer idleLockSeconds;

    /** PIN の寿命（日）。既定 10。DB の CHECK で 1〜365 */
    private Integer pinMaxAgeDays;

    private LocalDateTime updatedAt;

    private String updatedBy;

    /**
     * この時刻まで関所を停止する（V52）。NULL または過去 = 稼働中。
     *
     * <p>🔴 期限つきなのが肝。ただの ON/OFF だと戻し忘れに誰も気づかない ——
     * 「PIN を聞かれない」は「さっき入れたばかり」と見分けがつかないので、
     * 保護が消えたまま何日も走る。</p>
     */
    private LocalDateTime pausedUntil;

    private String pausedBy;

    private LocalDateTime pausedAt;
}
