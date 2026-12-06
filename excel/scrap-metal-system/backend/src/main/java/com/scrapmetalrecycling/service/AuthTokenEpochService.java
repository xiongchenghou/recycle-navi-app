package com.scrapmetalrecycling.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.concurrent.atomic.AtomicLong;

/**
 * JWT の世代（{@code auth_token_epoch}）。
 *
 * <h2>なぜ要るのか</h2>
 * <p>9/1 リセットは operators を {@code TRUNCATE ... RESTART IDENTITY} する。
 * その後 DataInitializer が rika / ryui / makoto を作り直すので、<b>id は 1 から
 * 振り直される</b>。ところが JWT の subject は operator_id なので、
 * リセット前に発行された {@code sub=1} のトークンは、リセット後の<b>別人</b>として
 * 通ってしまう。リセットは JWT_SECRET を回さないし、失効機構も無かった。</p>
 *
 * <p>そこでトークンに世代番号を載せ、DB 側の世代と一致しなければ弾く。
 * リセット事務の中で世代を 1 つ上げれば、発行済みトークンが一斉に無効になる。</p>
 *
 * <h2>古いトークンの扱い</h2>
 * <p>この機構を入れる前に発行されたトークンには世代クレームが無い。
 * 既定の世代は 1 なので、<b>クレーム無し = 世代 1</b> と読む。
 * つまりデプロイした瞬間に全員ログアウトはしないが、リセットで世代が 2 になった
 * 時点で古いトークンも一緒に死ぬ。狙いどおりの挙動。</p>
 *
 * <h2>キャッシュと、その失効の約束（Codex 復審 P1-13）</h2>
 * <p>全リクエストで DB を引くのは無駄なので既定 30 秒だけ持つ。
 * <b>ただしキャッシュは「読めたとき」にしか使わない</b> ——
 * 読めなかったときに古い値を出すのは、リセット済みなのにリセット前の世代を
 * 名乗ることであり、失効させたはずのトークンを蘇らせる。</p>
 *
 * <p>跨インスタンスの失効: 世代はリセット事務の中で +1 される。
 * 他インスタンスは最大 {@code CACHE_MILLIS}（30 秒）遅れて気づく。
 * これがこの機構の失効遅延の上限で、リセット手順の再起動はそれを 0 に近づけるだけの
 * 最適化であって、依存はしていない。</p>
 *
 * <h2>読めないときは<b>倒れる</b>（fail closed）</h2>
 * <p>以前はここで既定値 1 に倒していた。すると
 * 「リセット後（真の世代 = 2）に DB が一時的に落ちる」あるいは
 * 「新しいインスタンスが冷えた状態で起動する」だけで、
 * <b>リセット前の世代 1 のトークンが再び通り、ログインも世代 1 の新トークンを配る</b>。
 * 失効機構が、失効させたいまさにその瞬間に外れる。</p>
 *
 * <p>そこで「表がまだ無い（V44 適用前）」だけを {@code to_regclass} で<b>確証を持って</b>
 * 見分け、それ以外の読み取り失敗は {@link TokenEpochUnavailableException} を投げる。
 * 「確かめられなかった」を「確かめた、問題なし」に化かさない
 * —— リセット前置検査（P1-04）と同じ考え方。</p>
 */
@Service
@Slf4j
public class AuthTokenEpochService {

    /** クレームが無い古いトークンはこの世代とみなす */
    public static final long LEGACY_EPOCH = 1L;
    /** JWT のクレーム名 */
    public static final String CLAIM = "te";

    private static final long CACHE_MILLIS = 30_000L;

    private final JdbcTemplate jdbcTemplate;
    private final AtomicLong cached = new AtomicLong(-1L);
    private final AtomicLong cachedAt = new AtomicLong(0L);

