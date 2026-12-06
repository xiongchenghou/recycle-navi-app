package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;

/**
 * 行計算（ダスト引・正味・金額・5円取整・範囲検証）の<b>黄金向量</b>。
 *
 * <p>目的: この計算を {@code SlipService} の private メソッドから純関数へ<b>搬出</b>しても、
 * 結果が 1 桁も変わらないことの証明に使う。期待値は<b>規則から手で計算した値</b>で、
 * プログラムの出力を写したものではない（搬出前の現行コードでまず緑にし、搬出後も<b>一字も変えず</b>に緑のまま）。
 * 入口は本物の {@code SlipService.create}（Web 経路＝買いは 5 円取整あり）。</p>
 *
 * <p>規則（CLAUDE.md「計算ルール」）:
 * <pre>
 * 基礎重量 = max(総重 − 皮重, 0)
 * ダスト引 = Round(基礎重量 × 率 / 100, 2)   // 一回だけ丸める・基礎重量を超えない
 * 正味     = 総重 − 皮重 − ダスト引 − 重量引  // 負なら拒否
 * 金額     = floor(正味 × 単価)               // 買い(Web)はさらに 5 円の倍数へ向下取整、売りは 1 円 floor
 * </pre></p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("行計算の黄金向量（SlipService 経由・搬出前後で同じ）")
class SlipLineGoldenVectorsTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;
    @Mock private SlipMapper slipMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ProductMapper productMapper;
    @Mock private NotificationService notificationService;
    @Mock private CustomerMapper customerMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private CashManagementService cashManagementService;
    @Mock private InventoryService inventoryService;
    @Mock private VbaSyncLogMapper vbaSyncLogMapper;
    @Mock private com.scrapmetalrecycling.mapper.SlipNoReservationMapper slipNoReservationMapper;
    @Mock private ShipmentService shipmentService;
    @InjectMocks private SlipService slipService;

    @BeforeEach
    void setUp() {
        lenient().when(slipMapper.nextSlipNo()).thenReturn(38851);
        lenient().when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip s = inv.getArgument(0);
            s.setId(1L);
            return 1;
        });
        lenient().when(slipItemMapper.insert(any(SlipItem.class))).thenAnswer(inv -> {
            SlipItem i = inv.getArgument(0);
            i.setId(100L);
            return 1;
        });
        lenient().doNothing().when(notificationService).notifySlipCreated(any());
    }

    private static BigDecimal d(String s) {
        return s == null || s.isBlank() ? null : new BigDecimal(s.trim());
    }

    private SlipItemDTO run(String type, String gross, String empty, String dust, String wd, String price, String amount, String mode) {
        CreateSlipRequest.CreateSlipItemRequest.CreateSlipItemRequestBuilder it = CreateSlipRequest.CreateSlipItemRequest.builder()
                .productName("検証品").grossWeight(d(gross)).emptyWeight(d(empty)).dustRate(d(dust))
                .weightDeduction(d(wd)).unitPrice(d(price)).amount(d(amount));
        if (mode != null && !mode.isBlank()) it.priceTaxMode(mode.trim());
        CreateSlipRequest request = CreateSlipRequest.builder().customerId(1L).customerName("テスト").plateNo("1234")
                .region("東京").operatorName("テスト").slipType(type).taxRate(new BigDecimal("10.00"))
                .items(List.of(it.build())).build();
        SlipDTO out = slipService.create(request);
        assertThat(out.getItems()).hasSize(1);
        return out.getItems().get(0);
    }

    // 種別, 総重, 皮重, ダスト率, 重量引, 単価, → ダスト引, 正味, 金額
    @ParameterizedTest(name = "{0}: 総{1} 皮{2} ダスト{3}% 引{4} 単価{5} → ダスト{6} 正味{7} ¥{8}")
    @CsvSource({
            // ── 買い（Web 経路: 5円取整あり） ──
            "PURCHASE, 100,     0,   5,      0,  25,    5.00,   95.00,  2375",   // 100×5%=5 / 95×25=2375
            "PURCHASE, 1010.9,  0,   5.55,   0,  100,   56.10,  954.80, 95480",  // 一回丸め: 56.10495→56.10（二段なら 56.11→¥95,475）
            "PURCHASE, 313.3,   0,   5.15,   0,  100,   16.13,  297.17, 29715",  // 16.13495→16.13 / 29717→5円向下29715
            "PURCHASE, 348.3,   0,   7.65,   0,  100,   26.64,  321.66, 32165",  // 26.64495→26.64 / 32166→32165
            "PURCHASE, 333.6,   0,   4.9985, 0,  100,   16.67,  316.93, 31690",  // kg から逆算した 4 桁の率
            "PURCHASE, 55.5,    0,   3,      0,  10,    1.67,   53.83,  535",    // 1.665→HALF_UP 1.67 / 538.3→535
            "PURCHASE, 1500,    480, 3,      2,  87.5,  30.60,  987.40, 86395",  // 基礎1020×3%=30.60 / 86397.5→86395
            "PURCHASE, 10,      10,  0,      0,  100,   0,      0,      0",      // 皮重＝総重 → 正味 0
            "PURCHASE, 100,     20,  100,    0,  50,    80.00,  0.00,   0",      // 率100%: ダスト＝基礎重量80（超えない）
            "PURCHASE, 25.1,    0,   0,      0,  -10,   0,      25.1,   -255",   // 値引き行: -251→-∞方向の5円倍数 -255
            "PURCHASE, 0.005,   0,   100,    0,  100,   0.005,  0.000,  0",      // 钳位が効く唯一の形: 0.005×100%=0.005 を HALF_UP で 0.01 にすると基礎重量 0.005 を超える → 0.005 に止める
            "PURCHASE, 100,     0,   0,      3,  40,    0,      97.0,   3880",   // 重量引のみ
            "PURCHASE, 0.1,     0,   0,      0,  3,     0,      0.1,    0",      // 0.3→0
            "PURCHASE, 0.7,     0,   0,      0,  3,     0,      0.7,    0",      // 2.1→5円向下で 0
            "PURCHASE, 99999.9, 0,   0,      0,  9999999, 0,    99999.9, 999998900000", // 上限値: 999,998,900,000.1→5円向下
            // ── 売り（5円取整なし・1円 floor） ──
            "SALE,     1500,    480, 3,      2,  87.5,  30.60,  987.40, 86397",  // 86397.5→floor 86397
            "SALE,     25.1,    0,   0,      0,  -10,   0,      25.1,   -251",   // floor(-251.0)= -251
            "SALE,     0.7,     0,   0,      0,  3,     0,      0.7,    2",      // 2.1→2
            "SALE,     95.3,    0,   0,      0,  25,    0,      95.3,   2382",   // 2382.5→2382
            "SALE,     0,       0,   0,      0,  0,     0,      0,      0",      // 全部 0 の通常行
    })
    void goldenVectors(String type, String gross, String empty, String dust, String wd, String price,
                       String expDust, String expNet, String expAmount) {
        SlipItemDTO r = run(type, gross, empty, dust, wd, price, null, null);
        assertThat(r.getDustDeduction()).as("ダスト引").isEqualByComparingTo(expDust);
        assertThat(r.getNetWeight()).as("正味").isEqualByComparingTo(expNet);
        assertThat(r.getAmount()).as("金額").isEqualByComparingTo(expAmount);
    }

    @Test
    @DisplayName("未指定（null）の項目は 0 として計算する（ダスト率の未指定は 0%・品目マスタの既定を裏から当てない）")
    void nullFieldsAreZero() {
        SlipItemDTO r = run("PURCHASE", "100", null, null, null, "25", null, null);
        assertThat(r.getDustRate()).isEqualByComparingTo("0");
        assertThat(r.getDustDeduction()).isEqualByComparingTo("0");
        assertThat(r.getNetWeight()).isEqualByComparingTo("100");
        assertThat(r.getAmount()).isEqualByComparingTo("2500");
    }

    @Test
    @DisplayName("売りの税区分は行ごとに保存される（INCL を指定すれば INCL・未指定は EXCL）。買いは常に EXCL")
    void priceTaxModeIsKept() {
        assertThat(run("SALE", "10", null, null, null, "100", null, "INCL").getPriceTaxMode()).isEqualTo("INCL");
        assertThat(run("SALE", "10", null, null, null, "100", null, null).getPriceTaxMode()).isEqualTo("EXCL");
        assertThat(run("PURCHASE", "10", null, null, null, "100", null, "INCL").getPriceTaxMode()).isEqualTo("EXCL");
        // 税区分は金額そのものを変えない（税は合計側で扱う）
        assertThat(run("SALE", "10", null, null, null, "100", null, "INCL").getAmount()).isEqualByComparingTo("1000");
    }

    // ── 拒否 ──

    @ParameterizedTest(name = "拒否: {0}")
    @CsvSource(delimiter = '|', value = {
            "重量引が総重を超え正味が負    | PURCHASE | 100    | 0   | 0      | 150 | 25       | 正味重量が負です",
            "皮重が総重を超え正味が負      | PURCHASE | 10     | 20  | 0      | 0   | 25       | 正味重量が負です",
            "総重が上限超過                | PURCHASE | 100000 | 0   | 0      | 0   | 25       | 総重量は 0〜99999.9 の範囲",
            "皮重が負                      | PURCHASE | 100    | -1  | 0      | 0   | 25       | 空車重量は 0〜99999.9 の範囲",
            "重量引が上限超過              | PURCHASE | 100    | 0   | 0      | 100000 | 25    | 重量引は 0〜99999.9 の範囲",
            "ダスト率が 100 超             | PURCHASE | 100    | 0   | 100.01 | 0   | 25       | ダスト率は 0〜100 の範囲",
            "ダスト率が負                  | PURCHASE | 100    | 0   | -1     | 0   | 25       | ダスト率は 0〜100 の範囲",
            "単価が上限超過                | SALE     | 100    | 0   | 0      | 0   | 10000000 | 単価は -9,999,999〜9,999,999 の範囲",
            "単価が下限未満                | SALE     | 100    | 0   | 0      | 0   | -10000000 | 単価は -9,999,999〜9,999,999 の範囲",
    })
    void rejections(String label, String type, String gross, String empty, String dust, String wd, String price, String message) {
        assertThatThrownBy(() -> run(type.trim(), gross.trim(), empty.trim(), dust.trim(), wd.trim(), price.trim(), null, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining(message.trim());
    }

    // ── 金額のみの調整行（運賃・ダスト費の控除） ──

    @Test
    @DisplayName("調整行（重量・単価が空で金額だけ）: 買いは通常行と同じ 5円取整を通る。-2 → -5・37120 はそのまま")
    void adjustmentRowOnPurchase() {
        SlipItemDTO r = run("PURCHASE", null, null, null, null, null, "-2", null);
        assertThat(r.getAmount()).isEqualByComparingTo("-5");
        assertThat(r.getNetWeight()).isEqualByComparingTo("0");
        assertThat(r.getUnitPrice()).isEqualByComparingTo("0");
        assertThat(run("PURCHASE", null, null, null, null, null, "37120", null).getAmount()).isEqualByComparingTo("37120");
    }

    @Test
    @DisplayName("調整行の拒否: 販売では使えない・小数は不可・重量や単価があるのに金額を直接指定は不可")
    void adjustmentRowRejections() {
        assertThatThrownBy(() -> run("SALE", null, null, null, null, null, "-100", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("販売伝票では金額だけの調整行は使えません");
        assertThatThrownBy(() -> run("PURCHASE", null, null, null, null, null, "12.5", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("整数");
        assertThatThrownBy(() -> run("PURCHASE", "1", null, null, null, null, "100", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("金額を直接指定できるのは");
        assertThatThrownBy(() -> run("PURCHASE", null, null, null, null, null, "10000000", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("上限");
    }

    @Test
    @DisplayName("調整行の判定は 5 項目すべてが空のときだけ: ダスト率・皮重・重量引・単価・総重のどれか 1 つでも入っていれば、金額の直接指定は拒否（A の指摘 Z7）")
    void adjustmentRowRequiresEveryCalculationFieldToBeEmpty() {
        // 総重・皮重・ダスト率・重量引・単価を 1 つずつだけ入れ、金額を直接指定する形。どれも調整行ではない
        assertThatThrownBy(() -> run("PURCHASE", "1", null, null, null, null, "100", null))
                .as("総重だけ").isInstanceOf(IllegalArgumentException.class).hasMessageContaining("金額を直接指定できるのは");
        assertThatThrownBy(() -> run("PURCHASE", null, "1", null, null, null, "100", null))
                .as("皮重だけ").isInstanceOf(IllegalArgumentException.class).hasMessageContaining("金額を直接指定できるのは");
        assertThatThrownBy(() -> run("PURCHASE", null, null, "5", null, null, "100", null))
                .as("ダスト率だけ").isInstanceOf(IllegalArgumentException.class).hasMessageContaining("金額を直接指定できるのは");
        assertThatThrownBy(() -> run("PURCHASE", null, null, null, "1", null, "100", null))
                .as("重量引だけ").isInstanceOf(IllegalArgumentException.class).hasMessageContaining("金額を直接指定できるのは");
        assertThatThrownBy(() -> run("PURCHASE", null, null, null, null, "1", "100", null))
                .as("単価だけ").isInstanceOf(IllegalArgumentException.class).hasMessageContaining("金額を直接指定できるのは");
    }
}
