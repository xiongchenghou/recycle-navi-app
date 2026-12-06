package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 身分証写しの 3 列（V74）と、住所・生年月日の書き込み口を固定する。
 *
 * <h2>ここで守っている 2 つの穴</h2>
 * <ol>
 *   <li><b>{@code PUT /customers/{id}} は idDocument* を絶対に書かない。</b>
 *       伝票画面の {@code selectCustomer} は Customer を丸ごと持ち回り、そのまま
 *       PUT へ返す。ここを素通しにすると、顧客を選んだだけで「写しを取った時刻」が
 *       クライアントの持っていた古い値へ巻き戻る。写しの標記は
 *       {@code /id-document/mark} とスキャン・アップロードだけが動かす。</li>
 *   <li><b>住所・生年月日は意図フラグ（{@code profileFieldsUpdate}）が要る。</b>
 *       {@code updateById} は null を SET 句から落とすので「消す」が効かない
 *       （写真の最後の 1 枚が消せなかったのと同じ形）。フラグが立った時だけ
 *       UpdateWrapper で 2 列を明示的に書く＝null もそのまま NULL になる。
 *       フラグの無い部分更新（車牌 inline 編集など）は 2 列に一切触れない。</li>
 * </ol>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("身分証写し・住所・生年月日のマッピング（V74）")
class CustomerIdDocumentFieldMappingTest {

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private com.scrapmetalrecycling.mapper.SlipMapper slipMapper;

    @Mock
    private com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper formerIdentityMapper;

    /** 改名・換車の留痕（customer_events）が jdbcTemplate を使う。null だと update() が NPE */
    @Mock private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;
    @InjectMocks
    private CustomerService customerService;

    @org.junit.jupiter.api.BeforeAll
    static void initTableInfo() {
        // LambdaQueryWrapper の SQL 化にはエンティティの TableInfo キャッシュが要る。
        // 他クラスの @BeforeAll に頼ると「単独で走らせたときだけ落ちる」になる。
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(
                new org.apache.ibatis.builder.MapperBuilderAssistant(
                        new com.baomidou.mybatisplus.core.MybatisConfiguration(), ""),
                Customer.class);
    }

    private static final LocalDateTime COPIED_AT = LocalDateTime.of(2026, 9, 3, 10, 30);

    private Customer existing() {
        return Customer.builder()
                .id(7L)
                .name("テスト商店")
                .plateNo("1234")
                .idDocumentCopiedAt(COPIED_AT)
                .idDocumentCopiedBy("係員テスト")
                .idDocumentType("運転免許証")
                .address("架空県架空市テスト1-2-3")
                .birthDate(LocalDate.of(1970, 1, 1))
                .idDocumentNo("999888777666")
                .build();
    }

    @Nested
    @DisplayName("読み出し")
    class Reading {

        @Test
        @DisplayName("toDTO は copiedAt をそのまま出し、copied を派生させる")
        void toDtoExposesCopiedAtAndDerivedFlag() {
            when(customerMapper.selectById(7L)).thenReturn(existing());

            CustomerDTO dto = customerService.getById(7L);

            assertThat(dto.getIdDocumentCopiedAt()).isEqualTo(COPIED_AT);
            assertThat(dto.getIdDocumentCopied()).isTrue();
            assertThat(dto.getAddress()).isEqualTo("架空県架空市テスト1-2-3");
            assertThat(dto.getBirthDate()).isEqualTo(LocalDate.of(1970, 1, 1));
            assertThat(dto.getIdDocumentNo())
                    .as("大王裁定 2026-09-03: 主档の番号は伏せずに出す")
                    .isEqualTo("999888777666");
        }

        @Test
        @DisplayName("copiedAt が NULL なら copied は false（真偽値の列は持たない）")
        void copiedIsFalseWhenTimestampIsNull() {
            Customer c = existing();
            c.setIdDocumentCopiedAt(null);
            when(customerMapper.selectById(7L)).thenReturn(c);

            assertThat(customerService.getById(7L).getIdDocumentCopied()).isFalse();
        }
    }

    @Nested
    @DisplayName("書き込み — PUT /customers/{id}")
    class Writing {

