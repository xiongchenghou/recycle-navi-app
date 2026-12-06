package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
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
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * V77 で {@code customer_id_scan_jobs.customer_id} を NULL 可にしたことで、
 * <b>後端に 4 つの壊れ方が同時に生まれた</b>。移行だけを先に当てると全部本番で起きる。
 *
 * <p>4 つとも<b>例外も警告も出さずに間違う</b>形なので、ここで 1 つずつ固定する。
 * どれも「テストが通っているのに壊れている」を防ぐのが目的なので、
 * <b>直した実装を元に戻すと必ず赤くなる</b>ことを確認してある。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("V77: 顧客未定のスキャン作業（NULL 可にして壊れる 4 か所）")
class CustomerIdScanJobNullCustomerTest {

    @Mock private JdbcTemplate jdbc;
    @Mock private CustomerIdDocumentAuditService audit;
    @Mock private CustomerIdDocumentService documents;
    @Mock private CustomerIdDocumentIntakeService intake;

    private CustomerIdScanJobService service;

    private static final CurrentActor ACTOR =
            new CurrentActor(3L, "testop", "テスト係員", "OPERATOR", Set.of());

    @BeforeEach
    void setUp() {
        service = new CustomerIdScanJobService(jdbc, audit, documents, intake, 30, 180, true);
    }

    // ================================================================

    @Nested
    @DisplayName("① 派単で NULL が 0 に化けない")
    class TheClaim {

        /**
         * 🔴 JDBC の {@code getLong} は SQL の NULL を <b>0</b> で返す（例外も出ない）。
         * {@code ClaimedJob.customerId} が primitive の {@code long} だったころは
         * 型の上でもそれしか表せず、<b>「顧客 0 番」という実在しない相手の依頼</b>として
         * 事務所の代理へ届いていた。
         */
        @Test
        @DisplayName("customer_id が NULL の行は customerId=null で運ばれる（0 ではない）")
        @SuppressWarnings("unchecked")
        void aNullCustomerStaysNull() throws Exception {
            ArgumentCaptor<RowMapper<CustomerIdScanJobService.ClaimedJob>> mapper =
                    ArgumentCaptor.forClass(RowMapper.class);
            when(jdbc.query(contains("UPDATE customer_id_scan_jobs"), mapper.capture(),
                    anyString(), any(LocalDateTime.class), any(LocalDateTime.class)))
                    .thenReturn(List.of());
            heartbeatReady();

            service.poll("office-pc", "1.0.0", "READY", "EPSON");

            ResultSet rs = org.mockito.Mockito.mock(ResultSet.class);
            when(rs.getLong("id")).thenReturn(42L);
            // 実物の JDBC はこう振る舞う: getObject は null、getLong は 0
            when(rs.getObject("customer_id", Long.class)).thenReturn(null);
            when(rs.getLong("customer_id")).thenReturn(0L);
            when(rs.getString("plate_no")).thenReturn("横浜 300 あ 1234");
            when(rs.getString("side")).thenReturn("FRONT");
            when(rs.getBoolean("print_copy")).thenReturn(true);
            when(rs.getBoolean("store_image")).thenReturn(true);

            CustomerIdScanJobService.ClaimedJob job = mapper.getValue().mapRow(rs, 1);

            assertThat(job.customerId())
                    .as("getLong に戻すと 0 になる ——「顧客 0 番」として代理へ届く")
                    .isNull();
            assertThat(job.plateNo())
                    .as("顧客名がまだ無い便で、紙の見出しに使える唯一の手掛かり")
                    .isEqualTo("横浜 300 あ 1234");
        }

        /** 顧客未定の便で顧客名を引きに行くと、毎回 {@code customers WHERE id = 0} を撃って空振りする */
        @Test
        @DisplayName("顧客未定の便では顧客名を引きに行かない")
        @SuppressWarnings("unchecked")
        void noCustomerLookupForAnUnownedJob() {
            heartbeatReady();
            when(jdbc.query(contains("UPDATE customer_id_scan_jobs"), any(RowMapper.class),
                    anyString(), any(LocalDateTime.class), any(LocalDateTime.class)))
                    .thenReturn(List.of(new CustomerIdScanJobService.ClaimedJob(
                            42L, null, null, "横浜 300 あ 1234", "FRONT", true,
                            CustomerIdScanJobService.ScanJobMode.SCAN_AND_COPY)));

            service.poll("office-pc", "1.0.0", "READY", "EPSON");

            verify(jdbc, never()).queryForList(contains("SELECT name FROM customers"), anyLong());
        }
    }

