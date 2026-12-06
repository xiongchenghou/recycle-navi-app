package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.mapper.LoginAttemptMapper;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * ログインの締め出し（端末ごと 5 回・ID ごと 20 回・管理者の解除）を本物の PostgreSQL で確かめる
 * （大王 2026-11-16 問答卡「全按推荐」・登録頁改版②）。
 *
 * <p>SQL（ON CONFLICT・GREATEST・世代の加算）は文字列だけ見ても正しさが分からないので、
 * 偽の mapper ではなく Flyway で作った本物の表に当てる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("ログイン締め出し: 端末ごと・ID ごと・管理者解除（PostgreSQL）")
class LoginLockServiceIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("login_lock_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private static JdbcTemplate jdbc;

    private SqlSession session;
    private MutableClock clock;
    private LoginLockService service;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("login-lock-test", new JdbcTransactionFactory(), source));
        configuration.addMapper(LoginAttemptMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void open() {
        jdbc.update("DELETE FROM auth_login_attempts");
        session = factory.openSession(true);
        clock = new MutableClock(Instant.parse("2026-11-16T06:00:00Z"));
        service = new LoginLockService(session.getMapper(LoginAttemptMapper.class), clock);
    }

    @AfterEach
    void close() {
        session.close();
    }

    private static final String ID = "tanaka";
    private static final String DEV_A = "d:counter-pc-aaaa";
    private static final String DEV_B = "d:office-ipad-bbbb";

    @Test
    @DisplayName("同じ端末で 5 回まちがえると、その端末だけ 15 分止まる。別の端末の本人は入れる")
    void fiveOnOneDeviceLocksOnlyThatDevice() {
        for (int i = 1; i <= 4; i++) {
            LoginLockService.Failure f = service.recordFailure(ID, DEV_A);
            assertThat(f.lockedNow()).isFalse();
            assertThat(f.remainingOnDevice()).isEqualTo(5 - i);
        }
        LoginLockService.Failure fifth = service.recordFailure(ID, DEV_A);
        assertThat(fifth.lockedNow()).isTrue();
        assertThat(fifth.scope()).isEqualTo(LoginLockService.Scope.DEVICE);
        assertThat(fifth.retryAfterSeconds()).isBetween(14 * 60L, 15 * 60L);

        assertThat(service.check(ID, DEV_A).scope()).isEqualTo(LoginLockService.Scope.DEVICE);
        assertThat(service.check(ID, DEV_B).blocked()).isFalse();
        assertThat(service.check("suzuki", DEV_A).blocked()).isFalse();
        assertThat(service.lockedUntil(ID)).isPresent();
    }

    @Test
    @DisplayName("端末を替えながらでも、同じ ID が全体で 20 回まちがえたら ID ごと止まる")
    void twentyAcrossDevicesLocksAccount() {
        LoginLockService.Failure last = null;
        for (int d = 0; d < 5; d++) {
            for (int i = 0; i < 4; i++) last = service.recordFailure(ID, "d:rotating-device-" + d);
        }
        assertThat(last.lockedNow()).isTrue();
        assertThat(last.scope()).isEqualTo(LoginLockService.Scope.ACCOUNT);
        assertThat(service.check(ID, "d:brand-new-device").scope()).isEqualTo(LoginLockService.Scope.ACCOUNT);
        assertThat(service.check("suzuki", "d:brand-new-device").blocked()).isFalse();
    }

    @Test
    @DisplayName("19 回では ID ごとは止まらない（20 回ちょうどで止まる）")
    void nineteenDoesNotLockAccount() {
        for (int d = 0; d < 4; d++) {
            for (int i = 0; i < 4; i++) service.recordFailure(ID, "d:rotating-device-" + d);
        }
        for (int i = 0; i < 3; i++) service.recordFailure(ID, "d:rotating-device-9");
        assertThat(service.check(ID, "d:brand-new-device").blocked()).isFalse();
    }

    @Test
    @DisplayName("管理者が解くと、止まっていた端末も数え直し。止まっていなければ false")
    void adminUnlockResetsEveryDevice() {
        for (int i = 0; i < 5; i++) service.recordFailure(ID, DEV_A);
        for (int i = 0; i < 3; i++) service.recordFailure(ID, DEV_B);

        assertThat(service.unlock(ID)).isTrue();
        assertThat(service.check(ID, DEV_A).blocked()).isFalse();
        assertThat(service.lockedUntil(ID)).isEmpty();
        // 世代が進んだので、どちらの端末も 5 回から数え直す
        assertThat(service.recordFailure(ID, DEV_A).remainingOnDevice()).isEqualTo(4);
        assertThat(service.recordFailure(ID, DEV_B).remainingOnDevice()).isEqualTo(4);

        assertThat(service.unlock(ID)).isFalse();
        // 2 回目の解除でも世代は進む（3 になる）
        assertThat(service.recordFailure(ID, DEV_A).remainingOnDevice()).isEqualTo(4);
    }

    @Test
    @DisplayName("管理者の解除は ID ごとの締め出し（20 回）も解く。新しい端末からすぐ入れる")
    void adminUnlockClearsAccountLock() {
        for (int d = 0; d < 5; d++) {
            for (int i = 0; i < 4; i++) service.recordFailure(ID, "d:rotating-device-" + d);
        }
        assertThat(service.check(ID, "d:brand-new-device").scope()).isEqualTo(LoginLockService.Scope.ACCOUNT);

        assertThat(service.unlock(ID)).isTrue();
        assertThat(service.check(ID, "d:brand-new-device").blocked()).isFalse();
        assertThat(service.check(ID, "d:rotating-device-0").blocked()).isFalse();
        assertThat(service.lockedUntil(ID)).isEmpty();
    }

    @Test
    @DisplayName("15 分たてば自然に解け、数え直しになる")
    void lockExpiresAfterFifteenMinutes() {
        for (int i = 0; i < 5; i++) service.recordFailure(ID, DEV_A);
        // 15 分に 1 秒足りないうちはまだ止まっている（14 分で解ける作りを落とす）
        clock.advance(Duration.ofMinutes(15).minusSeconds(1));
        assertThat(service.check(ID, DEV_A).blocked()).isTrue();
        clock.advance(Duration.ofSeconds(2));
        assertThat(service.check(ID, DEV_A).blocked()).isFalse();
        assertThat(service.lockedUntil(ID)).isEmpty();
        assertThat(service.recordFailure(ID, DEV_A).remainingOnDevice()).isEqualTo(4);
    }

    @Test
    @DisplayName("本人が入れたら、その端末の回数だけ消える（ID 全体の回数は残る）")
    void successClearsDeviceCountOnly() {
        for (int i = 0; i < 3; i++) service.recordFailure(ID, DEV_A);
        service.recordSuccess(ID, DEV_A);
        assertThat(service.recordFailure(ID, DEV_A).remainingOnDevice()).isEqualTo(4);
        Integer accountCount = jdbc.queryForObject(
                "SELECT failure_count FROM auth_login_attempts WHERE attempt_key_hash=?",
                Integer.class, LoginAttemptService.hashKey("login-acct:" + ID));
        assertThat(accountCount).isEqualTo(4);
    }

    @Test
    @DisplayName("生の ID・端末の目印は表に残らない（摘要だけ）")
    void storesOnlyDigests() {
        for (int i = 0; i < 5; i++) service.recordFailure(ID, DEV_A);
        service.unlock(ID);
        Integer raw = jdbc.queryForObject("SELECT count(*) FROM auth_login_attempts "
                + "WHERE attempt_key_hash LIKE '%tanaka%' OR attempt_key_hash LIKE '%counter-pc%'", Integer.class);
        assertThat(raw).isZero();
        Integer all = jdbc.queryForObject("SELECT count(*) FROM auth_login_attempts", Integer.class);
        assertThat(all).isGreaterThan(0);
    }

    @Test
    @DisplayName("端末の目印: 形が合えば目印、無い・壊れていれば接続元 IP")
    void deviceKeyFallsBackToIp() {
        assertThat(LoginLockService.deviceKeyOf("abcDEF12-_", "10.0.0.1")).isEqualTo("d:abcDEF12-_");
        assertThat(LoginLockService.deviceKeyOf(null, "10.0.0.1")).isEqualTo("ip:10.0.0.1");
        assertThat(LoginLockService.deviceKeyOf("short", "10.0.0.1")).isEqualTo("ip:10.0.0.1");
        assertThat(LoginLockService.deviceKeyOf("has space in it", "10.0.0.1")).isEqualTo("ip:10.0.0.1");
    }

    /** 試験用の進められる時計 */
    static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant start) {
            this.now = start;
        }

        void advance(Duration d) {
            now = now.plus(d);
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("Asia/Tokyo");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