    public AuthTokenEpochService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    /**
     * 現在の世代。
     *
     * @throws TokenEpochUnavailableException 表は在るのに読めなかったとき（<b>倒れる</b>）
     */
    public long current() {
        long now = System.currentTimeMillis();
        long value = cached.get();
        if (value > 0 && now - cachedAt.get() < CACHE_MILLIS) {
            return value;
        }
        // ① 表が「確証を持って無い」のか、「DB に触れない」のかを分ける
        String relation;
        try {
            relation = jdbcTemplate.queryForObject(
                    "SELECT coalesce(to_regclass('public.auth_token_epoch')::text, '-')", String.class);
        } catch (Exception e) {
            throw new TokenEpochUnavailableException(
                    "トークン世代表の有無すら確かめられない: " + e.getMessage(), e);
        }
        if ("-".equals(relation)) {
            // 【復審 002 P1-05】以前はここで legacy 世代 1 に倒していた。
            // だが<b>この実行体は V44/V45 を同梱している</b> —— 表が無いということは
            // DB がコードより古い、つまり移行が流れていない異常な状態であって、
            // 「旧デプロイとの互換」ではない。そこで世代 1 を配ると、
            // リセットで殺したはずのトークンが通る余地を残す。異常は異常として倒す。
            throw new TokenEpochUnavailableException(
                    "auth_token_epoch が存在しない（この実行体は V44/V45 を含むので、"
                            + "移行が適用されていない異常な状態）", null);
        }
        // ② 表は在る。ここから先の失敗は「分からない」であって「1」ではない
        try {
            Long fetched = jdbcTemplate.queryForObject(
                    "SELECT epoch FROM auth_token_epoch WHERE id = 1", Long.class);
            if (fetched == null) {
                throw new TokenEpochUnavailableException(
                        "auth_token_epoch に id=1 の行が無い（世代を判定できない）", null);
            }
            cached.set(fetched);
            cachedAt.set(now);
            return fetched;
        } catch (TokenEpochUnavailableException e) {
            throw e;
        } catch (Exception e) {
            throw new TokenEpochUnavailableException(
                    "トークン世代を読めない: " + e.getMessage(), e);
        }
    }

    /**
     * 世代が読めない。<b>認証を通してはいけない</b>。
     *
     * <p>HTTP では 503 に写す —— 401 だと利用者に「ログインし直せ」と促すことになるが、
     * 実際はこちらの一時故障で、ログインし直しても直らない（ログイン側も同じ理由で倒れる）。</p>
     */
    public static class TokenEpochUnavailableException extends RuntimeException {
        public TokenEpochUnavailableException(String message, Throwable cause) {
            super("トークン世代を確認できない: " + message, cause);
        }
    }

    /** リセットや緊急失効で世代を上げる。上げた瞬間に発行済みトークンが全部無効になる */
    @Transactional
    public long increment(String reason) {
        Long next = jdbcTemplate.queryForObject(
                "UPDATE auth_token_epoch SET epoch = epoch + 1, updated_at = now(), reason = ? "
                        + "WHERE id = 1 RETURNING epoch", Long.class, reason);
        cached.set(next != null ? next : LEGACY_EPOCH);
        cachedAt.set(System.currentTimeMillis());
        log.warn("JWT 世代を上げた（発行済みトークンは全て無効）: epoch={} reason={}", next, reason);
        return next != null ? next : LEGACY_EPOCH;
    }

    /**
     * キャッシュを使わずに読む。
     *
     * <p>価格の管理・発布の入口はこちらを使う（復審 002 P1-05）。
     * リセットは DB の世代を直接上げるので、走っているインスタンスは最大
     * {@code CACHE_MILLIS} のあいだ古い世代を名乗りうる。認証全般では
     * その窓を許容するが、<b>公開価格に触る経路だけは許容しない</b> ——
     * ここで一度でも旧トークンを通すと、官网に出る価格に効いてしまう。</p>
     */
    public long currentFresh() {
        invalidateCache();
        return current();
    }

    /**
     * 世代を 1 つ上げる＝発行済みトークンを全部無効にする（緊急ロック・V219）。
     * 上げた後の世代を返す。呼び出し側はこの値で押した本人の新しいトークンを作る。
     */
    public long bump(String reason) {
        Long next = jdbcTemplate.queryForObject(
                "UPDATE auth_token_epoch SET epoch = epoch + 1, updated_at = ?, reason = ? "
                        + "WHERE id = 1 RETURNING epoch",
                Long.class, java.time.OffsetDateTime.now(), reason);
        invalidateCache();
        // 呼び出し側（緊急ロック・回復コード）は取引の中で上げる。確定前に別の要求が読むと、まだ見えない
        // 新しい世代の代わりに古い世代を最大 CACHE_MILLIS 持ってしまい、切ったはずの端末が 30 秒通る
        // （#1778 A 審査）。確定した直後にもう一度捨てる
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isSynchronizationActive()) {
            org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                    new org.springframework.transaction.support.TransactionSynchronization() {
                        @Override
                        public void afterCommit() {
                            invalidateCache();
                        }
                    });
        }
        if (next == null) {
            throw new TokenEpochUnavailableException("auth_token_epoch に id=1 の行が無い（世代を上げられない）", null);
        }
        return next;
    }

    /** テスト用: キャッシュを捨てる */
    public void invalidateCache() {
        cached.set(-1L);
        cachedAt.set(0L);
    }
}
