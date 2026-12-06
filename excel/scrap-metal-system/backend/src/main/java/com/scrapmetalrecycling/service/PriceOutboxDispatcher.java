package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.Sha256;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static com.scrapmetalrecycling.util.SqlValues.*;

/**
 * Outbox の投遞。<b>publisher が既定で無効なので、通常は 1 通も出ない。</b>
 *
 * <h2>事務の切り方（ここが正しさの本体）</h2>
 * <p>契約 admin-and-excel-workflows.md §3:
 * 「每次实际发送前必须先持久化 delivery attempt」。
 * HTTP 呼び出しと同じ事務に入れてしまうと、応答が失われた瞬間に
 * <b>attempt 行も一緒にロールバックする</b>。すると次回 {@code idempotent_replay=true}
 * の回執を受け取っても「自分が送った証拠」が無く、正当な replay を拒むしかなくなる。
 * だから 3 段に分ける:</p>
 * <ol>
 *   <li><b>事務 1</b>: 行を掴み、attempt を書き、{@code INFLIGHT} にして <b>COMMIT</b></li>
 *   <li><b>事務の外</b>: HTTP 送信（ここで落ちても attempt は残っている）</li>
 *   <li><b>事務 2</b>: 結果を記録し、状態を進める</li>
 * </ol>
 *
 * <h2>再送は同じバイト</h2>
 * <p>{@code raw_body} を毎回 DB から読む。作り直さない。更新するのは署名 timestamp だけ
 * （契約 canonicalization.md §4）。だからキー順や空白の揺れで検証が落ちることが原理的に無い。</p>
 */
@Service
@Slf4j
public class PriceOutboxDispatcher {

    /** 正式 publication の宛先パス（契約 integration-api.md §1） */
    public static final String PATH_PUBLICATION = "/api/site/v2/integrations/internal/catalog-publications";
    public static final String PATH_CANDIDATE = "/api/site/v2/integrations/internal/catalog-candidates";
    public static final String PATH_STATE = "/api/site/v2/integrations/internal/catalog-state";

    private final JdbcTemplate jdbc;
    private final CatalogPublisher publisher;
    private final PriceReceiptService receipts;
    private final TransactionTemplate tx;
    private final int maxAttempts;
    private final long baseBackoffSeconds;
    private final long maxBackoffSeconds;
    private final long inflightLeaseSeconds;
    private final CatalogErrorValidator errorValidator;

    public PriceOutboxDispatcher(JdbcTemplate jdbc,
                                 CatalogPublisher publisher,
                                 PriceReceiptService receipts,
                                 CatalogErrorValidator errorValidator,
                                 PlatformTransactionManager transactionManager,
                                 @Value("${app.public-price.dispatcher.max-attempts:8}") int maxAttempts,
                                 @Value("${app.public-price.dispatcher.base-backoff-seconds:30}") long baseBackoff,
                                 @Value("${app.public-price.dispatcher.max-backoff-seconds:3600}") long maxBackoff,
                                 @Value("${app.public-price.dispatcher.inflight-lease-seconds:300}") long inflightLease) {
        this.jdbc = jdbc;
        this.publisher = publisher;
        this.receipts = receipts;
        this.errorValidator = errorValidator;
        this.tx = new TransactionTemplate(transactionManager);
        this.maxAttempts = maxAttempts;
        this.baseBackoffSeconds = baseBackoff;
        this.maxBackoffSeconds = maxBackoff;
        this.inflightLeaseSeconds = inflightLease;
    }

    // ========== 停止と観測（リセットの前提条件） ==========

    public boolean isPaused() {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT paused FROM price_dispatcher_state WHERE id = 1", Boolean.class));
    }

    /** リセット前に止める。止めた事実が表に残るので、後から「止めたはず」を検証できる */
    public void pause(String by, String reason) {
        jdbc.update("UPDATE price_dispatcher_state SET paused = TRUE, paused_at = now(), "
                + "paused_by = ?, reason = ?, updated_at = now() WHERE id = 1", by, reason);
        log.warn("公開価格 dispatcher を停止: by={} reason={}", by, reason);
    }

    public void resume(String by) {
        jdbc.update("UPDATE price_dispatcher_state SET paused = FALSE, paused_at = NULL, "
                + "paused_by = ?, reason = NULL, updated_at = now() WHERE id = 1", by);
        log.warn("公開価格 dispatcher を再開: by={}", by);
    }

