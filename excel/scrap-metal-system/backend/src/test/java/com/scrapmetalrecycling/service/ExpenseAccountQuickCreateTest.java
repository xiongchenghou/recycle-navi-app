package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.ExpenseAccountDTO.QuickCreateResult;
import com.scrapmetalrecycling.entity.ExpenseAccount;
import com.scrapmetalrecycling.entity.ExpenseAccountAlias;
import com.scrapmetalrecycling.mapper.CashExpenseMapper;
import com.scrapmetalrecycling.mapper.ExpenseAccountAliasMapper;
import com.scrapmetalrecycling.mapper.ExpenseAccountMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 小口現金の「その場で科目を足す」（V6・大王 10-05 問答卡「操作員が直接新規作成・既存の大分類の下」）。
 *
 * <p>決まっていること: 大分類は<b>既存から選ぶ</b>・名前だけ打つ・コードは自動・税務の扱いは大分類を<b>引き継ぐ</b>
 * （この表に税区分の列は無い＝大分類がそのまま写る）・<b>同名は作らず既存を使う</b>・管理者の承認は要らない。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ExpenseAccountService.quickCreate 科目のその場作成（V6）")
class ExpenseAccountQuickCreateTest {

    @Mock private ExpenseAccountMapper accountMapper;
    @Mock private ExpenseAccountAliasMapper aliasMapper;
    @Mock private CashExpenseMapper expenseMapper;
    @InjectMocks private ExpenseAccountService service;

    private static ExpenseAccount acct(long id, String code, String major, String name, int sort, boolean active) {
        return ExpenseAccount.builder().id(id).code(code).majorCategory(major).name(name)
                .sortOrder(sort).isActive(active).isFallback(false).build();
    }

    @BeforeEach
    void seed() {
        when(accountMapper.findAllOrdered()).thenReturn(List.of(
                acct(1, "V01", "車両・交通", "ガソリン代", 110, true),
                acct(2, "V02", "車両・交通", "高速道路代", 120, true),
                acct(3, "F01", "工場用品・作業用品", "工場用品", 210, true),
                acct(4, "C01", "現金補充・調整", "現金補充", 900, true),
                acct(5, "Z01", "その他", "臨時項目", 990, true),
                acct(6, "Z09", "その他", "その他", 999, true),
                acct(7, "B01", "飲料・福利・接待", "飲料代", 310, false)));
        when(accountMapper.findByCode(any())).thenReturn(null);
    }

    @Test
    @DisplayName("既存の大分類の下に作る: コードは同じ大分類の接頭辞＋次の番号・有効・受け皿ではない・大分類の末尾に並ぶ・別名も登録")
    void createsUnderTheChosenMajorCategory() {
        QuickCreateResult r = service.quickCreate("  清掃用品 ", "工場用品・作業用品", "四本松 誠");

        assertThat(r.isCreated()).isTrue();
        ArgumentCaptor<ExpenseAccount> saved = ArgumentCaptor.forClass(ExpenseAccount.class);
        verify(accountMapper).insert(saved.capture());
        ExpenseAccount a = saved.getValue();
        assertThat(a.getCode()).isEqualTo("F02");
        assertThat(a.getName()).isEqualTo("清掃用品");
        assertThat(a.getMajorCategory()).isEqualTo("工場用品・作業用品");
        assertThat(a.getIsActive()).isTrue();
        assertThat(a.getIsFallback()).isFalse();
        assertThat(a.getSortOrder()).isEqualTo(211);
        assertThat(r.getAccount().getCode()).isEqualTo("F02");
        assertThat(r.getAccount().getMajorCategory()).isEqualTo("工場用品・作業用品");
        // 次から自由記述の経費が自動でこの科目へ分類されるよう、名前そのものを別名に入れる
        ArgumentCaptor<ExpenseAccountAlias> alias = ArgumentCaptor.forClass(ExpenseAccountAlias.class);
        verify(aliasMapper).insert(alias.capture());
        assertThat(alias.getValue().getNormalizedAlias()).isEqualTo("清掃用品");
    }

