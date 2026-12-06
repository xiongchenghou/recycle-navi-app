package com.scrapmetalrecycling.util;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 明細の行数から、正式な伝票を何枚に・何行ずつに分けるか —— <b>切り方の唯一の正本</b>（超 7 行の続き伝票・2026-09-26）。
 *
 * <p>開単頁（分隔線）も内場も {@code GET /slips/continuation-plan} でここを使う。前端に同じ計算を置かない。</p>
 *
 * <h2>大王が定めた切り方</h2>
 * <p>2026-09-23 23:03（Codex 線程 01a0…、総指揮 0 が原話を確認）:
 * 「如果是八行，那你就打一张五行的，跟一张三行的…九行…五行…四行。假设它要是十二行…七行跟五行…
 * 以最少页数为最优先。但如果说这个最小页数它可以用五行五行这种去生成的情况下，你就要以这个每一列最少行数五行为规则」。
 * 2026-09-26 に 0 が 2.3 と 1〜22 行を検算し、最後の 1 枚が薄くならない形へ統一した:</p>
 * <ol>
 *   <li>枚数 p = ceil(n / 7)（枚数最少が最優先。1 枚は {@code MAX_ROWS_PER_SLIP}＝7 行まで）</li>
 *   <li>n &lt; 5p なら、前の各枚 5 行・最後の 1 枚に残り（8→5+3・9→5+4）</li>
 *   <li>n ≥ 5p なら、まず各枚 5 行、余りの n−5p 行を<b>1 枚目から順に</b>足す（1 枚 7 行まで）
 *       （10→5+5・11→6+5・12→7+5・13→7+6・14→7+7・15→5+5+5・16→6+5+5・22→7+5+5+5）</li>
 * </ol>
 * <p>紙の版面（09-18 裁定の 5/6/7 行可変）は変えない。切り方は保存・印刷の時点で決まり、印刷済みの伝票は動かさない。</p>
 */
public final class SlipContinuationPlan {

    /** 1 枚の上限（{@code SlipService.MAX_ITEMS_PER_SLIP} と同じ値。向こうが正本） */
    public static final int MAX_ROWS_PER_SLIP = 7;
    /** できれば 1 枚にこれだけは載せる */
    public static final int PREFERRED_MIN_ROWS = 5;

    private SlipContinuationPlan() {}

    /** @return 各枚の行数（合計は必ず rows）。0 行以下なら空 */
    public static List<Integer> split(int rows) {
        if (rows <= 0) return Collections.emptyList();
        int sheets = (rows + MAX_ROWS_PER_SLIP - 1) / MAX_ROWS_PER_SLIP;
        List<Integer> sizes = new ArrayList<>(sheets);
        if (rows < PREFERRED_MIN_ROWS * sheets) {
            for (int i = 0; i < sheets - 1; i++) sizes.add(PREFERRED_MIN_ROWS);
            sizes.add(rows - PREFERRED_MIN_ROWS * (sheets - 1));
            return sizes;
        }
        for (int i = 0; i < sheets; i++) sizes.add(PREFERRED_MIN_ROWS);
        int extra = rows - PREFERRED_MIN_ROWS * sheets;
        for (int i = 0; extra > 0; i++) {
            int add = Math.min(MAX_ROWS_PER_SLIP - PREFERRED_MIN_ROWS, extra);
            sizes.set(i, sizes.get(i) + add);
            extra -= add;
        }
        return sizes;
    }
}
