package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.scrapmetalrecycling.util.CounterSessionVersion;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterTestScanService;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import com.scrapmetalrecycling.util.CounterJoinAttemptLimiter;
import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.web.server.ResponseStatusException;

import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.LongSupplier;

/**
 * カウンター受付端末（iPad）専用の通路（V93）。<b>{@code X-Counter-Key} が必須。</b>
 *
 * <h2>他の設備通路と作りが違う 1 点</h2>
 * <p>{@code /scanner-agent} と {@code /yard-agent} は env の共有鍵 1 本を
 * {@code JwtAuthFilter} が照合して終わり。カウンターは<b>1 台ずつ無効化できる</b>必要があるので
 * （裁定 63-4 / 67-1）、資格は端末ごとの行として持ち、<b>照合はこのコントローラがやる</b>。
 * フィルタは「この経路は JWT ではない」を判定するだけ。</p>
 *
 * <p>だからここを通る全ての端点は、最初に {@link #requireDevice} を呼ぶ。
 * 通らなければ 401 で、理由は区別して返さない（存在しない・無効化済み・期限切れを
 * 外から総当たりする相手に教えない）。</p>
 *
 * <h2>iPad が持つ能力はこの 4 本だけ</h2>
 * <p>取る・出す・違うと言う・段を進める。<b>顧客を引く能力も一覧する能力も無い</b>（B-12）。
 * 端末を持ち去られても、見えるのは<b>そのとき接客中の 1 人</b>の画面内容だけ。</p>
 *
 * <p>⚠️ 端点を足すときは {@code JwtAuthFilter.COUNTER_AGENT_PATHS} に
 * <b>フルパスを 1 行</b>足す（V80 と同じ作法・前方一致は 1 つも持たない）。
 * 足し忘れると JWT を要求されて iPad から届かなくなる —— 静かに壊れるのではなく
 * <b>その機能だけが動かない</b>ので、気づける側に倒してある。</p>
 */
@RestController
@RequestMapping("/counter-agent")
@Slf4j
public class CounterAgentController {

    /** 締め切り際は引き取らない。引き取った直後に時間切れが返ると渡す先が無い（V74 と同じ）。 */
    private static final long CLAIM_CUTOFF_MS = 1_000L;