    /** リセットの門: これが 0 でなければリセットしてはいけない */
    public int pendingOrInflightCount() {
        Integer n = jdbc.queryForObject(
                "SELECT count(*) FROM price_publish_outbox WHERE status IN ('PENDING','INFLIGHT')",
                Integer.class);
        return n == null ? 0 : n;
    }

    // ========== 租約の回収と人手の再開（Codex 審査 #3） ==========

    /**
     * 死んだ送信の後始末。INFLIGHT のまま租約（既定 5 分。HTTP タイムアウト 30 秒より
     * 十分長い）を超えた行は、送信中にプロセスが落ちたと判断して再送可能へ戻す。
     *
     * <p>attempt は<b>送る前に</b> COMMIT 済みなので、実は送れていて応答だけ失った場合でも、
     * 再送に対する {@code idempotent_replay=true} の回執を正当に受理できる（契約 §3）。
     * だから「戻して同じバイトで送り直す」以外の後始末は要らない。</p>
     *
     * <p>attempt_count が上限に達している行は FAILED に戻さず死信にする
     * （crash ループで上限を素通りさせない）。</p>
     *
     * @return 回収した行数
     */
    public int recoverStaleInflight() {
        return tx.execute(status -> {
            List<Map<String, Object>> stale = jdbc.queryForList(
                    "SELECT id, event_id, attempt_count FROM price_publish_outbox "
                            + "WHERE status = 'INFLIGHT' AND locked_at < now() - make_interval(secs => ?) "
                            + "FOR UPDATE SKIP LOCKED", (double) inflightLeaseSeconds);
            for (Map<String, Object> row : stale) {
                String outboxId = str(row.get("id"));
                int attempts = intOrNull(row.get("attempt_count"));
                boolean dead = attempts >= maxAttempts;
                // 所有権も外す（復審 002 P1-04）—— 回収した瞬間に、その attempt は
                // もうこの行の持ち主ではない。後から届いても状態を動かせない。
                // 再送してよい時刻は<b>DB の時計</b>で書く。claim は next_attempt_at <= now() を DB の時計で
                // 比べるので、JVM の時計で書くと DB 側が 1 ms 遅れているだけで回収直後の claim が空振りする
                // （2026-10-17 再現: Docker の DB は JVM より約 1 ms 遅れ、引き継ぎの用例が 200 回に 1 回落ちた）
                jdbc.update("UPDATE price_publish_outbox SET status = ?, locked_at = NULL, "
                                + "next_attempt_at = CASE WHEN ? THEN NULL ELSE now() END, "
                                + "last_error = ?, current_attempt_id = NULL, "
                                + "updated_at = now() WHERE id = ?::uuid",
                        dead ? "DEAD_LETTER" : "FAILED",
                        dead,
                        "INFLIGHT 租約超過（" + inflightLeaseSeconds + " 秒）。送信中にプロセスが"
                                + "落ちたと判断して" + (dead ? "死信にした" : "再送可能へ戻した"),
                        outboxId);
                // 対応する未完了 attempt にも痕跡を残す（「何が起きたか」を後から追えるように）
                jdbc.update("UPDATE price_publish_delivery_attempts SET completed_at = now(), "
                                + "outcome = 'LEASE_EXPIRED', superseded_at = now(), "
                                + "note = 'INFLIGHT 租約超過で回収' "
                                + "WHERE outbox_id = ?::uuid AND completed_at IS NULL", outboxId);
                if (dead) {
                    markPublicationStatus(outboxId, "DEAD_LETTER");
                } else {
                    markPublicationStatus(outboxId, "DELIVERY_FAILED");
                }
                log.warn("INFLIGHT の租約を回収: outbox={} event={} 試行={} → {}",
                        outboxId, str(row.get("event_id")), attempts, dead ? "DEAD_LETTER" : "FAILED");
            }
            return stale.size();
        });
    }

    /**
     * 人手の再開。401/403 等で {@code FAILED + next_attempt_at NULL} に停めた行を、
     * 鍵や権限を直した後に明示的に再送列へ戻す。
     */
    public void retryNow(String outboxId, String by) {
        int updated = jdbc.update("UPDATE price_publish_outbox SET next_attempt_at = now(), "
                + "updated_at = now() WHERE id = ?::uuid AND status = 'FAILED'", outboxId);
        if (updated == 0) {
            throw new IllegalStateException(
                    "この Outbox 行は FAILED ではないため再送列へ戻せません（outbox=" + outboxId + "）");
        }
        log.warn("Outbox の再送を人手で指示: outbox={} by={}", outboxId, by);
    }

