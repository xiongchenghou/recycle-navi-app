package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CustomerHistoryDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper.HistoryItemRow;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper.HistorySlipRow;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 伝票録入画面の履歴パネルが返す形の単元テスト。
 *
 * <p>ここで固定したいのは「退避（A）と現行（P）を 1 本に束ねたとき、
 * <b>主キーが重なっている 2 つの表を取り違えないか</b>」と、
 * 「作廃・打ち切り・集計の口径が画面の説明どおりか」の 2 つ。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("顧客履歴パネル（GET /customers/{id}/history）")
class CustomerHistoryServiceTest {

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private CustomerHistoryMapper historyMapper;

    @InjectMocks
    private CustomerHistoryService service;

    private static final long CUSTOMER_ID = 4200L;

    private Customer customer() {
        Customer c = new Customer();
        c.setId(CUSTOMER_ID);
        c.setName("山田　太郎");
        c.setNameKana("ヤマダ　タロウ");
        c.setPlateNo("1234");
        c.setPlateRegion("横浜");
        c.setPlateClass("300");
        c.setPlateKana("あ");
        c.setRegion("港北区");
        return c;
    }

    /** status 以外は「どうでもいい」行。読みやすさのため日付だけずらす */
    private static HistorySlipRow row(String src, String schema, long id, int slipNo,
                                      String status, String amount) {
        return new HistorySlipRow(src, schema, id, slipNo,
                LocalDateTime.of(2026, 5, 1, 9, 0).plusDays(slipNo),
                "PURCHASE", status, "CASH",
                new BigDecimal(amount), new BigDecimal("100"), new BigDecimal("12.5"),
                "まこと", "備考", "山田　太郎", "1234");
    }

    private void givenCustomerExists() {
        when(customerMapper.selectById(CUSTOMER_ID)).thenReturn(customer());
    }

    private void givenSlips(List<HistorySlipRow> rows) {
        when(historyMapper.historySlips(anyList(), isNull(), isNull())).thenReturn(rows);
    }

    // ================================================================

    @Nested
    @DisplayName("退避と現行を束ねる")
    class Merging {

        @Test
        @DisplayName("id が重なっていても A/P の前缀で別の伝票として並ぶ")
        void archiveAndPublicKeysNeverCollide() {
            givenCustomerExists();
            givenSlips(List.of(
                    row("A", "archive_20260901", 7L, 51000, "CONFIRMED", "10000"),
                    row("P", null, 7L, 90001, "CONFIRMED", "20000")));

            CustomerHistoryDTO dto = service.history(CUSTOMER_ID, null, null, true, 2000);

            assertThat(dto.getSlips()).extracting(CustomerHistoryDTO.Slip::getKey)
                    .containsExactlyInAnyOrder("A:7", "P:7");
            assertThat(dto.getSlips()).extracting(CustomerHistoryDTO.Slip::getSource)
                    .containsExactlyInAnyOrder("ARCHIVE", "PUBLIC");
        }

        @Test
        @DisplayName("明細は出どころ（退避スキーマ / public）ごとに引き当てる")
        void itemsAreFetchedPerSource() {
            givenCustomerExists();
            givenSlips(List.of(
                    row("A", "archive_20260901", 7L, 51000, "CONFIRMED", "10000"),
                    row("P", null, 7L, 90001, "CONFIRMED", "20000")));
            when(historyMapper.historyItems(eq("A"), eq("archive_20260901"), anyList())).thenReturn(List.of(
                    new HistoryItemRow(7L, 1, "鉄くず", "鉄", new BigDecimal("100.0"), "kg",
                            new BigDecimal("30"), new BigDecimal("3000"))));
            when(historyMapper.historyItems(eq("P"), isNull(), anyList())).thenReturn(List.of(
                    new HistoryItemRow(7L, 1, "タイヤ", null, new BigDecimal("2"), "本",
                            new BigDecimal("50"), new BigDecimal("100"))));

            CustomerHistoryDTO dto = service.history(CUSTOMER_ID, null, null, true, 2000);

            CustomerHistoryDTO.Slip archived = dto.getSlips().stream()
                    .filter(s -> "A:7".equals(s.getKey())).findFirst().orElseThrow();
            CustomerHistoryDTO.Slip current = dto.getSlips().stream()
                    .filter(s -> "P:7".equals(s.getKey())).findFirst().orElseThrow();
            assertThat(archived.getItems()).extracting(CustomerHistoryDTO.Item::getProductName)
                    .containsExactly("鉄くず");
            assertThat(current.getItems()).extracting(CustomerHistoryDTO.Item::getProductName)
                    .containsExactly("タイヤ");
        }

