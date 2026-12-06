package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.Optional;

/**
 * 🔴 客が iPad で確認した明細と、伝票の最後の金額が一致しているか（大王 2026-09-27 営業中
 * 「客人确认的金额必须和最终金额一致」・0 経由）。出納帳へ記入・印刷の門が使う唯一の判断。
 *
 * <p>材料は受付の {@code display_json.detailsSync}（サーバだけが書く）:
 * {@code rev}/{@code total} = 最後に送った明細、{@code confirmedRev}/{@code confirmedTotal} = 客が確認した明細、
 * {@code log} = 確認の記録（1 回の確認 = 1 行）。</p>
 *
 * <ul>
 *   <li>一度も確認していない受付・iPad を使っていない伝票は<b>止めない</b>（今までどおり）</li>
 *   <li>新しい明細を送ったのに客がまだ確認していない → 止める</li>
 *   <li>係員が明細を撤回したまま（{@code withdrawnRev}）→ 止める（確認の記録が無くても）</li>
 *   <li>確認した合計と伝票の合計が違う（直したのに送り直していない）→ 止める。
 *       続き伝票（1 つの受付に 2 枚以上）は途中で合計が揃わないので、合計は比べず修訂だけを見る</li>
 * </ul>
 */
public final class CounterDetailsConfirm {

    private CounterDetailsConfirm() {}

    public static final String NOT_RECONFIRMED =
            "お客様が新しい明細をまだ確認していません。iPad で確認していただいてから進めてください";

    public static final String WITHDRAWN =
            "明細を撤回したままです。直した明細を「明細を iPad へ送る」で送ってから進めてください";

    /** 止める理由と、画面に並べる 2 つの金額（客が確認した金額・伝票の金額。分からなければ null） */
    public record Block(String message, Long confirmedTotal, Long slipTotal) {}

    /**
     * @param sync       受付の {@code detailsSync}（無ければ missing node）
     * @param slipCount  この受付に結び付いた伝票の枚数（作廃を除く）
     * @param slipsTotal その合計
     * @return 止める理由。止めないなら empty
     */
    public static Optional<Block> block(JsonNode sync, int slipCount, long slipsTotal) {
        // 🔴 係員が明細を撤回した受付（2026-11-25）。直して送り直すまで、確認の有無に関わらず刷らない・記入しない
        if (sync != null && sync.hasNonNull("withdrawnRev")) {
            return Optional.of(new Block(WITHDRAWN, sync.hasNonNull("confirmedTotal") ? sync.path("confirmedTotal").asLong() : null,
                    slipCount == 1 ? slipsTotal : null));
        }
        if (sync == null || !sync.path("log").isArray() || sync.path("log").isEmpty()) return Optional.empty();
        String rev = sync.path("rev").asText("");
        String confirmedRev = sync.path("confirmedRev").asText("");
        Long confirmed = sync.hasNonNull("confirmedTotal") ? sync.path("confirmedTotal").asLong() : null;
        Long current = slipCount == 1 ? slipsTotal : null;
        if (!rev.isEmpty() && !rev.equals(confirmedRev)) return Optional.of(new Block(NOT_RECONFIRMED, confirmed, current));
        if (slipCount == 1 && confirmed != null && confirmed != slipsTotal) {
            return Optional.of(new Block("お客様が確認した金額（" + yen(confirmed)
                    + "）と伝票の金額（" + yen(slipsTotal) + "）が違います。"
                    + "「明細を送る」でもう一度確認していただいてください", confirmed, current));
        }
        return Optional.empty();
    }

    private static String yen(long v) {
        return (v < 0 ? "¥-" : "¥") + String.format("%,d", Math.abs(v));
    }
}
