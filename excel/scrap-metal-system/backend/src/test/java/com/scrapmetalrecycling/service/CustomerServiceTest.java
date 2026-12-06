package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.dto.CustomerDetailDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.ArgumentMatchers;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * CustomerService 単元テスト
 *
 * 主なテスト対象:
 * - 車号精確一致検索（LIKE ではなく = を使用）
 * - 顧客名あいまい検索
 * - 高級組み合わせ検索
 * - 顧客詳細情報取得
 * - 空値・特殊文字の処理
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("CustomerService テスト")
class CustomerServiceTest {

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private SlipMapper slipMapper;

    /** V11/F4: 旧名・旧車号の解決（統合済み顧客を旧識別子で引くため） */
    @Mock
    private com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper formerIdentityMapper;

    /**
     * Phase 0（vehicle-plate-customer-matching）: archive を含めた候補の並び替え材料。
     * 未スタブ時は Mockito 既定の空 List/Map を返すので、この既存テスト群の期待値
     * （＝先験が無い＝並び順は既存 SQL の順のまま）に影響しない。
     */
    @Mock
    private com.scrapmetalrecycling.mapper.CustomerHistoryMapper customerHistoryMapper;

    /** 削除の門だけが使う（他表の件数を数える） */
    @Mock
    private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;

    @InjectMocks
    private CustomerService customerService;

    // ========== テストデータ生成ヘルパー ==========

    private Customer buildCustomer(Long id, String name, String plateNo, String region) {
        return Customer.builder()
                .id(id)
                .name(name)
                .plateNo(plateNo)
                .region(region)
                .invoiceRegistrationStatus("UNVERIFIED")
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();
    }

    // ====================================================================
    // 車号精確一致検索テスト
    // ====================================================================

    @Nested
    @DisplayName("車号精確一致検索 — searchByPlateNo")
    class PlateNoExactMatchTests {

        @Test
        @DisplayName("精確一致: 「333」で検索 → plate_no=「333」の顧客のみ返す")
        void searchByPlateNo_exactMatch_returnsOnlyExact() {
            Customer exact = buildCustomer(1L, "田中太郎", "333", "北区");
            when(customerMapper.findByExactPlateNo("333")).thenReturn(List.of(exact));

            List<CustomerDTO> results = customerService.searchByPlateNo("333");

            assertThat(results).hasSize(1);
            assertThat(results.get(0).getPlateNo()).isEqualTo("333");
            assertThat(results.get(0).getName()).isEqualTo("田中太郎");

            // findByExactPlateNo が呼ばれることを確認（LIKE検索ではない）
            verify(customerMapper).findByExactPlateNo("333");
        }

        @Test
        @DisplayName("精確一致: 「333」で検索 → 「1333」「3335」を含まない")
        void searchByPlateNo_exactMatch_excludesSubstring() {
            // findByExactPlateNo は SQL で plate_no = #{plateNo} なので
            // 部分一致は含まない。空リストを返すケースをテスト
            when(customerMapper.findByExactPlateNo("333")).thenReturn(Collections.emptyList());

            List<CustomerDTO> results = customerService.searchByPlateNo("333");

            assertThat(results).isEmpty();
            verify(customerMapper).findByExactPlateNo("333");
            // 名前あいまい検索は呼ばれないことを確認
            verify(customerMapper, never()).searchByNamePaged(anyString(), anyInt(), anyInt());
        }

        @Test
        @DisplayName("精確一致: 同一車号で複数顧客がある場合は全て返す")
        void searchByPlateNo_multipleCustomersSamePlate() {
            Customer c1 = buildCustomer(1L, "田中太郎", "333", "北区");
            Customer c2 = buildCustomer(2L, "鈴木花子", "333", "南区");
            when(customerMapper.findByExactPlateNo("333")).thenReturn(List.of(c1, c2));

            List<CustomerDTO> results = customerService.searchByPlateNo("333");

            assertThat(results).hasSize(2);
            assertThat(results).extracting(CustomerDTO::getName)
                    .containsExactly("田中太郎", "鈴木花子");
        }
    }

    // ====================================================================
    // 顧客名あいまい検索テスト
    // ====================================================================

    @Nested
    @DisplayName("顧客名あいまい検索 — searchByNamePaged")
    class NameFuzzySearchTests {

        @Test
        @DisplayName("部分一致: 「鈴木」で検索 → 「鈴木」を含む全顧客を返す")
        void searchByName_fuzzy_returnsPartialMatches() {
            Customer c1 = buildCustomer(1L, "鈴木太郎", "100", "東区");
            Customer c2 = buildCustomer(2L, "鈴木花子", "200", "西区");
            Customer c3 = buildCustomer(3L, "大鈴木商店", "300", "北区");
            when(customerMapper.countByName("鈴木")).thenReturn(3);
            when(customerMapper.searchByNamePaged("鈴木", 50, 0)).thenReturn(List.of(c1, c2, c3));

            List<CustomerDTO> results = customerService.searchByNamePaged("鈴木", 0, 50);

            assertThat(results).hasSize(3);
            assertThat(results).extracting(CustomerDTO::getName)
                    .allMatch(name -> name.contains("鈴木"));
        }

        @Test
        @DisplayName("検索結果なし: 存在しない名前の場合は空リスト")
        void searchByName_noMatch_returnsEmpty() {
            when(customerMapper.countByName("存在しない顧客")).thenReturn(0);

            List<CustomerDTO> results = customerService.searchByNamePaged("存在しない顧客", 0, 50);

            assertThat(results).isEmpty();
        }
    }

