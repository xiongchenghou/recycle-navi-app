package com.scrapmetalrecycling.util;

import java.util.regex.Pattern;

/**
 * 台帳 1 行が<b>2 つの法律それぞれに適っているか</b>の自動判定（大王 2026-09-27 10:4x 指示・11:2x 問答卡で措辞確定）。
 * 台帳の PDF・Excel・CSV はこの 1 本だけを読む。
 *
 * <h2>金属盗対策法（盗難特定金属製物品の処分の防止等に関する法律）</h2>
 * <ul>
 *   <li>対象: 明細に銅側（{@link CopperGate}）が 1 行でも在る。金額の門は無い（施行規則 6 条・解釈運用基準 第7の4）</li>
 *   <li>確認済: この取引で顔写真付き証件の提示を受け、<b>有効期限内</b>（第7の3: 期限切れは有効な書類と認めない）</li>
 *   <li>それ以外は要対応（期限切れ・期限を読めない・本日提示なし・記録なし）</li>
 * </ul>
 *
 * <h2>古物営業法</h2>
 * <ul>
 *   <li>対象: 税込 1 万円以上（施行規則 16 条の金額）。<b>鉄・アルミ等のくずも含める</b>（大王 11:2x「都要确认」）。
 *       電線・室外機・ヒートポンプ・グレーチング・オートバイ等は金額によらず対象（同 16 条）</li>
 *   <li>確認済: ① 証件の提示（有効期限内）、または ④ 住所・氏名・職業・年齢の申出＋面前の電子署名
 *       （施行規則 15 条）。<b>証件が期限切れでも ④ が揃えば確認済</b>（大王 11:2x）。法人は職業・年齢を聞かないので署名で足りる</li>
 *   <li>それ以外は要対応</li>
 * </ul>
 *
 * <p>🔴 2 列は<b>各自で判定する</b> —— 期限切れの証件＋署名の便は、古物は確認済・金属盗は要対応になる。</p>
 */
public final class LedgerLawJudgment {

    private LedgerLawJudgment() {}

    public static final String NOT_APPLICABLE = "対象外";
    public static final String CONFIRMED = "対象・確認済";
    public static final String ACTION_NEEDED = "対象・要対応";

    /** 古物営業法 施行規則 16 条: 金額によらず確認が要る品目（品名の控え＝台帳の「品目・数量」で見る） */
    static final Pattern ALWAYS_ANTIQUE_ITEMS =
            Pattern.compile("電線|線|室外機|ヒートポンプ|グレーチング|バイク|オートバイ|自動二輪|原付");

    public static final long ANTIQUE_THRESHOLD_YEN = 10_000L;

    /** 判定と、紙に添える短い理由 */
    public record Verdict(String label, String reason) {
        public boolean alarming() { return ACTION_NEEDED.equals(label); }
    }

    /**
     * 販売伝票の行の金属盗対策法欄・古物営業法欄（大王 2026-11-06 問答卡）。銅の有無に関わらず「売却」とだけ書き、対象とも対象外とも言わない
     * （行政書士の答えが来るまで法律の結論を紙に書かない）。理由の欄は空。
     */
    public static Verdict saleRow() {
        return new Verdict(LedgerRowState.SALE, "");
    }

    /** 適用判断だけを受付と台帳で共有する。未確定明細を対象外とはしない。 */
    public record Applicability(boolean known, boolean theft, boolean antique) {}

    public static boolean antiqueApplicable(long totalAmount, String itemSummary) {
        return totalAmount >= ANTIQUE_THRESHOLD_YEN
                || (itemSummary != null && ALWAYS_ANTIQUE_ITEMS.matcher(itemSummary).find());
    }

    public static Applicability applicability(boolean known, long totalAmount, String itemSummary,
                                               java.util.Collection<CopperGate.Line> lines) {
        return new Applicability(known, known && CopperGate.hasCopperLine(lines),
                known && antiqueApplicable(totalAmount, itemSummary));
    }

