package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Q-21: 司機（担当者）を載せた受付は、その司機がその会社のものでなければ出せない（DB なしの単体試験） */
@DisplayName("受付の担当者の門（会社の司機だけ）")
class CounterContactGateTest {
    private static ObjectNode display(String json) throws Exception {
        return (ObjectNode) new ObjectMapper().readTree(json);
    }
    /** 門の SQL は「生きている方の id」（合併済みなら残した方・V189）を 0 件か 1 件で返す */
    private JdbcTemplate jdbcReturning(Long... liveIds) {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(anyString(), eq(Long.class), any(Object[].class))).thenReturn(java.util.List.of(liveIds));
        return jdbc;
    }

    @Test @DisplayName("担当者を載せていなければ何も聞かない")
    void noContactNoQuery() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        CounterContactGate.require(jdbc, display("{\"partyKind\":\"CORPORATE\"}"), 7L);
        verify(jdbc, never()).queryForList(anyString(), eq(Long.class), any(Object[].class));
    }

    @Test @DisplayName("その会社の担当者（1 件一致）は通す")
    void ownContactPasses() throws Exception {
        assertThatCode(() -> CounterContactGate.require(jdbcReturning(31L), display("{\"contact\":{\"id\":31}}"), 7L))
            .doesNotThrowAnyException();
    }

    @Test @DisplayName("画面を開いた後に合併された司機は止めず、残した方の id に差し替えて通す（V189・宁可记错也不能挡营业）")
    void mergedContactFollowsKeeper() throws Exception {
        ObjectNode shown = display("{\"contact\":{\"id\":32,\"name\":\"山田\"}}");
        CounterContactGate.require(jdbcReturning(31L), shown, 7L);
        assertThat(shown.path("contact").path("id").asLong()).isEqualTo(31L);
        assertThat(shown.path("contact").path("name").asText()).isEqualTo("山田");
    }

    @Test @DisplayName("🔴 他社の担当者・存在しない担当者（0 件）は断る")
    void foreignOrMissingContactRefused() {
        assertThatThrownBy(() -> CounterContactGate.require(jdbcReturning(), display("{\"contact\":{\"id\":33}}"), 7L))
            .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("このお客様のもの");
    }

    @Test @DisplayName("🔴 顧客が決まっていない・id が不正なら DB を見るまでもなく断る")
    void noCustomerOrBadIdRefused() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        assertThatThrownBy(() -> CounterContactGate.require(jdbc, display("{\"contact\":{\"id\":31}}"), null))
            .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CounterContactGate.require(jdbc, display("{\"contact\":{\"id\":0}}"), 7L))
            .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CounterContactGate.require(jdbc, display("{\"contact\":{\"id\":-5}}"), 7L))
            .isInstanceOf(IllegalArgumentException.class);
        verify(jdbc, never()).queryForList(anyString(), eq(Long.class), any(Object[].class));
    }

    @Test @DisplayName("id の無い contact（null など）は従来どおり通す（担当者を載せない受付）")
    void contactWithoutIdIsIgnored() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        CounterContactGate.require(jdbc, display("{\"contact\":null}"), 7L);
        CounterContactGate.require(jdbc, display("{\"contact\":{\"name\":\"x\"}}"), 7L);
    }
}
