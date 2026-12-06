package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.lang.reflect.Method;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 車号前方一致検索テスト（F8/P3-5）
 *
 * ナンバープレートの一連番号は最大4桁。1-3桁の入力では完全一致が必ず空になり、
 * 現場が「この客は登録されていない」と誤認する。前方一致経路がその穴を塞ぐ。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("CustomerService 車号前方一致検索テスト")
class CustomerServicePlatePrefixTest {

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private SlipMapper slipMapper;

    @Mock
    private com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper formerIdentityMapper;

    /** Phase 0（vehicle-plate-customer-matching）: 未スタブなら空 List/Map を返すので既存期待値に影響しない */
    @Mock
    private com.scrapmetalrecycling.mapper.CustomerHistoryMapper customerHistoryMapper;

    @InjectMocks
    private CustomerService customerService;

    private Customer buildCustomer(Long id, String name, String plateNo) {
        return Customer.builder()
                .id(id)
                .name(name)
                .plateNo(plateNo)
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();
    }

    @Nested
    @DisplayName("前方一致のヒット")
    class PrefixHit {

        @Test
        @DisplayName("3桁入力で前方一致した顧客を返す")
        void testPrefixMatch() {
            when(customerMapper.findByPlateNoPrefix("123")).thenReturn(Arrays.asList(
                    buildCustomer(1L, "山田運送", "1234"),
                    buildCustomer(2L, "鈴木商店", "1239")));

            List<CustomerDTO> results = customerService.searchByPlateNoPrefix("123");

            assertThat(results).hasSize(2);
            assertThat(results).extracting(CustomerDTO::getPlateNo)
                    .containsExactly("1234", "1239");
        }

        @Test
        @DisplayName("旧車号の回溯は行わない（完全一致経路だけの救済）")
        void testNoFormerIdentityLookup() {
            when(customerMapper.findByPlateNoPrefix("12")).thenReturn(new ArrayList<>());

            List<CustomerDTO> results = customerService.searchByPlateNoPrefix("12");

            assertThat(results).isEmpty();
            verifyNoInteractions(formerIdentityMapper);
        }
    }

    @Nested
    @DisplayName("ワイルドカード剥離")
    class WildcardStripping {

        @Test
        @DisplayName("% と _ は剥がしてから mapper に渡す（全件マッチ防止）")
        void testStripsLikeWildcards() {
            when(customerMapper.findByPlateNoPrefix(anyString())).thenReturn(new ArrayList<>());

            customerService.searchByPlateNoPrefix("1%2_3");

            ArgumentCaptor<String> captor = ArgumentCaptor.forClass(String.class);
            verify(customerMapper).findByPlateNoPrefix(captor.capture());
            assertThat(captor.getValue()).isEqualTo("123");
        }

        @Test
        @DisplayName("英数字とハイフンは残す")
        void testKeepsAlnumAndHyphen() {
            when(customerMapper.findByPlateNoPrefix(anyString())).thenReturn(new ArrayList<>());

            customerService.searchByPlateNoPrefix("あA1-2　");

            ArgumentCaptor<String> captor = ArgumentCaptor.forClass(String.class);
            verify(customerMapper).findByPlateNoPrefix(captor.capture());
            assertThat(captor.getValue()).isEqualTo("A1-2");
        }
    }

    @Nested
    @DisplayName("空入力")
    class EmptyInput {

        @Test
        @DisplayName("null は空リスト（DBを叩かない）")
        void testNull() {
            assertThat(customerService.searchByPlateNoPrefix(null)).isEmpty();
            verify(customerMapper, never()).findByPlateNoPrefix(anyString());
        }

        @Test
        @DisplayName("空文字は空リスト（DBを叩かない）")
        void testEmpty() {
            assertThat(customerService.searchByPlateNoPrefix("")).isEmpty();
            verify(customerMapper, never()).findByPlateNoPrefix(anyString());
        }

        @Test
        @DisplayName("記号のみ（剥離後に空）は空リスト — LIKE '%' の全件返しを防ぐ")
        void testOnlyWildcards() {
            assertThat(customerService.searchByPlateNoPrefix("%%")).isEmpty();
            verify(customerMapper, never()).findByPlateNoPrefix(anyString());
        }
    }

    @Nested
    @DisplayName("SQL 口径ガード")
    class SqlGuard {

        private String prefixSql() {
            Method method = Arrays.stream(CustomerMapper.class.getDeclaredMethods())
                    .filter(m -> m.getName().equals("findByPlateNoPrefix"))
                    .findFirst()
                    .orElseThrow(() -> new AssertionError("findByPlateNoPrefix が見つかりません"));
            Select select = method.getAnnotation(Select.class);
            assertThat(select).as("@Select が必要").isNotNull();
            return String.join(" ", select.value());
        }

        @Test
        @DisplayName("統合済み顧客を除外する")
        void testExcludesMerged() {
            assertThat(prefixSql()).contains("merged_into_customer_id IS NULL");
        }

        @Test
        @DisplayName("前方一致（後方 % のみ）で LIMIT 20")
        void testPrefixOnlyAndLimit() {
            String sql = prefixSql();
            assertThat(sql).contains("plate_no LIKE CONCAT(#{prefix}, '%')");
            assertThat(sql).doesNotContain("CONCAT('%'");
            assertThat(sql).contains("LIMIT 20");
        }

        @Test
        @DisplayName("mapper が返す上限20件をそのまま通す（Service 側で削らない）")
        void testPassesThroughTwenty() {
            List<Customer> twenty = IntStream.rangeClosed(1, 20)
                    .mapToObj(i -> buildCustomer((long) i, "客" + i, "12" + String.format("%02d", i)))
                    .collect(java.util.stream.Collectors.toList());
            when(customerMapper.findByPlateNoPrefix("12")).thenReturn(twenty);

            assertThat(customerService.searchByPlateNoPrefix("12")).hasSize(20);
        }
    }
}