    /**
     * RECEIPT_ACCEPTED の後続 —— 官网の公開投影がまだ ready でない状態から、
     * <b>同じ生バイトを意図して再送</b>し、投影状態を取り直す（契約 §6）。
     *
     * <p>自動では行わない（auto-claim の対象は PENDING / FAILED のみ）。
     * 再送は idempotent_replay として受理され、投影が ready なら DELIVERED へ進む。</p>
     */
    public void requestProjectionFollowUp(String outboxId, String by) {
        int updated = jdbc.update("UPDATE price_publish_outbox SET status = 'PENDING', "
                + "next_attempt_at = now(), updated_at = now() "
                + "WHERE id = ?::uuid AND status = 'RECEIPT_ACCEPTED'", outboxId);
        if (updated == 0) {
            throw new IllegalStateException(
                    "この Outbox 行は RECEIPT_ACCEPTED ではないため投影の後続照会はできません"
                            + "（outbox=" + outboxId + "）");
        }
        log.warn("RECEIPT_ACCEPTED の投影後続照会を指示（同じ生バイトの意図的再送）: outbox={} by={}",
                outboxId, by);
    }

    // ========== 投遞 ==========

    /**
     * 送れるものが 1 件あれば 1 件だけ処理する。<b>直列</b>（single-flight）。
     *
     * @return 何もしなかったときは empty
     */
    public Optional<DispatchOutcome> dispatchOnce() {
        if (isPaused()) {
            return Optional.of(DispatchOutcome.skipped("dispatcher が停止中"));
        }
        // enabled だけでなく<b>送れる状態か</b>を丸ごと見る（復審 P2-4）。
        // enabled=true だが宛先も鍵も無い、という設定だと、以前は claim して
        // attempt を作り INFLIGHT にしてから落ちていた —— 1 通も出せないのに
        // 投遞履歴と再試行回数だけが増える。
        String readiness = publisher.readiness();
        if (!readiness.startsWith("ENABLED")) {
            // 既定の状態。行は PENDING のまま残す（消さない・失敗にもしない）
            return Optional.of(DispatchOutcome.skipped(readiness));
        }

        // 署名に使う timestamp は<b>claim の時点で 1 つだけ</b>決める（復審 P2-3）。
        // 以前は attempt に書く値と実際に署名する値を別々に now() から取っていたので、
        // 秒をまたぐと監査記録の signature_timestamp が実際の署名と食い違い、
        // 「この attempt は何を署名したのか」を後から再現できなかった。
        long timestamp = OffsetDateTime.now().toEpochSecond();

        Claim claim = tx.execute(status -> claimNext(timestamp));
        if (claim == null) {
            return Optional.empty();
        }

        // ---- 事務の外で送る。ここで落ちても attempt は既に COMMIT されている ----
        CatalogPublisher.PublisherResponse response = null;
        RuntimeException failure = null;
        try {
            response = publisher.post(pathFor(claim.endpoint()), claim.rawBody(), claim.eventId(), timestamp);
        } catch (RuntimeException e) {
            failure = e;
        }

        final CatalogPublisher.PublisherResponse resp = response;
        final RuntimeException fail = failure;
        return Optional.ofNullable(tx.execute(status -> recordOutcome(claim, resp, fail)));
    }

    /**
     * 事務 1: 次の 1 件を掴み、<b>送る前に</b> attempt を書いて INFLIGHT にする。
     *
     * <p>{@code FOR UPDATE SKIP LOCKED} なので、複数のインスタンスが同時に走っても
     * 同じ行を二重に送らない。{@code available_at} が未来の行は取らない
     * （＝ effectiveAt 到達前は送らない）。</p>
     */
    private Claim claimNext(long signatureTimestamp) {
        // FAILED は next_attempt_at が<b>入っている行だけ</b>拾う。
        // FAILED + next_attempt_at NULL は「待っても直らない（401/403 等）・人手待ち」の
        // 停め方であり、ここで NULL を「即時再送可」と読むと<b>認証拒否を無限に再送する</b>
        // （Codex 審査 #3 が名指しした穴）。人手の再開は retryNow() が next_attempt_at を
        // 入れ直すことで表現する。
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT * FROM price_publish_outbox "
                        + "WHERE available_at <= now() "
                        + "  AND ( (status = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= now())) "
                        + "     OR (status = 'FAILED' AND next_attempt_at IS NOT NULL AND next_attempt_at <= now()) ) "
                        + "ORDER BY available_at, created_at "
                        + "LIMIT 1 FOR UPDATE SKIP LOCKED");
        if (rows.isEmpty()) {
            return null;
        }
        Map<String, Object> row = rows.get(0);
        String outboxId = str(row.get("id"));
        String eventId = str(row.get("event_id"));
        byte[] rawBody = (byte[]) row.get("raw_body");
        String storedSha = str(row.get("raw_body_sha256"));
        int attemptNo = intOrNull(row.get("attempt_count")) + 1;

