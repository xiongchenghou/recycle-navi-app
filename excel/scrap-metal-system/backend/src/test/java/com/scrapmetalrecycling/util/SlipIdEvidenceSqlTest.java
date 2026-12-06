package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.mapper.SlipIdEvidenceMapper;
import com.scrapmetalrecycling.service.CounterQuickVisitService;
import com.scrapmetalrecycling.service.CounterSessionService;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 取引履歴の「証件」8 態の SQL（{@link SlipIdEvidenceSql#STATE}）の文字列の守衛。
 *
 * <p>実際に SQL が正しい態を返すかは {@code SlipIdEvidenceSqlPostgresIntegrationTest}・{@code SlipIdEvidencePostgresIntegrationTest}（本物の PG15）が見る。
 * ここは「誰かが書き換えたときに壊れ方が黙っている」種類の約束だけを固定する。</p>
 */
@DisplayName("証明書の 8 態の SQL（SlipIdEvidenceSql）の守衛")
class SlipIdEvidenceSqlTest {

    @Test
    @DisplayName("🔴 受付の再利用の印に引用符が無い（SQL の文字列リテラルへそのまま連結しているため）")
    void reuseMarkHasNoQuote() {
        assertThat(CounterSessionService.REUSED_FRONT_MARK).isNotBlank().doesNotContain("'");
        assertThat(CounterQuickVisitService.QUICK).isNotBlank().doesNotContain("'");
    }

    @Test
    @DisplayName("🔴 態は受付の印の定数そのもので判定する（文字列の写しを持たない）")
    void stateUsesTheReuseMarkConstant() {
        assertThat(SlipIdEvidenceSql.STATE)
                .contains("i2.attached_by_name = '" + CounterSessionService.REUSED_FRONT_MARK + "'")
                .contains("'" + SlipIdEvidenceSql.REUSED_SIGNATURE_ONLY_METHOD + "'");
    }

    @Test
    @DisplayName("🔴 法人の判定は受付の控えの receptionMode で絞る（普通の受付も控えを書くので、行の有無だけだと法人に化ける）")
    void corporateQuickFiltersOnReceptionMode() {
        assertThat(SlipIdEvidenceSql.STATE)
                .contains("jsonb_extract_path_text(v.snapshot_json,'receptionMode') = '" + CounterQuickVisitService.QUICK + "'")
                .contains("l2.antique_check_method = 'PC_VISIT_VERIFIED'");
    }

    @Test
    @DisplayName("Excel の判定は VbaOriginSql の 1 本を使い、source の条件を付けない（規格 §0.4-2）")
    void excelUsesTheSharedVbaPredicate() {
        assertThat(SlipIdEvidenceSql.STATE).contains(VbaOriginSql.CREATED_EXISTS);
        assertThat(VbaOriginSql.CREATED_EXISTS).doesNotContain("source");
    }

    @Test
    @DisplayName("控えはテストの写しを数えない")
    void onFileIgnoresTestDocuments() {
        assertThat(SlipIdEvidenceSql.STATE).contains("d.side = 'FRONT' AND NOT d.is_test) THEN 'ON_FILE'");
    }

    @Test
    @DisplayName("🔴 判定の順: 販売 → 既往 → この取引 → 法人 → Excel → 控え → なし → 不明（先に当たった物が勝つ）")
    void branchOrderIsFixed() {
        String s = SlipIdEvidenceSql.STATE;
        List<String> order = List.of("THEN 'SALE'", "THEN 'REUSED'", "THEN 'THIS_SLIP'", "THEN 'CORP_QUICK'",
                "THEN 'EXCEL'", "THEN 'ON_FILE'", "ELSE 'NONE'", "'UNKNOWN'");
        int last = -1;
        for (String token : order) {
            int at = s.indexOf(token);
            assertThat(at).as(token + " が在る").isGreaterThanOrEqualTo(0);
            assertThat(at).as(token + " の位置（前の分岐より後）").isGreaterThan(last);
            last = at;
        }
    }

    @Test
    @DisplayName("MyBatis の <script> に入れても壊れない（< と & を含まない・#{ ${ を含まない）")
    void stateIsScriptSafe() {
        assertThat(SlipIdEvidenceSql.STATE).doesNotContain("<").doesNotContain("&").doesNotContain("#{").doesNotContain("${");
    }

    @Test
    @DisplayName("態の一覧は 8 つで重複なし。小図を出せるのはこの取引・既往・控えの 3 つだけ")
    void eightDistinctStates() {
        assertThat(new HashSet<>(SlipIdEvidenceSql.ALL)).hasSize(8);
        for (String state : SlipIdEvidenceSql.ALL) assertThat(SlipIdEvidenceSql.STATE).contains("'" + state + "'");
        assertThat(SlipIdEvidenceSql.WITH_IMAGE).containsExactlyInAnyOrder(
                SlipIdEvidenceSql.THIS_SLIP, SlipIdEvidenceSql.REUSED, SlipIdEvidenceSql.ON_FILE);
    }

    @Test
    @DisplayName("🔴 一覧の読み口は 8 態の定数そのものを使い、画像のバイトを選ばない")
    void mapperUsesTheConstantAndNeverSelectsBytes() throws Exception {
        String forSlips = String.join(" ", SlipIdEvidenceMapper.class.getMethod("findForSlips", List.class)
                .getAnnotation(Select.class).value());
        String fronts = String.join(" ", SlipIdEvidenceMapper.class.getMethod("findFileFronts", List.class)
                .getAnnotation(Select.class).value());
        assertThat(forSlips).contains(SlipIdEvidenceSql.STATE + " AS state");
        assertThat(forSlips).doesNotContain("image_bytes");
        assertThat(fronts).doesNotContain("image_bytes").contains("NOT d.is_test").contains("d.side = 'FRONT'");
    }
}
