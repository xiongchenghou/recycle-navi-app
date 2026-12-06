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

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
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
 * スキャン依頼の一生（V74）。派単・取り消し・失効・遅れて届いた結果。
 *
 * <h2>ここで固定している判断</h2>
 * <ul>
 *   <li><b>READY のエージェントにしか派単しない</b> —— BUSY/ERROR に渡すと
 *       依頼は「引き取られたのに何も起きない」状態で 3 分待たされる</li>
 *   <li><b>依頼を出す時点でエージェントが応答していなければ 409</b>。
 *       黙って作ると、現場は 3 分待ってから手動アップロードへ回ることになる</li>
 *   <li><b>失効した依頼の結果は受け取る（200 + late）</b>。実際に紙は読み取れているので、
 *       捨てると仕事が消える。取り消された依頼だけ 410 で拒む</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("スキャン依頼サービス（V74）")
class CustomerIdScanJobServiceTest {

    @Mock private JdbcTemplate jdbc;
    @Mock private CustomerIdDocumentAuditService audit;
    @Mock private CustomerIdDocumentService documents;
    /** V77: 顧客未定の便の行き先。顧客が決まっている便では 1 度も呼ばれないことを断言する用 */
    @Mock private CustomerIdDocumentIntakeService intake;

    private CustomerIdScanJobService service;

    /** 依頼の既定（今までの「スキャン＋コピー」）。V76 以降は呼び出し側が必ず 1 つ選ぶ */
    private static final CustomerIdScanJobService.ScanJobMode MODE_SCAN_AND_COPY =
            CustomerIdScanJobService.ScanJobMode.SCAN_AND_COPY;

    private static final CurrentActor ACTOR =
            new CurrentActor(3L, "testop", "テスト係員", "OPERATOR", Set.of());

    @BeforeEach
    void setUp() {
        service = new CustomerIdScanJobService(jdbc, audit, documents, intake, 30, 180, true);
    }

    @Nested
    class RemoteConfigurationGate {
        @Test
        void legacyAgentWorksOnlyWhileTheCompanyConfigurationIsStillVersionOne() {
            assertThat(CustomerIdScanJobService.configurationReady(false, null, null, 1L)).isTrue();
            assertThat(CustomerIdScanJobService.configurationReady(false, null, null, 2L)).isFalse();
        }

        @Test
        void capableAgentMustReportTheExactVersionWithoutAnError() {
            assertThat(CustomerIdScanJobService.configurationReady(true, 4L, null, 4L)).isTrue();
            assertThat(CustomerIdScanJobService.configurationReady(true, 3L, null, 4L)).isFalse();
            assertThat(CustomerIdScanJobService.configurationReady(true, 4L,
                    "CONFIG_APPLY_FAILED", 4L)).isFalse();
        }
    }

    @SuppressWarnings("unchecked")
    private void heartbeat(String status, int secondsAgo) {
        when(jdbc.query(contains("FROM scanner_agent_heartbeat"), any(RowMapper.class)))
                .thenReturn(List.of(new CustomerIdScanJobService.Heartbeat(
                        "1.0.0", status, "EPSON PX-M791FT",
                        LocalDateTime.now().minusSeconds(secondsAgo))));
    }

    @Nested
    @DisplayName("依頼を出す")
    class Requesting {

        @BeforeEach
        void customerExists() {
            when(jdbc.queryForList(contains("SELECT name FROM customers"), eq(7L)))
                    .thenReturn(List.of(Map.of("name", "テスト商店")));
            when(jdbc.queryForObject(contains("INSERT INTO customer_id_scan_jobs"),
                    eq(Long.class), any(Object[].class))).thenReturn(42L);
        }

        @Test
        @DisplayName("READY なら受け付け、前の未完了依頼を先に取り消す")
        void newRequestCancelsThePreviousOne() {
            heartbeat("READY", 2);

            long jobId = service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR);