    private final CounterDeviceService devices;
    private final CounterSignatureService signatures;
    private final CounterSessionService sessions;
    private final CustomerIdDocumentIntakeService intake;
    private final CounterShiftService shifts;
    private final CounterTestScanService testScans;
    private final CounterJoinAttemptLimiter joinAttempts;
    private final RegisteredTerminalService registry;
    /** 会社名の確認（2026-10-18）。構築子を直に呼ぶ既存のテストを壊さないよう構築子に足さない */
    @Autowired(required = false)
    private com.scrapmetalrecycling.service.CounterCompanyCheckService companyChecks;
    /** PC のタブの角標（OCR iPad 流程改版 第②便）。構築子を直に呼ぶ既存のテストを壊さないよう構築子に足さない */
    @Autowired(required = false)
    private com.scrapmetalrecycling.service.CounterTabletNoticeService tabletNotices;
    /** 口コミのお願い（裁定 280〔仮番〕）。構築子を直に呼ぶ既存のテストを壊さないよう構築子に足さない */
    @Autowired(required = false)
    private com.scrapmetalrecycling.service.CounterReviewAskService reviewAsks;
    /** 価格のお知らせ（SMS）の同意（裁定 306〔仮番〕第③便）。構築子を直に呼ぶ既存のテストを壊さないよう構築子に足さない */
    @Autowired(required = false)
    private com.scrapmetalrecycling.service.PriceNotifyConsentService priceNotify;
    private final long waitMillis;
    private final LongSupplier clock;
    /**
     * 接客中の長ポーリングを見直す 1 本の糸（全端末で共有・常駐しない daemon）。
     * ⚠️ Spring の既定の {@code TaskScheduler} は使わない —— 毎朝の相場の取得のような長い定時処理と
     * 同じ 1 本に並ぶと、その間 iPad が見直されなくなる。
     */
    private static final ScheduledExecutorService RECHECK = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "counter-session-recheck");
        t.setDaemon(true);
        return t;
    });

    /** 長ポーリングの見直し間隔（{@link #current} の注記）。0 以下で見直さない */
    @Value("${app.counter.long-poll-recheck-ms:1000}")
    private long recheckMillis = 1000L;

    /** 試験用（見直しの間隔を縮めて、起こされない書き込みに気づくかを見る）。 */
    void recheckEvery(long millis) { this.recheckMillis = millis; }

    /**
     * ⚠️ {@code @Autowired} は消さないこと。構築子が 2 つある型は、印が無いと Spring が
     * 既定構築子を探して<b>起動ごと落ちる</b>——しかも単体テストは構築子を直に呼ぶので
     * 1 件も落ちない（`ScannerAgentController` の Javadoc と同じ注意）。
     */
    @Autowired
    public CounterAgentController(CounterDeviceService devices, CounterSessionService sessions,
                                  CounterSignatureService signatures,
                                  CustomerIdDocumentIntakeService intake,
                                  CounterShiftService shifts,
                                  CounterTestScanService testScans,
                                  RegisteredTerminalService registry,
                                  CounterJoinAttemptLimiter joinAttempts,
                                  @Value("${app.counter.long-poll-ms:25000}") long waitMillis) {
        this(devices, sessions, signatures, intake, shifts, testScans, registry, joinAttempts, waitMillis,
                System::currentTimeMillis);
    }

    /** 試験用（登録の口を使わない既存の試験）。総当たりの入れ物はその場で作る */
    public CounterAgentController(CounterDeviceService devices, CounterSessionService sessions,
                                  CounterSignatureService signatures,
                                  CustomerIdDocumentIntakeService intake,
                                  CounterShiftService shifts,
                                  CounterTestScanService testScans,
                                  long waitMillis) {
        this(devices, sessions, signatures, intake, shifts, testScans, null, new CounterJoinAttemptLimiter(),
                waitMillis, System::currentTimeMillis);
    }

    /** 試験用（時計だけ差し替える） */
    CounterAgentController(CounterDeviceService devices, CounterSessionService sessions,
                           CounterSignatureService signatures,
                           CustomerIdDocumentIntakeService intake,
                           CounterShiftService shifts,
                           CounterTestScanService testScans,
                           long waitMillis, LongSupplier clock) {
        this(devices, sessions, signatures, intake, shifts, testScans, null, new CounterJoinAttemptLimiter(),
                waitMillis, clock);
    }

    /** 試験用（時計を差し替えて締め切り際の振る舞いを見る）。 */
    CounterAgentController(CounterDeviceService devices, CounterSessionService sessions,
                           CounterSignatureService signatures,
                           CustomerIdDocumentIntakeService intake,
                           CounterShiftService shifts,
                           CounterTestScanService testScans,
                           RegisteredTerminalService registry,
                           CounterJoinAttemptLimiter joinAttempts,
                           long waitMillis, LongSupplier clock) {
        this.devices = devices;
        this.registry = registry;
        this.joinAttempts = joinAttempts;
        this.sessions = sessions;
        this.signatures = signatures;
        this.intake = intake;
        this.shifts = shifts;
        this.testScans = testScans;
        this.waitMillis = waitMillis;
        this.clock = clock;
    }

    // ================================================================

    public record JoinRequest(String code) {}

    /** {@code credential} は以後 {@code X-Counter-Key} に載せる資格。{@code mode} が TEST なら iPad は右上に「テスト」を出し続ける */
    public record JoinResponse(String credential, String deviceName, String mode) {}

    /**
     * 6 桁で iPad をその回へ入れる旧来の口（草稿 G・BOARD #66）。2026-10-19 からの平板は {@link #code} を使う。資格なしで入れる口 ——
     * {@code JwtAuthFilter.PUBLIC_PATHS} に載っており、ここが自分でコードを照合する。
     *
     * <p>🔴 6 桁は総当たりできるので、接続元ごとに 5 分で 5 回・店全体で 5 分に 100 回まで
     * （{@link CounterJoinAttemptLimiter}）。制限中は<b>正しいコードでも照合しない</b>（429）。
     * 違うコード・閉じた回・形の違う入力は同じ 404 —— どれかを言い分けない。</p>
     */
    @PostMapping("/join")
    public JoinResponse join(@RequestBody(required = false) JoinRequest body, HttpServletRequest http) {
        String source = CompanyLookupController.clientIp(http);
        long now = clock.getAsLong();
        if (!joinAttempts.allowed(source, now)) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "間違いが続いたので、5 分ほど待ってからもう一度入れてください");
        }
        Optional<CounterShiftService.Joined> joined = shifts.join(body == null ? null : body.code());
        if (joined.isEmpty()) {
            joinAttempts.recordFailure(source, now);
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                    "テストのコードが違います。事務所のパソコンの「今日の受付」のテストの回を見てください");
        }
        joinAttempts.recordSuccess(source);
        CounterShiftService.Joined j = joined.get();
        log.info("counter device joined shift device={} mode={}", j.device().id(), j.mode());
        return new JoinResponse(j.plainCode(), j.device().deviceName(), j.mode());
    }

    // ================================================================
    // 固定端末の登録（V166・大王 2026-10-19 Q 窓の問答卡・最終草稿 v2）—— どれも資格なしで入れる口
    // ================================================================

    public record EnterRequest(String terminalKey) {}

    public record CodeRequest(String code) {}

    /** {@code choice}: {@code REGISTER}（この端末を登録する）/ {@code TODAY}（今日だけ使う） */
    public record EnrollRequest(String code, String choice, String name) {}

    /**
     * 入場の応答。{@code status}:
     * <ul>
     *   <li>{@code OPEN} … {@code credential} を以後 {@code X-Counter-Key} に載せる</li>
     *   <li>{@code WAITING} … まだ営業開始されていない（誤りではない。平板は 10 秒ごとに聞き直す）</li>
     *   <li>{@code CHOOSE} … 登録のコードだった。{@code codeKind} を見て「登録する／今日だけ」を選ばせる</li>
     * </ul>
     * {@code terminalKey} は登録・鍵の作り直しのときだけ（平文はこの 1 回だけ。平板が localStorage に置く）。
     */
    public record EnterResponse(String status, String credential, String deviceName, String mode,
                                String terminalKey, String terminalName, String codeKind, Boolean todayOnly) {
        static EnterResponse waiting(String terminalKey, String terminalName) {
            return new EnterResponse("WAITING", null, null, null, terminalKey, terminalName, null, null);
        }
    }

    /**
     * 🔴 登録端末が鍵で入る。知らない鍵・作廃された鍵は 401（平板は鍵を消して未登録の顔に戻る）。
     * 鍵は 256 bit なので総当たりの数には入れない —— 数えると店の中の平板どうしで 6 桁の入力を締め出す。
     */
    @PostMapping("/enter")
    public EnterResponse enter(@RequestBody(required = false) EnterRequest body) {
        CounterShiftService.Entry e = shifts.enterWithKey(body == null ? null : body.terminalKey());
        if (e.status() == CounterShiftService.EntryStatus.NOT_REGISTERED) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "NOT_REGISTERED");
        }
        return toResponse(e);
    }

    /**
     * 平板が 6 桁を打った。登録のコードなら選ばせる（まだ使わない）／鍵の作り直しのコードならその場で鍵を替えて入る／
     * テストの回のコード（と、第 1 段の間は営業の回のコード）ならその回へ入る。どれでもなければ 404（失敗として数える）。
     *
     * <p>🔴 総当たりの制限は {@link #join} と<b>同じ入れ物</b>（接続元ごと 5 分 5 回・店全体 5 分 100 回）。
     * 登録のコードもテストのコードも外れたときに 1 回だけ数える。</p>
     */
    @PostMapping("/code")
    public EnterResponse code(@RequestBody(required = false) CodeRequest body, HttpServletRequest http) {
        String source = CompanyLookupController.clientIp(http);
        long now = clock.getAsLong();
        requireAllowed(source, now);
        String code = body == null ? null : body.code();
        Optional<RegisteredTerminalService.CodeKind> kind = registry == null ? Optional.empty()
                : registry.peekCode(RegisteredTerminalService.OCR, code);
        if (kind.isPresent()) {
            joinAttempts.recordSuccess(source);
            if (kind.get() != RegisteredTerminalService.CodeKind.REKEY) {
                return new EnterResponse("CHOOSE", null, null, null, null, null, kind.get().name(), null);
            }
            return enrollOrThrow(code, RegisteredTerminalService.Choice.REGISTER, null, source, now);
        }
        Optional<CounterShiftService.Joined> joined;
        try {
            joined = shifts.join(code);
        } catch (CounterShiftService.ShiftFullException ex) {
            throw full();
        }
        if (joined.isEmpty()) {
            joinAttempts.recordFailure(source, now);
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                    "コードが違います。事務所のパソコンで出したコードを確かめてください");
        }
        joinAttempts.recordSuccess(source);
        CounterShiftService.Joined j = joined.get();
        log.info("counter device joined shift by code device={} mode={}", j.device().id(), j.mode());
        return new EnterResponse("OPEN", j.plainCode(), j.device().deviceName(), j.mode(), null, null, null, true);
    }

    /** 登録のコードを使う（草稿 v2 の B「この端末をどう使いますか？」・C「名前」） */
    @PostMapping("/enroll")
    public EnterResponse enroll(@RequestBody(required = false) EnrollRequest body, HttpServletRequest http) {
        String source = CompanyLookupController.clientIp(http);
        long now = clock.getAsLong();
        requireAllowed(source, now);
        RegisteredTerminalService.Choice choice = body != null && "REGISTER".equals(body.choice())
                ? RegisteredTerminalService.Choice.REGISTER : RegisteredTerminalService.Choice.TODAY;
        return enrollOrThrow(body == null ? null : body.code(), choice, body == null ? null : body.name(), source, now);
    }

    private EnterResponse enrollOrThrow(String code, RegisteredTerminalService.Choice choice, String name,
                                        String source, long now) {
        try {
            CounterShiftService.Entry e = shifts.enroll(code, choice, name);
            joinAttempts.recordSuccess(source);
            return toResponse(e);
        } catch (RegisteredTerminalService.NoSuchCodeException ex) {
            joinAttempts.recordFailure(source, now);
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, ex.getMessage());
        } catch (RegisteredTerminalService.DuplicateNameException ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, ex.getMessage());
        } catch (RegisteredTerminalService.NotAllowedException ex) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, ex.getMessage());
        } catch (IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, ex.getMessage());
        } catch (CounterShiftService.ShiftFullException ex) {
            throw full();
        }
    }

    private static EnterResponse toResponse(CounterShiftService.Entry e) {
        RegisteredTerminalService.Enrolled en = e.enrolled();
        String key = en == null ? null : en.plainKey();
        String terminalName = en == null ? null : en.name();
        if (e.status() == CounterShiftService.EntryStatus.WAITING) return EnterResponse.waiting(key, terminalName);
        CounterShiftService.Joined j = e.joined();
        boolean todayOnly = j.issued().device() != null && en != null && en.todayOnly();
        if (terminalName == null && !todayOnly) terminalName = j.device().deviceName();
        return new EnterResponse("OPEN", j.plainCode(), j.device().deviceName(), j.mode(), key, terminalName, null, todayOnly);
    }

    private void requireAllowed(String source, long now) {
        if (!joinAttempts.allowed(source, now)) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "間違いが続いたので、5 分ほど待ってからもう一度入れてください");
        }
    }

    private static ResponseStatusException full() {
        return new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                "今日の受付に入れる端末が上限に達しました。事務所に声をかけてください");
    }

    public record PollRequest(String agentNote) {}

    /**
     * 応答は {@code @JsonInclude(ALWAYS)}。
     * {@code spring.jackson.default-property-inclusion=non_null} のせいで
     * <b>{@code {"session": null}} が {@code {}} に化ける</b>ので、
     * iPad 側が「鍵が無い ＝ 通信が壊れた」と読めるように常に出す。
     */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record PollResponse(CounterSessionService.ClaimedSession session, String deviceName,
                               /** PC の「いま更新」の依頼番号（無ければ null・2026-10-27） */
                               String reloadRequestId) {}

    private PollResponse pollResponse(CounterSessionService.ClaimedSession session, CounterDeviceService.VerifiedDevice device) {
        return new PollResponse(session, device.deviceName(), devices.reloadRequestFor(device.id(), java.time.Instant.now()));
    }

    public record ConfirmRequest(UUID sessionId,String submittedJson,String step,String operatorDocumentChoiceVersion,String seenDetailsRev,
                                 /* 特典の新版がこの後すぐ出て、まだ選んでいない（古い iPad は送らない＝null） */ Boolean perkPending) {
        public ConfirmRequest(UUID sessionId,String submittedJson,String step) {this(sessionId,submittedJson,step,null,null,null);}
        public ConfirmRequest(UUID sessionId,String submittedJson,String step,String operatorDocumentChoiceVersion) {this(sessionId,submittedJson,step,operatorDocumentChoiceVersion,null,null);}
    }
    /**
     * {@code knownVersion} は「私がいま画面に出している版」。便3 後半の長ポーリング用。
     *
     * <p><b>省くと今までどおり即答する</b> —— 前端と後端は別々に配布されるので、
     * 古い前端が新しい後端を叩いても壊れてはいけない。</p>
     */
    public record SessionRefRequest(UUID sessionId, String knownVersion) {}
    /**
     * 段を進める。{@code submittedJson} は<b>任意</b> —— 付いていれば客の申告も一緒に残す
     * （大王 2026-09-19 の死鎖対応。{@code /confirm} は受付を終わらせるので途中で呼べない）。
     */
    public record StepRequest(UUID sessionId,String step,String submittedJson,String operatorDocumentChoiceVersion) {
        public StepRequest(UUID sessionId,String step,String submittedJson) {this(sessionId,step,submittedJson,null);}
    }
    public record SignatureRequest(UUID sessionId, String imagePngBase64, String strokeJson,
                                   Integer imageWidth, Integer imageHeight,
                                   Integer pointCount, Integer strokeCount, Integer durationMs,
                                   Boolean hasPressure, String inputKind,
                                   Long signedTotal, String displayJson,
                                   /** 「同意して送信」を押したときに iPad が出していた同意文案の版 */
                                   String consentVersion) {}

    /**
     * 接客中の 1 件を読むだけの応答。{@code session} は常に出す（poll と同じ理由）。
     *
     * <p>{@code ended} は「頼まれた受付がもう接客中ではない」ときだけ語が入る
     * （{@code CANCELLED} / {@code SUSPENDED} / {@code COMPLETED} …）。
     * <b>これが無いと iPad は「無い」の理由を知れず</b>、取消（裁定 4-3）と
     * 一時中断（裁定 62-5a）を区別できない。</p>
     */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record CurrentResponse(CounterSessionService.ClaimedSession session, String ended,
                                  CounterSessionService.IntakeReading idDocument, String version,
                                  Long autoCloseInMs,
                                  /** 3-10: この受付より前に来たことがある客か（確認頁の挨拶だけに使う）。客が付いていない・読めない＝null */
                                  Boolean greetReturning,
                                  /** 裁定 280〔仮番〕: 口コミのお願い FULL / SMALL / NONE。確定後の待ち（AWAITING_PC）と完了（COMPLETED）だけ。他・読めない＝null */
                                  String reviewAsk,
                                  /** 同上のリンク（QR は iPad が自分で作る・外の生成サービスへ送らない）。reviewAsk が FULL/SMALL のときだけ */
                                  String reviewUrl,
                                  /** 裁定 306〔仮番〕第③便: 価格のお知らせ（mode=ASK カード／CHIP 受取中の札）。確定後の待ち（AWAITING_PC）だけ。出さない・読めない＝null */
                                  com.scrapmetalrecycling.service.PriceNotifyConsentService.View priceNotify) {
        /** 旧い呼び手（試験）向け */
        public CurrentResponse(CounterSessionService.ClaimedSession session, String ended,
                               CounterSessionService.IntakeReading idDocument, String version,
                               Long autoCloseInMs, Boolean greetReturning) {
            this(session, ended, idDocument, version, autoCloseInMs, greetReturning, null, null, null);
        }

        /** 旧い呼び手（試験）向け（裁定 280 まで） */
        public CurrentResponse(CounterSessionService.ClaimedSession session, String ended,
                               CounterSessionService.IntakeReading idDocument, String version,
                               Long autoCloseInMs, Boolean greetReturning, String reviewAsk, String reviewUrl) {
            this(session, ended, idDocument, version, autoCloseInMs, greetReturning, reviewAsk, reviewUrl, null);
        }
    }

    public record IdDocumentRequest(UUID sessionId,String side,String mime,String imageBase64,String docType,
                                    CounterSessionService.DocumentSourceContext sourceContext) {
        public IdDocumentRequest(UUID sessionId,String side,String mime,String imageBase64,String docType) {
            this(sessionId,side,mime,imageBase64,docType,null);
        }
    }

    /** {@code intakeId} は iPad が握らなくてよいが、現場で不具合を追うときの唯一の手掛かり。 */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record IdDocumentResponse(long intakeId, String status) {}

    /**
     * 生存報告 + 仕事の引き取り。仕事が無ければ<b>サーバー側で最大 25 秒待つ</b>（長ポーリング）。
     *
     * <p>待つ理由は速さ。巡回だけだと押してから iPad が光るまで 0〜3 秒の空待ちが入る。
     * 待っている間に PC がボタンを押せば {@code request()} が待ち手を起こし、その場で渡す。</p>
     *
     * <p>⚠️ 心跳は<b>待ち始めに 1 回だけ</b>。待っている間 {@code last_seen_at} は進まないので、
     * 待ち時間は {@link CounterSessionService#maxLongPollMillis()} で必ず頭を押さえる ——
     * 超えると端末は生きているのに画面が「オフライン」になる。</p>
     */
    @PostMapping("/poll")
    public DeferredResult<ResponseEntity<PollResponse>> poll(
            HttpServletRequest http, @RequestBody(required = false) PollRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        devices.touch(device.id(), body == null ? null : body.agentNote());
        devices.noteSighting(device.id(), CompanyLookupController.clientIp(http));

        long waitMs = Math.min(waitMillis, sessions.maxLongPollMillis());
        DeferredResult<ResponseEntity<PollResponse>> deferred =
                new DeferredResult<>(waitMs, () -> noSession(device));

        // ① その場に仕事があれば引き取る
        Optional<CounterSessionService.ClaimedSession> claimed = sessions.claimPending(device.id());
        if (claimed.isPresent()) {
            deferred.setResult(ResponseEntity.ok(pollResponse(claimed.get(), device)));
            return deferred;
        }

        // ② 待ち手を登録。決着は gate の中でだけ動かす —— 起こす側は依頼者のスレッドなので、
        //    2 つの依頼が同時に来ても二重に引き取らない
        final Object gate = new Object();
        final boolean[] settled = { false };
        final long claimDeadline = clock.getAsLong() + waitMs - CLAIM_CUTOFF_MS;
        Runnable waiter = () -> {
            synchronized (gate) {
                if (settled[0] || clock.getAsLong() > claimDeadline) return;
                sessions.claimPending(device.id()).ifPresent(s -> {
                    settled[0] = true;
                    deferred.setResult(ResponseEntity.ok(pollResponse(s, device)));
                });
            }
        };
        deferred.onTimeout(() -> { synchronized (gate) { settled[0] = true; } });
        deferred.onError(e -> { synchronized (gate) { settled[0] = true; } });
        deferred.onCompletion(() -> sessions.removeWaiter(waiter));
        sessions.addWaiter(waiter);

        // ③ ①と②の隙に入った依頼を取りこぼさないための一度きりの再確認。
        //    これが無いと、その依頼は合図を受け取る相手が居ないまま期限まで沈む
        waiter.run();
        return deferred;
    }

    /**
     * 便3: 客が打っている途中の申告だけを控える（停筆 1 秒ごと・段は動かさない）。
     *
     * <p>これが無いと、客が打った字は<b>頁を離れる時と署名の時</b>までブラウザの中にしか無い。
     * 操作員には見えず、iPad が落ちれば消え、前端の差し替えも接客が終わるまで待たされる。</p>
     *
     * <p>⚠️ <b>{@code /step} と分けてある理由</b>: あちらの引数は「これから入る段」で
     * <b>一つ前の段の時刻列</b>へ刻む。段を動かさない目的であちらを呼ぶと、
     * 「{@code step} という名前が 3 つ目の意味を持つ」ことになる。</p>
     */
    @PostMapping("/declared")
    public ResponseEntity<Void> declared(HttpServletRequest http, @RequestBody DeclaredRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        sessions.saveDeclared(body.sessionId(), device.id(), body.declaredJson());
        return ResponseEntity.noContent().build();
    }

    public record DeclaredRequest(UUID sessionId, String declaredJson) {}

    /* 車牌の格を書く口（/plate）は外した —— 客は OCR で車号を入れない。係員が PC で入れる（大王 2026-10-18・#929） */

    /** 客が「同意して送信」を押した。 */
    @PostMapping("/confirm")
    public ResponseEntity<Void> confirm(HttpServletRequest http, @RequestBody ConfirmRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        // body.step() は「たった今終わった段」（下の /step とは意味が反対・§7.2d-2）
        sessions.confirm(body.sessionId(),device.id(),body.submittedJson(),body.step(),body.operatorDocumentChoiceVersion(),body.seenDetailsRev(),Boolean.TRUE.equals(body.perkPending()));
        return ResponseEntity.noContent().build();
    }

    /** 拆単: 同じ方の確認で客が「違います（別の方です）」を押した（PC へ知らせるだけ） */
    @PostMapping("/split-not-same")
    public ResponseEntity<Void> splitNotSame(HttpServletRequest http, @RequestBody SplitNotSameRequest body) {
        sessions.markSplitNotSame(body.sessionId(), requireDevice(http).id());
        return ResponseEntity.noContent().build();
    }

    public record SplitNotSameRequest(UUID sessionId) {}

    /**
     * 接客中の 1 件を<b>読むだけ</b>（引き取らない）。
     *
     * <p>iPad は受付を引き取ると長ポーリングを止める（二重に引き取らないため）。
     * だが接客中も PC は明細を送ってくるので、見せる内容が変わったかを
     * 軽く見に来る口が要る。{@code /poll} と分けてあるのは、
     * こちらに引き取りの副作用を持たせないため。</p>
     */
    @PostMapping("/session")
    public DeferredResult<ResponseEntity<CurrentResponse>> current(
            HttpServletRequest http, @RequestBody(required = false) SessionRefRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        devices.touch(device.id(), null);

        UUID asked = body == null ? null : body.sessionId();
        String known = body == null ? null : body.knownVersion();

        CurrentResponse now = snapshot(device.id(), asked);

        /* 版を名乗ってこない前端（＝古い版）には今までどおり即答する。
           中身が既に違うなら待つ理由が無いので、これも即答。 */
        if (known == null || known.isBlank() || !known.equals(now.version())) {
            DeferredResult<ResponseEntity<CurrentResponse>> immediate = new DeferredResult<>();
            immediate.setResult(ResponseEntity.ok(now));
            return immediate;
        }

        /* ここから待つ。⚠️ 上限は poll と同じ {@link CounterSessionService#maxLongPollMillis()}
           で必ず押さえる —— 心跳は各要求に相乗りしているので、待っている間
           last_seen_at は進まない。超えると端末は生きているのに「オフライン」になる。 */
        long waitMs = Math.min(waitMillis, sessions.maxLongPollMillis());
        DeferredResult<ResponseEntity<CurrentResponse>> deferred =
                new DeferredResult<>(waitMs, () -> ResponseEntity.ok(now));

        final Object gate = new Object();
        final boolean[] settled = { false };
        Runnable waiter = () -> {
            synchronized (gate) {
                if (settled[0]) return;
                CurrentResponse fresh = snapshot(device.id(), asked);
                if (known.equals(fresh.version())) return;   // まだ同じ物 —— 起きない
                settled[0] = true;
                deferred.setResult(ResponseEntity.ok(fresh));
            }
        };
        deferred.onTimeout(() -> { synchronized (gate) { settled[0] = true; } });
        deferred.onError(e -> { synchronized (gate) { settled[0] = true; } });
        AtomicReference<ScheduledFuture<?>> recheck = new AtomicReference<>();
        deferred.onCompletion(() -> { sessions.removeWaiter(waiter); cancel(recheck.get()); });
        sessions.addWaiter(waiter);

        /* 🔴 <b>起こし忘れの保険</b>（大王 2026-10-10「PC で操作して OCR の iPad に出るまで 25 秒」）。
           {@code counter_sessions} を書く道は 12 のサービスに散っていて、{@code wakeWaitersAfterCommit} を
           呼ぶのは一部だけ（本番 10-10: 会社の指定・受け取り時の申告の転記は呼んでいなかった）。
           呼び忘れた道で中身が変わると、iPad は期限（25 秒）まで古い画面のまま待っていた。
           道ごとに足して回る形は次の 1 本でまた漏れるので、<b>待っている側が短い間隔で自分から見直す</b>。
           見るのは即答と同じ写し（{@link #snapshot}）で、版が変わったときだけ返す —— 空振りでは iPad を起こさない。
           起こされる道（従来どおり）はこれまでどおり即座に返る。 */
        if (recheckMillis > 0) {
            recheck.set(RECHECK.scheduleWithFixedDelay(() -> {
                if (deferred.isSetOrExpired()) { cancel(recheck.get()); return; }
                try {
                    waiter.run();
                } catch (RuntimeException e) {
                    // 1 回読めなくても待ちは続ける（期限で必ず返る）。客の前の画面は変えない
                    log.debug("counter session recheck failed type={}", e.getClass().getSimpleName());
                }
            }, recheckMillis, recheckMillis, TimeUnit.MILLISECONDS));
        }

        /* 登録と最初の読みの隙に入った更新を取りこぼさないための一度きりの再確認
           （poll と同じ理由・これが無いとその更新は合図の相手が居ないまま期限まで沈む）。 */
        waiter.run();
        return deferred;
    }

    private static void cancel(ScheduledFuture<?> future) {
        if (future != null) future.cancel(false);
    }

    /**
     * iPad に見せる 1 枚の写し。<b>即答する道と、起こされて答える道が同じ物を作る</b>ように
     * 1 か所へ寄せてある —— 2 か所に書くと、片方だけ項目が増えた日に
     * 「待っていると出ないが、再読込すると出る」という追えない不具合になる。
     */
    private CurrentResponse snapshot(UUID deviceId, UUID asked) {
        CounterSessionService.ClaimedSession live = sessions.currentForDevice(deviceId).orElse(null);

        // 「今もっている受付がどうなったか」を聞かれていて、それがもう接客中でないなら
        // 理由を返す。⚠️ 生きている受付と同じ id なら ended は出さない（二重に語らない）。
        String ended = null;
        if (asked != null && (live == null || !asked.equals(live.id()))) {
            ended = sessions.outcomeOf(asked, deviceId).orElse("GONE");
        }
        // 読み取り結果は<b>生きている受付の分だけ</b>返す。終わった受付の写しを
        // 設備資格から覗けてはいけない（裁定 B-12）。
        CounterSessionService.IntakeReading reading = live == null || CounterSessionService.saleDisplay(live.displayJson())
                ? new CounterSessionService.IntakeReading("NONE", null, null)
                : sessions.readingFor(live.id(), deviceId);

        /* 🔴 版は<b>応答に載る項目を全部</b>通すこと。載っているのに通していない項目は、
           変わっても iPad が起きない（古い画面のまま黙って待ち続ける）。
           `CounterSessionVersionWiringTest` が record の要素と突き合わせて釘を刺している。 */
        String awaitingDisplayFingerprint = CounterSessionService.AWAITING_PC.equals(ended)
                ? sessions.awaitingDisplayFingerprint(asked, deviceId) : null;
        // 🔴 確認済みの買取は COMPLETED なので live が無い（ended=AWAITING_PC）。秒読みはその受付の分を返す ——
        //    live だけ見ると買取の iPad に秒読みが出ず、印刷を出しても長ポーリングが起きない
        UUID closing = live != null ? live.id() : CounterSessionService.AWAITING_PC.equals(ended) ? asked : null;
        String autoCloseAt = closing == null ? null
                : sessions.autoCloseAt(closing).map(Object::toString).orElse(null);
        // 3-10: 確認頁の挨拶（以前にも来た客か）。受付ごとに一度だけ数え、客が替われば数え直す（サービス側で控える）
        Boolean greetReturning = live == null ? null : sessions.greetReturningFor(live.id());
        // 裁定 280〔仮番〕: 確定して PC を待つ間（明細の表の席）と完了の画面（角の小さい QR）だけ。受付の中は出さない
        boolean reviewPhase = CounterSessionService.AWAITING_PC.equals(ended) || "COMPLETED".equals(ended);
        String reviewAsk = reviewAsks == null || !reviewPhase ? null : reviewAsks.askFor(asked);
        String reviewUrl = com.scrapmetalrecycling.service.CounterReviewAskService.FULL.equals(reviewAsk)
                || com.scrapmetalrecycling.service.CounterReviewAskService.SMALL.equals(reviewAsk) ? reviewAsks.reviewUrl() : null;
        // 裁定 306〔仮番〕第③便: 確定して PC を待つ間（明細の表の席・見出しの札）だけ。完了の画面には出さない
        com.scrapmetalrecycling.service.PriceNotifyConsentService.View priceNotify =
                this.priceNotify == null || !CounterSessionService.AWAITING_PC.equals(ended) ? null : this.priceNotify.viewFor(asked);
        String version = CounterSessionVersion.of(
                live == null ? null : live.id().toString(),
                live == null ? null : live.step(),
                live == null ? null : live.displayJson(),
                live == null ? null : live.consentVersion(),
                live == null ? null : live.receptionMode(),
                live == null || live.verificationId() == null ? null : live.verificationId().toString(),
                live == null || live.expiresAt() == null ? null : live.expiresAt().toString(),
                live == null || live.testMode() == null ? null : live.testMode().toString(),
                live == null || live.printed() == null ? null : live.printed().toString(),
                ended,
                reading.status(), reading.name(), reading.address(),
                reading.returning() == null ? null : reading.returning().phone(),
                reading.returning() == null ? null : reading.returning().companyPhone(),
                reading.returning() == null ? null : reading.returning().plateRegion(),
                reading.returning() == null ? null : reading.returning().plateClass(),
                reading.returning() == null ? null : reading.returning().plateKana(),
                reading.returning() == null ? null : reading.returning().plateNo(),
                reading.returning() == null ? null : reading.returning().address(),
                reading.returning() == null ? null : reading.returning().occupation(),
                reading.intakeId() == null ? null : reading.intakeId().toString(), reading.intakeSha256(),
                /* 🔴 確認済みで PC を待っている間は、受付の中身が応答に載らない（live==null）。PC の明細の送り直しで
                   iPad の長ポーリングを起こすため、その受付の明細の指紋を版へ足す（Q-20261008-19）。
                   待っていない間は null なので、他の経路の版は動かない */
                awaitingDisplayFingerprint,
                // 印刷を出した・再表示した（閉じる時刻が刻まれた／刻み直された）ら iPad を起こして秒読みを始めさせる
                autoCloseAt,
                // 3-10: PC が客を付けた・付け替えたら挨拶が変わる —— iPad を起こす
                greetReturning == null ? null : greetReturning.toString(),
                // 裁定 280〔仮番〕: リンクを設定した・回数が満ちた —— iPad を起こす
                reviewAsk, reviewUrl,
                // 裁定 306〔仮番〕第③便: 客が ON/OFF にした・PC が止めた・聞いた —— iPad を起こす
                priceNotify == null ? null : priceNotify.mode(),
                priceNotify == null ? null : priceNotify.state(),
                priceNotify == null ? null : priceNotify.phoneMasked());
        return new CurrentResponse(live, ended, reading, version,
                closing == null ? null : sessions.autoCloseInMs(closing), greetReturning, reviewAsk, reviewUrl, priceNotify);
    }

    /**
     * 客が台に置いた証件を預かる（便6）。
     *
     * <h2>なぜ「預かり」へ入れるのか</h2>
     *
     * <p>この時点で顧客が決まっているとは限らない —— 初めての客も、
     * 車で来なかった客（0 番）も、まだ誰でもない。V77 の預かりは
     * <b>まさにその状態の写し</b>のために作られた置き場なので、
     * 顧客が居る便も居ない便も<b>同じ 1 本の道</b>を通す。
     * 顧客が決まったら {@code attach} が正式な写しへ移し、読み取り結果ごと引き継ぐ。</p>
     *
     * <p>⚠️ 保存した瞬間に読み取りが走る（{@code Target.INTAKE}）。
     * 紐付けを待っていては iPad の予填に間に合わない。</p>
     *
     * <p>⚠️ 出どころは {@code COUNTER} ——「客が自分で置いた」を
     * 「操作員がファイルを選んだ」と混ぜない（V102）。</p>
     */
    @PostMapping("/id-document")
    @Transactional
    public ResponseEntity<IdDocumentResponse> idDocument(HttpServletRequest http,
                                                        @RequestBody IdDocumentRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        // 先に「この受付は本当にこの端末のものか」を確かめる —— 保存してから
        // 「違った」と判ると、持ち主の分からない写しが 1 枚残る
        CounterSessionService.LiveContext ctx =
                sessions.liveContext(body.sessionId(), device.id());
        sessions.requireDocumentSourceContext(body.sessionId(),device.id(),body.sourceContext());

        // iPad 自身は誰でもない。責任者はこの受付を送った操作員（監査にその名前が残る）
        CurrentActor actor = new CurrentActor(
                ctx.operatorId(), null, ctx.operatorName(), null, Set.of());

        long intakeId = intake.save(ctx.plateNo(), body.side(), body.mime(), body.imageBase64(),
                body.docType(), CustomerIdDocumentService.SOURCE_COUNTER, actor, null);
        if(body.sourceContext()==null) sessions.attachIntake(body.sessionId(),device.id(),intakeId);
        else sessions.attachIntake(body.sessionId(),device.id(),intakeId,body.sourceContext());
        sessions.markIntakeIfTest(body.sessionId(), intakeId);   // テストの回なら写しに印（V123）
        // 読み取りはこの後 非同期で走る。結果は /session の idDocument に出る
        return ResponseEntity.ok(new IdDocumentResponse(intakeId, "PENDING"));
    }

    /** {@code persona}: {@code NEW}（初めての客・既定）／{@code RETURNING}（前に来たテストの客）。古い端末は持たない＝NEW */
    public record TestScanRequest(UUID sessionId, String persona) {}

    /**
     * 模擬スキャン（テスト用の受付コードで入った受付だけ）。実際のスキャナも OCR も使わず、合成の証件を読み取り済みで預ける。
     * <b>判定はサーバーが受付の test_mode を読んで行う</b>（営業の回は 409）。本文に test の申告を持たない。
     */
    @PostMapping("/test-scan")
    public ResponseEntity<IdDocumentResponse> testScan(HttpServletRequest http, @RequestBody TestScanRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        var result = testScans.scan(body.sessionId(), device.id(), CounterTestScanService.Persona.of(body.persona()));
        return ResponseEntity.ok(new IdDocumentResponse(result.intakeId(), result.status()));
    }

    /**
     * 客が署名を書き終えた（裁定 15）。
     *
     * <p>⚠️ ここは<b>保存だけ</b>。段を進めるのは {@code /step}、受付を終えるのは
     * {@code /confirm}。1 つにまとめると「署名は保存できたが段が進まなかった」
     * ときにどちらが起きたのか判らなくなる。</p>
     */
    @PostMapping("/signature")
    public ResponseEntity<Void> signature(HttpServletRequest http, @RequestBody SignatureRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        boolean quick=sessions.isCorporateQuick(body.sessionId());
        String signatureDisplay=quick?com.scrapmetalrecycling.service.CounterQuickVisitService.sanitizeDisplay(body.displayJson(),
                sessions.currentForDevice(device.id()).filter(s->s.id().equals(body.sessionId()))
                        .map(s->com.scrapmetalrecycling.service.CounterQuickVisitService.parse(s.displayJson()).path("company").path("name").asText())
                        .orElseThrow(()->new IllegalStateException("本次の快速署名の受付がありません"))).toString():body.displayJson();
        signatures.save(new CounterSignatureService.SaveCommand(
                body.sessionId(), device.id(),
                body.imagePngBase64(), body.strokeJson(),
                body.imageWidth() == null ? 0 : body.imageWidth(),
                body.imageHeight() == null ? 0 : body.imageHeight(),
                body.pointCount() == null ? 0 : body.pointCount(),
                body.strokeCount() == null ? 0 : body.strokeCount(),
                body.durationMs() == null ? 0 : body.durationMs(),
                Boolean.TRUE.equals(body.hasPressure()),
                body.inputKind(), body.signedTotal(), signatureDisplay,
                quick?"counter-quick-signature-v1":body.consentVersion()));
        return ResponseEntity.noContent().build();
    }

    /** 販売の確認＋署名（V134・大王 2026-10-06）。買取は {@code /confirm} が同じ印を控える */
    public record SaleConfirmRequest(UUID sessionId, String rev, Long total, String imagePngBase64,
                                     Integer imageWidth, Integer imageHeight, Integer pointCount, Integer strokeCount) {}

    /**
     * 客が販売明細を確認して署名した。<b>印刷は止めない</b>（門を作らない）。確認後の iPad は PC が閉じるまで明細を出し続ける。
     * 版・合計が PC の最新と違えば 409（客は新しい明細を見て確認し直す）。
     */
    @PostMapping("/detail-confirmation")
    public ResponseEntity<Void> detailConfirmation(HttpServletRequest http, @RequestBody SaleConfirmRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        sessions.confirmSaleDetails(body.sessionId(), device.id(), body.rev(), body.total(),
                com.scrapmetalrecycling.service.CounterDetailConfirmations.decodeSignature(
                        body.imagePngBase64(), body.imageWidth(), body.imageHeight(),
                        body.pointCount(), body.strokeCount()));
        return ResponseEntity.noContent().build();
    }

    /** OCR 平板 v3.2 T3b ③: 客が「証明書がない」を押した —— PC へ知らせるだけ（道は操作員が選ぶ） */
    @PostMapping("/id-exit-request")
    public ResponseEntity<Void> idExitRequest(HttpServletRequest http, @RequestBody SessionRefRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        sessions.requestIdExit(body.sessionId(), device.id());
        return ResponseEntity.noContent().build();
    }

    /**
     * 平板の今の様子（OCR iPad 流程改版 第②便）: 頁・読めなかった 3 回・カメラ不可・電話住所の欠け・「車が違う」。
     * PC のタブに角標を出す材料だけで、受付の段も display も動かさない。平板は失敗しても黙って続ける（客を止めない）。
     */
    @PostMapping("/tablet-notice")
    public ResponseEntity<Void> tabletNotice(HttpServletRequest http, @RequestBody TabletNoticeRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        if (tabletNotices == null) return ResponseEntity.noContent().build();
        tabletNotices.report(body.sessionId(), device.id(), body.page(), body.flags(), Boolean.TRUE.equals(body.plateNotMine()));
        return ResponseEntity.noContent().build();
    }

    /**
     * 裁定 280〔仮番〕: iPad が口コミのお願いの大きい画面を 3 秒出した。受付と客に刻む（二度数えない）。
     * 失敗しても iPad は黙って続ける（客を止めない）。
     */
    @PostMapping("/review-shown")
    public ResponseEntity<Void> reviewShown(HttpServletRequest http, @RequestBody SessionRefRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        if (reviewAsks != null) reviewAsks.markFullShown(body.sessionId(), device.id());
        return ResponseEntity.noContent().build();
    }

    /** 裁定 306〔仮番〕第③便: 客が押したスイッチ。textVersion＝画面に出していた文言の版 */
    public record PriceNotifyRequest(UUID sessionId, Boolean on, String textVersion) {}

    /**
     * 裁定 306〔仮番〕第③便: iPad が価格のお知らせのカードを 5 秒出しきった（特典の層に覆われていた時間は数えない）。
     * 受付ごとに 1 回だけ「聞いた」を残す。失敗しても iPad は黙って続ける（客を止めない）。
     */
    @PostMapping("/price-notify-shown")
    public ResponseEntity<Void> priceNotifyShown(HttpServletRequest http, @RequestBody SessionRefRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        if (priceNotify != null) priceNotify.markAsked(body.sessionId(), device.id());
        return ResponseEntity.noContent().build();
    }

    /** 裁定 306〔仮番〕第③便: 客本人がスイッチを押した（同じ状態への再送は何もしない）。返すのは今の状態 */
    @PostMapping("/price-notify")
    public com.scrapmetalrecycling.service.PriceNotifyConsentService.View priceNotifySet(
            HttpServletRequest http, @RequestBody PriceNotifyRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        if (priceNotify == null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "PRICE_NOTIFY_UNAVAILABLE");
        if (body == null || body.on() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ON_REQUIRED");
        return priceNotify.setFromIpad(body.sessionId(), device.id(), body.on(), body.textVersion());
    }

    /** 裁定 306〔仮番〕第③便: 保存の結果が分からなかった iPad が 1 回だけ読み直す */
    @PostMapping("/price-notify-state")
    public com.scrapmetalrecycling.service.PriceNotifyConsentService.View priceNotifyState(
            HttpServletRequest http, @RequestBody SessionRefRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        if (priceNotify == null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "PRICE_NOTIFY_UNAVAILABLE");
        return priceNotify.stateForSession(body.sessionId(), device.id());
    }

    public record TabletNoticeRequest(UUID sessionId, String page, java.util.List<String> flags, Boolean plateNotMine) {}

    /**
     * 法人の「会社名の確認」（大王 2026-10-18・草稿 v2）: 客の「はい、次へ」(CONFIRM)／「違います」(DISPUTE)／「自分で直す」(EDIT)。
     * EDIT は直した名をそのまま顧客主档へ書く（旧名は「以前の名前」へ）。判定は {@code CounterCompanyCheckService}。
     */
    @PostMapping("/company-check")
    public ResponseEntity<Void> companyCheck(HttpServletRequest http, @RequestBody CompanyCheckRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        if (companyChecks == null) throw new IllegalStateException("会社名の確認を受け付けられません");
        companyChecks.customerAction(body.sessionId(), device.id(), body.action(), body.expectedName(), body.name());
        return ResponseEntity.noContent().build();
    }

    public record CompanyCheckRequest(UUID sessionId,
                                      com.scrapmetalrecycling.service.CounterCompanyCheckService.Action action,
                                      String expectedName, String name) {}

    /** 客が「私ではありません」を押した（裁定 28-2）。 */
    @PostMapping("/reject")
    public ResponseEntity<Void> reject(HttpServletRequest http, @RequestBody SessionRefRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        sessions.reject(body.sessionId(), device.id());
        return ResponseEntity.noContent().build();
    }

    /** 段が進んだ（PC の受付条へ「いまどこ」を見せるためだけ）。 */
    @PostMapping("/step")
    public ResponseEntity<Void> step(HttpServletRequest http, @RequestBody StepRequest body) {
        CounterDeviceService.VerifiedDevice device = requireDevice(http);
        // body.step() は「これから入る段」（上の /confirm とは意味が反対・§7.2d-2）。
        // ⚠️ 線の上の鍵は両方 `step` のまま —— 前端の契約なので名前は変えない
        sessions.markStep(body.sessionId(),device.id(),body.step(),body.submittedJson(),body.operatorDocumentChoiceVersion());
        return ResponseEntity.noContent().build();
    }

    // ================================================================

    private ResponseEntity<PollResponse> noSession(CounterDeviceService.VerifiedDevice device) {
        return ResponseEntity.ok(pollResponse(null, device));
    }

    /**
     * 資格を照合する。通らなければ 401。
     *
     * <p><b>理由を区別して返さない</b> —— 「その資格は存在するが失効している」を
     * 外から総当たりする相手に教える必要が無い。運用側は
     * {@code counter_devices} の一覧で状態を見る。</p>
     */
    private CounterDeviceService.VerifiedDevice requireDevice(HttpServletRequest http) {
        String code = http.getHeader("X-Counter-Key");
        return devices.verify(code).orElseThrow(() -> {
            // 資格そのものはログに書かない（実質パスワード）
            log.warn("counter agent rejected: invalid or revoked device credential");
            return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です");
        });
    }
}
