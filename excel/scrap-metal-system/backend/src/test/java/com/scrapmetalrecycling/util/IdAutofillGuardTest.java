package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 証件で主档を自動で揃える前の護欄（大王 2026-10-10 裁定・10-12 Q1「是，不再默默改」）。
 * 判定は 1 か所（A 路＝証件で一意・B 路＝以前のお客様 の両方）。
 */
@DisplayName("証件の自動更新の護欄（純関数）")
class IdAutofillGuardTest {

    private static final LocalDate B1 = LocalDate.of(1980, 4, 12);
    private static final LocalDate B2 = LocalDate.of(1975, 2, 3);

    @Test
    @DisplayName("前方一致・生年月日に矛盾なし・同じ車号同じ姓が 1 件 → 通す（null）")
    void passes() {
        assertThat(IdAutofillGuard.check("検証門", B1, "検証門 一郎", B1, 1)).isNull();
        assertThat(IdAutofillGuard.check("検証門", null, "検証門 一郎", B1, 0)).isNull();
        // 主档名が空なら①は成り立たない扱い（照常写）
        assertThat(IdAutofillGuard.check(null, null, "検証門 一郎", B1, 0)).isNull();
        assertThat(IdAutofillGuard.check(" ", null, "検証門 一郎", B1, 0)).isNull();
    }

    @Test
    @DisplayName("🔴 ① 主档名が証件名の前方でない（結婚で姓が変わった等）→ 姓名が違う")
    void nameMismatch() {
        assertThat(IdAutofillGuard.check("山田 花子", B1, "佐藤 花子", B1, 1)).isEqualTo(IdAutofillGuard.Reason.NAME_MISMATCH);
        // 林 ⊄ 小林（前方でない）
        assertThat(IdAutofillGuard.check("林", null, "小林 太郎", null, 1)).isEqualTo(IdAutofillGuard.Reason.NAME_MISMATCH);
    }

    @Test
    @DisplayName("① 異体字は折り畳んで比べる（髙橋 ⊆ 高橋 一郎）・空白や全半角の違いは同じ")
    void nameFolding() {
        assertThat(IdAutofillGuard.check("髙橋", null, "高橋 一郎", null, 1)).isNull();
        assertThat(IdAutofillGuard.check("検証門　一郎", null, "検証門 一郎", null, 1)).isNull();
    }

    @Test
    @DisplayName("🔴 ② 主档にも証件にも生年月日があり違う → 生年月日が違う（片方が空なら矛盾でない）")
    void birthConflict() {
        assertThat(IdAutofillGuard.check("検証門", B2, "検証門 一郎", B1, 1)).isEqualTo(IdAutofillGuard.Reason.BIRTH_CONFLICT);
        assertThat(IdAutofillGuard.check("検証門", B2, "検証門 一郎", null, 1)).isNull();
    }

    @Test
    @DisplayName("🔴 ③ 同じ車号・同じ姓の現役の登録が 2 件以上 → どれか決められない")
    void samePlateSurname() {
        assertThat(IdAutofillGuard.check("検証門", null, "検証門 一郎", B1, 2)).isEqualTo(IdAutofillGuard.Reason.SAME_PLATE_SURNAME);
        assertThat(IdAutofillGuard.check("検証門", null, "検証門 一郎", B1, 5)).isEqualTo(IdAutofillGuard.Reason.SAME_PLATE_SURNAME);
    }

    @Test
    @DisplayName("理由が重なるときは ① → ② → ③ の順で 1 つ")
    void order() {
        assertThat(IdAutofillGuard.check("山田", B2, "佐藤 一郎", B1, 3)).isEqualTo(IdAutofillGuard.Reason.NAME_MISMATCH);
        assertThat(IdAutofillGuard.check("検証門", B2, "検証門 一郎", B1, 3)).isEqualTo(IdAutofillGuard.Reason.BIRTH_CONFLICT);
    }

    @Test
    @DisplayName("① 今回の氏名が空なら比べられない —— 姓名が違うとは言わない（住所・生年月日の判定へ進む）")
    void blankDocumentNameIsNotAMismatch() {
        assertThat(IdAutofillGuard.check("検証門 一郎", null, null, null, 1)).isNull();
        assertThat(IdAutofillGuard.check("検証門 一郎", null, " ", null, 1)).isNull();
    }

    @Test
    @DisplayName("🔴 手で選んだ老客（認人を経ていない）は氏名を語の境界まで見る。主档名が空・片方の生年月日が空は当たらない（D 草稿 v2）")
    void legacyIsStricterOnName() {
        LocalDate birth = LocalDate.of(1980, 1, 1);
        assertThat(IdAutofillGuard.checkLegacy("検証門", null, "検証門 一郎", birth, 1)).isNull();
        assertThat(IdAutofillGuard.checkLegacy("検証", null, "検証門 一郎", birth, 1)).isEqualTo(IdAutofillGuard.Reason.NAME_MISMATCH);
        assertThat(IdAutofillGuard.check("検証", null, "検証門 一郎", birth, 1)).isNull();   // 認人を経た客は前方一致のまま
        assertThat(IdAutofillGuard.checkLegacy("", null, "検証門 一郎", birth, 1)).isNull();
        assertThat(IdAutofillGuard.checkLegacy("検証門", birth, "検証門 一郎", null, 1)).isNull();
        assertThat(IdAutofillGuard.checkLegacy("検証門", birth, "検証門 一郎", LocalDate.of(1990, 1, 1), 1)).isEqualTo(IdAutofillGuard.Reason.BIRTH_CONFLICT);
        assertThat(IdAutofillGuard.checkLegacy("検証門", birth, "検証門 一郎", birth, 2)).isEqualTo(IdAutofillGuard.Reason.SAME_PLATE_SURNAME);
    }

    @Test
    @DisplayName("姓: 空白で切った最初の語。空白が無ければ全名。同じ姓の数え方は姓のキーで（異体字も同じ姓）")
    void surname() {
        assertThat(IdAutofillGuard.surnameKey("検証門 一郎")).isEqualTo(IdAutofillGuard.surnameKey("検証門"));
        assertThat(IdAutofillGuard.surnameKey("髙橋 一郎")).isEqualTo(IdAutofillGuard.surnameKey("高橋　次郎"));
        assertThat(IdAutofillGuard.surnameKey("検証門 一郎")).isNotEqualTo(IdAutofillGuard.surnameKey("検証 門"));
        assertThat(IdAutofillGuard.surnameKey(null)).isEmpty();
        assertThat(IdAutofillGuard.sameSurnameCount("検証門", List.of("検証門 一郎", "検証門", "検証 次郎", "", "髙橋"))).isEqualTo(2);
    }
}