        @Test
        @DisplayName("統合で吸収した旧顧客の id も一緒に渡す（本人 + 源）")
        void mergeChainIdsAreQueried() {
            givenCustomerExists();
            when(historyMapper.mergeSourceIds(CUSTOMER_ID)).thenReturn(List.of(88L, 99L));
            givenSlips(List.of());

            service.history(CUSTOMER_ID, null, null, true, 2000);

            @SuppressWarnings("unchecked")
            ArgumentCaptor<List<Long>> captor = ArgumentCaptor.forClass(List.class);
            verify(historyMapper).historySlips(captor.capture(), isNull(), isNull());
            assertThat(captor.getValue()).containsExactlyInAnyOrder(CUSTOMER_ID, 88L, 99L);
        }

        @Test
        @DisplayName("明細の unit / category が空でも壊れない（退避表に列が無い時の形）")
        void nullUnitAndCategorySurvive() {
            givenCustomerExists();
            givenSlips(List.of(row("A", "archive_20260901", 7L, 51000, "CONFIRMED", "10000")));
            when(historyMapper.historyItems(anyString(), any(), anyList())).thenReturn(List.of(
                    new HistoryItemRow(7L, null, "鉄くず", null, null, null, null, null)));

            CustomerHistoryDTO dto = service.history(CUSTOMER_ID, null, null, true, 2000);

            CustomerHistoryDTO.Item item = dto.getSlips().get(0).getItems().get(0);
            assertThat(item.getUnit()).isNull();
            assertThat(item.getCategory()).isNull();
            assertThat(item.getProductName()).isEqualTo("鉄くず");
        }
    }

    @Nested
    @DisplayName("作廃の扱い")
    class VoidHandling {

        @Test
        @DisplayName("includeVoid=false は VOID だけ落とす。下書き（SAVED）は残す")
        void excludeVoidKeepsDrafts() {
            givenCustomerExists();
            givenSlips(List.of(
                    row("P", null, 1L, 90001, "CONFIRMED", "1000"),
                    row("P", null, 2L, 90002, "VOID", "2000"),
                    row("P", null, 3L, 90003, "SAVED", "3000"),
                    row("P", null, 4L, 90004, null, "4000")));

            CustomerHistoryDTO dto = service.history(CUSTOMER_ID, null, null, false, 2000);

            assertThat(dto.getSlips()).extracting(CustomerHistoryDTO.Slip::getKey)
                    .containsExactlyInAnyOrder("P:1", "P:3", "P:4");
        }

        @Test
        @DisplayName("includeVoid=true（既定）なら作廃も並ぶ — 画面側で灰色にする")
        void includeVoidKeepsEverything() {
            givenCustomerExists();
            givenSlips(List.of(
                    row("P", null, 1L, 90001, "CONFIRMED", "1000"),
                    row("P", null, 2L, 90002, "VOID", "2000")));

            CustomerHistoryDTO dto = service.history(CUSTOMER_ID, null, null, true, 2000);

            assertThat(dto.getSlips()).hasSize(2);
        }
    }

    @Nested
    @DisplayName("打ち切り（cap）")
    class Cap {

        private List<HistorySlipRow> manyRows(int count) {
            List<HistorySlipRow> rows = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                rows.add(row("P", null, i + 1L, 90000 + i, "CONFIRMED", "1000"));
            }
            return rows;
        }

        @Test
        @DisplayName("cap を超えたら切り落として truncated=true")
        void truncatesBeyondCap() {
            givenCustomerExists();
            givenSlips(manyRows(5));

            CustomerHistoryDTO dto = service.history(CUSTOMER_ID, null, null, true, 3);

            assertThat(dto.getSlips()).hasSize(3);
            assertThat(dto.isTruncated()).isTrue();
        }

        @Test
        @DisplayName("収まっていれば truncated=false")
        void noTruncationWhenWithinCap() {
            givenCustomerExists();
            givenSlips(manyRows(3));

            CustomerHistoryDTO dto = service.history(CUSTOMER_ID, null, null, true, 3);

            assertThat(dto.getSlips()).hasSize(3);
            assertThat(dto.isTruncated()).isFalse();
        }