        @Test
        @DisplayName("本文に idDocument* が入っていても 3 列は動かない（伝票画面の往復で巻き戻さない）")
        void idDocumentColumnsAreIgnoredOnUpdate() {
            Customer stored = existing();
            when(customerMapper.selectById(7L)).thenReturn(stored);

            CustomerDTO body = new CustomerDTO();
            body.setFeatures("備考だけ直す");
            body.setIdDocumentCopiedAt(LocalDateTime.of(2020, 1, 1, 0, 0));
            body.setIdDocumentCopied(false);

            customerService.update(7L, body);

            ArgumentCaptor<Customer> saved = ArgumentCaptor.forClass(Customer.class);
            verify(customerMapper).updateById(saved.capture());
            assertThat(saved.getValue().getIdDocumentCopiedAt()).isEqualTo(COPIED_AT);
            assertThat(saved.getValue().getIdDocumentType()).isEqualTo("運転免許証");
            assertThat(saved.getValue().getIdDocumentCopiedBy()).isEqualTo("係員テスト");
        }

        @Test
        @DisplayName("意図フラグが無ければ住所・生年月日に触れない（部分更新で黙って消さない）")
        void profileFieldsUntouchedWithoutIntentFlag() {
            when(customerMapper.selectById(7L)).thenReturn(existing());

            CustomerDTO body = new CustomerDTO();
            body.setPlateNo("5678");

            customerService.update(7L, body);

            ArgumentCaptor<Customer> saved = ArgumentCaptor.forClass(Customer.class);
            verify(customerMapper).updateById(saved.capture());
            assertThat(saved.getValue().getAddress()).isEqualTo("架空県架空市テスト1-2-3");
            assertThat(saved.getValue().getBirthDate()).isEqualTo(LocalDate.of(1970, 1, 1));
            assertThat(saved.getValue().getIdDocumentNo()).isEqualTo("999888777666");
            verify(customerMapper, never()).update(isNull(), any(UpdateWrapper.class));
        }

        @Test
        @DisplayName("意図フラグが立てば UpdateWrapper で 2 列を明示的に書く（null = クリア）")
        void profileFieldsAreClearedThroughUpdateWrapper() {
            when(customerMapper.selectById(7L)).thenReturn(existing());

            CustomerDTO body = new CustomerDTO();
            body.setProfileFieldsUpdate(Boolean.TRUE);
            body.setAddress(null);
            body.setBirthDate(null);

            customerService.update(7L, body);

            @SuppressWarnings("unchecked")
            ArgumentCaptor<UpdateWrapper<Customer>> wrapper =
                    ArgumentCaptor.forClass(UpdateWrapper.class);
            verify(customerMapper).update(isNull(), wrapper.capture());
            String sql = wrapper.getValue().getSqlSet();
            assertThat(sql).contains("address").contains("birth_date").contains("id_document_no");
            assertThat(wrapper.getValue().getParamNameValuePairs().values())
                    .as("null をそのまま渡す＝ SET address = NULL になる")
                    .doesNotContain("架空県架空市テスト1-2-3");
        }

        @Test
        @DisplayName("意図フラグ + 値ありなら新しい住所・生年月日を書く")
        void profileFieldsAreWrittenThroughUpdateWrapper() {
            when(customerMapper.selectById(7L)).thenReturn(existing());

            CustomerDTO body = new CustomerDTO();
            body.setProfileFieldsUpdate(Boolean.TRUE);
            body.setAddress("架空県架空市サンプル9-9-9");
            body.setBirthDate(LocalDate.of(1985, 12, 24));

            customerService.update(7L, body);

            @SuppressWarnings("unchecked")
            ArgumentCaptor<UpdateWrapper<Customer>> wrapper =
                    ArgumentCaptor.forClass(UpdateWrapper.class);
            verify(customerMapper).update(isNull(), wrapper.capture());
            assertThat(wrapper.getValue().getParamNameValuePairs().values())
                    .contains("架空県架空市サンプル9-9-9", LocalDate.of(1985, 12, 24));
        }

