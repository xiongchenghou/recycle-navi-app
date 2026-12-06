package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * V92: 設定表の値で読み取りエンジンが振り分かること。<b>同じインスタンスのまま</b>切り替わる
 * （＝再起動なしで効く）ことを、設定の戻り値を途中で変えて確かめる。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("身分証 OCR の振り分け（V92）")
class RoutingIdDocumentOcrClientTest {

    @Mock private AnthropicIdDocumentOcrClient anthropic;
    @Mock private GoogleVisionIdDocumentOcrClient google;
    @Mock private IdDocumentOcrProviderService provider;

    private static final byte[] IMG = {1, 2, 3};

    private RoutingIdDocumentOcrClient router() {
        when(anthropic.providerId()).thenReturn("anthropic");
        when(google.providerId()).thenReturn("google");
        return new RoutingIdDocumentOcrClient(anthropic, google, provider);
    }

    @Test
    @DisplayName("既定（anthropic）なら Claude だけが呼ばれる")
    void defaultGoesToAnthropic() {
        when(provider.current()).thenReturn("anthropic");
        RoutingIdDocumentOcrClient r = router();

        r.extract(IMG, "image/jpeg");

        verify(anthropic).extract(IMG, "image/jpeg");
        verify(google, never()).extract(any(), any());
        assertThat(r.providerId()).isEqualTo("anthropic");
    }

    @Test
    @DisplayName("google に切り替えると、同じインスタンスのまま次の呼び出しから Vision へ行く（再起動不要）")
    void switchesWithoutRestart() {
        when(provider.current()).thenReturn("anthropic");
        RoutingIdDocumentOcrClient r = router();
        r.extract(IMG, "image/jpeg");
        verify(anthropic).extract(IMG, "image/jpeg");

        // 陽性対照: 設定だけ変える。ルータは作り直さない
        when(provider.current()).thenReturn("google");
        r.extract(IMG, "image/png");

        verify(google).extract(IMG, "image/png");
        verify(anthropic, never()).extract(IMG, "image/png");
        assertThat(r.providerId()).isEqualTo("google");
    }

    @Test
    @DisplayName("鍵の有無は選ばれたエンジンのものを答える（片方だけ鍵が無い環境）")
    void configuredFollowsTheSelectedEngine() {
        when(anthropic.isConfigured()).thenReturn(true);
        when(google.isConfigured()).thenReturn(false);
        RoutingIdDocumentOcrClient r = router();

        when(provider.current()).thenReturn("anthropic");
        assertThat(r.isConfigured()).isTrue();

        when(provider.current()).thenReturn("google");
        assertThat(r.isConfigured()).isFalse();
    }

    @Test
    @DisplayName("表に無い識別子が来ても読み取りを止めず既定へ倒す")
    void unknownFallsBackToDefault() {
        when(provider.current()).thenReturn("azure");
        when(anthropic.extract(any(), any())).thenReturn(Optional.empty());
        RoutingIdDocumentOcrClient r = router();

        r.extract(IMG, "image/jpeg");

        verify(anthropic).extract(IMG, "image/jpeg");
        verify(google, never()).extract(any(), any());
    }
}
