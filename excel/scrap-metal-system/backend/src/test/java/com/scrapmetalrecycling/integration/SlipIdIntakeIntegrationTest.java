package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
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
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.hamcrest.Matchers.is;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 伝票が凍結した証件（表）の写しの預かり id（大王 2026-09-27 草稿 push-details ④）。開単頁の顧客名の格の小図は
 * 受付ではなく伝票から引く —— 受付が終わっても・取引履歴から開き直しても同じ写しが出る。実 DB。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=slip-id-intake-integration-test-only-secret",
})
@AutoConfigureMockMvc
@DisplayName("統合: 伝票の証明書の写し（小図の預かり id）")
class SlipIdIntakeIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("slip_id_intake").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired MockMvc mvc;
    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger PLATE = new AtomicInteger(7200);

    private SlipDTO slip(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(String.valueOf(PLATE.incrementAndGet()));
        customerMapper.insert(c);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("銅くず");
        item.setGrossWeight(new BigDecimal("10.0"));
        item.setUnitPrice(new BigDecimal("1000"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("小図検証");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return slipService.create(req);
    }

    private long intake() {
        byte[] png = new byte[]{(byte) 0x89, 'P', 'N', 'G'};
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, doc_type, doc_no, mime, byte_size, "
                        + " sha256, image_bytes, source, ocr_status, created_at) "
                        + "VALUES ('7200', 'FRONT', '運転免許証', '123456789012', 'image/png', ?, ?, ?, 'COUNTER', 'DONE', now()) RETURNING id",
                Long.class, png.length, "sha-" + UUID.randomUUID(), png);
    }

    @Test
    @DisplayName("法定台帳に凍結した写しがあればその預かり id・無ければ 204（証明書なし・Excel 由来）")
    void returnsFrozenFrontIntake() throws Exception {
        SlipDTO with = slip("架空 写しあり");
        long intakeId = intake();
        int updated = jdbc.update("UPDATE slip_legal_ledger SET id_front_intake_id = ? WHERE slip_id = ?", intakeId, with.getId());
        org.assertj.core.api.Assertions.assertThat(updated).as("伝票を作れば台帳の行がある").isEqualTo(1);
        mvc.perform(get("/slips/" + with.getId() + "/id-intake").requestAttr("role", "OPERATOR"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.intakeId", is((int) intakeId)));

        SlipDTO without = slip("架空 写しなし");
        mvc.perform(get("/slips/" + without.getId() + "/id-intake").requestAttr("role", "OPERATOR")).andExpect(status().isNoContent());
        mvc.perform(get("/slips/999999/id-intake").requestAttr("role", "ADMIN")).andExpect(status().isNoContent());
        // 画像と同じ役割（ADMIN・OPERATOR）だけ
        mvc.perform(get("/slips/" + with.getId() + "/id-intake")).andExpect(status().isForbidden());
    }
}
