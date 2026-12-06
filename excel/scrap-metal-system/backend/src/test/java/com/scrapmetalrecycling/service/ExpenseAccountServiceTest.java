package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AccountDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AliasDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.ClassifyResult;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.UnclassifiedExpenseDTO;
import com.scrapmetalrecycling.entity.CashExpense;
import com.scrapmetalrecycling.entity.ExpenseAccount;
import com.scrapmetalrecycling.entity.ExpenseAccountAlias;
import com.scrapmetalrecycling.mapper.CashExpenseMapper;
import com.scrapmetalrecycling.mapper.ExpenseAccountAliasMapper;
import com.scrapmetalrecycling.mapper.ExpenseAccountMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 経費受控科目テスト（F4 Part2）
 *
 * 最重要の不変条件: 分類は内部管理のみ。原文（description / categoryName）は
 * 絶対に書き換わらない — 税理士提出CSVの摘要はバイト単位で不変でなければならない。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ExpenseAccountService 経費受控科目（F4）")
class ExpenseAccountServiceTest {

    @Mock private ExpenseAccountMapper accountMapper;
    @Mock private ExpenseAccountAliasMapper aliasMapper;
    @Mock private CashExpenseMapper expenseMapper;

    @InjectMocks private ExpenseAccountService service;

    private ExpenseAccount account(Long id, String code, String major, String name) {
        return ExpenseAccount.builder()
                .id(id).code(code).majorCategory(major).name(name)
                .sortOrder(100).isActive(true).isFallback(false)
                .build();
    }

    private ExpenseAccount sorted(ExpenseAccount account, int sortOrder) {
        account.setSortOrder(sortOrder);
        return account;
    }

    private ExpenseAccount inactive(ExpenseAccount account) {
        account.setIsActive(false);
        return account;
    }

    private ExpenseAccount fallbackAccount(Long id, String name) {
        ExpenseAccount a = account(id, "Z0" + id, "その他", name);
        a.setIsFallback(true);
        return a;
    }

    private ExpenseAccountAlias alias(Long id, String text, String normalized, Long accountId) {
        return ExpenseAccountAlias.builder()
                .id(id).alias(text).normalizedAlias(normalized).accountId(accountId).source("SEED")
                .build();
    }

    private CashExpense expense(Long id, String categoryName, String description) {
        return CashExpense.builder()
                .id(id)
                .expenseDate(LocalDate.of(2026, 6, 5))
                .categoryName(categoryName)
                .description(description)
                .amount(new BigDecimal("6000"))
                .build();
    }

    private CashExpense capturedUpdate() {
        ArgumentCaptor<CashExpense> captor = ArgumentCaptor.forClass(CashExpense.class);
        verify(expenseMapper).updateById(captor.capture());
        return captor.getValue();
    }

    // ================================================================
    // 科目
    // ================================================================

    @Nested
    @DisplayName("科目の管理")
    class AccountManagement {

