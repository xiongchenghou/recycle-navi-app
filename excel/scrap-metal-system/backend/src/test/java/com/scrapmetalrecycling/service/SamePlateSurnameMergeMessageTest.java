package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("合併の失敗メッセージは人が読む 1 行にする")
class SamePlateSurnameMergeMessageTest {
    @Test
    void keepsOnlyTheFirstErrorLine() {
        String raw = "### Error querying database.  Cause: org.postgresql.util.PSQLException: ERROR: archived baseline: 退避が無い\n  Where: PL/pgSQL function x\n### SQL: SELECT 1";
        assertThat(SamePlateSurnameMergeService.shortMessage(raw)).isEqualTo("ERROR: archived baseline: 退避が無い");
    }

    @Test
    void truncatesLongTextAndToleratesNull() {
        assertThat(SamePlateSurnameMergeService.shortMessage("x".repeat(500))).hasSize(201).endsWith("…");
        assertThat(SamePlateSurnameMergeService.shortMessage(null)).isEmpty();
        assertThat(SamePlateSurnameMergeService.shortMessage("plain failure")).isEqualTo("plain failure");
    }
}
