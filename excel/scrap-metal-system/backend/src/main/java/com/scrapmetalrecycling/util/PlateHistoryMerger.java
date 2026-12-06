package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.dto.PlateHistoryEntry;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 伝票と档案の車を「1 台ずつ」へまとめる（大王 2026-11-04・D 草稿 PU3HRmBHbqbGJeFVXvphbA）。
 * 地名・分類・かな・車号の 4 項が同じなら同じ車。「品川 1234」と「足立 1234」は別の車。
 * 詳細が一部だけ空の記録（車号だけを含む）は、埋まっている項が全部同じで詳細がより多い車がちょうど 1 台なら併せ、
 * 0 台か複数台なら単独で出す。値が 1 つでも違えば併せない。
 * 0 号（徒歩）は車に数えない。
 */
public final class PlateHistoryMerger {

    private PlateHistoryMerger() {}

    /** 伝票から集めた 1 種類の車。lastUsedAt は YYYY-MM-DD */
    public record Use(String plateNo, String plateRegion, String plateClass, String plateKana,
                      String lastUsedAt, int useCount) {}

    public static List<PlateHistoryEntry> merge(List<Use> uses, Use archive) {
        Map<String, PlateHistoryEntry> cars = new LinkedHashMap<>();
        for (Use use : uses) add(cars, use, false);
        if (archive != null) add(cars, archive, true);
        foldPartialRecords(cars);
        List<PlateHistoryEntry> result = new ArrayList<>(cars.values());
        result.sort(Comparator.comparing(PlateHistoryEntry::getLastUsedAt, Comparator.nullsFirst(Comparator.naturalOrder())).reversed()
                .thenComparing(PlateHistoryEntry::isRegistered, Comparator.reverseOrder()));
        return result;
    }

    private static void add(Map<String, PlateHistoryEntry> cars, Use use, boolean registered) {
        String number = number(use.plateNo());
        if (number.isEmpty()) return;
        String region = text(use.plateRegion());
        String plateClass = text(use.plateClass());
        String kana = text(use.plateKana());
        PlateHistoryEntry car = cars.computeIfAbsent(String.join("|", number, region, plateClass, kana), key -> {
            PlateHistoryEntry fresh = new PlateHistoryEntry();
            fresh.setPlateNo(text(use.plateNo()));
            fresh.setPlateRegion(region);
            fresh.setPlateClass(plateClass);
            fresh.setPlateKana(kana);
            return fresh;
        });
        absorb(car, use.lastUsedAt(), use.useCount(), registered);
    }

    /** 詳細の多い記録から順に併せる（「品川」を「品川 500 あ」へ併せてから、車号だけの記録の行き先を数える） */
    private static void foldPartialRecords(Map<String, PlateHistoryEntry> cars) {
        List<PlateHistoryEntry> partials = cars.values().stream()
                .filter(car -> filledCount(car) < 3)
                .sorted(Comparator.comparingInt(PlateHistoryMerger::filledCount).reversed())
                .toList();
        for (PlateHistoryEntry partial : partials) {
            List<PlateHistoryEntry> fuller = cars.values().stream().filter(car -> covers(car, partial)).toList();
            if (fuller.size() != 1) continue;
            cars.values().removeIf(car -> car == partial);
            absorb(fuller.get(0), partial.getLastUsedAt(), partial.getUseCount(), partial.isRegistered());
        }
    }

    private static boolean covers(PlateHistoryEntry car, PlateHistoryEntry partial) {
        return filledCount(car) > filledCount(partial)
                && number(car.getPlateNo()).equals(number(partial.getPlateNo()))
                && (partial.getPlateRegion().isEmpty() || partial.getPlateRegion().equals(car.getPlateRegion()))
                && (partial.getPlateClass().isEmpty() || partial.getPlateClass().equals(car.getPlateClass()))
                && (partial.getPlateKana().isEmpty() || partial.getPlateKana().equals(car.getPlateKana()));
    }

    private static int filledCount(PlateHistoryEntry car) {
        return (car.getPlateRegion().isEmpty() ? 0 : 1) + (car.getPlateClass().isEmpty() ? 0 : 1) + (car.getPlateKana().isEmpty() ? 0 : 1);
    }

    private static void absorb(PlateHistoryEntry car, String lastUsedAt, int useCount, boolean registered) {
        car.setUseCount(car.getUseCount() + useCount);
        if (registered) car.setRegistered(true);
        if (lastUsedAt != null && (car.getLastUsedAt() == null || lastUsedAt.compareTo(car.getLastUsedAt()) > 0)) {
            car.setLastUsedAt(lastUsedAt);
        }
    }

    /** 比べるときの車号（0038 と 38 は同じ車・0 は徒歩なので空） */
    private static String number(String plateNo) {
        return text(plateNo).replaceFirst("^0+", "");
    }

    private static String text(String value) {
        return value == null ? "" : value.trim();
    }
}
