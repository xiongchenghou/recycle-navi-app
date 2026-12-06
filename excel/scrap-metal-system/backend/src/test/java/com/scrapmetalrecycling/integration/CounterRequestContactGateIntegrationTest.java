package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import org.junit.jupiter.api.BeforeEach;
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
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Q-21（大王 2026-10-07）: PC が候補行で選んだ司機（display.contact）を受付に載せるとき、
 * その司機がその会社のものか・サーバ専用の印を PC が偽造できないか、を実際の DB で確かめる。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"app.auth.jwt-secret=contact-gate-test-secret-only-20261007", "app.auth.enabled=true",
    "app.counter.code-pepper=contact-gate-synthetic-pepper", "app.id-document.ocr.enabled=false",
    "app.sync-health.vba-enabled=false", "app.public-price.scheduler.enabled=false", "app.product-feed.scheduler.enabled=false",
    "app.excel-emergency.scheduler.enabled=false", "app.id-document.scan-jobs.sweep.enabled=false"})
class CounterRequestContactGateIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword);
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterDeviceService devices;
    @Autowired CounterSessionService sessions;
    @Autowired ObjectMapper json;

    UUID device; long companyA; long companyB; long driverOfA; long driverOfB;

    @BeforeEach void setUp() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        UUID shift = UUID.randomUUID();
        jdbc.update("UPDATE counter_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by='検証' WHERE closed_at IS NULL");
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,CURRENT_TIMESTAMP)", shift);
        device = devices.issue("司機選択試験", "PRIMARY", "合成担当").device().id();
        jdbc.update("UPDATE counter_devices SET last_seen_at=CURRENT_TIMESTAMP,shift_id=? WHERE id=?", shift, device);
        companyA = jdbc.queryForObject("INSERT INTO customers(name,address,plate_no,customer_kind) VALUES ('合成A社','所在地','1111','CORPORATE') RETURNING id", Long.class);
        companyB = jdbc.queryForObject("INSERT INTO customers(name,address,plate_no,customer_kind) VALUES ('合成B社','所在地','2222','CORPORATE') RETURNING id", Long.class);
        driverOfA = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,created_at,updated_at) VALUES (?,'A社の司機',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id", Long.class, companyA);
        driverOfB = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,created_at,updated_at) VALUES (?,'B社の司機',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id", Long.class, companyB);
    }

    private String display(long contactId, String extra) {
        return "{\"partyKind\":\"CORPORATE\",\"company\":{\"name\":\"合成A社\"},\"contact\":{\"id\":" + contactId
            + ",\"name\":\"x\"}" + extra + "}";
    }
    private String displayJsonOf(UUID id) {
        return jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, id);
    }

    @Test void theChosenDriverOfTheSameCompanyReallyReachesTheSession() throws Exception {
        UUID id = sessions.request(device, 1L, "合成担当", "tab-a", "1111", companyA, null, display(driverOfA, ""), null);
        var contact = json.readTree(displayJsonOf(id)).path("contact");
        assertThat(contact.path("id").asLong()).isEqualTo(driverOfA);
    }

    @Test void aDriverOfAnotherCompanyIsRefused() {
        assertThatThrownBy(() -> sessions.request(device, 1L, "合成担当", "tab-b", "1111", companyA, null, display(driverOfB, ""), null))
            .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("このお客様のもの");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_sessions", Integer.class)).isZero();
    }

    @Test void aMissingOrNonExistentDriverIsRefused() {
        assertThatThrownBy(() -> sessions.request(device, 1L, "合成担当", "tab-c", "1111", companyA, null, display(999999, ""), null))
            .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.request(device, 1L, "合成担当", "tab-d", "1111", null, null, display(driverOfA, ""), null))
            .isInstanceOf(IllegalArgumentException.class);
    }

    @Test void theServerOwnedDirectSignMarkCannotBeForgedByThePc() throws Exception {
        UUID id = sessions.request(device, 1L, "合成担当", "tab-e", "1111", companyA, null,
            display(driverOfA, ",\"driverDirectSign\":1"), null);
        assertThat(json.readTree(displayJsonOf(id)).has("driverDirectSign")).isFalse();
    }

    /** サーバが書いた印（ここでは直接書いて模す）。PC の明細送信（updateDisplay）が上書き・削除できない */
    private UUID sessionWithServerStamp() throws Exception {
        UUID id = sessions.request(device, 1L, "合成担当", "tab-g", "1111", companyA, null, display(driverOfA, ""), null);
        var display = (com.fasterxml.jackson.databind.node.ObjectNode) json.readTree(displayJsonOf(id));
        display.put("driverDirectSign", 1);
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?", display.toString(), id);
        return id;
    }

    @Test void thePcCannotOverwriteTheServerStampThroughADetailsPush() throws Exception {
        UUID id = sessionWithServerStamp();
        sessions.updateDisplay(id, display(driverOfA, ",\"driverDirectSign\":{\"forged\":true}"));
        assertThat(json.readTree(displayJsonOf(id)).path("driverDirectSign").asInt()).isEqualTo(1);
    }

    @Test void thePcCannotEraseTheServerStampByOmittingItInADetailsPush() throws Exception {
        UUID id = sessionWithServerStamp();
        sessions.updateDisplay(id, display(driverOfA, ""));
        assertThat(json.readTree(displayJsonOf(id)).path("driverDirectSign").asInt()).isEqualTo(1);
    }

    /** Q-14（2026-10-07 大王）: 新客（顧客なし）の車牌詳細が、受付の作成と明細送信のあとも OCR 側へ残る */
    @Test void newCustomerPlateDetailsSurviveRequestAndDetailsPush() throws Exception {
        String plate = "\"plateNo\":\"0247\",\"plateRegion\":\"相模\",\"plateClass\":\"480\",\"plateKana\":\"た\"";
        UUID id = sessions.request(device, 1L, "合成担当", "tab-n", "0247", null, null, "{\"mode\":\"PURCHASE\"," + plate + "}", null);
        var created = json.readTree(displayJsonOf(id));
        assertThat(created.path("plateRegion").asText()).isEqualTo("相模");
        assertThat(created.path("plateClass").asText()).isEqualTo("480");
        assertThat(created.path("plateKana").asText()).isEqualTo("た");
        // PC の明細送信（updateDisplay は列ごと上書き）。車牌詳細を載せて送れば残る
        sessions.updateDisplay(id, "{\"mode\":\"PURCHASE\"," + plate + ",\"items\":[{\"productName\":\"鉄\",\"amount\":1000}]}");
        var pushed = json.readTree(displayJsonOf(id));
        assertThat(pushed.path("plateRegion").asText()).isEqualTo("相模");
        assertThat(pushed.path("plateClass").asText()).isEqualTo("480");
        assertThat(pushed.path("plateKana").asText()).isEqualTo("た");
        // OCR が読み取って確認へ進む段（attachIntake → PROFILE）を通っても、OCR 端末が受け取る表示に残る
        sessions.claimPending(device);
        String ocr = "{\"name\":\"合成 新客\",\"address\":\"新客住所\",\"birthDate\":\"1990-01-02\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\",\"isReadable\":true}";
        long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,doc_no,doc_type,created_at) VALUES ('FRONT','image/png',1,?,?,'COUNTER','DONE',?::jsonb,'123456789012','DRIVERS_LICENSE',CURRENT_TIMESTAMP) RETURNING id", Long.class, "0".repeat(64), new byte[]{1}, ocr);
        sessions.attachIntake(id, device, intake);
        sessions.markStep(id, device, "PROFILE", null);
        var shown = json.readTree(sessions.currentForDevice(device).orElseThrow().displayJson());
        assertThat(shown.path("plateRegion").asText()).isEqualTo("相模");
        assertThat(shown.path("plateClass").asText()).isEqualTo("480");
        assertThat(shown.path("plateKana").asText()).isEqualTo("た");
    }

    @Test void withoutAContactNothingChanges() {
        UUID id = sessions.request(device, 1L, "合成担当", "tab-f", "1111", companyA, null,
            "{\"partyKind\":\"CORPORATE\",\"company\":{\"name\":\"合成A社\"}}", null);
        assertThat(id).isNotNull();
    }
}
