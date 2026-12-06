package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerDormancyService;
import com.scrapmetalrecycling.service.CustomerService;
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
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/** 老客の「休眠」（V149）を実 DB で固定する: 既定の一覧／検索から外れる・車号の完全一致では見える・また来たら起きる・一括の休眠と戻し */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 顧客の休眠（実 DB）")
class CustomerDormancyIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired CustomerService customerService;
    @Autowired CustomerDormancyService dormancy;
    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);

    private static String uniq() { return UUID.randomUUID().toString().replace("-", "").substring(0, 8); }

    private Customer customer(String name, String plateNo) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plateNo);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private void makeDormant(Customer c) {
        jdbc.update("UPDATE customers SET dormant_at = ? WHERE id = ?", LocalDateTime.now(), c.getId());
    }

    private Object dormantAt(Customer c) {
        return jdbc.queryForObject("SELECT dormant_at FROM customers WHERE id = ?", Object.class, c.getId());
    }

    private int events(Customer c, String type) {
        Integer n = jdbc.queryForObject("SELECT count(*) FROM customer_events WHERE customer_id = ? AND event_type = ?", Integer.class, c.getId(), type);
        return n == null ? 0 : n;
    }

    private CreateSlipRequest slipRequest(Long customerId, String name, String plateNo, Integer slipNo, String date) {
        CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                .productName("休眠テスト鉄").grossWeight(BigDecimal.TEN).emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO)
                .weightDeduction(BigDecimal.ZERO).unitPrice(BigDecimal.ONE).build();
        return CreateSlipRequest.builder().slipNo(slipNo).customerId(customerId).customerName(name).plateNo(plateNo)
                .transactionDate(date).operatorName("休眠テスト").slipType("PURCHASE").paymentMethod("CASH")
                .skipNotification(true).items(List.of(item)).build();
    }

    @Test
    @DisplayName("休眠档は録入ページの候補（車号の完全一致・車号検索・前方一致・名前検索・高級検索）にも出ない。休眠一覧には出る")
    void dormantCustomerIsHiddenFromDefaultListsButFoundByExactPlate() {
        String u = uniq();
        Customer c = customer("休眠一郎" + u, "8201");
        Customer awake = customer("休眠二郎" + u, "8202");
        makeDormant(c);

        assertThat(customerService.searchByNamePaged("休眠一郎" + u, 0, 10)).isEmpty();
        assertThat(customerService.countByName("休眠一郎" + u)).isZero();
        assertThat(customerService.searchByNamePaged("休眠二郎" + u, 0, 10)).extracting(CustomerDTO::getId).contains(awake.getId());
        assertThat(customerService.searchByPlateNoPrefix("820")).extracting(CustomerDTO::getId).contains(awake.getId()).doesNotContain(c.getId());
        assertThat(customerService.advancedSearch("8201", null, null, null, null)).isEmpty();

        // 車号の完全一致・車号検索（候補の 3 種：車号／車牌詳細／名前）でも休眠は出ない
        assertThat(customerService.findByExactPlateNo("8201")).as("完全一致でも出ない").extracting(CustomerDTO::getId).doesNotContain(c.getId());
        assertThat(customerService.searchByPlateNo("8201")).extracting(CustomerDTO::getId).doesNotContain(c.getId());
        assertThat(customerService.findByExactPlateNo("8202")).extracting(CustomerDTO::getId).contains(awake.getId());
        // 旧名・旧車号で引いても休眠は出ない（旧識別子の経路も同じ門を通る）
        jdbc.update("INSERT INTO customer_former_identities (customer_id, former_name, former_plate_no, created_at) VALUES (?, ?, '8209', now())", c.getId(), "旧名休眠" + u);
        assertThat(customerService.searchByNamePaged("旧名休眠" + u, 0, 10)).as("旧名ヒットにも出ない").isEmpty();
        assertThat(customerService.searchByPlateNo("8209")).as("旧車号ヒットにも出ない").extracting(CustomerDTO::getId).doesNotContain(c.getId());

        @SuppressWarnings("unchecked")
        List<CustomerDTO> dormantList = (List<CustomerDTO>) customerService.listDormant(1, 50, "休眠一郎" + u).get("list");
        assertThat(dormantList).extracting(CustomerDTO::getId).containsExactly(c.getId());
    }

    @Test
    @DisplayName("また来た: 伝票の新規（Web・VBA 同期）と証明書写しの新規で休眠が自動で解け、事件が残る。VBA 同期は休眠档に掛かり、新しい顧客を作らない")
    void aReturningCustomerWakesAutomaticallyAndIsNotDuplicated() {
        String u = uniq();
        Customer web = customer("休眠三郎" + u, "8211");
        makeDormant(web);
        slipService.create(slipRequest(web.getId(), web.getName(), web.getPlateNo(), null, LocalDate.now().toString()));
        assertThat(dormantAt(web)).as("Web の開単で起きる").isNull();
        assertThat(events(web, "DORMANT_WAKE")).isEqualTo(1);

        Customer vba = customer("休眠四郎" + u, "8212");
        makeDormant(vba);
        int before = jdbc.queryForObject("SELECT count(*) FROM customers WHERE name = ?", Integer.class, vba.getName());
        int slipNo = 51000 + SEQ.incrementAndGet();
        slipService.syncFromVba(slipRequest(null, vba.getName(), vba.getPlateNo(), slipNo, LocalDate.now().toString()));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers WHERE name = ?", Integer.class, vba.getName()))
                .as("VBA 同期は休眠档に掛かり、新しい顧客を作らない").isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM slips WHERE slip_no = ?", Long.class, slipNo)).isEqualTo(vba.getId());
        assertThat(dormantAt(vba)).isNull();
        assertThat(events(vba, "DORMANT_WAKE")).isEqualTo(1);

        Customer scanned = customer("休眠五郎" + u, "8213");
        makeDormant(scanned);
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, id_name, doc_type, created_at, ocr_status) "
                + "VALUES (?, 'FRONT', 'image/png', 1, repeat('1', 64), ?, 'UPLOAD', ?, '運転免許証', ?, 'DONE')",
                scanned.getId(), new byte[]{1}, scanned.getName(), LocalDateTime.now());
        assertThat(dormantAt(scanned)).as("証明書の新規で起きる（柜台スキャンで認人→挂け）").isNull();
        assertThat(events(scanned, "DORMANT_WAKE")).isEqualTo(1);
    }

    @Test
    @DisplayName("下見・実行・戻し: 条件を満たす個人だけが休眠（法人・証明書あり・Web 開単あり・12 か月内・未結清は対象外）。控え表の行数が一致し、戻すと全員が起きる")
    void planExecuteAndRestoreOnlyTouchTheEligible() {
        String u = uniq();
        LocalDateTime longAgo = LocalDateTime.now().minusMonths(30);
        Customer e1 = customer("老客甲" + u, "8221");
        Customer e2 = customer("老客乙" + u, "8222");
        Customer corp = customer("株式会社老舗" + u, "8223");
        Customer withDoc = customer("老客丙" + u, "8224");
        Customer recent = customer("老客丁" + u, "8225");
        Customer monthly = customer("老客戊" + u, "8226");
        Customer webSlip = customer("老客己" + u, "8227");
        for (Customer c : List.of(e1, e2, corp, withDoc, recent, monthly, webSlip)) {
            jdbc.update("UPDATE customers SET last_transaction_at = ? WHERE id = ?", longAgo, c.getId());
        }
        jdbc.update("UPDATE customers SET last_transaction_at = ? WHERE id = ?", LocalDateTime.now().minusDays(30), recent.getId());
        jdbc.update("UPDATE customers SET default_payment_method = 'MONTHLY' WHERE id = ?", monthly.getId());
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, id_name, doc_type, created_at, ocr_status) "
                + "VALUES (?, 'FRONT', 'image/png', 1, repeat('2', 64), ?, 'UPLOAD', ?, '運転免許証', ?, 'DONE')",
                withDoc.getId(), new byte[]{1}, withDoc.getName(), LocalDateTime.now());
        // Web 経路の伝票（番号 9 万番台〜）が 1 枚でもある客は、取引が古くても休眠にしない
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, operator_name, total_net_weight, total_amount, "
                + "tax_amount, slip_type, status, payment_method, version) VALUES (?, ?, ?, ?, 'テスト', 1, 1000, 0, 'PURCHASE', 'PRINTED', 'CASH', 0)",
                95000 + SEQ.incrementAndGet(), java.sql.Timestamp.valueOf(longAgo), webSlip.getId(), webSlip.getName());

        CustomerDormancyService.Plan plan = dormancy.plan();
        assertThat(plan.eligibleIds()).contains(e1.getId(), e2.getId())
                .doesNotContain(corp.getId(), withDoc.getId(), recent.getId(), monthly.getId(), webSlip.getId());
        assertThat(plan.outstandingReview()).extracting(CustomerDormancyService.Candidate::id).contains(monthly.getId());

        CustomerDormancyService.ExecuteResult r = dormancy.execute("管理員テスト");
        assertThat(r.dormantCount()).isEqualTo(plan.eligible());
        assertThat(dormantAt(e1)).isNotNull();
        assertThat(dormantAt(e2)).isNotNull();
        for (Customer c : List.of(corp, withDoc, recent, monthly, webSlip)) assertThat(dormantAt(c)).as(c.getName()).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM " + r.backupTable(), Integer.class)).as("控え表の行数").isEqualTo(r.dormantCount());
        assertThat(events(e1, "DORMANT_SET")).isEqualTo(1);

        CustomerDormancyService.RestoreResult back = dormancy.restore(r.batchId(), "管理員テスト");
        assertThat(back.restored()).isEqualTo(r.dormantCount());
        assertThat(dormantAt(e1)).isNull();
        assertThat(dormantAt(e2)).isNull();
        assertThat(jdbc.queryForObject("SELECT restored_at FROM customer_dormancy_batches WHERE id = ?", Object.class, r.batchId())).isNotNull();
        assertThat(events(e1, "DORMANT_RESTORE")).isEqualTo(1);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> dormancy.restore(r.batchId(), "管理員テスト"))
                .as("同じ批次は二度戻せない").isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("手動の休眠／解除: 法人は休眠にできない。事件が残る")
    void manualDormantAndCorporateGuard() {
        String u = uniq();
        Customer p = customer("手動休眠" + u, "8231");
        dormancy.setDormant(p.getId(), true, "管理員テスト");
        assertThat(dormantAt(p)).isNotNull();
        assertThat(events(p, "DORMANT_SET")).isEqualTo(1);
        dormancy.setDormant(p.getId(), false, "管理員テスト");
        assertThat(dormantAt(p)).isNull();
        Customer corp = customer("株式会社手動" + u, "8232");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> dormancy.setDormant(corp.getId(), true, "管理員テスト"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("法人");
    }

    @Test
    @DisplayName("休眠档は候補に出ないが、同じ車牌五項＋名前で登録しようとしたら新規作成せず休眠を解いて同じ档を使い回す（唯一索引で弾かれない）")
    void registeringTheSameKeyWakesAndReusesTheDormantCustomer() {
        String u = uniq();
        Customer c = customer("休眠六郎" + u, "8241");
        jdbc.update("UPDATE customers SET plate_region = '湘南', region = '湘南', plate_class = '364', plate_kana = 'み' WHERE id = ?", c.getId());
        makeDormant(c);
        assertThat(customerService.findByExactPlateNo("8241")).extracting(CustomerDTO::getId).doesNotContain(c.getId());

        CustomerDTO dto = new CustomerDTO();
        dto.setName(c.getName());
        dto.setPlateNo("8241");
        dto.setPlateRegion("湘南");
        dto.setPlateClass("364");
        dto.setPlateKana("み");
        dto.setDefaultPaymentMethod("CASH");
        CustomerDTO created = customerService.create(dto);
        assertThat(created.getId()).as("新規ではなく同じ档を使い回す").isEqualTo(c.getId());
        assertThat(created.getDormantAt()).isNull();
        assertThat(dormantAt(c)).isNull();
        assertThat(events(c, "DORMANT_WAKE")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers WHERE name = ?", Integer.class, c.getName())).isEqualTo(1);
        assertThat(customerService.findByExactPlateNo("8241")).as("起きたので候補に戻る").extracting(CustomerDTO::getId).contains(c.getId());
    }
}
