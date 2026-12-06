package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.CustomerCategoryResolver.Category;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 顧客区分の推定。
 *
 * <p>ここに並ぶ社名は<b>本番同等データから採ってきた実在の表記</b>。
 * 架空の名前で固めると、実際に来る表記ゆれ（略記・全半角・異体字）を取りこぼす。</p>
 */
@DisplayName("顧客区分の推定")
class CustomerCategoryResolverTest {

    @ParameterizedTest
    @ValueSource(strings = {
            "ＦＥＥＬ ＣＯ ＬＴＤ", "資源 ＬＬＣ", "テスト ＩＮＣ．", "テスト Ｋ．Ｋ．",
            "ＮＰＯ法人検証", "Ｔｅｓｔ ｌｔｄ．", "TEST ＬtＤ", "（　株　）検証", "㈹検証"
    })
    void fullWidthFormsUseExistingCorporateMarkers(String name) {
        var result = CustomerCategoryResolver.resolve(name, null);
        assertThat(result.category()).isEqualTo(Category.CORPORATE);
        assertThat(result.certain()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "Ｖｉｎｃｉ商会", "Ｐｒｉｎｃｅ", "ＬＴＤＡ", "ＡＬＴＤ", "Ｆａｌｌｃｏｃｋ",
            "ＡINCＡ", "ＡLTD", "INCＡ", "ＫＫ商店", "ＡＫ．ＫＢ"
    })
    void fullWidthLettersStillProtectWordBoundaries(String name) {
        var result = CustomerCategoryResolver.resolve(name, null);
        assertThat(result.category()).isEqualTo(Category.INDIVIDUAL);
        assertThat(result.certain()).isFalse();
        assertThat(CustomerCategoryResolver.resolve(name, "T1234567890123").category())
                .isEqualTo(Category.SOLE_PROPRIETOR);
    }

    @Nested
    @DisplayName("法人 — 社名の法人格表記で判定")
    class Corporate {

        @ParameterizedTest(name = "{0}")
        @ValueSource(strings = {
                "株式会社ケイテック", "（株）ワールドエクスポートインポート", "リバー（株）",
                "西田金属株式会社", "神田商事（株）", "小田原容器（有）", "有限会社山田商店",
                "㈱テスト", "㈲テスト", "合同会社スクラップ", "（同）テスト",
                // ⚠️ 最初の実装が取りこぼした実在顧客。略記の（合）を見ていなかった
                "三好実業（合）",
                "(株)半角括弧", "（ 株 ）空白あり",
                "協同組合リサイクル", "一般社団法人テスト", "医療法人テスト",
        })
        void 法人と判定する(String name) {
            var r = CustomerCategoryResolver.resolve(name, null);
            assertThat(r.category()).isEqualTo(Category.CORPORATE);
            assertThat(r.certain()).isTrue();
            assertThat(r.basis()).contains("法人格");
        }

        /**
         * 🔴 <b>本番の実物をそのまま置く（教科書表記に直さない）。</b>
         *
         * <p>この 4 人は前端にだけ在った語彙で法人と判定されていて、推定を後端 1 つへ寄せた
         * 2026-09-05 の直しで<b>法人でなくなった</b> —— つまり「免許証 未コピー」の赤が
         * 出るようになった（§2.2 の裁定と正面から逆）。それを戻すための語。</p>
         *
         * <p>⚠️ 実物の区切りは<b>空白だけ</b>（{@code FEEL CO LTD}）か
         * <b>全角コロン</b>（{@code JAPAN EXPORT IMPORT CO：LTD}・V33 の全角化の産物）。
         * {@code Co\., Ltd\.} のような教科書表記で書くと<b>3 人を取りこぼしたまま緑になる</b>。</p>
         */
        @ParameterizedTest(name = "{0}")
        @ValueSource(strings = {
                // ── 本番に実在する 4 人（2026-09-05 SSM で採取。id 39251 / 41687 / 42809 / 44310）
                "NPO法人ポムポム",
                "FEEL CO LTD",
                "JAPAN EXPORT IMPORT CO：LTD",
                // ── 予防で入れた語（本番の該当は 0 件。実在の客に効いているわけではない）
                "特定非営利活動法人リサイクルの会",
                "湘南信用金庫", "茅ヶ崎信用組合",
                "Feel Co Ltd.", "TEST LLC", "TEST INC.", "テスト K.K.",
        })
        void 英文とNPOの法人格も法人と判定する(String name) {
            var r = CustomerCategoryResolver.resolve(name, null);
            assertThat(r.category()).isEqualTo(Category.CORPORATE);
            assertThat(r.certain()).isTrue();
            assertThat(r.basis()).contains("法人格");
        }

