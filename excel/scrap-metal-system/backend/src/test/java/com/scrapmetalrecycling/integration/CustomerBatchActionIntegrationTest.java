package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.CustomerBatchActionService;
import com.scrapmetalrecycling.service.CustomerBatchActionService.Action;
import com.scrapmetalrecycling.service.CustomerBatchActionService.Item;
import com.scrapmetalrecycling.service.CustomerBatchActionService.Outcome;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.util.CustomerDeletionAudit;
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

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Function;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 顧客管理の一括「隠す／戻す／削除」（大王 2026-10-22）を実 DB で固定する:
 * 削除は止めない（大王 2026-11-02）—— 未結清・請求書・本人確認記録がある客も消え、下見は一緒に消える物を提醒で返す・
 * 下見は何も書かない・1 人の失敗で他の人を巻き戻さない・法人は隠せない。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 顧客の一括 隠す／削除（実 DB）")
class CustomerBatchActionIntegrationTest {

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

    @Autowired CustomerBatchActionService batch;
    @Autowired CustomerService customerService;
    @Autowired JdbcTemplate jdbc;

    private static final CustomerDeletionAudit.Actor ADMIN = new CustomerDeletionAudit.Actor(3L, "合成管理者", "192.0.2.10");
    private static final AtomicLong SLIP = new AtomicLong(970_000_000L);

    private static String uniq() { return UUID.randomUUID().toString().replace("-", "").substring(0, 8); }

    private long customer(String name, String kind, String payment) {
        return jdbc.queryForObject("INSERT INTO customers(name, plate_no, customer_kind, default_payment_method) "
                + "VALUES (?, '8800', ?, ?) RETURNING id", Long.class, name + uniq(), kind, payment);
    }

    private void unpaidPayable(long customerId) {
        jdbc.update("INSERT INTO purchase_payables(slip_id, customer_id, customer_name, amount, paid_amount, status) "
                + "VALUES (?, ?, '合成', 58000, 0, 'UNPAID')", SLIP.incrementAndGet(), customerId);
    }

    private void paidInvoice(long customerId) {
        jdbc.update("INSERT INTO invoices(invoice_no, customer_id, customer_name, status, total_amount, paid_amount, created_at, updated_at) "
                + "VALUES (?, ?, '合成', 'PAID', 1000, 1000, now(), now())", "T-" + uniq(), customerId);
    }

