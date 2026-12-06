package com.scrapmetalrecycling.util;

/**
 * 1 回の取引（束）の SQL 断片の<b>唯一の出どころ</b>。実付額（{@code CashSpentService}）と対账（{@code CashReconcileService}）が
 * 同じ束の母数（非作廃・印刷済以上）で数えるための部品。
 *
 * <p>束は 2 種類（同じ伝票が両方に属することは無い —— {@code SlipContinuationService.resolveSplitKey} が併用を拒否する）:</p>
 * <ul>
 *   <li>続き伝票: {@code continuation_of_slip_id} が 1 枚目を指す。1 枚目＝束の頭</li>
 *   <li>🔴 拆单（V137 {@code split_group_key}）: 同じ鍵の伝票。頭＝鍵の中で作廃でない<b>最初に保存された</b> 1 枚
 *       （{@code SlipContinuationService.SplitBundle.stampCarrierSlipId} と同じ定義＝開単頁が ¥200 を見せる伝票）。
 *       大王 2026-10-07「拆单仍按一次交易，印纸只收一次」。以前はここに無く、拆単の合計が 5 万を超えても
 *       各枚を単独で判定し、¥200 を引いていなかった（2026-10-12 発見）。</li>
 * </ul>
 *
 * <p>注釈の値はコンパイル時定数でなければならないので、メソッドではなく定数の連結で組む。
 * {@code *_ROOT} は「束の頭の伝票 id」、{@code *_HEAD_OF} は「頭なら NULL、そうでなければ頭の id」
 * （＝旧来の {@code continuation_of_slip_id} 列と同じ意味。Java 側の判定 {@code CashSpentService.stampDeduction} はこれを読む）。</p>
 */
public final class SlipBundleSql {

    private SlipBundleSql() {}

    private static final String SPLIT_HEAD_PREFIX =
            "(SELECT c.id FROM slips c WHERE c.split_group_key = ";
    private static final String SPLIT_HEAD_SUFFIX =
            ".split_group_key AND COALESCE(c.status, 'SAVED') <> 'VOID' ORDER BY c.created_at, c.id LIMIT 1)";

    /** 出納帳の行（別名 cle）の伝票が属する束の頭の伝票 id（自分が頭なら自分） */
    public static final String LEDGER_ROW_ROOT =
            "COALESCE((SELECT COALESCE(r.continuation_of_slip_id, " + SPLIT_HEAD_PREFIX + "r" + SPLIT_HEAD_SUFFIX + ") "
                    + "FROM slips r WHERE r.id = cle.slip_id), cle.slip_id)";

    /** 伝票（別名 s）が属する束の頭の伝票 id */
    public static final String SLIP_ROOT =
            "COALESCE(s.continuation_of_slip_id, " + SPLIT_HEAD_PREFIX + "s" + SPLIT_HEAD_SUFFIX + ", s.id)";

    /** 出納帳の行の伝票が束の頭なら NULL、そうでなければ頭の id */
    public static final String LEDGER_ROW_HEAD_OF = "NULLIF(" + LEDGER_ROW_ROOT + ", cle.slip_id)";

    /** 伝票（別名 s）が束の頭なら NULL、そうでなければ頭の id */
    public static final String SLIP_HEAD_OF = "NULLIF(" + SLIP_ROOT + ", s.id)";

    private static final String MEMBERS_HEAD = "FROM slips b WHERE (b.id = ";
    private static final String MEMBERS_MID = " OR b.continuation_of_slip_id = ";
    private static final String MEMBERS_SPLIT = " OR (b.split_group_key IS NOT NULL AND b.split_group_key = (SELECT k.split_group_key FROM slips k WHERE k.id = ";
    private static final String MEMBERS_TAIL = "))) AND b.status IN ('PRINTED', 'LEDGER_CONFIRMED'))";

    private static final String TOTAL_HEAD = "(SELECT COALESCE(SUM(b.total_amount), 0) ";
    private static final String SIZE_HEAD = "(SELECT COUNT(*) ";

    /** 出納帳の行の束の合計（税込）・枚数 */
    public static final String LEDGER_ROW_BUNDLE_TOTAL =
            TOTAL_HEAD + MEMBERS_HEAD + LEDGER_ROW_ROOT + MEMBERS_MID + LEDGER_ROW_ROOT + MEMBERS_SPLIT + LEDGER_ROW_ROOT + MEMBERS_TAIL;
    public static final String LEDGER_ROW_BUNDLE_SIZE =
            SIZE_HEAD + MEMBERS_HEAD + LEDGER_ROW_ROOT + MEMBERS_MID + LEDGER_ROW_ROOT + MEMBERS_SPLIT + LEDGER_ROW_ROOT + MEMBERS_TAIL;

    /** 伝票の束の合計（税込） */
    public static final String SLIP_BUNDLE_TOTAL =
            TOTAL_HEAD + MEMBERS_HEAD + SLIP_ROOT + MEMBERS_MID + SLIP_ROOT + MEMBERS_SPLIT + SLIP_ROOT + MEMBERS_TAIL;
}
