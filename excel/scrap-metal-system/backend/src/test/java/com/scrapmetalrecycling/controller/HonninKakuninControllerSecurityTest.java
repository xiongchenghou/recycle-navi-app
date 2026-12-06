package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 本人確認書は ADMIN と OPERATOR が刷れる（大王 2026-09-26 12:1x）。
 * 権限は後端で落とす —— 画面で釦を出す・出さないだけでは守りにならない。
 */
@DisplayName("本人確認書の権限: ADMIN と OPERATOR")
class HonninKakuninControllerSecurityTest {

    @Test
    void adminAndOperatorOnly() {
        RequireRole role = HonninKakuninController.class.getAnnotation(RequireRole.class);
        assertThat(role).as("クラスに @RequireRole").isNotNull();
        assertThat(role.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }
}
