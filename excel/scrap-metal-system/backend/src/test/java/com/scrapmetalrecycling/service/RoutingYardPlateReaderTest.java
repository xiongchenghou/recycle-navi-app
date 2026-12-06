package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Primary;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("看车牌は会社設定で選んだモデルで読む（V234）")
class RoutingYardPlateReaderTest {

    private static final byte[] IMAGE = {1, 2, 3};

    @Test
    @DisplayName("読むたびに設定を引き直す＝同じインスタンスのまま次の 1 枚から切り替わる")
    void switchesOnTheNextReadWithoutRestart() {
        AnthropicYardPlateReader anthropic = mock(AnthropicYardPlateReader.class);
        YardPlateReaderConfigService config = mock(YardPlateReaderConfigService.class);
        when(anthropic.read(any(), any(), any())).thenReturn(Optional.empty());
        when(config.effectiveModel()).thenReturn("claude-haiku-5-5", "claude-sonnet-5-5");
        RoutingYardPlateReader reader = new RoutingYardPlateReader(anthropic, config);

        reader.read(IMAGE, "image/jpeg");
        reader.read(IMAGE, "image/jpeg");

        verify(anthropic).read(IMAGE, "image/jpeg", "claude-haiku-5-5");
        verify(anthropic).read(IMAGE, "image/jpeg", "claude-sonnet-5-5");
    }

    @Test
    @DisplayName("modelId は実際に使うモデル（来場記録の read_model に残る）・鍵の有無は Anthropic に聞く")
    void modelIdAndConfiguredFollowTheSetting() {
        AnthropicYardPlateReader anthropic = mock(AnthropicYardPlateReader.class);
        YardPlateReaderConfigService config = mock(YardPlateReaderConfigService.class);
        when(config.effectiveModel()).thenReturn("claude-sonnet-5-5");
        when(anthropic.isConfigured()).thenReturn(true);
        RoutingYardPlateReader reader = new RoutingYardPlateReader(anthropic, config);

        assertThat(reader.modelId()).isEqualTo("claude-sonnet-5-5");
        assertThat(reader.isConfigured()).isTrue();
        when(anthropic.isConfigured()).thenReturn(false);
        assertThat(reader.isConfigured()).isFalse();
        verify(anthropic, org.mockito.Mockito.never()).read(any(), any());
        verify(config, org.mockito.Mockito.atLeastOnce()).effectiveModel();
    }

    @Test
    @DisplayName("事象の頭で取ったモデルを渡されたら設定を引き直さずそれで読む・空なら設定（Codex P2・#1926）")
    void readsWithTheModelSnapshotTakenAtTheStartOfTheEvent() {
        AnthropicYardPlateReader anthropic = mock(AnthropicYardPlateReader.class);
        YardPlateReaderConfigService config = mock(YardPlateReaderConfigService.class);
        when(anthropic.read(any(), any(), any())).thenReturn(Optional.empty());
        when(config.effectiveModel()).thenReturn("claude-sonnet-5-5");
        RoutingYardPlateReader reader = new RoutingYardPlateReader(anthropic, config);

        reader.read(IMAGE, "image/jpeg", "claude-haiku-5-5");
        verify(anthropic).read(IMAGE, "image/jpeg", "claude-haiku-5-5");
        verify(config, org.mockito.Mockito.never()).effectiveModel();

        reader.read(IMAGE, "image/jpeg", null);
        reader.read(IMAGE, "image/png", " ");
        verify(anthropic).read(IMAGE, "image/jpeg", "claude-sonnet-5-5");
        verify(anthropic).read(IMAGE, "image/png", "claude-sonnet-5-5");
    }

    @Test
    @DisplayName("注入先（看车牌・来場の自動読み取り）が受け取るのはこれ — @Primary を外すと二つの実装で注入が割れる")
    void isPrimary() {
        assertThat(RoutingYardPlateReader.class.isAnnotationPresent(Primary.class)).isTrue();
    }
}
