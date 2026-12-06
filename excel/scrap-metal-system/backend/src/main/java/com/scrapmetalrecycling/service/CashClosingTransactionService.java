package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CashClosingRequests;
import com.scrapmetalrecycling.dto.CashClosingViews;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.dto.CashCountDenominations;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.CashClosingRepository;
import com.scrapmetalrecycling.mapper.CashControlRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

@Service
public class CashClosingTransactionService {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final List<String> ALL_ACCOUNTS = List.of(
            CashControlService.PETTY, CashControlService.PURCHASE, CashControlService.SAFE);

    private final CashControlService cashControl;
    private final CashClosingRepository closingRepository;
    private final Environment environment;
    private final Clock clock;

    @Autowired
    public CashClosingTransactionService(CashControlService cashControl,
                                         CashClosingRepository closingRepository,
                                         Environment environment,
                                         ObjectProvider<Clock> clocks) {
        this.cashControl = cashControl;
        this.closingRepository = closingRepository;
        this.environment = environment;
        this.clock = clocks.getIfAvailable(Clock::systemUTC);
    }

    /** Test seam for the strict DTO contract's never-called command double. */
    protected CashClosingTransactionService() {
        this.cashControl = null;
        this.closingRepository = null;
        this.environment = null;
        this.clock = null;
    }

