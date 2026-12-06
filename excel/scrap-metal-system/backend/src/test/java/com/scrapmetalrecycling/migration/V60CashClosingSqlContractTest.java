package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("V60 cash closing SQL source contract")
class V60CashClosingSqlContractTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("resource exists: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    @Test
    @DisplayName("schema.sql tail is a byte-identical V60 mirror")
    void schemaTailExactlyMirrorsV60() throws IOException {
        String migration = load("/db/migration-v60/V60__three_account_cash_closing.sql");
        String schema = load("/schema.sql");

        assertThat(schema).endsWith(migration);
    }

    @Test
    @DisplayName("root state is initial-only and server business date has no database default")
    void immutableRootAndBusinessDateContractsAreExplicit() throws IOException {
        String migration = load("/db/migration-v60/V60__three_account_cash_closing.sql");

        assertThat(migration)
                .contains("business_date     DATE NOT NULL,")
                .doesNotContain("business_date     DATE NOT NULL DEFAULT CURRENT_DATE")
                .contains("CONSTRAINT ck_cash_count_session_status CHECK (\n        status = 'OPEN'")
                .contains("CONSTRAINT ck_cash_variance_status CHECK (status = 'OPEN')")
                .contains("CONSTRAINT ck_restricted_envelope_state CHECK (state = 'SEALED')")
                .doesNotContain("uk_cash_count_one_open_session");
    }

    @Test
    @DisplayName("repository defaults to Flyway-only without a project SQL-init override bridge")
    void repositoryDefaultsToFlywayOnlyWithoutProjectOverrideBridge() throws IOException {
        String properties = load("/application.properties");
        String deployGuide = Files.readString(Path.of("../DEPLOY.md"), StandardCharsets.UTF_8);

        assertThat(properties)
                .contains("spring.sql.init.mode=never")
                .doesNotContain("SQL_INIT_MODE");
        assertThat(deployGuide)
                .contains("Flyway 是唯一 DDL 事实源")
                .doesNotContain("SQL_INIT_MODE")
                .doesNotContain("V1~V16")
                .doesNotContain("当前生产库停留在 V10")
                .doesNotContain("当前生产 = `23`")
                .doesNotContain("生产已在 V10");
    }
}
