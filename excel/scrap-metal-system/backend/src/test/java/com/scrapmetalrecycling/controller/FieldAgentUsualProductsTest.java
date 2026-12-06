package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.FieldBusinessCodec;
import com.scrapmetalrecycling.service.FieldCommonRemarkService;
import com.scrapmetalrecycling.service.FieldEntryService;
import com.scrapmetalrecycling.service.FieldPlateCandidateService;
import com.scrapmetalrecycling.service.FieldProductCategoryService;
import com.scrapmetalrecycling.service.FieldProtocolException;
import com.scrapmetalrecycling.service.FieldReadService;
import com.scrapmetalrecycling.service.FieldTerminalService;
import com.scrapmetalrecycling.service.FieldUsualProductService;
import com.scrapmetalrecycling.util.CounterJoinAttemptLimiter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

/**
 * 「この車のいつもの」の口（{@code GET /field-agent/usual-products}）が {@code v} を service まで運ぶこと。
 * 口径そのもの（小秤・56 日・枚数）は {@code FieldUsualProductServiceIntegrationTest} が本物の表で固定する ——
 * ここは「口が v を落として、12 格を聞いたのに黙って旧い 6 つが返る」を止めるだけ。
 */
@DisplayName("外場: この車のいつもの（v の受け渡し）")
class FieldAgentUsualProductsTest {

    private FieldTerminalService terminals;
    private FieldUsualProductService usual;
    private FieldAgentController controller;

    @BeforeEach
    void setup() {
        terminals = mock(FieldTerminalService.class);
        usual = mock(FieldUsualProductService.class);
        controller = new FieldAgentController(terminals, new FieldBusinessCodec(), mock(FieldReadService.class), mock(FieldEntryService.class),
                new CounterJoinAttemptLimiter(), mock(FieldPlateCandidateService.class), usual, mock(FieldProductCategoryService.class), mock(FieldCommonRemarkService.class));
    }

    private static Map<String, Object> reply(String wire) {
        return Map.of("wireVersion", wire, "vehicle", List.of(), "shop", List.of(FieldUsualProductService.item("7", 40)));
    }

    @Test
    @DisplayName("v=2 は鍵を確かめた後でそのまま service へ渡り、/2 の返事がそのまま出る")
    void versionReachesTheService() {
        when(usual.usual("887", "2")).thenReturn(reply(FieldUsualProductService.WIRE_V2));
        var res = controller.usualProducts("field1.key", "887", "2");
        InOrder order = inOrder(terminals, usual);
        order.verify(terminals).verify("field1.key");
        order.verify(usual).usual("887", "2");
        assertThat(new String(res.getBody(), StandardCharsets.UTF_8)).contains("\"wireVersion\":\"field-usual-products/2\"");
    }

    @Test
    @DisplayName("v を付けない聞き方は null のまま渡る（今の外場は /1 のまま）")
    void noVersionStaysNull() {
        when(usual.usual("887", null)).thenReturn(reply(FieldUsualProductService.WIRE));
        var res = controller.usualProducts("field1.key", "887", null);
        verify(usual).usual("887", null);
        assertThat(new String(res.getBody(), StandardCharsets.UTF_8)).contains("\"wireVersion\":\"field-usual-products/1\"");
    }

    @Test
    @DisplayName("鍵が通らなければ service を呼ばない")
    void badKeyNeverAsks() {
        when(terminals.verify("bad")).thenThrow(new FieldProtocolException(401, "NOT_REGISTERED"));
        assertThatThrownBy(() -> controller.usualProducts("bad", "887", "2")).isInstanceOf(FieldProtocolException.class);
        verifyNoInteractions(usual);
    }
}