        @Test
        @DisplayName("cap は 5000 で頭打ち（大きい値を渡しても無制限にはならない）")
        void capIsClampedToMaximum() {
            givenCustomerExists();
            givenSlips(manyRows(5001));

            CustomerHistoryDTO dto = service.history(CUSTOMER_ID, null, null, true, 100000);

            assertThat(dto.getSlips()).hasSize(5000);
            assertThat(dto.isTruncated()).isTrue();
        }
    }

    @Nested
    @DisplayName("集計（summary）")
    class SummaryScope {

        @Test
        @DisplayName("成立伝票だけを数える（VOID と SAVED と status なしは除く）")
        void countsOnlySettledSlips() {
            givenCustomerExists();
            givenSlips(List.of(
                    row("A", "archive_20260901", 1L, 51000, "CONFIRMED", "1000"),
                    row("A", "archive_20260901", 2L, 51001, "VOID", "9999"),
                    row("P", null, 3L, 90001, "PRINTED", "2000"),
                    row("P", null, 4L, 90002, "SAVED", "8888"),
                    row("P", null, 5L, 90003, null, "7777")));

            CustomerHistoryDTO.Summary summary =
                    service.history(CUSTOMER_ID, null, null, true, 2000).getSummary();

            assertThat(summary.getSettledCount()).isEqualTo(2);
            assertThat(summary.getArchivedCount()).isEqualTo(1);
            assertThat(summary.getAmount()).isEqualByComparingTo("3000");
            assertThat(summary.getNetWeight()).isEqualByComparingTo("25.0");
            assertThat(summary.getFirstAt()).isEqualTo(LocalDateTime.of(2026, 5, 1, 9, 0).plusDays(51000));
            assertThat(summary.getLastAt()).isEqualTo(LocalDateTime.of(2026, 5, 1, 9, 0).plusDays(90001));
        }

        @Test
        @DisplayName("期間を絞っても集計は全期間のまま（一覧だけが絞られる）")
        void summaryIgnoresDateWindow() {
            givenCustomerExists();
            givenSlips(List.of(
                    row("A", "archive_20260901", 1L, 51000, "CONFIRMED", "1000"),
                    row("P", null, 3L, 90001, "CONFIRMED", "2000")));
            when(historyMapper.historySlips(anyList(), any(LocalDate.class), any(LocalDate.class)))
                    .thenReturn(List.of(row("P", null, 3L, 90001, "CONFIRMED", "2000")));

            CustomerHistoryDTO dto = service.history(
                    CUSTOMER_ID, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 30), true, 2000);

            assertThat(dto.getSlips()).hasSize(1);
            assertThat(dto.getSummary().getSettledCount()).isEqualTo(2);
            assertThat(dto.getSummary().getAmount()).isEqualByComparingTo("3000");
        }
    }

    @Nested
    @DisplayName("入口の守り")
    class Guards {

        @Test
        @DisplayName("居ない顧客は 404（ResourceNotFoundException）")
        void missingCustomerIs404() {
            when(customerMapper.selectById(CUSTOMER_ID)).thenReturn(null);

            assertThatThrownBy(() -> service.history(CUSTOMER_ID, null, null, true, 2000))
                    .isInstanceOf(ResourceNotFoundException.class);
        }

        @Test
        @DisplayName("主档の現在値をそのまま返す（伝票側の控えではない）")
        void customerBlockIsMasterData() {
            givenCustomerExists();
            givenSlips(List.of());

            CustomerHistoryDTO.Customer block =
                    service.history(CUSTOMER_ID, null, null, true, 2000).getCustomer();

            assertThat(block.getId()).isEqualTo(CUSTOMER_ID);
            assertThat(block.getName()).isEqualTo("山田　太郎");
            assertThat(block.getNameKana()).isEqualTo("ヤマダ　タロウ");
            assertThat(block.getPlateNo()).isEqualTo("1234");
            assertThat(block.getPlateRegion()).isEqualTo("横浜");
            assertThat(block.getPlateClass()).isEqualTo("300");
            assertThat(block.getPlateKana()).isEqualTo("あ");
            assertThat(block.getRegion()).isEqualTo("港北区");
        }
    }
}
