package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.dto.PlateHistoryEntry;
import com.scrapmetalrecycling.util.PlateHistoryMerger.Use;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("客が開いた車を 1 台ずつへまとめる")
class PlateHistoryMergerTest {

    private static Use use(String no, String region, String cls, String kana, String at, int n) {
        return new Use(no, region, cls, kana, at, n);
    }

    private static List<String> faces(List<PlateHistoryEntry> cars) {
        return cars.stream().map(c -> c.getPlateRegion() + c.getPlateClass() + c.getPlateKana() + c.getPlateNo()).toList();
    }

    @Test
    @DisplayName("4 項が同じなら 1 台（回数は足す・日付は新しい方）")
    void sameFourFieldsAreOneCar() {
        List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "500", "あ", "2026-10-01", 2),
                use("1234", " 品川", "500", "あ ", "2026-11-01", 3)), null);
        assertThat(cars).hasSize(1);
        assertThat(cars.get(0).getUseCount()).isEqualTo(5);
        assertThat(cars.get(0).getLastUsedAt()).isEqualTo("2026-11-01");
    }

    @Test
    @DisplayName("地名が違えば同じ車号でも別の車")
    void sameNumberOtherRegionIsAnotherCar() {
        List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "500", "あ", "2026-11-01", 1),
                use("1234", "足立", "300", "ら", "2026-10-01", 1)), null);
        assertThat(faces(cars)).containsExactly("品川500あ1234", "足立300ら1234");
    }

    @Test
    @DisplayName("車号だけの記録: 同じ車号の詳細つきが 1 台なら併せる")
    void bareNumberFoldsIntoTheOnlyDetailedCar() {
        List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "500", "あ", "2026-10-01", 2),
                use("1234", "", "", "", "2026-11-01", 3)), null);
        assertThat(faces(cars)).containsExactly("品川500あ1234");
        assertThat(cars.get(0).getUseCount()).isEqualTo(5);
        assertThat(cars.get(0).getLastUsedAt()).isEqualTo("2026-11-01");
    }

    @Test
    @DisplayName("車号だけの記録: 詳細つきが 0 台か複数台なら単独で出す")
    void bareNumberStaysAloneWhenAmbiguous() {
        assertThat(faces(PlateHistoryMerger.merge(List.of(use("8910", null, null, null, "2026-11-01", 1)), null)))
                .containsExactly("8910");
        assertThat(faces(PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "500", "あ", "2026-11-03", 1),
                use("1234", "足立", "300", "ら", "2026-11-02", 1),
                use("1234", "", "", "", "2026-11-01", 1)), null)))
                .containsExactly("品川500あ1234", "足立300ら1234", "1234");
    }

    @Test
    @DisplayName("🔴 一部だけ空の記録: 埋まっている項が矛盾せず、それを含む車が 1 台なら併せる")
    void partialRecordFoldsIntoTheOnlyFullerCar() {
        List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "500", "あ", "2026-10-01", 2),
                use("1234", "品川", "", "", "2026-11-01", 3)), null);
        assertThat(faces(cars)).containsExactly("品川500あ1234");
        assertThat(cars.get(0).getUseCount()).isEqualTo(5);
        assertThat(cars.get(0).getLastUsedAt()).isEqualTo("2026-11-01");
    }

    @Test
    @DisplayName("🔴 一部だけ空の記録と車号だけの記録が重なっても、順に併せて 1 台")
    void partialAndBareFoldInOrder() {
        List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(List.of(
                use("1234", "", "", "", "2026-11-03", 1),
                use("1234", "品川", "", "", "2026-11-02", 1),
                use("1234", "品川", "500", "あ", "2026-11-01", 1)), null);
        assertThat(faces(cars)).containsExactly("品川500あ1234");
        assertThat(cars.get(0).getUseCount()).isEqualTo(3);
    }

    @Test
    @DisplayName("🔴 値が 1 つでも違えば別の車のまま（かな違い・地名違いを併せない・11-04 草稿）")
    void contradictingValuesStaySeparate() {
        assertThat(faces(PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "500", "あ", "2026-11-02", 1),
                use("1234", "品川", "500", "さ", "2026-11-01", 1)), null)))
                .containsExactly("品川500あ1234", "品川500さ1234");
        assertThat(faces(PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "", "", "2026-11-02", 1),
                use("1234", "足立", "500", "あ", "2026-11-01", 1)), null)))
                .containsExactly("品川1234", "足立500あ1234");
        assertThat(faces(PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "300", "", "2026-11-02", 1),
                use("1234", "品川", "500", "あ", "2026-11-01", 1)), null)))
                .as("分類違い").containsExactly("品川3001234", "品川500あ1234");
        assertThat(faces(PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "", "あ", "2026-11-02", 1),
                use("1234", "品川", "500", "さ", "2026-11-01", 1)), null)))
                .as("かな違い").containsExactly("品川あ1234", "品川500さ1234");
        assertThat(faces(PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "", "", "2026-11-02", 1),
                use("5678", "品川", "500", "あ", "2026-11-01", 1)), null)))
                .as("車号違い").containsExactly("品川1234", "品川500あ5678");
    }

    @Test
    @DisplayName("🔴 どの車か決まらない一部空の記録は単独（含む車が 2 台・互いに含まない 2 台）")
    void partialStaysAloneWhenAmbiguous() {
        assertThat(faces(PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "500", "あ", "2026-11-03", 1),
                use("1234", "品川", "300", "さ", "2026-11-02", 1),
                use("1234", "品川", "", "", "2026-11-01", 1)), null)))
                .containsExactly("品川500あ1234", "品川300さ1234", "品川1234");
        assertThat(faces(PlateHistoryMerger.merge(List.of(
                use("1234", "品川", "", "", "2026-11-02", 1),
                use("1234", "", "500", "", "2026-11-01", 1)), null)))
                .containsExactly("品川1234", "5001234");
    }

    @Test
    @DisplayName("🔴 档案が一部だけ空: 含む伝票の車が 1 台ならその車が档案の車")
    void partialArchiveFoldsIntoTheFullerCar() {
        List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(
                List.of(use("1234", "品川", "500", "あ", "2026-11-01", 1)),
                use("1234", "品川", "", "", null, 0));
        assertThat(cars).hasSize(1);
        assertThat(cars.get(0).isRegistered()).isTrue();
    }

    @Test
    @DisplayName("档案の車: 伝票が無くても並ぶ（日付なしは最後）・伝票と同じ車なら印を付けるだけ")
    void archiveCarIsListedAndMarked() {
        List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(
                List.of(use("5678", "足立", "300", "ら", "2026-11-01", 4)),
                use("1234", "品川", "500", "あ", null, 0));
        assertThat(faces(cars)).containsExactly("足立300ら5678", "品川500あ1234");
        assertThat(cars.get(0).isRegistered()).isFalse();
        assertThat(cars.get(1).isRegistered()).isTrue();
        assertThat(cars.get(1).getLastUsedAt()).isNull();

        List<PlateHistoryEntry> same = PlateHistoryMerger.merge(
                List.of(use("1234", "品川", "500", "あ", "2026-11-01", 4)),
                use("1234", "品川", "500", "あ", null, 0));
        assertThat(same).hasSize(1);
        assertThat(same.get(0).isRegistered()).isTrue();
        assertThat(same.get(0).getUseCount()).isEqualTo(4);
    }

    @Test
    @DisplayName("档案が車号だけ: 詳細つきの伝票の車が 1 台ならその車が档案の車")
    void bareArchiveFoldsIntoTheDetailedCar() {
        List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(
                List.of(use("1234", "品川", "500", "あ", "2026-11-01", 1)),
                use("1234", "", "", "", null, 0));
        assertThat(cars).hasSize(1);
        assertThat(cars.get(0).isRegistered()).isTrue();
    }

    @Test
    @DisplayName("0 号（徒歩）・空・0000 は車に数えない／0038 と 38 は同じ車")
    void walkInAndLeadingZeros() {
        List<PlateHistoryEntry> cars = PlateHistoryMerger.merge(List.of(
                use("0", "", "", "", "2026-11-01", 1),
                use("0000", "", "", "", "2026-11-01", 1),
                use("", "", "", "", "2026-11-01", 1),
                use("0038", "", "", "", "2026-11-01", 1),
                use("38", "", "", "", "2026-10-01", 1)),
                use("0", "", "", "", null, 0));
        assertThat(cars).hasSize(1);
        assertThat(cars.get(0).getUseCount()).isEqualTo(2);
    }
}
