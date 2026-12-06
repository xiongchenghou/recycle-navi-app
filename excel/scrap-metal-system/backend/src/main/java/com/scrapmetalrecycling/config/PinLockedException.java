package com.scrapmetalrecycling.config;

/**
 * PIN の設定・変更(`POST /auth/pin`)で「現在の PIN」による本人確認が
 * 総当たり防止のロック中であることを表す。{@code AuthController} が 429 にマッピングする。
 *
 * <p>{@code currentPassword} 側の本人確認はこのロックの影響を受けない
 * （最終査読 Fix 2）。パスワードでの復旧が PIN の誤入力履歴で締め出されては
 * ならないため、この例外は「現PIN」の照合枝でのみ投げる。</p>
 */
public class PinLockedException extends RuntimeException {
    public PinLockedException(String message) {
        super(message);
    }
}