    // ====================================================================
    // 高級組み合わせ検索テスト
    // ====================================================================

    @Nested
    @DisplayName("高級組み合わせ検索 — advancedSearch")
    class AdvancedSearchTests {

        @Test
        @DisplayName("車号+名前+地域の組み合わせ検索")
        void advancedSearch_combinedConditions_returnsIntersection() {
            Customer match = buildCustomer(1L, "田中太郎", "333", "北区");
            when(customerMapper.advancedSearch("333", "田中", "北区", null, null))
                    .thenReturn(List.of(match));

            List<CustomerDTO> results = customerService.advancedSearch(
                    "333", "田中", "北区", null, null);

            assertThat(results).hasSize(1);
            assertThat(results.get(0).getName()).isEqualTo("田中太郎");
            assertThat(results.get(0).getPlateNo()).isEqualTo("333");
            assertThat(results.get(0).getRegion()).isEqualTo("北区");
        }

        @Test
        @DisplayName("全条件空の場合は全件返す（Mapper のdynamic SQLで WHERE 1=1 のみ）")
        void advancedSearch_allEmpty_returnsAll() {
            List<Customer> allCustomers = List.of(
                    buildCustomer(1L, "田中", "100", "北区"),
                    buildCustomer(2L, "鈴木", "200", "南区"),
                    buildCustomer(3L, "佐藤", "300", "東区")
            );
            // 空文字列は emptyToNull で null に変換される
            when(customerMapper.advancedSearch(null, null, null, null, null))
                    .thenReturn(allCustomers);

            List<CustomerDTO> results = customerService.advancedSearch("", "", "", null, null);

            assertThat(results).hasSize(3);
            // emptyToNull が空文字列を null に変換して Mapper に渡すことを確認
            verify(customerMapper).advancedSearch(null, null, null, null, null);
        }

        @Test
        @DisplayName("時間範囲指定の検索")
        void advancedSearch_withDateRange() {
            LocalDateTime dateFrom = LocalDateTime.of(2026, 1, 1, 0, 0);
            LocalDateTime dateTo = LocalDateTime.of(2026, 2, 1, 0, 0);
            Customer match = buildCustomer(1L, "田中太郎", "333", "北区");
            when(customerMapper.advancedSearch(null, null, null, dateFrom, dateTo))
                    .thenReturn(List.of(match));

            List<CustomerDTO> results = customerService.advancedSearch(
                    "", "", "", dateFrom, dateTo);

            assertThat(results).hasSize(1);
            verify(customerMapper).advancedSearch(null, null, null, dateFrom, dateTo);
        }
    }

    // ====================================================================
    // 顧客詳細情報テスト
    // ====================================================================

    @Nested
    @DisplayName("顧客詳細情報 — getCustomerDetail")
    class CustomerDetailTests {

        @Test
        @DisplayName("顧客の詳細情報を正しく組み立てる")
        void getCustomerDetail_assemblesCorrectly() {
            Customer customer = buildCustomer(1L, "田中太郎", "333", "北区");
            when(customerMapper.selectById(1L)).thenReturn(customer);

            // 取引統計
            Map<String, Object> stats = new HashMap<>();
            stats.put("tx_count", 10);
            stats.put("total_amt", new BigDecimal("500000"));
            stats.put("total_wt", new BigDecimal("2000"));
            stats.put("first_tx", LocalDateTime.of(2024, 1, 15, 10, 0));
            stats.put("last_tx", LocalDateTime.of(2026, 2, 25, 14, 30));
            when(customerMapper.getCustomerStats(1L)).thenReturn(stats);

            // 月別統計
            Map<String, Object> monthStat = new HashMap<>();
            monthStat.put("month", "2026-02");
            monthStat.put("tx_count", 3);
            monthStat.put("total_amount", new BigDecimal("150000"));
            monthStat.put("total_weight", new BigDecimal("600"));
            when(customerMapper.getCustomerMonthlyStats(1L)).thenReturn(List.of(monthStat));

            // 品目統計
            Map<String, Object> productStat = new HashMap<>();
            productStat.put("product_name", "鉄スクラップ");
            productStat.put("tx_count", 8);
            productStat.put("total_weight", new BigDecimal("1500"));
            productStat.put("total_amount", new BigDecimal("375000"));
            when(customerMapper.getCustomerProductStats(1L)).thenReturn(List.of(productStat));

            CustomerDetailDTO detail = customerService.getCustomerDetail(1L);

            // 基本情報
            assertThat(detail.getName()).isEqualTo("田中太郎");
            assertThat(detail.getPlateNo()).isEqualTo("333");
            assertThat(detail.getRegion()).isEqualTo("北区");

            // 取引統計
            assertThat(detail.getTotalTransactions()).isEqualTo(10);
            assertThat(detail.getTotalAmount()).isEqualByComparingTo("500000");
            assertThat(detail.getTotalWeight()).isEqualByComparingTo("2000");
            assertThat(detail.getFirstTransactionDate())
                    .isEqualTo(LocalDateTime.of(2024, 1, 15, 10, 0));
            assertThat(detail.getLastTransactionDate())
                    .isEqualTo(LocalDateTime.of(2026, 2, 25, 14, 30));

            // 月別推移
            assertThat(detail.getMonthlyTrend()).hasSize(1);
            assertThat(detail.getMonthlyTrend().get(0).getMonth()).isEqualTo("2026-02");

            // 品目構成
            assertThat(detail.getProductComposition()).hasSize(1);
            assertThat(detail.getProductComposition().get(0).getProductName()).isEqualTo("鉄スクラップ");

            // Top5（品目構成から上位5件）
            assertThat(detail.getTopProducts()).hasSize(1);
        }

