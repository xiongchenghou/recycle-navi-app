package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * ExpenseAccountController の権限設定テスト（F4 Part2）
 *
 * 受控科目・旧表記の書き込みは ADMIN 限定、参照は認証済みなら誰でも。
 * 経費の分類そのものは会計上の判断なので書き込み側に入れる。
 */
@DisplayName("ExpenseAccountController 権限設定テスト")
class ExpenseAccountControllerSecurityTest {

    private Method findMethod(Class<?> type, String name) {
        return Arrays.stream(type.getDeclaredMethods())
                .filter(m -> m.getName().equals(name))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + name));
    }

    @Test
    @DisplayName("科目・旧表記の書き込み系はすべて ADMIN 限定")
    void testWritesRequireAdmin() {
        List<String> writes = List.of("create", "update", "delete", "addAlias", "deleteAlias", "classify");
        for (String name : writes) {
            RequireRole annotation =
                    findMethod(ExpenseAccountController.class, name).getAnnotation(RequireRole.class);
            assertThat(annotation).as(name + " に @RequireRole があること").isNotNull();
            assertThat(annotation.value()).as(name + " は ADMIN 限定であること").contains("ADMIN");
        }
    }

    @Test
    @DisplayName("参照系（一覧・旧表記一覧・未分類一覧）も ADMIN 限定（F6）")
    void testReadsRequireAdmin() {
        // F4 当時は「参照は認証済みなら誰でも」だったが、それは
        // 「前端は二重に隠すのに API は素通し」という実穴だった。
        // F6 の前台/後台分離で経費科目は丸ごと後台に移した。
        List<String> reads = List.of("list", "listAliases", "listUnclassified");
        for (String name : reads) {
            RequireRole annotation =
                    findMethod(ExpenseAccountController.class, name).getAnnotation(RequireRole.class);
            assertThat(annotation).as(name + " に @RequireRole があること").isNotNull();
            assertThat(annotation.value()).as(name + " は ADMIN 限定であること").contains("ADMIN");
        }
    }

    @Test
    @DisplayName("🔴 その場作成（POST /quick）だけは ADMIN 専用ではない: ADMIN と OPERATOR（経費の記録と同じ）。他の役割は通さない")
    void testQuickCreateIsOpenToOperatorsOnly() {
        RequireRole annotation = findMethod(ExpenseAccountController.class, "quickCreate").getAnnotation(RequireRole.class);
        assertThat(annotation).isNotNull();
        assertThat(annotation.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        // 管理画面の完全な作成は従来どおり ADMIN だけ（クイック作成を広げても、こちらは開かない）
        assertThat(findMethod(ExpenseAccountController.class, "create").getAnnotation(RequireRole.class).value())
                .containsExactly("ADMIN");
    }

    @Test
    @DisplayName("クラスレベルの一括制限は掛かっていない（参照を塞がないため）")
    void testNoClassLevelRestriction() {
        assertThat(ExpenseAccountController.class.getAnnotation(RequireRole.class)).isNull();
    }

    @Test
    @DisplayName("PATCH /cash/expenses/{id}/account（科目付け）も ADMIN 限定（F6）")
    void testManualAssignRequiresAdmin() {
        RequireRole annotation = findMethod(CashManagementController.class, "assignExpenseAccount")
                .getAnnotation(RequireRole.class);
        assertThat(annotation).isNotNull();
        assertThat(annotation.value()).contains("ADMIN");
    }
}
