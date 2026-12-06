package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.mapper.NotificationDeliveryMapper;
import com.scrapmetalrecycling.service.NotificationDeliveryLedgerService;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers(disabledWithoutDocker = true)
class NotificationDeliveryLedgerPostgresIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("notification_delivery_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private NotificationDeliveryLedgerService service;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("notification-delivery", new JdbcTransactionFactory(), source));
        configuration.addMapper(NotificationDeliveryMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void openSession() {
        session = factory.openSession(false);
        service = new NotificationDeliveryLedgerService(session.getMapper(NotificationDeliveryMapper.class));
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback();
            session.close();
        }
    }

    @Test
    void generatedIdDuplicateClaimFailureAndRetryUseTheRealV90Schema() {
        var first = service.claim("SLIP_CREATED:991", "SLIP_CREATED", "EMAIL", "subject", "body", null);
        assertThat(first.created()).isTrue();
        assertThat(first.delivery().getId()).isPositive();

        var duplicate = service.claim("SLIP_CREATED:991", "SLIP_CREATED", "EMAIL", "subject", "body", null);
        assertThat(duplicate.created()).isFalse();
        assertThat(duplicate.delivery().getId()).isEqualTo(first.delivery().getId());

        service.complete(first.delivery().getId(), false, "simulated failure");
        assertThat(service.find(first.delivery().getId()).getStatus()).isEqualTo("FAILED");

        var retry = service.claimRetry(first.delivery().getId());
        assertThat(retry.getStatus()).isEqualTo("IN_PROGRESS");
        assertThat(retry.getAttemptCount()).isEqualTo(2);

        service.complete(retry.getId(), true, null);
        assertThat(service.find(retry.getId()).getStatus()).isEqualTo("SENT");
    }
}
