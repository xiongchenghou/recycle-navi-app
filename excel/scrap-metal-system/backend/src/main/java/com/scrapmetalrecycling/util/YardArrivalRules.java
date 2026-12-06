package com.scrapmetalrecycling.util;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * 「まだ伝票になっていない来車」を決める（大王 2026-11-10 問答卡「新开单时自动带出」）。
 *
 * <p>開単はここが返した車の車号・車牌詳細を<b>青い預填</b>として見せる。だから判断は 1 つに寄せてある:
 * <b>迷ったら出さない</b>。出なかった車は今日までと同じく手で打つだけだが、
 * もう伝票になった車が出ると、次の客の伝票に前の客の車号が入る。</p>
 *
 * <ul>
 *   <li>同じ一連番号の読みは 1 台にまとめる（秤に乗る・降りるで何度も写る）</li>
 *   <li>地名・分類番号・かなは<b>多数決</b>（2026-11-23 大王 問答卡「先改程序再开」）: 2 回以上読めて、
 *       ほかの読みを全部足した数の 2 倍以上あれば採る。それ以外は空。1 回だけの読みでは埋めない ——
 *       実測では 1 枚だけの地名は 4 回に 1 回ほど幻（読めない地名を尤もらしい地名で埋める）だった</li>
 *   <li>一連番号は 1 回読めればすぐ出す（同じ問答卡「一连号立刻给」）</li>
 *   <li>その車号の伝票が、最初に写った時刻の {@value #SAME_VISIT_MINUTES} 分前より後に在れば「もう開単した」</li>
 *   <li>操作員が「この車は不要」と外した車号は出さない</li>
 *   <li>今日いちばん最初に写ったのが {@code residentMinutes} 分より前で、それ以降に伝票の無い車号は
 *       「店の車・長く停めている車」として出さない（同じ問答卡「长时间停着的车自动排除」）</li>
 * </ul>
 */
public final class YardArrivalRules {

    /**
     * 伝票のほうが先に出来ていても同じ来場と見なす幅（分）。
     * 伝票を切った後で帰りがけにもう一度写る車を、新しい来車にしないため。
     */
    public static final int SAME_VISIT_MINUTES = 30;

    /** 多数決で採るのに要る読みの数。 */
    public static final int MIN_VOTES = 2;

    private YardArrivalRules() {}

    /**
     * 1 回の読み（{@code yard_vehicle_events} の 1 行）。
     *
     * @param serial   一連番号（{@code plate_no_guess}）。読めていない行はここへ渡さない
     * @param seenAt   サーバが受け取った時刻（代理の時計は信じない）
     * @param hasImage ナンバーの小図が残っているか
     * @param cameraId どのカメラの読みか（{@code nvr-ch6} など）。位置の札に使う。分からなければ null
     */
    public record Sighting(long eventId, String serial, String region, String classNo, String kana,
                           LocalDateTime seenAt, boolean hasImage, String cameraId) {
        public Sighting(long eventId, String serial, String region, String classNo, String kana,
                        LocalDateTime seenAt, boolean hasImage) {
            this(eventId, serial, region, classNo, kana, seenAt, hasImage, null);
        }
    }

    /**
     * 開単へ渡す 1 台。
     *
     * @param id           いちばん新しい読みの id（外す・戻すの宛先）
     * @param full         地名・分類番号・かなが揃っているか（揃っていなければ車号だけ預填する）
     * @param imageEventId 小図を持ついちばん新しい読みの id。無ければ null
     * @param location     いちばん新しい読みを撮ったカメラの場所（{@link YardLocations} の SCALE／GATE／SMALL）。
     *                     分からなければ null（画面は札を出さない）
     */
    public record Arrival(long id, String plateNo, String region, String classNo, String kana, boolean full,
                          LocalDateTime firstSeenAt, LocalDateTime seenAt, Long imageEventId, String location) {
        public Arrival(long id, String plateNo, String region, String classNo, String kana, boolean full,
                       LocalDateTime firstSeenAt, LocalDateTime seenAt, Long imageEventId) {
            this(id, plateNo, region, classNo, kana, full, firstSeenAt, seenAt, imageEventId, null);
        }
    }

    /**
     * @param sightings  窓の中の読み（順不同でよい）
     * @param dismissed  操作員が外した一連番号
     * @param lastSlipAt 一連番号 → その車号の（作廃でない）いちばん新しい伝票の取引時刻
     * @return 新しく写った順
     */
    public static List<Arrival> waiting(List<Sighting> sightings, Set<String> dismissed,
                                        Map<String, LocalDateTime> lastSlipAt) {
        return waiting(sightings, dismissed, lastSlipAt, Map.of(), null);
    }

    /**
     * @param firstSeenToday 一連番号 → 今日いちばん最初に写った時刻（窓の外も含む）。無ければ居座りは見ない
     * @param residentBefore この時刻より前から今日写っていて、それ以降に伝票の無い車号は出さない。null なら見ない
     */
    public static List<Arrival> waiting(List<Sighting> sightings, Set<String> dismissed,
                                        Map<String, LocalDateTime> lastSlipAt,
                                        Map<String, LocalDateTime> firstSeenToday,
                                        LocalDateTime residentBefore) {
        return waiting(sightings, dismissed, lastSlipAt, firstSeenToday, residentBefore, YardLocations.NONE);
    }

    /** @param locations カメラ → 場所。いちばん新しい読みのカメラで札を決める */
    public static List<Arrival> waiting(List<Sighting> sightings, Set<String> dismissed,
                                        Map<String, LocalDateTime> lastSlipAt,
                                        Map<String, LocalDateTime> firstSeenToday,
                                        LocalDateTime residentBefore,
                                        YardLocations locations) {
        Map<String, List<Sighting>> bySerial = new LinkedHashMap<>();
        for (Sighting s : sightings) {
            if (s == null || s.serial() == null || s.serial().isBlank() || s.seenAt() == null) continue;
            bySerial.computeIfAbsent(s.serial(), k -> new ArrayList<>()).add(s);
        }
        Comparator<Sighting> newestFirst =
                Comparator.comparing(Sighting::seenAt).thenComparingLong(Sighting::eventId).reversed();
        List<Arrival> out = new ArrayList<>();
        for (Map.Entry<String, List<Sighting>> entry : bySerial.entrySet()) {
            String serial = entry.getKey();
            if (dismissed != null && dismissed.contains(serial)) continue;
            List<Sighting> group = entry.getValue();
            group.sort(newestFirst);
            Sighting newest = group.get(0);
            LocalDateTime firstSeenAt = group.get(group.size() - 1).seenAt();
            LocalDateTime slipAt = lastSlipAt == null ? null : lastSlipAt.get(serial);
            if (slipAt != null && !slipAt.isBefore(firstSeenAt.minusMinutes(SAME_VISIT_MINUTES))) continue;
            if (isResident(serial, firstSeenAt, slipAt, firstSeenToday, residentBefore)) continue;
            String region = majority(group, Sighting::region);
            String classNo = majority(group, Sighting::classNo);
            String kana = majority(group, Sighting::kana);
            Long imageEventId = group.stream().filter(Sighting::hasImage)
                    .map(Sighting::eventId).findFirst().orElse(null);
            out.add(new Arrival(newest.eventId(), serial, region, classNo, kana,
                    region != null && classNo != null && kana != null,
                    firstSeenAt, newest.seenAt(), imageEventId,
                    locations == null ? null : locations.of(newest.cameraId())));
        }
        out.sort(Comparator.comparing(Arrival::seenAt).thenComparingLong(Arrival::id).reversed());
        return out;
    }

    /**
     * 多数決。いちばん多い値が {@value #MIN_VOTES} 回以上・かつ ほかの値を全部足した数の 2 倍以上なら、それ。
     * 同数・僅差・1 回だけは null（迷ったら出さない）。読めなかった読み（null）は票にしない。
     */
    static String majority(List<Sighting> group, Function<Sighting, String> field) {
        Map<String, Long> counts = group.stream().map(field).filter(Objects::nonNull)
                .collect(Collectors.groupingBy(Function.identity(), LinkedHashMap::new, Collectors.counting()));
        if (counts.isEmpty()) return null;
        long total = counts.values().stream().mapToLong(Long::longValue).sum();
        String best = null;
        long bestCount = 0;
        for (Map.Entry<String, Long> e : counts.entrySet()) {
            if (e.getValue() > bestCount) {
                best = e.getKey();
                bestCount = e.getValue();
            }
        }
        long others = total - bestCount;
        return bestCount >= MIN_VOTES && bestCount >= 2 * others ? best : null;
    }

    /**
     * 店の車・朝から停めている車。今日最初に写ったのが {@code residentBefore} より前で、
     * その後（同じ来場の幅を含む）に伝票が 1 枚も無い。
     */
    private static boolean isResident(String serial, LocalDateTime firstSeenInWindow, LocalDateTime slipAt,
                                      Map<String, LocalDateTime> firstSeenToday, LocalDateTime residentBefore) {
        if (residentBefore == null || firstSeenToday == null) return false;
        LocalDateTime first = firstSeenToday.get(serial);
        if (first == null || first.isAfter(firstSeenInWindow)) first = firstSeenInWindow;
        if (!first.isBefore(residentBefore)) return false;
        return slipAt == null || slipAt.isBefore(first.minusMinutes(SAME_VISIT_MINUTES));
    }
}
