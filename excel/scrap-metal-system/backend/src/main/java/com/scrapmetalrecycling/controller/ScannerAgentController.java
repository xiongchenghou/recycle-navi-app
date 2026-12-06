package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import com.scrapmetalrecycling.service.ScannerAgentConfigurationService;
import com.scrapmetalrecycling.service.SlipAgentPrintJobService;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.http.MediaType;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.async.DeferredResult;

import java.util.Map;
import java.util.Optional;
import java.util.function.LongSupplier;

/**
 * 事務所 Windows PC の常駐エージェント向け（V74）。
 *
 * <h2>認証</h2>
 * <p>{@code X-Scanner-Key}（{@code JwtAuthFilter} が検証）。JWT は持たない。
 * 対象は<b>完全一致の {@code /poll} と、前方一致の {@code /jobs/} 配下だけ</b>。</p>
 *
 * <p>🔴 <b>{@code /scanner-agent/jobs/} の下にブラウザ向けの端点をぶら下げないこと。</b>
 * 前方一致なので、足した瞬間にそれは<b>共有鍵だけで通り、ロール検査も素通りする</b>。
 * 画面向けは {@code /scanner-agent/status} のようにこの接頭辞の外へ置く
 * （{@code status} は意図的に JWT 側に残してある）。</p>
 *
 * <h2>順序（大王の裁定）</h2>
 * <p><b>先に画像を上げ、紙の印刷結果は別便で送る。</b> 印刷が詰まっても保存は済んでいるし、
 * OCR もその分早く始まる。前端は {@code printError != null} で印刷の失敗を判断する
 * （{@code printed=false} 単独は「まだ印刷していない」）。</p>
 */
@RestController
@RequestMapping("/scanner-agent")
public class ScannerAgentController {

    /**
     * 締め切りの手前これだけは、待ち手が新しい仕事を引き取らない。
     *
     * <p>🔴 引き取った直後に時間切れの応答が返ると、<b>その仕事は誰の手にも渡らないまま</b>
     * TTL（3 分）まで CLAIMED で沈む —— 人からは「押したのに何も起きない」に見え、
     * 原因はどのログにも出ない。ここで見送っても、代理は空の応答を受けて即座に
     * 繋ぎ直すので、遅れるのは往復 1 回ぶんだけ。</p>
     */
    static final long CLAIM_CUTOFF_MS = 1_000;

    private final CustomerIdScanJobService scanJobs;
    @Autowired private SlipAgentPrintJobService slipPrintJobs;
    private final ScannerAgentConfigurationService scannerConfiguration;
    private final long waitMillis;
    private final LongSupplier clock;

    /**
     * ⚠️ {@code @Autowired} は消さないこと。構築子が 2 つある型は、印が無いと Spring が
     * <b>既定構築子を探して起動ごと落ちる</b>（"No default constructor found"）——
     * しかも単体テストは構築子を直に呼ぶので<b>1 件も落ちない</b>。
     */
    @Autowired
    public ScannerAgentController(
            CustomerIdScanJobService scanJobs,
            ScannerAgentConfigurationService scannerConfiguration,
            @Value("${app.scanner-agent.long-poll-ms:25000}") long waitMillis) {
        this(scanJobs, scannerConfiguration, waitMillis, System::currentTimeMillis);
    }

    /** 試験用（時計を差し替えて締め切り際の振る舞いを見る）。 */
    ScannerAgentController(CustomerIdScanJobService scanJobs, long waitMillis, LongSupplier clock) {
        this(scanJobs, null, waitMillis, clock);
    }

    /** V84 の設定配布も含める試験用。 */
    ScannerAgentController(CustomerIdScanJobService scanJobs,
                           ScannerAgentConfigurationService scannerConfiguration,
                           long waitMillis, LongSupplier clock) {
        this.scanJobs = scanJobs;
        this.scannerConfiguration = scannerConfiguration;
        this.waitMillis = waitMillis;
        this.clock = clock;
    }

