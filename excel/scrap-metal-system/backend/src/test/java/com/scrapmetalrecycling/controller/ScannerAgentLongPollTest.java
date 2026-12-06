package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.request.async.DeferredResult;

import java.util.Optional;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 長ポーリング: 仕事が無いときサーバー側で待つ（V74 の速さ改善・§5.4-1）。
 *
 * <h2>ここで固定している判断</h2>
 * <ul>
 *   <li><b>心跳は待ち始めに 1 回打つ。</b> 待ちに入るかどうかに関わらず {@code poll} を通す
 *       —— 打たないと、待っている 25 秒のあいだに画面が「スキャナー オフライン」になる</li>
 *   <li><b>READY 以外は待たない。</b> BUSY / ERROR を抱え込むと、状態が変わったことが
 *       最大 25 秒サーバーへ届かず「終わったのに SCANNER_BUSY で断られる」になる</li>
 *   <li><b>締め切り間際は引き取らない。</b> 引き取った直後に時間切れの応答が返ると、
 *       その仕事は誰の手にも渡らないまま TTL（3 分）まで CLAIMED で沈む</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("scanner-agent poll: 派単が無ければサーバーで待つ（V74）")
class ScannerAgentLongPollTest {

    private static final long WAIT_MS = 25_000;

    @Mock private CustomerIdScanJobService scanJobs;

    private final AtomicLong clock = new AtomicLong(0);
    private ScannerAgentController controller;

    private static final CustomerIdScanJobService.ClaimedJob JOB =
            new CustomerIdScanJobService.ClaimedJob(42L, 7L, "テスト商店", null, "FRONT", true,
                    CustomerIdScanJobService.ScanJobMode.SCAN_AND_COPY);

    private static final ScannerAgentController.PollRequest READY =
            new ScannerAgentController.PollRequest("office-pc", "1.0.0", "READY", "EPSON");

    @BeforeEach
    void setUp() {
        when(scanJobs.maxLongPollMillis()).thenReturn(30_000L);
        when(scanJobs.poll(anyString(), anyString(), anyString(), anyString()))
                .thenReturn(Optional.empty());
        when(scanJobs.claimPending(anyString())).thenReturn(Optional.empty());
        controller = new ScannerAgentController(scanJobs, WAIT_MS, clock::get);
    }

    private Runnable registeredWaiter() {
        ArgumentCaptor<Runnable> waiter = ArgumentCaptor.forClass(Runnable.class);
        verify(scanJobs).addJobWaiter(waiter.capture());
        return waiter.getValue();
    }

    @SuppressWarnings("unchecked")
    private static CustomerIdScanJobService.ClaimedJob jobIn(
            DeferredResult<ResponseEntity<ScannerAgentController.PollResponse>> deferred) {
        Object result = deferred.getResult();
        return (CustomerIdScanJobService.ClaimedJob) ((ResponseEntity<ScannerAgentController.PollResponse>) result).getBody().job();
    }

    @Test
    @DisplayName("その場で仕事があれば待たずに返す")
    void aWaitingJobIsReturnedImmediately() {
        when(scanJobs.poll("office-pc", "1.0.0", "READY", "EPSON")).thenReturn(Optional.of(JOB));

        var deferred = controller.poll(READY);

        assertThat(deferred.hasResult()).isTrue();
        assertThat(jobIn(deferred)).isEqualTo(JOB);
        verify(scanJobs, never()).addJobWaiter(any());
    }

    @Test
    @DisplayName("仕事が無ければ応答を保留し、起こしてもらう相手として登録する")
    void anEmptyQueueParksTheRequest() {
        var deferred = controller.poll(READY);

        assertThat(deferred.hasResult())
                .as("ここで即座に空を返すと、代理は 3 秒眠ってから繋ぎ直す＝長ポーリングが無い状態")
                .isFalse();
        assertThat(registeredWaiter()).isNotNull();
    }

    @Test
    @DisplayName("待っている間に依頼が入れば、その場で引き取って返す")
    void aJobArrivingDuringTheWaitIsHandedOver() {
        var deferred = controller.poll(READY);
        Runnable waiter = registeredWaiter();

        when(scanJobs.claimPending("office-pc")).thenReturn(Optional.of(JOB));
        waiter.run();

        assertThat(deferred.hasResult()).isTrue();
        assertThat(jobIn(deferred)).isEqualTo(JOB);
    }