    // ================================================================

    @Nested
    @DisplayName("②③ 完了の 2 本が NPE を投げない")
    class TheCompletionPaths {

        /**
         * 🔴 元の実装は {@code ((Number) job.get("customer_id")).longValue()}。
         * {@code (Number) null} は転型を素通りし、{@code longValue()} の瞬間に NPE で 500 —
         * <b>走査は成功しているのに画像が捨てられる</b>。
         */
        @Test
        @DisplayName("/result: 顧客未定なら預かりへ入れる（NPE で 500 にしない）")
        void resultRoutesToIntakeWhenTheCustomerIsUnknown() {
            jobRow(null, "CLAIMED", "横浜 300 あ 1234");
            when(intake.save(any(), any(), any(), any(), any(), any(), any(), any()))
                    .thenReturn(777L);

            CustomerIdScanJobService.CompletionResult result =
                    service.complete(42L, "image/jpeg", "AAAA");

            assertThat(result.intake()).as("預かりへ入ったことは応答で名乗る").isTrue();
            assertThat(result.documentId()).isEqualTo(777L);
            verify(intake).save(eq("横浜 300 あ 1234"), eq("FRONT"), eq("image/jpeg"), eq("AAAA"),
                    isNull(), eq(CustomerIdDocumentService.SOURCE_SCANNER), any(), eq(42L));
            verify(documents, never()).save(anyLong(), any(), any(), any(), any(), any(), any(), any());
        }

        @Test
        @DisplayName("/result: 顧客が決まっていれば今までどおり顧客側へ（預かりは 1 度も触らない）")
        void resultStillGoesToTheCustomerWhenKnown() {
            jobRow(7L, "CLAIMED", null);
            when(documents.save(anyLong(), any(), any(), any(), any(), any(), any(), any()))
                    .thenReturn(555L);

            CustomerIdScanJobService.CompletionResult result =
                    service.complete(42L, "image/jpeg", "AAAA");

            assertThat(result.intake()).isFalse();
            assertThat(result.documentId()).isEqualTo(555L);
            verify(intake, never()).save(any(), any(), any(), any(), any(), any(), any(), any());
        }

        /**
         * COPY_ONLY（紙だけ出す便）の唯一の完了報告。顧客未定でも紙は現に出ているので、
         * <b>作業は DONE で終える</b>。印を立てる相手がまだ居ないだけ。
         */
        @Test
        @DisplayName("/print-result: 顧客未定の紙だけ便でも NPE にならず、印は立てない")
        void printResultSurvivesAnUnknownCustomer() {
            jobRow(null, "CLAIMED", "横浜 300 あ 1234");

            assertThatCode(() -> service.printResult(42L, true, null)).doesNotThrowAnyException();

            verify(documents, never()).markPaperCopyOnly(anyLong(), any(), any());
        }
    }

    // ================================================================

    @Nested
    @DisplayName("⑤ 預かりの id が画面まで届く（紐付けの唯一の手掛かり）")
    class TheIntakeIdReachesTheScreen {

