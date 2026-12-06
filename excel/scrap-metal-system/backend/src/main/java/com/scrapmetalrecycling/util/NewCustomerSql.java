package com.scrapmetalrecycling.util;

/**
 * 「新規客（初めてのお客様）」から外す老客の判定の<b>唯一の置き場</b>（2026-10-20 総司令）。
 *
 * <p>Web の伝票は 2026-08-29 からしか無いので、「その客の有効な伝票で最も早いものが今日」だけで
 * 数えると、Excel 時代からの常連も、前から主档がある客も、Web で初めて伝票を切った日に「新規」になる
 * （本番 10-01〜10-20: 517 人のうち 130 人がこれ。123 人は Excel の退避履歴あり・7 人は 03-11 建档）。
 * 次のどれかがあれば老客:</p>
 * <ul>
 *   <li>Excel 時代の取引を退避してある（{@code archived_transactions} ＞ 0 または {@code archived_first_transaction_at} あり・V79）</li>
 *   <li>主档の建档が、最初の来店日（その日の 0 時）より前</li>
 * </ul>
 *
 * <p>使う側は {@code OPEN + 顧客ID の式 + MID + 最初の来店日時の式 + CLOSE} で組む（MyBatis の注釈に入れるので
 * 定数式にしてある）。全体で「老客の印が無い」＝ true。Slack の札・カードの新規客数・営業日報の新規客数は
 * 全部これを通す —— 各所に条件を書き写さない。{@code created_at} が無い主档は建档日では老客にしない。</p>
 */
public final class NewCustomerSql {

    private NewCustomerSql() {}

    public static final String OPEN = "NOT EXISTS (SELECT 1 FROM customers nc WHERE nc.id = ";

    public static final String MID = " AND (COALESCE(nc.archived_transactions, 0) > 0 "
            + "OR nc.archived_first_transaction_at IS NOT NULL OR date_trunc('day', CAST(";

    /**
     * 「建档が最初の来店日の 0 時より前」を {@code 来店日 > 建档} の向きで書く —— {@code <} は MyBatis の
     * {@code <script>}（XML）の中で要素の始まりと読まれて起動時に落ちる（取引履歴の絞り込みは script の中で使う）。
     */
    public static final String CLOSE = " AS timestamp)) > nc.created_at))";
}
