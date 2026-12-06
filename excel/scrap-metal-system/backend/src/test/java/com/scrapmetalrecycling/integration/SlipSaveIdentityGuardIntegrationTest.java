package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CounterSessionService;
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
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 G6（BOARD #35・2.3 が発見）: <b>伝票の保存そのもの</b>が「証件で確かめた人 ≠ 選んだ顧客」を断る。
 *
 * <p>前端は保存の前に受付を読み直して止めるが、後端の {@code POST /slips} は何も見ていなかった ——
 * 前端を通らない呼び出し・前端の判断が外れた便では、別人の伝票が<b>先に保存され</b>、後の結び付け
 * （{@code attachSlip}）が 409 で断っても伝票は別人のまま残る。判断は結び付け・「受け取る」の書き戻しと同じ
 * {@code verifiedOtherPerson} 1 本（ONE だけを別人の証拠にする）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=slip-save-identity-guard-test-only-secret",
})
@DisplayName("G6: 伝票の保存が「証明書の人 ≠ 選んだ顧客」を断る（実 DB）")
class SlipSaveIdentityGuardIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("slip_save_identity").withUsername("postgres").withPassword("postgres");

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

    private CreateSlipRequest request(Customer c, UUID sessionId) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("上銅");
        item.setGrossWeight(new BigDecimal("10.0"));
        item.setUnitPrice(new BigDecimal("1500"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("架空 操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        req.setCounterSessionId(sessionId);
        return req;
    }

    /** 証件で <b>verified</b> を一意に確かめた（ONE）受付。identity は null なら引き当て無し */
    private UUID session(Long verified, String outcome) {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, "
                        + " issued_at, issued_by) VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64),
                deviceId.toString().replace("-", "") + "0".repeat(32), now);
        String resolution = outcome == null ? null
                : "{\"outcome\":\"" + outcome + "\"" + (verified != null ? ",\"customerId\":" + verified : "")
                  + ",\"candidates\":[],\"hints\":[],\"reason\":\"試験\"}";
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, customer_id, step, status, "
                        + " submitted_json, submitted_at, identity_resolution, created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', 'COMPLETED', '{}', ?, ?, ?, ?, ?)",
                id, deviceId, verified, now, resolution, now, now, now.plusHours(1));
        return id;
    }

    private int slipsOf(Customer c) {
        Integer n = jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, c.getId());
        return n == null ? 0 : n;
    }

    @Test
    @DisplayName("🔴 証明書で A と確かめた受付で B の伝票を保存しようとすると 409・伝票は作られない")
    void createForAnotherPersonIsRefused() {
        Customer a = customer("架空 太郎");
        Customer b = customer("架空 次郎");
        UUID s = session(a.getId(), "ONE");

        assertThatThrownBy(() -> slipService.create(request(b, s)))
                .isInstanceOf(CounterSessionService.CounterIdentityMismatchException.class)
                .satisfies(e -> assertThat(((CounterSessionService.CounterIdentityMismatchException) e)
                        .getVerifiedCustomerId()).isEqualTo(a.getId()));
        assertThat(slipsOf(b)).isZero();
    }

    @Test
    @DisplayName("陽性対照: 証明書の人（A）の伝票なら保存できる")
    void createForTheVerifiedPersonPasses() {
        Customer a = customer("架空 三郎");
        UUID s = session(a.getId(), "ONE");

        SlipDTO saved = slipService.create(request(a, s));
        assertThat(saved.getId()).isNotNull();
    }

    @Test
    @DisplayName("受付を名乗らない保存（VBA・受付を使わない開単）はこれまでどおり")
    void withoutASessionNothingChanges() {
        Customer b = customer("架空 四郎");
        assertThat(slipService.create(request(b, null)).getId()).isNotNull();
    }

    @Test
    @DisplayName("証明書で当たらなかった・複数当たった受付は操作員の選択に任せる（ONE だけが別人の証拠）")
    void notFoundOrAmbiguousDoesNotBlock() {
        Customer b = customer("架空 五郎");
        assertThat(slipService.create(request(b, session(null, "NOT_FOUND"))).getId()).isNotNull();
        assertThat(slipService.create(request(b, session(null, "AMBIGUOUS"))).getId()).isNotNull();
    }

    @Test
    @DisplayName("🔴 保存し直し（修正）で顧客を別人へ変えるのも断る")
    void updateToAnotherPersonIsRefused() {
        Customer a = customer("架空 六郎");
        Customer b = customer("架空 七郎");
        UUID s = session(a.getId(), "ONE");
        SlipDTO saved = slipService.create(request(a, s));

        CreateSlipRequest change = request(b, s);
        change.setVersion(saved.getVersion());
        assertThatThrownBy(() -> slipService.update(saved.getId(), change))
                .isInstanceOf(CounterSessionService.CounterIdentityMismatchException.class);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM slips WHERE id = ?", Long.class, saved.getId()))
                .isEqualTo(a.getId());
    }
}
