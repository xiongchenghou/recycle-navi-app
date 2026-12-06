package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

class V89MigrationTest {

    private static final Path MIGRATION = Path.of(
            "src/main/resources/db/migration/V89__bank_payment_reconciliation.sql");

    @Test
    void keepsReconciliationAppendOnlyAndSeparateFromPaymentFacts() throws IOException {
        String sql = Files.readString(MIGRATION);
        assertThat(sql)
                .contains("CREATE TABLE purchase_payment_reconciliations")
                .contains("REFERENCES purchase_payments(id) ON DELETE RESTRICT")
                .contains("difference_amount = statement_amount - system_amount")
                .contains("outcome IN ('MATCHED', 'DIFFERENCE')")
                .doesNotContain("UPDATE purchase_payments")
                .doesNotContain("ALTER TABLE purchase_payments");
    }
}
