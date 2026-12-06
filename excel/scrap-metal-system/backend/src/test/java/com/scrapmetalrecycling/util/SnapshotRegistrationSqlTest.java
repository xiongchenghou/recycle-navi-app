package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import org.junit.jupiter.api.Test;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 印刷控えの登録番号は本文の頭 {@link SnapshotRegistrationSql#HEAD_CHARS} 字の中に書かれる —— を固定する。
 * 崩れると出納帳・法定台帳が「紙に刷った番号」を黙って取りこぼし、顧客マスタの番号へ落ちる。
 */
class SnapshotRegistrationSqlTest {

    private final ObjectMapper mapper = Jackson2ObjectMapperBuilder.json().build();

    @Test
    void 前の項目が全部最大長で全部エスケープされても番号は頭の字数に収まる() throws Exception {
        // 制御文字は \\u0001 の 6 字に化ける —— 1 字が一番長くなる書き方。長さは列の上限（slips.customer_name 100・transaction_address 300）
        SlipPrintDTO dto = SlipPrintDTO.builder()
                .slipNo(Integer.MAX_VALUE)
                .slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 10, 30, 23, 59, 59))
                .customerName("\u0001".repeat(100))
                .transactionAddress("\u0001".repeat(300))
                .customerInvoiceRegistration("T1234567890123")
                .signaturePng(new byte[150_000]) // 署名 PNG（本番平均 70KB）—— base64 で本文の大半を占める
                .build();
        String json = mapper.writeValueAsString(dto);

        int at = json.indexOf("\"customerInvoiceRegistration\"");
        assertThat(at).isPositive();
        assertThat(at + "\"customerInvoiceRegistration\":\"T1234567890123\"".length())
                .as("番号より前に長い項目を足したら SnapshotRegistrationSql.HEAD_CHARS を見直す")
                .isLessThan(SnapshotRegistrationSql.HEAD_CHARS);
    }

    @Test
    void SQL断片は頭だけを切ってから正規表現にかける() {
        String sql = SnapshotRegistrationSql.OPEN + "p.snapshot_json" + SnapshotRegistrationSql.CLOSE;
        assertThat(sql).isEqualTo("substring(left(p.snapshot_json, 4000) from "
                + "'\"customerInvoiceRegistration\"\\s*:\\s*\"([^\"]*)\"')");
    }
}
