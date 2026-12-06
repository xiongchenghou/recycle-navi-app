package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 会社しらべの 2 つのコントローラの権限契約（手本: {@code NtaLookupControllerSecurityTest}）。
 *
 * <ul>
 *   <li>{@code /company-lookup/*}（端末通路）: {@code @RequireRole} を付けない。認証は
 *       {@code JwtAuthFilter} の端末令牌で、<b>この控制器の全端点が完全一致の白名単に載っている</b>こと
 *       —— 1 本でも漏れると、その端点だけ JWT を要求して端末から 401 になる（黙って壊れる型）</li>
 *   <li>{@code /lookup-devices/*}（発行・一覧・停止）: <b>クラスレベル ADMIN</b>。操作員管理と同じ層</li>
 *   <li>{@code /nta} も {@code /lookup-devices} も端末の白名単に混ざらない</li>
 * </ul>
 */
@DisplayName("会社しらべ 権限契約: 端末通路は白名単と 1 対 1、管理は ADMIN")
class CompanyLookupControllerSecurityTest {

    @Test
    @DisplayName("端末通路のベースパスは /company-lookup、@RequireRole は付けない")
    void deviceControllerHasNoRole() {
        RequestMapping mapping = CompanyLookupController.class.getAnnotation(RequestMapping.class);
        assertThat(mapping).isNotNull();
        assertThat(mapping.value()).containsExactly("/company-lookup");
        assertThat(CompanyLookupController.class.getAnnotation(RequireRole.class)).isNull();
        for (Method m : CompanyLookupController.class.getDeclaredMethods()) {
            assertThat(m.getAnnotation(RequireRole.class)).as(m.getName()).isNull();
        }
    }

    @Test
    @DisplayName("🔴 端末通路の全端点が JwtAuthFilter.COMPANY_LOOKUP_PATHS と 1 対 1（漏れも余りも無い）")
    void everyDeviceEndpointIsInTheExactMatchSet() throws Exception {
        List<String> declared = new ArrayList<>();
        for (Method m : CompanyLookupController.class.getDeclaredMethods()) {
            GetMapping g = m.getAnnotation(GetMapping.class);
            PostMapping p = m.getAnnotation(PostMapping.class);
            String[] paths = g != null ? g.value() : p != null ? p.value() : null;
            if (paths == null) continue;
            assertThat(paths).as("端点 %s は path を 1 つだけ持つ", m.getName()).hasSize(1);
            declared.add("/company-lookup" + paths[0]);
        }
        assertThat(declared).as("端点が 1 つも見つからない（注解の読み方が変わった？）").isNotEmpty();
        assertThat(Set.copyOf(readPathSet("COMPANY_LOOKUP_PATHS")))
                .containsExactlyInAnyOrderElementsOf(declared);
    }

    @Test
    @DisplayName("管理の控制器は /lookup-devices・クラスレベル ADMIN")
    void adminControllerIsAdminOnly() {
        RequestMapping mapping = LookupDeviceAdminController.class.getAnnotation(RequestMapping.class);
        assertThat(mapping).isNotNull();
        assertThat(mapping.value()).containsExactly("/lookup-devices");
        RequireRole role = LookupDeviceAdminController.class.getAnnotation(RequireRole.class);
        assertThat(role).as("クラスレベル @RequireRole").isNotNull();
        assertThat(role.value()).containsExactly("ADMIN");
    }

    @Test
    @DisplayName("/nta と /lookup-devices は端末の白名単に載らない。/company-lookup は他の白名単に載らない")
    void lanesDoNotMix() throws Exception {
        for (String path : readPathSet("COMPANY_LOOKUP_PATHS")) {
            assertThat(path).doesNotStartWith("/nta").doesNotStartWith("/lookup-devices");
        }
        for (String fieldName : new String[]{
                "PUBLIC_PATHS", "VBA_PATHS", "VBA_PATH_PREFIXES",
                "SCANNER_AGENT_PATHS", "SCANNER_AGENT_PATH_PREFIXES", "YARD_AGENT_PATHS"}) {
            for (String path : readPathSet(fieldName)) {
                assertThat(path).as("%s に /company-lookup が混ざってはいけない", fieldName)
                        .doesNotStartWith("/company-lookup").doesNotStartWith("/lookup-devices");
            }
        }
    }

    @SuppressWarnings("unchecked")
    private static Set<String> readPathSet(String fieldName) throws Exception {
        Field field = JwtAuthFilter.class.getDeclaredField(fieldName);
        field.setAccessible(true);
        Collection<String> value = (Collection<String>) field.get(null);
        assertThat(value).as("%s が読めない", fieldName).isNotNull();
        return Set.copyOf(value);
    }
}