        /**
         * 🔴 <b>英文の法人格は語境界つきでしか拾わない。</b>
         *
         * <p>部分一致にすると {@code Vinci} の {@code inc} を拾い、その人の
         * 「免許証 未コピー」の赤が<b>黙って消える</b> —— 誰も気づけない側の失敗。</p>
         *
         * <p>2026-09-05 の本番実測では部分一致による上乗せは 0 件だったが、それは
         * <b>たまたま該当する名前が今日は居ないだけ</b>。1 人来た瞬間に開く。</p>
         */
        @ParameterizedTest(name = "{0}")
        @ValueSource(strings = {
                "Vinci商会", "Prince自動車", "Lincoln", "Blinc",
                "LTDA商事",          // LTD の直後が英字
                "ALTD",              // LTD の直前が英字
                "KK商店",            // 裸の KK は頭文字と区別できないので拾わない
                "Fallcock",          // LLC を含む（fa-LLC-ock）
        })
        void 英字に埋もれた法人格は拾わない(String name) {
            var r = CustomerCategoryResolver.resolve(name, null);
            assertThat(r.category())
                    .as("部分一致で拾うと、この人の赤が黙って消える")
                    .isEqualTo(Category.INDIVIDUAL);
            assertThat(r.certain()).isFalse();
        }

        @Test
        @DisplayName("法人表記があれば登録番号の有無に関わらず法人")
        void 登録番号は法人判定を覆さない() {
            assertThat(CustomerCategoryResolver.resolve("西田金属株式会社", "T1234567890123").category())
                    .isEqualTo(Category.CORPORATE);
            assertThat(CustomerCategoryResolver.resolve("西田金属株式会社", "").category())
                    .isEqualTo(Category.CORPORATE);
        }
    }

    @Nested
    @DisplayName("個人事業主 — 法人表記なし × 登録番号あり")
    class SoleProprietor {

        @ParameterizedTest(name = "{0}")
        @ValueSource(strings = {
                // 実在の「法人表記なし × 登録番号あり」= 屋号で商売している個人事業主
                "ワタナベ工務店", "中野総業", "風間商会", "木村設備工業", "西田建設",
                "AEサービス", "杉山総建", "森下工業",
        })
        void 登録番号があれば個人事業主(String name) {
            var r = CustomerCategoryResolver.resolve(name, "T9876543210987");
            assertThat(r.category()).isEqualTo(Category.SOLE_PROPRIETOR);
            assertThat(r.certain()).isTrue();
            assertThat(r.basis()).contains("登録番号");
        }
    }

    @Nested
    @DisplayName("個人 — 消去法。断定ではない")
    class Individual {

        @ParameterizedTest(name = "{0}")
        @ValueSource(strings = { "田中", "山口", "駒場", "村田", "TORO", "佐藤", "峰田", "柏木" })
        void 法人表記も登録番号もなければ個人(String name) {
            var r = CustomerCategoryResolver.resolve(name, null);
            assertThat(r.category()).isEqualTo(Category.INDIVIDUAL);
        }

