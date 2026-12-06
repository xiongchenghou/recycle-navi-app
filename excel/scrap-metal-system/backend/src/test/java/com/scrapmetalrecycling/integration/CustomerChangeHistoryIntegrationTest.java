package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CustomerChangeHistoryService;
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

import static org.assertj.core.api.Assertions.assertThat;

/** 顧客資料の「変更履歴」読み取り口（実 DB）。CONTACT_INFO_CHANGE だけを新しい順に返し、読めない旧形式は黙って飛ばす。 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production"})
@DisplayName("統合: 顧客資料の変更履歴（実 DB）")
class CustomerChangeHistoryIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired CustomerChangeHistoryService history;
    @Autowired JdbcTemplate jdbc;

    private void event(long customerId, String type, String content, String operator, LocalDateTime at) {
        jdbc.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) VALUES (?, ?, ?, ?, ?)",
                customerId, type, content, operator, at);
    }

    @Test
    @DisplayName("CONTACT_INFO_CHANGE だけを新しい順に（旧→新・操作員・時刻つき）。他の種別・壊れた内容は出さない・件数の上限が効く")
    void listsOnlyContactChangesNewestFirst() {
        long id = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) VALUES ('8301', '履歴テスト', now(), now()) RETURNING id", Long.class);
        long other = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) VALUES ('8302', '別の客', now(), now()) RETURNING id", Long.class);
        LocalDateTime t = LocalDateTime.of(2026, 10, 10, 9, 0);
        event(id, "CONTACT_INFO_CHANGE", "{\"field\":\"phone\",\"from\":\"\",\"to\":\"090-1\",\"source\":\"重複客工作台（統合）\"}", "管理員A", t);
        event(id, "CONTACT_INFO_CHANGE", "{\"field\":\"address\",\"from\":\"旧住所\",\"to\":\"新住所\"}", "操作員B", t.plusMinutes(5));
        event(id, "IDENTITY_CHANGE", "{\"fields\":[\"name\"],\"formerIdentityId\":1}", "操作員B", t.plusMinutes(6));
        event(id, "CONTACT_INFO_CHANGE", "これはJSONではない", "操作員B", t.plusMinutes(7));
        event(other, "CONTACT_INFO_CHANGE", "{\"field\":\"phone\",\"from\":\"x\",\"to\":\"y\"}", "管理員A", t);

        List<CustomerChangeHistoryService.Entry> all = history.list(id, null);
        assertThat(all).extracting(CustomerChangeHistoryService.Entry::field).containsExactly("address", "phone");
        CustomerChangeHistoryService.Entry first = all.get(0);
        assertThat(first.from()).isEqualTo("旧住所");
        assertThat(first.to()).isEqualTo("新住所");
        assertThat(first.operatorName()).isEqualTo("操作員B");
        assertThat(first.createdAt()).isEqualTo(t.plusMinutes(5));
        assertThat(all.get(1).source()).contains("重複客工作台");
        assertThat(history.list(id, 1)).hasSize(1);
        assertThat(history.list(other, null)).as("他の客の履歴は混ざらない").hasSize(1);
    }
}
