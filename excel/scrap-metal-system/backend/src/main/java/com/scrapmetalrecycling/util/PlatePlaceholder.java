package com.scrapmetalrecycling.util;

/**
 * 「その車号は本当に車の番号か」（便6・裁定 C-3）。
 *
 * <h2>なぜ 1 か所に寄せるのか</h2>
 *
 * <p>現場は昔から「車で来ていない客」に {@code 0} を付けている。ところが
 * <b>Web 側にはその約束が 1 行も無かった</b> —— 後端 454 の .java と前端 832 の
 * .ts/.tsx を走査して「車なし」を意味する記述は <b>0 件</b>（2026-09-19 実測・
 * 陽性対照 {@code plateNo} は後端 47 ファイルで命中）。</p>
 *
 * <p>実測（2026-09-20・本番）: 車号 {@code 0} の顧客は <b>365 人</b>。2 位の車号は 58 人。
 * 6 倍の差そのものが「これは車号ではない」ことの証拠になっている。</p>
 *
 * <p>判断をここ 1 つに置く。画面や SQL に {@code "0".equals(plate)} を散らすと、
 * 将来「車なしの印」が増えたとき片方だけ直る（この仓库が繰り返している形）。</p>
 *
 * <h2>⚠️ 空・NULL は「車なし」ではない</h2>
 *
 * <p>空欄は<b>まだ聞いていない</b>。混ぜると、聞いていない客が
 * 「車で来ていない客」として集計される —— 意味がまるで違う。</p>
 */
public final class PlatePlaceholder {

    private PlatePlaceholder() {
    }

    /**
     * 歴史的に「車で来ていない」を表してきた値。
     *
     * <p>新しく足すときは、それが<b>本当に実在しない車号</b>かを確かめること ——
     * ここへ足した値を持つ客は、候補一覧で「同じ車の人」として数えられなくなる。</p>
     */
    private static final String LEGACY_NO_VEHICLE = "0";

    /**
     * 値そのものから見て、車号ではない印か。
     *
     * <p>V113 以降は {@code customers.plate_is_placeholder} が正本なので、
     * こちらは<b>移行前の行と、外から来た値</b>（VBA 同期・Excel）のための判定。</p>
     */
    public static boolean looksLikePlaceholder(String plateNo) {
        return plateNo != null && LEGACY_NO_VEHICLE.equals(plateNo.trim());
    }

    /**
     * 列の印と値の両方を見て決める。
     *
     * @param flag    {@code customers.plate_is_placeholder}（NULL なら未設定）
     * @param plateNo 車号
     */
    public static boolean isPlaceholder(Boolean flag, String plateNo) {
        if (flag != null) {
            return flag;
        }
        return looksLikePlaceholder(plateNo);
    }

    /**
     * 「同じ車号の人が何人居るか」を数えてよい車号か。
     *
     * <p>🔴 印の付いた車号では数えない。365 人が 1 つの塊として候補に並び、
     * 操作員は口で訊く以外に手が無くなる —— それは「車号で人を絞る」という
     * 仕組みが<b>この客層には効かない</b>ということで、
     * 「同じ車の人が 365 人居ます」と警告するのは<b>嘘</b>になる。</p>
     */
    public static boolean countableAsVehicle(Boolean flag, String plateNo) {
        if (plateNo == null || plateNo.isBlank()) {
            return false;   // 聞いていない車号は数えない（「車なし」とは別の理由で）
        }
        return !isPlaceholder(flag, plateNo);
    }
}
