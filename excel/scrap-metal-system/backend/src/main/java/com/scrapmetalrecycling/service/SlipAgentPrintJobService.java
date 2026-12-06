package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Predicate;

import static com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException;

/** #430: 紙送出キュー。凍結PDFのみ配る。受理≠出紙・記帳。CLAIMEDは自動再配布しない。 */
@Service
@RequiredArgsConstructor
@lombok.extern.slf4j.Slf4j
public class SlipAgentPrintJobService {
    private final JdbcTemplate jdbc;
    private final SlipPrintService prints;
    private final SlipContinuationService continuation;
    private final SlipService slips;
    private final CustomerIdScanJobService scans;

    /**
     * 代理が引き取るまでの期限（Claude 審査 B2）。代理は長ポーリングで待っているので、入隊と同時に起こされる。
     * これを過ぎた依頼は「一度も引き取られていない＝刷られていない」ことが確定する（{@code PRINT_REQUEST_EXPIRED}）ので、
     * 画面は通常の印刷へ切り替えてよい。以前は 3 分で、操作員は 3 分待たされたうえエラーだけ見ていた。
     */
    static final long REQUEST_TTL_SECONDS = 30;
    /** 引き取った後の送出予算（紙の枚数ぶんの転送・検証を含む） */
    static final long CLAIM_TTL_SECONDS = 180;
    static final int PDF_CLEANUP_BATCH = 100;

    @Value("${app.print-agent.pdf-keep-days:3}")
    private int pdfKeepDays = 3;

    public record JobView(long jobId, String status, List<Long> slipIds,
                          @JsonInclude(JsonInclude.Include.NON_NULL) String printError,
                          @JsonFormat(shape = JsonFormat.Shape.STRING) Instant expiresAt) {}
    public record ClaimedJob(String kind, long id, long slipId,
                             @JsonFormat(shape = JsonFormat.Shape.STRING) Instant expiresAt) {}
    public record Validity(@JsonFormat(shape = JsonFormat.Shape.STRING) Instant expiresAt,
                           @JsonFormat(shape = JsonFormat.Shape.STRING) Instant serverTime) {}
    private record Row(long id, long slipId, List<Long> slipIds, String status, String agentId,
                       String error, String revisionHash, boolean automatic, LocalDateTime expiresAt,
                       String slipVersions) {}

