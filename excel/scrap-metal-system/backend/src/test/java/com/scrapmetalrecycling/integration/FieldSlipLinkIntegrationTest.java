package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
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
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 外場の標签から保存した 1 枚目の伝票は来場と結ばれる（V182〔仮番〕・裁定 145〔仮番〕・実 PostgreSQL）。
 * 交易履歴で作廃したら来場も終わらせるための手がかり。🔴 結べなくても保存は止めない（取引を abort させない）ことを実 DB で確かめる。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=field-slip-link-test-only-secret-do-not-use-0000",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
        "app.id-document.scan-jobs.sweep.enabled=false",
        "app.id-document.ocr.enabled=false",
})
@DisplayName("統合: 外場の来場 ↔ 1 枚目の伝票（作廃で来場を終える手がかり）")
class FieldSlipLinkIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("field_slip_link")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    /** 来場 1 件（班次・端末の外部キーはこの検証の関心外なので、挿入の間だけ外す。postgres は superuser） */
    private UUID seedWork(long callNumber) {
        UUID work = UUID.randomUUID();
        jdbc.execute("ALTER TABLE shared_works DISABLE TRIGGER ALL");
        try {
            jdbc.update("INSERT INTO shared_works(id,scope_shift_id,call_date,call_number,epoch,seq,lifecycle,metadata_json_text,events_retained_from_seq,"
                    + "created_actor_kind,created_actor_id_text,created_device_key,created_request_id,created_at_ms,updated_at_ms) "
                    + "VALUES (?,?,DATE '2026-10-27',?,1,1,'open','{}',0,'FIELD_TERMINAL','t','d','r',1,1)", work, UUID.randomUUID(), callNumber);
        } finally {
            jdbc.execute("ALTER TABLE shared_works ENABLE TRIGGER ALL");
        }
        return work;
    }

    private List<Long> linkedSlips(UUID work) {
        return jdbc.queryForList("SELECT slip_id FROM shared_work_slip_links WHERE work_id=?", Long.class, work);
    }

    @Test
    @DisplayName("1 枚目は結ぶ・続き伝票と同じ来場の 2 枚目は結ばない")
    void firstSlipIsLinkedAndContinuationsAreNot() {
        UUID work = seedWork(1);
        SlipDTO first = slipService.create(request("9401", work.toString(), null));
        assertThat(linkedSlips(work)).containsExactly(first.getId());

        SlipDTO second = slipService.create(request("9401", work.toString(), null));   // 同じ来場をもう一度（二重保存など）
        SlipDTO continuation = slipService.create(request("9401", work.toString(), first.getId()));
        assertThat(second.getId()).isNotNull();
        assertThat(continuation.getContinuationOfSlipId()).isEqualTo(first.getId());
        assertThat(linkedSlips(work)).as("1 枚目だけ").containsExactly(first.getId());
    }

    @Test
    @DisplayName("無い来場・形の合わない id・外場と無関係の伝票は結ばず、保存は普通に通る")
    void unknownOrMalformedWorkNeverBlocksTheSave() {
        SlipDTO missing = slipService.create(request("9402", UUID.randomUUID().toString(), null));
        SlipDTO malformed = slipService.create(request("9403", "not-a-uuid", null));
        SlipDTO plain = slipService.create(request("9404", null, null));
        assertThat(List.of(missing.getId(), malformed.getId(), plain.getId())).doesNotContainNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE id IN (?,?,?)", Integer.class,
                missing.getId(), malformed.getId(), plain.getId())).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_slip_links WHERE slip_id IN (?,?,?)", Integer.class,
                missing.getId(), malformed.getId(), plain.getId())).isZero();
    }

    private CreateSlipRequest request(String plateNo, String fieldWorkId, Long continuationOf) {
        Customer customer = customerMapper.selectList(null).stream().filter(c -> plateNo.equals(c.getPlateNo())).findFirst().orElseGet(() -> {
            Customer c = new Customer();
            c.setName("外場結び検証" + plateNo);
            c.setPlateNo(plateNo);
            customerMapper.insert(c);
            return c;
        });
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("外場結び検証の品");
        item.setGrossWeight(new BigDecimal("10.0"));
        item.setUnitPrice(new BigDecimal("100"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(customer.getId());
        req.setCustomerName(customer.getName());
        req.setPlateNo(customer.getPlateNo());
        req.setOperatorName("外場結び検証操作員");
        req.setSlipType("SALE");
        req.setPaymentMethod("CASH");
        req.setSkipNotification(true);
        req.setFieldWorkId(fieldWorkId);
        req.setContinuationOfSlipId(continuationOf);
        req.setItems(new java.util.ArrayList<>(List.of(item)));
        return req;
    }
}
