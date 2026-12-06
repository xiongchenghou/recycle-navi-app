package com.scrapmetalrecycling.util;

/**
 * 「初回／N回目」と「当日の何枚目」を数える伝票の範囲の<b>唯一の置き場</b>（取引履歴改版・D12-10）。
 *
 * <p>作廃は数えない。<b>テストの伝票も数えない</b> —— 数えると、テストで先に作った伝票のせいで
 * 本物の初回の客が「2回目」と出る（逆に、テストの伝票自身が「初回」と出るのも誤り）。
 * 一覧の「初回／N回目」・当日序号・絞り込み「初回の客だけ」は<b>全部この範囲</b>で数え、
 * 画面の数字と絞り込みの結果が食い違わないようにする。</p>
 *
 * <p>MyBatis の注釈に入れるので定数式にしてある（関数にできない）。別名なしと別名 {@code p} の 2 形。
 * 2 つが同じ範囲であることは {@code SlipSequenceSqlTest} が見張る。</p>
 */
public final class SlipSequenceSql {

    private SlipSequenceSql() {}

    /** 別名なしの slips */
    public static final String COUNTED = "COALESCE(status,'SAVED') != 'VOID' AND COALESCE(is_test, FALSE) = FALSE";

    /** 別名 {@code p} の slips（絞り込みの「前に来た伝票があるか」の副問合せ用） */
    public static final String COUNTED_P = "COALESCE(p.status,'SAVED') != 'VOID' AND COALESCE(p.is_test, FALSE) = FALSE";

    /**
     * 初回の客: 数える伝票で、その顧客の最初の 1 枚で、<b>老客の印も無い</b>（{@link NewCustomerSql}:
     * 退避した過去の取引〈V79。無いと退避後に来た常連が全員「初回」になる〉も、この伝票の日より前の建档も無い。
     * 2026-10-20 総司令: Slack・日報の新規客と同じ口径）。
     * 別名なしの外側 {@code slips} に対する条件。
     */
    public static final String FIRST_VISIT =
            "slips.customer_id IS NOT NULL AND (" + COUNTED + ") "
            + "AND " + NewCustomerSql.OPEN + "slips.customer_id" + NewCustomerSql.MID + "slips.transaction_date"
            + NewCustomerSql.CLOSE + " "
            + "AND NOT EXISTS (SELECT 1 FROM slips p WHERE p.customer_id = slips.customer_id AND (" + COUNTED_P + ") "
            + "AND p.slip_no < slips.slip_no)";
}