        /**
         * ⚠️ GET /expense-accounts は<strong>フラット配列</strong>を返す契約。
         * フロント（ExpenseAccountsPage）は groupAccountsByMajorCategory で
         * 自前にグルーピングするので、サーバー側で入れ子にすると画面が丸ごと壊れる。
         */
        @Test
        @DisplayName("一覧はフラット配列で返り、別名の件数が付く")
        void listReturnsFlatArrayWithAliasCounts() {
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    sorted(account(1L, "V01", "車両・交通", "ガソリン代"), 110),
                    sorted(account(2L, "V02", "車両・交通", "高速道路代"), 120),
                    sorted(account(3L, "K01", "手数料・銀行・郵送", "手数料"), 710)));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of(
                    alias(10L, "ガソリン代", "ガソリン", 1L),
                    alias(11L, "燃料代", "燃", 1L),
                    alias(12L, "手数料", "手数", 3L)));

            List<AccountDTO> accounts = service.listAll();

            // グルーピングされていない = 各要素が科目そのもの
            assertThat(accounts).extracting(AccountDTO::getCode)
                    .containsExactly("V01", "V02", "K01");
            assertThat(accounts).extracting(AccountDTO::getMajorCategory)
                    .containsExactly("車両・交通", "車両・交通", "手数料・銀行・郵送");
            assertThat(accounts.get(0).getAliasCount()).isEqualTo(2);
            assertThat(accounts.get(1).getAliasCount()).isZero();
            assertThat(accounts.get(2).getAliasCount()).isEqualTo(1);
            // フロントが必要とする属性が全部載っている
            assertThat(accounts.get(0).getId()).isEqualTo(1L);
            assertThat(accounts.get(0).getName()).isEqualTo("ガソリン代");
            assertThat(accounts.get(0).getSortOrder()).isEqualTo(110);
            assertThat(accounts.get(0).getIsActive()).isTrue();
            assertThat(accounts.get(0).getIsFallback()).isFalse();
        }

        @Test
        @DisplayName("並びは【大分類の順 → sortOrder → code】（大分類の順は最小 sortOrder で決まる）")
        void listIsOrderedByMajorCategoryThenSortOrderThenCode() {
            // Mapper が大分類をバラバラに返しても、同じ大分類はまとまって出る
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    sorted(account(3L, "K01", "手数料・銀行・郵送", "手数料"), 710),
                    sorted(account(1L, "V02", "車両・交通", "高速道路代"), 120),
                    sorted(account(4L, "K02", "手数料・銀行・郵送", "郵送費"), 720),
                    sorted(account(2L, "V01", "車両・交通", "ガソリン代"), 110)));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of());

            assertThat(service.listAll()).extracting(AccountDTO::getCode)
                    .containsExactly("V01", "V02", "K01", "K02");
        }

        @Test
        @DisplayName("sortOrder が同じ科目は code 昇順で安定する")
        void tiesBreakOnCode() {
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    sorted(account(1L, "V02", "車両・交通", "高速道路代"), 110),
                    sorted(account(2L, "V01", "車両・交通", "ガソリン代"), 110)));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of());

            assertThat(service.listAll()).extracting(AccountDTO::getCode)
                    .containsExactly("V01", "V02");
        }

        @Test
        @DisplayName("無効科目も一覧に含まれる（UIが区別表示するため）")
        void listIncludesInactiveAccounts() {
            ExpenseAccount disabled = sorted(account(2L, "V02", "車両・交通", "廃止科目"), 120);
            disabled.setIsActive(false);
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    sorted(account(1L, "V01", "車両・交通", "ガソリン代"), 110), disabled));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of());

            assertThat(service.listAll()).extracting(AccountDTO::getIsActive)
                    .containsExactly(true, false);
        }

        @Test
        @DisplayName("更新で isActive=false を渡すと無効化される（専用トグルは持たない）")
        void updateCanDisable() {
            when(accountMapper.selectById(1L)).thenReturn(account(1L, "V01", "車両・交通", "ガソリン代"));
            when(aliasMapper.findByAccountId(1L)).thenReturn(List.of());

            AccountDTO dto = new AccountDTO();
            dto.setIsActive(false);
            AccountDTO result = service.update(1L, dto);

            ArgumentCaptor<ExpenseAccount> captor = ArgumentCaptor.forClass(ExpenseAccount.class);
            verify(accountMapper).updateById(captor.capture());
            assertThat(captor.getValue().getIsActive()).isFalse();
            assertThat(result.getIsActive()).isFalse();
        }

        @Test
        @DisplayName("更新で isActive=true を渡すと再有効化される")
        void updateCanReEnable() {
            ExpenseAccount disabled = account(1L, "V01", "車両・交通", "ガソリン代");
            disabled.setIsActive(false);
            when(accountMapper.selectById(1L)).thenReturn(disabled);
            when(aliasMapper.findByAccountId(1L)).thenReturn(List.of());

            AccountDTO dto = new AccountDTO();
            dto.setIsActive(true);
            assertThat(service.update(1L, dto).getIsActive()).isTrue();
        }

        @Test
        @DisplayName("isActive 省略時は現在の状態を維持する（無効科目が黙って有効に戻らない）")
        void updateWithoutIsActiveKeepsStoredValue() {
            ExpenseAccount disabled = account(1L, "V01", "車両・交通", "ガソリン代");
            disabled.setIsActive(false);
            when(accountMapper.selectById(1L)).thenReturn(disabled);
            when(aliasMapper.findByAccountId(1L)).thenReturn(List.of());

            AccountDTO dto = new AccountDTO();
            dto.setName("ガソリン・軽油代");   // 名称だけ直す部分更新
            AccountDTO result = service.update(1L, dto);

            ArgumentCaptor<ExpenseAccount> captor = ArgumentCaptor.forClass(ExpenseAccount.class);
            verify(accountMapper).updateById(captor.capture());
            assertThat(captor.getValue().getIsActive()).isFalse();
            assertThat(captor.getValue().getName()).isEqualTo("ガソリン・軽油代");
            assertThat(result.getIsActive()).isFalse();
        }

        @Test
        @DisplayName("参照されている科目は物理削除せず無効化する")
        void deleteDeactivatesWhenReferenced() {
            when(accountMapper.selectById(1L)).thenReturn(account(1L, "V01", "車両・交通", "ガソリン代"));
            when(accountMapper.countExpensesUsingAccount(1L)).thenReturn(42);

            service.delete(1L);

            ArgumentCaptor<ExpenseAccount> captor = ArgumentCaptor.forClass(ExpenseAccount.class);
            verify(accountMapper).updateById(captor.capture());
            assertThat(captor.getValue().getIsActive()).isFalse();
            verify(accountMapper, never()).deleteById(any(Long.class));
        }

        @Test
        @DisplayName("未参照の科目は別名ごと物理削除する")
        void deleteRemovesUnreferencedAccountAndAliases() {
            when(accountMapper.selectById(1L)).thenReturn(account(1L, "V01", "車両・交通", "ガソリン代"));
            when(accountMapper.countExpensesUsingAccount(1L)).thenReturn(0);

            service.delete(1L);

            verify(aliasMapper).deleteByAccountId(1L);
            verify(accountMapper).deleteById(1L);
        }

        @Test
        @DisplayName("判断保留の受け皿科目は削除も無効化もできない")
        void fallbackAccountIsProtected() {
            when(accountMapper.selectById(5L)).thenReturn(fallbackAccount(5L, "税理士確認待ち"));
            when(aliasMapper.findByAccountId(5L)).thenReturn(List.of());

            assertThatThrownBy(() -> service.delete(5L))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("削除できません");

            AccountDTO dto = new AccountDTO();
            dto.setIsActive(false);
            assertThatThrownBy(() -> service.update(5L, dto))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("無効化できません");
        }

        @Test
        @DisplayName("科目コードの重複は拒否する（409 = 状態の衝突）")
        void duplicateCodeRejected() {
            when(accountMapper.findByCode("V01")).thenReturn(account(1L, "V01", "車両・交通", "ガソリン代"));

            AccountDTO dto = new AccountDTO();
            dto.setCode("V01");
            dto.setName("別の科目");
            dto.setMajorCategory("車両・交通");

            assertThatThrownBy(() -> service.create(dto))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("既に存在");
        }

        @Test
        @DisplayName("更新でコードも書き換えられる（UIのコード欄は編集可能で、そのまま送られてくる）")
        void updateAppliesCode() {
            when(accountMapper.selectById(1L)).thenReturn(account(1L, "V01", "車両・交通", "ガソリン代"));
            when(accountMapper.findByCode("V09")).thenReturn(null);
            when(aliasMapper.findByAccountId(1L)).thenReturn(List.of());

            AccountDTO dto = new AccountDTO();
            dto.setCode("V09");
            AccountDTO result = service.update(1L, dto);

            ArgumentCaptor<ExpenseAccount> captor = ArgumentCaptor.forClass(ExpenseAccount.class);
            verify(accountMapper).updateById(captor.capture());
            assertThat(captor.getValue().getCode()).isEqualTo("V09");
            assertThat(result.getCode()).isEqualTo("V09");
        }

        @Test
        @DisplayName("更新で他の科目と同じコードにするのは拒否する（409）")
        void updateToDuplicateCodeRejected() {
            when(accountMapper.selectById(1L)).thenReturn(account(1L, "V01", "車両・交通", "ガソリン代"));
            when(accountMapper.findByCode("V02")).thenReturn(account(2L, "V02", "車両・交通", "高速道路代"));

            AccountDTO dto = new AccountDTO();
            dto.setCode("V02");

            assertThatThrownBy(() -> service.update(1L, dto))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("既に存在");
            verify(accountMapper, never()).updateById(any(ExpenseAccount.class));
        }

        @Test
        @DisplayName("自分自身と同じコードを送っても衝突扱いしない")
        void updateWithSameCodeIsNotAConflict() {
            when(accountMapper.selectById(1L)).thenReturn(account(1L, "V01", "車両・交通", "ガソリン代"));
            when(aliasMapper.findByAccountId(1L)).thenReturn(List.of());

            AccountDTO dto = new AccountDTO();
            dto.setCode("V01");
            dto.setName("ガソリン・軽油代");

            assertThat(service.update(1L, dto).getName()).isEqualTo("ガソリン・軽油代");
        }

        @Test
        @DisplayName("コード未指定の部分更新は既存コードを維持する")
        void updateWithoutCodeKeepsExisting() {
            when(accountMapper.selectById(1L)).thenReturn(account(1L, "V01", "車両・交通", "ガソリン代"));
            when(aliasMapper.findByAccountId(1L)).thenReturn(List.of());

            AccountDTO dto = new AccountDTO();
            dto.setSortOrder(115);
            assertThat(service.update(1L, dto).getCode()).isEqualTo("V01");
        }
    }

    // ================================================================
    // 別名
    // ================================================================

    @Nested
    @DisplayName("旧表記の登録")
    class AliasManagement {

        @Test
        @DisplayName("登録時に照合キーを正規化して保存し、レスポンスにも載せる")
        void addAliasNormalizesAndReturnsKey() {
            when(accountMapper.selectById(1L)).thenReturn(account(1L, "V01", "車両・交通", "ガソリン代"));
            when(aliasMapper.findByNormalized(any())).thenReturn(null);

            AliasDTO result = service.addAlias("  ｶﾞｿﾘﾝ代 ", 1L);

            ArgumentCaptor<ExpenseAccountAlias> captor =
                    ArgumentCaptor.forClass(ExpenseAccountAlias.class);
            verify(aliasMapper).insert(captor.capture());
            assertThat(captor.getValue().getNormalizedAlias()).isEqualTo("ガソリン");
            assertThat(captor.getValue().getSource()).isEqualTo("MANUAL");
            // フロントは正規化を再実装しない — この値をそのまま表示する
            assertThat(result.getNormalizedAlias()).isEqualTo("ガソリン");
            assertThat(result.getAccountName()).isEqualTo("ガソリン代");
        }

        @Test
        @DisplayName("一覧の各行にも照合キーが載る")
        void listAliasesCarriesNormalizedKey() {
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    account(1L, "V01", "車両・交通", "ガソリン代")));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of(
                    alias(10L, "ガソリン代", "ガソリン", 1L)));

            List<AliasDTO> result = service.listAliases();

            assertThat(result).hasSize(1);
            assertThat(result.get(0).getNormalizedAlias()).isEqualTo("ガソリン");
            assertThat(result.get(0).getAccountName()).isEqualTo("ガソリン代");
        }

        @Test
        @DisplayName("同じ照合キーの二重登録は拒否する（分類先が非決定になるため）")
        void duplicateNormalizedKeyRejected() {
            when(accountMapper.selectById(2L)).thenReturn(account(2L, "V02", "車両・交通", "高速道路代"));
            when(aliasMapper.findByNormalized("ガソリン"))
                    .thenReturn(alias(10L, "ガソリン代", "ガソリン", 1L));

            // 「ガソリン」も「ガソリン代」も同じキーに落ちる
            assertThatThrownBy(() -> service.addAlias("ガソリン", 2L))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("既に登録");
            verify(aliasMapper, never()).insert(any(ExpenseAccountAlias.class));
        }

        @Test
        @DisplayName("存在しない科目への別名登録は 404")
        void aliasForUnknownAccountRejected() {
            when(accountMapper.selectById(404L)).thenReturn(null);
            assertThatThrownBy(() -> service.addAlias("なにか", 404L))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }

    // ================================================================
    // 分類
    // ================================================================

    @Nested
    @DisplayName("自動分類")
    class Classification {

        private void seedAliases() {
            // 別名の指す科目が有効であることが分類の前提（無効科目は索引に載らない）
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    account(1L, "V01", "車両・交通", "ガソリン代"),
                    account(3L, "K01", "手数料・銀行・郵送", "手数料"),
                    account(4L, "W01", "廃棄物・産業廃棄物", "産業廃棄物処理費")));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of(
                    alias(10L, "ガソリン代", "ガソリン", 1L),
                    alias(11L, "手数料", "手数", 3L),
                    alias(12L, "産業ゴミ", "産業ゴミ", 4L)));
        }

        @Test
        @DisplayName("完全一致した経費に科目が付き、原文は一切書き換わらない")
        void classifyLeavesOriginalTextUntouched() {
            seedAliases();
            CashExpense e = expense(1L, "ガソリン代", "6/5 給油 ENEOS");
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of(e));

            ClassifyResult result = service.classify("2026-06");

            CashExpense saved = capturedUpdate();
            assertThat(saved.getAccountId()).isEqualTo(1L);
            assertThat(saved.getClassifiedBy()).isEqualTo("AUTO");
            assertThat(saved.getClassifiedAt()).isNotNull();
            // ⚠️ 税理士提出CSVのバイト不変性: 摘要に出る原文は絶対に変えない
            assertThat(saved.getCategoryName()).isEqualTo("ガソリン代");
            assertThat(saved.getDescription()).isEqualTo("6/5 給油 ENEOS");
            assertThat(result.getClassified()).isEqualTo(1);
            assertThat(result.getUnmatched()).isZero();
        }

        @Test
        @DisplayName("表記揺れ（半角カナ・空白・末尾「代」）も同じ科目に落ちる")
        void classifyAbsorbsSpellingVariants() {
            seedAliases();
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of(
                    expense(1L, "ｶﾞｿﾘﾝ代", null),
                    expense(2L, "ガソリン", null),
                    expense(3L, " ガソリン 代 ", null)));

            assertThat(service.classify("2026-06").getClassified()).isEqualTo(3);
        }

        @Test
        @DisplayName("一致しない経費は未分類のまま残る（あいまい照合はしない）")
        void unmatchedStaysNull() {
            seedAliases();
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of(
                    expense(1L, "謎の支出", null),
                    expense(2L, "ガソリン", null)));

            ClassifyResult result = service.classify("2026-06");

            assertThat(result.getClassified()).isEqualTo(1);
            assertThat(result.getUnmatched()).isEqualTo(1);
            assertThat(result.getUnmatchedSamples()).containsExactly("謎の支出");
            // 未一致の1件は更新されない（=未分類のまま）
            verify(expenseMapper).updateById(any(CashExpense.class));
        }

        @Test
        @DisplayName("似た表記でも完全一致でなければ分類しない（誤分類の代償は税理士が払う）")
        void nearMissIsNotClassified() {
            seedAliases();
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of(
                    expense(1L, "ガソリンスタンド洗車", null)));

            ClassifyResult result = service.classify("2026-06");

            assertThat(result.getClassified()).isZero();
            assertThat(result.getUnmatched()).isEqualTo(1);
            verify(expenseMapper, never()).updateById(any(CashExpense.class));
        }

        @Test
        @DisplayName("冪等: 対象は未分類のみなので再実行しても結果が変わらない")
        void classifyIsIdempotent() {
            seedAliases();
            // 1回目で全件に科目が付いた後は、未分類クエリが空を返す
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of());

            ClassifyResult result = service.classify("2026-06");

            assertThat(result.getClassified()).isZero();
            assertThat(result.getUnmatched()).isZero();
            verify(expenseMapper, never()).updateById(any(CashExpense.class));
        }

        @Test
        @DisplayName("年月未指定なら未分類の経費すべてが対象（過去分の一括分類）")
        void classifyWithoutYearMonthCoversAll() {
            seedAliases();
            when(expenseMapper.findAllUnclassified()).thenReturn(List.of(expense(1L, "手数料", null)));

            assertThat(service.classify(null).getClassified()).isEqualTo(1);
            verify(expenseMapper, never()).findUnclassifiedByDateRange(any(), any());
        }

        @Test
        @DisplayName("摘要が空なら説明文を分類の材料にする（どちらも書き換えない）")
        void fallsBackToDescription() {
            seedAliases();
            CashExpense e = expense(1L, "", "産業ゴミ");
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of(e));

            service.classify("2026-06");

            CashExpense saved = capturedUpdate();
            assertThat(saved.getAccountId()).isEqualTo(4L);
            assertThat(saved.getCategoryName()).isEmpty();
            assertThat(saved.getDescription()).isEqualTo("産業ゴミ");
        }

        @Test
        @DisplayName("不正な年月形式は 400")
        void invalidYearMonthRejected() {
            assertThatThrownBy(() -> service.classify("2026/06"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("YYYY-MM");
        }

        // ---- 無効科目の扱い（Fix5） ----

        @Test
        @DisplayName("科目を無効化すると、その別名では新しい経費が分類されなくなる")
        void inactiveAccountAliasNoLongerClassifies() {
            // 「削除」した科目は参照が残っていれば無効化に留まる。別名だけ生きたままだと
            // 廃止したはずの科目に新しい経費が流れ込み続ける。
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    inactive(account(1L, "V01", "車両・交通", "ガソリン代")),
                    account(3L, "K01", "手数料・銀行・郵送", "手数料")));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of(
                    alias(10L, "ガソリン代", "ガソリン", 1L),
                    alias(11L, "手数料", "手数", 3L)));
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of(
                    expense(1L, "ガソリン代", null),
                    expense(2L, "手数料", null)));

            ClassifyResult result = service.classify("2026-06");

            // 有効な「手数料」だけが分類され、無効科目の「ガソリン代」は未分類のまま
            assertThat(result.getClassified()).isEqualTo(1);
            assertThat(result.getUnmatched()).isEqualTo(1);
            assertThat(result.getUnmatchedSamples()).containsExactly("ガソリン代");
            assertThat(capturedUpdate().getAccountId()).isEqualTo(3L);
        }

        @Test
        @DisplayName("既に分類済みの行は無効化しても触られない（対象は未分類のみ）")
        void alreadyClassifiedRowsAreUntouched() {
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    inactive(account(1L, "V01", "車両・交通", "ガソリン代"))));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of(
                    alias(10L, "ガソリン代", "ガソリン", 1L)));
            // findUnclassifiedByDateRange は account_id IS NULL の行しか返さない
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of());

            service.classify("2026-06");

            verify(expenseMapper, never()).updateById(any(CashExpense.class));
        }

        @Test
        @DisplayName("未分類一覧の提案も無効科目を出さない（分類ウィザードと自動分類の口径を揃える）")
        void unclassifiedSuggestionSkipsInactiveAccount() {
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    inactive(account(1L, "V01", "車両・交通", "ガソリン代"))));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of(
                    alias(10L, "ガソリン代", "ガソリン", 1L)));
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of(
                    expense(1L, "ガソリン代", null)));

            List<UnclassifiedExpenseDTO> rows = service.listUnclassified("2026-06");

            assertThat(rows).hasSize(1);
            assertThat(rows.get(0).getSuggestedAccountId()).isNull();
            assertThat(rows.get(0).getSuggestedAccountName()).isNull();
        }
    }

    @Nested
    @DisplayName("未分類一覧と手動分類")
    class ManualClassification {

        @Test
        @DisplayName("未分類一覧は原文を返し、完全一致で引けた場合のみ提案を付ける")
        void unclassifiedListSuggestsOnlyOnExactMatch() {
            when(accountMapper.findAllOrdered()).thenReturn(List.of(
                    account(1L, "V01", "車両・交通", "ガソリン代")));
            when(aliasMapper.findAllOrdered()).thenReturn(List.of(
                    alias(10L, "ガソリン代", "ガソリン", 1L)));
            when(expenseMapper.findUnclassifiedByDateRange(any(), any())).thenReturn(List.of(
                    expense(1L, "ガソリン代", null),
                    expense(2L, "謎の支出", null)));

            List<UnclassifiedExpenseDTO> rows = service.listUnclassified("2026-06");

            assertThat(rows).hasSize(2);
            assertThat(rows.get(0).getOriginalText()).isEqualTo("ガソリン代");
            assertThat(rows.get(0).getSuggestedAccountId()).isEqualTo(1L);
            assertThat(rows.get(0).getSuggestedAccountName()).isEqualTo("ガソリン代");
            assertThat(rows.get(0).getAmount()).isEqualByComparingTo("6000");
            // 提案できないものは null（推測しない）
            assertThat(rows.get(1).getSuggestedAccountId()).isNull();
            assertThat(rows.get(1).getSuggestedAccountName()).isNull();
        }

        @Test
        @DisplayName("手動分類は操作員名を記録し、原文は書き換えない")
        void assignRecordsOperatorAndKeepsText() {
            CashExpense e = expense(1L, "謎の支出", "6/5 なにか");
            when(expenseMapper.selectById(1L)).thenReturn(e);
            when(accountMapper.selectById(9L)).thenReturn(account(9L, "Z09", "その他", "その他"));

            service.assignAccount(1L, 9L, "田中");

            CashExpense saved = capturedUpdate();
            assertThat(saved.getAccountId()).isEqualTo(9L);
            assertThat(saved.getClassifiedBy()).isEqualTo("田中");
            assertThat(saved.getClassifiedAt()).isNotNull();
            assertThat(saved.getCategoryName()).isEqualTo("謎の支出");
            assertThat(saved.getDescription()).isEqualTo("6/5 なにか");
        }

        @Test
        @DisplayName("無効な科目には分類できない")
        void cannotAssignInactiveAccount() {
            ExpenseAccount inactive = account(9L, "Z09", "その他", "廃止科目");
            inactive.setIsActive(false);
            when(expenseMapper.selectById(1L)).thenReturn(expense(1L, "なにか", null));
            when(accountMapper.selectById(9L)).thenReturn(inactive);

            assertThatThrownBy(() -> service.assignAccount(1L, 9L, "田中"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("無効な科目");
        }

        @Test
        @DisplayName("存在しない経費・科目は 404")
        void missingEntitiesRejected() {
            when(expenseMapper.selectById(eq(404L))).thenReturn(null);
            assertThatThrownBy(() -> service.assignAccount(404L, 1L, "田中"))
                    .isInstanceOf(ResourceNotFoundException.class);

            when(expenseMapper.selectById(1L)).thenReturn(expense(1L, "なにか", null));
            when(accountMapper.selectById(404L)).thenReturn(null);
            assertThatThrownBy(() -> service.assignAccount(1L, 404L, "田中"))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }
}
