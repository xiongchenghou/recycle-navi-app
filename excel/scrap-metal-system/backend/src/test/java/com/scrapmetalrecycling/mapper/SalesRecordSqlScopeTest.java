package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 売鉄記録SQLの口径ガード（F8-B4）。
 *
 * <p>このページは<b>本番の売上を映す唯一の一覧</b>になる。母数がずれると
 * 業主の経営判断がずれるので、SQL の性質を機械で固定する。</p>
 *
 * <p>特に「歴史データを書き換えない」は宣言ではなく<b>構造</b>で守る —
 * 書き込みメソッドがそもそも存在しないことをここで検査する。</p>
 */
@DisplayName("売鉄記録SQL: 口径ガードと読み取り専用の担保")
class SalesRecordSqlScopeTest {

    private List<Method> methods() {
        return Arrays.stream(SalesRecordMapper.class.getDeclaredMethods()).toList();
    }

    private String sqlOf(String methodName) {
        Method m = methods().stream()
                .filter(x -> x.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Select s = m.getAnnotation(Select.class);
        assertThat(s).as("@Select があること: " + methodName).isNotNull();
        return String.join(" ", s.value());
    }

    /** 集計の母数になるメソッド（警告系を除く） */
    private static final List<String> AGGREGATION_METHODS =
            List.of("findRows", "countRows", "findSummary", "findByCustomer", "findByProduct", "findMonthly");

    @Test
    @DisplayName("BaseMapper を継承しない — insert/update/delete が構造的に存在しない")
    void doesNotExtendBaseMapper() {
        assertThat(BaseMapper.class.isAssignableFrom(SalesRecordMapper.class))
                .as("継承すると insert/updateById/deleteById が生え、"
                        + "「歴史を書き換えない」がコードの形で守られなくなる")
                .isFalse();
    }

    @Test
    @DisplayName("書き込み注解が1つも無い（@Insert / @Update / @Delete）")
    void hasNoWriteAnnotations() {
        for (Method m : methods()) {
            assertThat(m.getAnnotation(Insert.class)).as(m.getName() + " に @Insert").isNull();
            assertThat(m.getAnnotation(Update.class)).as(m.getName() + " に @Update").isNull();
            assertThat(m.getAnnotation(Delete.class)).as(m.getName() + " に @Delete").isNull();
        }
    }

    @Test
    @DisplayName("SQL本文に UPDATE / DELETE / INSERT が現れない")
    void sqlIsReadOnly() {
        for (Method m : methods()) {
            Select s = m.getAnnotation(Select.class);
            if (s == null) continue;
            String sql = String.join(" ", s.value()).toUpperCase();
            assertThat(sql).as(m.getName()).doesNotContain("UPDATE ");
            assertThat(sql).as(m.getName()).doesNotContain("DELETE ");
            assertThat(sql).as(m.getName()).doesNotContain("INSERT ");
        }
    }

    @Test
    @DisplayName("集計系は作廃伝票を必ず除外する")
    void aggregationsExcludeVoid() {
        for (String name : AGGREGATION_METHODS) {
            assertThat(sqlOf(name))
                    .as(name + " が作廃を含めると売上が水増しされる")
                    .contains("COALESCE(s.status,'SAVED') &lt;&gt; 'VOID'");
        }
    }

    @Test
    @DisplayName("売り判定は2枝そろっている — 伝票区分 と（epoch前×買い手）の救済")
    void saleJudgmentHasBothBranches() {
        for (String name : AGGREGATION_METHODS) {
            String sql = sqlOf(name);
            assertThat(sql).as(name + ": 伝票区分の枝")
                    .contains("COALESCE(s.slip_type,'PURCHASE') = 'SALE'");
            assertThat(sql).as(name + ": 歴史救済の枝（これが無いと北村金属が ¥0 になる）")
                    .contains("c.is_sales_partner IS TRUE");
            assertThat(sql).as(name + ": 救済は epoch より前に限る")
                    .contains("s.transaction_date &lt; #{epoch}");
        }
    }

    @Test
    @DisplayName("救済の枝は顧客テーブルと結合している（名前一致では判定しない）")
    void rescueJoinsCustomerTable() {
        for (String name : AGGREGATION_METHODS) {
            assertThat(sqlOf(name))
                    .as(name + ": 名前一致で売買を判定したのが 5.5 億円取りこぼしの原因。id 結合のみ")
                    .contains("LEFT JOIN customers c ON c.id = s.customer_id");
        }
        // 顧客名の LIKE で売り先を拾おうとしていないこと
        for (String name : AGGREGATION_METHODS) {
            assertThat(sqlOf(name).toUpperCase())
                    .as(name + ": customer_name への LIKE は禁止")
                    .doesNotContain("CUSTOMER_NAME LIKE");
        }
    }

    @Test
    @DisplayName("取りこぼし警告は epoch 以降だけを見る（epoch 前は既知の歴史なので警告しない）")
    void warningLooksAfterEpochOnly() {
        String sql = sqlOf("findMisclassifiedAfterEpoch");
        assertThat(sql).contains("s.transaction_date &gt;= #{epoch}");
        assertThat(sql).contains("c.is_sales_partner IS TRUE");
        assertThat(sql).contains("COALESCE(s.slip_type,'PURCHASE') &lt;&gt; 'SALE'");
    }

    @Test
    @DisplayName("顧客未紐付は件数を数えるだけ — 集計には混ぜない")
    void unlinkedIsCountOnly() {
        String sql = sqlOf("countUnlinkedSaleSlips");
        assertThat(sql).contains("s.customer_id IS NULL");
        assertThat(sql).startsWith("<script>SELECT count(*)");
        // 名前一致で拾って集計に足すことはしない
        assertThat(sql.toUpperCase()).doesNotContain("LIKE");
    }

    @Test
    @DisplayName("金額のサマリーは伝票単位（明細を足すと税区分が混ざる）")
    void summaryAggregatesAtSlipLevel() {
        String sql = sqlOf("findSummary");
        assertThat(sql).contains("sum(s.total_amount)");
        assertThat(sql).contains("sum(s.tax_amount)");
        // 明細金額(si.amount)を足していないこと — V25以降の外税と旧内税が混ざる
        assertThat(sql).doesNotContain("si.amount");
    }

    @Test
    @DisplayName("品目別は税区分の混在を数えて返す（画面で警告を出せるように）")
    void byProductReportsTaxMixing() {
        assertThat(sqlOf("findByProduct")).contains("legacy_inclusive_lines");
        assertThat(sqlOf("findByProduct")).contains("s.tax_rate IS NULL");
    }

    @Test
    @DisplayName("明細一覧は最新が最上段（日付降順→伝票番号降順→行番号昇順、Excelとは逆順）")
    void rowsOrderIsNewestFirst() {
        assertThat(sqlOf("findRows"))
                .contains("ORDER BY s.transaction_date DESC, s.slip_no DESC NULLS LAST, si.line_no");
    }

    @Test
    @DisplayName("全 @Select が <script> で包まれている（エスケープの扱いを揃える）")
    void allSelectsAreScriptWrapped() {
        for (Method m : methods()) {
            Select s = m.getAnnotation(Select.class);
            if (s == null) continue;
            String sql = String.join(" ", s.value());
            assertThat(sql).as(m.getName() + ": <script> 無しだと &lt; が生のままDBへ行く").startsWith("<script>");
            assertThat(sql).as(m.getName() + ": 閉じタグ").endsWith("</script>");
        }
    }
}
