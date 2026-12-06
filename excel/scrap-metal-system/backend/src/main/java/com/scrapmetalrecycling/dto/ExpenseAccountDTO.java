package com.scrapmetalrecycling.dto;

import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 経費受控科目（F4 Part2）の REST DTO 群。
 * フロントエンドはこの契約に対して並行開発されているため、
 * フィールド名・形は変更しないこと（BINDING）。
 */
public final class ExpenseAccountDTO {

    private ExpenseAccountDTO() {
    }

    /**
     * 科目1件。GET /expense-accounts は<strong>この型のフラット配列</strong>を返す
     * （大分類ごとのグルーピングはフロントの groupAccountsByMajorCategory が行う）。
     * DBの列幅（V11: code 20 / major_category 50 / name 50）と同じ上限を持たせ、
     * 長すぎる入力は 500 ではなく 400 で弾く。
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class AccountDTO {
        private Long id;
        @Size(max = 20, message = "科目コードは20文字以内で指定してください")
        private String code;
        @Size(max = 50, message = "大分類は50文字以内で指定してください")
        private String majorCategory;
        @Size(max = 50, message = "科目名は50文字以内で指定してください")
        private String name;
        private Integer sortOrder;
        private Boolean isActive;
        /** 判断保留の受け皿（臨時項目/不明項目/税理士確認待ち）。削除・無効化不可 */
        private Boolean isFallback;
        /** 紐づく別名の数（UIで「旧表記◯件」を出すため） */
        private Integer aliasCount;
    }

    /**
     * 科目の選択肢 1 件（小口現金の記録フォーム用）。
     *
     * <p><b>なぜ AccountDTO をそのまま返さないか</b>: 経費の記録は OPERATOR も行うので、
     * 選択肢だけは ADMIN 以外にも見せる必要がある。しかし
     * {@code GET /expense-accounts} の ADMIN 制限は「前端では隠れているのに API は素通し」
     * だった穴を塞ぐために意図して掛けられたもので（F6PermissionBoundaryTest が守っている）、
     * それを緩めると別名の件数や無効科目まで誰にでも見えることになる。</p>
     *
     * <p>そこで既存の制限には触らず、選択肢に要る最小限だけを別の型・別の端点で出す。
     * 有効な科目だけ・並び順つき・件数や内部フラグは含めない。</p>
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class OptionDTO {
        private Long id;
        /** V01 などの科目コード。似た名前の科目を見分ける手掛かりなので選択肢にも出す */
        private String code;
        private String name;
        /** 選択肢を optgroup にまとめるための大分類 */
        private String majorCategory;
    }

    /**
     * 小口現金の「その場で科目を足す」の結果（V6）。
     *
     * @param created false なら<b>同名の既存科目が見つかったので新しくは作っていない</b>（画面は「既存を使います」と知らせる）
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class QuickCreateResult {
        private OptionDTO account;
        private boolean created;
    }

    /** 別名1件 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class AliasDTO {
        private Long id;
        private String alias;
        /** 照合キー（正規化済み） */
        private String normalizedAlias;
        private Long accountId;
        private String accountName;
        /** SEED / MANUAL */
        private String source;
        private LocalDateTime createdAt;
    }

    /** POST /expense-accounts/aliases */
    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class AliasCreateRequest {
        /** DB列幅（V11: alias VARCHAR(100)）と同じ上限 */
        @Size(max = 100, message = "旧表記は100文字以内で指定してください")
        private String alias;
        private Long accountId;
    }

    /** POST /expense-accounts/classify */
    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ClassifyRequest {
        /** 'YYYY-MM'。null = 未分類の経費すべてが対象 */
        private String yearMonth;
    }

    /** POST /expense-accounts/classify のレスポンス */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ClassifyResult {
        /** 今回の実行で科目が付いた件数 */
        private int classified;
        /** 別名に一致せず未分類のまま残った件数（人間の判断待ち） */
        private int unmatched;
        /** 未一致だった原文の例（重複排除・先頭20件まで）。別名を足す手がかり */
        private List<String> unmatchedSamples;
    }

    /** GET /expense-accounts/unclassified — 人間の判断が要る経費1件 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class UnclassifiedExpenseDTO {
        private Long expenseId;
        private LocalDate date;
        /** 分類の元になる原文（category_name、無ければ description）。CSVにはこれが出る */
        private String originalText;
        private BigDecimal amount;
        /** 完全一致で引けた場合のみの提案。あいまい照合はしないので null もある */
        private Long suggestedAccountId;
        private String suggestedAccountName;
    }

    /** PATCH /cash/expenses/{id}/account */
    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class AssignAccountRequest {
        private Long accountId;
    }
}
