package com.scrapmetalrecycling.util;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.ToDoubleFunction;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * カメラごとに「ナンバーがいつも写る所」を覚える（大王 2026-12-16 問答卡「记住位置＋修毛病（推荐）」）。
 *
 * <p>本番 12-08〜12-15 の 8 日で、大秤の前後のカメラともナンバーの位置は画面の 2 割弱に集まっていた。
 * そこだけを原寸で読めば、全景より安く・速く・字も潰れない。外れた車は隣の写りの全景が拾う。</p>
 *
 * <p>覚えるのは<b>全景で読めた位置だけ</b>（窓の中で読めた位置を足すと、窓が自分を正しいと言い続けて狭くなる）。
 * メモリだけ・車牌の字は持たない。再起動の直後は {@code seed}（実測の初期値）を使い、{@link #MIN} 件たまれば
 * 覚えたほうへ替わる＝カメラの向きが変わっても自分で直る。錠は持たない（呼ぶ側の錠の中で使う）。</p>
 */
public final class YardPlateUsualSpot {

    static final int KEEP = 80;
    static final int MIN = 10;
    /** 両端から外す割合（道の端に停めた 1 台のために窓を広げない） */
    static final double TRIM = 0.02;
    static final double PAD = 0.02;
    /** 窓がこれより広いなら全景を読むのと変わらない＝使わない */
    static final double MAX_AREA = 0.35;
    /** 枠がこれより窓の縁に近ければ、ナンバーが窓で切れているかもしれない */
    static final double EDGE = 0.01;

    private static final Pattern SEED = Pattern.compile("([1-8]):(\\d(?:\\.\\d+)?),(\\d(?:\\.\\d+)?),(\\d(?:\\.\\d+)?),(\\d(?:\\.\\d+)?)");

    private final Map<Integer, double[]> seeds = new HashMap<>();
    private final Map<Integer, Deque<double[]>> seen = new HashMap<>();

    /**
     * 再起動直後の窓 "2:左,上,右,下;7:…"（画面に対する割合）。
     *
     * @return 形が正しければ true。空は「初期値なし」で正しい。1 つでも悪ければ何も入れず false
     */
    public boolean seed(String spec) {
        seeds.clear();
        if (spec == null || spec.isBlank()) return true;
        Map<Integer, double[]> in = new HashMap<>();
        for (String p : spec.replace(" ", "").split(";", -1)) {
            Matcher m = SEED.matcher(p);
            if (!m.matches()) return false;
            double[] w = new double[4];
            for (int i = 0; i < 4; i++) w[i] = Double.parseDouble(m.group(i + 2));
            if (!usable(w) || in.put(Integer.parseInt(m.group(1)), w) != null) return false;
        }
        seeds.putAll(in);
        return true;
    }

    /** 全景で番号まで読めたときの枠を 1 件足す */
    public void learn(int channel, double[] box) {
        Deque<double[]> q = seen.computeIfAbsent(channel, k -> new ArrayDeque<>());
        q.addLast(box.clone());
        if (q.size() > KEEP) q.removeFirst();
    }

    /** いつもの所（左・上・右・下の割合）。分からない・広すぎるなら空＝全景を読む */
    public Optional<double[]> window(int channel) {
        Deque<double[]> q = seen.get(channel);
        if (q == null || q.size() < MIN) return Optional.ofNullable(seeds.get(channel)).map(double[]::clone);
        List<double[]> all = List.copyOf(q);
        double[] w = {
                Math.max(0, at(all, b -> b[0], TRIM) - PAD), Math.max(0, at(all, b -> b[1], TRIM) - PAD),
                Math.min(1, at(all, b -> b[2], 1 - TRIM) + PAD), Math.min(1, at(all, b -> b[3], 1 - TRIM) + PAD)};
        return usable(w) ? Optional.of(w) : Optional.empty();
    }

    /**
     * 窓の中の枠（窓に対する割合）が窓の縁に掛かっているか。ナンバーが途中で切れた絵の番号は信用しない
     * （「12-34」の右が切れて「12-3」と読む）。画面そのものの端は切れていても全景と同じなので数えない
     */
    public static boolean cutOff(double[] window, double[] box) {
        return box != null && ((box[0] <= EDGE && window[0] > 0) || (box[1] <= EDGE && window[1] > 0)
                || (box[2] >= 1 - EDGE && window[2] < 1) || (box[3] >= 1 - EDGE && window[3] < 1));
    }

    private static boolean usable(double[] w) {
        return w[0] >= 0 && w[1] >= 0 && w[2] <= 1 && w[3] <= 1 && w[2] > w[0] && w[3] > w[1]
                && (w[2] - w[0]) * (w[3] - w[1]) <= MAX_AREA;
    }

    private static double at(List<double[]> all, ToDoubleFunction<double[]> side, double q) {
        double[] v = all.stream().mapToDouble(side).sorted().toArray();
        return v[(int) Math.round(q * (v.length - 1))];
    }
}
