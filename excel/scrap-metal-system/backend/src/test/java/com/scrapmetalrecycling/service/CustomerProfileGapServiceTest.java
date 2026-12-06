package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.sql.ResultSet;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 「顧客資料 未完成」の待办一覧。
 *
 * <p>🔴 <b>ここで守りたいのは「ゼロに到達できること」</b>。
 * 人が確認しても減らない数を出すと、大王がいちばん嫌う「鳴りっぱなしの警報」になり、
 * 慣れた瞬間に本当に判断が要る 1 件が埋もれる。</p>
 *
 * <p>⚠️ {@code jdbc} は替え玉なので SQL そのものは走らない（このリポジトリの
 * SQL 口径ガードと同じ限界）。だから<b>文字列の断言</b>で口径を固定し、
 * 陽性対照を必ず添える。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("顧客資料 未完成の待办一覧")
class CustomerProfileGapServiceTest {

    @Mock private JdbcTemplate jdbc;

    private CustomerProfileGapService service;

    @BeforeEach
    void setUp() {
        service = new CustomerProfileGapService(jdbc);
        when(jdbc.queryForObject(anyString(), eq(Integer.class))).thenReturn(0);
        when(jdbc.queryForObject(anyString(), eq(LocalDateTime.class))).thenReturn(null);
        when(jdbc.query(anyString(), any(RowMapper.class))).thenReturn(List.of());
    }

