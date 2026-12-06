package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 操作員の痕跡照会 SQL の口径ガード。
 *
 * <p>ここが守っているのは主に <b>1 点</b>: {@code countCapabilityRecords} が
 * {@code revoked_at} で絞らないこと。「撤回済みは数えなくてよい」は一見もっともらしく、
 * 後から最適化として入れられやすい。しかし入れた瞬間に穴が開く ——
 * {@code operator_capabilities} は <b>login_code</b> で権限を判定するので、
 * 撤回済みの人を物理削除すると、同じ login_code で作られた<b>別人</b>に
 * 過去の付与行が結び付き直す。数え漏らしは権限の誤配に直結する。</p>
 */
@DisplayName("操作員の痕跡照会 SQL: 口径ガード")
class OperatorFootprintSqlScopeTest {

    private String sqlOf(String methodName) {
        Method method = Arrays.stream(OperatorFootprintMapper.class.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Select select = method.getAnnotation(Select.class);
        if (select != null) return String.join(" ", select.value());
        Delete delete = method.getAnnotation(Delete.class);
        if (delete != null) return String.join(" ", delete.value());
        throw new AssertionError("@Select/@Delete がありません: " + methodName);
    }

    @Test
    @DisplayName("権限の付与履歴は revoked_at で絞らない — 撤回済みも数えないと login_code 再利用で権限が継承される")
    void capabilityCountIgnoresRevocation() {
        assertThat(sqlOf("countCapabilityRecords"))
                .as("countCapabilityRecords が revoked_at に言及したら、撤回済みを数え漏らしている疑い")
                .doesNotContain("revoked_at");
    }

    /**
     * capability の<b>種類で絞らない</b>ことを固定する。
     *
     * <p>この表は種類が増える: 導入時は {@code PRICE_PUBLISH} だけだったが、
     * PIN 関卡が {@code PIN_RESET}（PIN を他人の代わりに再設定できる権限）を足す。
     * ここで種類を書くと、<b>後から足された権限は誰も守らない</b> ——
     * PIN_RESET だけ持つ人が物理削除でき、同じ login_code で作られた別人が
     * その権限を継承する、という最初に塞いだのと同じ穴が再発する。</p>
     *
     * <p>だから「この login_code に付与記録があるか」だけを見る。
     * <b>新しい capability が増えても、この Mapper は 1 行も直さなくてよい</b>のが正しい状態。</p>
     */
    @Test
    @DisplayName("capability の種類で絞らない — 後から増える権限(PIN_RESET 等)も自動的に守られる")
    void capabilityCountIsAgnosticToCapabilityKind() {
        String sql = sqlOf("countCapabilityRecords");
        assertThat(sql)
                .as("特定の capability 名を SQL に書くと、後から増えた権限が守られなくなる")
                .doesNotContain("PRICE_PUBLISH")
                .doesNotContain("PIN_RESET")
                .doesNotContain("capability =")
                .doesNotContain("capability IN");
        assertThat(sql).as("絞り込みは login_code だけ").contains("login_code = #{loginCode}");
    }

    @Test
    @DisplayName("伝票の痕跡は operator_name で引く — slips に operator_id は存在しない")
    void slipFootprintUsesNameNotId() {
        String sql = sqlOf("countSlipsByOperatorName");
        assertThat(sql).contains("operator_name");
        // 旧い名前の副問い合わせ（operator_former_names.operator_id）は slips の列ではない。それを除いて見る
        assertThat(sql).as("名前を変えた人の過去の伝票も数える（V222〔仮番〕）")
                .contains(OperatorFootprintMapper.FORMER_NAMES);
        assertThat(sql.replace(OperatorFootprintMapper.FORMER_NAMES, ""))
                .as("slips に operator_id 列は無い（あると誤認した SQL は常に 0 件を返す）")
                .doesNotContain("operator_id");
    }

    @Test
    @DisplayName("伝票の監査ログは id と名前の両方で引く — 片方だけだと改名者・旧データを取りこぼす")
    void slipAuditFootprintChecksBothKeys() {
        String sql = sqlOf("countSlipAuditLogs");
        assertThat(sql).contains("operator_id");
        assertThat(sql).contains("operator_name");
        assertThat(sql).as("OR で結ぶ（AND だと両方揃った行しか数えない）").contains("OR");
    }

    @Test
    @DisplayName("削除するのは付属データと本体だけ — 伝票・監査ログを消す DELETE を混ぜない")
    void deletesNeverTouchBusinessRecords() {
        for (String m : new String[]{"deleteFavorites", "deleteDrafts", "deleteProfile", "deleteOperator"}) {
            String sql = sqlOf(m);
            assertThat(sql)
                    .as("%s が業務記録を消そうとしている", m)
                    .doesNotContain("slips")
                    .doesNotContain("slip_audit_log")
                    .doesNotContain("cash_audit_log")
                    .doesNotContain("operator_capabilities");
        }
    }

    @Test
    @DisplayName("本体を消す DELETE は operators 1 表だけを対象にする")
    void operatorDeleteTargetsOnlyOperators() {
        assertThat(sqlOf("deleteOperator"))
                .isEqualToIgnoringCase("DELETE FROM operators WHERE id = #{id}");
    }
}