        @Test
        @DisplayName("存在しない顧客IDの場合は例外")
        void getCustomerDetail_notFound_throwsException() {
            when(customerMapper.selectById(999L)).thenReturn(null);

            assertThatThrownBy(() -> customerService.getCustomerDetail(999L))
                    .isInstanceOf(RuntimeException.class);
        }

        @Test
        @DisplayName("取引がない顧客でも正しく組み立てる")
        void getCustomerDetail_noTransactions_handlesGracefully() {
            Customer customer = buildCustomer(2L, "新規顧客", "999", "西区");
            when(customerMapper.selectById(2L)).thenReturn(customer);

            // 空の統計データ
            Map<String, Object> stats = new HashMap<>();
            stats.put("tx_count", 0);
            stats.put("total_amt", BigDecimal.ZERO);
            stats.put("total_wt", BigDecimal.ZERO);
            stats.put("first_tx", null);
            stats.put("last_tx", null);
            when(customerMapper.getCustomerStats(2L)).thenReturn(stats);
            when(customerMapper.getCustomerMonthlyStats(2L)).thenReturn(Collections.emptyList());
            when(customerMapper.getCustomerProductStats(2L)).thenReturn(Collections.emptyList());

            CustomerDetailDTO detail = customerService.getCustomerDetail(2L);

            assertThat(detail.getTotalTransactions()).isEqualTo(0);
            assertThat(detail.getTotalAmount()).isEqualByComparingTo("0");
            assertThat(detail.getFirstTransactionDate()).isNull();
            assertThat(detail.getLastTransactionDate()).isNull();
            assertThat(detail.getMonthlyTrend()).isEmpty();
            assertThat(detail.getProductComposition()).isEmpty();
            assertThat(detail.getTopProducts()).isEmpty();
        }

        /**
         * 実在するバグの修正: GET /customers/{id}/detail はこの項目を一度も返しておらず、
         * 顧客詳細と取引履歴の「この客の今」は開き直すたびに空欄になっていた。
         */
        @Test
        @DisplayName("インボイス登録番号を返す（builder に組み込み漏れがあると空になる）")
        void getCustomerDetail_returnsInvoiceRegistration() {
            Customer customer = buildCustomer(1L, "田中太郎", "333", "北区");
            customer.setInvoiceRegistration("T1234567890123");
            when(customerMapper.selectById(1L)).thenReturn(customer);

            Map<String, Object> stats = new HashMap<>();
            stats.put("tx_count", 0);
            stats.put("total_amt", BigDecimal.ZERO);
            stats.put("total_wt", BigDecimal.ZERO);
            when(customerMapper.getCustomerStats(1L)).thenReturn(stats);
            when(customerMapper.getCustomerMonthlyStats(1L)).thenReturn(Collections.emptyList());
            when(customerMapper.getCustomerProductStats(1L)).thenReturn(Collections.emptyList());

            CustomerDetailDTO detail = customerService.getCustomerDetail(1L);

            assertThat(detail.getInvoiceRegistration()).isEqualTo("T1234567890123");
        }
    }

    // ====================================================================
    // 特殊文字・SQL注入防護テスト
    // ====================================================================

    @Nested
    @DisplayName("特殊文字・SQL注入防護")
    class SpecialCharacterTests {

        @Test
        @DisplayName("SQL注入パターンが入力されても安全にMapperに渡される")
        void search_specialCharacters_noInjection() {
            String malicious = "'; DROP TABLE customers; --";
            when(customerMapper.countByName(malicious)).thenReturn(1);
            when(customerMapper.searchByNamePaged(malicious, 50, 0))
                    .thenReturn(Collections.emptyList());

            List<CustomerDTO> results = customerService.searchByNamePaged(malicious, 0, 50);

            // Mapper に渡されるパラメータは PreparedStatement でバインドされるため安全
            assertThat(results).isEmpty();
            verify(customerMapper).searchByNamePaged(malicious, 50, 0);
        }

        @Test
        @DisplayName("車号にSQL注入パターンが含まれても安全")
        void searchByPlateNo_sqlInjection_safe() {
            String malicious = "333 OR 1=1";
            when(customerMapper.findByExactPlateNo(malicious)).thenReturn(Collections.emptyList());

            List<CustomerDTO> results = customerService.searchByPlateNo(malicious);

            assertThat(results).isEmpty();
            verify(customerMapper).findByExactPlateNo(malicious);
        }

        @Test
        @DisplayName("空白文字のみの入力はnullに変換される（advancedSearch）")
        void advancedSearch_whitespaceOnly_treatedAsNull() {
            when(customerMapper.advancedSearch(null, null, null, null, null))
                    .thenReturn(Collections.emptyList());

            List<CustomerDTO> results = customerService.advancedSearch(
                    "   ", "  ", "  ", null, null);

            // emptyToNull が空白をtrimしてnullに変換
            verify(customerMapper).advancedSearch(null, null, null, null, null);
            assertThat(results).isEmpty();
        }
    }

    // ====================================================================
    // CRUD操作テスト
    // ====================================================================

    @Nested
    @DisplayName("CRUD操作")
    class CrudTests {

        @Test
        @DisplayName("顧客作成時にcreatedAtとupdatedAtが設定される")
        void create_setsTimestamps() {
            CustomerDTO dto = CustomerDTO.builder()
                    .name("新規顧客")
                    .plateNo("555")
                    .region("東区")
                    .build();

            when(customerMapper.insert(any(Customer.class))).thenReturn(1);

            customerService.create(dto);

            verify(customerMapper).insert(ArgumentMatchers.<Customer>argThat(customer ->
                    customer.getCreatedAt() != null && customer.getUpdatedAt() != null
            ));
        }

