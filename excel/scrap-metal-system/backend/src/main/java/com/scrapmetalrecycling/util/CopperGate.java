package com.scrapmetalrecycling.util;

import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * 「この伝票は金属盗対策法の対象か」を決める唯一の場所。
 *
 * <h2>なぜ分類マスタを見ないか（裁定 21）</h2>
 * V87 の {@code tax_material_classification} を門にしてはいけない。あれは商品主档から来た
 * 控えで、<b>本番実測で 95.3% が UNCLASSIFIED</b>。門にすると銅の取引が大量にすり抜ける。
 * 読むのは <b>{@code slip_items.category}（V12 の挿入時スナップショット）</b>。
 * 品目を改名しても過去の判定が動かないのはこの列のおかげ（{@code MapperSqlScopeTest} が固定）。
 *
 * <h2>門の形（裁定 21）</h2>
 * <b>明細のいずれか 1 行でも銅類なら該当</b>。伝票全体に占める割合では見ない。
 * 裁定 58-1「5kg の銅 + 500kg の鉄でも要る」と、法の単位が「物品」であることに合わせた。
 *
 * <p>⚠️ 法の本文はもっと細かい —— 第 2 条は「<b>物品の重量又は価格の 2 分の 1 以上</b>」を
 * 「主として」と定義し、被覆線は「価格の 2 分の 1 以上を銅が占めることが通常」なので該当する。
 * ここが {@code 線類} を銅側に置いている理由。重量比・価格比の実算までは<b>やらない</b> ——
 * 該当を広めに取る方向の誤差なので、記録が過剰になることはあっても漏れない。</p>
 *
 * <p>⚠️ 分類名は<b>将来は設定画面で編集できるようにする</b>（裁定 21）。今は定数だが、
 * 編集可能にするときは<b>この 1 か所だけ</b>を差し替えればよい形にしてある。</p>
 */
public final class CopperGate {

    /**
     * 本番実測（2026-09-16）で {@code slip_items.category} に実在する値のうち銅側。
     * 実在を確かめた件数: 銅類 214 / 線類 384 / 真鍮類 227 / 砲金類 23 行。
     * 銅側でないものも実在する（鉄類・雑品類・アルミ・ステンレス・バッテリー・
     * パイプ管類・モーター・未分類・タイヤ）—— <b>推測で足さないこと</b>。
     *
     * <p>🔴 {@code 真鍮・砲金} は 10-06 の分類統合で生まれた名前で、ここに無かったため銅の判定から落ちていた
     * （2026-11-06 実測: 2026-10 に 94 枚・2026-11 に 13 枚）。足すのは今後の分だけ（大王 11-05 問答卡）——
     * 既に書いた台帳の行は {@code SlipLegalLedgerService.writeRow} が品目の同じ再保存では変えない。</p>
     */
    public static final Set<String> COPPER_CATEGORIES = Set.of("銅類", "線類", "真鍮類", "砲金類", "真鍮・砲金");

    /** 分類マスタ側の値。{@code category} が空のときの補助にだけ使う（門そのものにはしない） */
    private static final String COPPER_CLASSIFICATION = "COPPER_BASED";

    private CopperGate() {}

    /** 明細 1 行が銅側か。{@code category} を主に見て、無いときだけ分類の控えで補う。 */
    public static boolean isCopperLine(String categorySnapshot, String taxMaterialClassification) {
        String c = normalize(categorySnapshot);
        if (!c.isEmpty()) {
            return COPPER_CATEGORIES.contains(c);
        }
        // category が無い行（統合前の旧表記など）だけ、分類の控えに頼る。
        // ここを先に見てはいけない —— 既定が UNCLASSIFIED なので門が緩む。
        return COPPER_CLASSIFICATION.equalsIgnoreCase(normalize(taxMaterialClassification));
    }

    /** 伝票が該当するか。1 行でも銅側なら true。明細が空なら false（判定材料が無い）。 */
    public static boolean hasCopperLine(Collection<Line> lines) {
        if (lines == null || lines.isEmpty()) {
            return false;
        }
        return lines.stream().anyMatch(l -> l != null && isCopperLine(l.category(), l.classification()));
    }

    /** 該当した分類名を重複なく並べる（台帳の「品目・特徴」欄と、なぜ該当したかの説明に使う） */
    public static List<String> copperCategoriesOf(Collection<Line> lines) {
        if (lines == null) {
            return List.of();
        }
        return lines.stream()
                .filter(l -> l != null && isCopperLine(l.category(), l.classification()))
                .map(l -> normalize(l.category()).isEmpty() ? COPPER_CLASSIFICATION : normalize(l.category()))
                .distinct()
                .sorted()
                .toList();
    }

    private static String normalize(String s) {
        return s == null ? "" : s.trim();
    }

    /** 判定に要るのはこの 2 つだけ。entity を引き込まないので純関数として試験できる。 */
    public record Line(String category, String classification) {
        public static Line of(String category) {
            return new Line(category, null);
        }
    }
}