        @Test
        /**
         * 🔴 <b>この 1 行に、画面の「赤い催促」の設計が丸ごと乗っている。</b>
         *
         * <p>{@code INDIVIDUAL} を返す経路は 1 本しかなく、それが必ず {@code certain=false} なので、
         * <b>{@code INDIVIDUAL && certain} は恒偽</b> —— 画面がその条件を書くと、本番 9,258 人
         * <b>全員</b>から「免許証 未コピー」の赤が消える（§2.2 の裁定と逆）。</p>
         *
         * <p>⚠️ <b>「ほぼ同じ集合だから危ない」と読まないこと。</b>そう読むと
         * 「別の組み合わせなら使えるかも」という変種を思いつく余地が残る。<b>常に空</b>。</p>
         *
         * <p><b>この性質に乗っている警告文</b>（ここが落ちたら同じ便で見直す）:
         * {@code CustomerIdDocumentService} の {@code @param customerCategoryCertain} /
         * 前端 {@code utils/customerKind.ts} の {@code CustomerKindConfidence} /
         * 前端 {@code api/idDocuments.ts} の {@code customerCategoryCertain}。</p>
         */
        @DisplayName("個人は certain=false — 未登録の個人事業主がここに落ちるため")
        void 消去法であることを持ち帰る() {
            var r = CustomerCategoryResolver.resolve("田中", null);
            assertThat(r.certain()).isFalse();
            assertThat(r.basis()).contains("消去法");
        }

        @Test
        @DisplayName("屋号らしくても登録番号が無ければ個人に落ちる（推定の限界。仕様として固定する）")
        void 未登録の屋号は個人に落ちる() {
            // 「中野総業」は登録番号があれば個人事業主、無ければ個人。同じ名前で答えが変わる。
            // これは推定の限界であって不具合ではない — ここを賢くしようとすると
            // 「〜工業」「〜商会」を機械的に事業者扱いして、実在の姓（例: 大工原）を巻き込む。
            assertThat(CustomerCategoryResolver.resolve("中野総業", null).category())
                    .isEqualTo(Category.INDIVIDUAL);
            assertThat(CustomerCategoryResolver.resolve("中野総業", "T1").category())
                    .isEqualTo(Category.SOLE_PROPRIETOR);
        }
    }

    @Nested
    @DisplayName("欠損値")
    class Missing {

        @Test
        @DisplayName("名前が無くても落ちない")
        void 名前がnullや空でも個人に倒す() {
            assertThat(CustomerCategoryResolver.resolve(null, null).category()).isEqualTo(Category.INDIVIDUAL);
            assertThat(CustomerCategoryResolver.resolve("", null).category()).isEqualTo(Category.INDIVIDUAL);
            assertThat(CustomerCategoryResolver.resolve("   ", null).category()).isEqualTo(Category.INDIVIDUAL);
        }

        @Test
        @DisplayName("登録番号が空白だけなら「無い」と同じ")
        void 空白の登録番号は無扱い() {
            assertThat(CustomerCategoryResolver.resolve("中野総業", "   ").category())
                    .isEqualTo(Category.INDIVIDUAL);
        }
    }

    @Nested
    @DisplayName("表示ラベル")
    class Labels {
        @Test
        void 三つの区分のラベル() {
            assertThat(Category.CORPORATE.label()).isEqualTo("法人");
            assertThat(Category.SOLE_PROPRIETOR.label()).isEqualTo("個人事業主");
            assertThat(Category.INDIVIDUAL.label()).isEqualTo("個人");
        }
    }

    @Nested
    @DisplayName("isCorporate — 法人判定の唯一の出どころ（2026-09-26）")
    class IsCorporate {
        @Test
        @DisplayName("顧客区分が入っていればそれを信じる（社名に法人格があっても INDIVIDUAL なら法人ではない）")
        void storedKindWins() {
            assertThat(CustomerCategoryResolver.isCorporate("CORPORATE", "山田 太郎", null)).isTrue();
            assertThat(CustomerCategoryResolver.isCorporate("INDIVIDUAL", "株式会社サンプル", null)).isFalse();
            assertThat(CustomerCategoryResolver.isCorporate("SOLE_PROPRIETOR", "株式会社サンプル", null)).isFalse();
        }

        @Test
        @DisplayName("顧客区分が空（本番はほぼ全員）なら社名から推定する")
        void emptyKindFallsBackToName() {
            assertThat(CustomerCategoryResolver.isCorporate(null, "株式会社サンプル金属", null)).isTrue();
            assertThat(CustomerCategoryResolver.isCorporate("  ", "株式会社サンプル金属", null)).isTrue();
            assertThat(CustomerCategoryResolver.isCorporate(null, "山田 太郎", null)).isFalse();
        }
    }
}