        /**
         * 🔴 <b>これが無いと「顧客が決まる前に受け付ける」が受け付けたきりになる。</b>
         *
         * <p>紐付けの端点 {@code POST /customers/{id}/id-document/attach} は
         * <b>預かり id</b> を要求するのに、画面がそれを知る経路がどこにも無かった ——
         * 依頼の姿（{@code ScanJobView}）に載っておらず、預かり一覧は顧客名を持たないので
         * 「いま撮ったのはどれか」を確定できない。第 2 便の中心機能が、
         * 最後の 1 ホップだけ繋がっていない状態だった。</p>
         */
        @Test
        @DisplayName("顧客未定の依頼は intakeId を返す（NULL は 0 に化けない）")
        @SuppressWarnings("unchecked")
        void anIntakeJobCarriesItsIntakeId() throws Exception {
            ArgumentCaptor<RowMapper<CustomerIdScanJobService.LoadedJob>> mapper =
                    ArgumentCaptor.forClass(RowMapper.class);
            when(jdbc.query(contains("FROM customer_id_scan_jobs j"), mapper.capture(), eq(42L)))
                    .thenReturn(List.of());

            assertThatCode(() -> service.get(null, 42L)).hasMessageContaining("依頼が見つかりません");

            ResultSet rs = org.mockito.Mockito.mock(ResultSet.class);
            when(rs.getLong("id")).thenReturn(42L);
            when(rs.getString("status")).thenReturn("DONE");
            when(rs.getString("side")).thenReturn("FRONT");
            when(rs.getBoolean("print_copy")).thenReturn(true);
            when(rs.getBoolean("store_image")).thenReturn(true);
            when(rs.getObject("intake_id")).thenReturn(55L);

            CustomerIdScanJobService.ScanJobView view = mapper.getValue().mapRow(rs, 1).view();

            assertThat(view.intakeId())
                    .as("預かり id が載っていないと、画面は紐付け先を指定できない")
                    .isEqualTo(55L);
        }

        @Test
        @DisplayName("顧客側の依頼では intakeId は null（0 でも空文字でもない）")
        @SuppressWarnings("unchecked")
        void aCustomerJobHasNoIntakeId() throws Exception {
            ArgumentCaptor<RowMapper<CustomerIdScanJobService.LoadedJob>> mapper =
                    ArgumentCaptor.forClass(RowMapper.class);
            when(jdbc.query(contains("FROM customer_id_scan_jobs j"), mapper.capture(),
                    eq(42L), eq(7L))).thenReturn(List.of());

            assertThatCode(() -> service.get(7L, 42L)).hasMessageContaining("依頼が見つかりません");

            ResultSet rs = org.mockito.Mockito.mock(ResultSet.class);
            when(rs.getLong("id")).thenReturn(42L);
            when(rs.getString("status")).thenReturn("DONE");
            when(rs.getString("side")).thenReturn("FRONT");
            when(rs.getBoolean("print_copy")).thenReturn(true);
            when(rs.getBoolean("store_image")).thenReturn(true);
            when(rs.getObject("intake_id")).thenReturn(null);

            assertThat(mapper.getValue().mapRow(rs, 1).view().intakeId()).isNull();
        }

        /**
         * ⚠️ 上の 2 つは替え玉の {@code ResultSet} を読むので、<b>SELECT 句に列が無くても通る</b>。
         * 実際には列を選び忘れると本番で {@code getObject("intake_id")} が投げ、
         * <b>依頼の照会そのものが 500 になる</b>（= 画面が永久に「読み取り中」）。
         * だから列の実在は文字列でも押さえる。
         */
        @Test
        @DisplayName("SELECT 句が intake_id を選んでいる（選び忘れると照会ごと 500）")
        @SuppressWarnings("unchecked")
        void theSelectListCarriesTheColumn() {
            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            when(jdbc.query(sql.capture(), any(RowMapper.class), eq(42L))).thenReturn(List.of());

            assertThatCode(() -> service.get(null, 42L)).hasMessageContaining("依頼が見つかりません");

            assertThat(sql.getValue()).contains("j.intake_id");
            // 陽性対照 —— 断言が空の文字列に当たっていないこと
            assertThat(sql.getValue()).contains("FROM customer_id_scan_jobs j");
        }
    }

    // ================================================================

    @Nested
    @DisplayName("④ 占用門が NULL の行を見落とさない")
    class TheOccupancyGate {