    /**
     * 生存報告 + 仕事の引き取り。<b>仕事が無ければサーバー側で最大 25 秒待つ</b>（長ポーリング）。
     *
     * <p>待つ理由は速さ。代理は 3 秒おきに巡回していたので、押してから走査が始まるまでに
     * <b>0〜3 秒の空待ち</b>が入っていた（オーナーの一番の不満は「遅い」）。待っている間に
     * 依頼が入れば {@code request()} が待ち手を起こし、その場で引き取って返す。</p>
     *
     * <p>⚠️ <b>心跳は待ち始めに 1 回だけ打つ</b>（{@code scanJobs.poll} がその 1 回）。
     * 待っている間は打たないので、待ち時間は
     * {@link CustomerIdScanJobService#maxLongPollMillis()} で必ず頭を押さえる ——
     * 超えると画面が「スキャナー オフライン」になり、依頼そのものが作れなくなる。</p>
     *
     * <p>⚠️ 待つのは <b>READY の申告だけ</b>（{@link CustomerIdScanJobService#waitableStatus}）。
     * BUSY / ERROR を抱え込むと、状態が変わったことが最大 25 秒間サーバーへ伝わらない。</p>
     *
     * <p>応答に {@code @JsonInclude(ALWAYS)} を付けているのは、
     * {@code spring.jackson.default-property-inclusion=non_null} のせいで
     * <b>{@code {"job": null}} が {@code {}} に化ける</b>から。エージェント側が
     * 「キーが無い ＝ 通信が壊れた」と読めるように、常に {@code job} を出す。</p>
     */
    @AgentChannelOnly("scannerAgentChannel")
    @PostMapping("/poll")
    public DeferredResult<ResponseEntity<PollResponse>> poll(@RequestBody PollRequest body) {
        ScannerAgentConfigurationService.AgentConfiguration configuration = currentConfiguration();
        long waitMs = Math.min(waitMillis, scanJobs.maxLongPollMillis());
        DeferredResult<ResponseEntity<PollResponse>> deferred =
                new DeferredResult<>(waitMs, () -> noJob(currentConfiguration()));

        // ① 心跳を打ち、その場に仕事があれば引き取る（＝今までの poll そのもの）
        Optional<CustomerIdScanJobService.ClaimedJob> claimed = configuration == null
                ? scanJobs.poll(body.agentId(), body.agentVersion(), body.scannerStatus(), body.scannerModel())
                : scanJobs.poll(body.agentId(), body.agentVersion(), body.scannerStatus(), body.scannerModel(),
                        body.remoteConfigSupported(), body.appliedConfigVersion(), body.configError(),
                        configuration.version());
        if (slipPrintJobs != null) slipPrintJobs.reportCapability(body.agentId(), body.slipPrintSupported());
        if (claimed.isPresent()) {
            deferred.setResult(ResponseEntity.ok(new PollResponse(claimed.get(), configuration)));
            return deferred;
        }
        if (!CustomerIdScanJobService.waitableStatus(body.scannerStatus())
                || !configurationReady(body, configuration)) {
            deferred.setResult(noJob(configuration));
            return deferred;
        }

        if (claimSlipPrint(body, configuration, deferred)) return deferred;

        // ② 待ち手を登録する。決着（引き取り・時間切れ・異常）は gate の中でだけ動かす ——
        //    起こす側は依頼者のスレッドなので、2 つの依頼が同時に来ても二重に引き取らない。
        final Object gate = new Object();
        final boolean[] settled = { false };
        final long claimDeadline = clock.getAsLong() + waitMs - CLAIM_CUTOFF_MS;
        Runnable waiter = () -> {
            synchronized (gate) {
                if (settled[0] || clock.getAsLong() > claimDeadline) return;
                ScannerAgentConfigurationService.AgentConfiguration latest = currentConfiguration();
                if (!configurationReady(body, latest)) {
                    settled[0] = true;
                    deferred.setResult(noJob(latest));
                    return;
                }
                scanJobs.claimPending(body.agentId()).ifPresent(job -> {
                    settled[0] = true;
                    deferred.setResult(ResponseEntity.ok(new PollResponse(job, latest)));
                });
                if (!settled[0] && claimSlipPrint(body, latest, deferred)) settled[0] = true;
            }
        };
        deferred.onTimeout(() -> { synchronized (gate) { settled[0] = true; } });
        deferred.onError(e -> { synchronized (gate) { settled[0] = true; } });
        deferred.onCompletion(() -> scanJobs.removeJobWaiter(waiter));
        scanJobs.addJobWaiter(waiter);

        // ③ ①と②の隙に入った依頼を取りこぼさないための一度きりの再確認。
        //    ここが無いと、その依頼は合図を受け取る相手が居ないまま TTL まで待つことになる
        //    （待ち手が居ない一瞬に合図が飛ぶので、次の巡回は 25 秒後）。
        waiter.run();
        return deferred;
    }

