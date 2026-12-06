package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V221: 緊急ロックの特別アカウントを admin に決める（裁定 300・大王 2026-11-21 問答卡「就用老的 admin」）。
 *
 * <p>試験 DB には移行の時点で admin が居ないので、移行の SQL 原文を「admin が居る／居ない／停止中／ADMIN でない／
 * 外した付与がある」それぞれの状態で実 DB に流し、付くのは有効な ADMIN の admin だけ・外した付与は生き返らない
 * ことを確かめる。毎回 ROLLBACK するので他の試験に残らない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("V221: 緊急ロックの特別アカウント＝有効な ADMIN の admin だけに付く（実 DB）")
class V221EmergencyLockGrantIntegrationTest {

    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");

    private static String migrationSql() throws Exception {
        try (InputStream in = V221EmergencyLockGrantIntegrationTest.class
                .getResourceAsStream("/db/migration/V221__emergency_lock_grant_admin.sql")) {
            assertThat(in).as("V221 の移行ファイルが在ること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    /** admin を（指定があれば）作り、移行を流して、有効な EMERGENCY_LOCK の付与先を数える。最後に ROLLBACK */
    private int grantsAfterMigration(String role, Boolean active, boolean revokedBefore) throws Exception {
        try (Connection c = DriverManager.getConnection(PG.getJdbcUrl(), PG.getUsername(), PG.getPassword())) {
            c.setAutoCommit(false);
            try (Statement s = c.createStatement()) {
                s.executeUpdate("DELETE FROM operator_capabilities WHERE capability = 'EMERGENCY_LOCK'");
                s.executeUpdate("DELETE FROM operators WHERE login_code = 'admin'");
                if (role != null) {
                    try (PreparedStatement p = c.prepareStatement(
                            "INSERT INTO operators(name, login_code, password_hash, role, active, must_change_password) "
                                    + "VALUES ('admin', 'admin', 'x', ?, ?, true)")) {
                        p.setString(1, role);
                        p.setBoolean(2, active);
                        p.executeUpdate();
                    }
                }
                if (revokedBefore) {
                    s.executeUpdate("INSERT INTO operator_capabilities(login_code, capability, revoked_at, note) "
                            + "VALUES ('admin', 'EMERGENCY_LOCK', now(), 'test: 外した付与')");
                }
                s.execute(migrationSql());
                s.execute(migrationSql()); // 2 回流しても 1 行のまま（ON CONFLICT）
                try (ResultSet r = s.executeQuery("SELECT count(*) FROM operator_capabilities "
                        + "WHERE login_code = 'admin' AND capability = 'EMERGENCY_LOCK' AND revoked_at IS NULL")) {
                    r.next();
                    return r.getInt(1);
                }
            } finally {
                c.rollback();
            }
        }
    }

    @Test
    @DisplayName("有効な ADMIN の admin には 1 行だけ付く（2 回流しても 1 行）")
    void grantsActiveAdmin() throws Exception {
        assertThat(grantsAfterMigration("ADMIN", true, false)).isEqualTo(1);
    }

    @Test
    @DisplayName("admin が居ない・停止中・ADMIN でない環境では 1 行も入らず、移行も落ちない")
    void skipsWhenAdminIsMissingInactiveOrNotAdmin() throws Exception {
        assertThat(grantsAfterMigration(null, null, false)).as("居ない").isZero();
        assertThat(grantsAfterMigration("ADMIN", false, false)).as("停止中").isZero();
        assertThat(grantsAfterMigration("OPERATOR", true, false)).as("ADMIN でない").isZero();
    }

    @Test
    @DisplayName("一度外した付与（revoked_at あり）は生き返らせない")
    void doesNotReviveRevokedGrant() throws Exception {
        assertThat(grantsAfterMigration("ADMIN", true, true)).isZero();
    }
}
