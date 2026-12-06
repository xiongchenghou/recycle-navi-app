package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * CashManagementController の権限設定テスト（Fix6）
 *
 * 現金の各操作について「どこに門があり、どこには意図的に門が無いか」を
 * @RequireRole アノテーションのリフレクション検査で両方向から固定する。
 * （RoleAuthInterceptor がこのアノテーションを実行時に評価する）
 *
 * 費用の訂正・削除・行内科目付けは裁定 2026-09-06 で ADMIN / OPERATOR。
 * 入金の訂正・削除は裁定 2026-09-02 のまま。別の管理操作へ権限を広げない。
 */
@DisplayName("CashManagementController 権限設定テスト")
class CashManagementControllerSecurityTest {

    private Method findMethod(String name, Class<?>... params) throws NoSuchMethodException {
        return CashManagementController.class.getDeclaredMethod(name, params);
    }

    /**
     * 入金の訂正・削除は<b>全ロールに開いている</b>。大王の裁定 2026-09-02
     * 「谁都可以，直接没有什么权限不权限」による。現金日結と小口現金は同じ3人
     * （うち2人は OPERATOR）が毎日回す業務で、管理者しか訂正できないと現場が止まる
     * ——担当者は「間違ったまま残す」か「大王を呼ぶ」しかなくなる。
     * 追跡性は cash_audit_log（V22）が担保する（訂正・削除は監査行と同一トランザクション。
     * 監査が書けなければ操作ごと巻き戻る）。
     *
     * <p>記帳取消（{@code cancelLedgerEntry}）は 2026-10-07 の裁定で操作員にも開いた（別テストで固定）。
     * 費用訂正は後の 2026-09-06 裁定を別テストで固定する。</p>
     */
    @Test
    @DisplayName("裁定 2026-09-02: PUT /cash/deposits/{id}（入金の訂正）は権限を問わない")
    void testUpdateDepositHasNoRoleGate() throws NoSuchMethodException {
        RequireRole annotation = findMethod("updateDeposit", Long.class, java.util.Map.class,
                jakarta.servlet.http.HttpServletRequest.class).getAnnotation(RequireRole.class);
        assertThat(annotation)
                .as("ADMIN を足し戻すと、担当者は自分の打ち間違いを直せなくなる（裁定 2026-09-02）")
                .isNull();
    }

    @Test
    @DisplayName("裁定 2026-09-02: DELETE /cash/deposits/{id}（入金の削除）は権限を問わない")
    void testDeleteDepositHasNoRoleGate() throws NoSuchMethodException {
        RequireRole annotation = findMethod("deleteDeposit", Long.class, String.class)
                .getAnnotation(RequireRole.class);
        assertThat(annotation)
                .as("ADMIN を足し戻すと、担当者は自分の打ち間違いを消せなくなる（裁定 2026-09-02）")
                .isNull();
    }

    @Test
    @DisplayName("裁定 2026-09-06: 費用訂正・削除・行内科目付けは ADMIN / OPERATOR")
    void expenseCorrectionRolesPreserveTheOwnerDecision() throws NoSuchMethodException {
        for (Method method : java.util.List.of(
                findMethod("updateExpense", Long.class, java.util.Map.class,
                        jakarta.servlet.http.HttpServletRequest.class),
                findMethod("deleteExpense", Long.class, jakarta.servlet.http.HttpServletRequest.class),
                findMethod("assignExpenseAccount", Long.class,
                        com.scrapmetalrecycling.dto.ExpenseAccountDTO.AssignAccountRequest.class,
                        jakarta.servlet.http.HttpServletRequest.class))) {
            assertThat(method.getAnnotation(RequireRole.class).value())
                    .as(method.getName()).containsExactly("ADMIN", "OPERATOR");
        }
    }

    @Test
    @DisplayName("裁定 2026-10-07: 記帳取消（出納帳の行・伝票指定とも）は ADMIN / OPERATOR。理由必須・操作者はログイン者")
    void cancelLedgerIsOpenToOperatorsWithRequiredReason() throws NoSuchMethodException {
        for (Method method : java.util.List.of(
                findMethod("cancelLedgerEntry", Long.class, CashManagementController.CancelLedgerRequest.class, jakarta.servlet.http.HttpServletRequest.class),
                findMethod("cancelLedgerBySlip", Long.class, CashManagementController.CancelLedgerRequest.class, jakarta.servlet.http.HttpServletRequest.class))) {
            RequireRole annotation = method.getAnnotation(RequireRole.class);
            assertThat(annotation).as(method.getName()).isNotNull();
            assertThat(annotation.value())
                    .as(method.getName() + ": 操作員に開く代わりに理由と監査を必須にした（大王 2026-10-07）")
                    .containsExactly("ADMIN", "OPERATOR");
        }
    }