    private boolean claimSlipPrint(PollRequest body,
            ScannerAgentConfigurationService.AgentConfiguration configuration,
            DeferredResult<ResponseEntity<PollResponse>> deferred) {
        if (slipPrintJobs == null || !Boolean.TRUE.equals(body.slipPrintSupported())) return false;
        var job = slipPrintJobs.claimPending(body.agentId());
        if (job.isEmpty()) return false;
        deferred.setResult(ResponseEntity.ok(new PollResponse(job.get(), configuration)));
        return true;
    }

    @AgentChannelOnly("scannerAgentChannel")
    @GetMapping(value = "/jobs/slip-print/{jobId}/pdf", produces = MediaType.APPLICATION_PDF_VALUE)
    public ResponseEntity<byte[]> slipPrintPdf(@PathVariable long jobId,
            @RequestHeader("X-Scanner-Agent-Id") String agentId) {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .contentType(MediaType.APPLICATION_PDF).body(slipPrintJobs.pdf(jobId, agentId));
    }

    @AgentChannelOnly("scannerAgentChannel")
    @GetMapping("/jobs/slip-print/{jobId}/validity")
    public ResponseEntity<SlipAgentPrintJobService.Validity> slipPrintValidity(@PathVariable long jobId,
            @RequestHeader("X-Scanner-Agent-Id") String agentId) {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(slipPrintJobs.validity(jobId, agentId));
    }

    @AgentChannelOnly("scannerAgentChannel")
    @PostMapping("/jobs/slip-print/{jobId}/print-result")
    public ResponseEntity<Void> slipPrintResult(@PathVariable long jobId,
            @RequestHeader("X-Scanner-Agent-Id") String agentId, @RequestBody SlipPrintResultRequest body) {
        if (!java.util.Objects.equals(agentId, body.agentId()) || body.printed() == null)
            throw new IllegalArgumentException("印刷結果の代理または状態が不正です");
        slipPrintJobs.result(jobId, agentId, body.printed(), body.printError());
        return ResponseEntity.noContent().build();
    }

    public record SlipPrintResultRequest(String agentId, Boolean printed, String printError) {}

    private ScannerAgentConfigurationService.AgentConfiguration currentConfiguration() {
        return scannerConfiguration == null ? null : scannerConfiguration.agentConfiguration();
    }

    private static boolean configurationReady(
            PollRequest body, ScannerAgentConfigurationService.AgentConfiguration configuration) {
        return configuration == null || CustomerIdScanJobService.configurationReady(
                body.remoteConfigSupported(), body.appliedConfigVersion(), body.configError(),
                configuration.version());
    }

    private static ResponseEntity<PollResponse> noJob(
            ScannerAgentConfigurationService.AgentConfiguration configuration) {
        return ResponseEntity.ok(new PollResponse(null, configuration));
    }

    /**
     * 「読み取り中」。<b>返り値が代理の安全装置</b>（画面表示のためだけの報告ではない）。
     *
     * <p>代理は物理走査をやり直す前にここを叩き、{@code status} と {@code ageMs} を見て
     * <b>取り消された・失効した・古すぎる</b>依頼のために原稿台を読むのをやめる。
     * これが無いと、複合機が塞がっている間の再試行が最大 110 秒後に走り、
     * そのとき台に載っている<b>別人の証件</b>をこの顧客の写しとして保管する。</p>
     *
     * <p>⚠️ 204 から 200 + 本文へ変えた。古い代理は本文を読まないので害は無い
     * （新しい代理と古いサーバの組み合わせだけは、代理側が「確認できない」として
     * 再試行を止める —— 安全側）。</p>
     */
    @AgentChannelOnly("scannerAgentChannel")
    @PostMapping("/jobs/{jobId}/progress")
    public ResponseEntity<CustomerIdScanJobService.ProgressView> progress(
            @PathVariable Long jobId, @RequestBody ProgressRequest body) {
        return ResponseEntity.ok(scanJobs.progress(jobId, body.status()));
    }