        @Test
        @DisplayName("証明書番号も意図フラグ経由でだけ書く（部分更新では消えない・書かれない）")
        void documentNumberOnlyMovesWithTheIntentFlag() {
            when(customerMapper.selectById(7L)).thenReturn(existing());

            CustomerDTO withoutFlag = new CustomerDTO();
            withoutFlag.setIdDocumentNo("000000000000");
            customerService.update(7L, withoutFlag);

            ArgumentCaptor<Customer> saved = ArgumentCaptor.forClass(Customer.class);
            verify(customerMapper).updateById(saved.capture());
            assertThat(saved.getValue().getIdDocumentNo())
                    .as("フラグ無しの PUT では触らない（伝票画面の往復で書き換わらない）")
                    .isEqualTo("999888777666");
            verify(customerMapper, never()).update(isNull(), any(UpdateWrapper.class));
        }

        @Test
        @DisplayName("意図フラグ + 番号ありなら新しい番号を書く")
        void documentNumberIsWrittenThroughUpdateWrapper() {
            when(customerMapper.selectById(7L)).thenReturn(existing());

            CustomerDTO body = new CustomerDTO();
            body.setProfileFieldsUpdate(Boolean.TRUE);
            body.setIdDocumentNo("111222333444");

            customerService.update(7L, body);

            @SuppressWarnings("unchecked")
            ArgumentCaptor<UpdateWrapper<Customer>> wrapper =
                    ArgumentCaptor.forClass(UpdateWrapper.class);
            verify(customerMapper).update(isNull(), wrapper.capture());
            assertThat(wrapper.getValue().getParamNameValuePairs().values())
                    .contains("111222333444");
        }

        @Test
        @DisplayName("新規作成は住所・生年月日を受け取るが、写しの 3 列は受け取らない")
        void createAcceptsProfileFieldsButNeverTheCopyMark() {
            CustomerDTO body = new CustomerDTO();
            body.setName("新規テスト商店");
            body.setAddress("架空県架空市テスト4-5-6");
            body.setBirthDate(LocalDate.of(1990, 3, 3));
            body.setIdDocumentNo("555444333222");
            body.setIdDocumentCopiedAt(LocalDateTime.of(2020, 1, 1, 0, 0));

            customerService.create(body);

            ArgumentCaptor<Customer> saved = ArgumentCaptor.forClass(Customer.class);
            verify(customerMapper).insert(saved.capture());
            assertThat(saved.getValue().getAddress()).isEqualTo("架空県架空市テスト4-5-6");
            assertThat(saved.getValue().getBirthDate()).isEqualTo(LocalDate.of(1990, 3, 3));
            assertThat(saved.getValue().getIdDocumentNo()).isEqualTo("555444333222");
            assertThat(saved.getValue().getIdDocumentCopiedAt()).isNull();
            assertThat(saved.getValue().getIdDocumentType()).isNull();
        }
    }

    @Nested
    @DisplayName("検索フィルタ — GET /customers/search?idDocumentCopied=")
    class SearchFilter {

        private String whereOf(Boolean idDocumentCopied) {
            when(customerMapper.selectPage(any(), any())).thenAnswer(invocation -> {
                com.baomidou.mybatisplus.extension.plugins.pagination.Page<Customer> page =
                        invocation.getArgument(0);
                page.setRecords(List.of());
                page.setTotal(0);
                return page;
            });
            customerService.advancedSearchPaged(null, null, null, null, null, null, null,
                    null, null, idDocumentCopied, 1, 20, null);

            @SuppressWarnings("unchecked")
            ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper<Customer>> wrapper =
                    ArgumentCaptor.forClass(
                            com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper.class);
            verify(customerMapper).selectPage(any(), wrapper.capture());
            return wrapper.getValue().getTargetSql();
        }

        @Test
        @DisplayName("true → 写し済みだけ（copied_at IS NOT NULL）")
        void copiedTrueFiltersOnNotNull() {
            assertThat(whereOf(Boolean.TRUE)).contains("id_document_copied_at IS NOT NULL");
        }

        @Test
        @DisplayName("false → 未取得だけ（copied_at IS NULL）")
        void copiedFalseFiltersOnNull() {
            assertThat(whereOf(Boolean.FALSE)).contains("id_document_copied_at IS NULL");
        }

        @Test
        @DisplayName("未指定 → 絞らない（既存の全件挙動を変えない）")
        void copiedNullDoesNotFilter() {
            assertThat(whereOf(null)).doesNotContain("id_document_copied_at");
        }
    }
}
