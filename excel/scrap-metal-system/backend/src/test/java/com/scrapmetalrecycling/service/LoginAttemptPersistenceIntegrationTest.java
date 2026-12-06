package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.scrapmetalrecycling.mapper.LoginAttemptMapper;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers(disabledWithoutDocker = true)
@DisplayName("ログイン試行制限: PostgreSQL 永続化")
class LoginAttemptPersistenceIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("login_attempt_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private static JdbcTemplate jdbc;

    @BeforeAll
    static void migrateAndConfigureMapper() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("login-attempt-test", new JdbcTransactionFactory(), source));
        configuration.addMapper(LoginAttemptMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
        jdbc = new JdbcTemplate(source);
    }

    @Test
    @DisplayName("4 回失敗後にサービスを作り直しても 5 回目でロックし、成功で解除する")
    void survivesServiceAndSqlSessionRestart() {
        String rawKey = "203.0.113.9:現場担当";
        String hash = LoginAttemptService.hashKey(rawKey);

        try (SqlSession firstSession = factory.openSession(true)) {
            LoginAttemptService beforeRestart = new LoginAttemptService(
                    firstSession.getMapper(LoginAttemptMapper.class));
            for (int i = 0; i < 4; i++) beforeRestart.recordFailure(rawKey);
            assertThat(beforeRestart.isBlocked(rawKey)).isFalse();
        }

        try (SqlSession secondSession = factory.openSession(true)) {
            LoginAttemptService afterRestart = new LoginAttemptService(
                    secondSession.getMapper(LoginAttemptMapper.class));
            afterRestart.recordFailure(rawKey);
            assertThat(afterRestart.isBlocked(rawKey)).isTrue();
            assertThat(afterRestart.getRemainingLockMinutes(rawKey)).isBetween(14L, 15L);
            afterRestart.recordSuccess(rawKey);
            assertThat(afterRestart.isBlocked(rawKey)).isFalse();
        }

        assertThat(hash).hasSize(64).matches("[0-9a-f]{64}");
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM auth_login_attempts WHERE attempt_key_hash=?", Integer.class, hash))
                .isZero();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM auth_login_attempts WHERE attempt_key_hash LIKE '%現場担当%'", Integer.class))
                .isZero();
    }

    @Test
    @DisplayName("期限切れの行だけを掃除し、現在ロック中の行は残す")
    void cleanupKeepsActiveLocks() {
        String stale = LoginAttemptService.hashKey("stale");
        String active = LoginAttemptService.hashKey("active");
        jdbc.update("INSERT INTO auth_login_attempts "
                        + "(attempt_key_hash,failure_count,last_attempt_at,lock_until,updated_at) VALUES "
                        + "(?,2,?,?,?), (?,5,?,?,?)",
                stale, LocalDateTime.now().minusHours(2), LocalDateTime.now().minusMinutes(30), LocalDateTime.now(),
                active, LocalDateTime.now(), LocalDateTime.now().plusMinutes(10), LocalDateTime.now());

        try (SqlSession session = factory.openSession(true)) {
            new LoginAttemptService(session.getMapper(LoginAttemptMapper.class)).cleanupExpired();
        }

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM auth_login_attempts WHERE attempt_key_hash=?", Integer.class, stale)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM auth_login_attempts WHERE attempt_key_hash=?", Integer.class, active)).isOne();
        jdbc.update("DELETE FROM auth_login_attempts WHERE attempt_key_hash=?", active);
    }
}
