package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.service.ArchiveSchemaRegistry;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers(disabledWithoutDocker = true)
@DisplayName("ArchiveSchemaRegistry: 実 DB の pg_namespace から退避日を出す")
class ArchiveSchemaRegistryIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("registry_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void connect() {
        DriverManagerDataSource ds = new DriverManagerDataSource(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        jdbc = new JdbcTemplate(ds);
    }

    @Test
    void picksOnlyWellFormedArchiveSchemas() {
        ArchiveSchemaRegistry before = new ArchiveSchemaRegistry(jdbc);
        assertThat(before.cutoffDate()).isEmpty();

        jdbc.execute("CREATE SCHEMA archive_20250901");
        jdbc.execute("CREATE SCHEMA archive_20260901");
        jdbc.execute("CREATE SCHEMA archive_tmp");          // 規約外 → 無視
        ArchiveSchemaRegistry after = new ArchiveSchemaRegistry(jdbc);
        assertThat(after.schemas()).containsExactly("archive_20250901", "archive_20260901");
        assertThat(after.cutoffDate()).contains(LocalDate.of(2026, 9, 1));
        assertThat(after.isArchivedMonth(2026, 8)).isTrue();
        assertThat(after.isArchivedMonth(2026, 9)).isFalse();
    }
}
