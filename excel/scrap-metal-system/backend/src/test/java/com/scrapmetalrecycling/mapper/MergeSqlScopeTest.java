package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 顧客統合SQLの規律ガード（F4 Part3）
 *
 * <p>統合で動かしてよいのは <strong>id 参照だけ</strong>。伝票・買掛金・出納帳・
 * 印刷スナップショットなどが記録した当時の顧客名（*_name）は
 * 「その時そう記録した」という事実であり、マスタを直しても書き換えてはならない。
 * この規律はレビューでは守り切れないので、SQL文字列レベルで固定する。</p>
 *
 * <p>併せて、統合済み顧客が通常の検索結果に混ざらないことも検査する。
 * 特に OR 条件の括弧漏れは「除外したつもりで除外できていない」典型なので、
 * 除外条件が OR 群の外側にあることを明示的に確認する。</p>
 */
@DisplayName("顧客統合SQL 規律ガードテスト")
class MergeSqlScopeTest {

    /** 統合で書き換えてはならないスナップショット列 */
    private static final List<String> SNAPSHOT_COLUMNS = List.of(
            "customer_name", "product_name", "dust_rate", "unit_price",
            "category_name", "snapshot_json");

    private String sqlOf(Class<?> mapper, String methodName) {
        Method method = Arrays.stream(mapper.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Update update = method.getAnnotation(Update.class);
        if (update != null) return String.join(" ", update.value());
        Select select = method.getAnnotation(Select.class);
        if (select != null) return String.join(" ", select.value());
        throw new AssertionError("@Update/@Select がありません: " + methodName);
    }

    private List<String> repointMethodNames() {
        List<String> names = Arrays.stream(CustomerMergeMapper.class.getDeclaredMethods())
                .map(Method::getName)
                .filter(n -> n.startsWith("repoint"))
                .sorted()
                .toList();
        assertThat(names).as("付け替えメソッドが存在すること").isNotEmpty();
        return names;
    }

    @Test
    @DisplayName("付け替えSQLは customer_id しか SET しない（スナップショット列を書き換えない）")
    void repointOnlyTouchesCustomerId() {
        for (String method : repointMethodNames()) {
            String sql = sqlOf(CustomerMergeMapper.class, method);
            // 預かり証件だけ列名が attached_customer_id（紐付け先）。attached_at は CHECK ck_cid_intake_attached_pair の相方なので動かさない
            boolean intake = method.equals("repointCustomerIdDocumentIntake");
            // 伝票の「本次来た人」（V160）は列名が visitor_customer_id。名義の customer_id とは別の列を付け替える
            boolean visitor = method.equals("repointSlipVisitors");
            String idColumn = intake ? "attached_customer_id" : visitor ? "visitor_customer_id" : "customer_id";
            assertThat(sql).as(method + ": " + idColumn + " のみを SET すること")
                    .contains("SET " + idColumn + " = #{targetId}")
                    .contains("WHERE " + idColumn + " = #{sourceId}");
            if (intake) assertThat(sql).as("attached_at を SET しない").doesNotContain("attached_at");
            for (String column : SNAPSHOT_COLUMNS) {
                assertThat(sql).as(method + ": スナップショット列 " + column + " に触れないこと")
                        .doesNotContain(column);
            }
        }
    }

    @Test
    @DisplayName("付け替えSQLは複数列の SET を持たない（カンマ区切りの追加代入が無い）")
    void repointHasSingleAssignment() {
        for (String method : repointMethodNames()) {
            String sql = sqlOf(CustomerMergeMapper.class, method);
            String setClause = sql.substring(sql.indexOf("SET "), sql.indexOf(" WHERE "));
            assertThat(setClause).as(method + ": SET 句は単一代入であること").doesNotContain(",");
        }
    }

    @Test
    @DisplayName("recon が列挙した参照テーブルがすべて付け替え対象に入っている")
    void allReferencingTablesAreCovered() {
        String allSql = repointMethodNames().stream()
                .map(m -> sqlOf(CustomerMergeMapper.class, m))
                .reduce("", (a, b) -> a + " " + b);

        List<String> tables = List.of(
                "UPDATE slips", "UPDATE purchase_payables", "UPDATE purchase_payments",
                "UPDATE invoices", "UPDATE shipments", "UPDATE customer_events",
                "UPDATE customer_billing_rules", "UPDATE payments", "UPDATE collection_logs",
                // 連鎖統合（A→B→C）で A の旧名・旧車号が B に取り残されないように
                "UPDATE customer_former_identities",
                // V74 身分証写し。付け替えないと、名寄せした瞬間に本人確認の記録が
                // 「統合済みで検索に出ない側」へ取り残される
                "UPDATE customer_id_documents", "UPDATE customer_id_document_audit",
                // 重複客户工作台 W1（A 審 F3）: 預かり証件の紐付け先・社名点検の控え
                "UPDATE customer_id_document_intake", "UPDATE company_name_reviews",
                "UPDATE customer_id_scan_jobs",
                // V236〔仮番〕Excel の会社名 → 買主（裁定 307）。残すと統合済みの客へ売り伝票を探しに行く
                "UPDATE excel_buyer_aliases",
                // V80 来場車両。付け替えないと「この車はこの人」の学習と窓口の登録写真が
                // 統合元に取り残され、名寄せした翌日から同じ車が unknown に戻る
                "UPDATE vehicle_customer_links", "UPDATE customer_portraits",
                // V85 連絡先。付け替えないと、統合元の担当者と電話が「統合済みで開けない側」へ
                // 取り残され、生き残った会社の担当者一覧が空のまま黙って通る
                "UPDATE customer_contacts", "UPDATE customer_contact_audit",
                // V93/V94 カウンター。署名は残す側 —— 取り残すと「その取引の署名が無い」と同じ意味になる
                "UPDATE counter_sessions", "UPDATE counter_signatures",
                // V216 窓口の顔照合: 停止の申し出を取り残すと、断った人がまた照合される
                "UPDATE customer_face_opt_outs", "UPDATE customer_faces",
                // V223〔仮番〕引き留め（裁定 306）: 「いいえ」の答えを取り残すと統合先がまた候補に出る
                "UPDATE retention_watch_customers", "UPDATE retention_candidate_reviews",
                "UPDATE retention_contacts", "UPDATE competitor_quote_reports",
                "UPDATE retention_absence_episodes",
                // V228〔仮番〕価格のお知らせの同意（裁定 306 第③便）: 断りを取り残すと統合先にまた聞いてしまう
                "UPDATE price_notify_consents", "UPDATE price_notify_consent_events");
        // ⚠️ <b>表名の直後まで見る</b>（2026-09-16）。素の contains だと
        //    "UPDATE counter_signatures_DISABLED" が "UPDATE counter_signatures" を
        //    <b>部分文字列として満たしてしまい</b>、壊れた形が緑で通る
        //    （変異試験で実際に素通りした）。SET が続くことまで確かめる。
        assertThat(tables).allSatisfy(t ->
                assertThat(allSql).as("付け替え対象に含まれること: " + t).contains(t + " SET"));
    }

    @Test
    @DisplayName("主担当の衝突は『統合先を残して統合元を降ろす』で解く（V85）")
    void mergedPrimaryContactIsDemotedOnlyWhenTheTargetAlreadyHasOne() {
        // uk_customer_contacts_one_primary (customer_id) WHERE is_primary があるので、
        // 両方に主担当が居るまま付け替えると統合そのものが制約違反で落ちる。
        // 降ろすのは<b>統合先に既に主担当が居るときだけ</b> —— 無条件に降ろすと、
        // 統合先に主担当が居ない（空欄）ときまで主担当が消え、
        //「統合先の空いている欄は統合元から埋める」という既存の規律に反する。
        String demote = sqlOf(CustomerMergeMapper.class, "demoteMergedPrimaryContact");
        assertThat(demote)
                .contains("UPDATE customer_contacts SET is_primary = FALSE")
                .contains("WHERE customer_id = #{sourceId}")
                // 条件つきであること: 統合先に主担当が居るときだけ降ろす
                .contains("EXISTS")
                .contains("t.customer_id = #{targetId} AND t.is_primary");
        // 降ろす対象は統合元だけ。統合先の主担当は絶対に触らない
        assertThat(demote).doesNotContain("SET is_primary = FALSE WHERE customer_id = #{targetId}");

        // 本体の付け替えは素の 1 文（降ろす仕事を兼ねさせない）
        assertThat(sqlOf(CustomerMergeMapper.class, "repointCustomerContacts"))
                .isEqualTo("UPDATE customer_contacts SET customer_id = #{targetId} "
                        + "WHERE customer_id = #{sourceId}");
    }

    @Test
    @DisplayName("旧識別子は付け替えるが、統合ログ（customer_merges）は書き換えない")
    void formerIdentitiesAreRepointedButMergeLogIsNot() {
        String allSql = repointMethodNames().stream()
                .map(m -> sqlOf(CustomerMergeMapper.class, m))
                .reduce("", (a, b) -> a + " " + b);

        // 旧識別子は「現在どの顧客に属するか」なので統合先へ引き継ぐ
        assertThat(allSql).contains(
                "UPDATE customer_former_identities SET customer_id = #{targetId}");
        // 統合ログは「その時どちらへ統合したか」の記録。過去の事実なので動かさない
        assertThat(allSql).doesNotContain("UPDATE customer_merges");
    }

    @Test
    @DisplayName("前払残高は付け替えSQLの対象外（金銭なので足して消す = サービス層の責務）")
    void prepaidBalanceIsNotRepointed() {
        String allSql = repointMethodNames().stream()
                .map(m -> sqlOf(CustomerMergeMapper.class, m))
                .reduce("", (a, b) -> a + " " + b);
        assertThat(allSql).doesNotContain("customer_prepaid_balances");
    }

    @Test
    @DisplayName("未払い買掛金の件数は UNPAID/PARTIAL のみを数える")
    void openPayableCountScope() {
        String sql = sqlOf(CustomerMergeMapper.class, "countOpenPayables");
        assertThat(sql)
                .contains("COUNT(*)")
                .contains("status IN ('UNPAID', 'PARTIAL')");
    }

    // ================================================================
    // 統合済み顧客の除外
    // ================================================================

    @Test
    @DisplayName("顧客検索は統合済み顧客を除外する")
    void customerSearchExcludesMerged() {
        List<String> searches = List.of(
                "countByName", "searchByNamePaged", "filterIdsMatchingName",
                "findByExactPlateNo", "advancedSearch", "searchByRegionAndKeyword");
        for (String method : searches) {
            assertThat(sqlOf(CustomerMapper.class, method))
                    .as(method + ": 統合済み顧客を除外すること")
                    .contains("merged_into_customer_id IS NULL");
        }
    }

    @Test
    @DisplayName("OR 条件を持つ検索は除外条件が OR 群の外側にある（括弧漏れ防止）")
    void mergedExclusionIsOutsideOrGroup() {
        // 括弧を忘れると "A AND B OR C OR D" となり、除外条件が最初の OR 節にしか効かない。
        // 結果として統合済み顧客が pinyin や車号で引っかかって復活する。
        List<String> orSearches = List.of(
                "countByName", "searchByNamePaged", "searchByRegionAndKeyword");
        for (String method : orSearches) {
            String sql = sqlOf(CustomerMapper.class, method);
            assertThat(sql).as(method + ": 除外条件の直後に OR 群の開き括弧があること")
                    .containsPattern("merged_into_customer_id IS NULL AND [^)]*\\(");
            assertThat(countOf(sql, "(")).as(method + ": 括弧が閉じていること")
                    .isEqualTo(countOf(sql, ")"));
        }
    }

    @Test
    @DisplayName("旧名・旧車号検索は統合先が現役の場合だけ結果を返す")
    void formerIdentitySearchResolvesToLiveTarget() {
        for (String method : List.of("searchByKeyword", "searchByFormerIdentity")) {
            String sql = sqlOf(CustomerFormerIdentityMapper.class, method);
            assertThat(sql).as(method + ": 統合先が現役であること")
                    .contains("JOIN customers c ON c.id = fi.customer_id")
                    .contains("c.merged_into_customer_id IS NULL");
        }
    }

    @Test
    @DisplayName("統合の行ロックは FOR UPDATE で取る")
    void mergeLocksRows() {
        assertThat(sqlOf(CustomerMapper.class, "selectByIdForUpdate"))
                .contains("FOR UPDATE");
    }

    private static int countOf(String haystack, String needle) {
        int count = 0;
        for (int i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) {
            count++;
        }
        return count;
    }
}
