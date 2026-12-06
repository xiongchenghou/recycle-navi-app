package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.exception.SlipConflictException;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.*;

/**
 * 売り伝票の「計上」（V48）。買い側の「出納帳へ記入」と対になる動作。
 *
 * <p><b>なぜ要るのか</b>: 大王の指摘（2026-08-18）「我可能只想打印，而不再次记账」
 * 「卖货时我还是需要这样的控制、我可能会任意时刻再次打印」。
 * 買い側は印刷(status)と記帳(cash_ledger_entries)がデータ上別々なので片方だけ選べたが、
 * 売り側は「真帳に入ったか」が status に埋まっており、markAsPrinted が動いた瞬間に
 * 印刷と計上が同時に起きていた。{@code sale_confirmed_at} がその受け皿。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 売鉄記録への記入（V48）")
class SlipServiceSaleRecordTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;

    @Mock private SlipMapper slipMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private ShipmentService shipmentService;

    @InjectMocks private SlipService slipService;

    /**
     * LambdaUpdateWrapper が列名を解けるようにする。
     *
     * <p>素の Mockito 単体テストには MyBatis の {@code TableInfo} キャッシュが無く、
     * {@code Slip::getSaleConfirmedAt} → {@code sale_confirmed_at} の解決に失敗して
     * 「can not find lambda cache for this entity」で落ちる。ここで 1 度だけ用意する。</p>
     */
    @BeforeAll
    static void initMybatisLambdaCache() {
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
    }

    private static Slip sale(Long id, Integer slipNo, String status, LocalDateTime confirmedAt) {
        return Slip.builder().id(id).slipNo(slipNo).slipType("SALE")
                .status(status).saleConfirmedAt(confirmedAt).version(1).build();
    }

    @Nested
    @DisplayName("計上する")
    class Confirm {

        @Test
        @DisplayName("未計上の売り伝票 → 計上され、時刻が入る")
        void confirmsUnconfirmedSale() {
            Slip slip = sale(1L, 90026, "PRINTED", null);
            when(slipMapper.selectById(1L)).thenReturn(slip);
            when(slipMapper.updateById(any(Slip.class))).thenReturn(1);

            Map<String, Object> r = slipService.confirmSaleRecord(1L);

            assertThat(r.get("status")).isEqualTo("CREATED");
            ArgumentCaptor<Slip> cap = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).updateById(cap.capture());
            assertThat(cap.getValue().getSaleConfirmedAt())
                    .as("計上時刻が入っていない — 売上にも売掛金にも載らない")
                    .isNotNull();
            verify(slipAuditService).logAction(any(Slip.class), eq("SALE_CONFIRM"), isNull(), isNull());
        }

        @Test
        @DisplayName("二度押しても二度計上しない（冪等）")
        void isIdempotent() {
            when(slipMapper.selectById(1L)).thenReturn(sale(1L, 90026, "PRINTED", LocalDateTime.now()));

            Map<String, Object> r = slipService.confirmSaleRecord(1L);

            assertThat(r.get("status")).isEqualTo("ALREADY_CONFIRMED");
            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("仕入伝票は弾く — 出納帳へ記入する側なので理由を添えて返す")
        void rejectsPurchase() {
            Slip purchase = Slip.builder().id(2L).slipNo(47550).slipType("PURCHASE")
                    .status("PRINTED").version(1).build();
            when(slipMapper.selectById(2L)).thenReturn(purchase);

            Map<String, Object> r = slipService.confirmSaleRecord(2L);

            assertThat(r.get("status")).isEqualTo("NOT_SALE");
            assertThat((String) r.get("message"))
                    .as("理由が空だと画面が「記入されませんでした」としか言えない")
                    .contains("出納帳へ記入").contains("47550");
            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("作廃済みは弾く — 作廃伝票を売上に蘇らせない")
        void rejectsVoided() {
            when(slipMapper.selectById(3L)).thenReturn(sale(3L, 90027, "VOID", null));

            Map<String, Object> r = slipService.confirmSaleRecord(3L);

            assertThat(r.get("status")).isEqualTo("VOID_NOT_ALLOWED");
            verify(slipMapper, never()).updateById(any(Slip.class));
        }
    }

    @Nested
    @DisplayName("計上を取り消す")
    class Cancel {

        /**
         * <b>この 1 本がこのファイルで一番大事。</b>
         *
         * <p>MyBatis Plus の既定（{@code FieldStrategy.NOT_NULL}）は null を SET 句から落とす。
         * つまり {@code slip.setSaleConfirmedAt(null); updateById(slip);} と書くと
         * <b>何も起きない</b>。本番ミラー実測 2026-08-18: 同じ書き方の記帳取消のせいで、
         * status が LEDGER_CONFIRMED でないのに {@code ledger_confirmed_at} が残っている
         * 伝票が 42 件あった。あちらは status が主判定なので実害が薄いが、
         * <b>こちらはこの列そのものが売上・売掛金の判定材料</b>なので、
         * 取消が黙って効かない＝画面では消したのに売上に残り続ける、という事故になる。</p>
         */
        @Test
        @DisplayName("NULL を SET 句に明示する（updateById 経由だと黙って消えない）")
        void writesNullExplicitly() {
            Slip slip = sale(1L, 90026, "PRINTED", LocalDateTime.now());
            when(slipMapper.selectById(1L)).thenReturn(slip);
            when(slipMapper.update(isNull(), any())).thenReturn(1);

            Map<String, Object> r = slipService.cancelSaleRecord(1L);

            assertThat(r.get("status")).isEqualTo("CANCELLED");

            // updateById は使わない（使うと null が落ちる）
            verify(slipMapper, never()).updateById(any(Slip.class));

            @SuppressWarnings("unchecked")
            ArgumentCaptor<LambdaUpdateWrapper<Slip>> cap =
                    ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
            verify(slipMapper).update(isNull(), cap.capture());
            assertThat(cap.getValue().getSqlSet())
                    .as("SET 句に sale_confirmed_at が無い — 取消が黙って効かない")
                    .contains("sale_confirmed_at");
        }

        @Test
        @DisplayName("楽観ロックで負けたら 409（黙って何もしなかったことにしない）")
        void conflictsWhenVersionLost() {
            when(slipMapper.selectById(1L)).thenReturn(sale(1L, 90026, "PRINTED", LocalDateTime.now()));
            when(slipMapper.update(isNull(), any())).thenReturn(0);

            assertThatThrownBy(() -> slipService.cancelSaleRecord(1L))
                    .isInstanceOf(SlipConflictException.class);
        }

        @Test
        @DisplayName("未計上を取り消しても何も壊さない")
        void notConfirmedIsNoop() {
            when(slipMapper.selectById(1L)).thenReturn(sale(1L, 90026, "PRINTED", null));

            Map<String, Object> r = slipService.cancelSaleRecord(1L);

            assertThat(r.get("status")).isEqualTo("NOT_CONFIRMED");
            verify(slipMapper, never()).update(any(), any());
        }

        /**
         * 入金・請求書があるものは止める。判定は<b>作廃と同じ門</b>を通す —
         * 「売掛金から消えてよいか」という問いは作廃とまったく同じで、
         * 別に書くと片方だけ緩くなる。
         */
        @Test
        @DisplayName("入金消込済みなら止まる（作廃と同じ門を通す）")
        void stopsWhenAlreadyPaid() {
            Slip slip = sale(1L, 90026, "PRINTED", LocalDateTime.now());
            when(slipMapper.selectById(1L)).thenReturn(slip);
            doThrow(new IllegalStateException("入金が消込済みのため作廃できません"))
                    .when(shipmentService).assertSlipVoidableForReceivable(any(Slip.class));

            assertThatThrownBy(() -> slipService.cancelSaleRecord(1L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("消込済み");

            verify(slipMapper, never()).update(any(), any());
        }
    }
}