    @Test
    @DisplayName("待ち始めに心跳を 1 回打つ（待っている間は打たないので、これが唯一の生存報告）")
    void theHeartbeatIsWrittenBeforeWaiting() {
        controller.poll(READY);

        verify(scanJobs, times(1)).poll("office-pc", "1.0.0", "READY", "EPSON");
    }

    @Test
    @DisplayName("BUSY / ERROR の申告は待たせない（心跳だけ打って即座に空を返す）")
    void nonReadyAgentsAreNotParked() {
        for (String status : new String[] { "BUSY", "ERROR", "OFFLINE", null }) {
            var body = new ScannerAgentController.PollRequest("office-pc", "1.0.0", status, "EPSON");

            var deferred = controller.poll(body);

            assertThat(deferred.hasResult())
                    .as("抱え込むと、状態が変わったことが最大 25 秒サーバーへ届かない: " + status)
                    .isTrue();
            assertThat(jobIn(deferred)).isNull();
        }
        verify(scanJobs, times(4)).poll(anyString(), anyString(), any(), anyString());
        verify(scanJobs, never()).addJobWaiter(any());
    }

    @Test
    @DisplayName("登録の直前に入った依頼を取りこぼさない（登録したらその場で 1 回確かめる）")
    void theGapBetweenClaimingAndParkingIsCovered() {
        controller.poll(READY);

        // ①の引き取りと②の登録の間に依頼が入ると、合図を受け取る相手が居ない。
        // ③の再確認が無いと、その依頼は次の巡回（＝最大 25 秒後）まで宙吊りになる。
        verify(scanJobs, times(1)).claimPending("office-pc");
    }

    @Test
    @DisplayName("締め切り間際は引き取らない（渡す先が消える直前に掴まない）")
    void noClaimingRightBeforeTheDeadline() {
        var deferred = controller.poll(READY);
        Runnable waiter = registeredWaiter();

        when(scanJobs.claimPending("office-pc")).thenReturn(Optional.of(JOB));
        clock.set(WAIT_MS - ScannerAgentController.CLAIM_CUTOFF_MS + 1);
        waiter.run();

        assertThat(deferred.hasResult())
                .as("ここで引き取ると、時間切れの応答と競って仕事が TTL まで沈む")
                .isFalse();
        verify(scanJobs, times(1)).claimPending("office-pc"); // ③の 1 回だけ
    }

    @Test
    @DisplayName("締め切りの手前ならまだ引き取る（見送りが早すぎない）")
    void claimingStillWorksJustBeforeTheCutoff() {
        var deferred = controller.poll(READY);
        Runnable waiter = registeredWaiter();

        when(scanJobs.claimPending("office-pc")).thenReturn(Optional.of(JOB));
        clock.set(WAIT_MS - ScannerAgentController.CLAIM_CUTOFF_MS - 1);
        waiter.run();

        assertThat(deferred.hasResult()).isTrue();
    }

    @Test
    @DisplayName("一度決着したら二度と引き取らない（応答は 1 つしか返せない）")
    void aSettledRequestNeverClaimsAgain() {
        controller.poll(READY);
        Runnable waiter = registeredWaiter();
        when(scanJobs.claimPending("office-pc")).thenReturn(Optional.of(JOB));

        waiter.run();
        waiter.run();

        verify(scanJobs, times(2)).claimPending("office-pc"); // ③ + 決着した 1 回だけ
    }

    /**
     * 保留した応答が<b>本当に HTTP として返せるか</b>を、Spring の非同期機構を通して見る。
     *
     * <p>上の試験はコントローラのメソッドを直に呼んでいるので、
     * 「{@code DeferredResult} が非同期処理として受け付けられるか」「起こした後に
     * 通信の形が保たれるか」は 1 行も見ていない —— 戻り値の型を変えた便なので、
     * そこが壊れると<b>全ての poll が壊れる</b>。</p>
     */
    @Test
    @DisplayName("保留 → 起こす → 200 で {\"job\":{...}} が返る（非同期の往復）")
    void theParkedResponseSurvivesTheAsyncRoundTrip() throws Exception {
        MockMvc mvc = MockMvcBuilders.standaloneSetup(controller).build();

        MvcResult parked = mvc.perform(post("/scanner-agent/poll")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agentId\":\"office-pc\",\"agentVersion\":\"1.0.0\","
                                + "\"scannerStatus\":\"READY\",\"scannerModel\":\"EPSON\"}"))
                .andExpect(request().asyncStarted())
                .andReturn();

