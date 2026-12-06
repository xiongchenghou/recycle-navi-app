package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 47 都道府県の地方分け（便4・裁定 G-6）。
 *
 * <p>1 件でも落ちると、その県から来た客が自分の県を選べない。
 * 画面には「見つからない」としか出ないので、落ちていることに誰も気づけない。</p>
 */
@DisplayName("JapanRegions — 地方でまとめた 47 都道府県")
class JapanRegionsTest {

    @Test
    @DisplayName("47 件ちょうど。多くても少なくてもいけない")
    void 四十七件() {
        assertThat(JapanRegions.allPrefectures()).hasSize(47);
    }

    @Test
    @DisplayName("重複が無い —— 同じ県が 2 つの地方に入ると画面に 2 回出る")
    void 重複なし() {
        List<String> all = JapanRegions.allPrefectures();
        assertThat(all).doesNotHaveDuplicates();
    }

    @Test
    @DisplayName("実在する 47 都道府県と 1 件ずつ一致する")
    void 実在の47件と完全一致() {
        // 日本郵便データに現れる 47 件（2026-09-20 実測）。
        // ここを「期待値」として持つのは、コード側の表が壊れたときに落とすため。
        List<String> actual = List.of(
                "北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県",
                "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
                "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県", "静岡県", "愛知県",
                "三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県",
                "鳥取県", "島根県", "岡山県", "広島県", "山口県",
                "徳島県", "香川県", "愛媛県", "高知県",
                "福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県");
        assertThat(JapanRegions.allPrefectures())
                .containsExactlyInAnyOrderElementsOf(actual);
    }

    @Test
    @DisplayName("8 地方。画面は行頭に地方名を置いて 1 画面に収める")
    void 八地方() {
        assertThat(JapanRegions.REGIONS).hasSize(8);
        assertThat(JapanRegions.REGIONS.stream().map(JapanRegions.Region::name))
                .containsExactly("北海道", "東北", "関東", "中部", "近畿", "中国", "四国", "九州・沖縄");
    }

    @Test
    @DisplayName("最も多い地方は中部の 9 県 —— 画面の列数はこれに合わせる")
    void 最大は中部の九県() {
        int max = JapanRegions.REGIONS.stream()
                .mapToInt(r -> r.prefectures().size())
                .max().orElseThrow();
        assertThat(max).isEqualTo(9);
        assertThat(JapanRegions.REGIONS.stream()
                .filter(r -> r.prefectures().size() == 9)
                .map(JapanRegions.Region::name))
                .containsExactly("中部");
    }

    @Test
    @DisplayName("空の地方が無い")
    void 空の地方は無い() {
        assertThat(JapanRegions.REGIONS).allSatisfy(r ->
                assertThat(r.prefectures()).as("%s", r.name()).isNotEmpty());
    }

    @Test
    @DisplayName("神奈川は関東。この店の客の大半がここから来る")
    void 神奈川は関東() {
        assertThat(JapanRegions.REGIONS.stream()
                .filter(r -> r.prefectures().contains("神奈川県"))
                .map(JapanRegions.Region::name))
                .containsExactly("関東");
    }
}
