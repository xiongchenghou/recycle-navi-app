package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.service.CounterQuickVisitService;
import com.scrapmetalrecycling.service.CounterSessionService;

import java.util.List;

/**
 * 取引履歴の「証件」列の 8 態（大王 2026-10-10 v8 草稿・D11・規格 §3.3）を決める SQL の<b>唯一の置き場</b>。
 *
 * <p>🔴 一覧の DTO・小図の端点・（後続の）絞り込み・統計・CSV はこの {@link #STATE} だけを使う。
 * 書き写さない —— 態の順や谓詞が 2 か所でずれると、一覧で「既往」と出た伝票が絞り込みで「この取引」に数えられる。</p>
 *
 * <h2>判定の順（先に当たった物が勝つ）</h2>
 * <ol>
 *   <li>{@code SALE} … 販売伝票は本人確認の対象外</li>
 *   <li>台帳（{@code slip_legal_ledger}・伝票ごとに 1 行）が在る伝票だけ、次の順で見る:
 *     <ol>
 *       <li>{@code REUSED} … 受付が<b>前回の写しを複製した</b>預かり（{@code attached_by_name} が
 *           {@link CounterSessionService#REUSED_FRONT_MARK}・台帳自身の判定と同じ）。
 *           加えて確認方法が {@code REUSED_FRONT_SIGNATURE_ONLY}（司機直接署名・Q-21）の伝票も既往に数える ——
 *           2026-10-10 に実装を読んで確かめた限り、司機直接署名の複製（{@code CounterStoredFrontDocumentService#copyDriver}）も
 *           同じ印を書くので通常は印で当たる。印を<b>書き忘れた将来の経路</b>や、預かりの行が後で消えた伝票でも
 *           「本日提示」へ倒れないよう、確認方法でも拾う（D の追記 2026-10-10）</li>
 *       <li>{@code THIS_SLIP} … この取引で読んだ証件の表が台帳に凍結されている</li>
 *       <li>{@code CORP_QUICK} … 法人の快速受付。台帳の確認方法が {@code PC_VISIT_VERIFIED}、または
 *           受付の控え（{@code slip_visit_verifications}）の {@code receptionMode} が {@code CORPORATE_QUICK}。
 *           ⚠️ 控えは<b>普通の受付でも</b>書かれる（{@code CounterSessionService} の snapshot は販売以外の全伝票で呼ばれ、
 *           {@code receptionMode} は受付自身の形式）。行の有無だけで見ると「普通の受付で証件を読まなかった」伝票が法人に化ける</li>
 *       <li>{@code EXCEL} … {@link VbaOriginSql#CREATED_EXISTS}</li>
 *       <li>{@code ON_FILE} … 顧客の控え（{@code customer_id_documents}）に表が在る。法人はどの担当者の表でもよい。
 *           テストの写しは数えない（{@code is_test} は NOT NULL・V123）</li>
 *       <li>{@code NONE} … どれでもない</li>
 *     </ol>
 *   </li>
 *   <li>{@code UNKNOWN} … 台帳の行がまだ無い（書き込み失敗から補完までの間）。「無い」と言わない</li>
 * </ol>
 *
 * <p>外側の表は<b>別名なしの {@code slips}</b>（{@code FROM slips} / MyBatis-Plus の wrapper）。
 * 中の別名を {@code l2}・{@code i2} にしてあるのは、一覧の SQL の外側の JOIN（{@code l}・{@code i}）と見間違えないため。</p>
 *
 * <p>MyBatis の注釈（{@code <script>} 込み）に入れるので {@code static final String} の定数式にしてある。
 * だから受付の印も文字列で書き写さず、定数を連結する —— 印に引用符が混ざると SQL が壊れるので
 * {@code SlipIdEvidenceSqlTest} が見張る。</p>
 */
public final class SlipIdEvidenceSql {

    private SlipIdEvidenceSql() {}

    public static final String SALE = "SALE";
    public static final String REUSED = "REUSED";
    public static final String THIS_SLIP = "THIS_SLIP";
    public static final String CORP_QUICK = "CORP_QUICK";
    public static final String EXCEL = "EXCEL";
    public static final String ON_FILE = "ON_FILE";
    public static final String NONE = "NONE";
    public static final String UNKNOWN = "UNKNOWN";

    /** 8 態の全部（表示・CSV・守衛の母数） */
    public static final List<String> ALL = List.of(THIS_SLIP, REUSED, ON_FILE, NONE, CORP_QUICK, SALE, EXCEL, UNKNOWN);

    /** 小図を出せる態。それ以外は端点が 1 枚も読まない */
    public static final List<String> WITH_IMAGE = List.of(THIS_SLIP, REUSED, ON_FILE);

    /** 司機直接署名（V138）。旧写し再利用・署名のみ */
    public static final String REUSED_SIGNATURE_ONLY_METHOD = "REUSED_FRONT_SIGNATURE_ONLY";

    /** 証件の 8 態。別名なしの {@code slips} の 1 行につき 1 つの文字列 */
    public static final String STATE =
            "CASE WHEN COALESCE(slips.slip_type,'PURCHASE') = 'SALE' THEN 'SALE' "
            + "ELSE COALESCE(("
            + "SELECT CASE "
            + "WHEN l2.antique_check_method = '" + REUSED_SIGNATURE_ONLY_METHOD + "' "
            + "OR (l2.id_front_intake_id IS NOT NULL AND i2.attached_by_name = '"
            + CounterSessionService.REUSED_FRONT_MARK + "') THEN 'REUSED' "
            + "WHEN l2.id_front_intake_id IS NOT NULL THEN 'THIS_SLIP' "
            + "WHEN l2.antique_check_method = 'PC_VISIT_VERIFIED' "
            + "OR EXISTS (SELECT 1 FROM slip_visit_verifications v WHERE v.slip_id = slips.id "
            + "AND jsonb_extract_path_text(v.snapshot_json,'receptionMode') = '"
            + CounterQuickVisitService.QUICK + "') THEN 'CORP_QUICK' "
            + "WHEN " + VbaOriginSql.CREATED_EXISTS + " THEN 'EXCEL' "
            + "WHEN slips.customer_id IS NOT NULL AND EXISTS (SELECT 1 FROM customer_id_documents d "
            + "WHERE d.customer_id = slips.customer_id AND d.side = 'FRONT' AND NOT d.is_test) THEN 'ON_FILE' "
            + "ELSE 'NONE' END "
            + "FROM slip_legal_ledger l2 "
            + "LEFT JOIN customer_id_document_intake i2 ON i2.id = l2.id_front_intake_id "
            + "WHERE l2.slip_id = slips.id), 'UNKNOWN') END";
}
