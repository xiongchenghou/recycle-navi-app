package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 顧客統合ログ（V11/F4）。
 *
 * <p>統合に取消（undo）は無い。だからこそ「何をどれだけ動かしたか」を
 * 後から必ず言えるようにしておく: 統合時点の統合元の行全体（source_snapshot_json）と
 * テーブル別の付け替え件数（moved_counts_json）を残す。</p>
 */
@TableName("customer_merges")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CustomerMerge {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 統合元（統合後は merged_into_customer_id が立ち、通常検索から消える） */
    private Long sourceCustomerId;

    /** 統合先（参照が集約される側） */
    private Long targetCustomerId;

    /** 統合時点の統合元の行（JSON） */
    private String sourceSnapshotJson;

    /** テーブル別の付け替え件数（JSON） */
    private String movedCountsJson;

    private String operatorName;

    /** 統合理由。必須 — 誰がなぜ統合したかが分からない統合は後から検証できない */
    private String reason;

    private LocalDateTime createdAt;
}
