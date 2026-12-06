package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 一覧が<b>顧客の写真そのものを運ばない</b>ことを文字列で固定する。
 *
 * <p>{@code customers.photo} は 800px の JPEG を base64 で持つ列で 1 枚 120〜200KB。
 * 1 ページ最大 100 行なので、うっかり {@code SELECT *} を書くか photo を足すだけで
 * 一覧の応答が十数 MB になる。<b>遅くなるだけで機能は動く</b>ので、
 * 現場で誰かが気づくまで何週間も残りうる —— だから機械で止める。</p>
 *
 * <p>手本は V73 の {@code SlipPhotoSqlScopeTest}（原図に触る場所を 2 箇所に固定している）。</p>
 */
@DisplayName("顧客の見分け材料 SQL の射程ガード")
class CustomerIdentitySqlScopeTest {

    private String sqlOf(Class<?> mapper, String methodName) {
        Method method = Arrays.stream(mapper.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Select select = method.getAnnotation(Select.class);
        if (select == null) throw new AssertionError("@Select がありません: " + methodName);
        return String.join(" ", select.value());
    }

    @Test
    @DisplayName("findIdentityFacts は photo の中身を選ばない（在るかどうかだけ）")
    void identityFactsNeverCarriesPhotoBytes() {
        String sql = sqlOf(CustomerMapper.class, "findIdentityFacts");

        // 陽性対照 — この SQL が実際に見分けの材料を選んでいること。
        // これが無いと、下の「選んでいない」断言は空振りしても緑になる。
        assertThat(sql).contains("features");
        assertThat(sql).contains("customer_kind");
        assertThat(sql).contains("id_document_copied_at");

        // 本体 — 真偽だけを導き、列そのものは運ばない
        assertThat(sql).contains("(NULLIF(photo, '') IS NOT NULL) AS has_photo");
        assertThat(sql).doesNotContain("SELECT *");
        assertThat(sql).doesNotContain(", photo ");
        assertThat(sql).doesNotContain(", photo,");
    }

    @Test
    @DisplayName("findPhotosForThumbs は写真を持つ顧客だけに絞る")
    void thumbLookupIsSparse() {
        String sql = sqlOf(CustomerMapper.class, "findPhotosForThumbs");
        assertThat(sql).contains("photo");                          // 陽性対照
        assertThat(sql).contains("NULLIF(photo, '') IS NOT NULL");  // 疎らに引く
        assertThat(sql).doesNotContain("SELECT *");
    }

    @Test
    @DisplayName("当日序号は「日の集合」で引く — 期間の端から端までの窓に戻さない")
    void daySequenceUsesDaySetNotWholeRange() {
        String sql = sqlOf(SlipMapper.class, "findDaySequences");

        // 陽性対照 — 序号を数える窓関数が実在すること
        assertThat(sql).contains("ROW_NUMBER() OVER (PARTITION BY CAST(transaction_date AS DATE)");

        // 本体 — 日ごとの範囲を OR で並べる（PostgreSQL が BitmapOr で索引を日ごとに引く）。
        // 実測 2026-09-16: 一続きの窓は 37,292 行を Seq Scan して 26.5ms、
        // 日の集合なら同じ表で 192 行・8.8ms、索引のある public では 0.267ms。
        assertThat(sql).contains("<foreach collection='days'");
        assertThat(sql).contains("INTERVAL '1 day'");

        // 旧口径の名残が復活していないこと
        assertThat(sql).doesNotContain("#{minDay}");
        assertThat(sql).doesNotContain("#{maxDayNext}");
    }
}
