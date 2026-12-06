package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 経費の受控科目（V11/F4）。
 *
 * <p>10大分類の下に置かれた確定リスト。自由記述の {@code cash_expenses.category_name} とは
 * 別物で、そちらは税理士提出CSVの摘要として原文のまま出力し続ける
 * （この科目は内部管理のためだけに存在し、提出バイト列には一切影響しない）。</p>
 *
 * <p>税区分に相当する属性は持たない — 全ドキュメントで未定義であり、
 * ここで発明すると税理士側の運用と食い違うため。</p>
 */
@TableName("expense_accounts")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ExpenseAccount {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 科目コード（V01/K01…）。UNIQUE */
    private String code;

    /** 10大分類（車両・交通 / 手数料・銀行・郵送 …） */
    private String majorCategory;

    private String name;

    @Builder.Default
    private Integer sortOrder = 0;

    @Builder.Default
    private Boolean isActive = true;

    /**
     * 判断保留の受け皿（臨時項目 / 不明項目 / 税理士確認待ち）。
     * 分類しきれない経費を無理に既存科目へ押し込まないための逃げ道であり、
     * 削除・無効化はできない。
     */
    @Builder.Default
    private Boolean isFallback = false;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;
}