        @Test
        @DisplayName("顧客更新時にupdatedAtのみ更新される")
        void update_updatesTimestamp() {
            Customer existing = buildCustomer(1L, "田中太郎", "333", "北区");
            existing.setCreatedAt(LocalDateTime.of(2024, 1, 1, 0, 0));
            when(customerMapper.selectById(1L)).thenReturn(existing);
            when(customerMapper.updateById(any(Customer.class))).thenReturn(1);

            CustomerDTO updateDto = CustomerDTO.builder().name("田中太郎（更新）").build();
            customerService.update(1L, updateDto);

            verify(customerMapper).updateById(ArgumentMatchers.<Customer>argThat(customer ->
                    customer.getUpdatedAt() != null &&
                    customer.getName().equals("田中太郎（更新）")
            ));
        }
    }

    // ====================================================================
    // V7 — 支払方法設定（default_payment_method / closing_day / payment_day）
    // ====================================================================

    @Nested
    @DisplayName("V7: 支払方法設定 — 永続化・明示nullクリア・検証")
    class PaymentConfigTests {

        @Test
        @DisplayName("create: 3項目が永続化されDTOに返る")
        void create_persistsPaymentConfig() {
            CustomerDTO dto = CustomerDTO.builder()
                    .name("法人顧客")
                    .plateNo("777")
                    .defaultPaymentMethod("MONTHLY")
                    .closingDay(20)
                    .paymentDay(10)
                    .build();
            when(customerMapper.insert(any(Customer.class))).thenReturn(1);

            CustomerDTO result = customerService.create(dto);

            assertThat(result.getDefaultPaymentMethod()).isEqualTo("MONTHLY");
            assertThat(result.getClosingDay()).isEqualTo(20);
            assertThat(result.getPaymentDay()).isEqualTo(10);
        }

        @Test
        @DisplayName("update: paymentTermsUpdate=true で3項目の値が更新される")
        void update_persistsPaymentConfig() {
            Customer existing = buildCustomer(1L, "法人顧客", "777", "北区");
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO dto = CustomerDTO.builder()
                    .paymentTermsUpdate(true)
                    .defaultPaymentMethod("MONTHLY")
                    .closingDay(25)
                    .paymentDay(31)
                    .build();
            CustomerDTO result = customerService.update(1L, dto);

            assertThat(result.getDefaultPaymentMethod()).isEqualTo("MONTHLY");
            assertThat(result.getClosingDay()).isEqualTo(25);
            assertThat(result.getPaymentDay()).isEqualTo(31);
        }

        @Test
        @DisplayName("update: paymentTermsUpdate=true + 明示null = 保存値のクリア（契約セマンティクス）")
        void update_explicitNullClearsPaymentConfig() {
            Customer existing = buildCustomer(1L, "法人顧客", "777", "北区");
            existing.setDefaultPaymentMethod("MONTHLY");
            existing.setClosingDay(20);
            existing.setPaymentDay(10);
            when(customerMapper.selectById(1L)).thenReturn(existing);

            // 編集モーダルは常に3項目+フラグを明示送信する。フラグあり + null = クリア。
            CustomerDTO dto = CustomerDTO.builder()
                    .paymentTermsUpdate(true)
                    .defaultPaymentMethod(null)
                    .closingDay(null)
                    .paymentDay(null)
                    .build();
            CustomerDTO result = customerService.update(1L, dto);

            assertThat(result.getDefaultPaymentMethod()).isNull();
            assertThat(result.getClosingDay()).isNull();
            assertThat(result.getPaymentDay()).isNull();
            // MyBatis Plusのnullスキップを迂回するUpdateWrapper書き込みが実行される
            verify(customerMapper, times(1)).update(isNull(), any());
        }

        @Test
        @DisplayName("Fix1: フラグなしの部分更新では3項目に触れない（保存値保持・強制書込なし）")
        void update_withoutFlagPreservesPaymentConfig() {
            Customer existing = buildCustomer(1L, "法人顧客", "777", "北区");
            existing.setDefaultPaymentMethod("MONTHLY");
            existing.setClosingDay(20);
            existing.setPaymentDay(10);
            when(customerMapper.selectById(1L)).thenReturn(existing);

            // 既存フロントの部分更新PUT（features単独更新など）を模擬 — 3項目は未送信(null)
            CustomerDTO dto = CustomerDTO.builder()
                    .features("白いトラック")
                    .build();
            CustomerDTO result = customerService.update(1L, dto);

            // 保存値は保持される（NULL上書きされない）
            assertThat(result.getDefaultPaymentMethod()).isEqualTo("MONTHLY");
            assertThat(result.getClosingDay()).isEqualTo(20);
            assertThat(result.getPaymentDay()).isEqualTo(10);
            // UpdateWrapper の強制書き込み（null→NULLクリア）は実行されない
            verify(customerMapper, never()).update(isNull(), any());
        }

        @Test
        @DisplayName("Fix1: フラグなしなら3項目に値が入っていても書き込まない（契約: フラグが唯一のスイッチ）")
        void update_withoutFlagIgnoresPaymentFieldValues() {
            Customer existing = buildCustomer(1L, "法人顧客", "777", "北区");
            existing.setDefaultPaymentMethod("MONTHLY");
            existing.setClosingDay(20);
            existing.setPaymentDay(10);
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO dto = CustomerDTO.builder()
                    .defaultPaymentMethod("TRANSFER")
                    .closingDay(15)
                    .paymentDay(5)
                    .build();
            CustomerDTO result = customerService.update(1L, dto);

            assertThat(result.getDefaultPaymentMethod()).isEqualTo("MONTHLY");
            assertThat(result.getClosingDay()).isEqualTo(20);
            assertThat(result.getPaymentDay()).isEqualTo(10);
            verify(customerMapper, never()).update(isNull(), any());
        }

