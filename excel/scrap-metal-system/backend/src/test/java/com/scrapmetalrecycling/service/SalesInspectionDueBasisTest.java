package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

/** 入金予定日の出どころ（約束した日／人が変えた日／系統が仮に置いた日）。売鉄記録 v7・線主 11-11 */
class SalesInspectionDueBasisTest {

    private static final LocalDate SHIP = LocalDate.of(2026, 11, 4);

    @Test
    @DisplayName("期日が無ければ null・人が変えた印が最優先・次に買主の締め支払日")
    void manualAndTermsComeFirst() {
        assertThat(SalesInspectionService.dueBasisOf(null, SHIP, true, true, true)).isNull();
        assertThat(SalesInspectionService.dueBasisOf(LocalDate.of(2026, 12, 31), SHIP, true, true, true)).isEqualTo("MANUAL");
        assertThat(SalesInspectionService.dueBasisOf(LocalDate.of(2026, 12, 31), SHIP, true, false, true)).isEqualTo("TERMS");
    }

    @Test
    @DisplayName("条件が無いときは日付の事実で決める: 翌月末・伝票日＋30 日・どちらでもなければ OTHER（仮にしない）")
    void defaultsAreRecognisedByTheDate() {
        assertThat(SalesInspectionService.dueBasisOf(LocalDate.of(2026, 12, 31), SHIP, true, false, false)).isEqualTo("NEXT_MONTH_END");
        assertThat(SalesInspectionService.dueBasisOf(LocalDate.of(2026, 12, 4), SHIP, true, false, false)).isEqualTo("PLUS_30");
        assertThat(SalesInspectionService.dueBasisOf(LocalDate.of(2026, 12, 4), SHIP, false, false, false)).isEqualTo("PLUS_30");
        assertThat(SalesInspectionService.dueBasisOf(LocalDate.of(2026, 12, 20), SHIP, true, false, false)).isEqualTo("OTHER");
        assertThat(SalesInspectionService.dueBasisOf(LocalDate.of(2026, 12, 20), null, true, false, false)).isEqualTo("OTHER");
    }

    @Test
    @DisplayName("1/29 の伝票は翌月末と＋30 日が同じ 2/28 になる: 買主が分かれば翌月末・分からない出荷は＋30 日（実際に通った枝）")
    void collisionFollowsTheBranchActuallyTaken() {
        LocalDate ship = LocalDate.of(2027, 1, 29);
        LocalDate due = LocalDate.of(2027, 2, 28);
        assertThat(SalesInspectionService.dueBasisOf(due, ship, true, false, false)).isEqualTo("NEXT_MONTH_END");
        assertThat(SalesInspectionService.dueBasisOf(due, ship, false, false, false)).isEqualTo("PLUS_30");
    }
}
