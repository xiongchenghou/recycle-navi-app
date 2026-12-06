package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.controller.CounterController;
import com.scrapmetalrecycling.controller.CounterAgentController;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.util.JwtUtil;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.time.Duration;
import java.math.BigDecimal;
import java.util.List;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 販売は表示専用。実 PostgreSQL の CHECK・一意索引と本物の JWT 門を通す。 */
@Testcontainers(disabledWithoutDocker = true)
class CounterSaleDisplayIntegrationTest {
    @Container
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("sale_display_test").withUsername("test").withPassword("test");
    private static final AtomicInteger SLIP_NO = new AtomicInteger(940000);
    private static final AtomicInteger SHIFT_CODE = new AtomicInteger(100000);
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final JwtUtil JWT = new JwtUtil("sale-display-test-secret-0123456789abcdef", 3_600_000L);
    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID device;
    private UUID shift;
    private long customer;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        jdbc.update("INSERT INTO company_settings(company_name) VALUES ('販売表示検証')");
    }

    @BeforeEach void prepare() {
        jdbc.update("UPDATE counter_shifts SET closed_at=?,closed_by='検証' WHERE closed_at IS NULL",now());
        device = UUID.randomUUID(); shift = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE',?,'検証',1,?)", shift, String.valueOf(SHIFT_CODE.getAndIncrement()), now());
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) "
                + "VALUES (?,'販売表示','PRIMARY',?,?,?,'ACTIVE',?,'検証',?,?)", device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now(), now(), shift);
        customer = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('販売表示検証') RETURNING id",Long.class);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)),10,40);
    }

    @Test void saleStartsAtDetailsWithoutIdentityAndClaimKeepsWaitingPcDeadline() {
        UUID id = request("SALE", null);
        assertThat(sessions.find(id).orElseThrow().mode()).isEqualTo("SALE");
        assertThat(sessions.claimPending(device).orElseThrow().step()).isEqualTo("DETAILS");
        assertThat(Duration.between(now(), time(id,"expires_at")).toHours()).isGreaterThanOrEqualTo(11);
        assertNoPersonalFacts(id);
        assertThat(sessions.readingFor(id, device).status()).isEqualTo("NONE");
        sessions.updateDisplay(id, "{\"items\":[{\"name\":\"検証品\",\"amount\":110}],\"detailsRev\":\"r1\",\"detailsTotalYen\":110}");
        assertThat(Duration.between(now(), time(id,"expires_at")).toMinutes()).isBetween(2L,3L);
        assertThat(sessions.currentForDevice(device).orElseThrow().displayJson()).contains("\"mode\":\"SALE\"");
        assertNoPersonalFacts(id);
    }

    @Test void existingPersonalDocumentIsNotCopiedForSale() {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,doc_type,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,id_name,id_address,id_birth_date,created_at,is_test) "
                + "VALUES (?,'FRONT','DRIVERS_LICENSE','image/jpeg',3,?,decode('000102','hex'),'COUNTER','DONE',?,'検証 太郎','検証県一丁目',DATE '1980-01-02',?,false)",
                customer,"a".repeat(64),"{\"name\":\"検証 太郎\",\"address\":\"検証県一丁目\",\"birthDate\":\"1980-01-02\"}",now());
        UUID id=sessions.request(device,1L,"検証","tab","8888",customer,null,"{\"mode\":\"SALE\"}",null);
        assertNoPersonalFacts(id);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake WHERE attached_customer_id=?",Long.class,customer)).isZero();
    }

    @Test void salePrintBypassRequiresActualFormalSaleType() {
        UUID id=request("SALE",null); long buying=slip("PURCHASE");
        // 不正な結び付けが既にある場合も、画面の mode だけでは購入の確認門を抜けない。
        jdbc.update("UPDATE counter_sessions SET slip_id=?,display_json=? WHERE id=?",buying,
                "{\"mode\":\"SALE\",\"detailsSync\":{\"rev\":\"new\",\"confirmedRev\":\"old\",\"log\":[{}]}}",id);
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,?)",id,buying,now());
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc,buying)).isPresent();
        jdbc.update("UPDATE slips SET slip_type='SALE' WHERE id=?",buying);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc,buying)).isEmpty();
    }

    @Test void modeIsImmutableAndFormalSlipMustAgree() {
        long purchase = slip("PURCHASE");
        assertThatThrownBy(() -> request("SALE",purchase)).isInstanceOf(IllegalStateException.class);
        UUID sale = request("SALE",null);
        assertThatThrownBy(() -> sessions.updateDisplay(sale,"{\"mode\":\"PURCHASE\"}")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.attachSlip(sale,purchase)).isInstanceOf(IllegalStateException.class);
        sessions.cancel(sale,"検証");
        UUID buying = request("PURCHASE",null);
        assertThatThrownBy(() -> sessions.updateDisplay(buying,"{\"mode\":\"SALE\"}")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.attachSlip(buying,slip("SALE"))).isInstanceOf(IllegalStateException.class);
        assertNoPersonalFacts(sale);
    }

    @Test void allCustomerWritePathsRejectSaleBeforeWritingAnySignatureOrIdentity() {
        UUID id = request("SALE",null); sessions.claimPending(device);
        assertThatThrownBy(() -> sessions.markStep(id,device,"DETAILS","{}")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.confirm(id,device,"{}","DETAILS")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.saveDeclared(id,device,"{\"declared\":{\"name\":\"偽名\"}}" )).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.liveContext(id,device)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.collect(id)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.reject(id,device)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> sessions.updatePlate(id,device,Map.of("plateRegion","検証"))).isInstanceOf(IllegalStateException.class);
        var registration = new CounterPartyRegistrationService(jdbc);
        assertThatThrownBy(() -> registration.state(id,device)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> registration.select(id,device,new CounterPartyRegistrationService.Selection("PERSONAL",null,null,null,null))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> registration.confirm(id,device,JSON.createObjectNode())).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(id,device,"invalid",null,1,1,1,1,1,false,"TOUCH",null,null,null))).isInstanceOf(IllegalStateException.class);
        assertNoPersonalFacts(id);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,id)).isZero();
    }

    @Test void attachWithoutCollectPreservesTestIsolationAndRequiresAllPagesActuallyPrinted() {
        jdbc.update("UPDATE counter_shifts SET mode='TEST' WHERE id=?",shift);
        assertThatThrownBy(() -> sessions.request(device,2L,"別の検証","other","8888",null,null,"{\"mode\":\"SALE\"}",null)).isInstanceOf(IllegalStateException.class);
        UUID id = request("SALE",null); sessions.claimPending(device);
        long first=slip("SALE"), second=slip("SALE");
        sessions.attachSlip(id,first); sessions.attachSlip(id,second);
        assertThat(jdbc.queryForObject("SELECT is_test FROM slips WHERE id=?",Boolean.class,first)).isTrue();
        assertThat(jdbc.queryForObject("SELECT is_test FROM slips WHERE id=?",Boolean.class,second)).isTrue();
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc,first)).isEmpty();
        // PDF 作成・代理 ACCEPTED は printed_at を書かない。未出紙の伝票は端末を空けない。
        assertThat(sessions.currentForDevice(device)).isPresent();
        assertThat(sessions.outcomeOf(id,device)).contains("IN_PROGRESS");
        printed(first);
        assertThat(sessions.currentForDevice(device)).isPresent();
        assertThat(sessions.outcomeOf(id,device)).contains("IN_PROGRESS");
        printed(second);
        assertThat(sessions.currentForDevice(device)).isEmpty();
        assertThat(sessions.outcomeOf(id,device)).contains("COMPLETED");
        assertThat(jdbc.queryForObject("SELECT status||':'||step||':'||cancel_reason FROM counter_sessions WHERE id=?",String.class,id)).isEqualTo("EXPIRED:DONE:SALE_PRINTED");
        assertNoPersonalFacts(id);
        assertThat(request("SALE",null)).isNotEqualTo(id); // 実際の部分一意索引が解放された。
    }

    @Test void realAgentAcceptedAndPdfDownloadDoNotPretendToBePrinted() {
        UUID id=request("SALE",null); sessions.claimPending(device);
        long slip=slip("SALE"); sessions.attachSlip(id,slip);
        jdbc.update("INSERT INTO scanner_agent_heartbeat(id,agent_id,scanner_status,last_seen_at,updated_at,slip_print_supported) VALUES (1,'sale-test','READY',?,?,true) "
                + "ON CONFLICT(id) DO UPDATE SET agent_id='sale-test',scanner_status='READY',last_seen_at=EXCLUDED.last_seen_at,slip_print_supported=true",LocalDateTime.now(),LocalDateTime.now());
        var pdf=mock(SlipPrintService.class); var slips=mock(SlipService.class);
        var continuation=mock(SlipContinuationService.class); var scans=mock(CustomerIdScanJobService.class);
        // mock の maxLongPollMillis() は 0 を返し「在線」の窓が 1 秒になる。CI が遅いと心跳から request まで 1 秒を越えて落ちていた（11-01 #1235・#1236）。本物と同じ長さの窓を渡す。
        when(scans.maxLongPollMillis()).thenReturn(30_000L);
        when(continuation.groupOf(slip)).thenReturn(new SlipContinuationService.Group(slip,List.of(new SlipContinuationService.GroupSlip(slip,940001,1,1,BigDecimal.valueOf(110),"SAVED")),BigDecimal.valueOf(110)));
        byte[] frozen="%PDF-sale-display-status-test".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        when(pdf.renderPrintGroupPdf(slip,false,"検証",continuation)).thenReturn(new SlipPrintService.GroupPdf(List.of(slip),frozen));
        var jobs=new SlipAgentPrintJobService(jdbc,pdf,continuation,slips,scans);
        var requested=jobs.request(slip,false,UUID.randomUUID().toString(),null,"検証");
        jobs.claimPending("sale-test").orElseThrow();
        assertThat(jobs.pdf(requested.jobId(),"sale-test")).isEqualTo(frozen);
        assertThat(sessions.currentForDevice(device)).isPresent();
        jobs.result(requested.jobId(),"sale-test",true,null);
        assertThat(jobs.find(slip,requested.jobId()).status()).isEqualTo("ACCEPTED");
        assertThat(time(id,"signed_at")).isNull();
        assertThat(jdbc.queryForObject("SELECT printed_at FROM slips WHERE id=?",LocalDateTime.class,slip)).isNull();
        assertThat(sessions.currentForDevice(device)).isPresent();
        // 実際の markAsPrinted が控える列。代理の受理だけではこの記録を作らない。
        printed(slip);
        assertThat(sessions.currentForDevice(device)).isEmpty();
        assertNoPersonalFacts(id);
    }

    @Test void printedSaleIsReapedBeforeRequestAndClaimWhileNaturalExpiryIsNotPrinted() {
        UUID old=request("SALE",null); sessions.claimPending(device);
        long slip=slip("SALE"); sessions.attachSlip(old,slip); printed(slip);
        UUID next=request("SALE",null);
        assertThat(sessions.claimPending(device).orElseThrow().id()).isEqualTo(next);
        assertThat(sessions.outcomeOf(old,device)).contains("COMPLETED");
        sessions.cancel(next,"検証");
        UUID expired=request("SALE",null);
        jdbc.update("UPDATE counter_sessions SET status='EXPIRED',expires_at=? WHERE id=?",now().minusMinutes(1),expired);
        assertThat(sessions.outcomeOf(expired,device)).contains("EXPIRED");
    }

    @Test void withdrawnPrintedSaleStillYieldsToNextCustomer() {
        UUID old=request("SALE",null); sessions.claimPending(device);
        long slip=slip("SALE"); sessions.attachSlip(old,slip);
        sessions.updateDisplay(old,"{\"mode\":\"SALE\",\"items\":[],\"detailsRev\":\"r1\",\"detailsTotalYen\":110}");
        printed(slip);
        sessions.withdrawDetails(old,new com.scrapmetalrecycling.dto.CurrentActor(1L,"check","検証","OPERATOR",java.util.Set.of()));
        assertThat(sessions.currentForDevice(device)).as("見に来ただけでは閉じない").isPresent();
        UUID next=request("SALE",null);
        assertThat(sessions.claimPending(device).orElseThrow().id()).as("次のお客様を塞がない").isEqualTo(next);
        assertThat(sessions.outcomeOf(old,device)).contains("COMPLETED");
    }

    @Test void purchaseStillUsesIdentitySignatureAndCustomerConfirmation() {
        UUID id=request("PURCHASE",null);
        assertThat(sessions.claimPending(device).orElseThrow().step()).isNotEqualTo("DETAILS");
        sessions.markStep(id,device,"SIGNATURE",null);
        sessions.markStep(id,device,"DETAILS",null);
        sessions.confirm(id,device,"{\"identityConfirmed\":true}","DETAILS");
        assertThat(time(id,"profile_confirmed_at")).isNotNull();
        assertThat(time(id,"signed_at")).isNotNull();
        assertThat(time(id,"details_confirmed_at")).isNotNull();
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?",String.class,id)).isEqualTo("COMPLETED");
    }

    @Test void realJwtProtectsOperatorCreationAndAttachSkipsPurchaseMasterChain() throws Exception {
        var intake=mock(CustomerIdDocumentIntakeService.class);
        var signatures=mock(CounterSignatureService.class);
        var ledger=mock(SlipLegalLedgerService.class);
        var transcribe=mock(CounterIdAutoTranscribeService.class);
        var actors=mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenReturn(new CurrentActor(1L,"test","検証","OPERATOR",Set.of()));
        var controller=new CounterController(sessions, null,mock(CounterShiftService.class),intake,signatures,ledger,transcribe,mock(CounterDeviceService.class),mock(CounterCodeHasher.class),actors);
        MockMvc mvc=mvc(controller);
        String body=JSON.writeValueAsString(new CounterController.RequestSessionBody(device,"tab","8888",null,null,"{\"mode\":\"SALE\"}",null,"STANDARD",null,null,null,null));
        mvc.perform(post("/counter/sessions").contentType("application/json").content(body)).andExpect(status().isUnauthorized());
        mvc.perform(post("/counter/sessions").header("X-Counter-Key","device-test").contentType("application/json").content(body)).andExpect(status().isUnauthorized());
        String response=mvc.perform(post("/counter/sessions").header("Authorization",token()).contentType("application/json").content(body)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        UUID id=UUID.fromString(JSON.readTree(response).path("sessionId").asText());
        long slip=slip("SALE");
        mvc.perform(post("/counter/sessions/"+id+"/attach-slip").header("Authorization",token()).contentType("application/json").content("{\"slipId\":"+slip+"}")).andExpect(status().isOk());
        verifyNoInteractions(signatures,intake,ledger,transcribe);
        assertNoPersonalFacts(id);
    }

    @Test void deviceAuthenticationCannotInvokeSaleOcrOrInventSignature() throws Exception {
        UUID id=request("SALE",null); sessions.claimPending(device);
        var devices=mock(CounterDeviceService.class);
        when(devices.verify("device-test")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(device,"検証","PRIMARY")));
        var intake=mock(CustomerIdDocumentIntakeService.class);
        var controller=new CounterAgentController(devices,sessions,new CounterSignatureService(jdbc),intake,mock(CounterShiftService.class),mock(CounterTestScanService.class),0L);
        MockMvc mvc=mvc(controller);
        String payload="{\"sessionId\":\""+id+"\",\"imageBase64\":\"invalid\",\"mime\":\"image/jpeg\",\"side\":\"FRONT\"}";
        mvc.perform(post("/counter-agent/id-document").contentType("application/json").content(payload)).andExpect(status().isForbidden());
        mvc.perform(post("/counter-agent/id-document").header("X-Counter-Key","device-test").contentType("application/json").content(payload)).andExpect(status().isConflict());
        verifyNoInteractions(intake);
        assertNoPersonalFacts(id);
    }

    private MockMvc mvc(Object controller) {
        var auth=mock(AuthService.class); var epoch=mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT); when(epoch.currentFresh()).thenReturn(1L);
        return MockMvcBuilders.standaloneSetup(controller).addInterceptors(new JwtAuthFilter(auth,epoch,true,"",false,"",""),new RoleAuthInterceptor()).setControllerAdvice(new GlobalExceptionHandler()).build();
    }
    private String token(){return "Bearer "+JWT.generateToken(1L,"検証","OPERATOR",1L);}
    private UUID request(String mode,Long slip){return sessions.request(device,1L,"検証","tab","8888",null,slip,"{\"mode\":\""+mode+"\"}",null);}
    private long slip(String type){return jdbc.queryForObject("INSERT INTO slips(slip_no,customer_id,customer_name,status,slip_type,total_amount,tax_amount,total_net_weight,transaction_date) VALUES (?,?,'検証商事','SAVED',?,110,10,1,CURRENT_DATE) RETURNING id",Long.class,SLIP_NO.getAndIncrement(),customer,type);}
    private void printed(long slip){jdbc.update("UPDATE slips SET status='PRINTED',printed_at=? WHERE id=?",now(),slip);}
    private LocalDateTime now(){return LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));}
    private LocalDateTime time(UUID id,String column){return jdbc.queryForObject("SELECT "+column+" FROM counter_sessions WHERE id=?",LocalDateTime.class,id);}
    private void assertNoPersonalFacts(UUID id){for(String column: new String[]{"identity_confirmed_at","profile_confirmed_at","signed_at","details_confirmed_at","submitted_at","collected_at","consent_agreed_at"}) assertThat(time(id,column)).as(column).isNull();
        assertThat(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?",Long.class,id)).isNull();
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,id)).isNull();}
}
