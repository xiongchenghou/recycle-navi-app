package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 伝票写真の権限境界。
 *
 * <p><b>削除だけが ADMIN。</b> 写真は取引の物証なので、消すのは不可逆 ——
 * 伝票の物理削除（{@code DELETE /slips/{id}/permanent}）と同じ段に置く。</p>
 *
 * <p><b>逆向きの断言のほうが重要。</b> 追加・閲覧に {@code @RequireRole} を
 * 「ついでに」付けられると、現場の OPERATOR が写真を撮れなくなり、
 * この機能そのものが死ぬ（撮るのは現場の仕事で、ADMIN は事務所に居る）。
 * 付いていないことを機械で固定しておく。</p>
 */
@DisplayName("伝票写真の権限境界（削除だけ ADMIN・追加は締め出さない）")
class SlipPhotoControllerSecurityTest {

    private Method findMethod(String name) {
        return Arrays.stream(SlipPhotoController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(name))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + name));
    }

    @Test
    @DisplayName("クラスに @RequireRole を付けない（付けると閲覧・追加ごと ADMIN 限定になる）")
    void classLevelRoleIsNotDeclared() {
        assertThat(SlipPhotoController.class.getAnnotation(RequireRole.class)).isNull();
    }

    @Test
    @DisplayName("写真の削除は ADMIN 限定")
    void deleteIsAdminOnly() {
        RequireRole role = findMethod("deletePhoto").getAnnotation(RequireRole.class);
        assertThat(role).as("@RequireRole があること").isNotNull();
        assertThat(role.value()).containsExactly("ADMIN");
    }

    @Test
    @DisplayName("追加・閲覧・一括サムネにロール制限を付けない — 現場が撮れなくなる")
    void readingAndAddingStayOpenToEveryLoggedInOperator() {
        for (String name : new String[]{"addPhoto", "listPhotos", "getPhoto", "photoThumbs"}) {
            assertThat(findMethod(name).getAnnotation(RequireRole.class))
                    .as(name + " にロール制限が付いていないこと（撮るのは現場の仕事）")
                    .isNull();
        }
    }
}