    @Transactional
    public JobView request(long slipId, boolean reprint, String requestKey,
                           String expectedDetailsRevision, String operatorName) {
        validateKey(requestKey);
        if (expectedDetailsRevision != null && (expectedDetailsRevision.isBlank()
                || expectedDetailsRevision.length() > 262144)) throw new IllegalArgumentException("明細版が不正です");
        boolean automatic = expectedDetailsRevision != null;
        String revisionHash = automatic ? sha256(expectedDetailsRevision) : null;
        // 同一keyの並行要求もPDFを二度生成しない。DB transaction advisory lockで全サーバ共通。
        jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) connection -> {
            try (var lock = connection.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended(?, 430))")) {
                lock.setString(1, requestKey); lock.execute();
            }
            return null;
        });
        expireOverdue();
        List<Long> existing = jdbc.queryForList("SELECT id FROM slip_agent_print_jobs WHERE request_key=?", Long.class, requestKey);
        if (!existing.isEmpty()) {
            Row row = require(existing.getFirst());
            if (row.slipId() != slipId || row.automatic() != automatic
                    || (automatic && !Objects.equals(row.revisionHash(), revisionHash)))
                throw conflict("REQUEST_KEY_CONFLICT", "印刷依頼の識別子が別の伝票または明細版に使用されています");
            return view(row);
        }
        String targetAgent = readyAgent();
        slips.assertPrintable(slipId);
        var group = continuation.groupOf(slipId);
        // 受付→伝票の順でロック（attachSlipと同じ向き）。逆にすると相互待ちになる。
        if (automatic) assertPrintableRevision(slipId, expectedDetailsRevision);
        else revisionHash = printableRevisionHashIfAvailable(slipId);
        // 販売で客が確認した合計（受付の行を読むので伝票のロックより先）
        Optional<Long> saleConfirmedTotal = automatic
                ? saleConfirmedDetails(slipId).map(CounterSessionService.CounterDetails::confirmedTotal) : Optional.empty();
        // 保存・作廃と競合させない。紙に入る全枚を同じトランザクションで押さえる。
        jdbc.queryForList("SELECT id FROM slips WHERE id=? OR continuation_of_slip_id=? ORDER BY id FOR UPDATE",
                Long.class, group.rootSlipId(), group.rootSlipId());
        if (automatic) {
            // 手動で既に送出した同じ版も含む。失敗・不明を新しい自動便で再送しない。
            List<Long> sameRevision = jdbc.queryForList("SELECT id FROM slip_agent_print_jobs WHERE root_slip_id=? AND details_revision=? ORDER BY id DESC LIMIT 1",
                    Long.class, group.rootSlipId(), revisionHash);
            if (!sameRevision.isEmpty()) return view(require(sameRevision.getFirst()));
            if (saleConfirmedTotal.isPresent()) assertSaleAmount(group.rootSlipId(), saleConfirmedTotal.get());
        }
        List<Long> active = jdbc.queryForList("SELECT id FROM slip_agent_print_jobs WHERE root_slip_id=? AND status IN ('REQUESTED','CLAIMED')",
                Long.class, group.rootSlipId());
        if (!active.isEmpty()) throw conflict("PRINT_ALREADY_PENDING", "この伝票は印刷依頼済みです。出紙を確認してください");
        // 現行初印/再印門もそのまま再利用。全続き伝票の快照を1本に結合する。
        SlipPrintService.GroupPdf pdf = prints.renderPrintGroupPdf(slipId, reprint, operatorName, continuation);
        LocalDateTime now = LocalDateTime.now();
        // 刷る紙の元（全枚）の版を控える。PDF を作った後に読む（作る過程で伝票が書かれても、それを含めた版にする）
        String versions = slipVersionsOf(pdf.slipIds());
        Long id = jdbc.queryForObject("INSERT INTO slip_agent_print_jobs (slip_id,root_slip_id,slip_ids,request_key,details_revision,automatic,slip_versions,status,target_agent_id,pdf_bytes,requested_by,created_at,expires_at,updated_at) "
                        + "VALUES (?,?,?::bigint[],?,?,?,?,'REQUESTED',?,?,?,?,?,?) RETURNING id", Long.class,
                slipId, group.rootSlipId(), pgArray(pdf.slipIds()), requestKey, revisionHash, automatic, versions,
                targetAgent, pdf.pdf(), operatorName, now, now.plusSeconds(REQUEST_TTL_SECONDS), now);
        wakeAfterCommit();
        return view(require(id));
    }

    @Transactional
    public JobView find(long slipId, long jobId) {
        expireOverdue();
        Row row = require(jobId);
        if (!row.slipIds().contains(slipId)) throw notFound();
        return view(row);
    }

    /** 他PCの仕事を取らない。古い代理はcontrollerがこの入口を呼ばない。 */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Optional<ClaimedJob> claimPending(String agentId) {
        String agent = normalizedAgentId(agentId);
        if (!validAgentId(agent)) return Optional.empty();
        expireOverdue();
        LocalDateTime now = LocalDateTime.now();
        // 待機に使った時間を送出予算から引かない。claimと3分の新しい期限を原子的に保存。
        return jdbc.query("UPDATE slip_agent_print_jobs SET status='CLAIMED',agent_id=?,claimed_at=?,updated_at=?,expires_at=? "
                        + "WHERE id=(SELECT id FROM slip_agent_print_jobs WHERE status='REQUESTED' AND target_agent_id=? AND expires_at>? "
                        + "ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id,slip_id,expires_at",
                (rs,n) -> new ClaimedJob("SLIP_PRINT",rs.getLong("id"),rs.getLong("slip_id"),
                        toInstant(rs.getObject("expires_at", LocalDateTime.class))),
                agent, now, now, now.plusSeconds(CLAIM_TTL_SECONDS), agent, now).stream().findFirst();
    }

    @Transactional
    public byte[] pdf(long jobId, String agentId) {
        requireValid(jobId, agentId);
        return jdbc.queryForObject("SELECT pdf_bytes FROM slip_agent_print_jobs WHERE id=?",
                byte[].class, jobId);
    }

    /** 転送直前の軽量な再検証。PDF本体を再取得せず、代理の送出予算も渡す。 */
    @Transactional
    public Validity validity(long jobId, String agentId) {
        Row row = requireValid(jobId, agentId);
        return new Validity(toInstant(row.expiresAt()), Instant.now());
    }

    private Row requireValid(long jobId, String agentId) {
        expireOverdue();
        Row row = require(jobId);
        requireOwner(row, agentId);
        if (!"CLAIMED".equals(row.status()) || !row.expiresAt().isAfter(LocalDateTime.now()))
            throw conflict("PRINT_JOB_NOT_ACTIVE", "印刷依頼が失効または完了しています。自動再送しません");
        for (long slip : row.slipIds()) slips.assertPrintable(slip);
        // 手動便は確定版を記録するが、新たな客確認門は加えない。
        boolean confirmed = row.automatic() && assertCurrentRevisionHash(row.slipId(), row.revisionHash());
        /* 🔴 依頼した後に伝票が保存し直されていたら、凍結した古い PDF を刷らない（手動便: Claude 審査 B3）。
           客が確認した買取の自動便は金額の門が守る。確認前（「署名後」の档）と販売の自動便は守る物が無いので
           手動便と同じ（#1873 Codex P2）。控えの無い（この列より前の）依頼は従来どおり */
        if (!confirmed && row.slipVersions() != null && !row.slipVersions().equals(slipVersionsOf(row.slipIds())))
            throw conflict("SLIP_CHANGED_AFTER_REQUEST", "印刷依頼の後に伝票が保存し直されました。もう一度印刷してください");
        return row;
    }

    @Transactional
    public void result(long jobId, String agentId, boolean printed, String printError) {
        expireOverdue();
        Row row = require(jobId);
        requireOwner(row, agentId);
        String status = printed ? "ACCEPTED" : "FAILED";
        if (status.equals(row.status())) return; // 応答消失後の同じ結果報告のみ冪等。
        if (!"CLAIMED".equals(row.status())) throw conflict("PRINT_RESULT_CONFLICT", "印刷結果が既に確定または失効しています。出紙を確認してください");
        String error = printed ? null : safeError(printError);
        int updated = jdbc.update("UPDATE slip_agent_print_jobs SET status=?,print_error=?,updated_at=? WHERE id=? AND status='CLAIMED' AND agent_id=?",
                status,error,LocalDateTime.now(),jobId,normalizedAgentId(agentId));
        if (updated != 1) throw conflict("PRINT_RESULT_CONFLICT", "印刷結果の状態が変わりました");
    }

    /** 心跳の機能申告。旧代理のpollはfalseへ戻すので、新機能を誤って配らない。 */
    @Transactional
    public void reportCapability(String agentId, Boolean supported) {
        String agent = normalizedAgentId(agentId);
        if (!validAgentId(agent)) return;
        jdbc.update("UPDATE scanner_agent_heartbeat SET slip_print_supported=? WHERE id=1 AND agent_id=?",
                Boolean.TRUE.equals(supported), agent);
    }

    private String readyAgent() {
        List<String> agents = jdbc.query("SELECT agent_id FROM scanner_agent_heartbeat WHERE id=1 AND slip_print_supported=true "
                        + "AND scanner_status='READY' AND last_seen_at>?",
                (rs,n)->rs.getString("agent_id"), LocalDateTime.now().minusSeconds(scans.maxLongPollMillis()/1000+1));
        // この例外は新規job/PDFを作る前だけに返す。一般409と違い「未入隊」が確定する。
        if (agents.isEmpty() || !validAgentId(agents.getFirst())) throw conflict("PRINT_AGENT_NOT_READY", "伝票印刷対応の代理がオフラインまたは使用中です。通常の印刷を使用してください");
        return agents.getFirst();
    }

    private void assertPrintableRevision(long slipId, String expected) {
        requireRevision(slipId, expected::equals, "明細が更新されています。お客様に再確認してください");
        slips.assertCustomerConfirmedDetails(slipId);
    }

    /** @return 金額の門（明細確認）が守る版として通ったか（false＝「署名後」の档で確認前の版・販売） */
    private boolean assertCurrentRevisionHash(long slipId, String hash) {
        boolean confirmed = requireRevision(slipId, rev -> hash.equals(sha256(rev)), "印刷依頼後に明細が更新されています。自動再送しません");
        slips.assertCustomerConfirmedDetails(slipId);
        return confirmed;
    }

    /** 手動便も今の版を控える（自動便が同じ版を二度刷らないため）。刷ってよい版が無ければ null */
    private String printableRevisionHashIfAvailable(long slipId) {
        Optional<String> revision = confirmedRevision(findConfirmedDetails(slipId)).or(() -> signedRevision(slipId))
                .or(() -> saleConfirmedRevision(slipId));
        if (revision.isEmpty()) return null;
        try {
            // 金額を含む現行の確認整合性だけ確認。手動再印の可否は既存PDF門に任せる。
            slips.assertCustomerConfirmedDetails(slipId);
            return sha256(revision.get());
        } catch (CounterSessionService.CounterDetailsUnconfirmedException unconfirmed) {
            return null;
        }
    }

    /** 客が確認した版、または「署名後」の档（裁定 327）で署名後に送ってある版、または販売で客が確認・署名した版が、求める版と一致すること */
    private boolean requireRevision(long slipId, Predicate<String> matches, String changedMessage) {
        var confirmed = findConfirmedDetails(slipId);
        if (confirmedRevision(confirmed).filter(matches).isPresent()) return true;
        var signed = signedRevision(slipId);
        if (signed.filter(matches).isPresent()) return false;
        // 販売には確認後の金額の門（detailsConfirmBlock）が無い: 依頼時は assertSaleAmount、依頼後は保存し直しの検査（slipVersions）
        var sale = saleConfirmedRevision(slipId);
        if (sale.filter(matches).isPresent()) return false;
        throw conflict("DETAILS_REVISION_CONFLICT", confirmed.isPresent() || signed.isPresent() || sale.isPresent()
                ? changedMessage : "お客様の明細確認を待ってください");
    }

    private static Optional<String> confirmedRevision(Optional<CounterSessionService.CounterDetails> details) {
        return details.filter(d -> d.rev() != null && !d.rev().isBlank() && d.rev().equals(d.confirmedRev()))
                .map(CounterSessionService.CounterDetails::rev);
    }

    /**
     * 刷る時機が「署名後」（{@link CounterPrintSettingsService#SIGNED}）のとき、確認の前でも刷ってよい版。
     * 🔴 画面の {@code counterPrintReadyRevision}（counterStrip.ts）と同じ線: 買取・進行中か完了・署名済み・
     * 明細（版と合計）を送ってある・一度確認した受付は確認した版と合計が今と同じ。片方だけ変えると、
     * 画面が自動で刷りに来てもここで断る（2026-11-25 本番: 自動印刷が 409 で止まり、係員が毎回押し直した）。
     */
    private Optional<String> signedRevision(long slipId) {
        if (!CounterPrintSettingsService.SIGNED.equals(CounterPrintSettingsService.readTrigger(jdbc))) return Optional.empty();
        return jdbc.query("SELECT s.display_json,s.signed_at,s.status FROM counter_sessions s WHERE (s.slip_id=? OR EXISTS "
                        + "(SELECT 1 FROM counter_session_slips css WHERE css.session_id=s.id AND css.slip_id=?)) "
                        + "ORDER BY s.created_at DESC,s.id DESC LIMIT 1 FOR UPDATE OF s",
                (rs, n) -> signedRevisionOf(rs.getString(1), rs.getObject(2, LocalDateTime.class), rs.getString(3)),
                slipId, slipId).stream().findFirst().flatMap(rev -> rev);
    }

    static Optional<String> signedRevisionOf(String displayJson, LocalDateTime signedAt, String status) {
        if (signedAt == null || !("IN_PROGRESS".equals(status) || "COMPLETED".equals(status))
                || CounterSessionService.saleDisplay(displayJson)) return Optional.empty();
        var d = CounterSessionService.detailsOf(displayJson);
        if (d.rev() == null || d.rev().isBlank() || d.total() == null) return Optional.empty();
        boolean confirmedOther = d.confirmedRev() != null && !d.confirmedRev().isBlank()
                && !(d.confirmedRev().equals(d.rev()) && Objects.equals(d.confirmedTotal(), d.total()));
        return confirmedOther ? Optional.empty() : Optional.of(d.rev());
    }

    /**
     * 販売で客が iPad で確認・署名した版。販売は確認と署名が 1 手（confirmSaleDetails）で、signed_at も
     * details_confirmed_at も入らない —— 買取の線では永久に見つからず、自動印刷が一度も通らなかった（大王 2026-11-25）。
     * 🔴 画面の {@code saleConfirmedDetailsRevision}（printCue.ts）と同じ線: 今の版・今の合計を確認している。
     * 期限切れ（EXPIRED）だけは認める —— 送っている間に受付が締められても、客が確認した紙は変わらない。
     */
    private Optional<String> saleConfirmedRevision(long slipId) {
        return saleConfirmedDetails(slipId).map(CounterSessionService.CounterDetails::rev);
    }

    private Optional<CounterSessionService.CounterDetails> saleConfirmedDetails(long slipId) {
        return jdbc.query("SELECT s.display_json,s.status FROM counter_sessions s WHERE (s.slip_id=? OR EXISTS "
                        + "(SELECT 1 FROM counter_session_slips css WHERE css.session_id=s.id AND css.slip_id=?)) "
                        + "ORDER BY s.created_at DESC,s.id DESC LIMIT 1 FOR UPDATE OF s",
                (rs, n) -> saleConfirmedDetailsOf(rs.getString(1), rs.getString(2)),
                slipId, slipId).stream().findFirst().flatMap(details -> details);
    }

    static Optional<CounterSessionService.CounterDetails> saleConfirmedDetailsOf(String displayJson, String status) {
        if ("CANCELLED".equals(status) || !CounterSessionService.saleDisplay(displayJson)) return Optional.empty();
        var d = CounterSessionService.detailsOf(displayJson);
        if (d.rev() == null || d.rev().isBlank() || !d.rev().equals(d.confirmedRev())
                || d.total() == null || !d.total().equals(d.confirmedTotal())) return Optional.empty();
        return Optional.of(d);
    }

    /**
     * 販売の自動便だけ: 客が確認した合計と、いま紙に出る全枚の合計が同じこと（#1882 の査読）。
     * 版と合計はどちらも受付の控えなので、依頼の前に別の PC が同じ伝票を直して保存しても気づけない。
     * 販売には確認後の金額の門（detailsConfirmBlock）も無い。伝票の行ロックを取った後に読む。手動は従来どおり止めない。
     */
    private void assertSaleAmount(long rootSlipId, long confirmedTotal) {
        java.math.BigDecimal actual = jdbc.queryForObject("SELECT COALESCE(SUM(total_amount),0) FROM slips "
                + "WHERE (id=? OR continuation_of_slip_id=?) AND status<>'VOID'", java.math.BigDecimal.class, rootSlipId, rootSlipId);
        if (actual.compareTo(java.math.BigDecimal.valueOf(confirmedTotal)) != 0)
            throw conflict("DETAILS_REVISION_CONFLICT", "お客様が確認した金額と違います。お客様に再確認してください");
    }

    private Optional<CounterSessionService.CounterDetails> findConfirmedDetails(long slipId) {
        List<String> json = jdbc.queryForList("SELECT s.display_json FROM counter_sessions s WHERE (s.slip_id=? OR EXISTS "
                        + "(SELECT 1 FROM counter_session_slips css WHERE css.session_id=s.id AND css.slip_id=?)) "
                        + "AND s.details_confirmed_at IS NOT NULL ORDER BY s.created_at DESC,s.id DESC LIMIT 1 FOR UPDATE OF s",
                String.class, slipId, slipId);
        return json.stream().findFirst().map(CounterSessionService::detailsOf);
    }

    /** 伝票ごとの「id:version」を id 順に（楽観ロックの版は保存のたびに進む） */
    private String slipVersionsOf(List<Long> slipIds) {
        return jdbc.queryForObject("SELECT string_agg(id || ':' || COALESCE(version, 0), ',' ORDER BY id) "
                + "FROM slips WHERE id = ANY(?::bigint[])", String.class, pgArray(slipIds));
    }

    /**
     * 済んだ依頼の PDF 本体を毎晩空にする（2026-11-06 大王 運維卡「清完成任务的 PDF」）。
     * この列が増え続け（約 120MB/日）、毎晩のバックアップと根盤を太らせていた。
     * バックアップの前に回す。止めるなら cron を {@code -} にする。
     */
    @Scheduled(cron = "${app.print-agent.pdf-cleanup-cron:0 30 1 * * *}", zone = "Asia/Tokyo")
    public void scheduledPdfCleanup() {
        try {
            clearAcceptedPdfs(LocalDateTime.now().minusDays(pdfKeepDays));
        } catch (Exception e) {
            log.warn("印刷依頼の PDF 掃除に失敗（翌晩また試す）: {}", e.getMessage());
        }
    }

    /**
     * 受理（ACCEPTED）が {@code acceptedBefore} より前の依頼の PDF を空にする。行・状態・受理時刻は残す。
     *
     * <p>本体を読むのは {@link #pdf} だけで、{@link #requireValid} が CLAIMED 以外を断るので、
     * 受理済みが空の PDF として配られることはない。FAILED / EXPIRED は「終わった」と確かめられないので触らない。
     * 長いトランザクションにしないよう小分けに自動コミットする。</p>
     */
    public PdfCleanup clearAcceptedPdfs(LocalDateTime acceptedBefore) {
        String target = "status='ACCEPTED' AND updated_at<? AND octet_length(pdf_bytes)>0";
        var before = jdbc.queryForMap("SELECT COUNT(*) AS n,COALESCE(SUM(octet_length(pdf_bytes)),0) AS bytes FROM slip_agent_print_jobs WHERE " + target, acceptedBefore);
        int cleared = 0, batch;
        do {
            batch = jdbc.update("UPDATE slip_agent_print_jobs SET pdf_bytes=? WHERE id IN (SELECT id FROM slip_agent_print_jobs WHERE "
                    + target + " ORDER BY id LIMIT " + PDF_CLEANUP_BATCH + " FOR UPDATE SKIP LOCKED)", new byte[0], acceptedBefore);
            cleared += batch;
        } while (batch > 0);
        Long remaining = jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs WHERE " + target, Long.class, acceptedBefore);
        var result = new PdfCleanup(((Number) before.get("n")).longValue(), ((Number) before.get("bytes")).longValue(), cleared, remaining == null ? 0 : remaining);
        log.info("印刷依頼の PDF 掃除: 対象 {} 件 {}MB → 空にした {} 件・残り {} 件（受理が {} より前）",
                result.targets(), result.bytes() / (1024 * 1024), result.cleared(), result.remaining(), acceptedBefore);
        return result;
    }

    public record PdfCleanup(long targets, long bytes, int cleared, long remaining) {}

    private void expireOverdue() {
        jdbc.update("UPDATE slip_agent_print_jobs SET status='EXPIRED',print_error=CASE WHEN status='CLAIMED' THEN 'PRINT_OUTCOME_UNKNOWN' ELSE 'PRINT_REQUEST_EXPIRED' END,updated_at=? "
                + "WHERE status IN ('REQUESTED','CLAIMED') AND expires_at<=?", LocalDateTime.now(), LocalDateTime.now());
    }

    private Row require(long id) {
        return jdbc.query("SELECT id,slip_id,slip_ids,status,agent_id,print_error,details_revision,automatic,expires_at,slip_versions FROM slip_agent_print_jobs WHERE id=?",
                (rs,n)-> {
                    Object[] values=(Object[])rs.getArray("slip_ids").getArray();
                    return new Row(rs.getLong("id"),rs.getLong("slip_id"),java.util.Arrays.stream(values).map(x->((Number)x).longValue()).toList(),
                            rs.getString("status"),rs.getString("agent_id"),rs.getString("print_error"),rs.getString("details_revision"),
                            rs.getBoolean("automatic"),rs.getObject("expires_at", LocalDateTime.class),
                            rs.getString("slip_versions"));
                },id).stream().findFirst().orElseThrow(SlipAgentPrintJobService::notFound);
    }
    private static Instant toInstant(LocalDateTime time) { return time.atZone(ZoneId.systemDefault()).toInstant(); }
    private static JobView view(Row row) { return new JobView(row.id(),row.status(),row.slipIds(),row.error(),toInstant(row.expiresAt())); }
    private static void requireOwner(Row row,String agent) {
        agent = normalizedAgentId(agent);
        if (!validAgentId(agent) || !Objects.equals(row.agentId(),agent)) throw new IdDocumentException(HttpStatus.FORBIDDEN,"PRINT_JOB_OWNER_MISMATCH","この代理が引き取った印刷依頼ではありません");
    }
    private static String normalizedAgentId(String id) { return CustomerIdScanJobService.clip(id,64); }
    private static boolean validAgentId(String id) { return id!=null && !id.isBlank() && id.length()<=64; }
    private static void validateKey(String key) { if(key==null || !key.matches("[A-Za-z0-9:_\\-]{1,128}")) throw new IllegalArgumentException("印刷依頼の識別子が不正です"); }
    private static String sha256(String revision) {
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(revision.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    private static String pgArray(List<Long> ids) { return "{"+ids.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(","))+"}"; }
    private static String safeError(String error) { return error!=null && error.matches("[A-Z0-9_]{1,120}") ? error : "PRINT_FAILED"; }
    private static IdDocumentException conflict(String code,String message) {return new IdDocumentException(HttpStatus.CONFLICT,code,message);}
    private static IdDocumentException notFound() {return new IdDocumentException(HttpStatus.NOT_FOUND,"PRINT_JOB_NOT_FOUND","印刷依頼が見つかりません");}
    private void wakeAfterCommit() {
        if(!TransactionSynchronizationManager.isSynchronizationActive()) { scans.notifyJobWaiters(); return; }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization(){@Override public void afterCommit(){ scans.notifyJobWaiters(); }});
    }
}
