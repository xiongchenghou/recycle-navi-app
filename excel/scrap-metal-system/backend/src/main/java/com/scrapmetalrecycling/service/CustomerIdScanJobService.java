package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import static com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException;

/**
 * 複合機スキャンの依頼と引き取り（V74）。
 *
 * <h2>状態機</h2>
 * <pre>
 *   REQUESTED ──(エージェントが引き取る)──▶ CLAIMED ──▶ SCANNING ──▶ DONE
 *        │                                     │
 *        ├──(人が取り消す)──▶ CANCELLED         └──(読み取り失敗)──▶ FAILED
 *        └──(3 分で時間切れ)──▶ EXPIRED
 * </pre>
 *
 * <h2>3 つの判断</h2>
 * <ol>
 *   <li><b>READY のエージェントにしか派単しない。</b> BUSY / ERROR に渡すと、
 *       依頼は「引き取られたのに何も起きない」状態で 3 分待たされる。</li>
 *   <li><b>依頼を出す時点で応答が無ければ 409。</b> 黙って作ると、現場は
 *       3 分待ってから手動アップロードへ回ることになる（そのぶん客を待たせる）。</li>
 *   <li><b>失効した依頼の結果は受け取る。</b> 紙は実際に読み取れているので、
 *       捨てると仕事そのものが消える。<b>取り消された</b>依頼だけ 410 で拒む ——
 *       あれは人が「要らない」と言った分。</li>
 * </ol>
 *
 * <h2>3 通りの使い分け（V76）</h2>
 * <p>{@link ScanJobMode} を見よ。{@code COPY_ONLY}（紙だけ・画像を残さない）は
 * <b>状態機の終わり方まで違う</b>: 画像が来ないので {@code /result} では終われず、
 * <b>{@code /print-result} が唯一の完了報告</b>になる。</p>
 */
@Service
@Slf4j
public class CustomerIdScanJobService {

    private static final Set<String> ACTIVE_STATUSES = Set.of("REQUESTED", "CLAIMED", "SCANNING");
    /**
     * 代理が寄越す文字列の上限。<b>移行の列幅と 1 対 1</b>。
     *
     * <p>切り詰めるのは、超過を PostgreSQL に判定させると 22001 で 500 になるから。
     * 依頼側の 500 は「作業行が失効まで残る」で済むが、<b>心跳の 500 は通路全体を殺す</b> ——
     * {@code last_seen_at} が二度と更新されず、以後すべての依頼が 409 AGENT_OFFLINE になる。
     * <b>サーバは、相手が列幅を守ることを前提にしない。</b></p>
     */
    private static final int MESSAGE_MAX = 300;        // error_message / print_error
    private static final int AGENT_ID_MAX = 64;        // scanner_agent_heartbeat.agent_id
    private static final int AGENT_VERSION_MAX = 32;   // 〃 agent_version
    private static final int SCANNER_MODEL_MAX = 64;   // 〃 scanner_model
    private static final int CONFIG_ERROR_MAX = 200;   // 〃 config_error
    /** 活動中の依頼を指す述語。掃除と読み取り時の失効で<b>同じ文字列</b>を使う */
    private static final String ACTIVE_PREDICATE = "status IN ('REQUESTED', 'CLAIMED', 'SCANNING')";
    /**
     * 長ポーリングの待ちを、心跳の寿命よりこれだけ手前で必ず切り上げる。
     * 往復と再接続の分の余裕（{@link #maxLongPollMillis()}）。
     */
    private static final long HEARTBEAT_SAFETY_MS = 5_000;

    private final JdbcTemplate jdbc;
    /**
     * 長ポーリングで待っている代理（{@code ScannerAgentController} が出し入れする）。
     * <b>プロセス内だけ</b>の話なので、後端が 2 台になったら合図は届かない ——
     * そのときも {@code poll} の巡回そのものは残るので、遅くなるだけで壊れはしない。
     */
    private final Set<Runnable> jobWaiters = ConcurrentHashMap.newKeySet();
    private final CustomerIdDocumentAuditService audit;
    private final CustomerIdDocumentService documents;
    /** 顧客未定の便の行き先（V77）。顧客が決まっている便では 1 行も触らない */
    private final CustomerIdDocumentIntakeService intake;
    private final int offlineAfterSeconds;
    private final int ttlSeconds;
    private final boolean sweepEnabled;

