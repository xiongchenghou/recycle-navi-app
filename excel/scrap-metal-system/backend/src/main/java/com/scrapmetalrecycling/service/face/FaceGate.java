package com.scrapmetalrecycling.service.face;

import java.util.Comparator;
import java.util.List;

/**
 * 顔で探す前の関所（大王 2026-11-23）: 有効な顔が 1 つ写っている時だけ撮る。それ以外は「どう直すか」を返すだけで、撮らない・探さない。
 *
 * <p>見る順は画面の CHECK と同じ: お一人 → 距離 → 正面 → 明るさ → お顔全体。最初に引っ掛かった 1 つだけを伝える
 * （いっぺんに 3 つ言われても直せない）。</p>
 */
public final class FaceGate {
    private FaceGate() {}

    /** NONE＝枠に顔が無い / TWO＝お二人以上 / FAR＝遠い / SIDE＝横・上下を向いている / DARK＝暗い / MASK＝顔が隠れている / OK＝撮れる */
    public enum Verdict { NONE, TWO, FAR, SIDE, DARK, MASK, OK }

    /**
     * @param minHeight     顔の高さ ÷ 画像の高さ がこれ未満なら「遠い」
     * @param bystanderRatio 一番大きい顔の高さのこの割合に満たない顔は、後ろを通った人として数えない
     * @param maxYaw        左右の向きがこの度数を超えたら「横向き」。45°（大王 2026-11-25・AWS が勧める上限）。
     *                      誤選の守りは照合の 85 点の線と操作員が選ぶ 1 手のまま
     * @param maxPitch      上下の向きの上限。30°（AWS の勧めは下 30°・上 45° だが符号の説明が無いので狭い方で揃える）
     * @param minBrightness これ未満なら「暗い」
     * @param edge          顔の中心が画像の端からこの割合より外なら「枠に無い」
     */
    public record Limits(double minHeight, double bystanderRatio, double maxYaw, double maxPitch, double minBrightness, double edge) {
        public static final Limits DEFAULT = new Limits(0.22, 0.5, 45, 30, 25, 0.15);
    }

    /** 画面の CHECK 5 つ（true＝よし）。顔が無い時は全部 false */
    public record Checks(boolean one, boolean distance, boolean front, boolean light, boolean whole) {
        static final Checks NOTHING = new Checks(false, false, false, false, false);
    }

    public record Result(Verdict verdict, Checks checks) {
        public boolean ok() { return verdict == Verdict.OK; }
    }

    public static Result judge(List<FaceInspector.SeenFace> faces, Limits l) {
        if (faces == null || faces.isEmpty()) return new Result(Verdict.NONE, Checks.NOTHING);
        FaceInspector.SeenFace main = faces.stream().max(Comparator.comparingDouble(FaceInspector.SeenFace::height)).orElseThrow();
        double cx = main.left() + main.width() / 2, cy = main.top() + main.height() / 2;
        if (cx < l.edge() || cx > 1 - l.edge() || cy < l.edge() || cy > 1 - l.edge()) {
            return new Result(Verdict.NONE, Checks.NOTHING);
        }
        long people = faces.stream().filter(f -> f.height() >= main.height() * l.bystanderRatio()).count();
        boolean one = people == 1;
        boolean distance = main.height() >= l.minHeight();
        boolean front = Math.abs(main.yaw()) <= l.maxYaw() && Math.abs(main.pitch()) <= l.maxPitch();
        boolean light = main.brightness() >= l.minBrightness();
        boolean whole = !main.occluded();
        Verdict v = !one ? Verdict.TWO : !distance ? Verdict.FAR : !front ? Verdict.SIDE
                : !light ? Verdict.DARK : !whole ? Verdict.MASK : Verdict.OK;
        return new Result(v, new Checks(one, distance, front, light, whole));
    }
}