        @Test
        @DisplayName("不正な支払方法（CHECK）は拒否")
        void create_invalidMethodRejected() {
            CustomerDTO dto = CustomerDTO.builder()
                    .name("法人顧客")
                    .defaultPaymentMethod("CHECK")
                    .build();

            assertThatThrownBy(() -> customerService.create(dto))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("defaultPaymentMethod");
            verify(customerMapper, never()).insert(any(Customer.class));
        }

        @Test
        @DisplayName("締日0/32は拒否（1-31のみ）")
        void update_invalidClosingDayRejected() {
            assertThatThrownBy(() -> customerService.update(1L,
                    CustomerDTO.builder().closingDay(0).build()))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("closingDay");
            assertThatThrownBy(() -> customerService.update(1L,
                    CustomerDTO.builder().closingDay(32).build()))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("支払日32は拒否（1-31のみ）")
        void update_invalidPaymentDayRejected() {
            assertThatThrownBy(() -> customerService.update(1L,
                    CustomerDTO.builder().paymentDay(32).build()))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("paymentDay");
        }
    }

    @Nested
    @DisplayName("V26/F8: 販売条件（売掛回収条件 + 販売税率の書き込み断線修復）")
    class SalesTermsTests {

        @Test
        @DisplayName("create: 販売条件3項目が永続化されDTOに返る（V25 断線の回帰 — toEntity/toDTO が map すること）")
        void create_persistsSalesTerms() {
            CustomerDTO dto = CustomerDTO.builder()
                    .name("富山繫")
                    .plateNo("888")
                    .isSalesPartner(true)
                    .salesTaxRate(new java.math.BigDecimal("8.00"))
                    .salesClosingDay(31)
                    .salesPaymentDay(31)
                    .build();
            when(customerMapper.insert(any(Customer.class))).thenReturn(1);

            CustomerDTO result = customerService.create(dto);

            assertThat(result.getSalesTaxRate()).isEqualByComparingTo("8.00");
            assertThat(result.getSalesClosingDay()).isEqualTo(31);
            assertThat(result.getSalesPaymentDay()).isEqualTo(31);
        }

        @Test
        @DisplayName("update: salesTermsUpdate=true で3項目（締日/入金日/税率）が更新される")
        void update_persistsSalesTerms() {
            Customer existing = buildCustomer(1L, "富山繫", "888", "北区");
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO dto = CustomerDTO.builder()
                    .salesTermsUpdate(true)
                    .salesClosingDay(31)
                    .salesPaymentDay(31)
                    .salesTaxRate(new java.math.BigDecimal("10.00"))
                    .build();
            CustomerDTO result = customerService.update(1L, dto);

            assertThat(result.getSalesClosingDay()).isEqualTo(31);
            assertThat(result.getSalesPaymentDay()).isEqualTo(31);
            assertThat(result.getSalesTaxRate()).isEqualByComparingTo("10.00");
            // null クリア保証の UpdateWrapper 書き込みが実行される
            verify(customerMapper, times(1)).update(isNull(), any());
        }

        @Test
        @DisplayName("update: salesTermsUpdate=true + 明示null = クリア（paymentTermsUpdate と同じ契約）")
        void update_explicitNullClearsSalesTerms() {
            Customer existing = buildCustomer(1L, "富山繫", "888", "北区");
            existing.setSalesClosingDay(31);
            existing.setSalesPaymentDay(31);
            existing.setSalesTaxRate(new java.math.BigDecimal("8.00"));
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO dto = CustomerDTO.builder()
                    .salesTermsUpdate(true)
                    .salesClosingDay(null)
                    .salesPaymentDay(null)
                    .salesTaxRate(null)
                    .build();
            CustomerDTO result = customerService.update(1L, dto);

            assertThat(result.getSalesClosingDay()).isNull();
            assertThat(result.getSalesPaymentDay()).isNull();
            assertThat(result.getSalesTaxRate()).isNull();
            verify(customerMapper, times(1)).update(isNull(), any());
        }

        @Test
        @DisplayName("フラグなしの部分更新では3項目に触れない（値が入っていても無視）")
        void update_withoutFlagPreservesSalesTerms() {
            Customer existing = buildCustomer(1L, "富山繫", "888", "北区");
            existing.setSalesClosingDay(31);
            existing.setSalesPaymentDay(31);
            existing.setSalesTaxRate(new java.math.BigDecimal("8.00"));
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO dto = CustomerDTO.builder()
                    .features("大口の売り先")
                    .salesClosingDay(15)   // フラグなしなら無視される
                    .build();
            CustomerDTO result = customerService.update(1L, dto);

            assertThat(result.getSalesClosingDay()).isEqualTo(31);
            assertThat(result.getSalesPaymentDay()).isEqualTo(31);
            assertThat(result.getSalesTaxRate()).isEqualByComparingTo("8.00");
            verify(customerMapper, never()).update(isNull(), any());
        }