    /**
     * @param expiryState       {@code VALID / EXPIRED / UNKNOWN / NONE}
     * @param theftLawCheck     {@code PRESENTED / PRIOR_COPY_NO_PRESENTATION_TODAY / NOT_COMPLETED / null}
     * @param excel             Excel（VBA）経由の伝票か
     */
    public static Verdict theftLaw(boolean copper, String theftLawCheck, String expiryState, boolean excel) {
        if (!copper) return new Verdict(NOT_APPLICABLE, "銅類なし");
        if ("PRESENTED".equals(theftLawCheck)) {
            return switch (expiryState == null ? "NONE" : expiryState) {
                case "VALID" -> new Verdict(CONFIRMED, "証明書提示・有効");
                case "EXPIRED" -> new Verdict(ACTION_NEEDED, "証明書の期限切れ（無効）");
                default -> new Verdict(ACTION_NEEDED, "証明書の期限を確認できない");
            };
        }
        if ("PRIOR_COPY_NO_PRESENTATION_TODAY".equals(theftLawCheck)) {
            return new Verdict(ACTION_NEEDED, "本日の提示なし（既往写し）");
        }
        if ("NOT_COMPLETED".equals(theftLawCheck)) return new Verdict(ACTION_NEEDED, "証明書の提示なし");
        return new Verdict(ACTION_NEEDED, excel ? "Excel経由・記録なし" : "確認の記録なし");
    }

    /**
     * @param antiqueMethod {@code ID_PRESENTED / DECLARATION_AND_SIGNATURE / null}
     * @param signed        この取引の受付で面前署名を受けたか
     */
    public static Verdict antiqueLaw(long totalAmount, String itemSummary, String antiqueMethod,
                                     String expiryState, boolean signed, boolean corporate,
                                     String occupation, Integer age, boolean excel) {
        boolean overThreshold = totalAmount >= ANTIQUE_THRESHOLD_YEN;
        boolean alwaysItem = antiqueApplicable(0, itemSummary);
        if (!overThreshold && !alwaysItem) return new Verdict(NOT_APPLICABLE, "1万円未満");
        String why = overThreshold ? "" : "電線等・";

        // 快署名の確認事実はPCで記録し、この取引へ凍結した資料だけから作る。署名による代用ではない。
        if ("PC_VISIT_VERIFIED".equals(antiqueMethod)) return new Verdict(CONFIRMED, why + "PC当日確認・資料保存");

        /* 🔴 司機直接署名（Q-21・大王 2026-10-07「その場合は確認済みとして扱う」）: 旧写し再利用＋署名のみ。
           申告の頁を通っていないので「申告＋署名」とは名乗らない。署名が在れば確認済み・要対応にしない。 */
        if ("REUSED_FRONT_SIGNATURE_ONLY".equals(antiqueMethod)) {
            return signed ? new Verdict(CONFIRMED, why + "旧写し再利用・署名のみ")
                    : new Verdict(ACTION_NEEDED, why + "旧写し再利用・署名なし");
        }
        /* 予約: 証件なしで署名だけ（skip-id・暫定保留中）。直接署名とは<b>別の判定</b>で、従来の裁定どおり要対応 */
        if ("SIGNATURE_ONLY".equals(antiqueMethod)) return new Verdict(ACTION_NEEDED, why + "証明書なし・署名のみ");

        // ④ 申出＋面前署名。法人は職業・年齢を聞かない（大王 2026-09-26 12:0x）ので署名で足りる。
        // 職業は全員に聞かない（大王 2026-09-29 #444）。職業が空でも欠項に数えない（同日 問答卡「职业空不算缺项」）。
        boolean declarationComplete = corporate || age != null;
        boolean fourth = signed && declarationComplete;

        if ("ID_PRESENTED".equals(antiqueMethod)) {
            if ("VALID".equals(expiryState)) return new Verdict(CONFIRMED, why + "証明書提示");
            if (fourth) return new Verdict(CONFIRMED, why + "証明書期限外・申告＋署名（④）");
            return new Verdict(ACTION_NEEDED, why + ("EXPIRED".equals(expiryState)
                    ? "証明書の期限切れ・署名なし" : "証明書の期限を確認できない"));
        }
        if ("DECLARATION_AND_SIGNATURE".equals(antiqueMethod) || signed) {
            if (declarationComplete) return new Verdict(CONFIRMED, why + "申告＋署名（④）");
            return new Verdict(ACTION_NEEDED, why + "申告＋署名・年齢なし");
        }
        return new Verdict(ACTION_NEEDED, why + (excel ? "Excel経由・記録なし" : "本人確認の記録なし"));
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }
}
