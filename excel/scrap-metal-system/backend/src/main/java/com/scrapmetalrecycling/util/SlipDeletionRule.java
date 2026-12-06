package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.entity.Slip;

import java.util.List;
import java.util.stream.Collectors;

/**
 * 物理削除してよい伝票の判定（大王 2026-11-05 問答卡）。
 *
 * <p>印刷した伝票（印刷取消の後も含む）は作廃までで、物理削除しない。印刷していない伝票は今まで通り消せる。
 * 番号はどちらも回収しない（欠番のまま）。</p>
 *
 * <p>🔴 <b>監査だけでは判定できない</b>。Excel から来た伝票には PRINT の監査が無く（本番実測 11-05: 作廃 1400 枚は
 * printed_at と previous_status だけが印刷を語る）、逆に printed_at は印刷取消で消える。だから
 * 「どれか 1 つでも印刷を語っていたら印刷済み」とする。控えのスナップショットは証拠にしない
 * （印刷を飛ばした保存でも作られる・同じ実測で SAVED 15 枚に在る）。</p>
 */
public final class SlipDeletionRule {

    private static final List<String> PRINTED_STATUSES = List.of("PRINTED", "LEDGER_CONFIRMED");
    private static final int LISTED_NOS = 5;

    private SlipDeletionRule() {
    }

    /** 伝票の列だけで分かる分（一覧で 1 枚ずつ問い合わせないため。監査だけが語る伝票は後端の検査で止まる） */
    public static boolean printedByColumns(Slip slip) {
        return slip.getPrintedAt() != null
                || slip.getDeductionLockedAt() != null
                || slip.getPreviousStatus() != null && PRINTED_STATUSES.contains(slip.getPreviousStatus());
    }

    /**
     * @param hasPrintRecord PRINT の監査・成功の印刷記録・受理された代理印刷のどれかが在る
     *                       （{@code SlipMapper#hasPrintRecord}）
     */
    public static boolean wasPrinted(Slip slip, boolean hasPrintRecord) {
        return hasPrintRecord || printedByColumns(slip);
    }

    public static String refusal(Integer slipNo) {
        return String.format("No.%s は印刷した伝票なので物理削除できません。作廃のまま残ります（台帳の行も残ります）。", slipNo);
    }

    /** 一括は 1 枚でも当たれば 1 枚も消さない。どの伝票を外せばよいかを言う */
    public static String batchRefusal(List<Integer> printedNos) {
        String listed = printedNos.stream().limit(LISTED_NOS).map(n -> "No." + n).collect(Collectors.joining("、"));
        String more = printedNos.size() > LISTED_NOS ? " ほか " + (printedNos.size() - LISTED_NOS) + " 枚" : "";
        return "印刷した伝票は物理削除できません（" + listed + more + "）。選択から外してください（1 枚も削除していません）。";
    }
}