        @Test
        @DisplayName("両フラグは独立 — paymentTermsUpdate だけでは販売条件に触れない")
        void paymentTermsFlagDoesNotTouchSalesTerms() {
            Customer existing = buildCustomer(1L, "西田工業", "999", "北区");
            existing.setSalesClosingDay(25);
            existing.setSalesPaymentDay(10);
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO dto = CustomerDTO.builder()
                    .paymentTermsUpdate(true)
                    .defaultPaymentMethod("MONTHLY")
                    .closingDay(20)
                    .paymentDay(15)
                    .build();
            CustomerDTO result = customerService.update(1L, dto);

            // 仕入側は更新され、売掛側は保持される（既買既売の相手で両側が混ざらない）
            assertThat(result.getClosingDay()).isEqualTo(20);
            assertThat(result.getSalesClosingDay()).isEqualTo(25);
            assertThat(result.getSalesPaymentDay()).isEqualTo(10);
        }

        @Test
        @DisplayName("売掛締日/入金日の 0・32 は拒否（1-31のみ）")
        void invalidSalesDaysRejected() {
            assertThatThrownBy(() -> customerService.update(1L,
                    CustomerDTO.builder().salesClosingDay(0).build()))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("salesClosingDay");
            assertThatThrownBy(() -> customerService.update(1L,
                    CustomerDTO.builder().salesPaymentDay(32).build()))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("salesPaymentDay");
        }
    }

    // ====================================================================
    // インボイス登録番号 — InvoiceRegistrationNormalizer を通した書き込み
    // ====================================================================

    @Nested
    @DisplayName("インボイス登録番号 — 正規化・検証を通した書き込み")
    class InvoiceRegistrationTests {

        @Test
        @DisplayName("update: 全角入力がT+13桁に正規化されて保存される")
        void update_normalizesFullWidthInvoiceRegistration() {
            Customer existing = buildCustomer(1L, "田中太郎", "333", "北区");
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO dto = CustomerDTO.builder()
                    .invoiceRegistration("（Ｔ９２３４５６７８９０１２３）")
                    .build();
            customerService.update(1L, dto);

            ArgumentCaptor<Customer> captor = ArgumentCaptor.forClass(Customer.class);
            verify(customerMapper).updateById(captor.capture());
            assertThat(captor.getValue().getInvoiceRegistration()).isEqualTo("T9234567890123");
            assertThat(captor.getValue().getInvoiceRegistrationStatus()).isEqualTo("UNVERIFIED");
            assertThat(captor.getValue().getInvoiceRegistrationVerifiedAt()).isNull();
        }

        /**
         * validatePaymentConfig(dto) の直後という配置がそのまま効いていることの証拠 ——
         * 不正値は customerMapper.selectById すら呼ばれる前に落ちる
         * （DB を1行も読み書きする前に400で落とすため、という配置の理由そのものを確認する）。
         */
        @Test
        @DisplayName("update: 不正な登録番号はDBに触れる前に400で止まる")
        void update_invalidInvoiceRegistrationRejectedBeforeAnyDbAccess() {
            CustomerDTO dto = CustomerDTO.builder()
                    .invoiceRegistration("T123")
                    .build();

            assertThatThrownBy(() -> customerService.update(1L, dto))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("T")
                    .hasMessageContaining("13桁");

            verify(customerMapper, never()).selectById(anyLong());
            verify(customerMapper, never()).updateById(any(Customer.class));
        }

        @Test
        @DisplayName("検査用数字: 2 桁を入れ替えた新しい番号は作成でも変更でも 400・入っている番号のまま保存し直すのは通す")
        void checkDigitIsCheckedOnlyForNewNumbers() {
            // 10-30 伝票 102283: T2810… を T2801… と打った（検査用数字が合わない）
            assertThatThrownBy(() -> customerService.create(CustomerDTO.builder().name("検査商店")
                    .invoiceRegistration("T2801754663577").build()))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("検査用数字");

            Customer existing = buildCustomer(1L, "田中太郎", "333", "北区");
            existing.setInvoiceRegistration("T1234567890123");   // 既に入っている合わない番号
            when(customerMapper.selectById(1L)).thenReturn(existing);
            assertThatThrownBy(() -> customerService.update(1L, CustomerDTO.builder()
                    .invoiceRegistration("T2801754663577").build()))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("検査用数字");
            CustomerDTO same = customerService.update(1L, CustomerDTO.builder().invoiceRegistration("T1234567890123").build());
            assertThat(same.getInvoiceRegistration()).as("変えていない番号では止めない（営業を挡めない）").isEqualTo("T1234567890123");
        }

        @Test
        @DisplayName("update: 空白のみの入力は登録番号をクリアする（空文字が入る）")
        void update_blankInvoiceRegistrationClearsToEmptyString() {
            Customer existing = buildCustomer(1L, "田中太郎", "333", "北区");
            existing.setInvoiceRegistration("T1234567890123");
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO dto = CustomerDTO.builder().invoiceRegistration("   ").build();
            CustomerDTO result = customerService.update(1L, dto);

            assertThat(result.getInvoiceRegistration()).isEqualTo("");
        }

        @Test
        @DisplayName("update: null（未指定）は既存の登録番号に触らない")
        void update_nullInvoiceRegistrationLeavesExistingValueUntouched() {
            Customer existing = buildCustomer(1L, "田中太郎", "333", "北区");
            existing.setInvoiceRegistration("T1234567890123");
            when(customerMapper.selectById(1L)).thenReturn(existing);

            // features 単独更新のような部分更新を模擬（invoiceRegistration は未送信 = null）
            CustomerDTO dto = CustomerDTO.builder().features("白いトラック").build();
            CustomerDTO result = customerService.update(1L, dto);

            assertThat(result.getInvoiceRegistration()).isEqualTo("T1234567890123");
            assertThat(result.getInvoiceRegistrationStatus()).isEqualTo("UNVERIFIED");
        }