    /**
     * 出納帳の統計区（Step7）は大王の裁定で「不分人」— 担当者も品目別単価まで見られる。
     * 誰かが後から「他の集計は ADMIN 限定だから」と横並びで ADMIN を足すと、
     * OPERATOR はこの前端の axios クライアント上では 403 が無言で 0 表示に化ける
     * （トーストが出るだけで、統計は「データなし」を装う）。それを機械で止める。
     */
    @Test
    @DisplayName("Step7: GET /cash/ledger/product-summary は権限を問わない（不分人）")
    void testProductSummaryHasNoRoleGate() throws NoSuchMethodException {
        RequireRole annotation = findMethod("getLedgerProductSummary",
                java.time.LocalDate.class, java.time.LocalDate.class).getAnnotation(RequireRole.class);
        assertThat(annotation).isNull();
    }

    @Test
    @DisplayName("Step7: GET /cash/ledger/daily-totals は権限を問わない（不分人）")
    void testDailyTotalsHasNoRoleGate() throws NoSuchMethodException {
        RequireRole annotation = findMethod("getLedgerDailyTotals",
                java.time.LocalDate.class, java.time.LocalDate.class).getAnnotation(RequireRole.class);
        assertThat(annotation).isNull();
    }

    /**
     * 要確認の窓（2026-08-22）も「不分人」に揃える。読みは統計区と同じ性質 ——
     * 担当者が「あれ、この売りが出納帳に居る」と気づけることに意味がある。
     * <b>直す操作のほうは ADMIN</b>（{@code POST /slips/{id}/reclassify-as-sale}）で、
     * そちらは {@code SlipControllerReclassifySecurityTest} が守る。
     */
    @Test
    @DisplayName("GET /cash/ledger/misfiled は権限を問わない（読みは不分人・直すのは ADMIN）")
    void testMisfiledHasNoRoleGate() throws NoSuchMethodException {
        RequireRole annotation = findMethod("getLedgerMisfiled",
                java.time.LocalDate.class, java.time.LocalDate.class).getAnnotation(RequireRole.class);
        assertThat(annotation)
                .as("ここに ADMIN を足すと、担当者の画面では 403 が『0件』に化けて残骸が見えなくなる")
                .isNull();
    }

    /**
     * 未記入の先出し窓（2026-08-22）も misfiled と同じ「不分人」に揃える。
     * <b>直す操作のほうは ADMIN</b>（既存の汎用 {@code PATCH /slips/{id}/slip-type}）で、
     * そちらは {@code SlipControllerSecurityTest} が守る（新設していない）。
     */
    @Test
    @DisplayName("GET /cash/ledger/unconfirmed-sales-partner は権限を問わない（不分人）")
    void testUnconfirmedSalesPartnerHasNoRoleGate() throws NoSuchMethodException {
        RequireRole annotation = findMethod("getUnconfirmedSalesPartnerPurchases")
                .getAnnotation(RequireRole.class);
        assertThat(annotation)
                .as("ここに ADMIN を足すと、担当者の画面では 403 が『0件』に化けて残骸が見えなくなる")
                .isNull();
    }

    /**
     * 未記入帯の母数（floor の後端化）も統計区と同じ「不分人」。従来この帯は
     * {@code GET /slips/search}（ロール制限なし）から取っていたので、専用化で
     * 門を足すと OPERATOR の画面から未記入帯だけが黙って消える。
     */
    @Test
    @DisplayName("GET /cash/ledger/pending は権限を問わない（不分人 — /slips/search 代用時代と同じ可視性）")
    void testLedgerPendingHasNoRoleGate() throws NoSuchMethodException {
        RequireRole annotation = findMethod("getLedgerPending", boolean.class)
                .getAnnotation(RequireRole.class);
        assertThat(annotation)
                .as("ここに ADMIN を足すと、担当者の画面から未記入帯だけが『0件』に化ける")
                .isNull();
    }
}
