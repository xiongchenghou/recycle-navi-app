package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterTransactionProfileService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 🔴 本番 JW-101176（2026-10-13）: 販売で客が iPad に署名したのに、紙にも伝票にも出なかった。
 * 販売の署名は {@code counter_detail_confirmations} にだけ在り、印刷は {@code counter_signatures} しか見ていなかった。
 *
 * <p>直した後: 印刷は販売の確認署名も読む（合計が一致し、古くなっていないときだけ）。署名の前に刷った伝票は、
 * 刷り直しで署名だけ足した版が出来る（後から付いた署名と同じ道）。本人確認書には載せない。実 DB。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=sale-confirmation-signature-test-only-secret",
})
@AutoConfigureMockMvc
@DisplayName("統合: 販売の確認署名を伝票の「ごサイン」へ（実 DB）")
class SaleConfirmationSignatureOnSlipIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("sale_confirmation_signature").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final byte[] SIGN = {(byte) 0x89, 'P', 'N', 'G', 1, 2, 3};

    @Autowired MockMvc mvc;
    @Autowired SlipService slipService;
    @Autowired CounterSignatureService counterSignatures;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired SlipLegalLedgerService ledger;

    private static final AtomicInteger PLATE = new AtomicInteger(7300);

    private SlipDTO saleSlip(String name) {
        return slip(name, "SALE");
    }

    private SlipDTO slip(String name, String type) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(String.valueOf(PLATE.incrementAndGet()));
        customerMapper.insert(c);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("鉄くず");
        item.setGrossWeight(new BigDecimal("100.0"));
        item.setUnitPrice(new BigDecimal("45"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("販売署名検証");
        req.setSlipType(type);
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return slipService.create(req);
    }

    private long total(long slipId) {
        return jdbc.queryForObject("SELECT total_amount FROM slips WHERE id = ?", Long.class, slipId);
    }

    /** 販売の受付・伝票への結び付け・客の確認署名（本番 101176 と同じ形: 閉じられた後・counter_signatures は無し） */
    private UUID confirmedSale(long slipId, long confirmedTotal, boolean invalidated) {
        UUID session = UUID.randomUUID();
        UUID device = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成受付','PRIMARY',?,?,?,'ACTIVE',?,'合成管理者')", device,
                "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,slip_id,created_at,updated_at,expires_at,cancel_reason) "
                        + "VALUES (?,?,1,'合成操作員',?,'380','DONE','EXPIRED','{\"slipType\":\"SALE\"}',?,?,?,?,'PC_CLOSED')",
                session, device, "tab-" + session, slipId, now, now, now);
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,?)", session, slipId, now);
        jdbc.update("INSERT INTO counter_detail_confirmations(id,session_id,device_id,kind,confirmed_at,confirmed_rev,confirmed_total,"
                        + "signature_png,signature_sha256,signature_width,signature_height,signature_points,signature_strokes,"
                        + "closed_at,closed_by,closed_reason,invalidated_at) VALUES (?,?,?,'SALE',?,'rev1',?,?,'x',700,240,168,6,?,'rika','PC_CLOSED',?)",
                UUID.randomUUID(), session, device, now, confirmedTotal, SIGN, now, invalidated ? now : null);
        return session;
    }

    private void print(long id, boolean reprint) throws Exception {
        mvc.perform(get("/slips/" + id + "/print-pdf").param("reprint", String.valueOf(reprint))).andExpect(status().isOk());
    }

    private int snapshots(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM slip_print_snapshots WHERE slip_id = ?", Integer.class, id);
    }

    private boolean latestHasSignature(long id) {
        String json = jdbc.queryForObject(
                "SELECT snapshot_json FROM slip_print_snapshots WHERE slip_id = ? ORDER BY version DESC LIMIT 1", String.class, id);
        return json != null && json.matches("(?s).*\"signaturePng\"\\s*:\\s*\"[^\"]+\".*");
    }

    private String ledgerReasonAfterForcedPrint(long slipId) {
        jdbc.update("UPDATE slips SET transaction_profile_choice = ? WHERE id = ?", "{\"generatedBy\":\"FORCED_PRINT\"}", slipId);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        return jdbc.queryForObject("SELECT check_reason_text FROM slip_legal_ledger WHERE slip_id = ?", String.class, slipId);
    }

    @Test
    @DisplayName("🔴 紙に署名が載らない販売（確認の合計が違う）を、台帳へ「署名あり」と書かない")
    void ledgerSaysSignedOnlyWhenThePaperCarriesTheSignature() {
        long matched = saleSlip("台帳の署名 一致").getId();
        confirmedSale(matched, total(matched), false);
        assertThat(ledgerReasonAfterForcedPrint(matched)).contains(CounterTransactionProfileService.FORCED_PRINT_SIGNED_LEDGER_NOTE);

        long differs = saleSlip("台帳の署名 不一致").getId();
        confirmedSale(differs, total(differs) + 1, false);
        assertThat(counterSignatures.signatureForSlip(differs)).isEmpty();
        assertThat(ledgerReasonAfterForcedPrint(differs))
                .contains(CounterTransactionProfileService.FORCED_PRINT_LEDGER_NOTE)
                .doesNotContain(CounterTransactionProfileService.FORCED_PRINT_SIGNED_LEDGER_NOTE);
    }

    @Test
    @DisplayName("🔴 101176 の形: 署名より前に刷った販売伝票 → 刷り直すと署名だけ足した版・監査に署名追加")
    void reprintAddsTheSaleConfirmationSignature() throws Exception {
        SlipDTO s = saleSlip("架空 販売署名");
        print(s.getId(), false);
        assertThat(latestHasSignature(s.getId())).isFalse();

        confirmedSale(s.getId(), total(s.getId()), false);
        assertThat(counterSignatures.signatureForSlip(s.getId())).as("印刷が読む署名").contains(SIGN);

        print(s.getId(), true);
        assertThat(snapshots(s.getId())).isEqualTo(2);
        assertThat(latestHasSignature(s.getId())).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id = ? AND action = 'SIGNATURE_ADDED'",
                Integer.class, s.getId())).isEqualTo(1);
    }

    @Test
    @DisplayName("客が見た合計と伝票の合計が違う・確認が古くなっている → 署名を刷らない")
    void mismatchedOrInvalidatedConfirmationIsNotPrinted() {
        SlipDTO changed = saleSlip("架空 金額違い");
        confirmedSale(changed.getId(), total(changed.getId()) + 1000, false);
        assertThat(counterSignatures.signatureForSlip(changed.getId())).isEmpty();

        SlipDTO stale = saleSlip("架空 古い確認");
        confirmedSale(stale.getId(), total(stale.getId()), true);
        assertThat(counterSignatures.signatureForSlip(stale.getId())).isEmpty();
    }

    @Test
    @DisplayName("A P3: 販売の受付に結ばれた買取伝票へは刷らない・作廃の伝票は合計に入れない")
    void onlySaleSlipsAndVoidExcluded() {
        SlipDTO purchase = slip("架空 買取", "PURCHASE");
        confirmedSale(purchase.getId(), total(purchase.getId()), false);
        assertThat(counterSignatures.signatureForSlip(purchase.getId())).as("買取伝票").isEmpty();

        SlipDTO sale = saleSlip("架空 続き");
        UUID session = confirmedSale(sale.getId(), total(sale.getId()), false);
        SlipDTO voided = saleSlip("架空 作廃");
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,2,?)",
                session, voided.getId(), LocalDateTime.now(JST));
        assertThat(counterSignatures.signatureForSlip(sale.getId())).as("作廃前は合計が合わない").isEmpty();
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided.getId());
        assertThat(counterSignatures.signatureForSlip(sale.getId())).as("作廃は合計に入れない").contains(SIGN);
    }

    @Test
    @DisplayName("本人確認書の署名（signatureRowForSlip）には販売の確認署名を載せない")
    void identityDocumentDoesNotUseTheSaleConfirmation() {
        SlipDTO s = saleSlip("架空 本人確認書");
        confirmedSale(s.getId(), total(s.getId()), false);
        assertThat(counterSignatures.signatureForSlip(s.getId())).isPresent();
        assertThat(CounterSignatureService.signatureRowForSlip(jdbc, s.getId())).isEmpty();
    }
}
