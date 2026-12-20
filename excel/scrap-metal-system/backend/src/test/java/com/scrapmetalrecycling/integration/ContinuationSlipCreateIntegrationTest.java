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
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 続き伝票を {@code POST /slips}（{@code continuationOfSlipId}）で作る（V124・BOARD #34）。
 *
 * <p>🔴 続きの元の検証は<b>採番の前</b>（B3: 検証で落ちた保存が伝票番号を消費すると永久欠番になる）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=continuation-slip-test-only-secret-do-not-use",
})
@DisplayName("統合: 続き伝票を作る（実 DB）")
class ContinuationSlipCreateIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("continuation_create")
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

    private static final AtomicInteger PLATE = new AtomicInteger(3000);

    private Customer customer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(String.valueOf(PLATE.incrementAndGet()));
        customerMapper.insert(c);
        return c;
    }

    private CreateSlipRequest request(Customer c, Long continuationOf) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("銅くず");
        item.setGrossWeight(new BigDecimal("10.0"));
        item.setUnitPrice(new BigDecimal("1000"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("続き検証操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        req.setContinuationOfSlipId(continuationOf);
        return req;
    }

    @Test
    @DisplayName("続きの伝票は 1 枚目の id を焼き付けて返す／1 枚目自身は NULL")
    void continuationStoresTheFirstSlip() {
        Customer c = customer("架空 続き一郎");
        SlipDTO first = slipService.create(request(c, null));
        SlipDTO second = slipService.create(request(c, first.getId()));
        SlipDTO third = slipService.create(request(c, second.getId()));

        assertThat(first.getContinuationOfSlipId()).isNull();
        assertThat(second.getContinuationOfSlipId()).isEqualTo(first.getId());
        assertThat(third.getContinuationOfSlipId()).as("2 枚目を指されても 1 枚目へ寄せる").isEqualTo(first.getId());
        assertThat(jdbc.queryForObject("SELECT continuation_of_slip_id FROM slips WHERE id = ?", Long.class,
                third.getId())).isEqualTo(first.getId());
        assertThat(slipService.getById(second.getId()).getContinuationOfSlipId()).isEqualTo(first.getId());
    }

    @Test
    @DisplayName("🔴 別の客の続きは作らない —— しかも伝票番号を消費しない（B3）")
    void refusedContinuationDoesNotConsumeASlipNumber() {
        Customer a = customer("架空 続き二郎");
        Customer b = customer("架空 別人三郎");
        SlipDTO first = slipService.create(request(a, null));

        assertThatThrownBy(() -> slipService.create(request(b, first.getId())))
                .isInstanceOf(IllegalArgumentException.class);

        SlipDTO next = slipService.create(request(a, null));
        assertThat(next.getSlipNo()).as("断った保存は番号を使っていない").isEqualTo(first.getSlipNo() + 1);
    }

    @Test
    @DisplayName("紙の「n/N」「続き No.」: 束の何枚目かを後端が数える・作廃した枚は数えない")
    void printDataCarriesTheSheetNumbers() {
        Customer c = customer("架空 続き四郎");
        SlipDTO first = slipService.create(request(c, null));
        SlipDTO second = slipService.create(request(c, first.getId()));
        SlipDTO lone = slipService.create(request(c, null));

        var p1 = slipService.getPrintData(first.getId());
        var p2 = slipService.getPrintData(second.getId());
        assertThat(p1.getSheetNo()).isEqualTo(1);
        assertThat(p1.getSheetCount()).isEqualTo(2);
        assertThat(p1.getContinuationOfSlipNo()).isNull();
        assertThat(p2.getSheetNo()).isEqualTo(2);
        assertThat(p2.getSheetCount()).isEqualTo(2);
        assertThat(p2.getContinuationOfSlipNo()).isEqualTo(first.getSlipNo());
        assertThat(slipService.getPrintData(lone.getId()).getSheetCount()).as("1 枚だけは何も足さない").isNull();

        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", second.getId());
        assertThat(slipService.getPrintData(first.getId()).getSheetCount()).as("続きを作廃したら 1 枚に戻る").isNull();
    }

    @Test
    @DisplayName("紙の「N 枚合計」は最後の 1 枚だけ・「担当」は法人の便だけ（受付の申告から）")
    void printDataCarriesGroupTotalOnTheLastSheetAndContactOnlyForCorporate() {
        Customer corp = customer("株式会社架空続き");
        SlipDTO first = slipService.create(request(corp, null));
        SlipDTO second = slipService.create(request(corp, first.getId()));
        UUID s = reception("{\"declared\":{\"contact\":{\"name\":\"架空 担当花子\"}}}");
        link(s, first.getId(), 1);
        link(s, second.getId(), 2);

        var p1 = slipService.getPrintData(first.getId());
        var p2 = slipService.getPrintData(second.getId());
        assertThat(p1.getGroupTotalAmount()).as("最後でない枚").isNull();
        assertThat(p2.getGroupTotalAmount()).isEqualByComparingTo(first.getTotalAmount().add(second.getTotalAmount()));
        assertThat(p1.getContactName()).isEqualTo("架空 担当花子");
        assertThat(p2.getContactName()).isEqualTo("架空 担当花子");

        Customer person = customer("架空 続き五郎");
        SlipDTO personal = slipService.create(request(person, null));
        UUID s2 = reception("{\"declared\":{\"contact\":{\"name\":\"本人の名前\"}}}");
        link(s2, personal.getId(), 1);
        assertThat(slipService.getPrintData(personal.getId()).getContactName()).as("個人の便には刷らない").isNull();
    }

    private UUID reception(String submittedJson) {
        UUID device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', now(), '架空 管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        UUID id = UUID.randomUUID();
        java.time.LocalDateTime now = java.time.LocalDateTime.now();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, plate_no, step, status, "
                        + " submitted_json, submitted_at, collected_at, created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', '8888', 'DONE', 'COMPLETED', ?, ?, ?, ?, ?, ?)",
                id, device, submittedJson, now, now, now, now, now.plusMinutes(10));
        return id;
    }

    private CreateSlipRequest priced(Customer c, Long continuationOf, String unitPrice, String payment) {
        CreateSlipRequest req = request(c, continuationOf);
        req.getItems().get(0).setUnitPrice(new BigDecimal(unitPrice));
        req.setPaymentMethod(payment);
        return req;
    }

    @Test
    @DisplayName("本票の印紙注記の旗（裁定〔仮番・印紙注記〕）: 現金の仕入で束合計 5 万以上だけ・束のどの枚にも")
    void stampNoticeFlagFollowsCashAndBundleTotal() {
        Customer c = customer("架空 印紙六郎");
        // 10kg × 3,000 = 30,000 円／枚
        SlipDTO lone = slipService.create(priced(c, null, "3000", "CASH"));
        assertThat(slipService.getPrintData(lone.getId()).getStampNoticeOnCustomerCopy())
                .as("1 枚 3 万は対象外").isNull();

        SlipDTO first = slipService.create(priced(c, null, "3000", "CASH"));
        SlipDTO second = slipService.create(priced(c, first.getId(), "3000", "CASH"));
        assertThat(slipService.getPrintData(first.getId()).getStampNoticeOnCustomerCopy())
                .as("束 6 万の 1 枚目").isTrue();
        assertThat(slipService.getPrintData(second.getId()).getStampNoticeOnCustomerCopy())
                .as("束 6 万の 2 枚目").isTrue();

        SlipDTO big = slipService.create(priced(c, null, "6000", "CASH"));
        assertThat(slipService.getPrintData(big.getId()).getStampNoticeOnCustomerCopy()).isTrue();

        SlipDTO transfer = slipService.create(priced(c, null, "6000", "TRANSFER"));
        assertThat(slipService.getPrintData(transfer.getId()).getStampNoticeOnCustomerCopy())
                .as("現金でなければ印紙代は差し引かない＝刷らない").isNull();

        CreateSlipRequest sale = priced(c, null, "6000", "CASH");
        sale.setSlipType("SALE");
        SlipDTO saleSlip = slipService.create(sale);
        assertThat(slipService.getPrintData(saleSlip.getId()).getStampNoticeOnCustomerCopy())
                .as("販売は刷らない").isNull();
    }

    private void link(UUID session, long slipId, int seq) {
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) VALUES (?, ?, ?, now())",
                session, slipId, seq);
    }
}