    /**
     * 読み取れた画像。<b>失効した依頼でも受け取る</b>（{@code late: true}）——
     * 紙は実際に読めているので捨てない。取り消された依頼だけ 410。
     */
    @AgentChannelOnly("scannerAgentChannel")
    @PostMapping("/jobs/{jobId}/result")
    public ResponseEntity<Map<String, Object>> result(@PathVariable Long jobId,
                                                      @RequestBody ResultRequest body) {
        CustomerIdScanJobService.CompletionResult done =
                scanJobs.complete(jobId, body.mime(), body.imageBase64());
        // V77: 顧客未定の便は預かりへ入った。代理は id の意味が変わったことを知る必要がある
        //（同じ数字が「顧客の写し」と「預かり」の 2 通りを指すので、区別を本文へ出す）
        return ResponseEntity.ok(Map.of("documentId", done.documentId(),
                "late", done.late(), "intake", done.intake()));
    }

    /** 紙の印刷結果。依頼の状態は動かさない（保存は既に済んでいる） */
    @AgentChannelOnly("scannerAgentChannel")
    @PostMapping("/jobs/{jobId}/print-result")
    public ResponseEntity<Void> printResult(@PathVariable Long jobId,
                                            @RequestBody PrintResultRequest body) {
        scanJobs.printResult(jobId, Boolean.TRUE.equals(body.printed()), body.printError());
        return ResponseEntity.noContent().build();
    }

    /** 読み取りに失敗した。短い符号だけを受ける（PII を送らせない） */
    @AgentChannelOnly("scannerAgentChannel")
    @PostMapping("/jobs/{jobId}/fail")
    public ResponseEntity<Void> fail(@PathVariable Long jobId, @RequestBody FailRequest body) {
        scanJobs.fail(jobId, body.error());
        return ResponseEntity.noContent().build();
    }

    /**
     * エージェントは生きているか。<b>これだけは JWT</b> ——
     * 画面が見る端点で、エージェント自身は自分の生死を問い合わせる必要が無い。
     */
    @GetMapping("/status")
    public ResponseEntity<CustomerIdScanJobService.AgentStatus> status() {
        return ResponseEntity.ok(scanJobs.agentStatus());
    }

    // ================================================================
    // やり取りの形
    // ================================================================

    public record PollRequest(String agentId, String agentVersion, String scannerStatus,
                              String scannerModel, Boolean remoteConfigSupported,
                              Long appliedConfigVersion, String configError, Boolean slipPrintSupported) {
        public PollRequest(String agentId, String agentVersion, String scannerStatus,
                           String scannerModel, Boolean remoteConfigSupported,
                           Long appliedConfigVersion, String configError) {
            this(agentId, agentVersion, scannerStatus, scannerModel, remoteConfigSupported,
                    appliedConfigVersion, configError, false);
        }
        /** V84以前の代理・単体試験との互換。 */
        public PollRequest(String agentId, String agentVersion, String scannerStatus,
                           String scannerModel) {
            this(agentId, agentVersion, scannerStatus, scannerModel, null, null, null, false);
        }
    }

    /** {@code job} は常に出す（null でもキーを落とさない） */
    public record PollResponse(
            @JsonInclude(JsonInclude.Include.ALWAYS) Object job,
            @JsonInclude(JsonInclude.Include.NON_NULL)
            ScannerAgentConfigurationService.AgentConfiguration configuration) {
        public PollResponse(CustomerIdScanJobService.ClaimedJob job) {
            this(job, null);
        }
    }

    public record ProgressRequest(String status) {
    }

    public record ResultRequest(String mime, String imageBase64) {
    }

    public record PrintResultRequest(Boolean printed, String printError) {
    }

    public record FailRequest(String error) {
    }
}