    @Test
    @DisplayName("番号は大分類内ではなく、同じ接頭辞の全科目の最大＋1（その他は Z09 があるので Z10）")
    void nextNumberIsTheMaximumOfThePrefix() {
        QuickCreateResult r = service.quickCreate("雑費X", "その他", "操作員");
        assertThat(r.getAccount().getCode()).isEqualTo("Z10");
    }

    @Test
    @DisplayName("コードが既に使われていたら飛ばして次の番号へ（並行作成の取りこぼし対策）")
    void skipsACodeThatAlreadyExists() {
        when(accountMapper.findByCode("V03")).thenReturn(acct(99, "V03", "別", "既存", 1, true));
        assertThat(service.quickCreate("駐車場代X", "車両・交通", "操作員").getAccount().getCode()).isEqualTo("V04");
    }

    @Test
    @DisplayName("🔴 同名（表記ゆれ含む）は作らず既存の科目を使う: 「ガソリン」＝既存「ガソリン代」")
    void sameNameReusesTheExistingAccount() {
        QuickCreateResult r = service.quickCreate("ガソリン", "工場用品・作業用品", "操作員");

        assertThat(r.isCreated()).isFalse();
        assertThat(r.getAccount().getId()).isEqualTo(1L);
        assertThat(r.getAccount().getName()).isEqualTo("ガソリン代");
        assertThat(r.getAccount().getMajorCategory()).isEqualTo("車両・交通");   // 選んだ大分類ではなく既存の所属
        verify(accountMapper, never()).insert(any(ExpenseAccount.class));
        verify(aliasMapper, never()).insert(any(ExpenseAccountAlias.class));
    }

    @Test
    @DisplayName("別名表に同じ照合キーがあれば、その科目を使う")
    void aliasMatchReusesTheAccount() {
        when(aliasMapper.findByNormalized("etc")).thenReturn(
                ExpenseAccountAlias.builder().id(5L).alias("ETC").normalizedAlias("etc").accountId(2L).source("SEED").build());
        when(accountMapper.selectById(2L)).thenReturn(acct(2, "V02", "車両・交通", "高速道路代", 120, true));

        QuickCreateResult r = service.quickCreate("ＥＴＣ", "その他", "操作員");

        assertThat(r.isCreated()).isFalse();
        assertThat(r.getAccount().getName()).isEqualTo("高速道路代");
        verify(accountMapper, never()).insert(any(ExpenseAccount.class));
    }

    @Test
    @DisplayName("同名が無効化されている科目なら、黙って別に作らず・黙って無効科目も使わず、理由つきで止める（409 相当）")
    void inactiveSameNameIsRefused() {
        assertThatThrownBy(() -> service.quickCreate("飲料", "飲料・福利・接待", "操作員"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("無効");
        verify(accountMapper, never()).insert(any(ExpenseAccount.class));
    }

    @Test
    @DisplayName("大分類は既存の中から。無い名前・空・現金補充・調整（現金そのものの科目）は断る")
    void majorCategoryMustBeAnExistingOneAndNotTheCashGroup() {
        for (String bad : new String[]{null, "", "  ", "存在しない大分類", "現金補充・調整"}) {
            assertThatThrownBy(() -> service.quickCreate("新科目", bad, "操作員"))
                    .as("大分類=" + bad)
                    .isInstanceOf(IllegalArgumentException.class);
        }
        verify(accountMapper, never()).insert(any(ExpenseAccount.class));
    }

    @Test
    @DisplayName("名前は 1〜50 文字（空白だけ・null・51 文字は断る）")
    void nameIsValidated() {
        for (String bad : new String[]{null, "", "   ", "あ".repeat(51)}) {
            assertThatThrownBy(() -> service.quickCreate(bad, "車両・交通", "操作員"))
                    .as("名前=" + bad)
                    .isInstanceOf(IllegalArgumentException.class);
        }
        verify(accountMapper, never()).insert(any(ExpenseAccount.class));
    }
}