        when(scanJobs.claimPending("office-pc")).thenReturn(Optional.of(JOB));
        registeredWaiter().run();

        mvc.perform(asyncDispatch(parked))
                .andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("\"id\":42")));
    }

    @Test
    @DisplayName("その場で仕事があるときも通信の形は同じ（非同期の往復）")
    void anImmediateJobAlsoTravelsAsJson() throws Exception {
        when(scanJobs.poll("office-pc", "1.0.0", "READY", "EPSON")).thenReturn(Optional.of(JOB));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(controller).build();

        MvcResult done = mvc.perform(post("/scanner-agent/poll")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"agentId\":\"office-pc\",\"agentVersion\":\"1.0.0\","
                                + "\"scannerStatus\":\"READY\",\"scannerModel\":\"EPSON\"}"))
                .andReturn();

        mvc.perform(asyncDispatch(done))
                .andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("\"id\":42")));
    }

    /**
     * 🔴 <b>待っている間はトランザクションを持たない。</b>
     *
     * <p>心跳の upsert と引き取りは {@code CustomerIdScanJobService.poll}（短い
     * {@code @Transactional}）で済ませ、そこを<b>抜けてから</b>応答を保留する。
     * ここに {@code @Transactional} が付くと、代理 1 台につき DB 接続を 25 秒間
     * 握りっぱなしになり、<b>代理が 2 台になった日に接続プールが枯れてアプリ全体が止まる</b>
     * （複合機が増えるのは想定内の未来）。</p>
     *
     * <p>この形は<b>試験で見えない</b> —— 保留中に接続を持っていても、
     * 単体試験（jdbc は替え玉）でも 1 台での実機でも症状が出ない。だから形のほうを固定する。</p>
     */
    @Test
    @DisplayName("保留はトランザクションの外（待っている間に DB 接続を握らない）")
    void theWaitHoldsNoTransaction() throws Exception {
        assertThat(ScannerAgentController.class
                .isAnnotationPresent(org.springframework.transaction.annotation.Transactional.class))
                .as("クラスに付けると poll も含めて全部が待ちの間トランザクションを持つ")
                .isFalse();
        assertThat(ScannerAgentController.class
                .getDeclaredMethod("poll", ScannerAgentController.PollRequest.class)
                .isAnnotationPresent(org.springframework.transaction.annotation.Transactional.class))
                .as("保留（DeferredResult を返す）メソッドにトランザクションを掛けない")
                .isFalse();
    }

    /**
     * 🔴 構築子が 2 つある型は、Spring が<b>どちらを使うか決められない</b>。
     * 印（{@code @Autowired}）が無いと既定構築子を探し、
     * <b>アプリの起動そのものが落ちる</b>（"No default constructor found"）——
     * しかも上の試験はどれも構築子を直に呼ぶので<b>1 件も落ちない</b>。
     * 実際にこの便で踏んで、実 DB を使う統合テストが拾った。
     */
    @Test
    @DisplayName("Spring が構築子を選べる（試験用の構築子を足しても起動が落ちない）")
    void springCanPickAConstructor() {
        var ctors = ScannerAgentController.class.getDeclaredConstructors();
        long annotated = java.util.Arrays.stream(ctors)
                .filter(c -> c.isAnnotationPresent(org.springframework.beans.factory.annotation.Autowired.class))
                .count();
        assertThat(ctors.length)
                .as("試験用の構築子を消したなら、この試験ごと消してよい")
                .isGreaterThan(1);
        assertThat(annotated)
                .as("構築子が複数あるのに印が 1 つでないと、後端は起動できない")
                .isEqualTo(1);
    }

    @Test
    @DisplayName("待ち時間は心跳の寿命に頭を押さえられる（設定を伸ばしても越えない）")
    void theWaitIsCappedByTheHeartbeat() {
        when(scanJobs.maxLongPollMillis()).thenReturn(9_000L);
        var greedy = new ScannerAgentController(scanJobs, 600_000, clock::get);

        greedy.poll(READY);
        Runnable waiter = registeredWaiter();
        when(scanJobs.claimPending("office-pc")).thenReturn(Optional.of(JOB));
        clock.set(9_000 - ScannerAgentController.CLAIM_CUTOFF_MS + 1);
        waiter.run();

        verify(scanJobs, times(1)).claimPending("office-pc");
    }
}