        /**
         * 🔴 SQL の三値論理: {@code NULL <> 5} は FALSE ではなく <b>NULL</b> なので WHERE に落とされる。
         * 素の不等号のままだと「顧客未定の走査が動いている最中に、別の客の依頼が通る」——
         * しかも<b>門は在るように見える</b>ので誰も気づけない。
         *
         * <p>⚠️ ここは文字列の断言。{@code jdbc} が替え玉なので三値論理そのものは走らない
         *（このリポジトリの SQL 口径ガードと同じ限界）。<b>実 PostgreSQL での確認は別途行う。</b></p>
         */
        @Test
        @DisplayName("顧客が決まっている依頼は NULL 安全な不等号で他人を数える")
        void aKnownCustomerUsesNullSafeInequality() {
            heartbeatReady();
            customerExists();
            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            when(jdbc.queryForList(sql.capture(), eq(Long.class), any(), any()))
                    .thenReturn(List.of());

            service.request(7L, null, "FRONT",
                    CustomerIdScanJobService.ScanJobMode.SCAN_AND_COPY, ACTOR);

            assertThat(sql.getAllValues())
                    .as("素の `customer_id <> ?` は NULL の行に絶対に当たらない")
                    .anySatisfy(q -> assertThat(q).contains("customer_id IS DISTINCT FROM ?"));
        }

        @Test
        @DisplayName("顧客未定の依頼は「顧客が決まっている依頼」だけを他人として数える")
        void anUnownedRequestOnlyCountsOwnedJobs() {
            heartbeatReady();
            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            when(jdbc.queryForList(sql.capture(), eq(Long.class), any()))
                    .thenReturn(List.of());

            service.request(null, "横浜 300 あ 1234", "FRONT",
                    CustomerIdScanJobService.ScanJobMode.SCAN_AND_COPY, ACTOR);

            assertThat(sql.getAllValues())
                    .anySatisfy(q -> assertThat(q).contains("customer_id IS NOT NULL"));
        }

        /**
         * 「押し直したら前のを取り消す」は {@code customer_id = ?} で書かれていた。
         * 顧客未定では 1 行も当たらない（{@code NULL = x} は NULL）ので、
         * <b>置き換えたつもりの古い依頼が生き残り、前の依頼の結果が返る</b>。
         */
        @Test
        @DisplayName("顧客未定の押し直しは、顧客未定の古い依頼を取り消す")
        void anUnownedRetakeCancelsThePreviousUnownedJob() {
            heartbeatReady();
            when(jdbc.queryForList(anyString(), eq(Long.class), any())).thenReturn(List.of());
            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);

            service.request(null, "横浜 300 あ 1234", "FRONT",
                    CustomerIdScanJobService.ScanJobMode.SCAN_AND_COPY, ACTOR);

            verify(jdbc).update(sql.capture(), any(Object[].class));
            assertThat(sql.getValue())
                    .as("`customer_id = ?` は NULL の行に当たらない")
                    .contains("customer_id IS NULL");
        }
    }

    // ================================================================

    @SuppressWarnings("unchecked")
    private void heartbeatReady() {
        when(jdbc.query(contains("FROM scanner_agent_heartbeat"), any(RowMapper.class)))
                .thenReturn(List.of(new CustomerIdScanJobService.Heartbeat(
                        "1.0.0", "READY", "EPSON PX-M791FT", LocalDateTime.now().minusSeconds(2))));
    }

    /** 顧客 7 番は実在する（顧客が決まっている経路の前提） */
    private void customerExists() {
        when(jdbc.queryForList(contains("SELECT name FROM customers"), eq(7L)))
                .thenReturn(List.of(Map.of("name", "テスト商店")));
    }

    private void jobRow(Long customerId, String status, String plateNo) {
        Map<String, Object> row = new HashMap<>();
        row.put("id", 42L);
        row.put("customer_id", customerId);
        row.put("plate_no", plateNo);
        row.put("intake_id", null);
        row.put("side", "FRONT");
        row.put("status", status);
        row.put("print_copy", true);
        row.put("store_image", true);
        row.put("document_id", null);
        row.put("requested_by_operator_id", 3L);
        row.put("requested_by_login_code", "testop");
        row.put("requested_by_name", "テスト係員");
        when(jdbc.queryForList(contains("FROM customer_id_scan_jobs WHERE id = ?"), eq(42L)))
                .thenReturn(List.of(row));
    }
}
