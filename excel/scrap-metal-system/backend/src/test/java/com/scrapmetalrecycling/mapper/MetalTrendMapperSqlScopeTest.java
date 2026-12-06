package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * ログインなしの口（{@code GET /public/metal-trend}）へ出る SQL の範囲ガード。
 *
 * <p>{@link MetalTrendMapper} の結果は<b>誰でも開ける頁</b>へそのまま出る。出してよい範囲を決めているのは
 * SQL の文字列だけ（未公開の品目を落とす {@code website_public_active = true}、口径を混ぜない
 * {@code source = #{source}}）で、A 審査の変異（#1758）ではこの 3 か所を外しても全試験が緑のままだった。
 * {@link MapperSqlScopeTest} と同じ流儀で文字列を固める。</p>
 *
 * <p>⚠️ 文字列を比べるだけで SQL は実行しない。新しい {@code @Select} を足したら真の DB で 1 回流すこと。</p>
 */
@DisplayName("相場のうごき（公開口）SQL 範囲ガード")
class MetalTrendMapperSqlScopeTest {

    /** 空白を全部落とした SQL（改行・字下げの整形で守衛が盲にならないように） */
    private static String sqlOf(String methodName) {
        Method method = Arrays.stream(MetalTrendMapper.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Select select = method.getAnnotation(Select.class);
        if (select == null) throw new AssertionError("@Select がありません: " + methodName);
        return String.join(" ", select.value()).replaceAll("\\s+", "");
    }

    @Test
    @DisplayName("母数: この mapper の口は 3 つ。足したら、ここへ範囲の守りも足す")
    void everyMethodIsGuarded() {
        List<String> names = Arrays.stream(MetalTrendMapper.class.getDeclaredMethods())
                .map(Method::getName).sorted().toList();
        assertThat(names)
                .as("公開口へ出る SQL が増えた／減った。新しい口が未公開の物を読まないか決めて、この試験へ足す")
                .containsExactly("priceChanges", "publicProducts", "series");
        for (String name : names) {
            assertThat(sqlOf(name)).as(name + " の SQL が空").hasSizeGreaterThan(80);
        }
    }

    @Test
    @DisplayName("series: metal_type と source の両方で絞る（自社建値と LME 換算を混ぜない）")
    void seriesFiltersBySource() {
        String sql = sqlOf("series");
        assertThat(sql)
                .as("source を外すと、同じ metal_type に住む 2 口径が 1 本の線に混ざる（既知の坑）")
                .contains("source=#{source}");
        assertThat(sql).contains("metal_type=#{metalType}");
        assertThat(sql)
                .as("公開口へ出す列は日付と円/kg だけ（ドル建て・為替・操作者・メモを読まない）")
                .startsWith("SELECTDISTINCTON(price_date)price_date,domestic_priceFROMmarket_prices");
    }

    @Test
    @DisplayName("publicProducts: 官网で公開中かつ有効な品目だけ")
    void publicProductsOnlyPublished() {
        String sql = sqlOf("publicProducts");
        assertThat(sql)
                .as("website_public_active を外すと、未公開の品目と値段が誰でも開ける頁へ出る")
                .contains("website_public_active=true");
        assertThat(sql).as("止めた品目を出さない").contains("is_active=true");
        assertThat(sql).as("列を名指しで読む（掛率・加工費・売価・ダスト率を巻き込まない）").doesNotContain("*");
    }

    @Test
    @DisplayName("priceChanges: 公開中かつ有効な品目の履歴だけ")
    void priceChangesOnlyPublished() {
        String sql = sqlOf("priceChanges");
        assertThat(sql)
                .as("website_public_active を外すと、未公開の品目の値動きが公開口へ出る")
                .contains("p.website_public_active=true");
        assertThat(sql).as("止めた品目の履歴を出さない").contains("p.is_active=true");
        assertThat(sql)
                .as("products を INNER JOIN で繋ぐ（LEFT にすると公開の条件が効かない行が残り得る）")
                .contains("FROMprice_historyhJOINproductspONp.id=h.product_id");
        assertThat(sql).as("列を名指しで読む").doesNotContain("*");
    }
}