        @Test
        @DisplayName("picker確認: 状態・確認元・サーバ時刻を番号と同時に保存する")
        void update_savesExplicitVerificationMetadata() {
            Customer existing = buildCustomer(1L, "田中太郎", "333", "北区");
            existing.setInvoiceRegistration("T1234567890123");
            existing.setInvoiceRegistrationStatus("UNVERIFIED");
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO dto = CustomerDTO.builder()
                    .invoiceRegistration("T1234567890123")
                    .invoiceRegistrationStatus("VERIFIED_REGISTERED")
                    .invoiceRegistrationVerificationSource("NTA_API")
                    .invoiceRegistrationVerificationUpdate(true)
                    .build();

            CustomerDTO result = customerService.update(1L, dto);

            assertThat(result.getInvoiceRegistrationStatus()).isEqualTo("VERIFIED_REGISTERED");
            assertThat(result.getInvoiceRegistrationVerificationSource()).isEqualTo("NTA_API");
            assertThat(result.getInvoiceRegistrationVerifiedAt()).isNotNull();
        }

        @Test
        @DisplayName("手入力で番号を変更すると、古い確認済み状態を未確認へ戻す")
        void update_changedNumberClearsOldVerification() {
            Customer existing = buildCustomer(1L, "田中太郎", "333", "北区");
            existing.setInvoiceRegistration("T1234567890123");
            existing.setInvoiceRegistrationStatus("VERIFIED_REGISTERED");
            existing.setInvoiceRegistrationVerifiedAt(LocalDateTime.now().minusDays(1));
            existing.setInvoiceRegistrationVerificationSource("NTA_API");
            when(customerMapper.selectById(1L)).thenReturn(existing);

            CustomerDTO result = customerService.update(1L,
                    CustomerDTO.builder().invoiceRegistration("T9999999999999").build());

            assertThat(result.getInvoiceRegistrationStatus()).isEqualTo("UNVERIFIED");
            assertThat(result.getInvoiceRegistrationVerifiedAt()).isNull();
            assertThat(result.getInvoiceRegistrationVerificationSource()).isEqualTo("MANUAL_ENTRY");
        }

        @Test
        @DisplayName("確認済みは番号と確認元が揃わない限り保存しない")
        void update_rejectsUnfoundedVerifiedStatus() {
            Customer existing = buildCustomer(1L, "田中太郎", "333", "北区");
            when(customerMapper.selectById(1L)).thenReturn(existing);

            assertThatThrownBy(() -> customerService.update(1L, CustomerDTO.builder()
                    .invoiceRegistration("")
                    .invoiceRegistrationStatus("VERIFIED_REGISTERED")
                    .invoiceRegistrationVerificationSource("NTA_API")
                    .invoiceRegistrationVerificationUpdate(true)
                    .build()))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("空");
        }

        @Test
        @DisplayName("create: update と同じ正規化を通る")
        void create_normalizesInvoiceRegistrationSameAsUpdate() {
            CustomerDTO dto = CustomerDTO.builder()
                    .name("新規顧客")
                    .invoiceRegistration("（Ｔ９２３４５６７８９０１２３）")
                    .build();
            when(customerMapper.insert(any(Customer.class))).thenReturn(1);

            CustomerDTO result = customerService.create(dto);

            assertThat(result.getInvoiceRegistration()).isEqualTo("T9234567890123");
        }

        /**
         * bulkImport は CSV 取込という性質上、寛容にする（create の厳格な400とは意図的に違う）。
         * 1行の打ち間違いでバッチ全体を落とさないこと。この寛容化ロジック自体が
         * try/catch という新しい分岐を持つため、独立して固定しておく。
         */
        @Test
        @DisplayName("bulkImport: 不正な登録番号は無視してnullにし、その行の取込自体は続行する")
        void bulkImport_invalidInvoiceRegistrationIgnoredButRowStillImported() {
            when(customerMapper.selectList(any())).thenReturn(Collections.emptyList());
            when(customerMapper.insert(any(Customer.class))).thenReturn(1);

            CustomerDTO dto = CustomerDTO.builder()
                    .name("新規顧客")
                    .plateNo("999")
                    .invoiceRegistration("T123") // 不正（13桁でない）
                    .build();

            int imported = customerService.bulkImport(List.of(dto));

            assertThat(imported).isEqualTo(1);
            ArgumentCaptor<Customer> captor = ArgumentCaptor.forClass(Customer.class);
            verify(customerMapper).insert(captor.capture());
            assertThat(captor.getValue().getInvoiceRegistration()).isNull();
            assertThat(captor.getValue().getInvoiceRegistrationStatus()).isEqualTo("UNVERIFIED");
            assertThat(captor.getValue().getInvoiceRegistrationVerifiedAt()).isNull();
        }
    }

    /* ══════════ 削除は止めない・一緒に消える物を提醒する（大王 2026-11-02 が 2026-09-03「3 年内不让删」を覆した） ══════════ */

    private void idDocumentRow(java.time.LocalDateTime copiedAt, long images, long audits) {
        idDocumentRow(copiedAt, images, 0, audits);
    }

    private void idDocumentRow(java.time.LocalDateTime copiedAt, long images, long scanJobs,
                               long audits) {
        java.util.Map<String, Object> row = new java.util.HashMap<>();
        row.put("copied_at", copiedAt == null ? null : java.sql.Timestamp.valueOf(copiedAt));
        row.put("images", images);
        row.put("scan_jobs", scanJobs);
        row.put("audits", audits);
        org.mockito.Mockito.when(jdbcTemplate.queryForList(
                        org.mockito.ArgumentMatchers.contains("id_document_copied_at"),
                        org.mockito.ArgumentMatchers.eq(7L)))
                .thenReturn(java.util.List.of(row));
    }

