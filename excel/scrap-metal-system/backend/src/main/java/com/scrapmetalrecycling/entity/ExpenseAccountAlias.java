package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 旧表記 → 受控科目のマッピング（V11/F4）。
 *
 * <p>照合は {@code normalized_alias} の完全一致のみ。あいまい照合は実装しない —
 * ドキュメントが一切定義しておらず、誤分類の代償を払うのは税理士だから。
 * 一致しなかった経費は未分類のまま残し、プリフライト検査10 と
 * 分類ウィザードで人間の判断に回す。</p>
 */
@TableName("expense_account_aliases")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ExpenseAccountAlias {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 入力された元の表記（表示用。「産業ゴミ」等） */
    private String alias;

    /** 照合キー。ExpenseAccountNormalizer.normalize(alias) と常に一致する。UNIQUE */
    private String normalizedAlias;

    private Long accountId;

    /** SEED（マイグレーション由来） / MANUAL（運用中に追加） */
    @Builder.Default
    private String source = "MANUAL";

    private LocalDateTime createdAt;
}