    @Transactional
    public CashClosingViews.BaselineResult startBaseline(
            String idempotencyKey, CashClosingRequests.BaselineStart command,
            HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        cashControl.requireClosingAdmin(actor);
        cashControl.requireClosingFundManager(actor);
        if (command == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        String key = cashControl.closingCommandKey("baseline-start", idempotencyKey);
        cashControl.verifyClosingPin(actor, command.getPin());

        CashControlService.ClosingLockContext locked = cashControl.lockClosingAccounts(ALL_ACCOUNTS);
        String reason = cashControl.requireClosingReason(command.getReason());
        var replay = closingRepository.findBaselineApprovalByKey(key);
        if (replay.isPresent()) {
            assertSameBaseline(replay.get(), actor, command, reason);
            return baselineResult();
        }

        LocalDate businessDate = clock.instant().atZone(JST).toLocalDate();
        // 初期基準（冷起動）に月末の条件は課さない。
        //
        // 大王の裁定 2026-09-01:「我每天都要变更总现金…这些钱随时要操作的，
        // 怎么你开发的是月末才可以操作的样子呢」。
        //
        // 元の意図は「移行の起点を自然月の境界へ揃える」だったが、実際には逆に働く:
        // 期初基準は<b>その時点の残高を確定する一点</b>であって期間ではないので、
        // 遅らせるほど「システムに載っていない現金の動き」が積み上がる。
        // 9/1 に本番投入した日が月末でないというだけで 9/30 まで待たせると、
        // その 29 日ぶんの現金移動がどの帳簿にも無いまま「9月の期初」を名乗ることになり、
        // 防ごうとしていた「移行起点が不正確」をこの門自身が作り出す。
        //
        // ⚠️ 月末に紐づくのは<b>金庫の月次締め</b>のほう（会計期間を閉じる動作だから）。
        // ただし V72 以降、それも「数え始めるのを止める」形では実装していない ——
        // 数えるのはいつでもでき、月末でなければ実査（safe-spot-count）として確定する。
        // 月末性は nextTask が START_COUNT を「今日やること」に出すかと、
        // finalizeSafe が両現物箱の日結を要求するか、の 2 か所にだけ残っている。
        // 旧 CASH_SAFE_MONTH_END_REQUIRED は撤去済み（どこからも投げていない）。
        if (environment.getProperty("app.sync-health.vba-enabled", Boolean.class, true)) {
            throw cashControl.businessConflict("CASH_CUTOVER_NOT_READY",
                    "Excel(VBA) 書込みを停止してから初期基準を開始してください");
        }
        requireFreshCutover(locked);

        Long purchaseId = command.getPurchaseCustodianOperatorId();
        Long pettyId = command.getPettyCustodianOperatorId();
        // 同一人が両方の現物箱を持ってよい（大王の裁定 2026-09-01:
        // 「不用分不同人的管理，所有管理者都同时有权限，不然太麻烦了，
        //   每天这些资金都是一个人管理的」）。
        //
        // 旧実装は職務分離（一人が二つの現金箱を握らない）を前提に別人を強制していたが、
        // この会社は毎日ひとりで両方を扱う。実態に無い内部統制を機械で強制すると、
        // 守られるものは何も無く初期設定が始められないだけになる ——「月末だけ」と同じ形。
        // 監査面は担当者の記録・盲点検・承認者の分離（確定は ADMIN）が引き続き担う。
        if (purchaseId == null || pettyId == null
                || closingRepository.findActiveOperator(purchaseId).isEmpty()
                || closingRepository.findActiveOperator(pettyId).isEmpty()) {
            throw cashControl.businessValidation("CASH_BASELINE_CUSTODIANS_INVALID",
                    "現物箱の担当には現役の操作員を指定してください");
        }

        // 期初基準は「<b>前月末までの帳簿を封じる</b>」。運用は当月 1 日から始まる。
        //
        // ⚠️ ここは DB の CHECK 制約（ck_cash_period_cadence）と horizon の算式に挟まれている:
        //   ・SAFE は cadence=MONTHLY で <b>完全な自然月</b>（1日〜月末）でなければ CHECK が拒む
        //   ・現物箱は DAILY で period_start = period_end
        //   ・horizon = 3 口座の period_end が<b>全部同じ</b>ときだけ min(period_end)+1
        // 旧実装は SAFE を「当月1日〜当日」で入れていたため、当日が月末でないと CHECK に落ちる
        // ——コード側の月末門は<b>この制約を踏まないための迂回</b>だった（門を外すだけだと 500）。
        //
        // 前月末で揃えると 3 口座の period_end が一致し、horizon = 当月 1 日になる。
        // 旧実装（月末に実行 → horizon = 翌月 1 日）は、月末まで待った上に
        // <b>さらに翌月まで operational にならない</b> — 大王が 9/1 に設定しても 10/1 まで
        // 使えないという二重の待ちだった。前月末封じならその日から使える。
        LocalDate priorMonthEnd = businessDate.withDayOfMonth(1).minusDays(1);
        LocalDate priorMonthStart = priorMonthEnd.withDayOfMonth(1);
        closingRepository.insertBaselinePeriod(CashControlService.SAFE,
                priorMonthStart, priorMonthEnd, "MONTHLY");
        closingRepository.insertBaselinePeriod(CashControlService.PURCHASE,
                priorMonthEnd, priorMonthEnd, "DAILY");
        closingRepository.insertBaselinePeriod(CashControlService.PETTY,
                priorMonthEnd, priorMonthEnd, "DAILY");
        String aggregateId = baselineAggregateId(businessDate, purchaseId, pettyId);
        closingRepository.insertBaselineApproval(aggregateId, actor.operatorId(), reason, key);
        if (closingRepository.setInitialCustodians(purchaseId, pettyId) != 2) {
            throw new IllegalStateException("Initial drawer custodians changed while baseline locks were held");
        }
        return baselineResult();
    }

    @Transactional
    public Object startCount(String accountCode, String idempotencyKey,
                             CashClosingRequests.StartCount command,
                             HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        String account = requireAccount(accountCode);
        if (command == null || !"COUNT_STARTED".equals(command.getCountState())) {
            throw cashControl.businessValidation("CASH_COUNT_START_CONFIRMATION_REQUIRED",
                    "点検開始の確認が必要です");
        }
        String key = cashControl.closingCommandKey("count-start", idempotencyKey);
        if (account.equals(CashControlService.SAFE)) {
            return startSafeCount(key, actor);
        }
        CashControlService.ClosingLockContext locked =
                cashControl.lockClosingAccounts(List.of(account));
        var replay = closingRepository.findSessionByKey(key);
        if (replay.isPresent()) {
            CashClosingRepository.SessionRow existing = replay.get();
            if (!existing.accountCode().equals(account)
                    || existing.openedByOperatorId() != actor.operatorId()) {
                throw cashControl.businessIdempotencyConflict();
            }
            return new CashClosingViews.ActiveCountSession(existing.id(), 0,
                    CashClosingViews.NextTask.SUBMIT_COUNT,
                    blindActions(existing.accountCode(), existing.openedByOperatorId(), actor,
                            locked.accountStates().get(account), CashClosingViews.NextTask.SUBMIT_COUNT));
        }
        CashControlRepository.AccountState state = locked.accountStates().get(account);
        if (state.pendingHandoverId() != null) {
            throw cashControl.businessConflict("CUSTODY_HANDOVER_PENDING",
                    account + " は引継ぎ完了まで点検を開始できません");
        }
        if (!account.equals(CashControlService.SAFE)
                && !Objects.equals(state.currentCustodianOperatorId(), actor.operatorId())) {
            throw cashControl.closingForbidden("CASH_CUSTODIAN_REQUIRED",
                    "現在の現金箱管理者本人だけが点検を開始できます");
        }

        CashControlService.BusinessServerTime time = closingServerTime();
        CashControlRepository.PeriodState current = locked.periods().get(account);
        LocalDate anchorDate = current == null ? time.businessDate() : current.end();
        if (account.equals(CashControlService.PURCHASE)) {
            List<CashClosingRepository.OutstandingOrderRow> outstanding =
                    closingRepository.outstandingOrders(anchorDate);
            if (!outstanding.isEmpty()) {
                long total = closingRepository.outstandingOrderCount(anchorDate);
                List<Long> ids = outstanding.stream()
                        .map(CashClosingRepository.OutstandingOrderRow::slipId).toList();
                throw new CashControlException(HttpStatus.CONFLICT,
                        "CASH_ORDER_HANDOVER_OUTSTANDING",
                        "現金引渡しが未完了の仕入注文があります",
                        java.util.Map.of("count", total, "slipIds", ids,
                                "truncated", total > ids.size()));
            }
        }
        if (current == null) {
            if (!closingRepository.hasCashActivity(account, time.businessDate())) {
                throw cashControl.businessConflict("CASH_NO_ACTIVITY_NO_CLOSE_REQUIRED",
                        "本日は現金活動がないため日結は不要です");
            }
            throw cashControl.businessConflict("CASH_CUTOVER_NOT_READY",
                    "現金活動に対応する管理期間が見つかりません");
        }
        CashClosingRepository.PeriodDetails period = closingRepository.lockPeriodById(current.id())
                .orElseThrow(() -> cashControl.businessConflict("CASH_PERIOD_NOT_WRITABLE",
                        "点検対象の管理期間が見つかりません"));
        if ((!period.state().equals("BASELINE_REQUIRED")
                && !period.state().equals("OPEN") && !period.state().equals("REOPENED"))
                || time.businessDate().isBefore(period.start())) {
            throw cashControl.businessConflict("CASH_PERIOD_NOT_WRITABLE",
                    account + " の期間は点検を開始できません");
        }
        CashClosingRepository.OpeningSource opening = closingRepository.openingAndSourceSeq(period.id());
        Long expected = null;
        boolean baselineMode = period.state().equals("BASELINE_REQUIRED")
                || (period.state().equals("REOPENED")
                    && "BASELINE_CLOSED".equals(opening.activeCloseState()));
        if (!baselineMode) {
            expected = Math.addExact(opening.openingTotal(),
                    closingRepository.sumOperatingPostings(account, opening.sourceEventSeq(),
                            state.lastEventSeq()));
            if (expected < 0) {
                throw cashControl.businessConflict("CASH_EXPECTED_BALANCE_NEGATIVE",
                        account + " の理論残高が負数のため点検を開始できません");
            }
        }
        UUID sessionId = closingRepository.tryInsertSession(period.id(), state.lastEventSeq(), expected,
                period.version(), actor.operatorId(), key).orElseGet(() -> {
                    CashClosingRepository.SessionRow winner = closingRepository.findSessionByKey(key)
                            .orElseThrow(() -> new IllegalStateException(
                                    "Count session idempotency winner disappeared"));
                    if (!winner.accountCode().equals(account)
                            || winner.openedByOperatorId() != actor.operatorId()) {
                        throw cashControl.businessIdempotencyConflict();
                    }
                    throw cashControl.businessConflict("CASH_COUNT_SESSION_ALREADY_STARTED",
                            "この現金管理期間の点検は既に開始されています");
                });
        if (closingRepository.transitionPeriod(period.id(), period.version(), period.state(),
                "COUNTING", period.activeCloseVersionId()) != 1) {
            throw new IllegalStateException("Cash period changed while its count session was opened");
        }
        return new CashClosingViews.ActiveCountSession(sessionId, 0,
                CashClosingViews.NextTask.SUBMIT_COUNT,
                blindActions(account, actor.operatorId(), actor, state,
                CashClosingViews.NextTask.SUBMIT_COUNT));
    }

    private CashClosingViews.ActiveCountSession startSafeCount(String key, CurrentActor actor) {
        CashControlService.BusinessServerTime time = closingServerTime();
        LocalDate businessDate = time.businessDate();
        Map<String, CashControlRepository.AccountState> states =
                cashControl.lockClosingAccountStates(ALL_ACCOUNTS);
        List<CashClosingRepository.PeriodDetails> related =
                closingRepository.lockSafeRelatedPeriods(businessDate);
        CashClosingRepository.RestrictedCustodyRow restricted =
                closingRepository.lockRestrictedCustody();

        var replay = closingRepository.findSessionByKey(key);
        if (replay.isPresent()) {
            CashClosingRepository.SessionRow existing = closingRepository.lockSession(replay.get().id())
                    .orElseThrow(() -> new IllegalStateException("SAFE count replay session disappeared"));
            if (!CashControlService.SAFE.equals(existing.accountCode())
                    || existing.openedByOperatorId() != actor.operatorId()) {
                throw cashControl.businessIdempotencyConflict();
            }
            return safeSessionProjection(existing, actor, states.get(CashControlService.SAFE));
        }

        List<CashClosingRepository.PeriodDetails> nonTerminalSafePeriods = related.stream()
                .filter(candidate -> CashControlService.SAFE.equals(candidate.accountCode()))
                .filter(candidate -> isNonTerminalPeriod(candidate.state()))
                .toList();
        if (nonTerminalSafePeriods.size() > 1) {
            throw new IllegalStateException("Multiple non-terminal SAFE periods were locked");
        }
        CashClosingRepository.PeriodDetails period = nonTerminalSafePeriods.stream()
                .findFirst().orElse(null);
        // 金庫を数えるのに月末である必要はない（大王の裁定 2026-09-01）。月中に数えたときは
        // 実査（safe-spot-count）で確定し、月末に数えたときは月次確定（safe-finalize）へ進む。
        // ⚠️ 期間そのものは常に<b>完全な自然月</b>（ck_cash_period_cadence）。月中に新規で
        // 期間を開くときも end は月末日にする —— businessDate を入れると CHECK に落ちる。
        boolean monthEndToday = businessDate.equals(businessDate.with(TemporalAdjusters.lastDayOfMonth()));
        LocalDate anchorDate = period == null
                ? businessDate.with(TemporalAdjusters.lastDayOfMonth())
                : period.end();
        LocalDate monthStart = anchorDate.withDayOfMonth(1);
        if (states.get(CashControlService.PETTY).pendingHandoverId() != null
                || states.get(CashControlService.PURCHASE).pendingHandoverId() != null) {
            throw cashControl.businessConflict("CUSTODY_HANDOVER_PENDING",
                    "現金箱の引継ぎ完了後に金庫を数えてください");
        }
        // 両現物箱の日結証跡は「月の帳簿を閉じてよいか」の前提。月中の実査には無関係なので
        // 月末だけ要求する（月末確定 finalizeSafe 側でも改めて検査される）
        if (monthEndToday) {
            requireSafeDrawerPrerequisites(anchorDate);
        }

        if (period == null) {
            LocalDate horizon = closingRepository.findOperationalHorizon();
            if (horizon == null || businessDate.isBefore(horizon)
                    || closingRepository.hasPostingInRange(CashControlService.SAFE,
                    monthStart, businessDate)) {
                throw cashControl.businessConflict("CASH_PERIOD_NOT_WRITABLE",
                        "金庫月結の管理期間を開始できません");
            }
            long previousClose = closingRepository.latestTerminalCloseBefore(
                            CashControlService.SAFE, monthStart)
                    .orElseThrow(() -> cashControl.businessConflict("CASH_CUTOVER_NOT_READY",
                            "金庫の直前確定期間が見つかりません"))
                    .closeVersionId();
            long periodId = closingRepository.insertOperationalSafePeriod(
                    monthStart, anchorDate, previousClose);
            period = closingRepository.lockPeriodById(periodId)
                    .orElseThrow(() -> new IllegalStateException("Inserted SAFE period disappeared"));
        }
        if ((!period.state().equals("BASELINE_REQUIRED") && !period.state().equals("OPEN")
                && !period.state().equals("REOPENED"))
                || businessDate.isBefore(period.start())
                || !period.start().equals(monthStart) || !period.end().equals(anchorDate)) {
            throw cashControl.businessConflict("CASH_PERIOD_NOT_WRITABLE",
                    "金庫の管理期間は点検を開始できません");
        }
        CashControlRepository.AccountState safeState = states.get(CashControlService.SAFE);
        CashClosingRepository.OpeningSource opening = closingRepository.openingAndSourceSeq(period.id());
        Long expected = null;
        boolean baselineMode = period.state().equals("BASELINE_REQUIRED")
                || (period.state().equals("REOPENED")
                    && "BASELINE_CLOSED".equals(opening.activeCloseState()));
        if (!baselineMode) {
            expected = Math.addExact(opening.openingTotal(), closingRepository.sumOperatingPostings(
                    CashControlService.SAFE, opening.sourceEventSeq(), safeState.lastEventSeq()));
            if (expected < 0) {
                throw cashControl.businessConflict("CASH_EXPECTED_BALANCE_NEGATIVE",
                        "金庫の理論残高が負数のため点検を開始できません");
            }
        }
        UUID sessionId = closingRepository.tryInsertSession(period.id(), safeState.lastEventSeq(),
                expected, period.version(), actor.operatorId(), key).orElseThrow(() ->
                cashControl.businessConflict("CASH_COUNT_SESSION_ALREADY_STARTED",
                        "この現金管理期間の点検は既に開始されています"));
        if (closingRepository.transitionPeriod(period.id(), period.version(), period.state(),
                "COUNTING", period.activeCloseVersionId()) != 1) {
            throw new IllegalStateException("SAFE period changed while its count session was opened");
        }
        CashClosingRepository.SessionRow inserted = closingRepository.findSession(sessionId)
                .orElseThrow(() -> new IllegalStateException("Inserted SAFE session disappeared"));
        if (!Objects.equals(inserted.frozenCustodySeq(), restricted.lastCustodySeq())) {
            throw new IllegalStateException("SAFE custody horizon changed while its session was opened");
        }
        return new CashClosingViews.ActiveCountSession(sessionId, 0,
                CashClosingViews.NextTask.SUBMIT_COUNT,
                blindActions(CashControlService.SAFE, actor.operatorId(), actor, safeState,
                        CashClosingViews.NextTask.SUBMIT_COUNT));
    }

    private void requireSafeDrawerPrerequisites(LocalDate businessDate) {
        if (!closingRepository.safeDrawerPrerequisitesSatisfied(businessDate)) {
            throw cashControl.businessConflict("CASH_SAFE_DAILY_CLOSE_INCOMPLETE",
                    "両方の現金箱の日結または日結不要確認を完了してください");
        }
    }

    private boolean isNonTerminalPeriod(String state) {
        return Set.of("BASELINE_REQUIRED", "OPEN", "COUNTING", "VARIANCE_PENDING", "REOPENED")
                .contains(state);
    }

    private CashClosingViews.ActiveCountSession safeSessionProjection(
            CashClosingRepository.SessionRow session, CurrentActor actor,
            CashControlRepository.AccountState safeState) {
        int attempts = closingRepository.attempts(session.id()).size();
        CashClosingRepository.SessionActionRow terminal =
                closingRepository.findSessionAction(session.id()).orElse(null);
        CashClosingViews.NextTask next;
        if (terminal != null && (terminal.actionType().equals("COMPLETED")
                || terminal.actionType().equals("ADJUDICATED"))) {
            next = closingRepository.findCloseBySession(session.id()).isPresent()
                    ? CashClosingViews.NextTask.CLOSED
                    : CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED;
            return new CashClosingViews.ActiveCountSession(session.id(), attempts, next,
                    terminalActions(next, actor));
        }
        next = switch (attempts) {
            case 0 -> CashClosingViews.NextTask.SUBMIT_COUNT;
            case 1 -> CashClosingViews.NextTask.RECOUNT_SECOND;
            case 2 -> CashClosingViews.NextTask.RECOUNT_THIRD;
            default -> CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED;
        };
        return new CashClosingViews.ActiveCountSession(session.id(), attempts, next,
                blindActions(CashControlService.SAFE, session.openedByOperatorId(), actor,
                        safeState, next));
    }

    @Transactional
    public Object submitAttempt(UUID sessionId, String idempotencyKey,
                                CashClosingRequests.CountAttempt command,
                                HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        if (sessionId == null || command == null
                || !"COUNT_CONFIRMED".equals(command.getCountState())
                || command.getDenominations() == null) {
            throw cashControl.businessValidation("CASH_COUNT_VECTOR_INVALID",
                    "点検結果の9金種を明示してください");
        }
        String key = cashControl.closingCommandKey("count-attempt", idempotencyKey);
        CashClosingRepository.SessionRow header = closingRepository.findSession(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));
        String account = header.accountCode();
        Map<String, CashControlRepository.AccountState> states =
                cashControl.lockClosingAccountStates(account.equals(CashControlService.SAFE)
                        ? ALL_ACCOUNTS : List.of(account));
        CashClosingRepository.PeriodDetails period = closingRepository.lockPeriodById(header.periodId())
                .orElseThrow(() -> cashControl.businessConflict("CASH_PERIOD_NOT_WRITABLE",
                        "点検対象の管理期間が見つかりません"));
        CashClosingRepository.SessionRow session = closingRepository.lockSession(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));
        CashControlRepository.AccountState state = states.get(account);

        var replay = closingRepository.findAttemptByKey(key);
        if (replay.isPresent()) {
            CashClosingRepository.AttemptRow existing = replay.get();
            if (!existing.sessionId().equals(sessionId)
                    || existing.countedByOperatorId() != actor.operatorId()
                    || !closingRepository.countVector(existing.id())
                    .equals(command.getDenominations().asOrderedMap())) {
                throw cashControl.businessIdempotencyConflict();
            }
            return attemptResult(session, existing, actor, state);
        }