    @Test
    @DisplayName("🔴 保存期間内の本人確認の記録があっても消す（止めない）。提醒は ID_RETENTION と保存期限")
    void deleteGoesThroughEvenWithinRetention() {
        idDocumentRow(java.time.LocalDateTime.now().minusMonths(6), 1, 4);

        CustomerService.DeleteCheck check = customerService.deleteCheck(7L);
        assertThat(check.warnings()).containsExactly(CustomerService.WARN_ID_RETENTION);
        assertThat(check.idKeepUntil()).isNotNull();

        customerService.delete(7L, DELETER);
        verify(customerMapper).deleteById(7L);
    }

    @Test
    @DisplayName("提醒の材料は数字で返す（写し・完了したスキャン・監査の件数）")
    void theWarningCarriesTheCounts() {
        idDocumentRow(java.time.LocalDateTime.now().minusMonths(6), 2, 3, 9);

        CustomerService.DeleteCheck check = customerService.deleteCheck(7L);
        assertThat(check.idImages()).isEqualTo(2);
        assertThat(check.scanJobs()).isEqualTo(3);
        assertThat(check.audits()).isEqualTo(9);
    }

    @Test
    @DisplayName("標記だけ・監査の行だけの顧客には保存期間の提醒を出さない（2026-09-04 の裁定・印は一括で立つ）")
    void aMarkOrAuditsAloneDoNotWarn() {
        idDocumentRow(java.time.LocalDateTime.now().minusDays(1), 0, 0, 40);

        assertThat(customerService.deleteCheck(7L).warnings()).isEmpty();
    }

    @Test
    @DisplayName("紙だけ出した便（画像ゼロ・完了したスキャンあり）は提醒する —— 実体で判定する")
    void paperOnlyScansWarn() {
        idDocumentRow(java.time.LocalDateTime.now().minusDays(1), 0, 1, 2);

        assertThat(customerService.deleteCheck(7L).warnings()).containsExactly(CustomerService.WARN_ID_RETENTION);
    }

    @Test
    @DisplayName("3 年を過ぎた記録には保存期間の提醒を出さない")
    void noRetentionWarningOnceExpired() {
        idDocumentRow(java.time.LocalDateTime.now().minusYears(3).minusDays(1), 1, 3);

        assertThat(customerService.deleteCheck(7L).warnings()).isEmpty();
        customerService.delete(7L, DELETER);
        verify(customerMapper).deleteById(7L);
    }

    @Test
    @DisplayName("記録が 1 件も無い顧客は提醒なしで消せる")
    void customersWithoutAnyIdDocumentAreUnaffected() {
        idDocumentRow(null, 0, 0);

        assertThat(customerService.deleteCheck(7L).warnings()).isEmpty();
        customerService.delete(7L, DELETER);
        verify(customerMapper).deleteById(7L);
    }

    @Test
    @DisplayName("🔴 来店時の本人確認・証件の預かりは顧客より先に外す（外部キーと ck_cid_intake_attached_pair で落とさない）")
    void visitVerificationsAndIntakesAreReleasedBeforeTheRowGoes() {
        idDocumentRow(null, 0, 0);

        customerService.delete(7L, DELETER);

        var order = inOrder(jdbcTemplate, customerMapper);
        order.verify(jdbcTemplate).update(contains("DELETE FROM counter_visit_verifications"), eq(7L));
        order.verify(jdbcTemplate).update(contains("UPDATE customer_id_document_intake"), eq(7L));
        order.verify(jdbcTemplate).update(contains("DELETE FROM customer_id_document_intake"), eq(7L));
        order.verify(customerMapper).deleteById(7L);
    }

    static final com.scrapmetalrecycling.util.CustomerDeletionAudit.Actor DELETER =
            new com.scrapmetalrecycling.util.CustomerDeletionAudit.Actor(3L, "合成管理者", "192.0.2.10");

    @Test
    @DisplayName("🔴 消す前に同じ流れで削除の控えを書く（大王 2026-10-10 P0 ⑤）")
    void deletionIsAuditedBeforeTheRowGoes() {
        idDocumentRow(null, 0, 0);

        customerService.delete(7L, DELETER);

        var order = org.mockito.Mockito.inOrder(jdbcTemplate, customerMapper);
        order.verify(jdbcTemplate).update(org.mockito.ArgumentMatchers.contains("INSERT INTO customer_deletion_audit"),
                org.mockito.ArgumentMatchers.eq(3L), org.mockito.ArgumentMatchers.eq("合成管理者"),
                org.mockito.ArgumentMatchers.eq("192.0.2.10"), org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.eq(7L));
        order.verify(customerMapper).deleteById(7L);
    }

    @Test
    @DisplayName("保存期間内の記録を持つ顧客を消しても、消す前に削除の控えを書く")
    void aRetainedRecordDeletionIsStillAudited() {
        idDocumentRow(java.time.LocalDateTime.now().minusMonths(6), 1, 4);

        customerService.delete(7L, DELETER);

        var order = org.mockito.Mockito.inOrder(jdbcTemplate, customerMapper);
        order.verify(jdbcTemplate).update(contains("INSERT INTO customer_deletion_audit"),
                eq(3L), eq("合成管理者"), eq("192.0.2.10"), any(), eq(7L));
        order.verify(customerMapper).deleteById(7L);
    }
}