        // 保存されているバイトが壊れていないことを毎回確かめる。
        // ここが食い違ったまま送ると、官网で checksum が合わず 422 になる
        String actualSha = Sha256.hex(rawBody);
        if (!actualSha.equals(storedSha)) {
            throw new IllegalStateException(
                    "Outbox の生バイトと保存 sha256 が食い違っています（outbox=" + outboxId
                            + " 実測 " + actualSha + " / 保存 " + storedSha + "）。送信しません。");
        }

        String requestId = "req-" + eventId + "-" + attemptNo;
        String attemptId = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO price_publish_delivery_attempts "
                        + "(id, outbox_id, event_id, attempt_no, request_id, raw_body_sha256, "
                        + " signature_timestamp, key_id) "
                        + "VALUES (?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?)",
                attemptId, outboxId, eventId, attemptNo, requestId, storedSha,
                signatureTimestamp, publisher.keyId());
        // 所有権を立てる（復審 002 P1-04）。以後の結果反映はこの token との CAS。
        jdbc.update("UPDATE price_publish_outbox SET status = 'INFLIGHT', attempt_count = ?, "
                + "current_attempt_id = ?::uuid, locked_at = now(), updated_at = now() "
                + "WHERE id = ?::uuid", attemptNo, attemptId, outboxId);

        return new Claim(outboxId, attemptId, eventId, str(row.get("endpoint")),
                rawBody, storedSha, attemptNo, requestId, str(row.get("candidate_id")));
    }

    /** 事務 2: 結果を記録して状態を進める */
    private DispatchOutcome recordOutcome(Claim claim,
                                         CatalogPublisher.PublisherResponse response,
                                         RuntimeException failure) {
        // ---- 所有権の柵（復審 002 P1-04）----
        //
        // lease を超過して回収された後、B が引き継いで成功していることがある。
        // そこへ A（古い attempt）の応答が遅れて届くと、以前は
        // <b>DELIVERED を FAILED に、あるいは RECEIPT_ACCEPTED に巻き戻せた</b>。
        // 終態は単調でなければならないので、持ち主でなくなった attempt の結果は
        // 監査に残すだけで Outbox・publication・receipt には一切触れない。
        if (!stillOwns(claim)) {
            jdbc.update("UPDATE price_publish_delivery_attempts SET completed_at = now(), "
                            + "http_status = ?, outcome = 'LATE_IGNORED', superseded_at = now(), "
                            + "note = ? WHERE id = ?::uuid",
                    response == null ? null : response.status(),
                    "この attempt は既に Outbox の持ち主ではない（lease 回収後の遅延応答）。"
                            + "状態は動かさない", claim.attemptId());
            log.warn("遅れて届いた attempt の結果を無視した: outbox={} attempt={} status={}",
                    claim.outboxId(), claim.attemptId(),
                    response == null ? "transport-failure" : response.status());
            return new DispatchOutcome(claim.outboxId(), claim.eventId(), claim.attemptNo(),
                    response == null ? 0 : response.status(), "LATE_IGNORED",
                    response == null ? null : response.body(),
                    "所有権を失った attempt の応答。終態は降格させない");
        }
        if (failure != null) {
            return failAttempt(claim, null, failure.getClass().getSimpleName() + ": " + failure.getMessage(),
                    failure instanceof CatalogPublisher.PublisherDisabledException ? "DISABLED" : "TRANSPORT");
        }
        int status = response.status();

        if (status == 200) {
            // 200 は<b>成功ではない</b>。回執の形・意味論・凍結 request との関連づけが
            // すべて通って初めて状態を進める（契約 PPS-DEC-009）。
            jdbc.update("UPDATE price_publish_delivery_attempts SET completed_at = now(), "
                    + "http_status = ? WHERE id = ?::uuid", status, claim.attemptId());
            try {
                // endpoint ごとに回執の形が違う（publication 回執 / shadow 回執 / state 応答）
                PriceReceiptService.Outcome accepted = switch (claim.endpoint()) {
                    case "PUBLICATION" -> receipts.accept(
                            claim.outboxId(), claim.attemptId(), response.body());
                    case "SHADOW" -> receipts.acceptShadow(
                            claim.outboxId(), claim.attemptId(), response.body());
                    case "STATE" -> receipts.acceptStateResponse(
                            claim.outboxId(), claim.attemptId(), response.body());
                    default -> throw new IllegalStateException("未知の endpoint: " + claim.endpoint());
                };
                return new DispatchOutcome(claim.outboxId(), claim.eventId(), claim.attemptNo(),
                        status, accepted.publicationStatus(), response.body(), accepted.note());
            } catch (CatalogReceiptValidator.ReceiptInvalidException e) {
                // 契約に合わない回執。200 でも進めず対帳へ
                receipts.toReconciliation(claim.outboxId(), publicationIdOf(claim.outboxId()),
                        claim.attemptId(), "異常 200: " + e.getMessage());
                return new DispatchOutcome(claim.outboxId(), claim.eventId(), claim.attemptNo(),
                        status, "RECONCILIATION_REQUIRED", response.body(), e.getMessage());
            }
        }

        // ---- 非 200: 契約 error-v2 として読む（復審 P1-09）----
        //
        // HTTP 状態だけで分岐していたので、errorCode も currentState も捨てていた。
        // 対帳は「相手が何とどう食い違ったか」を読めないと始まらない。
        CatalogErrorValidator.CatalogError error = null;
        String errorProblem = null;
        try {
            // STATE は candidate を伴わない要求なので expected は null（復審 002 P1-03）
            error = errorValidator.parseAndValidate(
                    response.body(), status, claim.requestId(), claim.eventId(),
                    "STATE".equals(claim.endpoint()) ? null : claim.candidateId());
        } catch (CatalogReceiptValidator.ReceiptInvalidException e) {
            errorProblem = e.getMessage();
        }
        persistErrorReceipt(claim, status, error, errorProblem, response.body());

        if (error == null) {
            // 契約に適合しない本文。ここで<b>状態によって扱いを変える</b>。
            //
            // 429/503 は「相手のアプリまで届いていない」ことが多い —— 前段の
            // ロードバランサや逆プロキシが HTML のエラーページを返しているだけで、
            // 官网が契約を破ったわけではない。これを恒久停止にすると、
            // <b>一度の瞬断でキューが人手待ちのまま固まる</b>。同じバイトで再送してよい。
            //
            // 400/401/403/409/422 は契約が構造化エラーを返すと決めている場所なので、
            // 読めない本文は相手か経路の異常。自動では推さず人手待ちにする。
            if (response.isRetryableStatus()) {
                log.warn("HTTP {} だが本文が契約 error-v2 でない（前段の応答とみなして再送）: {}",
                        status, errorProblem);
                return failAttempt(claim, status,
                        "一時故障（本文は契約 error-v2 でない。同じバイトで再送）: " + errorProblem,
                        "RETRYABLE");
            }
            log.warn("契約に適合しないエラー応答（HTTP {}）: {}", status, errorProblem);
            return failAttempt(claim, status,
                    "契約に適合しないエラー応答（自動再送しない）: " + errorProblem, "CONTRACT_VIOLATION");
        }

        // 401/403: 鍵か権限。待っても直らないので速い再送を止めて告らせる
        if (status == 401 || status == 403) {
            return failAttempt(claim, status,
                    "認証/権限で拒否（" + error.errorCode() + "。速い再送は止める）", "AUTH_REJECTED");
        }
        // 400 invalid_json: 矩陣で retryable=false。以前は「想定外」に落ちて退避し続けていた
        if (status == 400) {
            return failAttempt(claim, status,
                    "こちらの要求が不正（" + error.errorCode() + "。再送しても直らない）", "NOT_RETRYABLE");
        }
        if (status == 409 || status == 422) {
            jdbc.update("UPDATE price_publish_delivery_attempts SET completed_at = now(), "
                    + "http_status = ?, error_code = ? WHERE id = ?::uuid",
                    status, error.errorCode(), claim.attemptId());
            receipts.toReconciliation(claim.outboxId(), publicationIdOf(claim.outboxId()),
                    claim.attemptId(), "HTTP " + status + " " + error.errorCode()
                            + (status == 422 ? "（producer/contract 違約。人の明示的な許可なく次の版を作らない）" : ""));
            if (error.shouldQueryActiveState()) {
                // 契約 §5: 409 は自動推進を止めて active state を問い合わせる。
                // 「何と食い違ったか」を相手の申告だけでなく、こちらから引き直して確かめる
                enqueueActiveStateQuery("409 " + error.errorCode() + " の後の基線確認");
            }
            return new DispatchOutcome(claim.outboxId(), claim.eventId(), claim.attemptNo(),
                    status, "RECONCILIATION_REQUIRED", response.body(), error.errorCode());
        }
        // 429/503: 矩陣で retryable=true のときだけ同じ生バイトで再送する
        if (error.retryable() && response.isRetryableStatus()) {
            return failAttempt(claim, status,
                    "一時故障（" + error.errorCode() + "。同じバイトで再送）", "RETRYABLE");
        }
        return failAttempt(claim, status,
                "矩陣上は再送しない応答（" + error.errorCode() + "）", "NOT_RETRYABLE");
    }

    /** 非 200 の本文を、構造化できたかどうかも含めて残す（復審 P1-09） */
    private void persistErrorReceipt(Claim claim, int status,
                                     CatalogErrorValidator.CatalogError error,
                                     String problem, byte[] rawBody) {
        byte[] body = rawBody == null ? new byte[0] : rawBody;
        jdbc.update("INSERT INTO price_publish_error_receipts "
                        + "(outbox_id, attempt_id, http_status, contract_valid, validation_problem, "
                        + " raw_body, raw_body_sha256, error_id, request_id, event_id, candidate_id, "
                        + " error_code, retryable, reconciliation_required, current_state_json, responded_at) "
                        + "VALUES (?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?::uuid, ?, ?::uuid, ?::uuid, ?, ?, ?, ?, ?)",
                claim.outboxId(), claim.attemptId(), status, error != null, problem,
                body, Sha256.hex(body),
                error == null ? null : error.errorId(),
                error == null ? null : error.requestId(),
                error == null ? null : error.eventId(),
                error == null ? null : error.candidateId(),
                error == null ? null : error.errorCode(),
                error == null ? null : error.retryable(),
                error == null ? null : error.reconciliationRequired(),
                error == null ? null : error.currentStateJson(),
                error == null ? null : error.respondedAt());
    }

    /**
     * active-state の問い合わせを Outbox に積む（契約 §5 の 409 後の手順）。
     *
     * <p>query は live 例外なので event index を汚さない —— 毎回新しい eventId で積んでよい。
     * publisher が無効なら、この行も他と同様 PENDING のまま静かに残る。</p>
     */
    private void enqueueActiveStateQuery(String why) {
        try {
            String eventId = UUID.randomUUID().toString();
            byte[] body = com.scrapmetalrecycling.util.CatalogWireBuilder.stateQuery(eventId);
            jdbc.update("INSERT INTO price_publish_outbox "
                            + "(id, event_id, endpoint, raw_body, raw_body_sha256, available_at, status) "
                            + "VALUES (?::uuid, ?::uuid, 'STATE', ?, ?, now(), 'PENDING')",
                    UUID.randomUUID().toString(), eventId, body,
                    Sha256.hex(body));
            log.warn("409 を受けたので active-state 問い合わせを積んだ: {}", why);
        } catch (RuntimeException e) {
            // 積めなくても対帳そのものは成立している。握り潰さずに残す
            log.error("active-state 問い合わせを積めなかった（対帳は継続）: {}", e.getMessage());
        }
    }

    /** この attempt がまだ Outbox の持ち主か（行ロックして見る） */
    private boolean stillOwns(Claim claim) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT current_attempt_id FROM price_publish_outbox WHERE id = ?::uuid FOR UPDATE",
                claim.outboxId());
        if (rows.isEmpty()) {
            return false;
        }
        String owner = str(rows.get(0).get("current_attempt_id"));
        return owner != null && owner.equalsIgnoreCase(claim.attemptId());
    }

    private DispatchOutcome failAttempt(Claim claim, Integer status, String note, String outcome) {
        jdbc.update("UPDATE price_publish_delivery_attempts SET completed_at = now(), "
                        + "http_status = ?, outcome = ?, note = ? WHERE id = ?::uuid",
                status, outcome, note, claim.attemptId());

        boolean dead = claim.attemptNo() >= maxAttempts;
        // 待っても直らないもの（復審 P1-09）:
        //   AUTH_REJECTED      鍵か権限
        //   DISABLED           publisher が無効
        //   NOT_RETRYABLE      矩陣で retryable=false（400 invalid_json など）
        //   CONTRACT_VIOLATION 応答が契約 error-v2 に適合しない
        // 以前は 400 が「想定外」に落ちて指数退避で叩き続けていた。
        boolean stopRetry = "AUTH_REJECTED".equals(outcome) || "DISABLED".equals(outcome)
                || "NOT_RETRYABLE".equals(outcome) || "CONTRACT_VIOLATION".equals(outcome);

        if (dead) {
            jdbc.update("UPDATE price_publish_outbox SET status = 'DEAD_LETTER', last_error = ?, "
                    + "updated_at = now() WHERE id = ?::uuid", note, claim.outboxId());
            markPublicationStatus(claim.outboxId(), "DEAD_LETTER");
            log.error("Outbox を死信にした: event={} 試行 {} 回目 note={}",
                    claim.eventId(), claim.attemptNo(), note);
        } else if (stopRetry) {
            // 待っても直らないので自動再送はしない。状態は FAILED のまま人手待ち
            jdbc.update("UPDATE price_publish_outbox SET status = 'FAILED', last_error = ?, "
                    + "next_attempt_at = NULL, updated_at = now() WHERE id = ?::uuid", note, claim.outboxId());
            markPublicationStatus(claim.outboxId(), "DELIVERY_FAILED");
        } else {
            OffsetDateTime next = OffsetDateTime.now().plus(backoffFor(claim.attemptNo()));
            jdbc.update("UPDATE price_publish_outbox SET status = 'FAILED', last_error = ?, "
                    + "next_attempt_at = ?, updated_at = now() WHERE id = ?::uuid",
                    note, next, claim.outboxId());
            markPublicationStatus(claim.outboxId(), "DELIVERY_FAILED");
        }
        return new DispatchOutcome(claim.outboxId(), claim.eventId(), claim.attemptNo(),
                status, dead ? "DEAD_LETTER" : outcome, null, note);
    }

    /** 指数バックオフ。上限で頭打ちにする（無限に伸ばして事実上止まるのを防ぐ） */
    public Duration backoffFor(int attemptNo) {
        long seconds = baseBackoffSeconds * (1L << Math.min(attemptNo - 1, 20));
        return Duration.ofSeconds(Math.min(seconds, maxBackoffSeconds));
    }

    private String publicationIdOf(String outboxId) {
        return str(jdbc.queryForList(
                "SELECT publication_id FROM price_publish_outbox WHERE id = ?::uuid", outboxId)
                .stream().findFirst().map(m -> m.get("publication_id")).orElse(null));
    }

    private void markPublicationStatus(String outboxId, String status) {
        jdbc.update("UPDATE public_price_publications SET status = ?, status_changed_at = now() "
                + "WHERE id = (SELECT publication_id FROM price_publish_outbox WHERE id = ?::uuid)",
                status, outboxId);
        jdbc.update("UPDATE publication_head SET current_status = ?, updated_at = now() "
                + "WHERE id = 1 AND current_event_id = "
                + "  (SELECT event_id FROM price_publish_outbox WHERE id = ?::uuid)",
                status, outboxId);
    }

    static String pathFor(String endpoint) {
        return switch (endpoint) {
            case "PUBLICATION" -> PATH_PUBLICATION;
            case "SHADOW" -> PATH_CANDIDATE;
            case "STATE" -> PATH_STATE;
            default -> throw new IllegalStateException("未知の endpoint: " + endpoint);
        };
    }

    private record Claim(String outboxId, String attemptId, String eventId, String endpoint,
                         byte[] rawBody, String rawBodySha256, int attemptNo, String requestId, String candidateId) {
    }

    public record DispatchOutcome(String outboxId, String eventId, int attemptNo,
                                  Integer httpStatus, String outcome, byte[] responseBody, String note) {
        static DispatchOutcome skipped(String reason) {
            return new DispatchOutcome(null, null, 0, null, "SKIPPED", null, reason);
        }

        public boolean isSkipped() {
            return "SKIPPED".equals(outcome);
        }
    }
}
