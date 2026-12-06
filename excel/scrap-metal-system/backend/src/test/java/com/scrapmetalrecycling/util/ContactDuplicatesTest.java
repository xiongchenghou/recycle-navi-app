package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.ContactDuplicates.Person;
import com.scrapmetalrecycling.util.ContactDuplicates.Reason;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/** 司機名簿の「可能重複」（2026-10-31 司機管理 V12）。⚠️ @Nested を使わない（この仓库では走らない） */
@DisplayName("ContactDuplicates — 同じ会社の司機名簿で多分同じ人")
class ContactDuplicatesTest {

    private static final LocalDate B1 = LocalDate.of(1990, 1, 2);
    private static final LocalDate B2 = LocalDate.of(1971, 5, 5);

    @Test
    @DisplayName("Cools の形: 3 人×2 行がそれぞれ 1 組になり、他の人は混ざらない")
    void 三人二行() {
        var found = ContactDuplicates.find(List.of(
                new Person(21, "架空 一郎", null, Set.of("h1")),
                new Person(40, "架空 一郎", B1, Set.of("h1")),
                new Person(23, "合成 二郎", B1, Set.of()),
                new Person(62, "合成　二郎", B1, Set.of()),
                new Person(65, "高田 三郎", B2, Set.of()),
                new Person(99, "髙田 三郎", B2, Set.of()),
                new Person(70, "別人 花子", B1, Set.of("h9"))));
        assertThat(found.get(21L).others()).containsExactly(40L);
        assertThat(found.get(21L).reason()).isEqualTo(Reason.DOC_NO);
        assertThat(found.get(62L).others()).containsExactly(23L);
        assertThat(found.get(62L).reason()).isEqualTo(Reason.NAME);
        assertThat(found.get(99L).others()).containsExactly(65L);
        assertThat(found).doesNotContainKey(70L);
    }

    @Test
    @DisplayName("同姓同名でも生年月日が両方あって違えば別人（出さない）")
    void 生年月日が違えば別人() {
        assertThat(ContactDuplicates.find(List.of(
                new Person(1, "架空 太郎", B1, Set.of()),
                new Person(2, "架空 太郎", B2, Set.of())))).isEmpty();
    }

    @Test
    @DisplayName("証件番号が同じなら氏名の読みが違っても同じ人・空の番号は数えない・姓だけでは結ばない")
    void 証件番号() {
        var found = ContactDuplicates.find(List.of(
                new Person(1, "架空 太郎", B1, Set.of("h1", "")),
                new Person(2, "架空", B1, Set.of("h1")),
                new Person(3, "架空 次郎", B1, Set.of(""))));
        assertThat(found.get(1L).others()).containsExactly(2L);
        assertThat(found).doesNotContainKey(3L);
    }

    @Test
    @DisplayName("A＝B（番号）・B＝C（氏名）なら 3 人で 1 組")
    void 推移() {
        var found = ContactDuplicates.find(List.of(
                new Person(5, "架空", null, Set.of("h1")),
                new Person(6, "架空 太郎", null, Set.of("h1")),
                new Person(7, "架空 太郎", B1, Set.of())));
        assertThat(found.get(7L).others()).containsExactly(5L, 6L);
        assertThat(found.get(7L).reason()).isEqualTo(Reason.NAME);
        assertThat(found.get(5L).reason()).isEqualTo(Reason.DOC_NO);
    }
}
