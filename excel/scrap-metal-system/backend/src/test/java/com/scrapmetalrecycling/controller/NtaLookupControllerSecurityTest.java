package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.RequestMapping;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Collection;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@code /nta/*} の権限契約（手本: {@code TaxReportControllerSecurityTest} のリフレクション方式）。
 *
 * <p>この経路は<b>操作員が伝票入力の途中で使う</b>。ADMIN 限定にすると、
 * 現場が請求書の登録番号を確かめられなくなって機能そのものが死ぬ。
 * 一方で、認証なしで開けてもいけない —— 国税庁のIDはこちらの資格で、
 * 匿名に開放すると誰でもこちらの割当を消費できてしまう。
 * つまり「@RequireRole 無し（＝JWT があれば通る）」が正解であり、
 * これは<b>書き忘れではなく意図</b>なので機械で固定する。</p>
 */
@DisplayName("NtaLookupController 権限契約: 操作員が使えて、匿名では使えない")
class NtaLookupControllerSecurityTest {

    @Test
    @DisplayName("ベースパスは /nta")
    void basePath() {
        RequestMapping mapping = NtaLookupController.class.getAnnotation(RequestMapping.class);
        assertThat(mapping).isNotNull();
        assertThat(mapping.value()).containsExactly("/nta");
    }

    @Test
    @DisplayName("クラスにもメソッドにも @RequireRole を付けない（ADMIN 限定にすると現場が使えなくなる）")
    void noRoleRestriction() {
        assertThat(NtaLookupController.class.getAnnotation(RequireRole.class))
                .as("クラスレベル @RequireRole は付けない")
                .isNull();
        for (Method m : NtaLookupController.class.getDeclaredMethods()) {
            assertThat(m.getAnnotation(RequireRole.class))
                    .as("メソッド %s に @RequireRole は付けない", m.getName())
                    .isNull();
        }
    }

    @Test
    @DisplayName("/nta/* は公開パスにも VBA 経路にも載らない（JWT を必ず要求する）")
    void notPublicAndNotVbaChannel() throws Exception {
        for (String fieldName : new String[]{
                "PUBLIC_PATHS", "VBA_PATHS", "VBA_PATH_PREFIXES"}) {
            for (String path : readPathSet(fieldName)) {
                assertThat(path)
                        .as("%s に /nta 系のパスが混ざってはいけない: %s", fieldName, path)
                        .doesNotStartWith("/nta");
            }
        }
    }

    @SuppressWarnings("unchecked")
    private static Set<String> readPathSet(String fieldName) throws Exception {
        Field field = JwtAuthFilter.class.getDeclaredField(fieldName);
        field.setAccessible(true);
        Collection<String> value = (Collection<String>) field.get(null);
        assertThat(value).as("%s が読めない（フィールド名が変わった？）", fieldName).isNotNull();
        return Set.copyOf(value);
    }
}
