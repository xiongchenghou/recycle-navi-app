package com.scrapmetalrecycling.exception;

/**
 * 伝票の楽観ロック競合（V17/UPD）: {@code updateById} が 0 行を返した。
 *
 * <p>IllegalStateException のサブクラスなので GlobalExceptionHandler で 409 に写像される。
 * 専用型にしている理由は「型で選別したい呼び出し元」がいるため —
 * {@code SlipService.batchVoid} は他の例外は握って続行するが、競合だけは
 * 全体を巻き戻す（skip すると同一トランザクション内で既に実行済みの出納帳取消が
 * コミットされ、伝票状態と分裂する）。</p>
 *
 * <p>SlipService と CashManagementService の両方がこれを投げる。
 * 以前 CashManagementService は素の IllegalStateException を投げており、
 * batchVoid の型選別が CMS 側の競合（記帳取消中の updateById=0）だけ素通しし、
 * rollback-only 化された事務が最後に UnexpectedRollbackException(500) で死んでいた。</p>
 */
public class SlipConflictException extends IllegalStateException {
    public SlipConflictException(String message) {
        super(message);
    }
}
