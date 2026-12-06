package com.scrapmetalrecycling.util;

/**
 * 数量の単位の<b>唯一の SQL 口径</b>（大王 2026-10-09「現在は kg か本しか無く、短期に新しい単位も無い」）。
 *
 * <p>伝票明細の単位が空なら、品名に「タイヤ」を含むときは「本」、それ以外は「kg」とみなす。明示された単位（「本」を含む）は変えない。
 * 以前は空の単位を「単位未記録」の第三の類に分け、数量・金額・単価の平均から外していた。そうしない。
 * フロントの {@code snapshotUnit()}（{@code utils/slipItemSummary.ts}）と同じ判断で、<b>見せ方・計算だけ</b>。DB は 1 行も書き換えない。</p>
 *
 * <p>明細の行が無い（LEFT JOIN で {@code si.id} が NULL）ときだけ NULL のまま返す
 * （「明細なしの伝票」を、単位 kg・数量 0 の行にしてしまわないため）。使う側の別名は {@code si} を前提にする。</p>
 */
public final class UnitSql {
    private UnitSql() {}

    /** si.unit を空白（半角・全角）で刈り、空なら品名で kg／本。si.id が無ければ NULL */
    public static final String EFFECTIVE_UNIT =
            "CASE WHEN si.id IS NULL THEN NULL ELSE COALESCE(NULLIF(BTRIM(si.unit, E' \\t\\n\\r\\f\\013　'), ''), "
                    + "CASE WHEN COALESCE(si.product_name,'') LIKE '%タイヤ%' THEN '本' ELSE 'kg' END) END";

    /** unit 列が無い古い退避スキーマ（V40 より前）用: 単位の記録が無いので、品名だけで kg／本 */
    public static final String EFFECTIVE_UNIT_WITHOUT_UNIT_COLUMN =
            "CASE WHEN si.id IS NULL THEN NULL ELSE "
                    + "CASE WHEN COALESCE(si.product_name,'') LIKE '%タイヤ%' THEN '本' ELSE 'kg' END END";
}