            assertThat(jobId).isEqualTo(42L);
            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(), any(), eq(7L));
            assertThat(sql.getValue())
                    .as("同じ顧客の古い依頼が残っていると、どちらの結果が来たか分からなくなる")
                    .contains("status = 'CANCELLED'")
                    .contains("status IN ('REQUESTED', 'CLAIMED', 'SCANNING')");
        }

        /* ═══ 別の客の読み取りが動いている間（多観点レビュー critical #3） ═══ */

        /**
         * 🔴 複合機は 1 台・原稿台は 1 枚。動作中に 2 件目を作ると、その依頼は待たされ、
         * 前の走査が終わった数秒後に<b>無人で</b>走る —— そのとき台に載っているのは
         * <b>前の客の免許証</b>。A の証件が B の写しとして保管される。
         */
        @SuppressWarnings("unchecked")
        private void anotherCustomerIsScanning() {
            // V77: 素の `customer_id <> ?` は NULL の行に当たらないので `IS DISTINCT FROM` へ変えた
            when(jdbc.queryForList(contains("IS DISTINCT FROM"), eq(Long.class), any(), any()))
                    .thenReturn(List.of(99L));
        }

        @Test
        @DisplayName("別の客の読み取りが動いていれば 409。依頼を作らない")
        void anotherCustomersScanBlocksTheRequest() {
            heartbeat("READY", 2);
            anotherCustomerIsScanning();

            assertThatThrownBy(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .hasMessageContaining("別のお客様");

            verify(jdbc, never()).queryForObject(contains("INSERT INTO customer_id_scan_jobs"),
                    eq(Long.class), any(Object[].class));
        }

        /* ═══ 門は「機器が握っているか」で見る（2026-09-04） ═══ */

        /**
         * 🔴 依頼の状態だけでは足りなかった。代理が原稿台を物理的に握っている時間は
         * ACTIVE な状態より長い —— ①上げ終わって DONE でも最大 25 秒<b>紙を刷っている</b>
         * ②「中止」で CANCELLED でも<b>走査は続いている</b> ③EXPIRED でも
         * <b>アップロードは粘っている</b>。どの窓も以前は 409 が出ず、通った依頼は
         * 代理が空いた数秒後に<b>誰も見ていない間に</b>走って、台に残った前の客の証件を
         * 保管していた。代理は run() の間ずっと BUSY を送っているので、1 条件で 3 つ塞がる。
         */
        @Test
        @DisplayName("複合機が動いている間は 409（DONE で印刷中・中止直後・失効後の窓が全部これ）")
        void busyScannerBlocksEvenWhenNoJobRowIsActive() {
            heartbeat("BUSY", 2);

            assertThatThrownBy(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .hasMessageContaining("複合機がいま動いています");

            verify(jdbc, never()).queryForObject(contains("INSERT INTO customer_id_scan_jobs"),
                    eq(Long.class), any(Object[].class));
        }

        @Test
        @DisplayName("同じ客でも断る — 危ないのは台の中身であって客が誰かではない")
        void busyScannerBlocksTheSameCustomerToo() {
            heartbeat("BUSY", 2);
            // 「撮り直し」に見える操作でも、機器が動いている最中は中止経由の事故と同じ形になる
            assertThatThrownBy(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        }

        @Test
        @DisplayName("⚠️ 409 の文面が「取り消してからやり直せ」と案内しないこと")
        void theRefusalMustNotTeachTheCancelWorkaround() {
            heartbeat("BUSY", 2);

            assertThatThrownBy(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .satisfies(e -> assertThat(e.getMessage())
                            .as("旧文面はこの抜け道を操作員へ教えていた（取消は代理に届かない）")
                            .doesNotContain("取り消"));

            heartbeat("READY", 2);
            anotherCustomerIsScanning();
            assertThatThrownBy(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .satisfies(e -> assertThat(e.getMessage()).doesNotContain("取り消"));
        }

        @Test
        @DisplayName("READY なら通る（BUSY だけを見て ERROR と混ぜない）")
        void readyScannerStillPasses() {
            heartbeat("READY", 2);
            assertThat(service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR)).isEqualTo(42L);
        }

        @Test
        @DisplayName("同じ客の撮り直しは、機器が空いていれば通る")
        void theSameCustomerCanStillRetake() {
            heartbeat("READY", 2);
            // 「他の客」の問い合わせは空（自分の依頼は customer_id <> ? に当たらない）

            long jobId = service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR);

            assertThat(jobId).isEqualTo(42L);
        }

        @Test
        @DisplayName("期限切れの依頼は締め出しに数えない（護りが業務を止めない）")
        void expiredJobsDoNotBlockAnybody() {
            heartbeat("READY", 2);

            service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR);

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).queryForList(sql.capture(), eq(Long.class), any(), any());
            assertThat(sql.getValue())
                    .as("引き取られないまま残った依頼が、掃除まで全員を締め出してはいけない")
                    .contains("expires_at > ?");
        }

        @Test
        @DisplayName("ハートビートが 30 秒より古ければ 409（理由つき）")
        void staleHeartbeatIsConflict() {
            heartbeat("READY", 120);

            assertThatThrownBy(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .hasMessageContaining("応答");
        }

        @Test
        @DisplayName("エージェントの記録がまだ無くても 409（黙って 3 分待たせない）")
        void missingHeartbeatIsConflict() {
            when(jdbc.query(contains("FROM scanner_agent_heartbeat"), any(RowMapper.class)))
                    .thenReturn(List.of());

            assertThatThrownBy(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        }

        @Test
        @DisplayName("スキャナが ERROR なら 409")
        void scannerErrorIsConflict() {
            heartbeat("ERROR", 2);

            assertThatThrownBy(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        }

        @Test
        @DisplayName("依頼そのものを監査に残す（SCAN）")
        void requestIsAudited() {
            heartbeat("READY", 2);
            service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR);
            verify(audit).record(eq(7L), any(), eq("FRONT"), eq("SCAN"), eq(ACTOR), anyString());
        }
    }

    @Nested
    @DisplayName("エージェントの引き取り")
    class Claiming {

        @Test
        @DisplayName("READY のときだけ派単する")
        @SuppressWarnings("unchecked")
        void onlyReadyAgentsGetWork() {
            when(jdbc.query(contains("UPDATE customer_id_scan_jobs"), any(RowMapper.class),
                    anyString(), any(LocalDateTime.class), any(LocalDateTime.class)))
                    .thenReturn(List.of(new CustomerIdScanJobService.ClaimedJob(
                            42L, 7L, "テスト商店", null, "FRONT", true, MODE_SCAN_AND_COPY)));

            assertThat(service.poll("office-pc", "1.0.0", "READY", "EPSON")).isPresent();
        }

        @Test
        @DisplayName("BUSY / ERROR には派単しない（引き取られたのに何も起きない状態を作らない）")
        void busyOrErroredAgentsGetNothing() {
            assertThat(service.poll("office-pc", "1.0.0", "BUSY", "EPSON")).isEmpty();
            assertThat(service.poll("office-pc", "1.0.0", "ERROR", "EPSON")).isEmpty();
            verify(jdbc, never()).query(contains("UPDATE customer_id_scan_jobs"),
                    any(RowMapper.class), anyString(), any(LocalDateTime.class),
                    any(LocalDateTime.class));
        }

        @Test
        @DisplayName("status を寄越さないポーリングは ERROR 扱い — 「online なのに永久に派単されない」を作らない")
        void aMissingScannerStatusIsTreatedAsError() {
            service.poll("office-pc", "1.0.0", null, "EPSON");

            ArgumentCaptor<String> args = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(contains("INSERT INTO scanner_agent_heartbeat"),
                    args.capture(), args.capture(), args.capture(), args.capture(),
                    eq(false), isNull(), isNull(),
                    any(LocalDateTime.class), any(LocalDateTime.class));
            assertThat(args.getAllValues().get(2))
                    .as("NULL で記録すると /status は online:true と答え、requireAgentReady も通るのに、"
                            + "poll は永久に派単しない —— 画面は「使える」と言い、依頼は TTL まで宙吊り")
                    .isEqualTo("ERROR");
            verify(jdbc, never()).query(contains("UPDATE customer_id_scan_jobs"),
                    any(RowMapper.class), anyString(), any(LocalDateTime.class),
                    any(LocalDateTime.class));
        }

        @Test
        @DisplayName("引き取りは 1 文の UPDATE ... FOR UPDATE SKIP LOCKED（2 台居ても同じ依頼を掴まない）")
        @SuppressWarnings("unchecked")
        void claimIsAtomic() {
            when(jdbc.query(contains("UPDATE customer_id_scan_jobs"), any(RowMapper.class),
                    anyString(), any(LocalDateTime.class), any(LocalDateTime.class)))
                    .thenReturn(List.of());

            service.poll("office-pc", "1.0.0", "READY", "EPSON");

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).query(sql.capture(), any(RowMapper.class), anyString(),
                    any(LocalDateTime.class), any(LocalDateTime.class));
            assertThat(sql.getValue())
                    .contains("FOR UPDATE SKIP LOCKED")
                    .contains("RETURNING");
        }

        @Test
        @DisplayName("ポーリングのたびに生存痕跡を上書きする")
        void pollUpdatesTheHeartbeat() {
            service.poll("office-pc", "1.0.0", "BUSY", "EPSON");
            verify(jdbc).update(contains("INSERT INTO scanner_agent_heartbeat"),
                    any(), any(), any(), any(), any(), any(), any(), any(), any());
        }
    }

    /** 依頼 1 件を読める状態にする（requireJob の桩） */
    private void jobWithStatus(String status, Long documentId) {
        jobWithStatus(status, documentId, true);
    }

    /** 依頼 1 件。{@code storeImage=false} は「紙だけ出す便」（V76 の COPY_ONLY） */
    private void jobWithStatus(String status, Long documentId, boolean storeImage) {
        Map<String, Object> row = new HashMap<>();
        row.put("id", 42L);
        row.put("customer_id", 7L);
        row.put("side", "FRONT");
        row.put("status", status);
        row.put("print_copy", true);
        row.put("store_image", storeImage);
        row.put("document_id", documentId);
        row.put("requested_by_operator_id", 3L);
        row.put("requested_by_login_code", "testop");
        row.put("requested_by_name", "テスト係員");
        when(jdbc.queryForList(contains("FROM customer_id_scan_jobs WHERE id = ?"), eq(42L)))
                .thenReturn(List.of(row));
    }

    private void noSuchJob() {
        when(jdbc.queryForList(contains("FROM customer_id_scan_jobs WHERE id = ?"), eq(42L)))
                .thenReturn(List.of());
    }

    @Nested
    @DisplayName("結果の受け取り")
    class Completing {

        private void jobWithStatus(String status) {
            CustomerIdScanJobServiceTest.this.jobWithStatus(status, null);
        }

        @Test
        @DisplayName("失効した依頼の結果でも受け取る（紙は実際に読めているので捨てない）")
        void expiredJobsStillAcceptTheResult() {
            jobWithStatus("EXPIRED");
            when(documents.save(anyLong(), anyString(), anyString(), anyString(), any(),
                    anyString(), any(), any())).thenReturn(55L);

            assertThat(service.complete(42L, "image/jpeg", "AAAA").late()).isTrue();
            verify(documents).save(eq(7L), eq("FRONT"), eq("image/jpeg"), eq("AAAA"), any(),
                    eq(CustomerIdDocumentService.SOURCE_SCANNER), any(), eq(42L));
        }

        @Test
        @DisplayName("取り消された依頼の結果は 410（人が止めた分は保存しない）")
        void cancelledJobsRejectTheResult() {
            jobWithStatus("CANCELLED");

            assertThatThrownBy(() -> service.complete(42L, "image/jpeg", "AAAA"))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .satisfies(e -> assertThat(
                            ((CustomerIdDocumentService.IdDocumentException) e).status().value())
                            .isEqualTo(410));
            verify(documents, never()).save(anyLong(), anyString(), anyString(), anyString(),
                    any(), anyString(), any(), any());
        }

        @Test
        @DisplayName("通常の完了は late=false で、依頼を DONE にする")
        void normalCompletionMarksTheJobDone() {
            jobWithStatus("SCANNING");
            when(documents.save(anyLong(), anyString(), anyString(), anyString(), any(),
                    anyString(), any(), any())).thenReturn(55L);

            assertThat(service.complete(42L, "image/jpeg", "AAAA").late()).isFalse();
            verify(jdbc).update(contains("status = 'DONE'"), any(), eq(55L), eq(42L));
        }

        @Test
        @DisplayName("保存の身元は依頼した人（エージェントではない）")
        void theSaverIsTheRequester() {
            jobWithStatus("CLAIMED");
            when(documents.save(anyLong(), anyString(), anyString(), anyString(), any(),
                    anyString(), any(), any())).thenReturn(55L);

            service.complete(42L, "image/jpeg", "AAAA");

            ArgumentCaptor<CurrentActor> actor = ArgumentCaptor.forClass(CurrentActor.class);
            verify(documents).save(anyLong(), anyString(), anyString(), anyString(), any(),
                    anyString(), actor.capture(), any());
            assertThat(actor.getValue().name()).isEqualTo("テスト係員");
            assertThat(actor.getValue().loginCode()).isEqualTo("testop");
        }

        @Test
        @DisplayName("印刷の結果は別便で受ける（依頼の状態は DONE のまま）")
        void printResultIsRecordedSeparately() {
            jobWithStatus("DONE");
            service.printResult(42L, false, "用紙切れ");

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), eq(false), eq("用紙切れ"), any(), eq(42L));
            assertThat(sql.getValue()).contains("printed").contains("print_error");
            assertThat(sql.getValue())
                    .as("印刷の失敗で保存済みの写しを取り消さない")
                    .doesNotContain("status = 'FAILED'");
        }
    }

    @Nested
    @DisplayName("失効と状態照会")
    class Expiry {

        @SuppressWarnings("unchecked")
        private void loadedJob(String status, LocalDateTime expiresAt) {
            when(jdbc.query(contains("FROM customer_id_scan_jobs j"), any(RowMapper.class),
                    eq(42L), eq(7L)))
                    .thenReturn(List.of(new CustomerIdScanJobService.LoadedJob(
                            new CustomerIdScanJobService.ScanJobView(
                                    42L, status, null, "FRONT", null, true,
                                    MODE_SCAN_AND_COPY, null, null,
                                    LocalDateTime.now(), null),
                            expiresAt)));
        }

        @Test
        @DisplayName("期限切れの行を読んだら、その 1 行だけを失効させる（表全体を舐めない）")
        void readingExpiresOnlyTheRowItLoaded() {
            loadedJob("REQUESTED", LocalDateTime.now().minusSeconds(10));

            assertThat(service.get(7L, 42L).status())
                    .as("書き戻した結果を応答にも反映する（読んだ値と DB がずれない）")
                    .isEqualTo("EXPIRED");

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sql.capture(), any(LocalDateTime.class), eq(42L));
            assertThat(sql.getValue())
                    .as("画面は 1.5 秒ごとにここを叩く。表全体の UPDATE を毎回撃たない")
                    .contains("WHERE id = ?")
                    .contains("status IN ('REQUESTED', 'CLAIMED', 'SCANNING')");
        }

        @Test
        @DisplayName("まだ生きている依頼を読んでも1行も書かない（ポーリングが書き込みを生まない）")
        void readingALiveJobWritesNothing() {
            loadedJob("REQUESTED", LocalDateTime.now().plusSeconds(120));

            assertThat(service.get(7L, 42L).status()).isEqualTo("REQUESTED");
            verify(jdbc, never()).update(contains("status = 'EXPIRED'"), any(), any());
        }

        @Test
        @DisplayName("終わった依頼は期限を過ぎていても失効させない（DONE を EXPIRED に化けさせない）")
        void finishedJobsAreNotExpired() {
            loadedJob("DONE", LocalDateTime.now().minusSeconds(600));

            assertThat(service.get(7L, 42L).status()).isEqualTo("DONE");
            verify(jdbc, never()).update(contains("status = 'EXPIRED'"), any(), any());
        }

        @Test
        @DisplayName("掃除ジョブと読み取りの失効判定は同じ述語（食い違うと状態が揺れる）")
        void sweepAndLazyExpiryUseTheSamePredicate() {
            service.sweepExpired();

            ArgumentCaptor<String> sweep = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(sweep.capture(),
                    any(LocalDateTime.class), any(LocalDateTime.class));
            assertThat(sweep.getValue())
                    .as("全体の網は今までどおり expires_at で判定する")
                    .contains("expires_at <")
                    .contains("status IN ('REQUESTED', 'CLAIMED', 'SCANNING')");

            org.mockito.Mockito.reset(jdbc);
            loadedJob("REQUESTED", LocalDateTime.now().minusSeconds(10));
            service.get(7L, 42L);

            ArgumentCaptor<String> lazy = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(lazy.capture(), any(LocalDateTime.class), eq(42L));
            assertThat(lazy.getValue())
                    .as("行単位のほうも活動中の状態集合は同一（片方だけ広い/狭いを作らない）")
                    .contains("status IN ('REQUESTED', 'CLAIMED', 'SCANNING')");
        }

        @Test
        @DisplayName("エージェントの状態: 30 秒以内の到達だけをオンラインと呼ぶ")
        void agentIsOnlineOnlyWhenRecentlySeen() {
            heartbeat("READY", 5);
            assertThat(service.agentStatus().online()).isTrue();

            heartbeat("READY", 120);
            assertThat(service.agentStatus().online()).isFalse();
        }

        @Test
        @DisplayName("エージェントの記録が無ければオフライン（画面は手動アップロードへ誘導する）")
        void noHeartbeatMeansOffline() {
            when(jdbc.query(contains("FROM scanner_agent_heartbeat"), any(RowMapper.class)))
                    .thenReturn(List.of());

            CustomerIdScanJobService.AgentStatus status = service.agentStatus();
            assertThat(status.online()).isFalse();
            assertThat(status.lastSeenAt()).isNull();
        }
    }

    @Test
    @DisplayName("掃除ジョブは設定で止められる（テストでは時計に起こされない）")
    void sweepCanBeDisabled() {
        CustomerIdScanJobService disabled =
                new CustomerIdScanJobService(jdbc, audit, documents, intake, 30, 180, false);
        disabled.sweepExpired();
        verify(jdbc, never()).update(contains("status = 'EXPIRED'"),
                any(LocalDateTime.class), any(LocalDateTime.class));
    }

    @Test
    @DisplayName("失敗の記録は短い説明だけを残す（PII を書かない前提の列幅）")
    void failureRecordsAShortReason() {
        jobWithStatus("SCANNING", null);
        service.fail(42L, "SCAN_JAM");
        verify(jdbc).update(contains("status = 'FAILED'"), eq("SCAN_JAM"), any(), eq(42L));
    }

    @Nested
    @DisplayName("再送と存在しない依頼")
    class RetriesAndMissingJobs {

        private void intakeJob(String status, Long intakeId, boolean storeImage) {
            Map<String, Object> row = new HashMap<>();
            row.put("id", 42L);
            row.put("customer_id", null);
            row.put("plate_no", "0789");
            row.put("side", "FRONT");
            row.put("status", status);
            row.put("store_image", storeImage);
            row.put("intake_id", intakeId);
            row.put("requested_by_operator_id", 3L);
            row.put("requested_by_login_code", "testop");
            row.put("requested_by_name", "テスト係員");
            when(jdbc.queryForList(contains("FROM customer_id_scan_jobs WHERE id = ?"), eq(42L)))
                    .thenReturn(List.of(row));
        }

        @Test
        @DisplayName("顧客未定の完了結果を再送しても同じ預かりを返し、画像保存とOCRをやり直さない")
        void completedIntakeResultIsIdempotent() {
            intakeJob("DONE", 88L, true);

            var result = service.complete(42L, "image/jpeg", "AAAA");

            assertThat(result.documentId()).isEqualTo(88L);
            assertThat(result.intake()).isTrue();
            assertThat(result.late()).isFalse();
            org.mockito.Mockito.verifyNoInteractions(intake, documents);
            verify(jdbc, never()).update(anyString(), any(), any(), any());
        }

        @Test
        @DisplayName("完了状態でも預かりがなければ顧客未定の結果を救済する")
        void completedIntakeWithoutResultCanRecover() {
            intakeJob("DONE", null, true);
            when(intake.save(eq("0789"), eq("FRONT"), eq("image/jpeg"), eq("AAAA"),
                    isNull(), eq(CustomerIdDocumentService.SOURCE_SCANNER), any(), eq(42L)))
                    .thenReturn(88L);

            var result = service.complete(42L, "image/jpeg", "AAAA");

            assertThat(result.documentId()).isEqualTo(88L);
            assertThat(result.intake()).isTrue();
            verify(jdbc).update(contains("intake_id = ?"), any(LocalDateTime.class), eq(88L), eq(42L));
            org.mockito.Mockito.verifyNoInteractions(documents);
        }

        @Test
        @DisplayName("既存の預かりがあっても取り消し済みの画像再送は拒否する")
        void cancelledIntakeStillRefusesImage() {
            intakeJob("CANCELLED", 88L, true);
            assertThatThrownBy(() -> service.complete(42L, "image/jpeg", "AAAA"))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .satisfies(e -> assertThat(((CustomerIdDocumentService.IdDocumentException) e).status().value())
                            .isEqualTo(410));
            org.mockito.Mockito.verifyNoInteractions(intake, documents);
        }

        @Test
        @DisplayName("紙だけの依頼は既存預かりがあっても画像の受領を拒否する")
        void copyOnlyIntakeStillRefusesImage() {
            intakeJob("DONE", 88L, false);
            assertThatThrownBy(() -> service.complete(42L, "image/jpeg", "AAAA"))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .satisfies(e -> assertThat(((CustomerIdDocumentService.IdDocumentException) e).status().value())
                            .isEqualTo(409));
            org.mockito.Mockito.verifyNoInteractions(intake, documents);
        }

        @Test
        @DisplayName("既に DONE の依頼へ結果を再送しても、保存も OCR もやり直さない")
        void completingAnAlreadyDoneJobIsIdempotent() {
            jobWithStatus("DONE", 55L);

            CustomerIdScanJobService.CompletionResult result =
                    service.complete(42L, "image/jpeg", "AAAA");

            assertThat(result.documentId()).isEqualTo(55L);
            assertThat(result.late()).isFalse();
            verify(documents, never()).save(anyLong(), anyString(), anyString(), anyString(),
                    any(), anyString(), any(), any());
            verify(jdbc, never()).update(contains("status = 'DONE'"), any(), any(), any());
        }

        @Test
        @DisplayName("DONE でも画像が紐づいていなければ受け取り直す（取りこぼしを作らない）")
        void doneWithoutADocumentStillAcceptsTheResult() {
            jobWithStatus("DONE", null);
            when(documents.save(anyLong(), anyString(), anyString(), anyString(), any(),
                    anyString(), any(), any())).thenReturn(55L);

            assertThat(service.complete(42L, "image/jpeg", "AAAA").documentId()).isEqualTo(55L);
        }

        @Test
        @DisplayName("取り消された依頼でも印刷結果は受け取る（/result が 410 なのと非対称・意図的）")
        void printResultIsAcceptedEvenOnACancelledJob() {
            jobWithStatus("CANCELLED", null);

            service.printResult(42L, true, null);

            // 紙は現実に出てしまっている。それを書き留める場所を塞ぐと、
            // 身分証の紙の写しが「誰も知らないまま」存在することになる。
            verify(jdbc).update(contains("printed"), eq(true), isNull(),
                    any(LocalDateTime.class), eq(42L));
        }

        @Test
        @DisplayName("同じ取り消し済み依頼でも、画像の保存だけは 410 で拒む（守るものが違う）")
        void theSameCancelledJobStillRefusesTheImage() {
            jobWithStatus("CANCELLED", null);

            assertThatThrownBy(() -> service.complete(42L, "image/jpeg", "AAAA"))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .satisfies(e -> assertThat(
                            ((CustomerIdDocumentService.IdDocumentException) e).status().value())
                            .isEqualTo(410));
        }

        @Test
        @DisplayName("存在しない依頼への印刷結果は 404（0 行更新を成功として返さない）")
        void printResultOnAMissingJobIs404() {
            noSuchJob();
            assertThatThrownBy(() -> service.printResult(42L, true, null))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            verify(jdbc, never()).update(contains("printed"), any(), any(), any(), any());
        }

        @Test
        @DisplayName("存在しない依頼への失敗報告も 404")
        void failOnAMissingJobIs404() {
            noSuchJob();
            assertThatThrownBy(() -> service.fail(42L, "SCAN_JAM"))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
            verify(jdbc, never()).update(contains("status = 'FAILED'"), any(), any(), any());
        }
    }

    @Nested
    @DisplayName("代理が寄越す文字列の長さ（列幅は代理の善意に頼らない）")
    class LengthGuards {

        private String repeat(int n) {
            return "x".repeat(n);
        }

        @Test
        @DisplayName("error_message は 300 文字で切る（22001 で 500 にしない）")
        void failureReasonIsTruncated() {
            jobWithStatus("SCANNING", null);
            service.fail(42L, repeat(500));

            ArgumentCaptor<String> value = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(contains("status = 'FAILED'"), value.capture(),
                    any(LocalDateTime.class), eq(42L));
            assertThat(value.getValue()).hasSize(300);
        }

        @Test
        @DisplayName("print_error も 300 文字で切る")
        void printErrorIsTruncated() {
            jobWithStatus("DONE", 55L);
            service.printResult(42L, false, repeat(500));

            ArgumentCaptor<String> value = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(contains("print_error"), eq(false), value.capture(),
                    any(LocalDateTime.class), eq(42L));
            assertThat(value.getValue()).hasSize(300);
        }

        @Test
        @DisplayName("心跳の 3 列も列幅で切る — ここが 500 になると通路全体が止まる")
        void heartbeatStringsAreTruncated() {
            service.poll(repeat(200), repeat(200), "BUSY", repeat(200));

            ArgumentCaptor<String> args = ArgumentCaptor.forClass(String.class);
            verify(jdbc).update(contains("INSERT INTO scanner_agent_heartbeat"),
                    args.capture(), args.capture(), args.capture(), args.capture(),
                    eq(false), isNull(), isNull(),
                    any(LocalDateTime.class), any(LocalDateTime.class));
            assertThat(args.getAllValues().get(0)).as("agent_id VARCHAR(64)").hasSize(64);
            assertThat(args.getAllValues().get(1)).as("agent_version VARCHAR(32)").hasSize(32);
            assertThat(args.getAllValues().get(3)).as("scanner_model VARCHAR(64)").hasSize(64);
        }

        @Test
        @DisplayName("心跳が落ちると「応答なし」になり、依頼が全部 409 になる（この鎖を守る）")
        void aBrokenHeartbeatWouldBlockEveryScanRequest() {
            // 長さの門が無いと INSERT が 22001 で落ち、last_seen_at が二度と更新されない。
            // その状態では requireAgentReady が必ず 409 を返す = 通路全体が死ぬ。
            when(jdbc.queryForList(contains("SELECT name FROM customers"), eq(7L)))
                    .thenReturn(List.of(Map.of("name", "テスト商店")));
            when(jdbc.query(contains("FROM scanner_agent_heartbeat"), any(RowMapper.class)))
                    .thenReturn(List.of());
            assertThatThrownBy(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .hasMessageContaining("応答");
        }
    }

    @Nested
    @DisplayName("複合機の 3 通りの使い分け（V76）")
    class Modes {

        private static final CustomerIdScanJobService.ScanJobMode SCAN_ONLY =
                CustomerIdScanJobService.ScanJobMode.SCAN_ONLY;
        private static final CustomerIdScanJobService.ScanJobMode COPY_ONLY =
                CustomerIdScanJobService.ScanJobMode.COPY_ONLY;

        @BeforeEach
        void agentIsReadyAndCustomerExists() {
            when(jdbc.queryForList(contains("SELECT name FROM customers"), eq(7L)))
                    .thenReturn(List.of(Map.of("name", "テスト商店")));
            when(jdbc.queryForObject(contains("INSERT INTO customer_id_scan_jobs"),
                    eq(Long.class), any(Object[].class))).thenReturn(42L);
            heartbeat("READY", 2);
        }

        @Test
        @DisplayName("呼び名は 2 つの真偽値から導く（列挙を別に持たない）")
        void theModeIsDerivedFromTheTwoFacts() {
            assertThat(CustomerIdScanJobService.ScanJobMode.of(true, true))
                    .isEqualTo(CustomerIdScanJobService.ScanJobMode.SCAN_AND_COPY);
            assertThat(CustomerIdScanJobService.ScanJobMode.of(false, true)).isEqualTo(SCAN_ONLY);
            assertThat(CustomerIdScanJobService.ScanJobMode.of(true, false)).isEqualTo(COPY_ONLY);
            // 逆向きも 1 対 1（線の上と DB がずれない）
            for (CustomerIdScanJobService.ScanJobMode mode
                    : CustomerIdScanJobService.ScanJobMode.values()) {
                assertThat(CustomerIdScanJobService.ScanJobMode.of(mode.printCopy(), mode.storeImage()))
                        .as("往復して同じものに戻る: " + mode)
                        .isEqualTo(mode);
            }
        }

        @Test
        @DisplayName("🔴 知らない指定は 400 —— 既定へ倒すと「残さないつもりが保存されていた」が起きる")
        void anUnknownModeIsRefusedInsteadOfGuessed() {
            assertThatThrownBy(() -> CustomerIdScanJobService.ScanJobMode.resolve("SCAN_MAYBE", null))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .satisfies(e -> assertThat(
                            ((CustomerIdDocumentService.IdDocumentException) e).status().value())
                            .isEqualTo(400));
        }

        @Test
        @DisplayName("mode を送らない古い前端は printCopy から読む（今までの既定は据え置き）")
        void theLegacyBooleanStillWorks() {
            assertThat(CustomerIdScanJobService.ScanJobMode.resolve(null, null))
                    .isEqualTo(MODE_SCAN_AND_COPY);
            assertThat(CustomerIdScanJobService.ScanJobMode.resolve(null, Boolean.TRUE))
                    .isEqualTo(MODE_SCAN_AND_COPY);
            assertThat(CustomerIdScanJobService.ScanJobMode.resolve(null, Boolean.FALSE))
                    .isEqualTo(SCAN_ONLY);
            assertThat(CustomerIdScanJobService.ScanJobMode.resolve("copy_only", Boolean.FALSE))
                    .as("両方来たら mode が勝つ（大文字小文字は問わない）")
                    .isEqualTo(COPY_ONLY);
        }

        @Test
        @DisplayName("COPY_ONLY は print_copy=true / store_image=false で作る")
        void copyOnlyIsStoredAsTwoBooleans() {
            service.request(7L, null, "FRONT", COPY_ONLY, ACTOR);

            verify(jdbc).queryForObject(contains("store_image"), eq(Long.class),
                    eq(7L), isNull(), eq("FRONT"), eq(true), eq(false),
                    any(), any(), any(), any(), any(), any());
        }

        @Test
        @DisplayName("SCAN_ONLY は print_copy=false / store_image=true で作る")
        void scanOnlyIsStoredAsTwoBooleans() {
            service.request(7L, null, "FRONT", SCAN_ONLY, ACTOR);

            verify(jdbc).queryForObject(contains("store_image"), eq(Long.class),
                    eq(7L), isNull(), eq("FRONT"), eq(false), eq(true),
                    any(), any(), any(), any(), any(), any());
        }

        @Test
        @DisplayName("🔴 何を頼んだかを監査に残す — 「画像を残さない」は後から証明できない")
        void whatWasAskedForIsAudited() {
            service.request(7L, null, "FRONT", COPY_ONLY, ACTOR);

            ArgumentCaptor<String> detail = ArgumentCaptor.forClass(String.class);
            verify(audit).record(eq(7L), any(), eq("FRONT"), eq("SCAN"), eq(ACTOR), detail.capture());
            assertThat(detail.getValue()).contains("画像は保存しません");
        }

        @Test
        @DisplayName("引き取りの RETURNING に store_image が入る（代理が判断できる材料を渡す）")
        @SuppressWarnings("unchecked")
        void theClaimCarriesTheMode() {
            when(jdbc.query(contains("UPDATE customer_id_scan_jobs"), any(RowMapper.class),
                    anyString(), any(LocalDateTime.class), any(LocalDateTime.class)))
                    .thenReturn(List.of());

            service.poll("office-pc", "1.0.0", "READY", "EPSON");

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).query(sql.capture(), any(RowMapper.class), anyString(),
                    any(LocalDateTime.class), any(LocalDateTime.class));
            assertThat(sql.getValue())
                    .contains("RETURNING id, customer_id, plate_no, side, print_copy, store_image");
        }
    }

    @Nested
    @DisplayName("紙だけの便（COPY_ONLY）の終わり方")
    class PaperOnlyCompletion {

        @Test
        @DisplayName("🔴 画像は受け取らない —— 409 で拒み、1 バイトも保存しない")
        void theImageIsRefusedRatherThanStoredAndDeleted() {
            jobWithStatus("SCANNING", null, false);

            assertThatThrownBy(() -> service.complete(42L, "image/jpeg", "AAAA"))
                    .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class)
                    .satisfies(e -> assertThat(
                            ((CustomerIdDocumentService.IdDocumentException) e).status().value())
                            .isEqualTo(409));
            verify(documents, never()).save(anyLong(), anyString(), anyString(), anyString(),
                    any(), anyString(), any(), any());
        }

        @Test
        @DisplayName("紙が出た報告で DONE になり、顧客に写し済みが立つ（唯一の完了報告）")
        void thePrintResultIsTheCompletionReport() {
            jobWithStatus("SCANNING", null, false);

            service.printResult(42L, true, null);

            verify(jdbc).update(contains("status = 'DONE'"), any(LocalDateTime.class), eq(42L));
            ArgumentCaptor<CurrentActor> actor = ArgumentCaptor.forClass(CurrentActor.class);
            verify(documents).markPaperCopyOnly(eq(7L), eq("FRONT"), actor.capture());
            assertThat(actor.getValue().name())
                    .as("標記は依頼した人の名前で残す（エージェントではない）")
                    .isEqualTo("テスト係員");
        }

        @Test
        @DisplayName("🔴 印刷に失敗したら FAILED —— 何も残っていないのに「写し済み」にしない")
        void aFailedPrintLeavesNothingSoTheCustomerIsNotMarked() {
            jobWithStatus("SCANNING", null, false);

            service.printResult(42L, false, "用紙切れ");

            verify(jdbc).update(contains("status = 'FAILED'"), eq("用紙切れ"),
                    any(LocalDateTime.class), eq(42L));
            verify(documents, never()).markPaperCopyOnly(anyLong(), anyString(), any());
        }

        @Test
        @DisplayName("取り消された依頼は記録するが完了させない（/result の 410 と同じ理由）")
        void aCancelledJobIsRecordedButNotCompleted() {
            jobWithStatus("CANCELLED", null, false);

            service.printResult(42L, true, null);

            // 紙が現実に出た事実は printed に残す（行方不明にしない）
            verify(jdbc).update(contains("printed"), eq(true), isNull(),
                    any(LocalDateTime.class), eq(42L));
            verify(jdbc, never()).update(contains("status = 'DONE'"), any(), any());
            verify(documents, never()).markPaperCopyOnly(anyLong(), anyString(), any());
        }

        @Test
        @DisplayName("報告を再送しても二度標記しない（同じ紙を二度数えない）")
        void resendingThePrintResultIsIdempotent() {
            jobWithStatus("DONE", null, false);

            service.printResult(42L, true, null);

            verify(jdbc, never()).update(contains("status = 'DONE'"), any(), any());
            verify(documents, never()).markPaperCopyOnly(anyLong(), anyString(), any());
        }

        @Test
        @DisplayName("画像を残す便は今までどおり —— 印刷結果で状態を動かさない")
        void jobsThatKeepTheImageAreUnaffected() {
            jobWithStatus("DONE", 55L, true);

            service.printResult(42L, true, null);

            verify(jdbc, never()).update(contains("status = 'DONE'"), any(), any());
            verify(documents, never()).markPaperCopyOnly(anyLong(), anyString(), any());
        }

        @Test
        @DisplayName("🔴 store_image が読めない行は「保存する」に倒す（読めた画像を捨てない）")
        void anUnreadableFlagFallsBackToKeepingTheImage() {
            // V76 より前に作られた行・列を選んでいない読み出しでは NULL になりうる。
            // ここで保存を止めると、実際に読み取れた免許証の画像が静かに消える
            Map<String, Object> row = new HashMap<>();
            row.put("id", 42L);
            row.put("customer_id", 7L);
            row.put("side", "FRONT");
            row.put("status", "SCANNING");
            row.put("document_id", null);
            when(jdbc.queryForList(contains("FROM customer_id_scan_jobs WHERE id = ?"), eq(42L)))
                    .thenReturn(List.of(row));
            when(documents.save(anyLong(), anyString(), anyString(), anyString(), any(),
                    anyString(), any(), any())).thenReturn(55L);

            assertThat(service.complete(42L, "image/jpeg", "AAAA").documentId()).isEqualTo(55L);
        }
    }

    @Test
    @DisplayName("進捗は SCANNING だけを受け付ける（状態機を外から自由に動かさせない）")
    void progressOnlyAcceptsScanning() {
        jobRow("REQUESTED", LocalDateTime.now());
        service.progress(42L, "SCANNING");
        verify(jdbc).update(contains("status = 'SCANNING'"), any(), eq(42L));

        assertThatThrownBy(() -> service.progress(42L, "DONE"))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
    }

    /* ═══ 進捗の返り値は代理の安全装置（2026-09-04） ═══ */

    /**
     * 🔴 代理は物理走査を**やり直す前に**ここを叩き、返ってきた状態と経過時間を見て
     * 「取り消された・失効した・古すぎる」依頼のために原稿台を読むのをやめる。
     *
     * <p>これが無いと、複合機が塞がっている間の再試行が最大 110 秒後に走り、
     * そのとき台に載っている<b>別人の証件</b>をこの顧客の写しとして保管する。
     * 人が「中止」を押しても代理には届かない（取消は行を書き替えるだけ）ので同じ結末になる。</p>
     */
    private void jobRow(String status, LocalDateTime createdAt) {
        Map<String, Object> row = new HashMap<>();
        row.put("status", status);
        row.put("created_at", java.sql.Timestamp.valueOf(createdAt));
        when(jdbc.queryForList(contains("SELECT status, created_at FROM customer_id_scan_jobs"), eq(42L)))
                .thenReturn(List.of(row));
    }

    @Test
    @DisplayName("生きている依頼には SCANNING と経過時間を返す")
    void progressReportsLiveJob() {
        jobRow("CLAIMED", LocalDateTime.now().minusSeconds(4));

        CustomerIdScanJobService.ProgressView view = service.progress(42L, "SCANNING");

        assertThat(view.status()).isEqualTo("SCANNING");
        assertThat(view.ageMs()).isBetween(3_000L, 6_000L);
    }

    @Test
    @DisplayName("取り消された依頼は CANCELLED のまま返す — 自分で SCANNING へ戻さない")
    void progressDoesNotResurrectCancelledJobs() {
        jobRow("CANCELLED", LocalDateTime.now().minusSeconds(10));

        CustomerIdScanJobService.ProgressView view = service.progress(42L, "SCANNING");

        assertThat(view.status())
                .as("状態を先に読んでから更新する。順序が逆だと安全装置が自分の見る材料を壊す")
                .isEqualTo("CANCELLED");
    }

    @Test
    @DisplayName("行ごと消えていれば GONE（顧客削除で連鎖削除された等）")
    void progressReportsGoneWhenTheRowVanished() {
        when(jdbc.queryForList(contains("SELECT status, created_at FROM customer_id_scan_jobs"), eq(42L)))
                .thenReturn(List.of());

        CustomerIdScanJobService.ProgressView view = service.progress(42L, "SCANNING");

        assertThat(view.status()).isEqualTo("GONE");
        assertThat(view.ageMs()).isEqualTo(Long.MAX_VALUE);
    }

    @Test
    @DisplayName("⚠️ created_at は java.sql.Timestamp で返る — 素朴なキャストは本番でだけ落ちる")
    void progressHandlesJdbcTimestamps() {
        jobRow("REQUESTED", LocalDateTime.now().minusSeconds(30));
        assertThatCode(() -> service.progress(42L, "SCANNING")).doesNotThrowAnyException();
    }

    @Test
    @DisplayName("取り消しは活動中の依頼にだけ効く")
    void cancelOnlyTouchesActiveJobs() {
        service.cancel(7L, 42L);
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).update(sql.capture(), any(), eq(42L), eq(7L));
        assertThat(sql.getValue())
                .contains("status = 'CANCELLED'")
                .contains("status IN ('REQUESTED', 'CLAIMED', 'SCANNING')");
    }

    @Test
    @DisplayName("引き取れる依頼が無ければ空を返す（例外にしない）")
    @SuppressWarnings("unchecked")
    void emptyQueueIsNotAnError() {
        when(jdbc.query(contains("UPDATE customer_id_scan_jobs"), any(RowMapper.class),
                    anyString(), any(LocalDateTime.class), any(LocalDateTime.class)))
                .thenReturn(List.of());
        Optional<CustomerIdScanJobService.ClaimedJob> job =
                service.poll("office-pc", "1.0.0", "READY", "EPSON");
        assertThat(job).isEmpty();
    }

    /**
     * 長ポーリング（サーバー側で最大 25 秒待つ）の土台。
     *
     * <p>ここで固定しているのは 3 つ:
     * ①依頼が入ったら待っている代理を<b>起こす</b> ②待てる時間は<b>心跳より短い</b>
     * ③待ってよいのは<b>READY の申告だけ</b>。</p>
     */
    @Nested
    @DisplayName("長ポーリング（V74 の速さ改善）")
    class LongPolling {

        @BeforeEach
        void customerExistsAndAgentIsReady() {
            when(jdbc.queryForList(contains("SELECT name FROM customers"), eq(7L)))
                    .thenReturn(List.of(Map.of("name", "テスト商店")));
            when(jdbc.queryForObject(contains("INSERT INTO customer_id_scan_jobs"),
                    eq(Long.class), any(Object[].class))).thenReturn(42L);
            heartbeat("READY", 2);
        }

        @Test
        @DisplayName("依頼を出すと、待っている代理を起こす（次の巡回を待たせない）")
        void requestingWakesTheWaiters() {
            int[] woken = { 0 };
            service.addJobWaiter(() -> woken[0]++);

            service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR);

            assertThat(woken[0])
                    .as("起こさないと、代理は最大 25 秒の待ちが明けるまで仕事を知らない")
                    .isEqualTo(1);
        }

        @Test
        @DisplayName("待ちを降りた代理は起こさない（応答が決着した後に仕事を引き取らせない）")
        void removedWaitersAreNotWoken() {
            int[] woken = { 0 };
            Runnable waiter = () -> woken[0]++;
            service.addJobWaiter(waiter);
            service.removeJobWaiter(waiter);

            service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR);

            assertThat(woken[0])
                    .as("降りた待ち手が引き取ると、その仕事は渡す先が無いまま TTL まで沈む")
                    .isZero();
        }

        @Test
        @DisplayName("待ち手が投げても依頼そのものは成功する（依頼者の応答を巻き込まない）")
        void aThrowingWaiterDoesNotBreakTheRequest() {
            service.addJobWaiter(() -> { throw new IllegalStateException("待ち手が壊れた"); });

            assertThatCode(() -> service.request(7L, null, "FRONT", MODE_SCAN_AND_COPY, ACTOR))
                    .as("行はもう入っている。引き取りは次の巡回に任せればよい")
                    .doesNotThrowAnyException();
        }

        @Test
        @DisplayName("待てる上限は、画面のオフライン判定より必ず短い")
        void theWaitNeverOutlivesTheHeartbeat() {
            // 心跳は poll に相乗りしているので、待っている間 last_seen_at は進まない。
            // 判定（30 秒）を超えて待つと、生きている代理が「オフライン」になり
            // 依頼そのものが 409 で作れなくなる ＝ 速くするための変更で機能が止まる。
            assertThat(service.maxLongPollMillis()).isLessThan(30_000L);

            CustomerIdScanJobService shortLived =
                    new CustomerIdScanJobService(jdbc, audit, documents, intake, 8, 180, true);
            assertThat(shortLived.maxLongPollMillis()).isLessThan(8_000L);
        }

        @Test
        @DisplayName("オフライン判定が極端に短くても、待ち時間は負にならない")
        void theWaitStaysPositiveEvenWithAbsurdSettings() {
            CustomerIdScanJobService tiny =
                    new CustomerIdScanJobService(jdbc, audit, documents, intake, 1, 180, true);
            assertThat(tiny.maxLongPollMillis()).isPositive();
        }

        @Test
        @DisplayName("待ってよいのは READY の申告だけ（BUSY を抱え込むと状態の変化が届かない）")
        void onlyReadyAgentsMayWait() {
            assertThat(CustomerIdScanJobService.waitableStatus("READY")).isTrue();
            assertThat(CustomerIdScanJobService.waitableStatus("ready")).isTrue();
            assertThat(CustomerIdScanJobService.waitableStatus("BUSY")).isFalse();
            assertThat(CustomerIdScanJobService.waitableStatus("ERROR")).isFalse();
            assertThat(CustomerIdScanJobService.waitableStatus("OFFLINE")).isFalse();
            assertThat(CustomerIdScanJobService.waitableStatus(null))
                    .as("申告が無いものを待たせると、poll は永久に派単しないのに接続だけが居座る")
                    .isFalse();
            assertThat(CustomerIdScanJobService.waitableStatus("なんだこれ")).isFalse();
        }

        @Test
        @DisplayName("待っている間の引き取りは心跳を打たない（引き取りの SQL だけ）")
        @SuppressWarnings("unchecked")
        void claimPendingDoesNotTouchTheHeartbeat() {
            when(jdbc.query(contains("UPDATE customer_id_scan_jobs"), any(RowMapper.class),
                    anyString(), any(LocalDateTime.class), any(LocalDateTime.class)))
                    .thenReturn(List.of(new CustomerIdScanJobService.ClaimedJob(
                            42L, null, null, "品川 300", "FRONT", true, MODE_SCAN_AND_COPY)));

            assertThat(service.claimPending("office-pc")).isPresent();

            verify(jdbc, never()).update(contains("INSERT INTO scanner_agent_heartbeat"),
                    any(), any(), any(), any(), any(), any());
            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            verify(jdbc).query(sql.capture(), any(RowMapper.class), anyString(),
                    any(LocalDateTime.class), any(LocalDateTime.class));
            assertThat(sql.getValue())
                    .as("引き取りの口径は poll と同一 —— 2 台目が増えた日に二重に掴まない")
                    .contains("FOR UPDATE SKIP LOCKED")
                    .contains("status = 'REQUESTED'");
        }
    }
}