    /** 実際に走った SELECT を全部集める */
    private List<String> executedSql() {
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc, atLeastOnce()).queryForObject(sql.capture(), any(Class.class));
        ArgumentCaptor<String> listSql = ArgumentCaptor.forClass(String.class);
        verify(jdbc, atLeastOnce()).query(listSql.capture(), any(RowMapper.class));
        List<String> all = new java.util.ArrayList<>(sql.getAllValues());
        all.addAll(listSql.getAllValues());
        return all;
    }

    @Nested
    @DisplayName("🔴 ゼロに到達できる数だけを警報にする")
    class TheCountMustBeReachable {

        /**
         * 🔴 {@code PENDING} は「まだ読んでいる」、{@code FAILED}/{@code SKIPPED} は
         * <b>確認する中身が無い</b>。混ぜると人が何をしても減らない。
         */
        @Test
        @DisplayName("数えるのは DONE かつ未確認だけ")
        void onlyDoneAndUnreviewedIsCounted() {
            service.list(null);

            List<String> sql = executedSql();
            assertThat(sql)
                    .as("未確認を数える SQL が DONE の条件を持っている")
                    .anySatisfy(q -> assertThat(q)
                            .contains("d.ocr_status = 'DONE'")
                            .contains("d.ocr_reviewed_at IS NULL"));
            // 陽性対照 —— 断言が空の集合に当たっていない
            assertThat(sql).anySatisfy(q -> assertThat(q).contains("customer_id_documents"));
            // 🔴 守りたいのは「FAILED という語を書かないこと」ではなく
            //    **同じ数に混ぜないこと**（FAILED は別区分として在ってよい・2026-09-05）。
            //    人がやる作業が違う（見比べて確認 vs 撮り直す）ので、混ざると
            //    「確認」を押しても減らない数になる。
            assertThat(sql)
                    .as("ひとつの問い合わせが DONE と FAILED を同時に見ていない")
                    .allSatisfy(q -> assertThat(q.contains("'DONE'") && q.contains("'FAILED'"))
                            .isFalse());
            // SKIPPED は「確認する中身が無い」ままなのでどこにも出さない
            assertThat(sql).allSatisfy(q -> assertThat(q).doesNotContain("'SKIPPED'"));
            assertThat(sql).allSatisfy(q -> assertThat(q).doesNotContain("'PENDING'"));
        }

        /**
         * 🔴 <b>住所が空を警報に混ぜない。</b>旧顧客 9,300 人は「紙のみ済」で住所を
         * 持たない（§2.11 が明記）ので、混ぜた瞬間に<b>永久にゼロにならない</b>。
         */
        @Test
        @DisplayName("住所が空は別の数（警報の数には入らない）")
        void addressMissingIsCountedSeparately() {
            when(jdbc.queryForObject(contains("customer_id_documents"), eq(Integer.class)))
                    .thenReturn(2);
            when(jdbc.queryForObject(contains("FROM customers"), eq(Integer.class)))
                    .thenReturn(9300);

            CustomerProfileGapService.GapView view = service.list(null);

            assertThat(view.unreviewedCount()).isEqualTo(2);
            assertThat(view.addressMissingCount()).isEqualTo(9300);
        }

        /**
         * ⚠️ 数えるのは<b>顧客</b>であって写しの枚数ではない。表と裏が両方未確認でも
         * 人がやることは 1 人ぶんなので、枚数で数えると
         * 「片付けても半分しか減らない」に見える。
         */
        @Test
        @DisplayName("数えるのは人（顧客本人・法人なら司機ごと）であって写しの枚数ではない")
        void countsCustomersNotDocuments() {
            service.list(null);

            // 実 PG での振る舞いは CustomerProfileGapSidesIntegrationTest#eachDriverOfACompanyIsItsOwnRowAndReviewingOneLeavesTheOther
            assertThat(executedSql())
                    .anySatisfy(q -> assertThat(q).contains("COUNT(DISTINCT (d.customer_id, COALESCE(d.contact_id, 0)))"));
        }
    }

    @Nested
    @DisplayName("並びと除外")
    class OrderAndExclusion {

        /**
         * §5.3 の裁定:「並びは<b>最後の取引が新しい順</b>」——
         * 次に来そうな客が上に来る＝直したことが次回すぐ効く。
         */
        @Test
        @DisplayName("最後の取引が新しい順（来ていない客は最後）")
        void newestTradersFirst() {
            service.list(null);

            assertThat(executedSql())
                    .filteredOn(q -> q.contains("ORDER BY"))
                    .isNotEmpty()
                    .allSatisfy(q -> assertThat(q).contains("last_transaction_at DESC NULLS LAST"));
        }

        /**
         * 🔴 統合で消えた側を待办に並べても、開いた先には誰も居ない。
         * （このリポジトリは統合済みの行が別の場所で悪さをした前科がある）
         */
        @Test
        @DisplayName("統合された顧客は出さない・数えない")
        void mergedCustomersAreExcluded() {
            service.list(null);

            assertThat(executedSql())
                    .allSatisfy(q -> assertThat(q).contains("merged_into_customer_id IS NULL"));
        }
    }

    @Nested
    @DisplayName("区分で絞れる（§2.5「1 つの一覧に統合」）")
    class Filtering {

        @Test
        @DisplayName("証明書だけに絞ると、住所の一覧は引かない")
        void filteringToIdDocumentsSkipsTheAddressQuery() {
            service.list(CustomerProfileGapService.Kind.ID_DOCUMENT_UNREVIEWED);

            ArgumentCaptor<String> listSql = ArgumentCaptor.forClass(String.class);
            verify(jdbc, atLeastOnce()).query(listSql.capture(), any(RowMapper.class));
            assertThat(listSql.getAllValues())
                    .as("一覧は 1 本だけ（証明書のほう）")
                    .hasSize(1)
                    .allSatisfy(q -> assertThat(q).contains("customer_id_documents"));
        }

        @Test
        @DisplayName("絞らなければ 3 区分とも引く")
        void noFilterFetchesAll() {
            service.list(null);

            ArgumentCaptor<String> listSql = ArgumentCaptor.forClass(String.class);
            verify(jdbc, atLeastOnce()).query(listSql.capture(), any(RowMapper.class));
            assertThat(listSql.getAllValues()).hasSize(3);
        }

        @Test
        @DisplayName("失敗だけに絞れる")
        void filteringToFailed() {
            service.list(CustomerProfileGapService.Kind.ID_DOCUMENT_FAILED);

            ArgumentCaptor<String> listSql = ArgumentCaptor.forClass(String.class);
            verify(jdbc, atLeastOnce()).query(listSql.capture(), any(RowMapper.class));
            assertThat(listSql.getAllValues())
                    .hasSize(1)
                    .allSatisfy(q -> assertThat(q).contains("'FAILED'"));
        }

        /**
         * ⚠️ 数は<b>絞っても変わらない</b>。絞り込みは見え方の話で、
         * 「あと何件残っているか」は常に全体を指す。
         */
        @Test
        @DisplayName("絞っても件数は全体のまま")
        void countsIgnoreTheFilter() {
            when(jdbc.queryForObject(contains("customer_id_documents"), eq(Integer.class)))
                    .thenReturn(3);
            when(jdbc.queryForObject(contains("FROM customers"), eq(Integer.class)))
                    .thenReturn(7);

            CustomerProfileGapService.GapView view =
                    service.list(CustomerProfileGapService.Kind.ID_DOCUMENT_UNREVIEWED);

            assertThat(view.unreviewedCount()).isEqualTo(3);
            assertThat(view.addressMissingCount()).isEqualTo(7);
        }
    }

    @Nested
    @DisplayName("画面が確認の面を開ける材料を返す")
    class TheItemCarriesWhatTheScreenNeeds {

        /**
         * 🔴 <b>面を「表」に固定できない。</b>裏だけ未確認のとき表（確認済み）を
         * 開くと面が空で終わり、琥珀の小札が永久に降りない。
         * だから一覧の側で<b>どちらの面が待っているか</b>を返す。
         */
        @Test
        @DisplayName("未確認の面を返す（表が先・裏だけなら裏）")
        @SuppressWarnings("unchecked")
        void theUnreviewedSideIsReturned() throws Exception {
            ArgumentCaptor<RowMapper<CustomerProfileGapService.GapItem>> mapper =
                    ArgumentCaptor.forClass(RowMapper.class);
            service.list(CustomerProfileGapService.Kind.ID_DOCUMENT_UNREVIEWED);
            verify(jdbc, atLeastOnce()).query(anyString(), mapper.capture());

            ResultSet rs = org.mockito.Mockito.mock(ResultSet.class);
            when(rs.getLong("id")).thenReturn(7L);
            when(rs.getString("name")).thenReturn("架空 太郎");
            when(rs.getString("plate_no")).thenReturn("1234");
            when(rs.getInt("side_rank")).thenReturn(1);

            CustomerProfileGapService.GapItem item = mapper.getValue().mapRow(rs, 1);

            assertThat(item.side()).isEqualTo("BACK");
            assertThat(item.kind())
                    .isEqualTo(CustomerProfileGapService.Kind.ID_DOCUMENT_UNREVIEWED);
            assertThat(item.customerName()).isEqualTo("架空 太郎");
        }

        /**
         * 失敗の行は<b>その面をそのまま</b>運ぶ（撮り直す面が分かる）。
         *
         * <p>⚠️ 断言は <b>BACK</b> で行う —— 既定値と同じ {@code FRONT} で断言すると、
         * 「読んだ値」と「書いた値」を区別できない（1.1 の複核 2026-09-05 で
         * 前端の同型が反証不能だった）。</p>
         */
        @Test
        @DisplayName("失敗の行はその面をそのまま運ぶ")
        @SuppressWarnings("unchecked")
        void failedItemCarriesKindAndSide() throws Exception {
            ArgumentCaptor<RowMapper<CustomerProfileGapService.GapItem>> mapper =
                    ArgumentCaptor.forClass(RowMapper.class);
            service.list(CustomerProfileGapService.Kind.ID_DOCUMENT_FAILED);
            verify(jdbc, atLeastOnce()).query(anyString(), mapper.capture());

            ResultSet rs = org.mockito.Mockito.mock(ResultSet.class);
            when(rs.getString("side")).thenReturn("BACK");

            CustomerProfileGapService.GapItem item = mapper.getValue().mapRow(rs, 1);
            assertThat(item.kind()).isEqualTo(CustomerProfileGapService.Kind.ID_DOCUMENT_FAILED);
            assertThat(item.side()).isEqualTo("BACK");
        }

        @Test
        @DisplayName("表が未確認なら表を返す")
        @SuppressWarnings("unchecked")
        void frontWins() throws Exception {
            ArgumentCaptor<RowMapper<CustomerProfileGapService.GapItem>> mapper =
                    ArgumentCaptor.forClass(RowMapper.class);
            service.list(CustomerProfileGapService.Kind.ID_DOCUMENT_UNREVIEWED);
            verify(jdbc, atLeastOnce()).query(anyString(), mapper.capture());

            ResultSet rs = org.mockito.Mockito.mock(ResultSet.class);
            when(rs.getInt("side_rank")).thenReturn(0);

            assertThat(mapper.getValue().mapRow(rs, 1).side()).isEqualTo("FRONT");
        }
    }

    @Nested
    @DisplayName("🔴 読み取り失敗は別の区分（人がやる作業が違う）")
    class FailedIsItsOwnKind {

        /**
         * 本番の写し 3 枚のうち 2 枚が FAILED（2026-09-05 実測）なのに、
         * <b>それを人に伝える経路がどこにも無かった</b> —— 例外もログも警告も出ず、
         * その顧客の資料が永久に不完全なまま誰にも気づかれない。
         */
        @Test
        @DisplayName("失敗した顧客数を別に数える")
        void failedIsCountedSeparately() {
            when(jdbc.queryForObject(contains("'DONE'"), eq(Integer.class))).thenReturn(1);
            when(jdbc.queryForObject(contains("'FAILED'"), eq(Integer.class))).thenReturn(2);

            CustomerProfileGapService.GapView view = service.list(null);

            assertThat(view.unreviewedCount()).isEqualTo(1);
            assertThat(view.failedCount()).isEqualTo(2);
        }

        /**
         * 🔴 <b>護りには出口が要る。</b>撮り直さずに手で入力して片付けた人が
         * 「確認済みにする」を押せば消えること —— これが無いと、この区分こそが
         * 「ゼロに到達できない数」になり、避けようとした鳴りっぱなしの警報に戻る。
         *
         * <p>既存の {@code POST /{side}/ocr/review} は {@code DONE} を要求せず
         * <b>写しが在ることだけ</b>を見るので、失敗した写しにもそのまま押せる。</p>
         */
        /**
         * 🔴 <b>顧客単位に畳まない。</b>「対応済みにする」は片面ずつ印を付けるのに
         * 数は顧客を数えるので、畳むと<b>両面とも失敗している客</b>で 1 回目が
         * 「成功したのに何も変わらない」になる ——「押しても減らない」そのもの。
         * 面ごとに出せば<b>押すたび必ず 1 行消える</b>（1.1 の複核 2026-09-05）。
         */
        @Test
        @DisplayName("失敗の一覧は面ごとに出す（顧客単位に畳まない）")
        void failedListIsPerSideNotPerCustomer() {
            service.list(CustomerProfileGapService.Kind.ID_DOCUMENT_FAILED);

            ArgumentCaptor<String> listSql = ArgumentCaptor.forClass(String.class);
            verify(jdbc, atLeastOnce()).query(listSql.capture(), any(RowMapper.class));
            assertThat(listSql.getAllValues())
                    .hasSize(1)
                    .allSatisfy(q -> {
                        assertThat(q).as("面をそのまま選ぶ").contains("d.side AS side");
                        assertThat(q).as("顧客単位に畳まない").doesNotContain("GROUP BY");
                    });
        }

        @Test
        @DisplayName("失敗の数にも出口がある（確認済みで消える）")
        void failedCanReachZero() {
            service.list(null);

            assertThat(executedSql())
                    .filteredOn(q -> q.contains("'FAILED'"))
                    .as("失敗を引く問い合わせが在る（陽性対照）")
                    .isNotEmpty()
                    .allSatisfy(q -> assertThat(q)
                            .as("確認済みの印で消えること")
                            .contains("d.ocr_reviewed_at IS NULL"));
        }
    }

    @Nested
    @DisplayName("🔴 住所は「最近取引した」で絞る。ただし全体を消さない")
    class TheAddressWindow {

        /**
         * 大王の裁定 2026-09-05（B 案）。全体 9,257 人を出すと<b>動かない数</b>になり、
         * 隣の「本当にゼロにできる数」まで一緒に無視される。
         *
         * <p>⚠️ 実測では {@code last_transaction_at} が NULL の顧客が 9,060 人居り、
         * <b>9,257 → 197 の主因は日数ではなく NULL が落ちること</b>。
         * それでも日数を持つのは、履歴が溜まった後に効かせるため。</p>
         */
        @Test
        @DisplayName("住所の一覧と数は窓で絞る")
        void addressIsWindowed() {
            service.list(null);

            assertThat(executedSql())
                    .filteredOn(q -> q.contains("address IS NULL") && q.contains("INTERVAL"))
                    .as("窓つきの問い合わせが在る（数と一覧の 2 本）")
                    .hasSize(2)
                    .allSatisfy(q -> assertThat(q).contains(
                            CustomerProfileGapService.RECENT_TRANSACTION_WINDOW_DAYS + " days'"));
        }

        /**
         * 🔴 <b>窓の外を消さない。</b>消すと「見えない＝無い」に化けて、
         * 帳簿要件（両特例が要求する相手の住所）の欠落が画面から蒸発する ——
         * それは鳴りっぱなしより悪い。画面は差を「ほかに N 人」として小さく出す。
         */
        @Test
        @DisplayName("全体の人数は窓で絞らずに必ず返す")
        void theTotalSurvivesTheWindow() {
            when(jdbc.queryForObject(contains("FROM customers"), eq(Integer.class)))
                    .thenReturn(9257);
            // より特定的な指定を後に置く（Mockito は最後に一致したものを使う）
            when(jdbc.queryForObject(contains("INTERVAL"), eq(Integer.class))).thenReturn(197);

            CustomerProfileGapService.GapView view = service.list(null);

            assertThat(view.addressMissingCount()).as("画面に出る数（窓の中）").isEqualTo(197);
            assertThat(view.addressMissingTotal()).as("全体（窓の外も含む）").isEqualTo(9257);

            assertThat(executedSql())
                    .filteredOn(q -> q.contains("address IS NULL") && !q.contains("INTERVAL"))
                    .as("窓を持たない全体の数え上げが在る")
                    .isNotEmpty();
        }
    }
}
