package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 🔴 <b>天地 2 枚を、実際に選ばれているエンジンまで届ける</b>（T 読码・2026-09-25 大王「让 1.1 先修」）。
 *
 * <p>{@code IdDocumentOcrService} が注入されるのは {@code @Primary} の {@link RoutingIdDocumentOcrClient}。
 * それが {@code extractOriented} を上書きしていなかったので、正立と 180 度回した 2 枚を渡しても
 * 接口の既定実装に落ち、<b>1 枚目だけ</b>が普通の指示で送られていた ——
 * {@code AnthropicIdDocumentOcrClient.extractOriented}（2 枚用の指示）は一度も走らず、
 * 2026-09-18 の裁定「天地の 2 通りを 1 回で送る」は本番で一度も効いていなかった。
 * 倒立の証件は空欄ではなく<b>筋の通った別人</b>として読まれる。</p>
 *
 * <p>既存の試験で見つからなかった理由: 振り分けの試験は {@code extract} しか叩かず、
 * サービスの試験は mock に {@code thenCallRealMethod} で既定実装を走らせていた。
 * だからここでは<b>Spring に @Primary を解決させ</b>、本当に注入される bean を叩く。</p>
 */
@DisplayName("身分証 OCR: 天地 2 枚が選ばれたエンジンへ届く（@Primary の振り分けを通す）")
class RoutingIdDocumentOcrOrientationTest {

    private static final byte[] UPRIGHT = {1, 2, 3};
    private static final byte[] FLIPPED = {3, 2, 1};

    private final AnthropicIdDocumentOcrClient anthropic = mock(AnthropicIdDocumentOcrClient.class);
    private final GoogleVisionIdDocumentOcrClient google = mock(GoogleVisionIdDocumentOcrClient.class);
    private final IdDocumentOcrProviderService provider = mock(IdDocumentOcrProviderService.class);

    /** 実物と同じく、IdDocumentOcrClient を名乗る bean が 3 つ在る所で @Primary に決めさせる */
    private IdDocumentOcrClient injected() {
        when(anthropic.providerId()).thenReturn(AnthropicIdDocumentOcrClient.ID);
        when(google.providerId()).thenReturn(GoogleVisionIdDocumentOcrClient.ID);
        AnnotationConfigApplicationContext ctx = new AnnotationConfigApplicationContext();
        ctx.registerBean(AnthropicIdDocumentOcrClient.class, () -> anthropic);
        ctx.registerBean(GoogleVisionIdDocumentOcrClient.class, () -> google);
        ctx.registerBean(IdDocumentOcrProviderService.class, () -> provider);
        ctx.register(RoutingIdDocumentOcrClient.class);
        ctx.refresh();
        IdDocumentOcrClient bean = ctx.getBean(IdDocumentOcrClient.class);
        assertThat(bean).as("注入されるのは振り分け（@Primary）").isInstanceOf(RoutingIdDocumentOcrClient.class);
        return bean;
    }

    @Test
    @DisplayName("🔴 Claude が選ばれていれば、2 枚とも Claude の extractOriented へ渡る")
    void bothOrientationsReachClaude() {
        when(provider.current()).thenReturn(AnthropicIdDocumentOcrClient.ID);

        injected().extractOriented(List.of(UPRIGHT, FLIPPED), "image/jpeg");

        verify(anthropic).extractOriented(List.of(UPRIGHT, FLIPPED), "image/jpeg");
        verify(anthropic, never()).extract(any(), any());
        verify(google, never()).extractOriented(any(), any());
    }

    @Test
    @DisplayName("Google が選ばれていれば Google へ渡す（Google は 1 枚目だけを読む —— 振り分けは口を出さない）")
    void bothOrientationsReachGoogleWhenSelected() {
        when(provider.current()).thenReturn(GoogleVisionIdDocumentOcrClient.ID);

        injected().extractOriented(List.of(UPRIGHT, FLIPPED), "image/jpeg");

        verify(google).extractOriented(List.of(UPRIGHT, FLIPPED), "image/jpeg");
        verify(anthropic, never()).extractOriented(any(), any());
    }

    /**
     * 同じ形の再発を止める: 接口に既定実装を足すと、振り分けが上書きし忘れた瞬間に
     * <b>選ばれたエンジンではなく既定実装</b>が走る。例外も試験失敗も出ない。
     */
    @Test
    @DisplayName("振り分けは接口の既定メソッドをすべて自分で転送する（上書き忘れを機械で止める）")
    void routerOverridesEveryDefaultMethod() throws Exception {
        List<Method> defaults = Arrays.stream(IdDocumentOcrClient.class.getMethods())
                .filter(Method::isDefault).toList();
        assertThat(defaults).as("陽性対照: 既定メソッドは現に在る").isNotEmpty();
        for (Method m : defaults) {
            Method impl = RoutingIdDocumentOcrClient.class.getMethod(m.getName(), m.getParameterTypes());
            assertThat(impl.getDeclaringClass())
                    .as(m.getName() + " を振り分けが上書きしていない（既定実装が選ばれたエンジンを素通りする）")
                    .isEqualTo(RoutingIdDocumentOcrClient.class);
        }
    }

    @Test
    @DisplayName("振り分けの戻り値は選ばれたエンジンの答えそのもの（向きの答えを落とさない）")
    void returnsTheEngineAnswer() {
        when(provider.current()).thenReturn(AnthropicIdDocumentOcrClient.ID);
        var fields = new IdDocumentOcrClient.OcrFields("架空 太郎", "東京都", null, null, null, null,
                true, null, null, null, null, 180);
        when(anthropic.extractOriented(List.of(UPRIGHT, FLIPPED), "image/jpeg")).thenReturn(Optional.of(fields));

        var result = injected().extractOriented(List.of(UPRIGHT, FLIPPED), "image/jpeg");

        assertThat(result).isPresent();
        assertThat(result.get().uprightRotationCw()).isEqualTo(180);
    }
}
