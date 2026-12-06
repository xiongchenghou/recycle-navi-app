package com.scrapmetalrecycling.util;

/**
 * テストの伝票（{@code slips.is_test}・V123）を数えない条件の<b>唯一の置き場</b>
 * （大王 2026-09-27 01:0x 草稿 G Q1・BOARD #66 部分 2）。
 *
 * <p>🔴 出納帳・税理士 CSV・統計の SQL はここの定数だけを使う。書き写さない ——
 * 守衛 {@code TestSlipScopeGuardTest} が「下書きと作廃を除く集計（{@code NOT IN ('VOID','SAVED')}）は
 * 必ずテストも除く」を全 mapper について見張る。伝票の<b>一覧</b>（見る・刷る）には付けない。</p>
 *
 * <p>MyBatis の注釈に入れるので {@code static final String} の定数式にしてある。</p>
 */
public final class SlipTestScope {

    private SlipTestScope() {}

    /** 別名 {@code s} の slips。例: {@code WHERE ... AND } + {@link #NOT_TEST_S} */
    public static final String NOT_TEST_S = "COALESCE(s.is_test, FALSE) = FALSE";

    /** 別名なしの slips（FROM slips WHERE ...） */
    public static final String NOT_TEST = "COALESCE(is_test, FALSE) = FALSE";

    /**
     * 法定台帳（本人確認記録・{@code slip_legal_ledger}）からテストの伝票を外す（大王 2026-09-27 朝の問答卡）。
     * 別名なしの {@code FROM slip_legal_ledger} で使う。伝票へ戻れない行（{@code slip_id} が NULL）は外さない。
     * 台帳の行そのものは消さない —— 読む側で外すだけ
     */
    public static final String LEDGER_NOT_TEST =
            "NOT EXISTS (SELECT 1 FROM slips ts WHERE ts.id = slip_legal_ledger.slip_id AND ts.is_test)";
}
