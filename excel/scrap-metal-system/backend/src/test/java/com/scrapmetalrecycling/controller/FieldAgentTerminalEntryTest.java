package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.FieldBusinessCodec;
import com.scrapmetalrecycling.service.FieldEntryService;
import com.scrapmetalrecycling.service.FieldProtocolException;
import com.scrapmetalrecycling.service.FieldPlateCandidateService;
import com.scrapmetalrecycling.service.FieldReadService;
import com.scrapmetalrecycling.service.FieldTerminalService;
import com.scrapmetalrecycling.service.FieldUsualProductService;
import com.scrapmetalrecycling.service.FieldProductCategoryService;
import com.scrapmetalrecycling.service.FieldCommonRemarkService;
import com.scrapmetalrecycling.service.RegisteredTerminalService.Choice;
import com.scrapmetalrecycling.util.CounterJoinAttemptLimiter;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.*;

/**
 * 外場の固定端末（DT3）の 3 つの口（{@code /field-agent/enter}・{@code /code}・{@code /enroll}）。
 * どれも資格なしで打てるので、<b>総当たりの数え方</b>と<b>入力の形</b>をここで釘付けする（OCR の
 * {@code CounterAgentTerminalEntryTest} と同じ規則・同じ入れ物）。
 */
@DisplayName("外場: 固定端末の入口（鍵・6 桁・登録）")
class FieldAgentTerminalEntryTest {

    private FieldEntryService entries;
    private CounterJoinAttemptLimiter limiter;
    private FieldAgentController controller;
    private HttpServletRequest http;

    @BeforeEach
    void setup() {
        entries = mock(FieldEntryService.class);
        limiter = new CounterJoinAttemptLimiter();
        controller = new FieldAgentController(mock(FieldTerminalService.class), new FieldBusinessCodec(),
                mock(FieldReadService.class), entries, limiter, mock(FieldPlateCandidateService.class), mock(FieldUsualProductService.class), mock(FieldProductCategoryService.class), mock(FieldCommonRemarkService.class));
        http = mock(HttpServletRequest.class);
        when(http.getRemoteAddr()).thenReturn("10.0.0.1");
    }

    private static byte[] json(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    private static int status(Runnable r) {
        try {
            r.run();
        } catch (FieldProtocolException e) {
            return e.status();
        }
        return 200;
    }

    @Test
    @DisplayName("🔴 外れの 6 桁（404）は数える → 5 回で /code も /enroll も /join も 429")
    void wrongCodesAreCountedAcrossEntryPaths() {
        when(entries.code(anyString())).thenThrow(new FieldProtocolException(404, "NOT_AUTHORIZED"));
        for (int i = 0; i < 5; i++) {
            assertThat(status(() -> controller.code(json("{\"code\":\"000000\"}"), http))).isEqualTo(404);
        }
        assertThat(status(() -> controller.code(json("{\"code\":\"000000\"}"), http))).isEqualTo(429);
        assertThat(status(() -> controller.enroll(json("{\"code\":\"000000\",\"choice\":\"TODAY\",\"name\":\"臨時\"}"), http)))
                .isEqualTo(429);
        assertThat(status(() -> controller.join(json("{\"code\":\"000000\"}"), http))).isEqualTo(429);
        verify(entries, times(5)).code(anyString());
        verify(entries, never()).enroll(any(), any(), any());
    }

    @Test
    @DisplayName("🔴 名前の重複（409）・名前なし（400）は外れとして数えない（正しいコードを持っている）")
    void nameProblemsAreNotCounted() {
        when(entries.enroll(eq("123456"), eq(Choice.REGISTER), anyString()))
                .thenThrow(new FieldProtocolException(409, "DUPLICATE_NAME"));
        for (int i = 0; i < 8; i++) {
            assertThat(status(() -> controller.enroll(json("{\"code\":\"123456\",\"choice\":\"REGISTER\",\"name\":\"外場1\"}"), http)))
                    .isEqualTo(409);
        }
        assertThat(limiter.allowed("10.0.0.1", System.currentTimeMillis())).isTrue();
    }

    @Test
    @DisplayName("🔴 鍵で入る口は数えない（店の中の端末どうしで 6 桁を締め出さない）")
    void keyEntryIsNotRateCounted() {
        when(entries.enterWithKey(anyString())).thenThrow(new FieldProtocolException(401, "NOT_REGISTERED"));
        for (int i = 0; i < 10; i++) {
            assertThat(status(() -> controller.enter(json("{\"terminalKey\":\"term1.x\"}")))).isEqualTo(401);
        }
        assertThat(limiter.allowed("10.0.0.1", System.currentTimeMillis())).isTrue();
    }

    @Test
    @DisplayName("入力の形: choice は REGISTER／TODAY だけ・name は null 可・余計な鍵は 400")
    void enrollSchema() {
        when(entries.enroll(any(), any(), any())).thenReturn(Map.of("state", "WAITING"));
        assertThat(status(() -> controller.enroll(json("{\"code\":\"123456\",\"choice\":\"REKEY\",\"name\":null}"), http))).isEqualTo(400);
        assertThat(status(() -> controller.enroll(json("{\"code\":\"123456\",\"choice\":\"REGISTER\"}"), http))).isEqualTo(400);
        assertThat(status(() -> controller.code(json("{\"code\":\"123456\",\"extra\":1}"), http))).isEqualTo(400);
        assertThat(status(() -> controller.enter(json("{}")))).isEqualTo(400);
        assertThat(status(() -> controller.enroll(json("{\"code\":\"123456\",\"choice\":\"REGISTER\",\"name\":null}"), http))).isEqualTo(200);
        verify(entries).enroll(eq("123456"), eq(Choice.REGISTER), isNull());
        assertThat(status(() -> controller.enroll(json("{\"code\":\"123456\",\"choice\":\"TODAY\",\"name\":\"臨時\"}"), http))).isEqualTo(200);
        verify(entries).enroll("123456", Choice.TODAY, "臨時");
        assertThatThrownBy(() -> controller.enroll(json("{\"code\":\"123456\",\"choice\":\"REGISTER\",\"name\":1}"), http))
                .isInstanceOf(FieldProtocolException.class);
    }
}
