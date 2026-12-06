package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * トークン世代の fail-closed（Codex 復審 P1-13）。
 *
 * <h2>直した穴</h2>
 * <p>読めないときに既定値 1 へ倒していた。すると<b>リセット後（真の世代 = 2）に
 * DB が一時的に落ちる</b>、あるいは<b>新しいインスタンスが冷えた状態で起動する</b>だけで、
 * リセット前の世代 1 のトークンが再び通り、ログインも世代 1 の新しいトークンを配る。
 * 失効機構が、失効させたいまさにその瞬間に外れていた。</p>
 *
 * <p>「表がまだ無い（V44 適用前）」だけは {@code to_regclass} で<b>確証を持って</b>見分け、
 * それ以外の読み取り失敗は例外にする。</p>
 */
@DisplayName("トークン世代: 読めないときは倒れる（fail closed）")
class AuthTokenEpochFailClosedTest {

    private JdbcTemplate jdbc;
    private AuthTokenEpochService service;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        service = new AuthTokenEpochService(jdbc);
    }

    private void tableExists() {
        when(jdbc.queryForObject(contains("to_regclass"), eq(String.class)))
                .thenReturn("auth_token_epoch");
    }

    @Test
    @DisplayName("表があって読めれば、その世代を返す")
    void readsEpochWhenAvailable() {
        tableExists();
        when(jdbc.queryForObject(contains("SELECT epoch"), eq(Long.class))).thenReturn(2L);

        assertThat(service.current()).isEqualTo(2L);
    }

    @Test
    @DisplayName("【復審 002 P1-05】表が無いのも<b>異常</b>として倒れる（legacy 1 を配らない）")
    void missingTableAlsoFailsClosed() {
        // この実行体は V44/V45 を同梱している。表が無い＝DB がコードより古い異常な状態であって、
        // 「旧デプロイとの互換」ではない。ここで世代 1 を配ると、
        // リセットで殺したはずのトークンが通る余地が残る。
        when(jdbc.queryForObject(contains("to_regclass"), eq(String.class))).thenReturn("-");

        assertThatThrownBy(() -> service.current())
                .isInstanceOf(AuthTokenEpochService.TokenEpochUnavailableException.class)
                .hasMessageContaining("移行が適用されていない");
    }

    @Test
    @DisplayName("【復審 002 P1-05】currentFresh はキャッシュを使わない（リセット直後の 30 秒窓を消す）")
    void currentFreshBypassesCache() {
        tableExists();
        when(jdbc.queryForObject(contains("SELECT epoch"), eq(Long.class))).thenReturn(1L, 2L);

        assertThat(service.current()).isEqualTo(1L);
        assertThat(service.current()).as("TTL 内はキャッシュ").isEqualTo(1L);
        assertThat(service.currentFresh()).as("価格経路は必ず読み直す").isEqualTo(2L);
    }

    @Test
    @DisplayName("【本丸】表はあるのに読めない → 例外（既定 1 に倒さない）")
    void readFailureFailsClosed() {
        tableExists();
        when(jdbc.queryForObject(contains("SELECT epoch"), eq(Long.class)))
                .thenThrow(new DataAccessResourceFailureException("DB down"));

        assertThatThrownBy(() -> service.current())
                .isInstanceOf(AuthTokenEpochService.TokenEpochUnavailableException.class)
                .hasMessageContaining("トークン世代を確認できない");
    }

    @Test
    @DisplayName("【本丸】表の有無すら確かめられない（接続不能）→ 例外")
    void cannotEvenCheckTableFailsClosed() {
        when(jdbc.queryForObject(contains("to_regclass"), eq(String.class)))
                .thenThrow(new DataAccessResourceFailureException("connection refused"));

        assertThatThrownBy(() -> service.current())
                .isInstanceOf(AuthTokenEpochService.TokenEpochUnavailableException.class);
    }

    @Test
    @DisplayName("id=1 の行が無い → 例外（世代を判定できない）")
    void missingRowFailsClosed() {
        tableExists();
        when(jdbc.queryForObject(contains("SELECT epoch"), eq(Long.class))).thenReturn(null);

        assertThatThrownBy(() -> service.current())
                .isInstanceOf(AuthTokenEpochService.TokenEpochUnavailableException.class)
                .hasMessageContaining("id=1 の行が無い");
    }

    @Test
    @DisplayName("【本丸】リセット後に DB が落ちても、古い世代を名乗らない（キャッシュを出さない）")
    void staleCacheIsNeverServedOnFailure() {
        tableExists();
        when(jdbc.queryForObject(contains("SELECT epoch"), eq(Long.class))).thenReturn(2L);
        assertThat(service.current()).isEqualTo(2L);   // 一度は成功してキャッシュに載る

        service.invalidateCache();                      // 30 秒経った状態を作る
        when(jdbc.queryForObject(contains("SELECT epoch"), eq(Long.class)))
                .thenThrow(new DataAccessResourceFailureException("DB down"));

        // 古い 2 を返すのではなく倒れる。
        // 「2 を返す」でも今回は正しく見えるが、リセット直後に落ちた場合は
        // 古い値＝失効前の世代になり、殺したはずのトークンが蘇る
        assertThatThrownBy(() -> service.current())
                .isInstanceOf(AuthTokenEpochService.TokenEpochUnavailableException.class);
    }

    @Test
    @DisplayName("冷えたインスタンスが DB 障害中に起動しても legacy 1 を配らない")
    void coldStartDuringOutageFailsClosed() {
        // キャッシュ無し + 表の確認が失敗 = 何も分からない状態
        when(jdbc.queryForObject(contains("to_regclass"), eq(String.class)))
                .thenThrow(new DataAccessResourceFailureException("cold start, DB down"));

        assertThatThrownBy(() -> new AuthTokenEpochService(jdbc).current())
                .isInstanceOf(AuthTokenEpochService.TokenEpochUnavailableException.class);
    }
}