    public CustomerIdScanJobService(
            JdbcTemplate jdbc,
            CustomerIdDocumentAuditService audit,
            CustomerIdDocumentService documents,
            CustomerIdDocumentIntakeService intake,
            @Value("${app.scanner-agent.offline-after-seconds:30}") int offlineAfterSeconds,
            @Value("${app.id-document.scan-jobs.ttl-seconds:180}") int ttlSeconds,
            @Value("${app.id-document.scan-jobs.sweep.enabled:true}") boolean sweepEnabled) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.documents = documents;
        this.intake = intake;
        this.offlineAfterSeconds = offlineAfterSeconds;
        this.ttlSeconds = ttlSeconds;
        this.sweepEnabled = sweepEnabled;
    }

    // ================================================================
    // 画面側
    // ================================================================

    /**
     * スキャンを依頼する。エージェントが応答していなければ<b>その場で 409</b>。
     *
     * @return 依頼 id
     */
    @Transactional
    public long request(Long customerId, String plateNo, String side, ScanJobMode mode,
                        CurrentActor actor) {
        String normalizedSide = CustomerIdDocumentService.requireSide(side);
        if (customerId != null) {
            requireCustomerExists(customerId);
        }
        requireAgentReady();
        requireScannerFree(customerId);

        // 古い依頼が生きていると、返ってきた画像がどちらの依頼のものか分からない。
        // ⚠️ 顧客未定の便では `customer_id = ?` が 1 行も当たらない（NULL = x は NULL）ので、
        // 述語を分ける。分けないと、置き換えたつもりの古い依頼が生き残って
        // 「押し直したのに前の依頼の結果が返る」になる。
        LocalDateTime now = LocalDateTime.now();
        if (customerId != null) {
            jdbc.update("UPDATE customer_id_scan_jobs SET status = 'CANCELLED', error_message = ?, "
                            + "updated_at = ? WHERE customer_id = ? AND " + ACTIVE_PREDICATE,
                    "新しい依頼で置き換えられました", now, customerId);
        } else {
            jdbc.update("UPDATE customer_id_scan_jobs SET status = 'CANCELLED', error_message = ?, "
                            + "updated_at = ? WHERE customer_id IS NULL AND " + ACTIVE_PREDICATE,
                    "新しい依頼で置き換えられました", now);
        }

        String normalizedPlate = CustomerIdDocumentService.clip(
                CustomerIdDocumentService.blankToNull(plateNo),
                CustomerIdDocumentIntakeService.PLATE_NO_MAX);
        Long jobId = jdbc.queryForObject(
                "INSERT INTO customer_id_scan_jobs "
                        + "(customer_id, plate_no, side, print_copy, store_image, status, "
                        + " requested_by_operator_id, requested_by_login_code, requested_by_name, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, ?, ?, ?, 'REQUESTED', ?, ?, ?, ?, ?, ?) RETURNING id",
                Long.class,
                customerId, normalizedPlate, normalizedSide, mode.printCopy(), mode.storeImage(),
                actor != null ? actor.operatorId() : null,
                actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null,
                now, now, now.plusSeconds(ttlSeconds));

        // 何を頼んだかを監査に残す。「画像を残さない」は<b>後から証明できない</b>ので、
        // 頼んだ時点で書いておく（完了側の PAPER_ONLY と対になる）。
        // 顧客未定の便は customer_id を持てないので、預かり側の書式で残す
        if (customerId != null) {
            audit.record(customerId, null, normalizedSide, "SCAN", actor, mode.auditDetail());
        } else {
            audit.recordIntake(null, normalizedSide, "INTAKE", actor,
                    "顧客未定のまま依頼: " + mode.auditDetail());
        }

        // 長ポーリングで待っている代理を起こす。
        // 🔴 <b>commit の後で</b>起こす —— 先に起こすと、起きた側は別のトランザクションで
        // 探しに行き、まだ見えない行を空振りしてそのまま待ちへ戻る。合図は 1 回きりなので、
        // その依頼は次の巡回まで（＝長ポーリングをやめたのと同じだけ）宙吊りになる。
        wakeJobWaitersAfterCommit();
        return jobId == null ? 0L : jobId;
    }

    /**
     * 依頼の状態。読むついでに時間切れを反映する（掃除ジョブを待たない）。
     *
     * <p><b>失効は読んだ 1 行だけで判定する。</b> 画面はダイアログを開いている間
     * 1.5 秒ごとにここを叩くので、以前のように毎回<b>表全体</b>の UPDATE を撃つと、
     * 何も期限切れでない時でも書き込みが延々と発生する。行はもう手元にあるので、
     * その {@code expires_at} を見て、本当に過ぎている時だけ 1 行を書く。
     * 全体の網は {@code @Scheduled} の掃除が引き続き担う。</p>
     */
    @Transactional
    public ScanJobView get(Long customerId, long jobId) {
        // ⚠️ `j.customer_id = ?` は NULL の行に絶対当たらない。顧客未定の依頼を
        // 画面が輪詢できないと、押した人には「ずっと読み取り中」に見える。
        // 述語を分けることで「顧客未定の口からは顧客未定の行しか見えない」も同時に保つ
        //（持ち主の無い行に持ち主の検査は掛けられないので、口のほうで絞る）。
        String ownership = customerId != null ? "j.customer_id = ?" : "j.customer_id IS NULL";
        Object[] args = customerId != null
                ? new Object[]{jobId, customerId} : new Object[]{jobId};
        List<LoadedJob> rows = jdbc.query(
                "SELECT j.id, j.status, j.error_message, j.side, j.print_copy, j.store_image, "
                        + "j.printed, j.print_error, j.updated_at, j.expires_at, j.intake_id, "
                        + "d.ocr_status "
                        + "FROM customer_id_scan_jobs j "
                        + "LEFT JOIN customer_id_documents d ON d.id = j.document_id "
                        + "WHERE j.id = ? AND " + ownership,
                (rs, rowNum) -> new LoadedJob(
                        new ScanJobView(
                                rs.getLong("id"), rs.getString("status"), rs.getString("error_message"),
                                rs.getString("side"), rs.getString("ocr_status"),
                                rs.getBoolean("print_copy"),
                                ScanJobMode.of(rs.getBoolean("print_copy"), rs.getBoolean("store_image")),
                                (Boolean) rs.getObject("printed"), rs.getString("print_error"),
                                rs.getObject("updated_at", LocalDateTime.class),
                                // 🔴 primitive で読まない。SQL の NULL が 0 になり、
                                //    「預かり 0 番」という実在しない行を画面が紐付けようとする
                                (Long) rs.getObject("intake_id")),
                        rs.getObject("expires_at", LocalDateTime.class)),
                args);
        if (rows.isEmpty()) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "JOB_NOT_FOUND", "依頼が見つかりません");
        }

        LoadedJob loaded = rows.getFirst();
        ScanJobView view = loaded.view();
        LocalDateTime now = LocalDateTime.now();
        if (isActive(view.status()) && loaded.expiresAt() != null && loaded.expiresAt().isBefore(now)) {
            jdbc.update("UPDATE customer_id_scan_jobs SET status = 'EXPIRED', updated_at = ? "
                            + "WHERE id = ? AND " + ACTIVE_PREDICATE,
                    now, jobId);
            // 書いた結果を応答にも映す（読んだ値と DB がずれたまま返さない）
            return new ScanJobView(view.id(), "EXPIRED", view.errorMessage(), view.documentSide(),
                    view.ocrStatus(), view.printCopy(), view.mode(), view.printed(),
                    view.printError(), now, view.intakeId());
        }
        return view;
    }

    /** 人が止める。活動中の依頼にだけ効く（終わった依頼を後から取り消さない） */
    @Transactional
    public void cancel(Long customerId, long jobId) {
        if (customerId != null) {
            jdbc.update("UPDATE customer_id_scan_jobs SET status = 'CANCELLED', updated_at = ? "
                            + "WHERE id = ? AND customer_id = ? AND " + ACTIVE_PREDICATE,
                    LocalDateTime.now(), jobId, customerId);
            return;
        }
        jdbc.update("UPDATE customer_id_scan_jobs SET status = 'CANCELLED', updated_at = ? "
                        + "WHERE id = ? AND customer_id IS NULL AND " + ACTIVE_PREDICATE,
                LocalDateTime.now(), jobId);
    }

    /** 画面が見る「エージェントは生きているか」 */
    @Transactional(readOnly = true)
    public AgentStatus agentStatus() {
        Heartbeat row = heartbeatRow();
        if (row == null) {
            return new AgentStatus(false, null, null, null, null);
        }
        boolean supported = Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT slip_print_supported FROM scanner_agent_heartbeat WHERE id=1", Boolean.class));
        return new AgentStatus(isFresh(row.lastSeenAt()), row.lastSeenAt(),
                row.scannerStatus(), row.agentVersion(), row.scannerModel(), supported);
    }

    // ================================================================
    // エージェント側
    // ================================================================

    /**
     * ハートビートを上書きし、READY のときだけ最も古い依頼を 1 件<b>原子的に</b>引き取る。
     *
     * <p>{@code FOR UPDATE SKIP LOCKED} を使うのは、将来 2 台目のエージェントが
     * 増えたときに同じ依頼を掴まないため。1 台のうちは効果が見えないが、
     * 「増えた日に静かに二重スキャンする」形を残さない。</p>
     */
    @Transactional
    public Optional<ClaimedJob> poll(String agentId, String agentVersion,
                                     String scannerStatus, String scannerModel) {
        // V84以前の呼び出し互換。既定version=1の間は旧代理も従来どおり派単する。
        return poll(agentId, agentVersion, scannerStatus, scannerModel,
                false, null, null, 1L);
    }

    /**
     * V84: 心跳に遠隔設定の適用状態も載せる。設定が未適用・失敗中なら新しい仕事を渡さない。
     * 既に走っている仕事は代理側が完了させ、空いた次のpollで設定を適用する。
     */
    @Transactional
    public Optional<ClaimedJob> poll(String agentId, String agentVersion,
                                     String scannerStatus, String scannerModel,
                                     Boolean remoteConfigSupported, Long appliedConfigVersion,
                                     String configError, long desiredConfigVersion) {
        LocalDateTime now = LocalDateTime.now();
        // 一度だけ正規化して使い回す（2 回呼ぶと「記録した値」と「派単の判定」がずれうる）
        String status = normalizeScannerStatus(scannerStatus);
        jdbc.update("INSERT INTO scanner_agent_heartbeat "
                        + "(id, agent_id, agent_version, scanner_status, scanner_model, "
                        + " remote_config_supported, applied_config_version, config_error, "
                        + " last_seen_at, poll_count, updated_at) "
                        + "VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?) "
                        + "ON CONFLICT (id) DO UPDATE SET agent_id = EXCLUDED.agent_id, "
                        + "agent_version = EXCLUDED.agent_version, "
                        + "scanner_status = EXCLUDED.scanner_status, "
                        + "scanner_model = EXCLUDED.scanner_model, "
                        + "remote_config_supported = EXCLUDED.remote_config_supported, "
                        + "applied_config_version = EXCLUDED.applied_config_version, "
                        + "config_error = EXCLUDED.config_error, "
                        + "last_seen_at = EXCLUDED.last_seen_at, "
                        + "poll_count = scanner_agent_heartbeat.poll_count + 1, "
                        + "updated_at = EXCLUDED.updated_at",
                clip(agentId, AGENT_ID_MAX), clip(agentVersion, AGENT_VERSION_MAX),
                status, clip(scannerModel, SCANNER_MODEL_MAX),
                Boolean.TRUE.equals(remoteConfigSupported), appliedConfigVersion,
                clip(configError, CONFIG_ERROR_MAX),
                now, now);

        expireOverdue();
        if (!"READY".equals(status)
                || !configurationReady(remoteConfigSupported, appliedConfigVersion,
                configError, desiredConfigVersion)) {
            // BUSY / ERROR に渡すと「引き取られたのに何も起きない」依頼になる
            return Optional.empty();
        }

        return claimNext(agentId, now);
    }

    /**
     * 旧代理は既定version=1だけ互換。管理者が一度でも遠隔設定を変えたら、対応代理へ
     * 更新されるまで派単を止める。「保存済みなのに機械は旧設定」の静かな不一致を作らない。
     */
    public static boolean configurationReady(Boolean supported, Long appliedVersion,
                                             String configError, long desiredVersion) {
        if (!Boolean.TRUE.equals(supported)) return desiredVersion == 1L;
        if (configError != null && !configError.isBlank()) return false;
        return appliedVersion != null && appliedVersion == desiredVersion;
    }

    /**
     * 長ポーリングで待っている間の<b>引き取りだけ</b>（心跳は打たない）。
     *
     * <p>🔴 <b>{@code REQUIRES_NEW}。</b>これは {@code request()} の afterCommit から呼ばれる ——
     * そのときスレッドには<b>既に commit 済みの</b>トランザクションがまだ結び付いており、
     * 既定の {@code REQUIRED} で入ると引き取りの UPDATE がそこへ相乗りして
     * <b>誰も commit しない</b>（接続が返るときに巻き戻る）。仕事は静かに消え、
     * 依頼は TTL いっぱい「引き取られたのに誰も持っていない」状態で沈む。</p>
     *
     * <p>⚠️ <b>このクラスの中から呼ばないこと。</b> 自己呼び出しはプロキシを通らず、
     * 上の伝播属性がまるごと効かない。呼ぶのは待ち手（コントローラ）側。</p>
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Optional<ClaimedJob> claimPending(String agentId) {
        return claimNext(agentId, LocalDateTime.now());
    }

    /**
     * 最も古い {@code REQUESTED} を 1 件だけ引き取る。
     * <b>心跳と申告の判定は呼び出し側</b>（ここは引き取りだけを見る）。
     */
    private Optional<ClaimedJob> claimNext(String agentId, LocalDateTime now) {
        // ⚠️ 時刻は now() ではなく<b>アプリが渡す</b> —— RDS の now() は UTC で 9 時間ずれる
        //（CLAUDE.md「時刻列に UTC と JST が同居している」）
        List<ClaimedJob> claimed = jdbc.query(
                "UPDATE customer_id_scan_jobs SET status = 'CLAIMED', agent_id = ?, "
                        + "claimed_at = ?, updated_at = ? "
                        + "WHERE id = (SELECT id FROM customer_id_scan_jobs "
                        + "            WHERE status = 'REQUESTED' "
                        + "            ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) "
                        + "RETURNING id, customer_id, plate_no, side, print_copy, store_image",
                // ⚠️ getLong ではなく getObject —— getLong は SQL の NULL を 0 で返し、
                // 「顧客 0 番」として代理へ届く（V77 で customer_id が NULL 可になった）
                (rs, rowNum) -> new ClaimedJob(rs.getLong("id"),
                        rs.getObject("customer_id", Long.class),
                        null, rs.getString("plate_no"), rs.getString("side"),
                        rs.getBoolean("print_copy"),
                        ScanJobMode.of(rs.getBoolean("print_copy"), rs.getBoolean("store_image"))),
                clip(agentId, AGENT_ID_MAX), now, now);
        if (claimed.isEmpty()) return Optional.empty();

        ClaimedJob job = claimed.getFirst();
        // 顧客名はエージェントの画面（＝事務所 PC のログ）に出す一行だけに使う。
        // 顧客未定の便では引かない（引くと customers WHERE id = 0 を撃って毎回空振りする）
        return Optional.of(new ClaimedJob(job.id(), job.customerId(),
                job.customerId() == null ? null : customerNameOrNull(job.customerId()),
                job.plateNo(), job.side(), job.printCopy(), job.mode()));
    }

    /**
     * 長ポーリングで待つ代理を登録する（{@code ScannerAgentController} が呼ぶ）。
     *
     * <p>起こされた側は<b>自分で</b>{@link #claimPending} を叩く。ここで引き取らないのは、
     * 引き取った仕事を受け取れるのは<b>待っている応答だけ</b>だから ——
     * ここで引き取ると、渡す先が無いまま CLAIMED の行だけが残る。</p>
     */
    public void addJobWaiter(Runnable waiter) {
        jobWaiters.add(waiter);
    }

    /** 待ちを降りる。応答が決着したら<b>必ず</b>呼ぶ（呼ばないと次の依頼で幽霊が起きる）。 */
    public void removeJobWaiter(Runnable waiter) {
        jobWaiters.remove(waiter);
    }

    /**
     * 長ポーリングで待ってよい上限。<b>心跳が切れない範囲に必ず収める。</b>
     *
     * <p>心跳は poll に相乗りしているので、待っている間 {@code last_seen_at} は進まない。
     * オフライン判定（{@code app.scanner-agent.offline-after-seconds}）を超えて待たせると、
     * 代理は生きているのに画面が「スキャナー オフライン」になり、
     * <b>依頼そのものが 409 で作れなくなる</b> —— 速くするための変更で機能が止まる。
     * 待ち時間の設定を誰がどう変えても、ここで頭を押さえる。</p>
     */
    public long maxLongPollMillis() {
        return Math.max(1_000L, offlineAfterSeconds * 1000L - HEARTBEAT_SAFETY_MS);
    }

    /**
     * この申告なら派単を待ってよいか。<b>READY のときだけ。</b>
     *
     * <p>BUSY / ERROR の poll を抱え込むと、心跳の {@code scanner_status} がその間ずっと
     * 古いままになる。{@code requireScannerFree} はそれを読むので、
     * <b>読み取りが終わっているのに 25 秒間 SCANNER_BUSY で断られる</b>。
     * 状態の申告は待たせずに返す。</p>
     *
     * <p>判定を {@link #normalizeScannerStatus} と共有するのは意図的 ——
     * 「READY とは何か」が 2 か所に分かれると、片方だけ直った日に静かにずれる。</p>
     */
    public static boolean waitableStatus(String scannerStatus) {
        return "READY".equals(normalizeScannerStatus(scannerStatus));
    }

    /**
     * commit を待ってから待ち手を起こす。トランザクションの外で呼ばれたら即座に起こす
     * （単体試験と、将来トランザクション無しで呼ばれた場合の両方で意味が通るように）。
     */
    private void wakeJobWaitersAfterCommit() {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            wakeJobWaiters();
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { wakeJobWaiters(); }
        });
    }

    public void notifyJobWaiters() { wakeJobWaiters(); }

    private void wakeJobWaiters() {
        for (Runnable waiter : jobWaiters) {
            try {
                waiter.run();
            } catch (RuntimeException e) {
                // ⚠️ ここで投げると、<b>依頼を出した人の応答</b>が 500 になる（afterCommit は
                // 依頼側のスレッドで走る）。行はもう入っているので、依頼は成功として返し、
                // 引き取りは次の巡回に任せる ＝ 長ポーリング前と同じ速さに落ちるだけ。
                log.warn("scan job waiter threw: {}", e.toString());
            }
        }
    }

    /**
     * 「読み取り中」。状態機を外から自由に動かさせないため SCANNING 以外は受け付けない。
     *
     * <p>🔴 <b>返り値は代理の安全装置。</b>「いま状態は何か」「依頼が作られてから何ミリ秒か」を
     * 返す。代理は物理走査をやり直す前にこれを見て、<b>取り消された・失効した・古すぎる</b>
     * 依頼のために原稿台を読むのをやめる。</p>
     *
     * <p>なぜ要るか: 走査は「押した瞬間」に縛られていなかった。複合機が塞がっていると
     * 代理は最大 110 秒のあいだ 2/4/8 秒おきに<b>物理走査をやり直し続ける</b>。その間に
     * 証件は返却され、次の客の証件が台に載る —— 遅れて成功した走査は<b>別人の免許証を
     * この顧客の写しとして</b>保管する。人が「中止」を押しても代理には届かないので、
     * 同じことが起きる（中止は行を CANCELLED にするだけで、代理は走査を続ける）。</p>
     *
     * <p>⚠️ 状態を<b>先に読んでから</b>更新する。順序が逆だと CANCELLED を自分で
     * SCANNING へ戻してしまい、この安全装置が自分の見る材料を壊す
     * （UPDATE の WHERE は ACTIVE のみだが、返す値は更新後の行から取ってはいけない）。</p>
     */
    @Transactional
    public ProgressView progress(long jobId, String status) {
        if (!"SCANNING".equals(status)) {
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "INVALID_PROGRESS",
                    "進捗として受け付けるのは SCANNING のみです");
        }
        LocalDateTime now = LocalDateTime.now();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT status, created_at FROM customer_id_scan_jobs WHERE id = ?", jobId);
        if (rows.isEmpty()) {
            // 依頼ごと消えている（顧客削除など）。代理には「もう自分の仕事ではない」と伝える
            return new ProgressView("GONE", Long.MAX_VALUE);
        }
        Map<String, Object> row = rows.getFirst();
        String current = (String) row.get("status");
        LocalDateTime createdAt = toLocalDateTime(row.get("created_at"));
        long ageMs = createdAt == null ? 0L : Duration.between(createdAt, now).toMillis();

        jdbc.update("UPDATE customer_id_scan_jobs SET status = 'SCANNING', updated_at = ? "
                        + "WHERE id = ? AND " + ACTIVE_PREDICATE,
                now, jobId);

        // 生きている依頼だけが SCANNING へ動く。動かなかった行は current のまま返す
        return new ProgressView(ACTIVE_STATUSES.contains(current) ? "SCANNING" : current, ageMs);
    }

    /**
     * 代理へ返す進捗の答え。
     *
     * @param status 依頼の現在の状態。行が消えていれば {@code "GONE"}
     * @param ageMs  依頼が作られてからの経過ミリ秒（鮮度の判定に使う）
     */
    public record ProgressView(String status, long ageMs) {
    }

    /**
     * ⚠️ PostgreSQL の JDBC は {@code getObject()} で TIMESTAMP を
     * {@code java.sql.Timestamp} として返すので、素朴なキャストは<b>本番で初めて</b>
     * ClassCastException になる（Mockito でマッパを差し替える単体テストでは絶対に出ない）。
     */
    private static LocalDateTime toLocalDateTime(Object value) {
        if (value instanceof LocalDateTime v) return v;
        if (value instanceof java.sql.Timestamp v) return v.toLocalDateTime();
        return null;
    }

    /**
     * 読み取れた画像を受け取る。
     *
     * <p><b>失効していても受け取る</b>（{@code late = true} で返す）—— 紙は実際に
     * 読み取れているので、捨てると仕事が消える。<b>取り消された依頼だけ 410</b>。</p>
     */
    @Transactional
    public CompletionResult complete(long jobId, String mime, String imageBase64) {
        Map<String, Object> job = requireJob(jobId);
        // 顧客未定の同時再送は最初の保存を待つ。既存顧客の保存は顧客→依頼の
        // 統合・削除ロック順を逆転させない（この経路へ依頼行ロックを先に足さない）。
        if (job.get("customer_id") == null) job = requireJob(jobId, true);
        String status = (String) job.get("status");
        if ("CANCELLED".equals(status)) {
            throw new IdDocumentException(HttpStatus.GONE, "JOB_CANCELLED",
                    "この依頼は取り消されています");
        }
        // 🔴 COPY_ONLY の約束は「画像はどこにも保存しない」。
        // 代理に mode を渡して上げさせないのが本筋だが、<b>それだけでは約束を守れない</b> ——
        // 古い版の代理・作りかけの代理・手で叩いた誰かは、mode を知らずに上げてくる。
        // 受け口で拒めば、誰が何を送っても保存は起こらない（「上げてから消す」ではない。
        // あれは一度でも旅をしているので、この機能が売っているものとは別物）。
        if (!storesImage(job)) {
            throw new IdDocumentException(HttpStatus.CONFLICT, "IMAGE_NOT_ACCEPTED",
                    "この依頼は紙のコピーだけです。画像は受け取りません");
        }
        Long customerId = job.get("customer_id") == null ? null
                : ((Number) job.get("customer_id")).longValue();
        String resultColumn = customerId == null ? "intake_id" : "document_id";
        Long existingResultId = job.get(resultColumn) == null ? null
                : ((Number) job.get(resultColumn)).longValue();
        if ("DONE".equals(status) && existingResultId != null) {
            // 再送（応答が届かず代理が投げ直した等）。もう一度保存すると
            // 画像を上書きし、ocr_status を PENDING へ戻し、OCR の料金をもう一度払う。
            // 既にある結果をそのまま返す。
            log.info("id-document scan job {} already completed; returning {}={}",
                    jobId, resultColumn, existingResultId);
            return new CompletionResult(existingResultId, false, customerId == null);
        }
        // 🔴 <b>素で `((Number) job.get("customer_id")).longValue()` と書かない。</b>
        // V77 以降この値は NULL になりうる ——（Number）null は転型を素通りし、
        // longValue() の瞬間に NPE で 500。走査は成功しているのに画像が捨てられる。
        String side = (String) job.get("side");
        CurrentActor requester = requesterOf(job);

        if (customerId == null) {
            // 顧客未定の便。顧客側の表は UNIQUE(customer_id, side) + ON CONFLICT で成り立っており、
            // Postgres は NULL を互いに別物と見なすので流用できない（V77 の冒頭に実測つきで書いた）
            long intakeId = intake.save((String) job.get("plate_no"), side, mime, imageBase64,
                    null, CustomerIdDocumentService.SOURCE_SCANNER, requester, jobId);
            jdbc.update("UPDATE customer_id_scan_jobs SET status = 'DONE', updated_at = ?, "
                            + "intake_id = ? WHERE id = ?",
                    LocalDateTime.now(), intakeId, jobId);
            return new CompletionResult(intakeId, "EXPIRED".equals(status), true);
        }

        long documentId = documents.save(customerId, side, mime, imageBase64, null,
                CustomerIdDocumentService.SOURCE_SCANNER, requester, jobId);

        jdbc.update("UPDATE customer_id_scan_jobs SET status = 'DONE', updated_at = ?, "
                        + "document_id = ? WHERE id = ?",
                LocalDateTime.now(), documentId, jobId);
        return new CompletionResult(documentId, "EXPIRED".equals(status), false);
    }

    /**
     * 紙の印刷結果。<b>依頼の状態は動かさない</b> ——
     * 印刷の失敗で保存済みの写しを取り消す理由が無い（大王の裁定: 先に保存、印刷は別便）。
     *
     * <h3>取り消された依頼でも受け取る（{@code /result} が 410 なのと非対称。意図的）</h3>
     * <p>2 つの端点は守っているものが違う。</p>
     * <ul>
     *   <li>{@code /result} は<b>個人情報の実体をこれから作る</b>。人が「要らない」と言った
     *       依頼に対して身分証の画像を新しく保存するのは筋が通らないので 410 で拒む。</li>
     *   <li>{@code /print-result} は<b>何も作らない</b>。既に物理世界で起きたこと
     *       （紙が出たか／出なかったか）を書き留めるだけ。ここを 410 にすると、
     *       <b>紙は現実に存在するのに、それを知っている場所がどこにも無くなる</b>。
     *       身分証の紙の写しが行方不明になるほうが、取り消し済みの行に印刷結果が
     *       1 つ残るより明らかに悪い。</li>
     * </ul>
     * <p>順序も効く: 契約 §7.3 は「先に上げて、印刷は別便」なので、
     * <b>印刷してから報告するまでの間に取り消しが入りうる</b>。その窓こそ、
     * 紙の存在を知る唯一の手がかりがこの報告になる場面。</p>
     *
     * <h3>COPY_ONLY だけは、ここが完了報告そのもの（V76）</h3>
     * <p>画像を残さない便には {@code /result} が来ない。紙が出たことが唯一の成果なので、
     * <b>この報告でしか DONE にできない</b>。逆に印刷が転んだら
     * <b>何も残っていない</b>（画像も紙も無い）ので、写し済みには倒さず FAILED にする ——
     * ここを DONE にすると「控えを取ったことになっているのに、どこにも無い」客が生える。</p>
     */
    @Transactional
    public void printResult(long jobId, boolean printed, String printError) {
        Map<String, Object> job = requireJob(jobId);
        LocalDateTime now = LocalDateTime.now();
        String clippedError = clip(printError, MESSAGE_MAX);
        jdbc.update("UPDATE customer_id_scan_jobs SET printed = ?, print_error = ?, updated_at = ? "
                        + "WHERE id = ?",
                printed, clippedError, now, jobId);

        if (storesImage(job)) return;   // 画像で終わる便は今までどおり状態を動かさない
        completePaperOnly(jobId, job, printed, clippedError, now);
    }

    /**
     * 紙だけの便を閉じる。
     *
     * <p><b>取り消された依頼は完了させない</b>（記録は上で済ませてある）。
     * {@code /result} が取り消し済みに 410 を返すのと同じ理由 —— 人が「要らない」と
     * 言ったものを、後から届いた報告で成立させない。紙が現実に出てしまった事実は
     * {@code printed} に残るので、行方不明にはならない。</p>
     *
     * <p><b>既に DONE なら何もしない</b> —— 代理が報告を再送しただけで
     * 監査に PAPER_ONLY が 2 行生えるのは、同じ紙を二度数えているのと同じ。</p>
     */
    private void completePaperOnly(long jobId, Map<String, Object> job, boolean printed,
                                   String printError, LocalDateTime now) {
        String status = (String) job.get("status");
        if ("CANCELLED".equals(status) || "DONE".equals(status)) return;

        if (!printed) {
            jdbc.update("UPDATE customer_id_scan_jobs SET status = 'FAILED', error_message = ?, "
                            + "updated_at = ? WHERE id = ?",
                    printError != null ? printError : "紙のコピーを出せませんでした", now, jobId);
            return;
        }
        jdbc.update("UPDATE customer_id_scan_jobs SET status = 'DONE', updated_at = ? WHERE id = ?",
                now, jobId);
        // 顧客未定の「紙だけ」便は、印を立てる相手がまだ居ない。作業は DONE で終える
        //（紙は出ている）。⚠️ ここで素の転型に戻すと NULL で NPE（V77 で NULL 可になった）
        if (job.get("customer_id") == null) {
            log.info("id-document scan job {} printed paper only without a customer (intake flow)",
                    jobId);
            return;
        }
        documents.markPaperCopyOnly(((Number) job.get("customer_id")).longValue(),
                (String) job.get("side"), requesterOf(job));
    }

    /** 読み取りに失敗した。短い符号 + PII を含まない説明だけを残す */
    @Transactional
    public void fail(long jobId, String error) {
        requireJob(jobId);
        jdbc.update("UPDATE customer_id_scan_jobs SET status = 'FAILED', error_message = ?, "
                        + "updated_at = ? WHERE id = ?",
                clip(error, MESSAGE_MAX), LocalDateTime.now(), jobId);
    }

    // ================================================================
    // 掃除
    // ================================================================

    /**
     * 30 秒ごとに時間切れを反映する。読み取り時の遅延失効と<b>同じ述語</b>を使う。
     *
     * <p>⚠️ <b>{@code @Transactional} を付けない。</b> 付けると、無効化していても
     * メソッド本体に入る前にトランザクションが開き＝接続を取りに行く。テストでは
     * Testcontainers の datasource を閉じた後に時計が鳴り、fork JVM が 30 秒殺されずに
     * 残る（pom.xml の surefire がスケジューラを切っている理由と同じ事故）。
     * 中身は単文の UPDATE なので、自動コミットで足りる。</p>
     */
    @Scheduled(fixedDelay = 30_000, initialDelay = 30_000)
    public void sweepExpired() {
        if (!sweepEnabled) return;
        expireOverdue();
    }

    private void expireOverdue() {
        jdbc.update("UPDATE customer_id_scan_jobs SET status = 'EXPIRED', updated_at = ? "
                        + "WHERE expires_at < ? AND " + ACTIVE_PREDICATE,
                LocalDateTime.now(), LocalDateTime.now());
    }

    // ================================================================
    // Helpers
    // ================================================================

    /**
     * 🔴 <b>複合機が空いているときにしか依頼を作らない。</b>
     *
     * <p><b>依頼の状態ではなく「機器が握っているか」で判断する。</b> 以前はここが
     * {@code status IN ('REQUESTED','CLAIMED','SCANNING')} だけを数えていたが、
     * 代理が原稿台を物理的に握っている時間はそれより長い ——
     * ①画像を上げ終わると行は DONE になるが、そのあと最大 25 秒かけて<b>紙を刷る</b>／
     * ②人が「中止」を押すと行は CANCELLED になるが、代理はまだ<b>走査を続けている</b>／
     * ③180 秒で EXPIRED になっても、アップロードの再試行は<b>それより長く粘る</b>。
     * どの窓でも行は ACTIVE でなくなり、以前は 409 が出ずに次の依頼が通っていた。
     * 通った依頼は代理が空いた 3〜5 秒後に<b>誰も見ていない間に</b>走り、
     * 台に残った前の客の証件をこの顧客の写しとして保管する。</p>
     *
     * <p>代理は {@code run()} の間ずっと {@code scannerStatus=BUSY} を送っている
     * （{@code agentState} の busy は finally で降りる）ので、<b>3 つの窓すべてが
     * この 1 条件で塞がる</b>。サーバは元からこの情報を受け取っていて、使っていなかった。</p>
     *
     * <p>⚠️ <b>同じ客でも断る。</b> 以前は「撮り直しの正規経路」として通していたが、
     * 危ないのは<b>台の中身が入れ替わったかどうか</b>であって客が誰かではない ——
     * 機器が動いている最中に押し直す場面こそ、まさに中止経由の事故が起きる形だった。
     * 撮り直しは走査が終わってから（そのとき代理は READY）できる。</p>
     *
     * <p>⚠️ <b>「取り消してからやり直してください」と案内しない。</b> 旧文面はこの抜け道を
     * 操作員へ教えていた —— 取消は代理に届かないので、案内どおりに動くと必ず事故の形になる。</p>
     *
     * <p>複合機は 1 台・原稿台は 1 枚。動作中に 2 件目を作ると、その依頼は待たされ、
     * 前の走査が終わった数秒後に<b>無人で</b>走る —— そのとき原稿台に載っているのは
     * <b>前の客の免許証</b>か、もう何も無いかのどちらか。前者なら A の証件が B の写しとして
     * 保管される。事故として最も重い形。</p>
     *
     * <p><b>待たせるのではなく断る。</b>設備が 1 台で人が 1 人なので、断っても失うものが無い。
     * 一方「待たせる」は、押した人が何を待っているのか分からないまま危険な走査が走る。</p>
     *
     * <p>⚠️ <b>同じ客の依頼は断らない。</b>あれは「撮り直し」の正規の経路で（上の
     * {@code CANCELLED} への置き換え）、原稿台には同じ客の証件が載っている。
     * 仮に持ち帰られていて白紙になっても、代理側の
     * {@code assertSomethingOnTheGlass} が落とすので、静かな事故にはならない。</p>
     *
     * <p>⚠️ 期限切れの行は数えない。引き取られないまま残った依頼が、
     * 掃除が走るまで<b>全員を締め出す</b>ことになる（護りが業務を止める形）。</p>
     */
    private void requireScannerFree(Long customerId) {
        // ① 機器がいま物理的に原稿台を握っているか。**依頼の状態ではなく代理の申告で見る。**
        Heartbeat beat = heartbeatRow();
        if (beat != null && "BUSY".equals(beat.scannerStatus())) {
            throw new IdDocumentException(HttpStatus.CONFLICT, "SCANNER_BUSY",
                    "複合機がいま動いています。終わってからもう一度どうぞ");
        }
        // ② まだ引き取られていない他の客の依頼（代理は READY なので ① では捕まらない）
        //
        // 🔴 <b>`customer_id <> ?` では NULL の行が絶対に当たらない。</b>
        // SQL の三値論理では `NULL <> 5` は FALSE ではなく NULL で、WHERE に落とされる。
        // V77 で顧客未定の依頼を作れるようにした以上、素の不等号のままだと
        // 「顧客未定の走査が動いている最中に、別の客の依頼が通ってしまう」——
        // しかも<b>門は在るように見える</b>ので誰も気づけない。
        //
        // 顧客が決まっている依頼: NULL 安全な `IS DISTINCT FROM` で、顧客未定の走査も他人として数える。
        // 顧客未定の依頼: 他人 = 顧客が決まっている依頼だけ（他の顧客未定の行は同じ受付の撮り直し）。
        List<Long> others = customerId != null
                ? jdbc.queryForList(
                        "SELECT id FROM customer_id_scan_jobs WHERE " + ACTIVE_PREDICATE
                                + " AND customer_id IS DISTINCT FROM ? AND expires_at > ? "
                                + "ORDER BY created_at LIMIT 1",
                        Long.class, customerId, LocalDateTime.now())
                : jdbc.queryForList(
                        "SELECT id FROM customer_id_scan_jobs WHERE " + ACTIVE_PREDICATE
                                + " AND customer_id IS NOT NULL AND expires_at > ? "
                                + "ORDER BY created_at LIMIT 1",
                        Long.class, LocalDateTime.now());
        if (!others.isEmpty()) {
            throw new IdDocumentException(HttpStatus.CONFLICT, "SCANNER_IN_USE",
                    "別のお客様の読み取りが順番待ちです。終わってからもう一度どうぞ");
        }
    }

    private void requireAgentReady() {
        Heartbeat row = heartbeatRow();
        if (row == null || !isFresh(row.lastSeenAt())) {
            throw new IdDocumentException(HttpStatus.CONFLICT, "AGENT_OFFLINE",
                    "スキャナ連携が応答していません。画面から写真を選んで登録してください");
        }
        if ("ERROR".equals(row.scannerStatus())) {
            throw new IdDocumentException(HttpStatus.CONFLICT, "SCANNER_ERROR",
                    "複合機がエラー状態です。本体を確認するか、画面から写真を選んで登録してください");
        }
    }

    /**
     * ⚠️ {@code queryForList} + キャストにしないこと —— PostgreSQL の JDBC は
     * {@code getObject()} で {@code TIMESTAMP} を {@code java.sql.Timestamp} として返すので、
     * {@code (LocalDateTime)} のキャストは<b>本番で初めて</b> ClassCastException になる
     * （Mockito でマッパを差し替える単体テストでは絶対に出ない類の欠陥）。
     * 型を明示した RowMapper で読む。
     */
    private Heartbeat heartbeatRow() {
        List<Heartbeat> rows = jdbc.query(
                "SELECT agent_id, agent_version, scanner_status, scanner_model, last_seen_at "
                        + "FROM scanner_agent_heartbeat WHERE id = 1",
                (rs, rowNum) -> new Heartbeat(
                        rs.getString("agent_version"), rs.getString("scanner_status"),
                        rs.getString("scanner_model"),
                        rs.getObject("last_seen_at", LocalDateTime.class)));
        return rows.isEmpty() ? null : rows.getFirst();
    }

    record Heartbeat(String agentVersion, String scannerStatus, String scannerModel,
                             LocalDateTime lastSeenAt) {
    }

    private boolean isFresh(LocalDateTime lastSeen) {
        return lastSeen != null
                && lastSeen.isAfter(LocalDateTime.now().minusSeconds(offlineAfterSeconds));
    }

    private Map<String, Object> requireJob(long jobId) {
        return requireJob(jobId, false);
    }

    private Map<String, Object> requireJob(long jobId, boolean lock) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, customer_id, plate_no, intake_id, side, status, print_copy, "
                        + "store_image, document_id, "
                        + "requested_by_operator_id, requested_by_login_code, requested_by_name "
                        + "FROM customer_id_scan_jobs WHERE id = ?" + (lock ? " FOR UPDATE" : ""),
                jobId);
        if (rows.isEmpty()) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "JOB_NOT_FOUND", "依頼が見つかりません");
        }
        return rows.getFirst();
    }

    /**
     * その依頼は画像を保存する便か。
     *
     * <p><b>読めない値は「保存する」に倒す</b>（{@code TRUE} 既定の列と同じ向き）。
     * V76 より前に作られた行・列を選んでいない読み出しでは NULL になりうるが、
     * そのとき保存を止めると<b>実際に読み取れた免許証の画像を捨てる</b>ことになる。
     * 逆向き（読めなければ保存しない）は静かなデータ喪失なので選ばない。</p>
     */
    private static boolean storesImage(Map<String, Object> job) {
        return !Boolean.FALSE.equals(job.get("store_image"));
    }

    /** 依頼を出した人。保存も標記も<b>エージェントではなくこの人</b>の名前で残す */
    private static CurrentActor requesterOf(Map<String, Object> job) {
        return new CurrentActor(
                job.get("requested_by_operator_id") == null ? null
                        : ((Number) job.get("requested_by_operator_id")).longValue(),
                (String) job.get("requested_by_login_code"),
                (String) job.get("requested_by_name"),
                null, Set.of());
    }

    private void requireCustomerExists(long customerId) {
        if (customerNameOrNull(customerId) == null) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "CUSTOMER_NOT_FOUND",
                    "顧客が見つかりません");
        }
    }

    private String customerNameOrNull(long customerId) {
        List<Map<String, Object>> rows =
                jdbc.queryForList("SELECT name FROM customers WHERE id = ?", customerId);
        return rows.isEmpty() ? null : (String) rows.getFirst().get("name");
    }

    /** 列幅で切る。null はそのまま（長さの門であって必須の門ではない） */
    static String clip(String value, int max) {
        if (value == null) return null;
        return value.length() <= max ? value : value.substring(0, max);
    }

    /**
     * 分からない状態はすべて {@code ERROR} に倒す —— <b>null も含めて</b>。
     *
     * <p>null のまま記録すると {@code scanner_status IS NULL} の行ができ、
     * {@code /scanner-agent/status} は「online」と答え、{@code requireAgentReady} も素通りするのに、
     * {@code poll} は READY でないので<b>永久に派単しない</b>。
     * 画面は「スキャナは使えます」と言い、依頼は TTL いっぱい宙吊りになる ——
     * 現場から見て一番たちの悪い壊れ方なので、分からないものは壊れている扱いにする。</p>
     */
    private static String normalizeScannerStatus(String status) {
        if (status == null) return "ERROR";
        String upper = status.trim().toUpperCase();
        return Set.of("READY", "BUSY", "ERROR", "OFFLINE").contains(upper) ? upper : "ERROR";
    }

    static boolean isActive(String status) {
        return ACTIVE_STATUSES.contains(status);
    }

    // ================================================================
    // 応答の形
    // ================================================================

    /**
     * 複合機に何をさせるか（V76）。
     *
     * <p><b>DB が持っているのは 2 つの真偽値だけ</b>（{@code print_copy} = 紙を出すか /
     * {@code store_image} = 画像を残すか）。この列挙はその 2 つの<b>言い換え</b>で、
     * 列としては保存しない —— 保存すると「紙を出すか」を 2 か所が持つことになり、
     * 食い違った日にどちらが正か決められなくなる。線の上と画面はこの 1 語で話し、
     * 変換は {@link #of} 1 か所だけが行う。</p>
     *
     * <p>「紙も画像も無い」は列挙に無い。それは複合機を動かさない入口
     * （「コピー済にする（紙のみ）」）が担うので、作業行そのものを作らない。
     * DB でも {@code ck_customer_id_scan_jobs_outcome} が同じことを言っている。</p>
     */
    public enum ScanJobMode {
        /** 読み取って保存し、紙も 1 枚出す（いちばん多い） */
        SCAN_AND_COPY(true, true, "複合機でスキャン＋コピーを依頼（画像を保存）"),
        /** 読み取って保存するだけ。紙は出さない */
        SCAN_ONLY(false, true, "複合機でスキャンを依頼（画像を保存・紙は出さない）"),
        /** 紙を 1 枚出すだけ。<b>画像は上げさせず、保存もしない</b> */
        COPY_ONLY(true, false, "複合機でコピーのみ依頼（画像は保存しません）");

        private final boolean printCopy;
        private final boolean storeImage;
        private final String auditDetail;

        ScanJobMode(boolean printCopy, boolean storeImage, String auditDetail) {
            this.printCopy = printCopy;
            this.storeImage = storeImage;
            this.auditDetail = auditDetail;
        }

        public boolean printCopy() {
            return printCopy;
        }

        public boolean storeImage() {
            return storeImage;
        }

        /** 監査に残す一行。<b>頼んだ時点</b>で書く（後から「残さなかった」は証明できない） */
        public String auditDetail() {
            return auditDetail;
        }

        /**
         * 列の値から呼び名を作る。<b>{@code storeImage} を先に見る</b> ——
         * 画像を残さない便であることが、代理にとっての唯一の分岐だから。
         */
        public static ScanJobMode of(boolean printCopy, boolean storeImage) {
            if (!storeImage) return COPY_ONLY;
            return printCopy ? SCAN_AND_COPY : SCAN_ONLY;
        }

        /**
         * 画面が寄越した指定を読む。
         *
         * <p><b>知らない語は 400 で断る。</b>既定へ倒すと、いつか
         * 「画像を残さないつもりで押したのに保存されていた」が静かに起こる。</p>
         *
         * <p>{@code mode} が無いのは<b>この機能より前の前端</b>。そのときだけ
         * {@code printCopy} から読む（既定は今までどおりスキャン＋コピー）。</p>
         */
        public static ScanJobMode resolve(String mode, Boolean printCopy) {
            if (mode != null && !mode.isBlank()) {
                String upper = mode.trim().toUpperCase();
                for (ScanJobMode candidate : values()) {
                    if (candidate.name().equals(upper)) return candidate;
                }
                throw new IdDocumentException(HttpStatus.BAD_REQUEST, "INVALID_MODE",
                        "複合機の使い方の指定が読めません");
            }
            return printCopy == null || printCopy ? SCAN_AND_COPY : SCAN_ONLY;
        }
    }

    /**
     * 画面が 1.5 秒ごとに読む依頼の姿。
     *
     * <p>{@code printCopy} と {@code mode} は同じ行から導いた同じ事実の 2 通りの言い方。
     * 前端は {@code mode} を見る（3 通りを区別できるのはこちらだけ）。</p>
     */
    public record ScanJobView(long id, String status, String errorMessage, String documentSide,
                              String ocrStatus, boolean printCopy, ScanJobMode mode,
                              Boolean printed, String printError, LocalDateTime updatedAt,
                              /**
                               * 顧客未定の便が入った<b>預かり行</b>の id。顧客側の依頼では
                               * {@code null}（Jackson の {@code non_null} で欄ごと消える）。
                               *
                               * <p>🔴 <b>これが無いと預かりを顧客へ紐付けられない。</b>
                               * 紐付けの端点は {@code POST /customers/{id}/id-document/attach}
                               * で預かり id を要求するのに、画面が知る手段がどこにも無かった ——
                               * 「顧客が決まる前に受け付ける」という第 2 便の中心機能が、
                               * 受け付けたきり<b>誰にも渡せない</b>状態だった。</p>
                               */
                              Long intakeId) {
    }

    /**
     * 代理へ渡す 1 件。
     *
     * <p>⚠️ {@code printCopy} を残してあるのは<b>この機能より古い代理のため</b>。
     * あちらは {@code mode} を知らないので、消すと紙が出なくなる。
     * 画像を上げるかどうかの判断は {@code mode} 側にしか無い。</p>
     *
     * <p>🔴 <b>{@code customerId} は {@code Long}（primitive の {@code long} ではない）。</b>
     * V77 で顧客未定の依頼を作れるようにしたので、ここが primitive だと JDBC の
     * {@code getLong} が SQL の NULL を <b>0</b> で返し、「顧客 0 番」という実在しない相手の
     * 依頼として代理へ届く（例外も警告も出ない）。{@code null} = 顧客未定＝預かりへ入る便。</p>
     *
     * <p>{@code plateNo} は顧客未定の便で唯一分かっている手掛かり。代理は紙の見出しに使う。</p>
     */
    public record ClaimedJob(long id, Long customerId, String customerName, String plateNo,
                             String side, boolean printCopy, ScanJobMode mode) {
    }

    public record AgentStatus(boolean online, LocalDateTime lastSeenAt, String scannerStatus,
                              String agentVersion, String scannerModel, boolean slipPrintSupported) {
        public AgentStatus(boolean online, LocalDateTime lastSeenAt, String scannerStatus,
                           String agentVersion, String scannerModel) {
            this(online, lastSeenAt, scannerStatus, agentVersion, scannerModel, false);
        }
    }

    /**
     * @param documentId 顧客側の写し id、または（{@code intake} が true のとき）預かり id
     * @param late       失効後に届いた
     * @param intake     顧客未定の便で、預かりへ入った
     */
    public record CompletionResult(long documentId, boolean late, boolean intake) {
    }

    /** 読み出した 1 行と、その行自身の失効期限（遅延失効を行単位で決めるため） */
    record LoadedJob(ScanJobView view, LocalDateTime expiresAt) {
    }
}
