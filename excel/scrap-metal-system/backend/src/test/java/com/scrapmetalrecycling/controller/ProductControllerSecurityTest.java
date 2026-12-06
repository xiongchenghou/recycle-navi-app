package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.ProductService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * ProductController の権限設定テスト（F4 Part1b / 2026-07-31 改訂）
 *
 * <p>PUT /products/{id} は伝票入力画面の商品セレクタが単価インライン編集で叩く
 * 現場の日常業務なので、@RequireRole("ADMIN") を付けると一般操作員の伝票入力が
 * 丸ごと 403 になる。</p>
 *
 * <p><b>2026-07-31（オーナー決定）</b>: 以前は名称変更だけ ProductService 内で
 * ADMIN 限定にしていたが、その制限も撤廃した。<b>認証済みなら誰でも改名できる</b>
 * （改名の RENAME 監査行は引き続き必ず書く —
 * {@link com.scrapmetalrecycling.service.ProductServiceGovernanceTest} が検証）。
 * ここではその決定が「エンドポイントに ADMIN を足す」形で復活していないこと、
 * および ProductService 側にロール判定の引数が残っていないことを固定する。</p>
 */
@DisplayName("ProductController 権限設定テスト")
class ProductControllerSecurityTest {

    private Method findMethod(String name) {
        return Arrays.stream(ProductController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(name))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + name));
    }

    private void assertAdminOnly(String methodName) {
        RequireRole annotation = findMethod(methodName).getAnnotation(RequireRole.class);
        assertThat(annotation).as(methodName + " に @RequireRole があること").isNotNull();
        assertThat(annotation.value()).as(methodName + " は ADMIN 限定であること").contains("ADMIN");
    }

    @Test
    @DisplayName("PUT /products/{id} は ADMIN 限定にしない（伝票入力の単価インライン編集を殺すため）")
    void testUpdateIsNotAdminOnly() {
        // ProductSelector（伝票入力の商品ピッカー）が productApi.update(id, {unitPrice})
        // を叩く。ここに @RequireRole("ADMIN") が付くと OPERATOR の日常業務が 403 になる。
        assertThat(findMethod("update").getAnnotation(RequireRole.class))
                .as("PUT /products/{id} にエンドポイント単位の ADMIN 制限が無いこと")
                .isNull();
        assertThat(ProductController.class.getAnnotation(RequireRole.class))
                .as("クラスレベルの ADMIN 制限も無いこと")
                .isNull();
    }

    @Test
    @DisplayName("一括価格更新（PUT /products/batch-price）は引き続き ADMIN 限定")
    void testBatchPriceStillRequiresAdmin() {
        // 全品目を一撃で動かす操作は現場の日常業務ではないので、こちらは据え置き
        assertAdminOnly("batchUpdatePrices");
    }

    @Test
    @DisplayName("POST /products/{id}/confirm（自動登録品目の承認）は ADMIN 限定")
    void testConfirmAutoCreatedRequiresAdmin() {
        assertAdminOnly("confirmAutoCreated");
    }

    @Test
    @DisplayName("GET /products/auto-created（レビュー一覧の閲覧）は ADMIN 限定ではない")
    void testAutoCreatedListNotAdminOnly() {
        assertThat(findMethod("getAutoCreated").getAnnotation(RequireRole.class)).isNull();
    }

    @Test
    @DisplayName("改名の権限判定は復活していない（ProductService.update にロール引数が無い）")
    void testProductServiceUpdateTakesNoCallerRole() {
        // 旧実装は update(Long, ProductDTO, String operatorName, String callerRole) で
        // callerRole != "ADMIN" の改名を 403 にしていた。オーナー決定でその引数ごと撤廃。
        // 引数の数で固定するのは、ロールを再び密かに配線し直すのを気付ける唯一の静的な口径。
        assertThat(Arrays.stream(ProductService.class.getDeclaredMethods())
                .filter(m -> m.getName().equals("update"))
                .map(Method::getParameterCount)
                .sorted()
                .toList())
                .as("update の多重定義は (id,dto) と (id,dto,operatorName) の2つだけ")
                .containsExactly(2, 3);
    }
}
