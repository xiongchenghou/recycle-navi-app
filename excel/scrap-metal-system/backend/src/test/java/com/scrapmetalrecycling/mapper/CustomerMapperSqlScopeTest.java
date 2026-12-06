package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * CustomerMapper の SQL 口径ガード（F8-B1）。
 *
 * <p>守るのは 2 点:
 * <ul>
 *   <li><b>車号検索の並び順</b> — 完全一致に ORDER BY が無く、同じ車号に複数の顧客が
 *       ぶら下がると（本番の 6-01 に 5 件）PostgreSQL の物理順で毎回変わっていた。
 *       開単のたびに候補の位置が動くのは押し間違いの元。前方一致版と同じ並びに揃える。</li>
 *   <li><b>売り先一覧の母数</b> — 統合済み（{@code merged_into_customer_id} 非 NULL）を
 *       出すと、名寄せで消したはずの表記がクイック選択に残り、また分裂する。</li>
 * </ul>
 */
@DisplayName("CustomerMapper SQL 口径ガード（車号の並び順・売り先の母数）")
class CustomerMapperSqlScopeTest {

    private String sqlOf(String methodName) {
        Method method = Arrays.stream(CustomerMapper.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Select select = method.getAnnotation(Select.class);
        assertThat(select).as("@Select があること: " + methodName).isNotNull();
        return String.join(" ", select.value());
    }

    @Test
    @DisplayName("車号完全一致に ORDER BY がある — 同一車号の候補順が実行ごとに変わらない")
    void exactPlateSearchIsOrdered() {
        String sql = sqlOf("findByExactPlateNo");
        assertThat(sql).contains("ORDER BY");
        assertThat(sql).contains("total_transactions DESC NULLS LAST");
        assertThat(sql).contains("last_transaction_at DESC NULLS LAST");
    }

    @Test
    @DisplayName("車号の完全一致と前方一致は同じ並び順 — 4桁目を打った瞬間に順序が変わらない")
    void exactAndPrefixShareTheSameOrder() {
        String exact = sqlOf("findByExactPlateNo");
        String prefix = sqlOf("findByPlateNoPrefix");
        String order = "ORDER BY total_transactions DESC NULLS LAST, last_transaction_at DESC NULLS LAST";
        assertThat(exact).contains(order);
        assertThat(prefix).contains(order);
    }

    @Test
    @DisplayName("車号検索は統合済みを除外する（既存挙動の回帰）")
    void plateSearchesExcludeMerged() {
        assertThat(sqlOf("findByExactPlateNo")).contains("merged_into_customer_id IS NULL");
        assertThat(sqlOf("findByPlateNoPrefix")).contains("merged_into_customer_id IS NULL");
    }

    @Test
    @DisplayName("売り先一覧は is_sales_partner=TRUE かつ統合済みを除外し、最近取引順")
    void salesPartnersScope() {
        String sql = sqlOf("findSalesPartners");
        assertThat(sql).contains("is_sales_partner = TRUE");
        assertThat(sql).contains("merged_into_customer_id IS NULL");
        assertThat(sql).contains("ORDER BY last_transaction_at DESC NULLS LAST");
        // 特定社のピン留め（名指しハードコード）は禁止 — 表記ゆれ事故の再来になる
        assertThat(sql).doesNotContain("富士");
        assertThat(sql).doesNotContain("CASE WHEN name");
    }

    /**
     * VBA 照合の第四段（旧識別子の反査）。改名・換車・統合で主档から消えた
     * (旧名, 旧車号) を Excel は送り続ける。統合済み（敗者行）に当たると伝票が
     * どの顧客カードからも見えない場所へ積まれるので、辿り着く先は現役に限る。
     * 多命中は呼び出し側が「客人未定」にするため、候補が 2 件以上あることが
     * 分かれば十分 — LIMIT 3 で打ち切る。
     */
    @Test
    @DisplayName("旧識別子の反査は現役の顧客だけを返し、多命中判定に足る件数で打ち切る")
    void formerIdentityLookupReachesOnlyLiveCustomers() {
        String sql = sqlOf("findLiveCustomerIdsByFormerIdentity");
        assertThat(sql).contains("customer_former_identities");
        assertThat(sql).contains("merged_into_customer_id IS NULL");
        assertThat(sql).contains("LIMIT 3");
        // 名前の照合は三段（findVbaCustomerByName）と同じ記号の正規化を通す
        assertThat(sql).contains("translate(");
        assertThat(sql).contains("'():', '（）：'");
        assertThat(sql).contains("former_plate_no");
        // 旧名に残った登録番号のかたまりは V35 と同じ正規表現で外して照合する
        // （退避リハーサル DB: 統合の旧識別子 82 行中 38 行が番号つきのまま。生の旧名だけだと
        //   番号を外した名前で来た伝票が全部 miss して幽霊顧客に落ちる）
        assertThat(sql).contains("regexp_replace(");
        assertThat(sql).contains("[TＴ]?");
    }

    /**
     * 取引履歴の検索（Q6）が引く顧客 id 集合。統合済みを混ぜると名寄せで消した行の伝票が
     * 二重に並ぶ。上限が無いと「鈴」のような 1 文字で数千 id の IN 句になる。
     */
    @Test
    @DisplayName("取引履歴用の顧客 id 反査（名前）は現役に限り、旧識別子を含み、上限つき")
    void slipSearchCustomerIdLookupsScope() {
        String sql = sqlOf("findLiveCustomerIdsByNameOrFormerName");
        assertThat(sql).contains("customer_former_identities");
        assertThat(sql).contains("merged_into_customer_id IS NULL");
        assertThat(sql).contains("LIMIT 500");
        assertThat(sql).contains("former_name").contains("pinyin");
    }

    /**
     * 唯一索引 {@code uk_customer_plate_full} と同じ鍵で「先に衝突相手を探す」経路。
     * 索引は統合済みの幽霊行を除外していない（本番 82 行）ので、この検索も
     * 除外してはいけない — 除外すると「衝突しない」と判断した直後に索引で落ちる。
     */
    @Test
    @DisplayName("衝突相手の検索は索引と同じ 5 列で、他の客へ統合済みの幽霊行も見る（本人へ統合済みの退役行だけ外す）")
    void plateKeyLookupSeesGhostRows() {
        String sql = sqlOf("findByPlateKey");
        assertThat(sql).doesNotContain("merged_into_customer_id IS NULL");
        assertThat(sql).contains("COALESCE(plate_region,'')");
        assertThat(sql).contains("COALESCE(plate_class,'')");
        assertThat(sql).contains("COALESCE(plate_kana,'')");
        assertThat(sql).contains("COALESCE(plate_no,'')");
        assertThat(sql).contains("name = #{name}");
        assertThat(sql).contains("id <> #{excludeId}");
        assertThat(sql).contains("merged_into_customer_id IS DISTINCT FROM #{excludeId}");
    }
}
