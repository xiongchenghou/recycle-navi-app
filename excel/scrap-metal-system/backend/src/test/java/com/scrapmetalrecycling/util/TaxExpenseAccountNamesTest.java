package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("税理士へ出す経費の科目名: 確信のあるものだけ通行名に直す")
class TaxExpenseAccountNamesTest {

    @Test
    void renamesOnlyTheConfidentOnes() {
        assertThat(TaxExpenseAccountNames.forCsv("配送・運搬費")).isEqualTo("運賃");
        assertThat(TaxExpenseAccountNames.forCsv("消耗品・工具")).isEqualTo("消耗品費");
        assertThat(TaxExpenseAccountNames.forCsv("接待・贈答")).isEqualTo("交際費");
        assertThat(TaxExpenseAccountNames.forCsv("税金")).isEqualTo("租税公課");
        assertThat(TaxExpenseAccountNames.forCsv("産廃ゴミ")).isEqualTo("産業廃棄物処理費");
        assertThat(TaxExpenseAccountNames.forCsv("産業ゴミ")).isEqualTo("産業廃棄物処理費");
        assertThat(TaxExpenseAccountNames.forCsv(" 配送・運搬費 ")).as("前後の空白は無視").isEqualTo("運賃");
    }

    @Test
    void taxUncertainOrAlreadyFineNamesPassThroughUnchanged() {
        // 軽減税率・非課税が絡み判断に自信が無い／Excel でそのまま通じているものは、システム名のまま出す
        for (String name : new String[]{"飲料代", "ガソリン代", "工場用品", "事務所用品", "手数料", "産業廃棄物処理費",
                "作業用品", "郵送費", "通信費", "車両修理・整備", "機器リース・修理", "駐車場代", "高速道路代", "臨時項目"}) {
            assertThat(TaxExpenseAccountNames.forCsv(name)).as(name).isEqualTo(name);
            assertThat(TaxExpenseAccountNames.isRenamed(name)).as(name).isFalse();
        }
        assertThat(TaxExpenseAccountNames.forCsv(null)).isEmpty();
    }
}
