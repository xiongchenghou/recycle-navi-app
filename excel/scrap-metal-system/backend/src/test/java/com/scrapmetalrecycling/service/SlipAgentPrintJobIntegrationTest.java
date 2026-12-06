package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.PostgreSQLContainer;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.*;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 実PostgreSQLでclaim/key/失効を検証。プリンタ、ユーザ受付DB、productionへ接続しない。 */
class SlipAgentPrintJobIntegrationTest {
    static PostgreSQLContainer<?> postgres;
    static JdbcTemplate jdbc;
    static TransactionTemplate tx;
    static String schema;
    static JdbcTemplate administrativeJdbc;
    SlipPrintService prints;
    SlipService slips;
    SlipContinuationService continuation;
    CustomerIdScanJobService scans;
    SlipAgentPrintJobService jobs;
    static final byte[] PDF = "%PDF-frozen-test".getBytes(java.nio.charset.StandardCharsets.US_ASCII);

    @BeforeAll static void database() throws Exception {
        String local = System.getProperty("slip.agent.test.jdbc");
        String user;
        String password;
        if (local != null) {
            if (!local.matches("jdbc:postgresql://(localhost|127\\.0\\.0\\.1):5432/codex_slip_agent_print_[A-Za-z0-9_]+"))
                throw new IllegalArgumentException("Only named isolated local print test database allowed");
            user=System.getProperty("user.name"); password="";
        } else {
            Assumptions.assumeTrue(DockerClientFactory.instance().isDockerAvailable(), "isolated PostgreSQL requires Docker or explicit local test database");
            postgres=new PostgreSQLContainer<>("postgres:15-alpine"); postgres.start();
            local=postgres.getJdbcUrl(); user=postgres.getUsername(); password=postgres.getPassword();
        }
        var admin=new SimpleDriverDataSource(new org.postgresql.Driver(),local,user,password);
        administrativeJdbc=new JdbcTemplate(admin);
        schema="print_test_"+java.util.UUID.randomUUID().toString().replace("-","");
        administrativeJdbc.execute("CREATE SCHEMA "+schema);
        var ds=new SimpleDriverDataSource(new org.postgresql.Driver(),local+"?currentSchema="+schema,user,password);
        jdbc=new JdbcTemplate(ds); tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
        jdbc.execute("CREATE TABLE scanner_agent_heartbeat(id int PRIMARY KEY,agent_id varchar,scanner_status varchar,last_seen_at timestamp)");
        jdbc.execute("CREATE TABLE slips(id bigint PRIMARY KEY,continuation_of_slip_id bigint,status varchar,printed_at timestamp,version integer NOT NULL DEFAULT 0,total_amount numeric(15,0))");
        jdbc.execute("CREATE TABLE counter_sessions(id uuid PRIMARY KEY,slip_id bigint,display_json text,details_confirmed_at timestamp,created_at timestamp,signed_at timestamp,status varchar)");
        jdbc.execute("CREATE TABLE counter_print_settings(id int PRIMARY KEY,print_trigger varchar)");
        jdbc.execute("CREATE TABLE counter_session_slips(session_id uuid,slip_id bigint)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V128__slip_agent_print_jobs.sql")).execute(ds);
    }
    @AfterAll static void close() { if(administrativeJdbc!=null) administrativeJdbc.execute("DROP SCHEMA "+schema+" CASCADE"); if(postgres!=null) postgres.stop(); }
    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE slip_agent_print_jobs,scanner_agent_heartbeat,slips,counter_sessions,counter_session_slips,counter_print_settings RESTART IDENTITY");
        jdbc.update("INSERT INTO scanner_agent_heartbeat VALUES(1,'office','READY',?,true)",LocalDateTime.now());
        jdbc.update("INSERT INTO slips VALUES(1,null,'SAVED',null),(2,1,'SAVED',null),(3,null,'SAVED',null)");
        // 1 と続き 2 で、販売の試験の客が確認した合計 1000 になる
        jdbc.update("UPDATE slips SET total_amount=CASE id WHEN 1 THEN 600 WHEN 2 THEN 400 ELSE 0 END");
        jdbc.update("INSERT INTO counter_print_settings VALUES(1,'CONFIRMED')");
        prints=mock(SlipPrintService.class); slips=mock(SlipService.class); scans=mock(CustomerIdScanJobService.class); continuation=mock(SlipContinuationService.class);
        when(scans.maxLongPollMillis()).thenReturn(29000L);
        when(continuation.groupOf(anyLong())).thenReturn(new SlipContinuationService.Group(1L,List.of(
                new SlipContinuationService.GroupSlip(1,100001,1,5,BigDecimal.TEN,"SAVED"),
                new SlipContinuationService.GroupSlip(2,100002,2,3,BigDecimal.TEN,"SAVED")),BigDecimal.valueOf(20)));
        when(prints.renderPrintGroupPdf(anyLong(),anyBoolean(),any(),eq(continuation))).thenReturn(new SlipPrintService.GroupPdf(List.of(1L,2L),PDF));
        jobs=new SlipAgentPrintJobService(jdbc,prints,continuation,slips,scans);
    }
    SlipAgentPrintJobService.JobView request(String key) { return tx.execute(s ->jobs.request(1,false,key,null,"テスト係員")); }

    @Test void claimRenewsTheLeaseAndBrowserStatusExposesTheSameZonedExpiry() throws Exception {
        var requested=request("renewed-lease");
        var oldExpiry=LocalDateTime.now().plusSeconds(15);
        jdbc.update("UPDATE slip_agent_print_jobs SET expires_at=? WHERE id=?",oldExpiry,requested.jobId());
        var before=java.time.Instant.now();
        var claimed=tx.execute(s->jobs.claimPending("office")).orElseThrow();
        var after=java.time.Instant.now();
        assertThat(claimed.expiresAt()).isBetween(before.plusSeconds(179),after.plusSeconds(181));
        assertThat(claimed.expiresAt()).isAfter(oldExpiry.atZone(java.time.ZoneId.systemDefault()).toInstant());
        var view=tx.execute(s->jobs.find(1,requested.jobId()));
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper().registerModule(new com.fasterxml.jackson.datatype.jsr310.JavaTimeModule());
        var json=mapper.valueToTree(view);
        assertThat(json.hasNonNull("expiresAt")).isTrue();
        assertThat(json.get("expiresAt").isTextual()).isTrue();
        assertThat(java.time.Instant.parse(json.get("expiresAt").asText())).isEqualTo(claimed.expiresAt());
        assertThat(jdbc.queryForObject("SELECT expires_at FROM slip_agent_print_jobs WHERE id=?",LocalDateTime.class,requested.jobId()))
                .isEqualTo(LocalDateTime.ofInstant(claimed.expiresAt(),java.time.ZoneId.systemDefault()));
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"BUSY","ERROR"})
    void busyOrErrorReturnsAnExplicitNotQueuedCode(String scannerStatus) {
        jdbc.update("UPDATE scanner_agent_heartbeat SET scanner_status=?",scannerStatus);
        assertThatThrownBy(()->request("not-queued-"+scannerStatus))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,error->{
                    assertThat(error.code()).isEqualTo("PRINT_AGENT_NOT_READY");
                    assertThat(error.status()).isEqualTo(org.springframework.http.HttpStatus.CONFLICT);
                });
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isZero();
        verifyNoInteractions(prints,continuation); verify(scans,never()).notifyJobWaiters();
    }

    @Test void longAgentIdentityUsesTheSame64CharactersAsTheHeartbeat() {
        String raw="agent-"+"x".repeat(90);
        String persisted=raw.substring(0,64);
        jdbc.update("UPDATE scanner_agent_heartbeat SET agent_id=?,slip_print_supported=false",persisted);
        jobs.reportCapability(raw,true);
        assertThat(jdbc.queryForObject("SELECT slip_print_supported FROM scanner_agent_heartbeat",Boolean.class)).isTrue();
        var job=request("long-agent");
        assertThat(tx.<java.util.Optional<SlipAgentPrintJobService.ClaimedJob>>execute(s->jobs.claimPending(raw))).isPresent();
        assertThat(tx.<byte[]>execute(s->jobs.pdf(job.jobId(),raw))).isEqualTo(PDF);
        assertThat(jdbc.queryForObject("SELECT agent_id FROM slip_agent_print_jobs WHERE id=?",String.class,job.jobId())).isEqualTo(persisted);
        tx.executeWithoutResult(s->jobs.result(job.jobId(),raw,true,null));
        assertThat(tx.execute(s->jobs.find(1,job.jobId())).status()).isEqualTo("ACCEPTED");
    }

    private long acceptedJob(String key) {
        var job=request(key);
        assertThat(tx.<java.util.Optional<SlipAgentPrintJobService.ClaimedJob>>execute(c->jobs.claimPending("office"))).isPresent();
        tx.executeWithoutResult(c->jobs.result(job.jobId(),"office",true,null));
        return job.jobId();
    }

    private long pdfSize(long jobId) {
        return jdbc.queryForObject("SELECT octet_length(pdf_bytes) FROM slip_agent_print_jobs WHERE id=?",Long.class,jobId);
    }

    /** 2026-11-06 大王 運維卡「清完成任务的 PDF」: 確かに終わった依頼の本体だけを空にし、行と状態は残す */
    @Test void cleanupEmptiesOnlyAcceptedPdfsOlderThanTheCutoffAndKeepsTheRows() {
        LocalDateTime old=LocalDateTime.now().minusDays(10);
        LocalDateTime cutoff=LocalDateTime.now().minusDays(3);
        long oldAccepted=acceptedJob("old-accepted");
        jdbc.update("UPDATE slip_agent_print_jobs SET updated_at=? WHERE id=?",old,oldAccepted);
        long recentAccepted=acceptedJob("recent-accepted");
        long failed=request("old-failed").jobId();
        assertThat(tx.<java.util.Optional<SlipAgentPrintJobService.ClaimedJob>>execute(c->jobs.claimPending("office"))).isPresent();
        tx.executeWithoutResult(c->jobs.result(failed,"office",false,"PAPER_OUT"));
        jdbc.update("UPDATE slip_agent_print_jobs SET updated_at=? WHERE id=?",old,failed);
        long expired=request("old-expired").jobId();
        jdbc.update("UPDATE slip_agent_print_jobs SET status='EXPIRED',updated_at=? WHERE id=?",old,expired);
        long pending=request("old-pending").jobId();
        jdbc.update("UPDATE slip_agent_print_jobs SET updated_at=?,expires_at=? WHERE id=?",old,LocalDateTime.now().plusMinutes(5),pending);
        LocalDateTime acceptedAt=jdbc.queryForObject("SELECT updated_at FROM slip_agent_print_jobs WHERE id=?",LocalDateTime.class,oldAccepted);

        var first=jobs.clearAcceptedPdfs(cutoff);

        assertThat(first.targets()).isEqualTo(1);
        assertThat(first.bytes()).isEqualTo(PDF.length);
        assertThat(first.cleared()).isEqualTo(1);
        assertThat(first.remaining()).isZero();
        assertThat(pdfSize(oldAccepted)).isZero();
        assertThat(pdfSize(recentAccepted)).as("受理から日が浅い").isEqualTo(PDF.length);
        assertThat(pdfSize(failed)).as("FAILED は完了ではない").isEqualTo(PDF.length);
        assertThat(pdfSize(expired)).as("EXPIRED は出紙が不明なことがある").isEqualTo(PDF.length);
        assertThat(pdfSize(pending)).as("これから刷る").isEqualTo(PDF.length);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isEqualTo(5);
        assertThat(jdbc.queryForObject("SELECT status FROM slip_agent_print_jobs WHERE id=?",String.class,oldAccepted)).isEqualTo("ACCEPTED");
        assertThat(jdbc.queryForObject("SELECT updated_at FROM slip_agent_print_jobs WHERE id=?",LocalDateTime.class,oldAccepted)).as("受理の時刻を書き換えない").isEqualTo(acceptedAt);
        assertThat(jobs.clearAcceptedPdfs(cutoff).targets()).as("二度目は対象なし").isZero();
    }

    @Test void cleanupRunsThroughMoreThanOneBatch() {
        LocalDateTime old=LocalDateTime.now().minusDays(10);
        jdbc.update("INSERT INTO slip_agent_print_jobs(slip_id,root_slip_id,slip_ids,request_key,status,target_agent_id,pdf_bytes,created_at,expires_at,updated_at) "
                +"SELECT 1,1,ARRAY[1]::bigint[],'bulk-'||g,'ACCEPTED','office',?,?,?,? FROM generate_series(1,?) g",
                PDF,old,old,old,SlipAgentPrintJobService.PDF_CLEANUP_BATCH+5);
        var result=jobs.clearAcceptedPdfs(LocalDateTime.now().minusDays(3));
        assertThat(result.cleared()).isEqualTo(SlipAgentPrintJobService.PDF_CLEANUP_BATCH+5);
        assertThat(result.remaining()).isZero();
    }

    @Test void aClearedJobIsNeverServedAsAnEmptyPdf() {
        long id=acceptedJob("cleared-read");
        jobs.clearAcceptedPdfs(LocalDateTime.now().plusSeconds(1));
        assertThat(pdfSize(id)).isZero();
        assertThatThrownBy(()->tx.execute(c->jobs.pdf(id,"office")))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,e->assertThat(e.code()).isEqualTo("PRINT_JOB_NOT_ACTIVE"));
    }

    @Test void additiveSchemaMirrorCanBeReplayedAgainstExistingQueueAndHeartbeat() throws Exception {
        String full=new String(new ClassPathResource("schema.sql").getInputStream().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
        int start=full.indexOf("ALTER TABLE scanner_agent_heartbeat ADD COLUMN IF NOT EXISTS slip_print_supported");
        assertThat(start).as("schema mirror の代理印刷DDL起点が在る").isGreaterThanOrEqualTo(0);
        int end=full.indexOf("CREATE TABLE IF NOT EXISTS counter_visit_verifications (",start);
        assertThat(end).as("schema mirror の代理印刷DDL終端が起点より後に在る").isGreaterThan(start);
        String mirror=full.substring(start,end);
        var resource=new org.springframework.core.io.ByteArrayResource(mirror.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        new ResourceDatabasePopulator(resource).execute(jdbc.getDataSource());
        new ResourceDatabasePopulator(resource).execute(jdbc.getDataSource());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM scanner_agent_heartbeat",Long.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isZero();
    }
    @Test void freezesAllSheetsAndKeyRetryDoesNotRenderOrPrintTwice() {
        var first=request("key-1"); var second=request("key-1");
        assertThat(second).isEqualTo(first); assertThat(first.slipIds()).containsExactly(1L,2L);
        verify(prints,times(1)).renderPrintGroupPdf(1L,false,"テスト係員",continuation);
        verify(scans,times(1)).notifyJobWaiters();
        assertThatThrownBy(()->tx.execute(s->jobs.request(3,false,"key-1",null,"テスト"))).hasMessageContaining("別の伝票");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slips WHERE printed_at IS NOT NULL",Long.class)).isZero();
    }
    @Test void claimIsAtomicAndOnlyTargetCanDownloadOrReport() throws Exception {
        var row=request("claim"); var otherClaim=tx.execute(s->jobs.claimPending("other")); assertThat(otherClaim).isEmpty();
        ExecutorService pool=Executors.newFixedThreadPool(2); CountDownLatch start=new CountDownLatch(1);
        Callable<Integer> attempt=()->{start.await();return tx.execute(s->jobs.claimPending("office").isPresent()?1:0);};
        try {var a=pool.submit(attempt);var b=pool.submit(attempt); start.countDown();assertThat(a.get(5,TimeUnit.SECONDS)+b.get(5,TimeUnit.SECONDS)).isEqualTo(1);} finally {pool.shutdownNow();}
        byte[] frozen=tx.execute(s->jobs.pdf(row.jobId(),"office")); assertThat(frozen).isEqualTo(PDF);
        assertThatThrownBy(()->tx.execute(s->jobs.pdf(row.jobId(),"other"))).hasMessageContaining("引き取った");
        assertThatThrownBy(()->tx.execute(s->{jobs.result(row.jobId(),"other",true,null);return null;})).hasMessageContaining("引き取った");
        tx.execute(s->{jobs.result(row.jobId(),"office",true,null);return null;});
        tx.execute(s->{jobs.result(row.jobId(),"office",true,null);return null;});
        assertThat(jobs.find(1,row.jobId()).status()).isEqualTo("ACCEPTED");
        assertThatThrownBy(()->tx.execute(s->{jobs.result(row.jobId(),"office",false,"FAILED");return null;})).hasMessageContaining("既に確定");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slips WHERE printed_at IS NOT NULL",Long.class)).isZero();
    }
    @Test void claimedTimeoutIsUnknownAndNeverRequeuedEvenAfterServerRestart() {
        var row=request("expired");tx.execute(s->jobs.claimPending("office"));
        jdbc.update("UPDATE slip_agent_print_jobs SET expires_at=?",LocalDateTime.now().minusSeconds(1));
        var fresh=new SlipAgentPrintJobService(jdbc,prints,continuation,slips,scans);
        var result=tx.execute(s->fresh.find(1,row.jobId()));
        assertThat(result.status()).isEqualTo("EXPIRED");assertThat(result.printError()).isEqualTo("PRINT_OUTCOME_UNKNOWN");
        var again=tx.execute(s->fresh.claimPending("office")); assertThat(again).isEmpty();assertThat(request("expired").jobId()).isEqualTo(row.jobId());
        assertThatThrownBy(()->tx.execute(s->fresh.pdf(row.jobId(),"office"))).hasMessageContaining("失効");
        verify(prints,times(1)).renderPrintGroupPdf(anyLong(),anyBoolean(),any(),any());
    }
    @Test void offlineBusyAndUnsupportedDoNotQueueAndLegacyPollClearsCapability() {
        jobs.reportCapability("office",false);
        assertThatThrownBy(()->request("old-agent")).hasMessageContaining("対応の代理");
        jobs.reportCapability("office",true); jdbc.update("UPDATE scanner_agent_heartbeat SET last_seen_at=?",LocalDateTime.now().minusMinutes(1));
        assertThatThrownBy(()->request("offline")).hasMessageContaining("オフライン");
        jdbc.update("UPDATE scanner_agent_heartbeat SET scanner_status='BUSY',last_seen_at=?",LocalDateTime.now());
        assertThatThrownBy(()->request("busy")).hasMessageContaining("使用中");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isZero();
    }
    @Test void automaticRequiresExactConfirmedRevisionAndSameRevisionCannotSendAgain() {
        assertThatThrownBy(()->tx.execute(s->jobs.request(1,false,"auto-1","r1","テスト"))).hasMessageContaining("明細確認");
        jdbc.update("INSERT INTO counter_sessions(id,slip_id,display_json,details_confirmed_at,created_at) VALUES(?,1,?, ?,?)",java.util.UUID.randomUUID(),
                "{\"detailsSync\":{\"rev\":\"r2\",\"confirmedRev\":\"r1\"}}",LocalDateTime.now(),LocalDateTime.now());
        assertThatThrownBy(()->tx.execute(s->jobs.request(1,false,"auto-2","r1","テスト"))).hasMessageContaining("更新");
        jdbc.update("UPDATE counter_sessions SET display_json=?","{\"detailsSync\":{\"rev\":\"r2\",\"confirmedRev\":\"r2\"}}");
        var auto=tx.execute(s->jobs.request(1,false,"auto-3","r2","テスト"));
        tx.execute(s->jobs.claimPending("office"));tx.execute(s->{jobs.result(auto.jobId(),"office",false,"PRINT_OUTCOME_UNKNOWN");return null;});
        var duplicate=tx.execute(s->jobs.request(1,false,"auto-other-PC","r2","テスト"));
        assertThat(duplicate.jobId()).isEqualTo(auto.jobId());verify(slips,times(2)).assertCustomerConfirmedDetails(1L);
        verify(prints,times(1)).renderPrintGroupPdf(anyLong(),anyBoolean(),any(),any());
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {true, false})
    void manualResultPreventsAutomaticSameRevisionButExplicitNewKeyCanReprint(boolean accepted) {
        setConfirmedRevision("r1");
        var manual=request("manual-one");
        assertThat(jdbc.queryForObject("SELECT automatic FROM slip_agent_print_jobs WHERE id=?",Boolean.class,manual.jobId())).isFalse();
        assertThat(jdbc.queryForObject("SELECT details_revision FROM slip_agent_print_jobs WHERE id=?",String.class,manual.jobId())).hasSize(64);
        tx.execute(t->jobs.claimPending("office"));
        tx.executeWithoutResult(t->jobs.result(manual.jobId(),"office",accepted,"SLIP_PRINT_UNCONFIRMED"));
        var auto=tx.execute(t->jobs.request(1,false,"auto-after-reload","r1","テスト"));
        assertThat(auto.jobId()).isEqualTo(manual.jobId());
        assertThat(auto.status()).isEqualTo(accepted ? "ACCEPTED" : "FAILED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isEqualTo(1);
        assertThat(tx.<java.util.Optional<SlipAgentPrintJobService.ClaimedJob>>execute(t->jobs.claimPending("office"))).isEmpty();
        var reprint=tx.execute(t->jobs.request(1,true,"explicit-new-manual-key",null,"テスト"));
        assertThat(reprint.jobId()).isNotEqualTo(manual.jobId());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isEqualTo(2);
        verify(prints).renderPrintGroupPdf(1L,true,"テスト",continuation);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slips WHERE printed_at IS NOT NULL",Long.class)).isZero();
    }

    @Test void automaticUsesLatestManualOutcomeAfterExplicitSuccessfulRetry() {
        setConfirmedRevision("r1");
        var failed=request("manual-failed");
        tx.execute(t->jobs.claimPending("office"));
        tx.executeWithoutResult(t->jobs.result(failed.jobId(),"office",false,"SLIP_PRINT_UNCONFIRMED"));
        var retried=tx.execute(t->jobs.request(1,true,"manual-human-retry",null,"テスト"));
        tx.execute(t->jobs.claimPending("office"));
        tx.executeWithoutResult(t->jobs.result(retried.jobId(),"office",true,null));
        var automatic=tx.execute(t->jobs.request(1,false,"auto-refresh","r1","テスト"));
        assertThat(automatic.jobId()).isEqualTo(retried.jobId());
        assertThat(automatic.status()).isEqualTo("ACCEPTED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isEqualTo(2);
        assertThat(tx.<java.util.Optional<SlipAgentPrintJobService.ClaimedJob>>execute(t->jobs.claimPending("office"))).isEmpty();
    }

    @Test void manualRetryAndDownloadDoNotGainAutomaticConfirmationGate() {
        setConfirmedRevision("r1");
        var manual=request("manual-retry");
        tx.execute(t->jobs.claimPending("office"));
        setConfirmedRevision("r2");
        assertThat(request("manual-retry").jobId()).isEqualTo(manual.jobId());
        assertThat(tx.<byte[]>execute(t->jobs.pdf(manual.jobId(),"office"))).isEqualTo(PDF);
        assertThat(tx.execute(t->jobs.validity(manual.jobId(),"office")).expiresAt()).isAfter(java.time.Instant.now());
        verify(slips,times(1)).assertCustomerConfirmedDetails(1L);
        assertThatThrownBy(()->tx.execute(t->jobs.request(1,false,"manual-retry","r2","テスト")))
                .hasMessageContaining("別の伝票または明細版");
        verify(prints,times(1)).renderPrintGroupPdf(anyLong(),anyBoolean(),any(),any());
    }

    /** Claude 審査 B2: 引き取られない依頼は 30 秒で「刷っていない」と確定する（以前は 3 分待たされた） */
    @Test void unclaimedRequestExpiresQuicklyAsProvablyNotPrinted() {
        var before=LocalDateTime.now();
        var requested=request("short-request");
        var after=LocalDateTime.now();
        assertThat(jdbc.queryForObject("SELECT expires_at FROM slip_agent_print_jobs WHERE id=?",LocalDateTime.class,requested.jobId()))
                .isBetween(before.plusSeconds(SlipAgentPrintJobService.REQUEST_TTL_SECONDS-1),after.plusSeconds(SlipAgentPrintJobService.REQUEST_TTL_SECONDS+1));
        jdbc.update("UPDATE slip_agent_print_jobs SET expires_at=? WHERE id=?",LocalDateTime.now().minusSeconds(1),requested.jobId());
        var view=tx.execute(t->jobs.find(1,requested.jobId()));
        assertThat(view.status()).isEqualTo("EXPIRED");
        assertThat(view.printError()).isEqualTo("PRINT_REQUEST_EXPIRED");
    }

    /** 🔴 Claude 審査 B3: 手動便を依頼した後に伝票（続きの 1 枚でも）が保存し直されたら、凍結した古い PDF を渡さない */
    @Test void manualJobRefusesPaperWhenAnySheetWasSavedAfterTheRequest() {
        var manual=request("manual-stale");
        tx.execute(t->jobs.claimPending("office"));
        assertThat(tx.execute(t->jobs.validity(manual.jobId(),"office")).expiresAt()).isAfter(java.time.Instant.now());
        jdbc.update("UPDATE slips SET version=version+1 WHERE id=2");
        assertThatThrownBy(()->tx.execute(t->jobs.validity(manual.jobId(),"office"))).hasMessageContaining("保存し直されました");
        assertThatThrownBy(()->tx.<byte[]>execute(t->jobs.pdf(manual.jobId(),"office"))).hasMessageContaining("保存し直されました");
    }

    @Test void validityRejectsWrongOwnerUnclaimedExpiredChangedRevisionAndVoidedGroup() {
        setConfirmedRevision("r1");
        var job=tx.execute(t->jobs.request(1,false,"validity-auto","r1","テスト"));
        assertThatThrownBy(()->tx.execute(t->jobs.validity(job.jobId(),"office"))).hasMessageContaining("引き取った");
        var claimed=tx.execute(t->jobs.claimPending("office")).orElseThrow();
        var valid=tx.execute(t->jobs.validity(job.jobId(),"office"));
        assertThat(valid.expiresAt()).isEqualTo(claimed.expiresAt());
        assertThat(valid.expiresAt()).isAfter(valid.serverTime());
        assertThat(java.time.Duration.between(valid.serverTime(),valid.expiresAt())).isLessThanOrEqualTo(java.time.Duration.ofMinutes(3));
        assertThatThrownBy(()->tx.execute(t->jobs.validity(job.jobId(),"other"))).hasMessageContaining("引き取った");
        setConfirmedRevision("r2");
        assertThatThrownBy(()->tx.execute(t->jobs.validity(job.jobId(),"office"))).hasMessageContaining("更新");
        setConfirmedRevision("r1");
        doThrow(new IllegalStateException("作廃済み")).when(slips).assertPrintable(2L);
        assertThatThrownBy(()->tx.execute(t->jobs.validity(job.jobId(),"office"))).hasMessageContaining("作廃");
        doNothing().when(slips).assertPrintable(2L);
        jdbc.update("UPDATE slip_agent_print_jobs SET expires_at=? WHERE id=?",LocalDateTime.now().minusSeconds(1),job.jobId());
        assertThatThrownBy(()->tx.execute(t->jobs.validity(job.jobId(),"office"))).hasMessageContaining("失効");
        assertThat(tx.execute(t->jobs.find(1,job.jobId())).status()).isEqualTo("EXPIRED");
        assertThat(tx.<java.util.Optional<SlipAgentPrintJobService.ClaimedJob>>execute(t->jobs.claimPending("office"))).isEmpty();
    }

    /* ───── 刷る時機「署名後」（裁定 327・2026-11-25 本番: 客の確認前の自動便が 409 で全部止まった） ───── */

    private static final String SENT_R1 = "{\"detailsSync\":{\"rev\":\"r1\",\"total\":1000}}";

    private void printTrigger(String trigger) { jdbc.update("UPDATE counter_print_settings SET print_trigger=?",trigger); }

    /** 客が署名し、PC が明細を送り終えた受付（まだ iPad で確定していない） */
    private java.util.UUID signedSession(String displayJson, boolean signed, String status) {
        var id=java.util.UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,slip_id,display_json,created_at,signed_at,status) VALUES(?,1,?,?,?,?)",
                id,displayJson,LocalDateTime.now(),signed?LocalDateTime.now():null,status);
        return id;
    }

    @Test void signedTriggerPrintsAutomaticallyBeforeTheCustomerConfirmsAndSurvivesTheConfirmation() {
        printTrigger("SIGNED");
        var session=signedSession(SENT_R1,true,"IN_PROGRESS");
        var job=tx.execute(t->jobs.request(1,false,"signed-auto","r1","テスト"));
        assertThat(job.status()).isEqualTo("REQUESTED");
        assertThat(jdbc.queryForObject("SELECT automatic FROM slip_agent_print_jobs",Boolean.class)).isTrue();
        tx.execute(t->jobs.claimPending("office"));
        // 確認の前でも、代理が PDF を取って送る直前の再検証を通る
        assertThat(tx.<byte[]>execute(t->jobs.pdf(job.jobId(),"office"))).isEqualTo(PDF);
        // 送っている最中に客が確定しても同じ紙のまま通る
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED',details_confirmed_at=?,display_json=? WHERE id=?",LocalDateTime.now(),
                "{\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"confirmedRev\":\"r1\",\"confirmedTotal\":1000}}",session);
        assertThat(tx.execute(t->jobs.validity(job.jobId(),"office")).expiresAt()).isAfter(java.time.Instant.now());
        tx.executeWithoutResult(t->jobs.result(job.jobId(),"office",true,null));
        // 確認の後にもう一度来ても二重に刷らない
        assertThat(tx.execute(t->jobs.request(1,false,"after-confirm","r1","テスト")).jobId()).isEqualTo(job.jobId());
        verify(prints,times(1)).renderPrintGroupPdf(anyLong(),anyBoolean(),any(),any());
        verify(slips,atLeastOnce()).assertCustomerConfirmedDetails(1L);
    }

    @Test void signedTriggerFindsTheSessionThroughTheContinuationLink() {
        printTrigger("SIGNED");
        var session=signedSession(SENT_R1,true,"IN_PROGRESS");
        jdbc.update("UPDATE counter_sessions SET slip_id=NULL");
        jdbc.update("INSERT INTO counter_session_slips VALUES(?,1)",session);
        assertThat(tx.execute(t->jobs.request(1,false,"signed-link","r1","テスト")).status()).isEqualTo("REQUESTED");
    }

    @Test void confirmedTriggerStillWaitsForTheCustomer() {
        signedSession(SENT_R1,true,"IN_PROGRESS");
        assertThatThrownBy(()->tx.execute(t->jobs.request(1,false,"confirmed-auto","r1","テスト"))).hasMessageContaining("明細確認");
        jdbc.update("DELETE FROM counter_print_settings"); // 設定が無ければ確認を待つ側
        assertThatThrownBy(()->tx.execute(t->jobs.request(1,false,"no-setting","r1","テスト"))).hasMessageContaining("明細確認");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isZero();
    }

    @org.junit.jupiter.params.ParameterizedTest(name="{0}")
    @org.junit.jupiter.params.provider.CsvSource(delimiter='|',quoteCharacter='`',value={
            "まだ署名していない|{\"detailsSync\":{\"rev\":\"r1\",\"total\":1000}}|false|IN_PROGRESS",
            "取り消した受付|{\"detailsSync\":{\"rev\":\"r1\",\"total\":1000}}|true|CANCELLED",
            "別の明細を送ってある|{\"detailsSync\":{\"rev\":\"r2\",\"total\":1000}}|true|IN_PROGRESS",
            "明細を送っていない|{\"detailsSync\":{}}|true|IN_PROGRESS",
            "合計が無い|{\"detailsSync\":{\"rev\":\"r1\"}}|true|IN_PROGRESS",
            "一度確認した後に送り直した|{\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"confirmedRev\":\"r0\",\"confirmedTotal\":1000}}|true|IN_PROGRESS",
            "確認した合計と違う|{\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"confirmedRev\":\"r1\",\"confirmedTotal\":900}}|true|IN_PROGRESS",
            "販売の受付|{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":1000}}|true|IN_PROGRESS"})
    void signedTriggerRefusesWhatTheScreenWouldNotPrint(String name,String display,boolean signed,String status) {
        printTrigger("SIGNED");
        signedSession(display,signed,status);
        assertThatThrownBy(()->tx.execute(t->jobs.request(1,false,"refused","r1","テスト")))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,e->assertThat(e.code()).isEqualTo("DETAILS_REVISION_CONFLICT"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isZero();
    }

    @Test void signedTriggerStopsTheQueuedPaperWhenTheDetailsAreSentAgain() {
        printTrigger("SIGNED");
        signedSession(SENT_R1,true,"IN_PROGRESS");
        var job=tx.execute(t->jobs.request(1,false,"signed-resent","r1","テスト"));
        tx.execute(t->jobs.claimPending("office"));
        jdbc.update("UPDATE counter_sessions SET display_json=?","{\"detailsSync\":{\"rev\":\"r2\",\"total\":1200}}");
        assertThatThrownBy(()->tx.<byte[]>execute(t->jobs.pdf(job.jobId(),"office"))).hasMessageContaining("更新");
    }

    /** 🔴 #1873 Codex P2: 確認前の自動便は、依頼の後に伝票（続きの 1 枚でも）が保存し直されたら古い紙を渡さない */
    @Test void signedTriggerStopsTheQueuedPaperWhenAnySheetIsSavedBeforeTheCustomerConfirms() {
        printTrigger("SIGNED");
        signedSession(SENT_R1,true,"IN_PROGRESS");
        var job=tx.execute(t->jobs.request(1,false,"signed-saved","r1","テスト"));
        tx.execute(t->jobs.claimPending("office"));
        assertThat(tx.execute(t->jobs.validity(job.jobId(),"office")).expiresAt()).isAfter(java.time.Instant.now());
        jdbc.update("UPDATE slips SET version=version+1 WHERE id=2");
        assertThatThrownBy(()->tx.<byte[]>execute(t->jobs.pdf(job.jobId(),"office"))).hasMessageContaining("保存し直されました");
    }

    /** 確認済みの自動便は従来どおり（金額の門が守る・関係のない保存で紙を止めない） */
    @Test void confirmedAutomaticPaperIsNotStoppedByAnUnrelatedSave() {
        setConfirmedRevision("r1");
        var job=tx.execute(t->jobs.request(1,false,"confirmed-saved","r1","テスト"));
        tx.execute(t->jobs.claimPending("office"));
        jdbc.update("UPDATE slips SET version=version+1 WHERE id=2");
        assertThat(tx.execute(t->jobs.validity(job.jobId(),"office")).expiresAt()).isAfter(java.time.Instant.now());
    }

    /** 店が档を「確認後」へ戻した瞬間に引き取り中の紙が在っても、確認が済んでいれば通り、まだなら止まる */
    @Test void switchingBackToConfirmedWhileQueuedAppliesTheStricterRule() {
        printTrigger("SIGNED");
        signedSession(SENT_R1,true,"IN_PROGRESS");
        var job=tx.execute(t->jobs.request(1,false,"signed-switch","r1","テスト"));
        tx.execute(t->jobs.claimPending("office"));
        printTrigger("CONFIRMED");
        assertThatThrownBy(()->tx.<byte[]>execute(t->jobs.pdf(job.jobId(),"office"))).hasMessageContaining("明細確認");
    }

    /** 手動で先に刷った（今日の店の動き）なら、自動便は同じ版をもう一度出さない */
    @Test void signedTriggerRemembersTheManualPaperSoAutomaticDoesNotPrintTwice() {
        printTrigger("SIGNED");
        signedSession(SENT_R1,true,"IN_PROGRESS");
        var manual=request("manual-before-confirm");
        tx.execute(t->jobs.claimPending("office"));
        tx.executeWithoutResult(t->jobs.result(manual.jobId(),"office",true,null));
        assertThat(tx.execute(t->jobs.request(1,false,"auto-after-manual","r1","テスト")).jobId()).isEqualTo(manual.jobId());
    }

    /* ───── 販売（大王 2026-11-25: 客が iPad で確認・署名しても自動で刷れなかった・本番 92 枚中 自動 0 枚） ───── */

    private static final String SALE_CONFIRMED_R1 =
            "{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"confirmedRev\":\"r1\",\"confirmedTotal\":1000}}";

    /** 販売は確認と署名が 1 手。signed_at も details_confirmed_at も空のまま、刷り終わるまで IN_PROGRESS */
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"SIGNED","CONFIRMED"})
    void saleConfirmedByTheCustomerPrintsAutomaticallyOnceWhateverTheTrigger(String trigger) {
        printTrigger(trigger);
        var session=signedSession(SALE_CONFIRMED_R1,false,"IN_PROGRESS");
        var job=tx.execute(t->jobs.request(1,false,"sale-auto","r1","テスト"));
        assertThat(job.status()).isEqualTo("REQUESTED");
        assertThat(jdbc.queryForObject("SELECT automatic FROM slip_agent_print_jobs",Boolean.class)).isTrue();
        tx.execute(t->jobs.claimPending("office"));
        // 代理が受け取る前に受付が締められても（期限切れ）、客が確認した紙は通す
        jdbc.update("UPDATE counter_sessions SET status='EXPIRED' WHERE id=?",session);
        assertThat(tx.<byte[]>execute(t->jobs.pdf(job.jobId(),"office"))).isEqualTo(PDF);
        assertThat(tx.execute(t->jobs.validity(job.jobId(),"office")).expiresAt()).isAfter(java.time.Instant.now());
        tx.executeWithoutResult(t->jobs.result(job.jobId(),"office",true,null));
        assertThat(tx.execute(t->jobs.request(1,false,"sale-auto-other-pc","r1","テスト")).jobId()).isEqualTo(job.jobId());
        verify(prints,times(1)).renderPrintGroupPdf(anyLong(),anyBoolean(),any(),any());
    }

    @Test void saleSessionIsFoundThroughTheContinuationLink() {
        var session=signedSession(SALE_CONFIRMED_R1,false,"IN_PROGRESS");
        jdbc.update("UPDATE counter_sessions SET slip_id=NULL");
        jdbc.update("INSERT INTO counter_session_slips VALUES(?,1)",session);
        assertThat(tx.execute(t->jobs.request(1,false,"sale-link","r1","テスト")).status()).isEqualTo("REQUESTED");
    }

    @org.junit.jupiter.params.ParameterizedTest(name="{0}")
    @org.junit.jupiter.params.provider.CsvSource(delimiter='|',quoteCharacter='`',value={
            "まだ確認していない|{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":1000}}|IN_PROGRESS",
            "確認した後に送り直した|{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"confirmedRev\":\"r0\",\"confirmedTotal\":1000}}|IN_PROGRESS",
            "確認した合計と違う|{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"confirmedRev\":\"r1\",\"confirmedTotal\":900}}|IN_PROGRESS",
            "合計が無い|{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"confirmedRev\":\"r1\"}}|IN_PROGRESS",
            "別の版を確認した|{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r2\",\"total\":1000,\"confirmedRev\":\"r2\",\"confirmedTotal\":1000}}|IN_PROGRESS",
            "撤回した|{\"mode\":\"SALE\",\"detailsSync\":{\"withdrawnRev\":\"r1\"}}|IN_PROGRESS",
            "取り消した受付|{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"confirmedRev\":\"r1\",\"confirmedTotal\":1000}}|CANCELLED",
            "買取の受付は販売の線では通さない|{\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"confirmedRev\":\"r1\",\"confirmedTotal\":1000}}|IN_PROGRESS"})
    void saleIsNotPrintedAutomaticallyUnlessTheCustomerConfirmedThisVersion(String name,String display,String status) {
        signedSession(display,false,status);
        assertThatThrownBy(()->tx.execute(t->jobs.request(1,false,"sale-refused","r1","テスト")))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,e->assertThat(e.code()).isEqualTo("DETAILS_REVISION_CONFLICT"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isZero();
    }

    /** 同じ伝票に新しい受付が在れば、古い受付の確認では刷らない */
    @Test void saleUsesOnlyTheLatestSession() {
        var old=signedSession(SALE_CONFIRMED_R1,false,"EXPIRED");
        jdbc.update("UPDATE counter_sessions SET created_at=? WHERE id=?",LocalDateTime.now().minusMinutes(5),old);
        signedSession("{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"r1\",\"total\":1000}}",false,"IN_PROGRESS");
        assertThatThrownBy(()->tx.execute(t->jobs.request(1,false,"sale-old","r1","テスト"))).hasMessageContaining("明細確認");
    }

    @Test void saleStopsTheQueuedPaperWhenTheDetailsAreSentAgain() {
        signedSession(SALE_CONFIRMED_R1,false,"IN_PROGRESS");
        var job=tx.execute(t->jobs.request(1,false,"sale-resent","r1","テスト"));
        tx.execute(t->jobs.claimPending("office"));
        jdbc.update("UPDATE counter_sessions SET display_json=?",SALE_CONFIRMED_R1.replace("\"rev\":\"r1\"","\"rev\":\"r2\""));
        assertThatThrownBy(()->tx.<byte[]>execute(t->jobs.pdf(job.jobId(),"office"))).hasMessageContaining("お客様の明細確認");
    }

    /** 販売には金額の門（detailsConfirmBlock）が無い。依頼の後に伝票が保存し直されたら古い紙を渡さない */
    @Test void saleStopsTheQueuedPaperWhenAnySheetIsSavedAfterTheRequest() {
        signedSession(SALE_CONFIRMED_R1,false,"IN_PROGRESS");
        var job=tx.execute(t->jobs.request(1,false,"sale-saved","r1","テスト"));
        tx.execute(t->jobs.claimPending("office"));
        assertThat(tx.execute(t->jobs.validity(job.jobId(),"office")).expiresAt()).isAfter(java.time.Instant.now());
        jdbc.update("UPDATE slips SET version=version+1 WHERE id=2");
        assertThatThrownBy(()->tx.<byte[]>execute(t->jobs.pdf(job.jobId(),"office"))).hasMessageContaining("保存し直されました");
    }

    /** #1882 の査読: 依頼の前に別の PC が保存し直した。版も合計も受付の控えは前のまま —— 実際の金額で見つけて止め、手動は止めない */
    @Test void saleAutomaticIsRefusedWhenTheSavedAmountDiffersFromTheConfirmedOneButManualStillPrints() {
        signedSession(SALE_CONFIRMED_R1,false,"IN_PROGRESS");
        jdbc.update("UPDATE slips SET total_amount=401,version=version+1 WHERE id=2");
        assertThatThrownBy(()->tx.execute(t->jobs.request(1,false,"sale-edited","r1","テスト")))
                .isInstanceOfSatisfying(CustomerIdDocumentService.IdDocumentException.class,e->{
                    assertThat(e.code()).isEqualTo("DETAILS_REVISION_CONFLICT");
                    assertThat(e.getMessage()).contains("確認した金額と違います");
                });
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isZero();
        assertThat(request("sale-edited-manual").status()).isEqualTo("REQUESTED");
    }

    /** 作廃した続きは紙に出ないので足さない */
    @Test void saleAmountIgnoresVoidedSheets() {
        signedSession(SALE_CONFIRMED_R1,false,"IN_PROGRESS");
        jdbc.update("UPDATE slips SET total_amount=1000 WHERE id=1");
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=2");
        assertThat(tx.execute(t->jobs.request(1,false,"sale-void","r1","テスト")).status()).isEqualTo("REQUESTED");
    }

    /** 買取の自動便はこの門を通らない（金額の門は detailsConfirmBlock） */
    @Test void saleAmountGateDoesNotTouchPurchases() {
        setConfirmedRevision("r1");
        jdbc.update("UPDATE counter_sessions SET display_json=?","{\"mode\":\"PURCHASE\",\"detailsSync\":{\"rev\":\"r1\",\"confirmedRev\":\"r1\",\"total\":1000,\"confirmedTotal\":1000}}");
        jdbc.update("UPDATE slips SET total_amount=1");
        assertThat(tx.execute(t->jobs.request(1,false,"purchase-auto","r1","テスト")).status()).isEqualTo("REQUESTED");
    }

    /** 係員が先に手で刷った版を、後から自動便がもう一度出さない */
    @Test void saleRemembersTheManualPaperSoAutomaticDoesNotPrintTwice() {
        signedSession(SALE_CONFIRMED_R1,false,"IN_PROGRESS");
        var manual=request("sale-manual");
        assertThat(jdbc.queryForObject("SELECT details_revision FROM slip_agent_print_jobs WHERE id=?",String.class,manual.jobId())).hasSize(64);
        tx.execute(t->jobs.claimPending("office"));
        tx.executeWithoutResult(t->jobs.result(manual.jobId(),"office",true,null));
        assertThat(tx.execute(t->jobs.request(1,false,"sale-auto-after-manual","r1","テスト")).jobId()).isEqualTo(manual.jobId());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isEqualTo(1);
    }

    private void setConfirmedRevision(String revision) {
        var display=new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode();
        display.putObject("detailsSync").put("rev",revision).put("confirmedRev",revision);
        if (jdbc.queryForObject("SELECT COUNT(*) FROM counter_sessions",Long.class)==0)
            jdbc.update("INSERT INTO counter_sessions(id,slip_id,display_json,details_confirmed_at,created_at) VALUES(?,1,?,?,?)",java.util.UUID.randomUUID(),display.toString(),LocalDateTime.now(),LocalDateTime.now());
        else jdbc.update("UPDATE counter_sessions SET display_json=?",display.toString());
    }

    @Test void longJsonRevisionIsComparedExactlyButOnlyItsDigestIsIndexed() throws Exception {
        String revision="{\"items\":\""+"x".repeat(10000)+"\"}";
        var display=new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode();
        display.putObject("detailsSync").put("rev",revision).put("confirmedRev",revision);
        jdbc.update("INSERT INTO counter_sessions(id,slip_id,display_json,details_confirmed_at,created_at) VALUES(?,1,?,?,?)",java.util.UUID.randomUUID(),display.toString(),LocalDateTime.now(),LocalDateTime.now());
        var first=tx.execute(t->jobs.request(1,false,"long-one",revision,"テスト"));
        var same=tx.execute(t->jobs.request(1,false,"long-other-pc",revision,"テスト"));
        assertThat(same.jobId()).isEqualTo(first.jobId());
        assertThatThrownBy(()->tx.execute(t->jobs.request(1,false,"long-one",revision+"changed","テスト")))
                .hasMessageContaining("別の伝票または明細版");
        String hash=jdbc.queryForObject("SELECT details_revision FROM slip_agent_print_jobs",String.class);
        assertThat(hash).hasSize(64).doesNotContain("items");
        assertThatThrownBy(()->tx.execute(t->jobs.request(1,false,"long-changed",revision+"x","テスト"))).hasMessageContaining("更新");
        tx.execute(t->jobs.claimPending("office"));
        jdbc.update("UPDATE counter_sessions SET display_json=?", "{\"detailsSync\":{\"rev\":\"new\",\"confirmedRev\":\"new\"}}");
        assertThatThrownBy(()->tx.execute(t->jobs.pdf(first.jobId(),"office"))).hasMessageContaining("更新");
        verify(prints,times(1)).renderPrintGroupPdf(anyLong(),anyBoolean(),any(),any());
    }

    @Test void queuedSlipVoidedBeforeDownloadDoesNotReachPrinter() {
        var task=request("later-void");tx.execute(t->jobs.claimPending("office"));
        doThrow(new IllegalStateException("作廃済み")).when(slips).assertPrintable(2L);
        assertThatThrownBy(()->tx.execute(t->jobs.pdf(task.jobId(),"office"))).hasMessageContaining("作廃");
        assertThat(jobs.find(1,task.jobId()).status()).isEqualTo("CLAIMED");
        verify(slips).assertPrintable(2L);
    }

    @Test void existingPrintGateFailureDoesNotLeaveTaskOrWakeAgent() {
        when(prints.renderPrintGroupPdf(anyLong(),anyBoolean(),any(),any())).thenThrow(new IllegalStateException("details changed"));
        assertThatThrownBy(()->request("blocked")).hasMessageContaining("details changed");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_agent_print_jobs",Long.class)).isZero();
        verify(scans,never()).notifyJobWaiters();
    }
    @Test void errorReportIsSanitizedAndRequestExpiresWithoutPhysicalOutcomeClaim() {
        var job=request("failed");tx.execute(s->jobs.claimPending("office"));
        tx.execute(s->{jobs.result(job.jobId(),"office",false,"customer info SECRET");return null;});
        assertThat(jobs.find(1,job.jobId()).printError()).isEqualTo("PRINT_FAILED");
        var pending=request("pending");jdbc.update("UPDATE slip_agent_print_jobs SET expires_at=? WHERE id=?",LocalDateTime.now().minusSeconds(1),pending.jobId());
        assertThat(tx.execute(s->jobs.find(1,pending.jobId())).printError()).isEqualTo("PRINT_REQUEST_EXPIRED");
        assertThatThrownBy(()->jobs.find(3,job.jobId())).hasMessageContaining("見つかりません");
    }
}
