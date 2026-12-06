package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.entity.OperatorProfile;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("人事档案の変更の記録: 変わった項目の名前だけ・値は残さない（V222〔仮番〕）")
class OperatorProfileChangedFieldsTest {

    @Test
    @DisplayName("変わった項目だけを名前で返す・時刻と id は数えない・空文字と null は同じ")
    void onlyChangedFieldNames() {
        OperatorProfile before = new OperatorProfile();
        before.setOperatorId(1L);
        before.setPhone("090-0000-0000");
        before.setAddress("");
        before.setHiredOn(LocalDate.of(2020, 4, 1));
        before.setUpdatedAt(LocalDateTime.of(2026, 1, 1, 0, 0));
        OperatorProfile after = new OperatorProfile();
        after.setOperatorId(1L);
        after.setPhone("090-1111-1111");
        after.setAddress(null);
        after.setHiredOn(LocalDate.of(2020, 4, 1));
        after.setNote("メモ");
        after.setUpdatedAt(LocalDateTime.of(2026, 11, 21, 0, 0));

        assertThat(OperatorController.changedProfileFields(before, after))
                .containsExactlyInAnyOrder("phone", "note");
    }

    @Test
    @DisplayName("初めて保存（前が無い）でも入れた項目だけ・何も変わらなければ空")
    void firstSaveAndNoChange() {
        OperatorProfile p = new OperatorProfile();
        p.setEmail("a@example.test");
        assertThat(OperatorController.changedProfileFields(null, p)).containsExactly("email");
        assertThat(OperatorController.changedProfileFields(p, p)).isEmpty();
    }
}