    private void recentImage(long customerId) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, mime, byte_size, sha256, image_bytes, source, created_at) "
                + "VALUES (?, 'FRONT', 'image/png', 1, ?, ?, 'UPLOAD', ?)", customerId, "0".repeat(64), new byte[]{1}, LocalDateTime.now());
        jdbc.update("UPDATE customers SET id_document_copied_at = ? WHERE id = ?", LocalDateTime.now(), customerId);
    }

    private void visitVerification(long customerId) {
        jdbc.update("INSERT INTO counter_visit_verifications (id, customer_id, pc_tab_key, plate_no, facts_json, recorded_at, recorded_by, recorded_by_name) "
                + "VALUES (?, ?, 'tab-1', '1234', '{}'::jsonb, now(), 3, '合成管理者')", java.util.UUID.randomUUID(), customerId);
    }

    private boolean exists(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM customers WHERE id = ?", Integer.class, id) == 1;
    }

    private boolean dormant(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT dormant_at IS NOT NULL FROM customers WHERE id = ?", Boolean.class, id));
    }

    private int deletionAudits(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM customer_deletion_audit WHERE customer_id = ?", Integer.class, id);
    }

    private static Map<Long, Item> byId(CustomerBatchActionService.Result r) {
        return r.results().stream().collect(Collectors.toMap(Item::id, Function.identity()));
    }

    @Test
    @DisplayName("🔴 削除: 未結清・月結・請求書・保存期間内の証明書・来店の本人確認があっても消す。下見は提醒だけ返して何も消さない")
    void deleteGoesThroughWithWarnings() {
        long plain = customer("消せる客", "INDIVIDUAL", "CASH");
        long payable = customer("買掛あり", "INDIVIDUAL", "CASH");
        unpaidPayable(payable);
        long monthly = customer("月結の客", "INDIVIDUAL", "MONTHLY");
        long invoiced = customer("請求書あり", "INDIVIDUAL", "CASH");
        paidInvoice(invoiced);
        long imaged = customer("証明書あり", "INDIVIDUAL", "CASH");
        recentImage(imaged);
        long visited = customer("来店確認あり", "CORPORATE", "CASH");
        visitVerification(visited);
        long merged = customer("統合済み", "INDIVIDUAL", "CASH");
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", plain, merged);
        long missing = 987_654_321L;

        List<Long> ids = List.of(plain, payable, monthly, invoiced, imaged, visited, merged, missing);
        var preview = batch.run(Action.DELETE, ids, true, ADMIN);
        Map<Long, Item> p = byId(preview);
        assertThat(p.get(plain).outcome()).isEqualTo(Outcome.WOULD_DO);
        assertThat(p.get(plain).warnings()).isEmpty();
        for (long warned : List.of(payable, monthly, invoiced, imaged, visited)) {
            assertThat(p.get(warned).outcome()).as("止めない").isEqualTo(Outcome.WOULD_DO);
        }
        assertThat(p.get(payable).warnings()).containsExactly(CustomerService.WARN_OUTSTANDING);
        assertThat(p.get(monthly).warnings()).containsExactly(CustomerService.WARN_OUTSTANDING);
        assertThat(p.get(invoiced).warnings()).containsExactly(CustomerService.WARN_INVOICES);
        assertThat(p.get(invoiced).invoices()).isEqualTo(1L);
        assertThat(p.get(imaged).warnings()).containsExactly(CustomerService.WARN_ID_RETENTION);
        assertThat(p.get(visited).warnings()).containsExactly(CustomerService.WARN_VISIT_VERIFICATION);
        assertThat(p.get(merged).outcome()).isEqualTo(Outcome.NOT_FOUND);
        assertThat(p.get(missing).outcome()).isEqualTo(Outcome.NOT_FOUND);
        assertThat(preview.results()).extracting(Item::id).containsExactlyElementsOf(ids);   // 選んだ順のまま
        assertThat(exists(imaged)).as("下見は消さない").isTrue();
        assertThat(deletionAudits(imaged)).isZero();

        var done = batch.run(Action.DELETE, ids, false, ADMIN);
        Map<Long, Item> d = byId(done);
        for (long gone : List.of(plain, payable, monthly, invoiced, imaged, visited)) {
            assertThat(d.get(gone).outcome()).isEqualTo(Outcome.DONE);
            assertThat(exists(gone)).isFalse();
            assertThat(deletionAudits(gone)).as("削除の控えは残る").isEqualTo(1);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM invoices WHERE customer_id = ?", Integer.class, invoiced))
                .as("請求書は顧客と一緒に消える（大王が選んだ）").isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id = ?", Integer.class, imaged))
                .as("証明書の写しも一緒に消える（大王が選んだ）").isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_visit_verifications WHERE customer_id = ?", Integer.class, visited))
                .isZero();
        assertThat(done.counts()).containsEntry(Outcome.DONE, 6).containsEntry(Outcome.NOT_FOUND, 2).doesNotContainKey(Outcome.BLOCKED);
    }

    @Test
    @DisplayName("単件の削除 API も止めない（未結清・請求書があっても消える）")
    void singleDeleteDoesNotBlock() {
        long payable = customer("単件買掛", "INDIVIDUAL", "CASH");
        unpaidPayable(payable);
        long invoiced = customer("単件請求書", "INDIVIDUAL", "CASH");
        paidInvoice(invoiced);

        customerService.delete(payable, ADMIN);
        customerService.delete(invoiced, ADMIN);

        assertThat(exists(payable)).isFalse();
        assertThat(exists(invoiced)).isFalse();
    }

    @Test
    @DisplayName("提醒が重なったら 証明書の保存期間 → 来店の本人確認 → 未結清 → 請求書 の順に全部返す")
    void warningsAreReportedInFixedOrder() {
        long all = customer("全部あり", "INDIVIDUAL", "CASH");
        recentImage(all); visitVerification(all); unpaidPayable(all); paidInvoice(all);
        long owedAndInvoiced = customer("未結清と請求書", "INDIVIDUAL", "CASH");
        unpaidPayable(owedAndInvoiced); paidInvoice(owedAndInvoiced);

        Map<Long, Item> r = byId(batch.run(Action.DELETE, List.of(all, owedAndInvoiced), true, ADMIN));

        assertThat(r.get(all).warnings()).containsExactly(CustomerService.WARN_ID_RETENTION,
                CustomerService.WARN_VISIT_VERIFICATION, CustomerService.WARN_OUTSTANDING, CustomerService.WARN_INVOICES);
        assertThat(r.get(owedAndInvoiced).warnings()).containsExactly(CustomerService.WARN_OUTSTANDING, CustomerService.WARN_INVOICES);
    }

    @Test
    @DisplayName("1 人が参照で消せなくても他の人は消える。消せなかった人の削除の控えは残らない（巻き戻る）")
    void oneFailureDoesNotRollBackTheOthers() {
        long ok = customer("消える客", "INDIVIDUAL", "CASH");
        long referenced = customer("参照される客", "INDIVIDUAL", "CASH");
        // 本物の ON DELETE なしの外部キーは delete() が全部始末する（CustomerDeleteForeignKeysIntegrationTest）ので、
        // 「将来誰かが足した表」をテストの中だけで作る
        jdbc.execute("CREATE TABLE IF NOT EXISTS test_future_customer_ref (customer_id BIGINT REFERENCES customers(id))");
        jdbc.update("INSERT INTO test_future_customer_ref(customer_id) VALUES (?)", referenced);

        Map<Long, Item> r = byId(batch.run(Action.DELETE, List.of(referenced, ok), false, ADMIN));

        assertThat(r.get(referenced).outcome()).isEqualTo(Outcome.FAILED);
        assertThat(r.get(referenced).message()).contains("参照");
        assertThat(exists(referenced)).isTrue();
        assertThat(deletionAudits(referenced)).isZero();
        assertThat(r.get(ok).outcome()).isEqualTo(Outcome.DONE);
        assertThat(exists(ok)).isFalse();
    }

    @Test
    @DisplayName("隠す: 個人は休眠に・法人は止める・既に隠した人はそのまま。戻すと起きる。事件が残る。人数と一覧に出る")
    void hideAndUnhide() {
        long person = customer("隠す客", "INDIVIDUAL", "CASH");
        long corp = customer("合成金属株式会社", "CORPORATE", "CASH");
        long already = customer("もう隠した客", "INDIVIDUAL", "CASH");
        jdbc.update("UPDATE customers SET dormant_at = now() WHERE id = ?", already);

        Map<Long, Item> preview = byId(batch.run(Action.HIDE, List.of(person, corp, already), true, ADMIN));
        assertThat(preview.get(person).outcome()).isEqualTo(Outcome.WOULD_DO);
        assertThat(dormant(person)).as("下見は隠さない").isFalse();

        Map<Long, Item> r = byId(batch.run(Action.HIDE, List.of(person, corp, already), false, ADMIN));
        assertThat(r.get(person).outcome()).isEqualTo(Outcome.DONE);
        assertThat(r.get(corp).outcome()).isEqualTo(Outcome.BLOCKED);
        assertThat(r.get(corp).reason()).isEqualTo(CustomerBatchActionService.CORPORATE);
        assertThat(r.get(already).outcome()).isEqualTo(Outcome.UNCHANGED);
        assertThat(dormant(person)).isTrue();
        assertThat(dormant(corp)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_events WHERE customer_id = ? AND event_type = 'DORMANT_SET'",
                Integer.class, person)).isEqualTo(1);

        Map<String, Object> page = customerService.getAllPaged(1, 20, null);
        assertThat(((Number) page.get("hiddenCount")).longValue()).isGreaterThanOrEqualTo(2L);
        @SuppressWarnings("unchecked")
        List<CustomerDTO> hidden = (List<CustomerDTO>) customerService.listDormant(1, 50, null).get("list");
        assertThat(hidden).extracting(CustomerDTO::getId).contains(person, already);
        assertThat(hidden.stream().filter(c -> c.getId() == person).findFirst().orElseThrow().getDataStatus())
                .as("隠した顧客の一覧にも資料の状態の印が載る").isNotNull();

        Map<Long, Item> woke = byId(batch.run(Action.UNHIDE, List.of(person, corp), false, ADMIN));
        assertThat(woke.get(person).outcome()).isEqualTo(Outcome.DONE);
        assertThat(woke.get(corp).outcome()).isEqualTo(Outcome.UNCHANGED);
        assertThat(dormant(person)).isFalse();
    }

    @Test
    @DisplayName("ids は空・上限超えを断る。action の値違いも断る")
    void rejectsBadRequests() {
        assertThatThrownBy(() -> batch.run(Action.HIDE, List.of(), false, ADMIN)).isInstanceOf(IllegalArgumentException.class);
        List<Long> tooMany = java.util.stream.LongStream.rangeClosed(1, CustomerBatchActionService.MAX_IDS + 1).boxed().toList();
        assertThatThrownBy(() -> batch.run(Action.HIDE, tooMany, false, ADMIN)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CustomerBatchActionService.parseAction("PURGE")).isInstanceOf(IllegalArgumentException.class);
        assertThat(CustomerBatchActionService.parseAction("delete")).isEqualTo(Action.DELETE);
    }
}
