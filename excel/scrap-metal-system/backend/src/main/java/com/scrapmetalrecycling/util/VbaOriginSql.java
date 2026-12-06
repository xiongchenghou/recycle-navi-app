package com.scrapmetalrecycling.util;

/**
 * 「この伝票は Excel（VBA）同期で生まれたか」の SQL 断片の<b>唯一の置き場</b>（取引履歴改版 2026-10-10・規格 §0.4-2）。
 *
 * <p>判定は {@code vba_sync_logs} に {@code status='CREATED'} の行が在るか。<b>source の条件は付けない</b> ——
 * 同期健康の頁（{@code SyncHealthMapper#findDayStats}）と同じ口径。</p>
 *
 * <p>⚠️ 出納帳の「Excel／Web」札（{@code LedgerAnalyticsMapper#findPendingPrintedPurchases}）は
 * {@code l.source = 'excel-vba'} を<b>足している</b>。こちらが足さない理由は 2 つ:
 * {@code source} は要求が運んでくる値で書き換えられる（{@code SlipService} の同期受け口）／
 * 欠番の復旧（{@code web-recovery}）も CREATED を書くが、これは Excel 側で落ちた番号の復元で
 * Web の受付を通っていない（推定）ので、本人確認の対象外として扱うほうが合う。
 * LedgerAnalyticsMapper は今回変えない（2 つの口径が並ぶことは承知の上）。</p>
 *
 * <p>台帳の {@code origin} は使わない: upsert のたびに {@code EXCLUDED.origin} で上書きされ、
 * 補完（{@code backfillMissing}）は一律 EXCEL と書くため信用できない。</p>
 *
 * <p>MyBatis の注釈に入れるので {@code static final String} の定数式にしてある。</p>
 */
public final class VbaOriginSql {

    private VbaOriginSql() {}

    /** 別名なしの {@code slips}（{@code FROM slips} / MyBatis-Plus の wrapper）に対する EXISTS */
    public static final String CREATED_EXISTS =
            "EXISTS (SELECT 1 FROM vba_sync_logs x WHERE x.slip_no = slips.slip_no AND x.status = 'CREATED')";
}
