package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("売鉄 G: 買主・品名を寄せる鍵（裁定 282〔仮番〕）")
class SaleTendencyKeysTest {

    @Test
    @DisplayName("買主: 法人格の書き方・位置・全半角・空白が違っても同じ 1 社")
    void buyerVariantsAreOneCompany() {
        String key = SaleTendencyKeys.buyer("テスト金属");
        assertThat(key).isEqualTo("テスト金属");
        for (String v : new String[]{"株式会社テスト金属", "株式会社 テスト金属", "(株)テスト金属", "（株）テスト金属", "㈱テスト金属",
                "テスト金属株式会社", "テスト金属　株式会社", " テスト金属 ", "有限会社テスト金属", "テスト金属(有)"}) {
            assertThat(SaleTendencyKeys.buyer(v)).as(v).isEqualTo(key);
        }
    }

    @Test
    @DisplayName("買主: 別の会社は寄せない・空は空")
    void differentBuyersStayApart() {
        assertThat(SaleTendencyKeys.buyer("テスト金属工業")).isNotEqualTo(SaleTendencyKeys.buyer("テスト金属"));
        assertThat(SaleTendencyKeys.buyer(null)).isEmpty();
        assertThat(SaleTendencyKeys.buyer("株式会社")).isEmpty();
    }

    @Test
    @DisplayName("品名: 全半角と空白だけ揃える・似た別の字は寄せない")
    void productKeys() {
        assertThat(SaleTendencyKeys.product("鉄 くず")).isEqualTo(SaleTendencyKeys.product("鉄くず"));
        assertThat(SaleTendencyKeys.product("Ｈ２")).isEqualTo(SaleTendencyKeys.product("H2"));
        assertThat(SaleTendencyKeys.product("アルミ（缶）")).isEqualTo(SaleTendencyKeys.product("アルミ(缶)"));
        assertThat(SaleTendencyKeys.product("新断ち")).isNotEqualTo(SaleTendencyKeys.product("新断"));
        // 法人格の落とし方を品名に当てない（「(株)」入りの品名があっても消さない）
        assertThat(SaleTendencyKeys.product("株式会社")).isEqualTo("株式会社");
        assertThat(SaleTendencyKeys.product(null)).isEmpty();
    }
}
