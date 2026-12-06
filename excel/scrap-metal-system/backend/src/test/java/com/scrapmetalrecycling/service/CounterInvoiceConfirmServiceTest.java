package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/** 屋号 PR-B2: iPad「資料の確認」の登録番号の确认（D 草稿 v2 ③・大王 10-31）。 */
@DisplayName("登録番号の确认: 出すかどうか・客の答え・档案への記録")
class CounterInvoiceConfirmServiceTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    private static Map<String, Object> customer(String kind, String number, String confirmed) {
        Map<String, Object> m = new HashMap<>();
        m.put("customer_kind", kind);
        m.put("invoice_registration", number);
        m.put("invoice_registration_confirmed_number", confirmed);
        return m;
    }

    @Test
    @DisplayName("個人事業主・正しい形の番号・客がまだその番号を確かめていないときだけ出す")
    void needsConfirm() {
        assertThat(CounterInvoiceConfirmService.needsConfirm(customer("SOLE_PROPRIETOR", "T9234567890123", null))).isEqualTo("T9234567890123");
        // 店員が番号を直した → 新しい番号でもう一度
        assertThat(CounterInvoiceConfirmService.needsConfirm(customer("SOLE_PROPRIETOR", "T9234567890123", "T1111111111111"))).isEqualTo("T9234567890123");
        assertThat(CounterInvoiceConfirmService.needsConfirm(customer("SOLE_PROPRIETOR", "T9234567890123", "T9234567890123"))).isNull();
        assertThat(CounterInvoiceConfirmService.needsConfirm(customer("SOLE_PROPRIETOR", null, null))).isNull();
        assertThat(CounterInvoiceConfirmService.needsConfirm(customer("SOLE_PROPRIETOR", "9234567890123", null))).isNull();
        assertThat(CounterInvoiceConfirmService.needsConfirm(customer("INDIVIDUAL", "T9234567890123", null))).isNull();
        assertThat(CounterInvoiceConfirmService.needsConfirm(customer("CORPORATE", "T9234567890123", null))).isNull();
        assertThat(CounterInvoiceConfirmService.needsConfirm(customer(null, "T9234567890123", null))).isNull();
    }

    @Test
    @DisplayName("PC が個人名義で渡した・人が決まらない受付には号码块を出さない（DB を読まない）")
    void stampSkips() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        ObjectNode display = JSON.createObjectNode().put("slipNamePersonal", true);
        display.putObject(CounterInvoiceConfirmService.KEY).put("number", "T9234567890123");
        CounterInvoiceConfirmService.stamp(jdbc, display, 5L);
        assertThat(display.has(CounterInvoiceConfirmService.KEY)).isFalse();
        ObjectNode none = JSON.createObjectNode();
        none.putObject(CounterInvoiceConfirmService.KEY).put("number", "T9234567890123");
        CounterInvoiceConfirmService.stamp(jdbc, none, null);
        assertThat(none.has(CounterInvoiceConfirmService.KEY)).isFalse();
        verify(jdbc, never()).execute(any(org.springframework.jdbc.core.ConnectionCallback.class));
    }

    @Test
    @DisplayName("答えは号码块を出した受付の CONFIRMED / DENIED だけ残す")
    void sanitize() {
        ObjectNode shown = JSON.createObjectNode();
        shown.putObject(CounterInvoiceConfirmService.KEY).put("number", "T9234567890123").put("customerId", 5);
        ObjectNode ok = JSON.createObjectNode().put("invoiceAnswer", "DENIED");
        CounterInvoiceConfirmService.sanitize(ok, shown);
        assertThat(ok.path("invoiceAnswer").asText()).isEqualTo("DENIED");
        ObjectNode bad = JSON.createObjectNode().put("invoiceAnswer", "MAYBE");
        CounterInvoiceConfirmService.sanitize(bad, shown);
        assertThat(bad.has("invoiceAnswer")).isFalse();
        ObjectNode notShown = JSON.createObjectNode().put("invoiceAnswer", "CONFIRMED");
        CounterInvoiceConfirmService.sanitize(notShown, JSON.createObjectNode());
        assertThat(notShown.has("invoiceAnswer")).isFalse();
    }

    @Test
    @DisplayName("CONFIRMED は確かめた番号を残す・DENIED は残さない・テストの受付は書かない（どちらも渡した番号のままの顧客だけ）")
    void record() {
        ObjectNode display = JSON.createObjectNode();
        display.putObject(CounterInvoiceConfirmService.KEY).put("number", "T9234567890123").put("customerId", 5);
        LocalDateTime now = LocalDateTime.of(2026, 10, 31, 14, 22);

        JdbcTemplate confirmed = mock(JdbcTemplate.class);
        CounterInvoiceConfirmService.record(confirmed, display, JSON.createObjectNode().put("invoiceAnswer", "CONFIRMED"), false, now);
        verify(confirmed).update(eq("UPDATE customers SET invoice_registration_confirmed_number=?, invoice_registration_answer=?, "
                + "invoice_registration_answered_at=? WHERE id=? AND invoice_registration=?"),
                eq("T9234567890123"), eq("CONFIRMED"), eq(now), eq(5L), eq("T9234567890123"));

        JdbcTemplate denied = mock(JdbcTemplate.class);
        CounterInvoiceConfirmService.record(denied, display, JSON.createObjectNode().put("invoiceAnswer", "DENIED"), false, now);
        verify(denied).update(eq("UPDATE customers SET invoice_registration_answer=?, invoice_registration_answered_at=? "
                + "WHERE id=? AND invoice_registration=?"), eq("DENIED"), eq(now), eq(5L), eq("T9234567890123"));

        JdbcTemplate test = mock(JdbcTemplate.class);
        CounterInvoiceConfirmService.record(test, display, JSON.createObjectNode().put("invoiceAnswer", "CONFIRMED"), true, now);
        verify(test, never()).update(anyString(), any(Object[].class));
    }
}
