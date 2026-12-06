package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 出納帳から売りへの訂正（2026-08-22）の権限。
 *
 * <p>ADMIN 限定なのは既存の {@code PATCH /slips/{id}/slip-type} と同じ理由 ——
 * 売買の反転は締めの金額を<b>2 倍</b>動かす（仕入から抜けて売上に立つ）。
 * こちらはさらに出納帳の行の削除・在庫入庫の反冲・買掛金の取消まで伴うので、
 * 緩めてよい理由が 1 つも無い。</p>
 */
@DisplayName("SlipController 出納帳からの訂正の権限")
class SlipControllerReclassifySecurityTest {

    @Test
    @DisplayName("POST /slips/{id}/reclassify-as-sale は ADMIN 限定")
    void reclassifyRequiresAdmin() throws NoSuchMethodException {
        RequireRole annotation = SlipController.class
                .getDeclaredMethod("reclassifyAsSale", Long.class, Map.class)
                .getAnnotation(RequireRole.class);
        assertThat(annotation)
                .as("出納帳の行を消し、在庫と買掛金まで巻き戻す操作に門が無い")
                .isNotNull();
        assertThat(annotation.value()).contains("ADMIN");
    }

    /** 元になった 1 手ずつの経路も ADMIN のままであること（片方だけ緩むと迂回路になる） */
    @Test
    @DisplayName("既存: PATCH /slips/{id}/slip-type も ADMIN 限定のまま")
    void correctSlipTypeStillAdmin() throws NoSuchMethodException {
        RequireRole annotation = SlipController.class
                .getDeclaredMethod("correctSlipType", Long.class, Map.class)
                .getAnnotation(RequireRole.class);
        assertThat(annotation).isNotNull();
        assertThat(annotation.value()).contains("ADMIN");
    }
}
