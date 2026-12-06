package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 出納帳の行に相手の登録番号（大王 09-27）を実 DB で流す。新しい SQL（伝票ごとの最新の印刷控え）が
 * 最新の版を拾うこと、控えが無ければ顧客マスタへ回ること、番号の無い客は空のままであることを確かめる。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 出納帳の行に相手の登録番号（紙に載った番号 → 顧客マスタ）（実 DB）")
class LedgerInvoiceRegistrationIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CashManagementService cashManagementService;
    @Autowired CustomerMapper customerMapper;
    @Autowired SlipMapper slipMapper;
    @Autowired JdbcTemplate jdbc;

    private static final LocalDate TODAY = LocalDate.now();

    private SlipDTO confirmedSlip(String name, String plate, String registration) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plate);
        c.setDefaultPaymentMethod("CASH");
        c.setInvoiceRegistration(registration);
        customerMapper.insert(c);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("登録番号テスト鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("30"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(TODAY.toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(name);
        req.setPlateNo(plate);
        req.setOperatorName("登録番号テスト");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO created = slipService.create(req);
        slipService.markAsPrinted(created.getId(), "CASH");
        slipService.confirmLedgerEntry(created.getSlipNo());
        return created;
    }

    private void snapshot(long slipId, int version, String registration) {
        jdbc.update("INSERT INTO slip_print_snapshots (slip_id, snapshot_json, version) VALUES (?, ?, ?)",
                slipId, "{\"customerInvoiceRegistration\":\"" + registration + "\"}", version);
    }

    @Test
    @DisplayName("最新の印刷控えの番号が先・控えが無ければ顧客マスタ・番号の無い客は空")
    void registrationOnLedgerRows() {
        SlipDTO printed = confirmedSlip("株式会社控えあり", "7101", "T9999999999999");
        snapshot(printed.getId(), 901, "T1111111111111");
        snapshot(printed.getId(), 902, "T2222222222222");
        SlipDTO masterOnly = confirmedSlip("株式会社控えなし", "7102", "T3333333333333");
        SlipDTO person = confirmedSlip("山田太郎", "7103", null);

        List<Map<String, Object>> latest = slipMapper.findLatestPrintedRegistration(List.of(printed.getId(), masterOnly.getId()));
        assertThat(latest).filteredOn(m -> ((Number) m.get("slipId")).longValue() == printed.getId())
                .singleElement().satisfies(m -> assertThat(m.get("registration")).isEqualTo("T2222222222222"));

        List<CashLedgerEntry> rows = cashManagementService.getLedgerEntries(TODAY);
        assertThat(reg(rows, printed)).as("最新の控え（版 902）").isEqualTo("T2222222222222");
        assertThat(reg(rows, masterOnly)).as("控えが無ければ顧客マスタ").isEqualTo("T3333333333333");
        assertThat(reg(rows, person)).as("番号の無い客は空").isNull();
    }

    @Test
    @DisplayName("🔴 控えが無く主档が VERIFIED_NOT_FOUND（国税庁に登録なし）→ 空（大王 2026-10-23「不印假号」）")
    void verifiedNotFoundMasterIsBlank() {
        SlipDTO notFound = confirmedSlip("株式会社無登録", "7104", "T2020001162686");
        jdbc.update("UPDATE customers SET invoice_registration_status = 'VERIFIED_NOT_FOUND',"
                + " invoice_registration_verified_at = now(), invoice_registration_verification_source = 'NTA_API' WHERE id = ?",
                notFound.getCustomerId());
        SlipDTO unverified = confirmedSlip("株式会社未確認", "7105", "T4444444444444");

        List<CashLedgerEntry> rows = cashManagementService.getLedgerEntries(TODAY);
        assertThat(reg(rows, notFound)).isNull();
        assertThat(reg(rows, unverified)).as("UNVERIFIED は従来どおり").isEqualTo("T4444444444444");
    }

    @Test
    @DisplayName("🔴 控えの本文（署名 PNG 入り）を Java へ運ばない —— 番号だけ返す（2026-10-25 月表示 OOM）")
    void returnsOnlyRegistrationNotSnapshotBody() {
        SlipDTO signed = confirmedSlip("株式会社署名あり", "7106", null);
        String png = "A".repeat(200_000);
        jdbc.update("INSERT INTO slip_print_snapshots (slip_id, snapshot_json, version) VALUES (?, ?, ?)",
                // 並びは本物の控えと同じ（SlipPrintDTO の宣言順で番号が先・署名 PNG は後ろ）。番号は本文の頭だけを探す
                // （SnapshotRegistrationSql・2026-10-30）—— 署名の後ろに番号を置いた作り物の控えは本番に 1 枚も無い（2,259 枚の最大位置 174 字目）
                signed.getId(), "{\"slipNo\":7106,\"customerInvoiceRegistration\" : \"T5555555555555\",\"signaturePng\":\"" + png + "\",\"items\":[]}", 1);
        SlipDTO broken = confirmedSlip("株式会社壊れ控え", "7107", "T6666666666666");
        jdbc.update("INSERT INTO slip_print_snapshots (slip_id, snapshot_json, version) VALUES (?, ?, ?)",
                broken.getId(), "{not json", 1);

        List<Map<String, Object>> latest = slipMapper.findLatestPrintedRegistration(List.of(signed.getId(), broken.getId()));
        assertThat(latest).allSatisfy(m -> {
            assertThat(m.keySet()).as("本文の列を返さない").isSubsetOf("slipId", "registration");
        });
        assertThat(latest).filteredOn(m -> ((Number) m.get("slipId")).longValue() == signed.getId())
                .singleElement().satisfies(m -> assertThat(m.get("registration")).isEqualTo("T5555555555555"));

        List<CashLedgerEntry> rows = cashManagementService.getLedgerEntries(TODAY);
        assertThat(reg(rows, signed)).isEqualTo("T5555555555555");
        assertThat(reg(rows, broken)).as("壊れた控えは顧客マスタへ").isEqualTo("T6666666666666");
    }

    private static String reg(List<CashLedgerEntry> rows, SlipDTO slip) {
        return rows.stream().filter(r -> slip.getId().equals(r.getSlipId())).findFirst().orElseThrow().getInvoiceRegistration();
    }
}