        if (closingRepository.findSessionAction(sessionId).isPresent()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_TERMINAL",
                    "この点検セッションは既に終了しています");
        }

        if (state.pendingHandoverId() != null) {
            throw cashControl.businessConflict("CUSTODY_HANDOVER_PENDING",
                    account + " は引継ぎ完了まで点検を続行できません");
        }
        if (!account.equals(CashControlService.SAFE)
                && !Objects.equals(state.currentCustodianOperatorId(), actor.operatorId())) {
            throw cashControl.closingForbidden("CASH_CUSTODIAN_REQUIRED",
                    "現在の現金箱管理者本人だけが点検結果を送信できます");
        }
        if (!period.accountCode().equals(account) || !period.state().equals("COUNTING")
                || period.version() != session.periodVersionAtOpen() + 1
                || state.lastEventSeq() != session.frozenEventSeq()
                || closingServerTime().businessDate().isBefore(period.start())) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_STALE",
                    "点検開始後に現金状態が変わったため続行できません");
        }
        List<CashClosingRepository.AttemptRow> previous = closingRepository.attempts(sessionId);
        if (previous.size() >= 3) {
            throw cashControl.businessConflict("CASH_COUNT_ADJUDICATION_REQUIRED",
                    "3回の点検結果が一致しないため管理者裁定が必要です");
        }
        int attemptNo = previous.size() + 1;
        CashCountDenominations vector = command.getDenominations();
        var claimedAttempt = closingRepository.tryInsertAttempt(sessionId, attemptNo, vector.total(),
                actor.operatorId(), key);
        if (claimedAttempt.isEmpty()) {
            CashClosingRepository.AttemptRow winner = closingRepository.findAttemptByKey(key)
                    .orElseThrow(() -> new IllegalStateException(
                            "Count attempt idempotency winner disappeared"));
            if (!winner.sessionId().equals(sessionId)
                    || winner.countedByOperatorId() != actor.operatorId()
                    || !closingRepository.countVector(winner.id()).equals(vector.asOrderedMap())) {
                throw cashControl.businessIdempotencyConflict();
            }
            return attemptResult(session, winner, actor, state);
        }
        long attemptId = claimedAttempt.get();
        vector.asOrderedMap().forEach((denomination, quantity) ->
                closingRepository.insertCountLine(attemptId, denomination, quantity));
        CashClosingRepository.AttemptRow accepted = closingRepository.findAttemptByKey(key)
                .orElseThrow(() -> new IllegalStateException("Inserted count attempt disappeared"));

        Long selectedAttemptId = selectedAttempt(session, previous, accepted, vector.asOrderedMap());
        if (selectedAttemptId == null) {
            CashClosingViews.NextTask next = attemptNo == 1
                    ? CashClosingViews.NextTask.RECOUNT_SECOND
                    : attemptNo == 2 ? CashClosingViews.NextTask.RECOUNT_THIRD
                    : CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED;
            EnumSet<CashClosingViews.AllowedAction> actions = blindActions(
                    session.accountCode(), session.openedByOperatorId(), actor, state, next);
            return new CashClosingViews.BlindAttemptResult(sessionId, attemptNo, next, actions);
        }
        String terminalKey = cashControl.closingCommandKey("count-complete", idempotencyKey);
        if (closingRepository.tryInsertSessionAction(sessionId, "COMPLETED", selectedAttemptId,
                null, actor.operatorId(), null, terminalKey).isEmpty()) {
            throw cashControl.businessIdempotencyConflict();
        }
        return completeCount(session, period, acceptedAttempt(sessionId, selectedAttemptId), actor,
                cashControl.closingCommandKey("count-close", idempotencyKey));
    }

    @Transactional(readOnly = true)
    public CashClosingViews.AdjudicationView adjudication(UUID sessionId,
                                                          HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        cashControl.requireClosingAdmin(actor);
        CashClosingRepository.SessionRow session = closingRepository.findSession(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));
        List<CashClosingRepository.AttemptRow> attempts = closingRepository.attempts(session.id());
        if (attempts.size() != 3 || closingRepository.findSessionAction(session.id()).isPresent()
                || !pairwiseDifferent(attempts)) {
            throw cashControl.businessConflict("CASH_COUNT_ADJUDICATION_NOT_AVAILABLE",
                    "この点検セッションは管理者裁定の対象ではありません");
        }
        List<CashClosingViews.AdjudicationAttempt> views = attempts.stream()
                .map(attempt -> new CashClosingViews.AdjudicationAttempt(attempt.id(),
                        attempt.attemptNo(), CashCountDenominations.fromOrderedMap(
                        closingRepository.countVector(attempt.id())), attempt.countedTotal()))
                .toList();
        EnumSet<CashClosingViews.AllowedAction> actions = EnumSet.of(
                CashClosingViews.AllowedAction.ADJUDICATE_COUNT);
        if (session.accountCode().equals(CashControlService.SAFE)
                || Objects.equals(closingRepository.findCurrentCustodian(session.accountCode()),
                actor.operatorId())) {
            actions.add(CashClosingViews.AllowedAction.CANCEL_COUNT);
        }
        return new CashClosingViews.AdjudicationView(session.id(), views, actions);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public CashClosingViews.VarianceSettlementContext varianceSettlementContext(
            UUID sessionId, HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        cashControl.requireClosingAdmin(actor);
        CashClosingRepository.VarianceLocator locator = closingRepository
                .findVarianceLocator(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));
        CashClosingRepository.SessionRow session = closingRepository.findSession(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));
        if (CashControlService.SAFE.equals(session.accountCode())
                || session.frozenExpectedTotal() == null) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "点検セッションは差異精算の対象ではありません");
        }
        CashClosingRepository.AttemptRow selected = acceptedAttempt(
                session.id(), locator.selectedAttemptId());
        long expected = session.frozenExpectedTotal();
        long actual = selected.countedTotal();
        long variance = Math.subtractExact(actual, expected);
        if (variance == 0) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "点検セッションは差異精算の対象ではありません");
        }

        CashClosingRepository.PeriodDetails period = closingRepository
                .findPeriodById(session.periodId()).orElse(null);
        CashClosingRepository.AccountControlSnapshot account = closingRepository
                .findAccountControlSnapshot(session.accountCode()).orElse(null);
        String blockingReason = varianceSettlementBlockingReason(
                locator, session, selected, period, account,
                closingServerTime().businessDate(), variance);
        Set<CashClosingViews.AllowedAction> allowedActions = blockingReason == null
                ? EnumSet.of(CashClosingViews.AllowedAction.SETTLE_VARIANCE)
                : EnumSet.noneOf(CashClosingViews.AllowedAction.class);
        CashControlViews.OperatorView currentCustodian = account == null
                || account.currentCustodianOperatorId() == null ? null
                : new CashControlViews.OperatorView(account.currentCustodianOperatorId(),
                account.currentCustodianLogin(), account.currentCustodianName());
        return new CashClosingViews.VarianceSettlementContext(session.id(),
                session.accountCode(), variance < 0 ? "SHORTAGE" : "OVERAGE",
                expected, actual, Math.absExact(variance),
                CashCountDenominations.fromOrderedMap(
                        closingRepository.countVector(selected.id())),
                currentCustodian, allowedActions, blockingReason);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public CashClosingViews.SafeFinalizeContext safeFinalizeContext(
            UUID sessionId, HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        cashControl.requireClosingAdmin(actor);
        CashClosingRepository.SafeFinalizeLocator locator = closingRepository
                .findSafeFinalizeLocator(sessionId)
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "点検セッションは確定できません"));
        if (!CashControlService.SAFE.equals(locator.accountCode())) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "SAFE 点検セッションだけが月末確定できます");
        }
        CashClosingRepository.SessionRow session = closingRepository.findSession(sessionId)
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "点検セッションは確定できません"));
        CashClosingRepository.SessionActionRow terminal = closingRepository
                .findSessionAction(session.id())
                .filter(action -> action.actionType().equals("COMPLETED")
                        || action.actionType().equals("ADJUDICATED"))
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "点検結果がまだ確定していません"));
        CashClosingRepository.AttemptRow selected = acceptedAttempt(
                session.id(), terminal.selectedAttemptId());
        CashClosingRepository.PeriodDetails period = closingRepository
                .findPeriodById(session.periodId()).orElse(null);
        CashClosingRepository.AccountControlSnapshot safe = closingRepository
                .findAccountControlSnapshot(CashControlService.SAFE).orElse(null);
        CashClosingRepository.RestrictedCustodyRow custody =
                closingRepository.findRestrictedCustody();

        Long expected = session.frozenExpectedTotal();
        long actual = selected.countedTotal();
        boolean mismatch = expected != null && actual != expected;
        String closeMode = expected == null ? "BASELINE"
                : mismatch ? "OPEN_VARIANCE" : "NO_VARIANCE";
        List<CashClosingViews.SafeEnvelopeContext> envelopes =
                session.frozenCustodySeq() == null ? List.of()
                        : closingRepository.eligibleEnvelopes(session.frozenCustodySeq()).stream()
                        .map(envelope -> new CashClosingViews.SafeEnvelopeContext(
                                envelope.envelopeId(), envelope.sealNo(), envelope.amount()))
                        .toList();
        String blockingReason = safeFinalizeBlockingReason(locator, session, period, safe,
                custody, closingServerTime().businessDate());
        Set<CashClosingViews.AllowedAction> allowedActions = blockingReason == null
                ? EnumSet.of(CashClosingViews.AllowedAction.APPROVE_SAFE_CLOSE)
                : EnumSet.noneOf(CashClosingViews.AllowedAction.class);
        return new CashClosingViews.SafeFinalizeContext(session.id(), CashControlService.SAFE,
                closeMode, mismatch, envelopes, allowedActions, blockingReason);
    }

    @Transactional
    public Object adjudicate(UUID sessionId, String idempotencyKey,
                             CashClosingRequests.Adjudicate command,
                             HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        cashControl.requireClosingAdmin(actor);
        if (command == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        String key = cashControl.closingCommandKey("count-adjudicate", idempotencyKey);
        cashControl.verifyClosingPin(actor, command.getPin());
        String reason = cashControl.requireClosingReason(command.getReason());
        Long selectedId = command.getSelectedAttemptId();
        if (selectedId == null) {
            throw cashControl.businessValidation("CASH_SELECTED_ATTEMPT_REQUIRED",
                    "採用する点検結果を指定してください");
        }
        CashClosingRepository.SessionRow header = closingRepository.findSession(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));
        Map<String, CashControlRepository.AccountState> states =
                cashControl.lockClosingAccountStates(header.accountCode().equals(CashControlService.SAFE)
                        ? ALL_ACCOUNTS : List.of(header.accountCode()));
        CashClosingRepository.PeriodDetails period = closingRepository.lockPeriodById(header.periodId())
                .orElseThrow(() -> cashControl.businessConflict("CASH_PERIOD_NOT_WRITABLE",
                        "点検対象の管理期間が見つかりません"));
        CashClosingRepository.SessionRow session = closingRepository.lockSession(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));

        var replay = closingRepository.findSessionActionByKey(key);
        if (replay.isPresent()) {
            CashClosingRepository.SessionActionRow existing = replay.get();
            if (!existing.sessionId().equals(sessionId) || !existing.actionType().equals("ADJUDICATED")
                    || !Objects.equals(existing.selectedAttemptId(), selectedId)
                    || existing.actorOperatorId() != actor.operatorId()
                    || !Objects.equals(existing.reason(), reason)) {
                throw cashControl.businessIdempotencyConflict();
            }
            return terminalResult(session, acceptedAttempt(sessionId, selectedId), actor);
        }
        if (closingRepository.findSessionAction(sessionId).isPresent()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_TERMINAL",
                    "この点検セッションは既に終了しています");
        }
        CashControlRepository.AccountState state = states.get(session.accountCode());
        requireLiveCountForFinalSelection(session, period, state);
        List<CashClosingRepository.AttemptRow> attempts = closingRepository.attempts(sessionId);
        CashClosingRepository.AttemptRow selected = attempts.stream()
                .filter(attempt -> attempt.id() == selectedId).findFirst()
                .orElseThrow(() -> cashControl.businessValidation("CASH_SELECTED_ATTEMPT_INVALID",
                        "採用する点検結果は同じセッションの結果でなければなりません"));
        if (attempts.size() != 3 || !pairwiseDifferent(attempts)) {
            throw cashControl.businessConflict("CASH_COUNT_ADJUDICATION_NOT_AVAILABLE",
                    "3回すべて異なる点検結果だけが管理者裁定の対象です");
        }
        String approvalKey = cashControl.closingCommandKey("count-adjudication-approval", idempotencyKey);
        long approvalId = closingRepository.tryInsertManualAdjudicationApproval(sessionId,
                actor.operatorId(), reason, approvalKey)
                .orElseThrow(cashControl::businessIdempotencyConflict);
        if (closingRepository.tryInsertSessionAction(sessionId, "ADJUDICATED", selected.id(),
                approvalId, actor.operatorId(), reason, key).isEmpty()) {
            throw cashControl.businessIdempotencyConflict();
        }
        return completeCount(session, period, selected, actor,
                cashControl.closingCommandKey("count-adjudicated-close", idempotencyKey));
    }

    @Transactional
    public Object cancelCount(UUID sessionId, String idempotencyKey,
                              CashClosingRequests.CancelCount command,
                              HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        if (command == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        String key = cashControl.closingCommandKey("count-cancel", idempotencyKey);
        String reason = cashControl.requireClosingReason(command.getReason());
        CashClosingRepository.SessionRow header = closingRepository.findSession(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));
        Map<String, CashControlRepository.AccountState> states =
                cashControl.lockClosingAccountStates(header.accountCode().equals(CashControlService.SAFE)
                        ? ALL_ACCOUNTS : List.of(header.accountCode()));
        CashClosingRepository.PeriodDetails period = closingRepository.lockPeriodById(header.periodId())
                .orElseThrow(() -> cashControl.businessConflict("CASH_PERIOD_NOT_WRITABLE",
                        "点検対象の管理期間が見つかりません"));
        CashClosingRepository.SessionRow session = closingRepository.lockSession(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));

        var replay = closingRepository.findSessionActionByKey(key);
        if (replay.isPresent()) {
            CashClosingRepository.SessionActionRow existing = replay.get();
            if (!existing.sessionId().equals(sessionId) || !existing.actionType().equals("CANCELLED")
                    || existing.actorOperatorId() != actor.operatorId()
                    || !Objects.equals(existing.reason(), reason)) {
                throw cashControl.businessIdempotencyConflict();
            }
            return cancelledResult(session, originalPeriodState(session, period));
        }
        CashControlRepository.AccountState state = states.get(session.accountCode());
        boolean allowed = session.accountCode().equals(CashControlService.SAFE)
                ? session.openedByOperatorId() == actor.operatorId() || actor.isAdmin()
                : Objects.equals(state.currentCustodianOperatorId(), actor.operatorId());
        if (!allowed) {
            throw cashControl.closingForbidden("CASH_COUNT_CANCEL_FORBIDDEN",
                    "この点検を中止できる操作員ではありません");
        }
        if (!period.state().equals("COUNTING")
                || period.version() != session.periodVersionAtOpen() + 1
                || closingRepository.findSessionAction(sessionId).isPresent()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_TERMINAL",
                    "この点検セッションは中止できません");
        }
        String restore = originalPeriodState(session, period);
        if (closingRepository.tryInsertSessionAction(sessionId, "CANCELLED", null, null,
                actor.operatorId(), reason, key).isEmpty()) {
            throw cashControl.businessIdempotencyConflict();
        }
        transitionCountingPeriod(session, period, restore, period.activeCloseVersionId());
        return cancelledResult(session, restore);
    }

    @Transactional
    public CashClosingViews.VarianceSettlementResult settleVariance(
            UUID sessionId, String idempotencyKey,
            CashClosingRequests.VarianceSettlement command, HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        cashControl.requireClosingAdmin(actor);
        if (sessionId == null || command == null
                || command.getSettlementDenominations() == null
                || command.getFinalDenominations() == null) {
            throw cashControl.businessValidation("CASH_VARIANCE_SETTLEMENT_MISMATCH",
                    "差異精算の9金種を明示してください");
        }
        String key = cashControl.closingCommandKey("variance-settlement", idempotencyKey);
        cashControl.verifyClosingPin(actor, command.getPin());
        String reason = cashControl.requireClosingReason(command.getReason());
        String providerName = trimmed(command.getFundsProviderName());
        String sealNo = trimmed(command.getSealNo());

        CashClosingRepository.VarianceLocator locator = closingRepository
                .findVarianceLocator(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));
        Long locatorVariance = locator.expectedTotal() == null ? null
                : Math.subtractExact(locator.actualTotal(), locator.expectedTotal());
        boolean locatorOverage = !locator.accountCode().equals(CashControlService.SAFE)
                && locatorVariance != null && locatorVariance > 0;
        List<String> lockAccounts = locatorOverage
                ? List.of(locator.accountCode(), CashControlService.SAFE)
                : List.of(locator.accountCode());
        CashControlService.ClosingLockContext locked = cashControl.lockClosingAccounts(lockAccounts);
        CashClosingRepository.PeriodDetails period = closingRepository.lockPeriodById(locator.periodId())
                .orElseThrow(() -> cashControl.businessConflict("CASH_PERIOD_NOT_WRITABLE",
                        "点検対象の管理期間が見つかりません"));
        Long restrictedNextSeq = locatorOverage
                ? Math.addExact(closingRepository.lockRestrictedCustody().lastCustodySeq(), 1L)
                : null;
        CashClosingRepository.SessionRow session = closingRepository.lockSession(sessionId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_COUNT_SESSION_NOT_FOUND", "点検セッションが見つかりません"));
        CashClosingRepository.SessionActionRow terminal = closingRepository.findSessionAction(sessionId)
                .filter(action -> action.actionType().equals("COMPLETED")
                        || action.actionType().equals("ADJUDICATED"))
                .orElseThrow(() -> cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                        "点検セッションの採用結果が確定していません"));
        CashClosingRepository.AttemptRow selected = acceptedAttempt(sessionId,
                terminal.selectedAttemptId());

        Long lockedExpected = session.frozenExpectedTotal();
        long actual = selected.countedTotal();
        var state = locked.accountStates().get(session.accountCode());
        Map<Integer, Integer> movement = command.getSettlementDenominations().asOrderedMap();
        Map<Integer, Integer> initial = closingRepository.countVector(selected.id());
        var replay = closingRepository.findVarianceSettlementByKey(key);
        if (replay.isPresent()) {
            CashClosingRepository.VarianceSettlementReplay winner = replay.get();
            Map<Integer, Integer> winnerInitial = closingRepository
                    .countVector(winner.selectedAttemptId());
            Map<Integer, Integer> persistedMovement = closingRepository.eventVector(winner.eventId());
            boolean overage = winner.kind().equals("OVERAGE");
            Map<Integer, Integer> persistedFinal = deriveFinalVector(winnerInitial, persistedMovement,
                    overage);
            if (!winner.sessionId().equals(session.id()) || lockedExpected == null) {
                throw cashControl.businessIdempotencyConflict();
            }
            long replayVariance = Math.subtractExact(actual, lockedExpected);
            long replaySettlementTotal = Math.absExact(replayVariance);
            String expectedKind = replayVariance < 0 ? "SHORTAGE" : "OVERAGE";
            String expectedType = replayVariance < 0 ? "SHORTAGE_TOPUP" : "OVERAGE_SEALED";
            if (!winner.accountCode().equals(session.accountCode())
                    || !winner.kind().equals(expectedKind)
                    || winner.selectedAttemptId() != selected.id()
                    || !winner.settlementType().equals(expectedType)
                    || winner.amount() != replaySettlementTotal
                    || winner.approvedByOperatorId() != actor.operatorId()
                    || !winner.reason().equals(reason)
                    || !Objects.equals(winner.providerOperatorId(),
                            command.getFundsProviderOperatorId())
                    || !Objects.equals(winner.providerName(), providerName)
                    || !Objects.equals(winner.sealNo(), sealNo)
                    || !persistedMovement.equals(movement)
                    || !persistedFinal.equals(command.getFinalDenominations().asOrderedMap())) {
                throw cashControl.businessIdempotencyConflict();
            }
            return new CashClosingViews.VarianceSettlementResult(winner.sessionId(),
                    winner.closeVersionId(), winner.varianceCaseId(),
                    CashClosingViews.NextTask.CLOSED);
        }

        if (session.accountCode().equals(CashControlService.SAFE)) {
            throw cashControl.businessValidation("CASH_VARIANCE_ACCOUNT_INVALID",
                    "差異精算は現金箱だけが対象です");
        }
        if (lockedExpected == null) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "点検セッションは差異精算の対象ではありません");
        }
        long expected = lockedExpected;
        long variance = Math.subtractExact(actual, expected);
        long settlementTotal = Math.absExact(variance);

        var time = closingServerTime();
        if (state != null && state.pendingHandoverId() != null) {
            throw cashControl.businessConflict("CUSTODY_HANDOVER_PENDING",
                    "引継ぎ完了まで差異精算できません");
        }
        if (!session.accountCode().equals(locator.accountCode())
                || period.id() != session.periodId()
                || !period.accountCode().equals(session.accountCode())
                || expected < 0 || variance == 0
                || !period.state().equals("VARIANCE_PENDING")
                || period.version() != session.periodVersionAtOpen() + 2
                || state == null || state.lastEventSeq() != session.frozenEventSeq()
                || state.currentCustodianOperatorId() == null
                || !Objects.equals(state.currentCustodianOperatorId(), session.openedByOperatorId())
                || time.businessDate().isBefore(period.start())
                || closingRepository.findCloseBySession(sessionId).isPresent()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "点検開始後に現金管理状態が変わったため差異精算できません");
        }

        boolean operatorProvider = command.getFundsProviderOperatorId() != null;
        boolean namedProvider = providerName != null;
        if (variance < 0) {
            if (sealNo != null) {
                throw cashControl.businessValidation("CASH_VARIANCE_SEAL_INVALID",
                        "不足精算に封印番号は指定できません");
            }
            if (operatorProvider == namedProvider
                    || (providerName != null && providerName.length() > 100)
                    || (operatorProvider && closingRepository
                    .findActiveOperator(command.getFundsProviderOperatorId()).isEmpty())) {
                throw cashControl.businessValidation("CASH_VARIANCE_PROVIDER_INVALID",
                        "不足補填者は現役操作員または外部提供者名のどちらか一方を指定してください");
            }
        } else {
            if (sealNo == null || sealNo.length() > 80 || operatorProvider || namedProvider) {
                throw cashControl.businessValidation("CASH_VARIANCE_SEAL_INVALID",
                        "過剰金は提供者を指定せず一意の封印番号を指定してください");
            }
            CashControlRepository.PeriodState safePeriod = locked.periods().get(CashControlService.SAFE);
            if (safePeriod != null && safePeriod.state().equals("COUNTING")) {
                throw cashControl.businessConflict("CASH_SAFE_COUNT_IN_PROGRESS",
                        "金庫点検中は過剰金を封印できません");
            }
        }

        Map<Integer, Integer> derivedFinal = deriveFinalVector(initial, movement, variance > 0);
        if (command.getSettlementDenominations().total() != settlementTotal) {
            throw cashControl.businessValidation("CASH_VARIANCE_SETTLEMENT_MISMATCH",
                    "差異精算金種の合計が不足額と一致しません");
        }
        if (!derivedFinal.equals(command.getFinalDenominations().asOrderedMap())
                || command.getFinalDenominations().total() != expected) {
            throw cashControl.businessValidation("CASH_FINAL_COUNT_MISMATCH",
                    "最終金種が点検結果と差異精算の逐項計算に一致しません");
        }

        CashClosingRepository.OpeningSource opening = closingRepository.openingAndSourceSeq(period.id());
        long finalEventSeq = Math.addExact(state.lastEventSeq(), 1L);
        long closeId = closingRepository.nextCloseId();
        long varianceCaseId = closingRepository.nextVarianceCaseId();
        long caseActionId = closingRepository.nextVarianceCaseActionId();
        long eventId = closingRepository.nextCashEventId();
        Long envelopeId = variance > 0 ? closingRepository.nextRestrictedEnvelopeId() : null;
        if (closingRepository.tryInsertSettledClose(closeId, period.id(), opening.nextRevision(),
                opening.previousCloseVersionId(), session.id(), selected.id(), opening.openingTotal(),
                session.frozenEventSeq(), finalEventSeq, session.frozenCustodySeq(), expected,
                actual, variance, settlementTotal, selected.countedByOperatorId(), actor.operatorId(),
                cashControl.closingCommandKey("variance-close", idempotencyKey)).isEmpty()) {
            throw cashControl.businessIdempotencyConflict();
        }
        String varianceKind = variance < 0 ? "SHORTAGE" : "OVERAGE";
        closingRepository.insertVarianceCase(varianceCaseId, session.accountCode(), period.id(),
                closeId, varianceKind, expected, actual, variance);
        long approvalId = closingRepository.insertVarianceApproval(varianceCaseId,
                actor.operatorId(), reason,
                cashControl.closingCommandKey("variance-approval", idempotencyKey));
        closingRepository.insertTemporarySettlementAction(caseActionId, varianceCaseId,
                approvalId, actor.operatorId(), reason,
                cashControl.closingCommandKey("variance-action", idempotencyKey));
        if (variance > 0 && closingRepository.tryInsertRestrictedEnvelope(envelopeId, sealNo,
                varianceCaseId, settlementTotal, state.currentCustodianOperatorId(),
                actor.operatorId(), eventId, restrictedNextSeq).isEmpty()) {
            throw cashControl.businessValidation("CASH_VARIANCE_SEAL_INVALID",
                    "封印番号は既に使用されています");
        }
        String eventType = variance < 0 ? "SHORTAGE_TOPUP_IN" : "OVERAGE_SEAL";
        closingRepository.insertVarianceEvent(eventId, eventType, period.end(),
                time.occurredAt(), settlementTotal, varianceCaseId, envelopeId,
                actor.operatorId(), reason,
                cashControl.closingCommandKey("variance-event", idempotencyKey));
        long postedSeq = closingRepository.insertVariancePosting(eventId, session.accountCode(),
                finalEventSeq, variance < 0 ? settlementTotal : -settlementTotal);
        if (postedSeq != finalEventSeq) {
            throw new IllegalStateException("Variance posting sequence changed while account lock was held");
        }
        movement.forEach((denomination, quantity) -> {
            if (quantity > 0) {
                closingRepository.insertEventDenominationLine(eventId, denomination, quantity);
            }
        });
        String settlementType = variance < 0 ? "SHORTAGE_TOPUP" : "OVERAGE_SEALED";
        if (closingRepository.tryInsertVarianceSettlement(varianceCaseId, settlementType,
                settlementTotal, eventId, caseActionId, envelopeId,
                variance < 0 ? command.getFundsProviderOperatorId() : null,
                variance < 0 ? providerName : null,
                state.currentCustodianOperatorId(), actor.operatorId(), reason, key).isEmpty()) {
            throw cashControl.businessIdempotencyConflict();
        }
        if (closingRepository.transitionPeriod(period.id(), period.version(), "VARIANCE_PENDING",
                "CLOSED_VARIANCE_SETTLED", closeId) != 1) {
            throw new IllegalStateException("Cash period changed while variance was settled");
        }
        return new CashClosingViews.VarianceSettlementResult(session.id(), closeId,
                varianceCaseId, CashClosingViews.NextTask.CLOSED);
    }

    /**
     * 金庫の実査を確定する（V72）。<b>期間を閉じずに</b>帳簿を実際の残高へ合わせる。
     *
     * <p>大王の裁定 2026-09-01:「我盘点以后就要立刻输入新现金数」。金庫は月次口座なので
     * 月中に締めてしまうと、その月の残り日数の収付が全部 409 になる（期間粒度＝月）。
     * だから実査は close_version を作らず、期間を COUNTING → OPEN へ戻すだけにする。</p>
     *
     * <p><b>月末確定（finalizeSafe）との違い</b>: 封印袋の全量照合も、両現物箱の日結証跡も
     * 要求しない。あれらは「月の帳簿を閉じる」ための前提であって、「今いくら在るか数える」
     * ためのものではない。逆に実査が必ず要求するものは ADMIN＋現金管理権限＋PIN＋理由
     * —— 帳簿の金額を動かす操作だから。</p>
     */
    @Transactional
    public CashClosingViews.SpotCountResult settleSafeSpotCount(
            UUID sessionId, String idempotencyKey,
            CashClosingRequests.SpotCountSettle command, HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        cashControl.requireClosingAdmin(actor);
        cashControl.requireClosingFundManager(actor);
        if (command == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        String key = cashControl.closingCommandKey("safe-spot-count", idempotencyKey);
        String reason = cashControl.requireClosingReason(command.getReason());
        cashControl.verifyClosingPin(actor, command.getPin());

        Map<String, CashControlRepository.AccountState> states =
                cashControl.lockClosingAccountStates(ALL_ACCOUNTS);
        LocalDate businessDate = closingServerTime().businessDate();
        CashClosingRepository.SafeFinalizeLocator locator = closingRepository
                .findSafeFinalizeLocator(sessionId)
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "点検セッションは確定できません"));
        if (!CashControlService.SAFE.equals(locator.accountCode())) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "実査で確定できるのは金庫の点検セッションだけです");
        }
        CashClosingRepository.PeriodDetails period = closingRepository
                .lockSafeRelatedPeriods(businessDate).stream()
                .filter(candidate -> candidate.id() == locator.periodId())
                .findFirst()
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "SAFE 管理期間は確定できません"));
        CashClosingRepository.SessionRow session = closingRepository.lockSession(sessionId)
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "点検セッションは確定できません"));

        // 冪等: 同じセッションから実査を二度確定させない（DB の UNIQUE と二重の守り）
        var replay = closingRepository.findSpotCountBySession(session.id());
        if (replay.isPresent()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "この点検セッションは既に実査として確定されています");
        }
        if (closingRepository.findCloseBySession(session.id()).isPresent()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "この点検セッションは既に月次確定されています");
        }

        CashClosingRepository.SessionActionRow terminal = closingRepository
                .findSessionAction(session.id())
                .filter(action -> action.actionType().equals("COMPLETED")
                        || action.actionType().equals("ADJUDICATED"))
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "点検結果がまだ確定していません"));
        CashClosingRepository.AttemptRow selected = acceptedAttempt(
                session.id(), terminal.selectedAttemptId());

        CashControlRepository.AccountState safeState = states.get(CashControlService.SAFE);
        if (session.periodId() != period.id()
                || !period.state().equals("COUNTING")
                || period.version() != session.periodVersionAtOpen() + 1
                || safeState == null
                || safeState.lastEventSeq() != session.frozenEventSeq()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "点検開始後に SAFE 管理状態が変わりました");
        }
        // 実査は<b>その期間の中でしか</b>確定できない。月をまたいで確定すると、翌月の日付の
        // 調整が前月の期間に入り、しかも前月は開いたまま残る（実査は締めないので）。
        // 月をまたいだ確定が要るのは月次確定のほう（finalizeSafe は意図的に許している）。
        if (businessDate.isAfter(period.end())) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "対象期間を過ぎた実査は確定できません。月次確定に進んでください");
        }
        Long expectedBoxed = session.frozenExpectedTotal();
        if (expectedBoxed == null) {
            // 期初基準の点検には「帳簿の期待額」がまだ無い。実査ではなく baseline の確定が要る
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "期初基準の点検は実査では確定できません");
        }
        long expected = expectedBoxed;
        long actual = selected.countedTotal();
        long variance = Math.subtractExact(actual, expected);

        Long adjustmentEventId = null;
        if (variance != 0) {
            // 帳簿を実際へ寄せる 1 件のイベント。差異の符号で種別を分ける。
            // ⚠️ 差異系の既存3種と違い variance_case を作らない（あれは close にぶら下がる）。
            String eventType = variance > 0
                    ? "SAFE_SPOT_ADJUST_IN"     // 実際のほうが多い → 帳簿を増やす
                    : "SAFE_SPOT_ADJUST_OUT";   // 実際のほうが少ない → 帳簿を減らす
            long finalEventSeq = Math.addExact(safeState.lastEventSeq(), 1L);
            adjustmentEventId = closingRepository.insertSpotAdjustEvent(
                    eventType, businessDate, closingServerTime().occurredAt(),
                    Math.abs(variance), session.id(), actor.operatorId(), reason, key);
            // signed_amount は variance そのもの（実際が多ければ +、少なければ −）。
            // seq は口座ロックの下で採番した値と一致しなければならない —— ずれていれば
            // ロック中に誰かが記帳したということなので、取引ごと巻き戻す
            long postedSeq = closingRepository.insertSpotAdjustPosting(
                    adjustmentEventId, CashControlService.SAFE, finalEventSeq, variance);
            if (postedSeq != finalEventSeq) {
                throw new IllegalStateException(
                        "Spot count posting sequence changed while the SAFE lock was held");
            }
        }

        long spotCountId = closingRepository.insertSpotCount(
                CashControlService.SAFE, period.id(), session.id(), businessDate,
                expected, actual, variance, adjustmentEventId, reason,
                selected.countedByOperatorId(), actor.operatorId(),
                closingServerTime().occurredAt());

        // 期間は閉じない —— COUNTING を解いて OPEN へ戻し、その日のうちに金庫を使えるようにする
        if (closingRepository.transitionPeriod(period.id(), period.version(), "COUNTING",
                "OPEN", period.activeCloseVersionId()) != 1) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "点検開始後に SAFE 管理期間が変わりました");
        }
        // ⚠️ ここで session_actions に行を足さない。あの表は
        // uk_cash_count_session_terminal（session につき 1 行）で、点検の終局（COMPLETED /
        // ADJUDICATED）が既に埋めている。実査の事実は cash_spot_counts 側
        // （session_id UNIQUE）が持ち、二重確定はそちらと調整イベントの
        // uk_cash_event_business_source（source=セッション）の二重で塞いである。

        return new CashClosingViews.SpotCountResult(session.id(), spotCountId, adjustmentEventId,
                expected, actual, variance, CashClosingViews.NextTask.READY);
    }

    @Transactional
    public CashClosingViews.SafeFinalizeResult finalizeSafe(
            UUID sessionId, String idempotencyKey,
            CashClosingRequests.SafeFinalize command, HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        cashControl.requireClosingAdmin(actor);
        if (command == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        String headerKey = cashControl.closingCommandKey("safe-finalize", idempotencyKey);
        List<NormalizedEnvelopeProof> proofs = normalizeEnvelopeProofs(command.getEnvelopes());
        String reason = cashControl.requireClosingReason(command.getReason());
        OffsetDateTime reviewAt = normalizeReviewAt(command.getNextReviewAt());
        cashControl.verifyClosingPin(actor, command.getPin());

        CashClosingRepository.SafeFinalizeLocator locator = closingRepository
                .findSafeFinalizeLocator(sessionId)
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "点検セッションは確定できません"));
        if (!CashControlService.SAFE.equals(locator.accountCode())) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "SAFE 点検セッションだけが月末確定できます");
        }

        Map<String, CashControlRepository.AccountState> states =
                cashControl.lockClosingAccountStates(ALL_ACCOUNTS);
        CashClosingRepository.PeriodDetails period = closingRepository
                .lockSafeRelatedPeriods(closingServerTime().businessDate()).stream()
                .filter(candidate -> candidate.id() == locator.periodId())
                .findFirst()
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "SAFE 管理期間は確定できません"));
        CashClosingRepository.RestrictedCustodyRow custody =
                closingRepository.lockRestrictedCustody();
        CashClosingRepository.SessionRow session = closingRepository.lockSession(sessionId)
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "点検セッションは確定できません"));
        CashClosingRepository.SessionActionRow terminal = closingRepository
                .findSessionAction(session.id())
                .filter(action -> action.actionType().equals("COMPLETED")
                        || action.actionType().equals("ADJUDICATED"))
                .orElseThrow(() -> cashControl.businessConflict(
                        "CASH_COUNT_SESSION_NOT_WRITABLE", "点検結果がまだ確定していません"));
        CashClosingRepository.AttemptRow selected = acceptedAttempt(
                session.id(), terminal.selectedAttemptId());

        String prefix = headerKey + ":";
        String fullKey = prefix + safePayloadDigest(actor.operatorId(), session.id(),
                selected.id(), reason, reviewAt, proofs);
        var replay = closingRepository.findSafeCloseByHeaderPrefix(prefix);
        if (replay.isPresent()) {
            if (!Objects.equals(replay.get().idempotencyKey(), fullKey)) {
                throw cashControl.businessIdempotencyConflict();
            }
            return validateSafeReplay(replay.get(), actor, session, selected, proofs, reviewAt);
        }

        if (closingRepository.findCloseBySession(session.id()).isPresent()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "この点検セッションは既に確定されています");
        }
        CashControlRepository.AccountState safeState = states.get(CashControlService.SAFE);
        LocalDate businessDate = closingServerTime().businessDate();
        if (!CashControlService.SAFE.equals(session.accountCode())
                || session.periodId() != period.id()
                || !period.state().equals("COUNTING")
                || period.version() != session.periodVersionAtOpen() + 1
                || safeState == null
                || businessDate.isBefore(period.start())) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "点検開始後に SAFE 管理状態が変わりました");
        }
        if (session.frozenCustodySeq() == null
                || custody.lastCustodySeq() != session.frozenCustodySeq()) {
            throw cashControl.businessConflict("CASH_SAFE_ENVELOPE_SET_CHANGED",
                    "点検開始後に封印現金の保管状態が変わりました");
        }
        if (safeState.lastEventSeq() != session.frozenEventSeq()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_NOT_WRITABLE",
                    "点検開始後に SAFE 管理状態が変わりました");
        }
        if (closingRepository.hasPendingDrawerCustody()) {
            throw cashControl.businessConflict("CUSTODY_HANDOVER_PENDING",
                    "現金箱の引継ぎ完了後に SAFE を確定してください");
        }
        if (!closingRepository.safeDrawerPrerequisitesSatisfied(period.end())) {
            throw cashControl.businessConflict("CASH_SAFE_DAILY_CLOSE_INCOMPLETE",
                    "仕入金庫と小口現金の日結証跡が揃っていません");
        }

        List<CashClosingRepository.EligibleEnvelope> eligible =
                closingRepository.eligibleEnvelopes(session.frozenCustodySeq());
        requireExactEnvelopeSet(proofs, eligible);
        long sealedTotal;
        try {
            sealedTotal = eligible.stream().mapToLong(
                    CashClosingRepository.EligibleEnvelope::amount).reduce(0L, Math::addExact);
        } catch (ArithmeticException exception) {
            throw new IllegalStateException("SAFE envelope total overflow", exception);
        }

        Long expected = session.frozenExpectedTotal();
        long actual = selected.countedTotal();
        Long variance = expected == null ? null : Math.subtractExact(actual, expected);
        boolean mismatch = variance != null && variance != 0;
        Instant now = clock.instant();
        if ((mismatch && (reviewAt == null || !reviewAt.toInstant().isAfter(now)))
                || (!mismatch && reviewAt != null)) {
            throw cashControl.businessValidation("CASH_SAFE_REVIEW_INVALID",
                    mismatch ? "差異調査の次回確認日時は現在より後で必須です"
                            : "差異がない SAFE 確定に次回確認日時は指定できません");
        }

        CashClosingRepository.OpeningSource opening =
                closingRepository.openingAndSourceSeq(period.id());
        String closeState = expected == null ? "BASELINE_CLOSED"
                : mismatch ? "CLOSED_WITH_OPEN_VARIANCE" : "CLOSED_OK";
        long closeId = closingRepository.nextCloseId();
        closingRepository.insertSafeClose(closeId, period.id(), opening.nextRevision(),
                opening.previousCloseVersionId(), session.id(), selected.id(), closeState,
                expected == null ? 0 : opening.openingTotal(), session.frozenEventSeq(),
                session.frozenCustodySeq(), expected, actual, variance, sealedTotal,
                selected.countedByOperatorId(), actor.operatorId(), fullKey);
        if (mismatch) {
            closingRepository.insertSafeVarianceCase(closeId,
                    variance < 0 ? "SHORTAGE" : "OVERAGE", expected, actual, variance, reviewAt);
        }
        for (CashClosingRepository.EligibleEnvelope envelope : eligible) {
            closingRepository.insertEnvelopeVerification(closeId, envelope, actor.operatorId());
        }
        if (closingRepository.transitionPeriod(period.id(), session.periodVersionAtOpen() + 1,
                "COUNTING", closeState, closeId) != 1) {
            throw new IllegalStateException("SAFE period changed while its count was finalized");
        }
        return new CashClosingViews.SafeFinalizeResult(session.id(), closeId, closeState,
                CashClosingViews.NextTask.CLOSED);
    }

    @Transactional
    public CashClosingViews.ReopenResult reopen(
            long closeId, String idempotencyKey, CashClosingRequests.Reopen command,
            HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        cashControl.requireClosingAdmin(actor);
        if (command == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        String key = cashControl.closingCommandKey("close-reopen", idempotencyKey);
        cashControl.verifyClosingPin(actor, command.getPin());
        String reason = cashControl.requireClosingReason(command.getReason());

        CashClosingRepository.ReopenLocator locator = closingRepository.findReopenLocator(closeId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_CLOSE_VERSION_NOT_FOUND", "再開対象の確定版が見つかりません"));
        CashControlRepository.AccountState accountState = cashControl
                .lockClosingAccountStates(List.of(locator.accountCode()))
                .get(locator.accountCode());
        if (accountState == null) {
            throw new IllegalStateException("Cash close account state disappeared");
        }
        CashClosingRepository.PeriodDetails lockedPeriod = closingRepository
                .lockPeriodById(locator.periodId())
                .orElseThrow(() -> new IllegalStateException("Cash close period disappeared"));
        CashClosingRepository.ReopenTarget target = closingRepository.findReopenTarget(closeId)
                .orElseThrow(() -> new IllegalStateException("Cash close disappeared under period lock"));
        if (target.periodId() != lockedPeriod.id()
                || !target.accountCode().equals(locator.accountCode())) {
            throw new IllegalStateException("Cash close locator changed under lock");
        }

        var replay = closingRepository.lockReopenApprovalByKey(key);
        if (replay.isPresent()) {
            assertSameReopen(replay.get(), target, actor, reason, key);
            return reopenReplayResult(target, actor, accountState);
        }

        LocalDate businessDate = closingServerTime().businessDate();
        boolean terminalState = Set.of("BASELINE_CLOSED", "CLOSED_OK",
                        "CLOSED_VARIANCE_SETTLED", "CLOSED_WITH_OPEN_VARIANCE")
                .contains(target.closeState());
        if (!terminalState
                || !Objects.equals(target.activeCloseVersionId(), target.closeVersionId())
                || !target.latestRevision()
                || !target.periodState().equals(target.closeState())
                || businessDate.isBefore(target.periodStart())
                || businessDate.isAfter(target.periodEnd())
                || accountState.lastEventSeq() != target.finalEventSeq()
                || accountState.pendingHandoverId() != null
                || !closingRepository.reopenCutoffsSatisfied(target)) {
            throw reopenCutoff();
        }

        if (closingRepository.tryInsertReopenApproval(target.closeVersionId(), actor.operatorId(),
                reason, key).isEmpty()) {
            CashClosingRepository.ReopenApproval winner = closingRepository
                    .findReopenApprovalByKey(key)
                    .orElseThrow(() -> new IllegalStateException(
                            "Reopen approval idempotency winner disappeared"));
            assertSameReopen(winner, target, actor, reason, key);
            return reopenReplayResult(target, actor, accountState);
        }
        if (closingRepository.transitionPeriod(target.periodId(), target.periodVersion(),
                target.periodState(), "REOPENED", target.closeVersionId()) != 1) {
            throw new IllegalStateException("Cash close period changed while reopening");
        }
        return reopenResult(target, actor, accountState, true);
    }

    private String varianceSettlementBlockingReason(
            CashClosingRepository.VarianceLocator locator,
            CashClosingRepository.SessionRow session,
            CashClosingRepository.AttemptRow selected,
            CashClosingRepository.PeriodDetails period,
            CashClosingRepository.AccountControlSnapshot account,
            LocalDate businessDate, long variance) {
        if (account != null && account.pendingHandoverId() != null) {
            return "引継ぎ完了後に差異精算してください";
        }
        if (variance > 0 && closingRepository.isSafeCountInProgress()) {
            return "金庫点検中は過剰金を封印できません";
        }
        boolean live = locator.sessionId().equals(session.id())
                && locator.periodId() == session.periodId()
                && locator.accountCode().equals(session.accountCode())
                && locator.selectedAttemptId() == selected.id()
                && Objects.equals(locator.expectedTotal(), session.frozenExpectedTotal())
                && locator.actualTotal() == selected.countedTotal()
                && session.frozenExpectedTotal() != null
                && session.frozenExpectedTotal() >= 0
                && period != null
                && period.id() == session.periodId()
                && period.accountCode().equals(session.accountCode())
                && period.state().equals("VARIANCE_PENDING")
                && period.version() == session.periodVersionAtOpen() + 2
                && account != null
                && account.accountCode().equals(session.accountCode())
                && account.lastEventSeq() == session.frozenEventSeq()
                && account.currentCustodianOperatorId() != null
                && Objects.equals(account.currentCustodianOperatorId(),
                session.openedByOperatorId())
                && account.pendingHandoverId() == null
                && (variance < 0 || closingRepository
                .findAccountControlSnapshot(CashControlService.SAFE).isPresent())
                && !businessDate.isBefore(period.start())
                && closingRepository.findCloseBySession(session.id()).isEmpty();
        return live ? null : "点検後に現金管理状態が変わったため、最新状態を確認してください";
    }

    private String safeFinalizeBlockingReason(
            CashClosingRepository.SafeFinalizeLocator locator,
            CashClosingRepository.SessionRow session,
            CashClosingRepository.PeriodDetails period,
            CashClosingRepository.AccountControlSnapshot safe,
            CashClosingRepository.RestrictedCustodyRow custody,
            LocalDate businessDate) {
        if (session.frozenCustodySeq() == null
                || custody.lastCustodySeq() != session.frozenCustodySeq()) {
            return "点検後に封印現金の保管状態が変わったため、最新状態を確認してください";
        }
        if (closingRepository.hasPendingDrawerCustody()) {
            return "現金箱の引継ぎ完了後に金庫を確定してください";
        }
        if (period != null && !closingRepository.safeDrawerPrerequisitesSatisfied(period.end())) {
            return "仕入金庫と小口現金の日結証跡が揃っていません";
        }
        boolean live = locator.sessionId().equals(session.id())
                && locator.periodId() == session.periodId()
                && CashControlService.SAFE.equals(locator.accountCode())
                && CashControlService.SAFE.equals(session.accountCode())
                && period != null
                && period.id() == session.periodId()
                && CashControlService.SAFE.equals(period.accountCode())
                && period.state().equals("COUNTING")
                && period.version() == session.periodVersionAtOpen() + 1
                && !businessDate.isBefore(period.start())
                && safe != null
                && CashControlService.SAFE.equals(safe.accountCode())
                && safe.lastEventSeq() == session.frozenEventSeq()
                && closingRepository.findAccountControlSnapshot(CashControlService.PURCHASE)
                .isPresent()
                && closingRepository.findAccountControlSnapshot(CashControlService.PETTY)
                .isPresent()
                && closingRepository.findCloseBySession(session.id()).isEmpty();
        return live ? null : "点検後に金庫の管理状態が変わったため、最新状態を確認してください";
    }

    private void assertSameReopen(CashClosingRepository.ReopenApproval approval,
                                  CashClosingRepository.ReopenTarget target,
                                  CurrentActor actor, String reason, String key) {
        if (!"REOPEN".equals(approval.actionType())
                || !"CASH_CLOSE_VERSION".equals(approval.aggregateType())
                || !Long.toString(target.closeVersionId()).equals(approval.aggregateId())
                || !"APPROVED".equals(approval.decision())
                || approval.actorOperatorId() != actor.operatorId()
                || approval.approverOperatorId() != actor.operatorId()
                || !Objects.equals(approval.reason(), reason)
                || !Objects.equals(approval.idempotencyKey(), key)) {
            throw cashControl.businessIdempotencyConflict();
        }
    }

    private CashClosingViews.ReopenResult reopenResult(
            CashClosingRepository.ReopenTarget target, CurrentActor actor,
            CashControlRepository.AccountState accountState, boolean cleanReopened) {
        boolean mayStart = cleanReopened && (CashControlService.SAFE.equals(target.accountCode())
                || Objects.equals(accountState.currentCustodianOperatorId(), actor.operatorId()));
        return new CashClosingViews.ReopenResult(target.closeVersionId(), target.accountCode(),
                CashClosingViews.NextTask.REOPENED,
                mayStart ? EnumSet.of(CashClosingViews.AllowedAction.START_COUNT)
                        : EnumSet.noneOf(CashClosingViews.AllowedAction.class));
    }

    private CashClosingViews.ReopenResult reopenReplayResult(
            CashClosingRepository.ReopenTarget target, CurrentActor actor,
            CashControlRepository.AccountState accountState) {
        boolean cleanReopened = "REOPENED".equals(target.periodState())
                && Objects.equals(target.activeCloseVersionId(), target.closeVersionId())
                && accountState.pendingHandoverId() == null
                && !closingRepository.hasUnterminatedCountSession(target.periodId());
        return reopenResult(target, actor, accountState, cleanReopened);
    }

    private CashControlException reopenCutoff() {
        return cashControl.businessConflict("REOPEN_CUTOFF_PASSED",
                "この確定版は安全な再開期限を過ぎています");
    }

    private Object attemptResult(CashClosingRepository.SessionRow session,
                                 CashClosingRepository.AttemptRow attempt,
                                 CurrentActor actor,
                                 CashControlRepository.AccountState state) {
        CashClosingRepository.SessionActionRow action = closingRepository.findSessionAction(session.id())
                .orElse(null);
        if (action == null || !action.actionType().equals("COMPLETED")
                || !Objects.equals(action.selectedAttemptId(), attempt.id())) {
            CashClosingViews.NextTask next = attempt.attemptNo() == 1
                    ? CashClosingViews.NextTask.RECOUNT_SECOND
                    : attempt.attemptNo() == 2 ? CashClosingViews.NextTask.RECOUNT_THIRD
                    : CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED;
            EnumSet<CashClosingViews.AllowedAction> actions = blindActions(
                    session.accountCode(), session.openedByOperatorId(), actor, state, next);
            return new CashClosingViews.BlindAttemptResult(session.id(), attempt.attemptNo(), next, actions);
        }
        return terminalResult(session, acceptedAttempt(session.id(), action.selectedAttemptId()), actor);
    }

    private CashClosingViews.CountTerminalResult terminalResult(
            CashClosingRepository.SessionRow session,
            CashClosingRepository.AttemptRow selected,
            CurrentActor actor) {
        CashClosingViews.NextTask next = terminalNextTask(session);
        CashClosingRepository.CloseRow close = closingRepository.findCloseBySession(session.id()).orElse(null);
        Long expected = session.frozenExpectedTotal();
        Long actual = selected.countedTotal();
        Long variance = expected == null ? null : actual - expected;
        return new CashClosingViews.CountTerminalResult(session.id(), close == null ? null : close.id(),
                next, terminalActions(next, actor), expected, actual, variance);
    }

    private Long selectedAttempt(CashClosingRepository.SessionRow session,
                                 List<CashClosingRepository.AttemptRow> previous,
                                 CashClosingRepository.AttemptRow accepted,
                                 Map<Integer, Integer> acceptedVector) {
        if (accepted.attemptNo() == 1 && session.frozenExpectedTotal() != null
                && accepted.countedTotal() == session.frozenExpectedTotal()) {
            return accepted.id();
        }
        if (accepted.attemptNo() == 2
                && closingRepository.countVector(previous.get(0).id()).equals(acceptedVector)) {
            return accepted.id();
        }
        if (accepted.attemptNo() == 3) {
            Map<Integer, Integer> first = closingRepository.countVector(previous.get(0).id());
            Map<Integer, Integer> second = closingRepository.countVector(previous.get(1).id());
            if (!first.equals(second) && (acceptedVector.equals(first) || acceptedVector.equals(second))) {
                return accepted.id();
            }
        }
        return null;
    }

    private boolean pairwiseDifferent(List<CashClosingRepository.AttemptRow> attempts) {
        if (attempts.size() != 3) return false;
        Map<Integer, Integer> first = closingRepository.countVector(attempts.get(0).id());
        Map<Integer, Integer> second = closingRepository.countVector(attempts.get(1).id());
        Map<Integer, Integer> third = closingRepository.countVector(attempts.get(2).id());
        return !first.equals(second) && !first.equals(third) && !second.equals(third);
    }

    private void requireLiveCountForFinalSelection(CashClosingRepository.SessionRow session,
                                                   CashClosingRepository.PeriodDetails period,
                                                   CashControlRepository.AccountState state) {
        if (state.pendingHandoverId() != null
                || !period.state().equals("COUNTING")
                || period.version() != session.periodVersionAtOpen() + 1
                || state.lastEventSeq() != session.frozenEventSeq()
                || closingServerTime().businessDate().isBefore(period.start())
                || closingRepository.findSessionAction(session.id()).isPresent()) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_STALE",
                    "点検開始後に現金状態が変わったため裁定できません");
        }
        if (!session.accountCode().equals(CashControlService.SAFE)
                && !Objects.equals(state.currentCustodianOperatorId(), session.openedByOperatorId())) {
            throw cashControl.businessConflict("CASH_COUNT_SESSION_STALE",
                    "点検開始後に現金箱管理者が変わったため裁定できません");
        }
    }

    private String originalPeriodState(CashClosingRepository.SessionRow session,
                                       CashClosingRepository.PeriodDetails period) {
        if (period.activeCloseVersionId() != null) return "REOPENED";
        return session.frozenExpectedTotal() == null ? "BASELINE_REQUIRED" : "OPEN";
    }

    private CashClosingViews.ActiveCountSession cancelledResult(
            CashClosingRepository.SessionRow session, String restoredState) {
        CashClosingViews.NextTask next = switch (restoredState) {
            case "BASELINE_REQUIRED" -> CashClosingViews.NextTask.BASELINE_COUNT_REQUIRED;
            case "REOPENED" -> CashClosingViews.NextTask.REOPENED;
            default -> CashClosingViews.NextTask.READY;
        };
        return new CashClosingViews.ActiveCountSession(session.id(),
                closingRepository.attempts(session.id()).size(), next,
                EnumSet.of(CashClosingViews.AllowedAction.START_COUNT));
    }

    private CashClosingRepository.AttemptRow acceptedAttempt(UUID sessionId, Long attemptId) {
        if (attemptId == null) {
            throw new IllegalStateException("Terminal count action has no selected attempt");
        }
        return closingRepository.attempts(sessionId).stream()
                .filter(attempt -> attempt.id() == attemptId)
                .findFirst().orElseThrow(() -> new IllegalStateException(
                        "Terminal count selected an attempt from another session"));
    }

    private CashClosingViews.CountTerminalResult completeCount(
            CashClosingRepository.SessionRow session, CashClosingRepository.PeriodDetails period,
            CashClosingRepository.AttemptRow selected, CurrentActor actor, String closeKey) {
        String account = session.accountCode();
        Long expected = session.frozenExpectedTotal();
        long actual = selected.countedTotal();
        Long variance = expected == null ? null : actual - expected;
        if (account.equals(CashControlService.SAFE)) {
            return new CashClosingViews.CountTerminalResult(session.id(), null,
                    CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED,
                    terminalActions(CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED, actor),
                    expected, actual, variance);
        }
        if (expected != null && variance != 0) {
            transitionCountingPeriod(session, period, "VARIANCE_PENDING", period.activeCloseVersionId());
            return new CashClosingViews.CountTerminalResult(session.id(), null,
                    CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED,
                    terminalActions(CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED, actor),
                    expected, actual, variance);
        }
        CashClosingRepository.OpeningSource opening = closingRepository.openingAndSourceSeq(period.id());
        String closeState = expected == null ? "BASELINE_CLOSED" : "CLOSED_OK";
        long closeId = closingRepository.insertClose(period.id(), opening.nextRevision(),
                opening.previousCloseVersionId(), session.id(), selected.id(), closeState,
                opening.openingTotal(), session.frozenEventSeq(), session.frozenCustodySeq(),
                expected, actual, variance, actual, variance, actual,
                null, null, selected.countedByOperatorId(), actor.operatorId(), closeKey);
        transitionCountingPeriod(session, period, closeState, closeId);
        return new CashClosingViews.CountTerminalResult(session.id(), closeId,
                CashClosingViews.NextTask.CLOSED,
                terminalActions(CashClosingViews.NextTask.CLOSED, actor), expected, actual, variance);
    }

    private void transitionCountingPeriod(CashClosingRepository.SessionRow session,
                                          CashClosingRepository.PeriodDetails period,
                                          String nextState, Long closeId) {
        if (closingRepository.transitionPeriod(period.id(), session.periodVersionAtOpen() + 1,
                "COUNTING", nextState, closeId) != 1) {
            throw new IllegalStateException("Cash period changed while its count was finalized");
        }
    }

    private CashClosingViews.NextTask terminalNextTask(CashClosingRepository.SessionRow session) {
        if (closingRepository.findCloseBySession(session.id()).isPresent()) {
            return CashClosingViews.NextTask.CLOSED;
        }
        CashClosingRepository.PeriodDetails period = closingRepository.findPeriodById(session.periodId())
                .orElseThrow(() -> new IllegalStateException("Count session period disappeared"));
        if (period.state().equals("VARIANCE_PENDING")) {
            return CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED;
        }
        if (session.accountCode().equals(CashControlService.SAFE)) {
            return CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED;
        }
        return CashClosingViews.NextTask.CLOSED;
    }

    private EnumSet<CashClosingViews.AllowedAction> terminalActions(
            CashClosingViews.NextTask next, CurrentActor actor) {
        return switch (next) {
            case VARIANCE_SETTLEMENT_REQUIRED -> actor.isAdmin()
                    ? EnumSet.of(CashClosingViews.AllowedAction.SETTLE_VARIANCE)
                    : EnumSet.noneOf(CashClosingViews.AllowedAction.class);
            case SAFE_ADMIN_APPROVAL_REQUIRED -> actor.isAdmin()
                    ? EnumSet.of(CashClosingViews.AllowedAction.APPROVE_SAFE_CLOSE)
                    : EnumSet.noneOf(CashClosingViews.AllowedAction.class);
            default -> EnumSet.noneOf(CashClosingViews.AllowedAction.class);
        };
    }

    private EnumSet<CashClosingViews.AllowedAction> blindActions(
            String accountCode, long openerOperatorId, CurrentActor actor,
            CashControlRepository.AccountState state, CashClosingViews.NextTask next) {
        EnumSet<CashClosingViews.AllowedAction> actions = EnumSet.noneOf(
                CashClosingViews.AllowedAction.class);
        if (state.pendingHandoverId() != null) return actions;
        boolean safe = accountCode.equals(CashControlService.SAFE);
        boolean currentCustodian = Objects.equals(state.currentCustodianOperatorId(),
                actor.operatorId());
        if ((next == CashClosingViews.NextTask.SUBMIT_COUNT
                || next == CashClosingViews.NextTask.RECOUNT_SECOND
                || next == CashClosingViews.NextTask.RECOUNT_THIRD)
                && (safe || currentCustodian)) {
            actions.add(CashClosingViews.AllowedAction.SUBMIT_COUNT);
        }
        if ((safe && (openerOperatorId == actor.operatorId() || actor.isAdmin()))
                || (!safe && currentCustodian)) {
            actions.add(CashClosingViews.AllowedAction.CANCEL_COUNT);
        }
        if (next == CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED && actor.isAdmin()) {
            actions.add(CashClosingViews.AllowedAction.VIEW_COUNT_ADJUDICATION);
            actions.add(CashClosingViews.AllowedAction.ADJUDICATE_COUNT);
        }
        return actions;
    }

    private void requireFreshCutover(CashControlService.ClosingLockContext locked) {
        boolean stateNotFresh = locked.accountStates().size() != 3
                || locked.periods().values().stream().anyMatch(Objects::nonNull)
                || locked.accountStates().values().stream().anyMatch(state ->
                state.lastEventSeq() != 0 || state.pendingHandoverId() != null
                        || state.currentCustodianOperatorId() != null);
        if (stateNotFresh || closingRepository.countAnyCashFacts() != 0) {
            throw cashControl.businessConflict("CASH_CUTOVER_NOT_READY",
                    "既存の現金管理事実があるため初期基準を開始できません");
        }
    }

    private void assertSameBaseline(CashClosingRepository.BaselineApprovalRow existing,
                                    CurrentActor actor,
                                    CashClosingRequests.BaselineStart command,
                                    String reason) {
        String aggregate = existing.aggregateId();
        String purchase = command.getPurchaseCustodianOperatorId() == null ? ""
                : command.getPurchaseCustodianOperatorId().toString();
        String petty = command.getPettyCustodianOperatorId() == null ? ""
                : command.getPettyCustodianOperatorId().toString();
        if (existing.actorOperatorId() != actor.operatorId()
                || !Objects.equals(existing.reason(), reason)
                || aggregate == null
                || !aggregate.matches("v1\\|date=\\d{4}-\\d{2}-\\d{2}\\|purchase="
                + java.util.regex.Pattern.quote(purchase) + "\\|petty="
                + java.util.regex.Pattern.quote(petty))) {
            throw cashControl.businessIdempotencyConflict();
        }
    }

    private String baselineAggregateId(LocalDate date, long purchaseId, long pettyId) {
        return "v1|date=" + date + "|purchase=" + purchaseId + "|petty=" + pettyId;
    }

    private record NormalizedEnvelopeProof(long envelopeId, String sealNo) { }

    private List<NormalizedEnvelopeProof> normalizeEnvelopeProofs(
            List<CashClosingRequests.EnvelopeProof> rawProofs) {
        if (rawProofs == null) {
            throw cashControl.businessValidation("CASH_SAFE_ENVELOPE_PROOF_INVALID",
                    "封印現金の確認一覧が不正です");
        }
        List<NormalizedEnvelopeProof> result = new ArrayList<>();
        Set<Long> ids = new HashSet<>();
        Set<String> seals = new HashSet<>();
        for (CashClosingRequests.EnvelopeProof raw : rawProofs) {
            Long id = raw == null ? null : raw.getEnvelopeId();
            String seal = raw == null ? null : trimmed(raw.getSealNo());
            if (id == null || id <= 0 || seal == null || !ids.add(id) || !seals.add(seal)) {
                throw cashControl.businessValidation("CASH_SAFE_ENVELOPE_PROOF_INVALID",
                        "封印現金の ID と封印番号は必須かつ重複不可です");
            }
            result.add(new NormalizedEnvelopeProof(id, seal));
        }
        result.sort(Comparator.comparingLong(NormalizedEnvelopeProof::envelopeId));
        return List.copyOf(result);
    }

    private OffsetDateTime normalizeReviewAt(OffsetDateTime raw) {
        if (raw == null) return null;
        return raw.toInstant().truncatedTo(ChronoUnit.MICROS).atOffset(ZoneOffset.UTC);
    }

    private void requireExactEnvelopeSet(List<NormalizedEnvelopeProof> proofs,
                                         List<CashClosingRepository.EligibleEnvelope> eligible) {
        if (proofs.size() != eligible.size()) {
            throw cashControl.businessConflict("CASH_SAFE_ENVELOPE_SET_CHANGED",
                    "点検開始時点の封印現金をすべて正確に確認してください");
        }
        for (int index = 0; index < eligible.size(); index++) {
            NormalizedEnvelopeProof proof = proofs.get(index);
            CashClosingRepository.EligibleEnvelope envelope = eligible.get(index);
            if (proof.envelopeId() != envelope.envelopeId()
                    || !proof.sealNo().equals(envelope.sealNo())) {
                throw cashControl.businessConflict("CASH_SAFE_ENVELOPE_SET_CHANGED",
                        "点検開始時点の封印現金をすべて正確に確認してください");
            }
        }
    }

    private CashClosingViews.SafeFinalizeResult validateSafeReplay(
            CashClosingRepository.SafeCloseReplay replay, CurrentActor actor,
            CashClosingRepository.SessionRow session,
            CashClosingRepository.AttemptRow selected,
            List<NormalizedEnvelopeProof> proofs, OffsetDateTime reviewAt) {
        if (replay.periodId() != session.periodId()
                || !replay.sessionId().equals(session.id())
                || replay.selectedAttemptId() != selected.id()
                || replay.closedByOperatorId() != actor.operatorId()
                || !Objects.equals(replay.approvedByOperatorId(), actor.operatorId())) {
            throw cashControl.businessIdempotencyConflict();
        }
        List<CashClosingRepository.EligibleEnvelope> eligible =
                closingRepository.eligibleEnvelopes(session.frozenCustodySeq());
        requireExactEnvelopeSet(proofs, eligible);
        List<CashClosingRepository.EnvelopeVerification> verifications =
                closingRepository.closeEnvelopeVerifications(replay.closeVersionId());
        if (verifications.size() != eligible.size()) {
            throw new IllegalStateException("Persisted SAFE envelope verification graph is incomplete");
        }
        for (int index = 0; index < eligible.size(); index++) {
            var envelope = eligible.get(index);
            var verification = verifications.get(index);
            if (verification.envelopeId() != envelope.envelopeId()
                    || !verification.sealNo().equals(envelope.sealNo())
                    || verification.verifiedAmount() != envelope.amount()
                    || verification.verifiedByOperatorId() != actor.operatorId()) {
                throw new IllegalStateException("Persisted SAFE envelope verification graph changed");
            }
        }
        var varianceCase = closingRepository.safeVarianceCase(replay.closeVersionId());
        boolean mismatch = session.frozenExpectedTotal() != null
                && selected.countedTotal() != session.frozenExpectedTotal();
        if (mismatch != varianceCase.isPresent()) {
            throw new IllegalStateException("Persisted SAFE variance graph changed");
        }
        if (mismatch && !sameInstant(varianceCase.get().nextReviewAt(), reviewAt)) {
            throw cashControl.businessIdempotencyConflict();
        }
        if (!mismatch && reviewAt != null) {
            throw cashControl.businessIdempotencyConflict();
        }
        return new CashClosingViews.SafeFinalizeResult(session.id(), replay.closeVersionId(),
                replay.state(), CashClosingViews.NextTask.CLOSED);
    }

    private boolean sameInstant(OffsetDateTime left, OffsetDateTime right) {
        return left == null ? right == null
                : right != null && left.toInstant().truncatedTo(ChronoUnit.MICROS)
                .equals(right.toInstant().truncatedTo(ChronoUnit.MICROS));
    }

    private String safePayloadDigest(long actorId, UUID sessionId, long selectedAttemptId,
                                     String reason, OffsetDateTime reviewAt,
                                     List<NormalizedEnvelopeProof> proofs) {
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (DataOutputStream output = new DataOutputStream(bytes)) {
                writeCanonical(output, "v1");
                writeCanonical(output, Long.toString(actorId));
                writeCanonical(output, sessionId.toString());
                writeCanonical(output, Long.toString(selectedAttemptId));
                writeCanonical(output, reason);
                writeCanonical(output, reviewAt == null ? null : reviewAt.toInstant().toString());
                output.writeInt(proofs.size());
                for (NormalizedEnvelopeProof proof : proofs) {
                    writeCanonical(output, Long.toString(proof.envelopeId()));
                    writeCanonical(output, proof.sealNo());
                }
            }
            return java.util.HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(bytes.toByteArray()));
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to encode SAFE canonical payload", exception);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 unavailable", impossible);
        }
    }

    private void writeCanonical(DataOutputStream output, String value) throws IOException {
        if (value == null) {
            output.writeInt(-1);
            return;
        }
        byte[] encoded = value.getBytes(StandardCharsets.UTF_8);
        output.writeInt(encoded.length);
        output.write(encoded);
    }

    private CashClosingViews.BaselineResult baselineResult() {
        return new CashClosingViews.BaselineResult(null,
                CashClosingViews.NextTask.BASELINE_COUNT_REQUIRED,
                EnumSet.of(CashClosingViews.AllowedAction.START_COUNT));
    }

    private CashControlService.BusinessServerTime closingServerTime() {
        var instant = clock.instant();
        return new CashControlService.BusinessServerTime(
                java.time.OffsetDateTime.ofInstant(instant, java.time.ZoneOffset.UTC),
                instant.atZone(JST).toLocalDate());
    }

    private String requireAccount(String raw) {
        String account = raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
        if (!account.equals(CashControlService.SAFE)
                && !account.equals(CashControlService.PURCHASE)
                && !account.equals(CashControlService.PETTY)) {
            throw new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                    "CASH_ACCOUNT_INVALID", "現金口座が不正です");
        }
        return account;
    }

    private Map<Integer, Integer> deriveFinalVector(Map<Integer, Integer> initial,
                                                    Map<Integer, Integer> movement,
                                                    boolean subtract) {
        LinkedHashMap<Integer, Integer> result = new LinkedHashMap<>();
        try {
            for (int denomination : CashCountDenominations.fromOrderedMap(initial)
                    .asOrderedMap().keySet()) {
                int initialQuantity = initial.get(denomination);
                int movementQuantity = movement.get(denomination);
                int finalQuantity = subtract
                        ? Math.subtractExact(initialQuantity, movementQuantity)
                        : Math.addExact(initialQuantity, movementQuantity);
                if (finalQuantity < 0) throw new ArithmeticException("negative quantity");
                result.put(denomination, finalQuantity);
            }
        } catch (ArithmeticException | NullPointerException exception) {
            throw cashControl.businessValidation("CASH_VARIANCE_SETTLEMENT_MISMATCH",
                    "差異精算金種を逐項計算できません");
        }
        return result;
    }

    private String trimmed(String raw) {
        if (raw == null) return null;
        String value = raw.trim();
        return value.isEmpty() ? null : value;
    }
}
