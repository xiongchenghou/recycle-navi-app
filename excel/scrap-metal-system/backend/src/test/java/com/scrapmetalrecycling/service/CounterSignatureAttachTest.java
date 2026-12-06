package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 🔴 <b>署名を伝票へ結び付けるとき、客も一緒に入る</b>（2026-09-16）。
 *
 * <h2>直した欠陥</h2>
 *
 * <p>{@code counter_signatures.customer_id} は列も UPDATE 文も在ったのに、
 * <b>唯一の呼び出し点（{@code CounterController}）が {@code null} を渡していた</b>ので、
 * 実運用で永久に NULL だった。</p>
 *
 * <p>今日は誰も困らない（三連票は {@code slip_id} で引くので紙は出る）。
 * 危ないのは<b>その先</b> —— 便 4 の署名別冊が「この客の署名」を数えに来たとき、
 * <b>静かに 0 件</b>が返る。計数型の検査は「異常 0 件」と「そもそも空」を見分けられないので、
 * 画面も検査も全部緑のまま間違う。</p>
 *
 * <h2>直し方は「呼び出し点」ではなく「形」</h2>
 *
 * <p>引数で受け取る限り、次の呼び出し点もまた {@code null} を渡せる。
 * <b>引数を消して受付から導いた</b>ので、いま null を渡す形は書けない。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("署名を伝票へ結び付ける（V94・customer_id の穴）")
class CounterSignatureAttachTest {

    @Mock private JdbcTemplate jdbc;

    private static final UUID SESSION = UUID.fromString("33333333-3333-3333-3333-333333333333");

    private CounterSignatureService service() {
        return new CounterSignatureService(jdbc);
    }

    @Test
    @DisplayName("🔴 客は受付そのものから引く（呼び出し側は渡さない・渡せない）")
    void takesTheCustomerFromTheSession() {
        when(jdbc.queryForList("SELECT id FROM slips WHERE id = ? FOR KEY SHARE", Long.class, 4321L))
                .thenReturn(java.util.List.of(4321L));
        when(jdbc.update(anyString(), any(Object[].class))).thenReturn(1);

        service().attachToSlip(SESSION, 4321L);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc).update(sql.capture(), args.capture());

        assertThat(sql.getValue())
                .as("受付から客を導いていない（また NULL のままになる）")
                .contains("FROM counter_sessions");
        assertThat(sql.getValue())
                .as("既に入っている値を潰している")
                .contains("COALESCE");
        // 受付 id は「客を引く副問い合わせ」と「どの署名か」の 2 か所で要る
        assertThat(args.getValue())
                .as("引数の形が変わっている（副問い合わせに受付 id が渡っていない）")
                .containsExactly(4321L, SESSION, SESSION);
    }

    /**
     * ⚠️ この断言が本体。<b>引数が 3 つに戻ったらコンパイルが通らない</b>ので、
     * 「呼び出し側が null を渡す」形は二度と書けない。
     */
    @Test
    @DisplayName("🔴 引数は 2 つだけ（客を外から渡せる形に戻していない）")
    void theCustomerCannotBePassedIn() throws Exception {
        assertThat(CounterSignatureService.class
                .getMethod("attachToSlip", UUID.class, Long.class))
                .as("attachToSlip(sessionId, slipId) が無い")
                .isNotNull();

        assertThat(java.util.Arrays.stream(CounterSignatureService.class.getMethods())
                .filter(m -> m.getName().equals("attachToSlip"))
                .count())
                .as("客を外から渡せる別の入口が生えている")
                .isEqualTo(1L);
    }

    @Test
    @DisplayName("その受付の署名が無ければ 404（黙って 0 行にしない）")
    void missingSignatureIsNotFound() {
        when(jdbc.queryForList("SELECT id FROM slips WHERE id = ? FOR KEY SHARE", Long.class, 4321L))
                .thenReturn(java.util.List.of(4321L));
        when(jdbc.update(anyString(), any(Object[].class))).thenReturn(0);

        assertThatThrownBy(() -> service().attachToSlip(SESSION, 4321L))
                .isInstanceOf(ResourceNotFoundException.class);
    }
}
