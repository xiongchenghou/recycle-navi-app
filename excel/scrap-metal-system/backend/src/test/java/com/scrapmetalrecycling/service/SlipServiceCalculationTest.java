package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * SlipService 核心计算逻辑单元测试
 *
 * 测试 calculateAndBuildItem() 私有方法的计算正确性，
 * 通过 create() 方法间接调用，mock 掉所有数据库和通知依赖。
 *
 * 核心计算规则（金額の截断と消費税は VBA と一致。ダスト引の丸めは Web の口径 —— Excel は丸めない）：
 *   ダスト引 = Round(基礎重量 × ダスト率 / 100, 2)   — 四舍五入保留2位
 *   品目金額 = Math.floor(正味重量 × 単価)            — 截断取整（VBA Int()）
 *   消費税   = Math.round(合計 × 10 / 110)           — 四舍五入到整数（内税方式）
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 计算逻辑测试")
class SlipServiceCalculationTest {

    /** Mockito だけで動くので、Spring を起こした別の試験が先に走らないと LambdaQueryWrapper が
     * 「can not find lambda cache [Slip]」で落ちる（この類だけを 1 JVM で走らせると error・2026-11-20 実測）。
     * {@link CustomerPhotoClearTest} と同じく自分で表の情報を作る。 */
    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
    }
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;

    @Mock
    private SlipMapper slipMapper;

    @Mock
    private SlipItemMapper slipItemMapper;

    @Mock
    private ProductMapper productMapper;

    @Mock
    private NotificationService notificationService;

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private SlipAuditService slipAuditService;

    @Mock
    private CashManagementService cashManagementService;

    @Mock
    private InventoryService inventoryService;

    @Mock
    private VbaSyncLogMapper vbaSyncLogMapper;

    @Mock
    private com.scrapmetalrecycling.mapper.SlipNoReservationMapper slipNoReservationMapper;

    @Mock
    private ShipmentService shipmentService;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    @BeforeEach
    void setUp() {
        // mock slipMapper.nextSlipNo() — 生成伝票号码（SEQUENCE版）
        lenient().when(slipMapper.nextSlipNo()).thenReturn(38851);

        // mock slipMapper.insert() — 模拟插入后设置 ID
        lenient().when(slipMapper.insert(any(Slip.class))).thenAnswer(invocation -> {
            Slip slip = invocation.getArgument(0);
            slip.setId(1L);
            return 1;
        });

        // mock slipItemMapper.insert() — 模拟插入后设置 ID
        lenient().when(slipItemMapper.insert(any(SlipItem.class))).thenAnswer(invocation -> {
            SlipItem item = invocation.getArgument(0);
            item.setId(100L);
            return 1;
        });

        // mock notificationService — 静默
        lenient().doNothing().when(notificationService).notifySlipCreated(any());
    }

    // ========== 辅助方法 ==========

    /**
     * 构建基本的 CreateSlipRequest，只包含一个 item
     */
    private CreateSlipRequest buildSingleItemRequest(CreateSlipRequest.CreateSlipItemRequest itemReq) {
        return CreateSlipRequest.builder()
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .region("東京")
                .operatorName("テスト操作員")
                .items(List.of(itemReq))
                .build();
    }

    /**
     * 构建含多个 items 的 CreateSlipRequest
     */
    private CreateSlipRequest buildMultiItemRequest(List<CreateSlipRequest.CreateSlipItemRequest> items) {
        return CreateSlipRequest.builder()
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .region("東京")
                .operatorName("テスト操作員")
                .items(items)
                .build();
    }

    /**
     * 创建伝票并返回第一个 item 的 DTO（便于单 item 测试取值）
     */
    private SlipItemDTO createAndGetFirstItem(CreateSlipRequest.CreateSlipItemRequest itemReq) {
        CreateSlipRequest request = buildSingleItemRequest(itemReq);
        SlipDTO result = slipService.create(request);
        assertThat(result.getItems()).hasSize(1);
        return result.getItems().get(0);
    }

    // ====================================================================
    // ダスト引（粉尘扣除）计算测试
    // ====================================================================

    @Nested
    @DisplayName("ダスト引计算 — Round(基礎重量 × ダスト率 / 100, 2)")
    class DustDeductionTests {

        @Test
        @DisplayName("鉄類标准5%: 100kg总重 - 0kg皮重 → ダスト引 = 5.00kg")
        void testIronStandard5Percent() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(new BigDecimal("5"))
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustRate()).isEqualByComparingTo("5");
            assertThat(result.getDustDeduction()).isEqualByComparingTo("5.00");
            // 正味重量 = 100 - 0 - 5.00 - 0 = 95.00
            assertThat(result.getNetWeight()).isEqualByComparingTo("95.00");
        }

        @Test
        @DisplayName("ダスト引四舍五入: 233kg × 5% / 100 = 11.65（不是11.6或11.7）")
        void testDustDeductionRoundingHalfUp() {
            // 233 × 5 / 100 = 11.65 — 正好两位，无需额外舍入
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("233"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(new BigDecimal("5"))
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("30"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustDeduction()).isEqualByComparingTo("11.65");
        }

        @Test
        @DisplayName("ダスト引四舍五入边界: 123.4kg × 3% → 3.702 → Round → 3.70")
        void testDustDeductionRoundingToTwoDecimals() {
            // 123.4 × 3 / 100 = 3.702 → Round(_, 2) = 3.70
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("123.4"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(new BigDecimal("3"))
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("10"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustDeduction()).isEqualByComparingTo("3.70");
        }

        @Test
        @DisplayName("ダスト引四舍五入 HALF_UP: 基礎重量使得第3位为5时进位")
        void testDustDeductionRoundHalfUp() {
            // 需要找一个数使得 baseWeight × dustRate / 100 的第3位小数为5
            // 137 × 5 / 100 = 6.850 → Round(_, 2) = 6.85
            // 但如果 base = 137.1, dustRate = 3:
            // 137.1 × 3 / 100 = 4.113 → Round(_, 2) = 4.11
            // 用 base = 55.5, dustRate = 3:
            // 55.5 × 3 / 100 = 1.665 → Round HALF_UP → 1.67
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("55.5"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(new BigDecimal("3"))
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("10"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            // 55.5 × 3 / 100 = 1.665 → HALF_UP → 1.67
            assertThat(result.getDustDeduction()).isEqualByComparingTo("1.67");
        }

        /**
         * 🔴 丸めは一回だけ（前端 utils/calculation.ts の calcDustDeduction と同じ口径）。
         * 基礎重量 × 率 / 100 が小数 5 桁以上になり、第 3〜5 位が「495」前後のとき、
         * scale 4 → scale 2 の二段丸めは 0.01kg 大きく出る（56.10495 → 56.1050 → 56.11）。
         * 1 行目は 2026-09-21 の検収で実際に出た食い違い（画面 ¥95,480 / DB ¥95,475）。
         * 4 行目の率 4.9985 は kg から率を逆算する導線（calcDustRateFromDeduction）が作る 4 桁の率。
         * 同じ表を前端 calculation.test.ts にも置いている —— 片方だけ変えないこと。
         * 単価はすべて 100・Web 経路なので金額は 5 円向下取整後の値。
         */
        @ParameterizedTest(name = "{0}kg × {1}% → ダスト {2} / 正味 {3} / ¥{4}")
        @CsvSource({
                // 総重量, 率,   ダスト引(一段), 正味,   金額    // 二段だった頃のダスト引
                "1010.9, 5.55,   56.10,  954.80, 95480",  // 56.11 → ¥95,475
                "313.3,  5.15,   16.13,  297.17, 29715",  // 16.14
                "348.3,  7.65,   26.64,  321.66, 32165",  // 26.65
                "333.6,  4.9985, 16.67,  316.93, 31690",  // 16.68
        })
        @DisplayName("🔴 二段丸めにならない — 前端と同じ一回丸め")
        void testDustDeductionIsRoundedOnlyOnce(String gross, String rate,
                                                String expectedDust, String expectedNet, String expectedAmount) {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal(gross))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(new BigDecimal(rate))
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustDeduction()).isEqualByComparingTo(expectedDust);
            assertThat(result.getNetWeight()).isEqualByComparingTo(expectedNet);
            assertThat(result.getAmount()).isEqualByComparingTo(expectedAmount);
        }

        @Test
        @DisplayName("有皮重时的ダスト引: 基礎重量 = 总重量 - 皮重")
        void testDustDeductionWithEmptyWeight() {
            // 基礎重量 = 500 - 100 = 400
            // ダスト引 = 400 × 5 / 100 = 20.00
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("500"))
                    .emptyWeight(new BigDecimal("100"))
                    .dustRate(new BigDecimal("5"))
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustDeduction()).isEqualByComparingTo("20.00");
            // 正味重量 = 500 - 100 - 20.00 - 0 = 380.00
            assertThat(result.getNetWeight()).isEqualByComparingTo("380.00");
        }
    }

    // ====================================================================
    // 零ダスト率场景
    // ====================================================================

    @Nested
    @DisplayName("零ダスト率场景")
    class ZeroDustRateTests {

        @Test
        @DisplayName("ダスト率=0: ダスト引应为0")
        void testZeroDustRate() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("アルミ缶")
                    .grossWeight(new BigDecimal("200"))
                    .emptyWeight(new BigDecimal("10"))
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("120"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustRate()).isEqualByComparingTo("0");
            assertThat(result.getDustDeduction()).isEqualByComparingTo("0");
            // 正味重量 = 200 - 10 - 0 - 0 = 190
            assertThat(result.getNetWeight()).isEqualByComparingTo("190");
        }

        @Test
        @DisplayName("ダスト率=null且无productId: 默认ダスト率为0")
        void testNullDustRateNoProduct() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("雑品")
                    .grossWeight(new BigDecimal("50"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(null) // 不指定
                    .productId(null) // 不指定
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("10"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustRate()).isEqualByComparingTo("0");
            assertThat(result.getDustDeduction()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("M2: ダスト率=null（欄を空にした）— 品目マスタ5%へ落とさず 0% で確定する")
        void testNullDustRateDoesNotFallBackToProductDefault() {
            // 品目マスタは5%。だが送られてこなかったダスト率をそこから補完してはいけない。
            // 現場は「混ざり物が無いので欄を消した」= 0% のつもりで操作し、
            // 画面もその前提で金額を出している。
            Product product = Product.builder()
                    .id(10L)
                    .name("鉄スクラップ")
                    .dustRate(new BigDecimal("5"))
                    .unitPrice(new BigDecimal("25"))
                    .build();
            when(productMapper.selectById(10L)).thenReturn(product);

            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productId(10L)
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(null) // 欄を空にした = 0%
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustRate()).isEqualByComparingTo("0");
            assertThat(result.getDustDeduction()).isEqualByComparingTo("0");
            // 正味 100kg × 25 = 2,500（マスタ5%を当てていた頃は 2,375 だった）
            assertThat(result.getNetWeight()).isEqualByComparingTo("100");
            assertThat(result.getAmount()).isEqualByComparingTo("2500");
        }

        @Test
        @DisplayName("手动指定ダスト率优先于商品默认值")
        void testManualDustRateOverridesProduct() {
            // 即使商品默认5%，手动指定3%应优先使用
            Product product = Product.builder()
                    .id(10L)
                    .name("鉄スクラップ")
                    .dustRate(new BigDecimal("5"))
                    .category("鉄類")
                    .unitPrice(new BigDecimal("25"))
                    .build();
            when(productMapper.selectById(10L)).thenReturn(product);

            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productId(10L)
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(new BigDecimal("3")) // 手动指定3%
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            // 商品マスタの5%ではなく手動指定の3%が使われる
            assertThat(result.getDustRate()).isEqualByComparingTo("3");
            // ダスト引 = 100 × 3 / 100 = 3.00
            assertThat(result.getDustDeduction()).isEqualByComparingTo("3.00");
        }

        @Test
        @DisplayName("V12/F4: 明細には取引時点のカテゴリが凍結される（後の改名に影響されない）")
        void testCategorySnapshotCapturedAtInsert() {
            Product product = Product.builder()
                    .id(10L)
                    .name("銅線")
                    .dustRate(BigDecimal.ZERO)
                    .category("銅類")
                    .unitPrice(new BigDecimal("1200"))
                    .build();
            when(productMapper.selectById(10L)).thenReturn(product);

            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productId(10L)
                    .productName("銅線")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("1200"))
                    .build();

            createAndGetFirstItem(item);

            org.mockito.ArgumentCaptor<SlipItem> captor =
                    org.mockito.ArgumentCaptor.forClass(SlipItem.class);
            verify(slipItemMapper, atLeastOnce()).insert(captor.capture());
            assertThat(captor.getValue().getCategory()).isEqualTo("銅類");
        }

@Test
        @DisplayName("M2 実例: ダスト欄を空にした 1005kg×@80 は ¥80,400 で確定する（マスタ5%の ¥76,380 にしない）")
        void testEmptyDustRateKeepsScreenAmount() {
            // 現場で起きたそのもの: 品目マスタ5%の品目を選び、混ざり物が無いので欄を消した。
            // 画面は 0% で ¥80,400 を表示し、その額の現金が払われる。
            // 後端が勝手にマスタ5%を当てると ¥76,380 で確定し、差額 ¥4,020 だけ
            // その日の締めが現金と合わなくなる（ずれは常に「実際のほうが少ない」向き）。
            Product product = Product.builder()
                    .id(20L)
                    .name("鉄スクラップ")
                    .dustRate(new BigDecimal("5"))
                    .category("鉄類")
                    .unitPrice(new BigDecimal("80"))
                    .build();
            when(productMapper.selectById(20L)).thenReturn(product);

            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productId(20L)
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("1005"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)   // 前端は空欄を 0 として明示送信する
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("80"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustDeduction()).isEqualByComparingTo("0");
            assertThat(result.getNetWeight()).isEqualByComparingTo("1005");
            assertThat(result.getAmount()).isEqualByComparingTo("80400");
            // 参考: マスタ5%だと ダスト引 50.25kg → 正味 954.75kg → ¥76,380 になっていた
        }

@Test
        @DisplayName("品目マスタのダスト率が範囲外でも、未指定の明細には一切影響しない")
        void testNullDustRateIgnoresOutOfRangeProductDefault() {
            // 以前はマスタ値を読んでクランプしていた（0未満→0、100超→100）。
            // マスタを読まなくなった以上、壊れたマスタ値が伝票に漏れる経路も消えている。
            Product product = Product.builder()
                    .id(21L)
                    .name("壊れたマスタ品目")
                    .dustRate(new BigDecimal("250"))   // 範囲外
                    .category("未分類")
                    .unitPrice(new BigDecimal("10"))
                    .build();
            when(productMapper.selectById(21L)).thenReturn(product);

            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productId(21L)
                    .productName("壊れたマスタ品目")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(null)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("10"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustRate()).isEqualByComparingTo("0");
            assertThat(result.getNetWeight()).isEqualByComparingTo("100");
            assertThat(result.getAmount()).isEqualByComparingTo("1000");
            // カテゴリのスナップショットは引き続きマスタから取る（V12/F4 は壊さない）
            assertThat(result.getProductId()).isEqualTo(21L);
        }
    }

    // ====================================================================
    // 品目金額计算测试（截断取整 — VBA Int()函数）
    // ====================================================================

    @Nested
    @DisplayName("品目金額计算 — Math.floor(正味重量 × 単価)")
    class AmountCalculationTests {

        @Test
        @DisplayName("标准截断: 95kg × 25円 = 2375円（整数，无需截断）")
        void testAmountIntegerResult() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(new BigDecimal("5"))
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            // 正味重量 = 100 - 0 - 5.00 - 0 = 95.00
            // 金額 = floor(95.00 × 25) = floor(2375.00) = 2375
            assertThat(result.getAmount()).isEqualByComparingTo("2375");
        }

        @Test
        @DisplayName("截断取整: 非整数结果应向下截断（不是四舍五入）")
        void testAmountFloorTruncation() {
            // 正味重量 = 95.3 - 0 - 0 - 0 = 95.3
            // 金額 = floor(95.3 × 25) = floor(2382.5) = 2382 → 買い(PURCHASE)は
            // さらに5円へ向下取整（大王の裁定 2026-08-21）: floor(2382/5)*5 = 2380
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("アルミ")
                    .grossWeight(new BigDecimal("95.3"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getNetWeight()).isEqualByComparingTo("95.3");
            assertThat(result.getAmount()).isEqualByComparingTo("2380");
        }

        @Test
        @DisplayName("截断取整: 即使小数部分为.9也向下截断")
        void testAmountFloorEvenAt9() {
            // 正味重量 = 33.3, 単価 = 100
            // 金額 = floor(33.3 × 100) = floor(3330.0) = 3330
            // 更极端: 正味重量 = 33.33, 単価 = 3
            // 金額 = floor(33.33 × 3) = floor(99.99) = 99 → 買い(PURCHASE)はさらに
            // 5円へ向下取整（大王の裁定 2026-08-21）: floor(99/5)*5 = 95
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("33.33"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("3"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            // floor(33.33 × 3) = floor(99.99) = 99 → 5円floor = 95
            assertThat(result.getAmount()).isEqualByComparingTo("95");
        }

        @Test
        @DisplayName("小数単価的截断: 7.5kg × 130円 = 975円")
        void testAmountWithDecimalWeight() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("銅パイプ")
                    .grossWeight(new BigDecimal("7.5"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("130"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            // floor(7.5 × 130) = floor(975.0) = 975
            assertThat(result.getAmount()).isEqualByComparingTo("975");
        }

        @Test
        @DisplayName("复合场景: 有ダスト引和重量引的金額计算")
        void testAmountWithDustAndWeightDeduction() {
            // 总重 500, 皮重 100, ダスト率 5%, 重量引 10
            // 基礎重量 = 500 - 100 = 400
            // ダスト引 = Round(400 × 5 / 100, 2) = 20.00
            // 正味重量 = 500 - 100 - 20.00 - 10 = 370.00
            // 金額 = floor(370.00 × 30) = 11100
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("500"))
                    .emptyWeight(new BigDecimal("100"))
                    .dustRate(new BigDecimal("5"))
                    .weightDeduction(new BigDecimal("10"))
                    .unitPrice(new BigDecimal("30"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getDustDeduction()).isEqualByComparingTo("20.00");
            assertThat(result.getNetWeight()).isEqualByComparingTo("370.00");
            assertThat(result.getAmount()).isEqualByComparingTo("11100");
        }
    }

    // ====================================================================
    // 買い(PURCHASE)の5円取整 — 大王の裁定 2026-08-21
    // ====================================================================

    @Nested
    @DisplayName("5円取整（買いのみ・向下取整）")
    class FiveYenRoundingTests {

        /*
         * ⚠️ 2026-09-16 に口径が変わった。以前は<b>調整行だけ 5円取整を通らず</b>、
         * 明細の和が 5 の倍数から外れ（37120 + (-2) = 37118）、合計側の floor が
         * それを 37115 へ戻していた。その結果<b>行に -2 と出ているのに合計は
         * その行を -5 として扱う</b>という、行と合計が食い違う画面になっていた。
         *
         * 大王の裁定 2026-09-16:「調整行も取整する（行を合計に合わせる）」。
         * よって調整行 -2 は<b>行の時点で -5</b> になり、明細の和は最初から
         * 5 の倍数（37115）。合計側の floor は Web 経路では<b>常に冪等</b>になった。
         *
         * 合計側の floor を消してよい、という意味ではない —— VBA 経路や将来の
         * 経路で 5 の倍数でない和が来たときの受け皿として残す。その冪等性自体を
         * 下の testTotalFloorIsIdempotentWhenEveryRowIsAlreadyRounded が見ている。
         */
        @Test
        @DisplayName("調整行も行の時点で5円取整される — 大王の実例 37120 + (-2→-5) = 37115")
        void testAdjustmentRowIsRoundedAtTheRowLevel() {
            // 通常行: 1856kg × 20円 = 37120（すでに5の倍数）
            CreateSlipRequest.CreateSlipItemRequest normal = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("1856"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("20"))
                    .build();
            // 調整行: 運賃値引 -2円（5円取整の対象外。手入力額をそのまま残す）
            CreateSlipRequest.CreateSlipItemRequest adjustment = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("運賃値引")
                    .amount(new BigDecimal("-2"))
                    .build();

            CreateSlipRequest request = buildMultiItemRequest(List.of(normal, adjustment));
            SlipDTO result = slipService.create(request);

            assertThat(result.getItems().get(0).getAmount()).isEqualByComparingTo("37120");
            // 🔴 打った -2 は行の時点で -5 になる（-∞方向＝引く額が増える側）。
            //    0 方向へ丸める実装に変えると -0 になり、会社が損する側へ倒れる。
            assertThat(result.getItems().get(1).getAmount()).isEqualByComparingTo("-5");
            // 行がすべて5の倍数なので明細の和 37120 + (-5) = 37115 で既に5の倍数。
            // 合計側の floor はここでは何も削らない（冪等）。行＝合計が成り立っている。
            assertThat(result.getTotalAmount()).isEqualByComparingTo("37115");
            assertThat(result.getItems().stream()
                    .map(i -> i.getAmount().longValue()).reduce(0L, Long::sum))
                    .as("明細の和と伝票合計が一致すること（この裁定の目的そのもの）")
                    .isEqualTo(result.getTotalAmount().longValue());
            // 消費税 = round(37115 × 10 / 110) = round(3374.09...) = 3374
            assertThat(result.getTaxAmount()).isEqualByComparingTo("3374");
        }

        @Test
        @DisplayName("売り(SALE)は5円取整の対象外 — 従来通り1円floorのまま")
        void testSaleAmountNotRoundedToFive() {
            CreateSlipRequest request = CreateSlipRequest.builder()
                    .customerId(1L)
                    .customerName("テスト買主")
                    .plateNo("1234")
                    .region("東京")
                    .operatorName("テスト操作員")
                    .slipType("SALE")
                    .taxRate(new BigDecimal("10.00"))
                    .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("アルミ")
                            .grossWeight(new BigDecimal("95.3"))
                            .emptyWeight(BigDecimal.ZERO)
                            .dustRate(BigDecimal.ZERO)
                            .weightDeduction(BigDecimal.ZERO)
                            .unitPrice(new BigDecimal("25"))
                            .build()))
                    .build();

            SlipDTO result = slipService.create(request);

            // floor(95.3 × 25) = floor(2382.5) = 2382（SALEなので5円取整は適用しない）
            assertThat(result.getItems().get(0).getAmount()).isEqualByComparingTo("2382");
            assertThat(result.getTotalAmount().subtract(result.getTaxAmount()))
                    .isEqualByComparingTo("2382");
        }
    }

    // ====================================================================
    // 消費税计算测试（内税方式）
    // ====================================================================

    @Nested
    @DisplayName("消費税计算 — Math.round(合計 × 10 / 110)")
    class TaxCalculationTests {

        @Test
        @DisplayName("标准消費税: 合計10000 → 税 = round(10000 × 10 / 110) = round(909.09) = 909")
        void testTaxStandard10000() {
            // 正味重量 = 100, 単価 = 100 → 金額 = 10000
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            SlipDTO result = slipService.create(request);

            assertThat(result.getTotalAmount()).isEqualByComparingTo("10000");
            // round(10000 × 10 / 110) = round(909.0909...) = 909
            assertThat(result.getTaxAmount()).isEqualByComparingTo("909");
        }

        @Test
        @DisplayName("消費税四舍五入边界: 合計11000 → 税 = round(11000 × 10 / 110) = 1000（整除）")
        void testTaxExactDivision() {
            // 正味重量 = 110, 単価 = 100 → 金額 = 11000
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("110"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            SlipDTO result = slipService.create(request);

            assertThat(result.getTotalAmount()).isEqualByComparingTo("11000");
            // 11000 × 10 / 110 = 1000.0 → 1000
            assertThat(result.getTaxAmount()).isEqualByComparingTo("1000");
        }

        @Test
        @DisplayName("消費税四舍五入: 合計5000 → 税 = round(454.5454...) = 455（向上进位）")
        void testTaxRoundingUp() {
            // 金額 = 5000
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("50"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            SlipDTO result = slipService.create(request);

            assertThat(result.getTotalAmount()).isEqualByComparingTo("5000");
            // round(5000 × 10 / 110) = round(454.5454...) = 455
            assertThat(result.getTaxAmount()).isEqualByComparingTo("455");
        }

        @Test
        @DisplayName("小额消費税: 合計100 → 税 = round(100 × 10 / 110) = round(9.09) = 9")
        void testTaxSmallAmount() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("10"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            SlipDTO result = slipService.create(request);

            assertThat(result.getTotalAmount()).isEqualByComparingTo("100");
            // round(100 × 10 / 110) = round(9.0909...) = 9
            assertThat(result.getTaxAmount()).isEqualByComparingTo("9");
        }

        @Test
        @DisplayName("零金额消費税: 合計0 → 税 = 0")
        void testTaxZeroAmount() {
            // 总重 = 皮重 → 正味重量 = 0 → 金額 = 0
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("50"))
                    .emptyWeight(new BigDecimal("50"))
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            SlipDTO result = slipService.create(request);

            assertThat(result.getTotalAmount()).isEqualByComparingTo("0");
            assertThat(result.getTaxAmount()).isEqualByComparingTo("0");
        }
    }

    // ====================================================================
    // 正味重量（净重）计算
    // ====================================================================

    @Nested
    @DisplayName("正味重量计算 — 総重量 - 皮重 - ダスト引 - 重量引")
    class NetWeightTests {

        @Test
        @DisplayName("全要素: 総重500, 皮重100, ダスト引20.00, 重量引15 → 正味365.00")
        void testNetWeightAllFactors() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("500"))
                    .emptyWeight(new BigDecimal("100"))
                    .dustRate(new BigDecimal("5"))
                    .weightDeduction(new BigDecimal("15"))
                    .unitPrice(new BigDecimal("25"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            // 基礎重量 = 500 - 100 = 400
            // ダスト引 = Round(400 × 5 / 100, 2) = 20.00
            // 正味重量 = 500 - 100 - 20.00 - 15 = 365.00
            assertThat(result.getNetWeight()).isEqualByComparingTo("365.00");
        }

        @Test
        @DisplayName("null值处理: 皮重null和重量引null应视为0")
        void testNetWeightNullsAsZero() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("アルミ")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(null) // null → 0
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(null) // null → 0
                    .unitPrice(new BigDecimal("120"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            // 正味重量 = 100 - 0 - 0 - 0 = 100
            assertThat(result.getNetWeight()).isEqualByComparingTo("100");
            assertThat(result.getAmount()).isEqualByComparingTo("12000");
        }
    }

    // ====================================================================
    // 负数净重防护
    // ====================================================================

    @Nested
    @DisplayName("负数净重场景")
    class NegativeNetWeightTests {

        @Test
        @DisplayName("皮重大于总重: 正味重量为负 → IllegalArgumentException 拒绝保存")
        void testNegativeNetWeightRejected() {
            // 正味重量 = 50 - 100 - 0 - 0 = -50 → 保存拒否（前端clamp为0，后端必须拒绝以防负额伝票落库）
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("50"))
                    .emptyWeight(new BigDecimal("100"))
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();

            assertThatThrownBy(() -> slipService.create(buildSingleItemRequest(item)))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("正味重量が負");
        }

        @Test
        @DisplayName("重量引导致净重为负 → IllegalArgumentException 拒绝保存")
        void testNegativeNetWeightByDeductionRejected() {
            // 正味重量 = 10 - 20 = -10 → 保存拒否
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(new BigDecimal("20"))
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("9.999"))
                    .build();

            assertThatThrownBy(() -> slipService.create(buildSingleItemRequest(item)))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("正味重量が負");
        }

        @Test
        @DisplayName("正味重量恰好为0: 正常保存，金額0")
        void testZeroNetWeightAllowed() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト金属")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(new BigDecimal("100"))
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getNetWeight()).isEqualByComparingTo("0");
            assertThat(result.getAmount()).isEqualByComparingTo("0");
        }
    }

    // ====================================================================
    // 多行items合计计算
    // ====================================================================

    @Nested
    @DisplayName("多行items合计计算")
    class MultiItemTotalTests {

        @Test
        @DisplayName("两个品目: 合计金額 = 品目1金額 + 品目2金額")
        void testTwoItemsTotal() {
            // 品目1: 正味100kg × 25円 = 2500
            CreateSlipRequest.CreateSlipItemRequest item1 = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("25"))
                    .build();

            // 品目2: 正味50kg × 120円 = 6000
            CreateSlipRequest.CreateSlipItemRequest item2 = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("アルミ缶")
                    .grossWeight(new BigDecimal("50"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("120"))
                    .build();

            CreateSlipRequest request = buildMultiItemRequest(List.of(item1, item2));
            SlipDTO result = slipService.create(request);

            assertThat(result.getItems()).hasSize(2);
            assertThat(result.getTotalNetWeight()).isEqualByComparingTo("150"); // 100 + 50
            assertThat(result.getTotalAmount()).isEqualByComparingTo("8500"); // 2500 + 6000
            // 消費税 = round(8500 × 10 / 110) = round(772.727...) = 773
            assertThat(result.getTaxAmount()).isEqualByComparingTo("773");
        }

        @Test
        @DisplayName("三个品目: 含ダスト引的综合场景")
        void testThreeItemsWithDust() {
            // 品目1: 鉄 — 200kg, 皮重20, ダスト5%, 単価30
            //   基礎重量 = 180, ダスト引 = Round(180 × 5 / 100, 2) = 9.00
            //   正味 = 200 - 20 - 9.00 - 0 = 171.00
            //   金額 = floor(171.00 × 30) = 5130
            CreateSlipRequest.CreateSlipItemRequest item1 = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("200"))
                    .emptyWeight(new BigDecimal("20"))
                    .dustRate(new BigDecimal("5"))
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("30"))
                    .build();

            // 品目2: アルミ — 80kg, 皮重0, ダスト0%, 単価150
            //   正味 = 80, 金額 = 12000
            CreateSlipRequest.CreateSlipItemRequest item2 = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("アルミ")
                    .grossWeight(new BigDecimal("80"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("150"))
                    .build();

            // 品目3: 銅 — 15.5kg, 皮重0, ダスト0%, 単価800
            //   正味 = 15.5, 金額 = floor(15.5 × 800) = floor(12400) = 12400
            CreateSlipRequest.CreateSlipItemRequest item3 = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("銅")
                    .grossWeight(new BigDecimal("15.5"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("800"))
                    .build();

            CreateSlipRequest request = buildMultiItemRequest(List.of(item1, item2, item3));
            SlipDTO result = slipService.create(request);

            assertThat(result.getItems()).hasSize(3);

            // 各品目金額验证
            assertThat(result.getItems().get(0).getAmount()).isEqualByComparingTo("5130");
            assertThat(result.getItems().get(1).getAmount()).isEqualByComparingTo("12000");
            assertThat(result.getItems().get(2).getAmount()).isEqualByComparingTo("12400");

            // 合计: 5130 + 12000 + 12400 = 29530
            assertThat(result.getTotalAmount()).isEqualByComparingTo("29530");

            // 正味重量合計: 171.00 + 80 + 15.5 = 266.50
            assertThat(result.getTotalNetWeight()).isEqualByComparingTo("266.50");

            // 消費税 = round(29530 × 10 / 110) = round(2684.5454...) = 2685
            assertThat(result.getTaxAmount()).isEqualByComparingTo("2685");
        }

        @Test
        @DisplayName("lineNo正确赋值: 多品目的行号从1开始递增")
        void testLineNoAssignment() {
            CreateSlipRequest.CreateSlipItemRequest item1 = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("品目A")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("10"))
                    .build();

            CreateSlipRequest.CreateSlipItemRequest item2 = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("品目B")
                    .grossWeight(new BigDecimal("20"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("20"))
                    .build();

            CreateSlipRequest request = buildMultiItemRequest(List.of(item1, item2));
            SlipDTO result = slipService.create(request);

            assertThat(result.getItems().get(0).getLineNo()).isEqualTo(1);
            assertThat(result.getItems().get(1).getLineNo()).isEqualTo(2);
        }
    }

    // ====================================================================
    // 边界值和特殊场景
    // ====================================================================

    @Nested
    @DisplayName("边界值和特殊场景")
    class EdgeCaseTests {

        @Test
        @DisplayName("大数值: 総重10000kg × 単価1000円 = 品目金額 10,000,000円")
        void testLargeValues() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("大量鉄スクラップ")
                    .grossWeight(new BigDecimal("10000"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("1000"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            SlipDTO result = slipService.create(request);

            assertThat(result.getTotalAmount()).isEqualByComparingTo("10000000");
            // 消費税 = round(10000000 × 10 / 110) = round(909090.909...) = 909091
            assertThat(result.getTaxAmount()).isEqualByComparingTo("909091");
        }

        @Test
        @DisplayName("小数精度: 重量0.1kg × 単価1円 = 0円（floor(0.1) = 0）")
        void testSmallValues() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("微量金属")
                    .grossWeight(new BigDecimal("0.1"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("1"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            // floor(0.1 × 1) = floor(0.1) = 0
            assertThat(result.getAmount()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("null grossWeight应视为0")
        void testNullGrossWeight() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト")
                    .grossWeight(null)
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getGrossWeight()).isEqualByComparingTo("0");
            assertThat(result.getNetWeight()).isEqualByComparingTo("0");
            assertThat(result.getAmount()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("null unitPrice应视为0，金额为0")
        void testNullUnitPrice() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(null)
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            assertThat(result.getUnitPrice()).isEqualByComparingTo("0");
            assertThat(result.getNetWeight()).isEqualByComparingTo("100");
            assertThat(result.getAmount()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("伝票号码生成: maxSlipNo为null时使用起始值38850")
        void testSlipNoGenerationFromStart() {
            when(slipMapper.nextSlipNo()).thenReturn(38851);

            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("10"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            SlipDTO result = slipService.create(request);

            assertThat(result.getSlipNo()).isEqualTo(38851);
        }

        @Test
        @DisplayName("伝票号码生成: maxSlipNo=39000时生成39001")
        void testSlipNoGenerationIncrement() {
            when(slipMapper.nextSlipNo()).thenReturn(39001);

            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("10"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            SlipDTO result = slipService.create(request);

            assertThat(result.getSlipNo()).isEqualTo(39001);
        }
    }

    // ====================================================================
    // 数据持久化调用验证
    // ====================================================================

    @Nested
    @DisplayName("数据持久化调用验证")
    class PersistenceVerificationTests {

        @Test
        @DisplayName("create应保存Slip和所有SlipItem")
        void testCreatePersistsSlipAndItems() {
            CreateSlipRequest.CreateSlipItemRequest item1 = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("品目A")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            CreateSlipRequest.CreateSlipItemRequest item2 = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("品目B")
                    .grossWeight(new BigDecimal("20"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("200"))
                    .build();

            CreateSlipRequest request = buildMultiItemRequest(List.of(item1, item2));
            slipService.create(request);

            // 验证 Slip 被保存一次
            verify(slipMapper, times(1)).insert(any(Slip.class));
            // 验证 SlipItem 被保存两次
            verify(slipItemMapper, times(2)).insert(any(SlipItem.class));
        }

        @Test
        @DisplayName("create应触发通知")
        void testCreateTriggersNotification() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            slipService.create(request);

            verify(notificationService, times(1)).notifySlipCreated(any(SlipDTO.class));
        }

        @Test
        @DisplayName("通知失败不影响伝票保存")
        void testNotificationFailureDoesNotAffectSlip() {
            doThrow(new RuntimeException("通知送信失敗")).when(notificationService).notifySlipCreated(any());

            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            SlipDTO result = slipService.create(request);

            // 即使通知失败，伝票也应成功返回
            assertThat(result).isNotNull();
            assertThat(result.getTotalAmount()).isEqualByComparingTo("1000");
        }

        @Test
        @DisplayName("SlipItem的slipId应正确设置")
        void testSlipItemSlipIdAssignment() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("テスト")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("100"))
                    .build();

            CreateSlipRequest request = buildSingleItemRequest(item);
            slipService.create(request);

            ArgumentCaptor<SlipItem> captor = ArgumentCaptor.forClass(SlipItem.class);
            verify(slipItemMapper).insert(captor.capture());
            SlipItem savedItem = captor.getValue();

            // slipId 应为 mock 设置的 1L
            assertThat(savedItem.getSlipId()).isEqualTo(1L);
        }
    }

    // ====================================================================
    // 値引き行（負の単価）— 運賃・ダスト費の控除を明細で表現する運用
    // ====================================================================

    @Nested
    @DisplayName("値引き行（負の単価）")
    class NegativeUnitPriceTests {

        @Test
        @DisplayName("負の単価: FLOOR は -∞ 方向（前端 Math.floor と一致）")
        void testNegativeUnitPriceFloorsTowardNegativeInfinity() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("運賃値引")
                    .grossWeight(new BigDecimal("10.01"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("-25"))
                    .build();

            SlipItemDTO result = createAndGetFirstItem(item);

            // 10.01 × -25 = -250.25 → FLOOR(-250.25) = -251 → 買い(PURCHASE)はさらに
            // 5円へ向下取整（大王の裁定 2026-08-21）: floor(-251/5)*5 = floor(-50.2)*5 = -51*5 = -255
            // ※ 5円取整も-∞方向。前端の Math.floor と揃えること（両端同時に変えなければズレる）。
            assertThat(result.getAmount()).isEqualByComparingTo("-255");
        }

        @Test
        @DisplayName("負の単価: 整数積は境界処理なしでそのまま")
        void testNegativeUnitPriceIntegerProduct() {
            CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("ダスト費")
                    .grossWeight(new BigDecimal("10"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("-120"))
                    .build();

            assertThat(createAndGetFirstItem(item).getAmount()).isEqualByComparingTo("-1200");
        }

        @Test
        @DisplayName("値引き行を含む伝票: 合計・消費税とも負になり得る")
        void testNegativeTotalAndTax() {
            CreateSlipRequest request = buildMultiItemRequest(List.of(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄くず")
                            .grossWeight(new BigDecimal("100"))
                            .emptyWeight(BigDecimal.ZERO)
                            .dustRate(new BigDecimal("5"))
                            .weightDeduction(BigDecimal.ZERO)
                            .unitPrice(new BigDecimal("40"))
                            .build(),
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("運賃値引")
                            .grossWeight(new BigDecimal("1"))
                            .emptyWeight(BigDecimal.ZERO)
                            .dustRate(BigDecimal.ZERO)
                            .weightDeduction(BigDecimal.ZERO)
                            .unitPrice(new BigDecimal("-5000"))
                            .build()));

            SlipDTO result = slipService.create(request);

            // 95.00 × 40 = 3800、1 × -5000 = -5000 → 合計 -1200
            assertThat(result.getTotalAmount()).isEqualByComparingTo("-1200");
            // -1200 × 10 / 110 = -109.09... → HALF_UP で -109
            // 前端の Math.round(-109.09) も -109。整数合計では .5 に到達し得ないため
            // （2·total = 11(2m+1) は左辺偶数・右辺奇数で矛盾）、両端の丸めは常に一致する。
            assertThat(result.getTaxAmount()).isEqualByComparingTo("-109");
        }

        @Test
        @DisplayName("負の合計: 端数が大きい側でも前端 Math.round と一致する")
        void testNegativeTaxRoundingBoundary() {
            // 合計 -1205 → -1205 × 10 / 110 = -109.545... → 両端とも -110
            CreateSlipRequest request = buildMultiItemRequest(List.of(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("運賃値引")
                            .grossWeight(new BigDecimal("1"))
                            .emptyWeight(BigDecimal.ZERO)
                            .dustRate(BigDecimal.ZERO)
                            .weightDeduction(BigDecimal.ZERO)
                            .unitPrice(new BigDecimal("-1205"))
                            .build()));

            SlipDTO result = slipService.create(request);

            assertThat(result.getTotalAmount()).isEqualByComparingTo("-1205");
            assertThat(result.getTaxAmount()).isEqualByComparingTo("-110");
        }

        @Test
        @DisplayName("単価の絶対値が上限を超えたら拒否（±9,999,999）")
        void testUnitPriceOutOfRangeRejected() {
            CreateSlipRequest request = buildSingleItemRequest(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄くず")
                            .grossWeight(new BigDecimal("10"))
                            .unitPrice(new BigDecimal("-10000000"))
                            .build());

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("単価は");
            verify(slipMapper, never()).nextSlipNo();
        }
    }

    // ====================================================================
    // ダスト率の範囲
    // ====================================================================

    @Nested
    @DisplayName("ダスト率の範囲（0〜100%）")
    class DustRateBoundTests {

        private CreateSlipRequest.CreateSlipItemRequest itemWithDustRate(String rate) {
            return CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄くず")
                    .grossWeight(new BigDecimal("100"))
                    .emptyWeight(BigDecimal.ZERO)
                    .dustRate(new BigDecimal(rate))
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("40"))
                    .build();
        }

        @Test
        @DisplayName("100% は全量ダスト引（境界値・許容）")
        void testDustRate100IsAllowed() {
            SlipItemDTO result = createAndGetFirstItem(itemWithDustRate("100"));
            assertThat(result.getDustDeduction()).isEqualByComparingTo("100.00");
            assertThat(result.getNetWeight()).isEqualByComparingTo("0.00");
            assertThat(result.getAmount()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("100% 超は拒否（採番もしない）")
        void testDustRateOver100Rejected() {
            CreateSlipRequest request = buildSingleItemRequest(itemWithDustRate("100.01"));

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("ダスト率は 0〜100");
            verify(slipMapper, never()).nextSlipNo();
        }

        @Test
        @DisplayName("負のダスト率は拒否")
        void testNegativeDustRateRejected() {
            CreateSlipRequest request = buildSingleItemRequest(itemWithDustRate("-0.01"));

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("ダスト率は 0〜100");
        }

        @Test
        @DisplayName("ダスト率が空欄なら、商品マスタに率があっても引かない（空欄＝0%）")
        void testEmptyDustRateDoesNotFallBackToProductMaster() {
            // マスタに率が入っている品目を、ダスト率を空にして起票する。
            //
            // かつては後端がここで黙ってマスタ値を当てはめていた。前端は空欄を 0% として
            // 計算し画面に出すので、画面 ¥80,400 / 保存 ¥76,380 のように食い違い、
            // 画面の額で現金を払うと毎回その差額だけ足りなくなっていた（ずれる向きは常に同じ）。
            //
            // オーナーの定義は「マスタに率を設定してあればその率で引く、設定が無ければ
            // 原重量のまま」。マスタ既定の適用は前端が品目選択時に欄へ入れることで
            // 済んでおり（SlipForm の品目選択ハンドラ）、後端が裏でもう一度当てるのは
            // 二重適用でしかない。伝票に残るのは「そのとき画面に出ていた値」であるべき。
            when(productMapper.selectById(77L)).thenReturn(
                    Product.builder().id(77L).name("鉄くず").dustRate(new BigDecimal("5")).build());

            SlipItemDTO result = createAndGetFirstItem(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productId(77L)
                            .productName("鉄くず")
                            .grossWeight(new BigDecimal("100"))
                            .emptyWeight(BigDecimal.ZERO)
                            .weightDeduction(BigDecimal.ZERO)
                            .unitPrice(new BigDecimal("40"))
                            .build());   // dustRate 未指定 = 操作者が欄を消した

            assertThat(result.getDustDeduction()).isEqualByComparingTo("0");
            assertThat(result.getNetWeight()).isEqualByComparingTo("100.00");
            // 画面が出す額と一致すること（100kg × ¥40）。ここがズレると現金が合わない
            assertThat(result.getAmount()).isEqualByComparingTo("4000");
        }
    }

    // ====================================================================
    // 重量の範囲
    // ====================================================================

    @Nested
    @DisplayName("重量の範囲（0〜99999.9kg）")
    class WeightBoundTests {

        @Test
        @DisplayName("上限超過の総重量は拒否（採番もしない）")
        void testGrossWeightOverMaxRejected() {
            CreateSlipRequest request = buildSingleItemRequest(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄くず")
                            .grossWeight(new BigDecimal("100000"))
                            .unitPrice(new BigDecimal("40"))
                            .build());

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("総重量は 0〜99999.9");
            verify(slipMapper, never()).nextSlipNo();
        }

        @Test
        @DisplayName("負の総重量は拒否")
        void testNegativeGrossWeightRejected() {
            CreateSlipRequest request = buildSingleItemRequest(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄くず")
                            .grossWeight(new BigDecimal("-1"))
                            .unitPrice(new BigDecimal("40"))
                            .build());

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("総重量は 0〜99999.9");
        }
    }

    // ====================================================================
    // 「金額のみの調整行」— 運賃・ダスト費の控除を重量なしの1行で入れる（大王の要望 2026-08-08）
    // ====================================================================

    @Nested
    @DisplayName("金額のみの調整行 — 重量群・単価が全て0の行に限り amount を採用する")
    class ManualAmountItemTests {

        @Test
        @DisplayName("重量群・単価が全て空の行は、送られた金額をそのまま採用する（負値＝控除が主用途）")
        void testManualNegativeAmountAdopted() {
            SlipItemDTO item = createAndGetFirstItem(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("運賃")
                            .amount(new BigDecimal("-3000"))
                            .build());

            assertThat(item.getAmount()).isEqualByComparingTo("-3000");
            // 重量・単価は 0 で確定する（画面と同じ「空」の見え方になる）
            assertThat(item.getNetWeight()).isEqualByComparingTo("0");
            assertThat(item.getUnitPrice()).isEqualByComparingTo("0");
            assertThat(item.getDustDeduction()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("正の金額も採用する（符号は問わない）")
        void testManualPositiveAmountAdopted() {
            SlipItemDTO item = createAndGetFirstItem(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("調整")
                            .amount(new BigDecimal("500"))
                            .build());

            assertThat(item.getAmount()).isEqualByComparingTo("500");
        }

        @Test
        @DisplayName("⚠️ 重量のある行に金額が来たら黙って無視せず例外で拒む（画面と保存額の食い違いを作らない）")
        void testAmountOnWeightedRowRejected() {
            CreateSlipRequest request = buildSingleItemRequest(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄くず")
                            .grossWeight(new BigDecimal("100"))
                            .unitPrice(new BigDecimal("40"))
                            .amount(new BigDecimal("99999"))
                            .build());

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("調整行");
            verify(slipMapper, never()).nextSlipNo();
        }

        @Test
        @DisplayName("単価だけある行に金額が来ても拒む（重量ゼロでも通常行の入力途中でありうる）")
        void testAmountOnPricedRowRejected() {
            CreateSlipRequest request = buildSingleItemRequest(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄くず")
                            .unitPrice(new BigDecimal("40"))
                            .amount(new BigDecimal("1000"))
                            .build());

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("調整行");
        }

        @Test
        @DisplayName("金額の絶対値が上限（±9,999,999）を超えたら拒む")
        void testManualAmountOverLimitRejected() {
            CreateSlipRequest request = buildSingleItemRequest(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("運賃")
                            .amount(new BigDecimal("-10000000"))
                            .build());

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("上限");
        }

        @Test
        @DisplayName("小数の金額は拒む — 合計が整数でなくなると消費税の前後端一致が崩れる")
        void testManualFractionalAmountRejected() {
            CreateSlipRequest request = buildSingleItemRequest(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("運賃")
                            .amount(new BigDecimal("-3000.5"))
                            .build());

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("整数");
        }

        @Test
        @DisplayName("amount=0 は署名を満たさない — 通常の空行として従来どおり計算される")
        void testZeroAmountFallsThroughToNormalPath() {
            SlipItemDTO item = createAndGetFirstItem(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄くず")
                            .grossWeight(new BigDecimal("100"))
                            .unitPrice(new BigDecimal("40"))
                            .amount(BigDecimal.ZERO)
                            .build());

            // 通常計算がそのまま走る: floor(100 × 40) = 4000
            assertThat(item.getAmount()).isEqualByComparingTo("4000");
        }

        @Test
        @DisplayName("⚠️ 販売伝票の調整行は後端が拒む（前端の善意に依存しない最終防衛線）")
        void testAdjustmentRowRejectedOnSaleSlip() {
            CreateSlipRequest request = CreateSlipRequest.builder()
                    .customerId(1L)
                    .customerName("テスト買主")
                    .plateNo("1234")
                    .region("東京")
                    .operatorName("テスト操作員")
                    .slipType("SALE")
                    .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("運賃")
                            .amount(new BigDecimal("-3000"))
                            .build()))
                    .build();

            assertThatThrownBy(() -> slipService.create(request))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("販売伝票では金額だけの調整行は使えません");
            verify(slipMapper, never()).nextSlipNo();
        }

        @Test
        @DisplayName("調整行が混ざっても伝票合計と消費税は通常どおり（仕入=内税逆算）")
        void testTotalsWithAdjustmentRow() {
            CreateSlipRequest request = buildMultiItemRequest(List.of(
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄くず")
                            .grossWeight(new BigDecimal("1000"))
                            .unitPrice(new BigDecimal("40"))
                            .build(),
                    CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("運賃")
                            .amount(new BigDecimal("-3000"))
                            .build()));

            SlipDTO result = slipService.create(request);

            // 40,000 + (-3,000) = 37,000 / 税 = round(37000 × 10 / 110) = 3364
            assertThat(result.getTotalAmount()).isEqualByComparingTo("37000");
            assertThat(result.getTaxAmount()).isEqualByComparingTo("3364");
        }
    }

    @Nested
    @DisplayName("税務材質分類スナップショット")
    class TaxMaterialSnapshotTests {

        private CreateSlipRequest.CreateSlipItemRequest copperItem() {
            return CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productId(7L).productName("ピカ銅")
                    .grossWeight(new BigDecimal("10")).unitPrice(new BigDecimal("1000"))
                    .build();
        }

        private void stubCopperProduct() {
            when(productMapper.selectById(7L)).thenReturn(Product.builder()
                    .id(7L).name("ピカ銅").unit("kg").category("銅類")
                    .taxMaterialClassification("COPPER_BASED").build());
        }

        @Test
        @DisplayName("省略時は品目既定を取引明細へ焼き付ける")
        void productDefaultIsSnapshotted() {
            stubCopperProduct();

            SlipItemDTO saved = createAndGetFirstItem(copperItem());

            assertThat(saved.getTaxMaterialClassification()).isEqualTo("COPPER_BASED");
            assertThat(saved.getTaxMaterialClassificationSource()).isEqualTo("PRODUCT_DEFAULT");
            assertThat(saved.getTaxMaterialOverrideReason()).isNull();
        }

        @Test
        @DisplayName("未保存草稿が材質指定を省略すれば、保存時の最新商品既定を理由なしで取り込む")
        void staleUnsavedDraftUsesCurrentProductDefaultWithoutOverrideReason() {
            Product product = Product.builder().id(7L).name("ピカ銅").unit("kg").category("銅類")
                    .taxMaterialClassification("UNCLASSIFIED").build();
            when(productMapper.selectById(7L)).thenReturn(product);
            var draft = copperItem();
            product.setTaxMaterialClassification("COPPER_BASED");

            SlipItemDTO saved = createAndGetFirstItem(draft);

            assertThat(saved.getTaxMaterialClassification()).isEqualTo("COPPER_BASED");
            assertThat(saved.getTaxMaterialClassificationSource()).isEqualTo("PRODUCT_DEFAULT");
            assertThat(saved.getTaxMaterialOverrideReason()).isNull();
        }

        @ParameterizedTest
        @ValueSource(strings = {"LEGACY_UNCLASSIFIED", "MANUAL_OVERRIDE"})
        @DisplayName("既存行の再保存で材質を省略したら、最新商品既定より元スナップショットを優先する")
        void omittedMaterialKeepsExistingSnapshotAfterProductDefaultChanges(String source) {
            stubCopperProduct();
            Slip originalSlip = Slip.builder().id(30L).slipNo(40300)
                    .transactionDate(LocalDateTime.of(2026, 9, 1, 10, 0))
                    .customerId(1L).customerName("テスト顧客").totalAmount(new BigDecimal("10000"))
                    .status("SAVED").slipType("PURCHASE").paymentMethod("CASH").build();
            SlipItem original = SlipItem.builder().id(100L).slipId(30L).lineNo(1)
                    .productId(7L).productName("ピカ銅").unit("kg")
                    .taxMaterialClassification("MANUAL_OVERRIDE".equals(source) ? "OTHER_METAL" : "UNCLASSIFIED")
                    .taxMaterialClassificationSource(source).build();
            if ("MANUAL_OVERRIDE".equals(source)) {
                original.setTaxMaterialOriginalClassification("COPPER_BASED");
                original.setTaxMaterialOverrideReason("元取引時の成分確認");
                original.setTaxMaterialOverriddenBy("元の操作員");
                original.setTaxMaterialOverriddenAt(LocalDateTime.of(2026, 9, 1, 10, 5));
            }
            when(slipMapper.selectById(30L)).thenReturn(originalSlip);
            when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
            when(slipItemMapper.selectList(any())).thenReturn(List.of(original));
            var request = copperItem();
            request.setItemId(100L);

            SlipItemDTO saved = slipService.update(30L, buildSingleItemRequest(request)).getItems().get(0);

            assertThat(saved.getTaxMaterialClassification()).isEqualTo(original.getTaxMaterialClassification());
            assertThat(saved.getTaxMaterialClassificationSource()).isEqualTo(source);
            assertThat(saved.getTaxMaterialOriginalClassification()).isEqualTo(original.getTaxMaterialOriginalClassification());
            assertThat(saved.getTaxMaterialOverrideReason()).isEqualTo(original.getTaxMaterialOverrideReason());
            assertThat(saved.getTaxMaterialOverriddenBy()).isEqualTo(original.getTaxMaterialOverriddenBy());
            assertThat(saved.getTaxMaterialOverriddenAt()).isEqualTo(original.getTaxMaterialOverriddenAt());
        }

        @Test
        @DisplayName("既定と異なる行内判断は理由・操作者・時刻と原値を保存する")
        void manualOverrideKeepsAuditFacts() {
            stubCopperProduct();
            var item = copperItem();
            item.setTaxMaterialClassification("OTHER_METAL");
            item.setTaxMaterialOverrideReason("銅の重量構成が半分未満のため");

            SlipItemDTO saved = createAndGetFirstItem(item);

            assertThat(saved.getTaxMaterialClassification()).isEqualTo("OTHER_METAL");
            assertThat(saved.getTaxMaterialClassificationSource()).isEqualTo("MANUAL_OVERRIDE");
            assertThat(saved.getTaxMaterialOriginalClassification()).isEqualTo("COPPER_BASED");
            assertThat(saved.getTaxMaterialOverrideReason()).contains("半分未満");
            assertThat(saved.getTaxMaterialOverriddenBy()).isEqualTo("テスト操作員");
            assertThat(saved.getTaxMaterialOverriddenAt()).isNotNull();
        }

        @Test
        @DisplayName("理由のない行内上書きは保存前に拒否する")
        void manualOverrideRequiresReason() {
            stubCopperProduct();
            var item = copperItem();
            item.setTaxMaterialClassification("OTHER_METAL");

            assertThatThrownBy(() -> slipService.create(buildSingleItemRequest(item)))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("理由");
            verify(slipMapper, never()).insert(any(Slip.class));
        }
    }

    private static CreateSlipRequest saleRequest(String header, String firstMode, String secondMode) {
        return CreateSlipRequest.builder()
                .customerId(1L).customerName("テスト買主").plateNo("1234").operatorName("テスト")
                .slipType("SALE").taxRate(new BigDecimal("10")).salePriceTaxMode(header)
                .items(List.of(
                    CreateSlipRequest.CreateSlipItemRequest.builder().productName("鉄")
                        .grossWeight(new BigDecimal("1000")).unitPrice(new BigDecimal("44")).priceTaxMode(firstMode).build(),
                    CreateSlipRequest.CreateSlipItemRequest.builder().productName("アルミ")
                        .grossWeight(BigDecimal.ONE).unitPrice(new BigDecimal("550")).priceTaxMode(secondMode).build()))
                .build();
    }

    /** 2026-10-05 整単化: 新しい販売は全行同じ税別。式は従来どおり（外税は 1 回だけ丸める／内税は単価どおり）。 */
    @Test
    void wholeSlipExclusiveKeepsTheOutsideTaxFormula() {
        SlipDTO result = slipService.create(saleRequest("EXCL", null, null));
        assertThat(result.getTotalAmount()).isEqualByComparingTo("49005");   // 44,550 + round(4,455)
        assertThat(result.getTaxAmount()).isEqualByComparingTo("4455");
        assertThat(result.getItems()).allSatisfy(item -> assertThat(item.getPriceTaxMode()).isEqualTo("EXCL"));
    }

    @Test
    void wholeSlipInclusiveKeepsTheInsideTaxFormula() {
        SlipDTO result = slipService.create(saleRequest("INCL", null, null));
        assertThat(result.getTotalAmount()).isEqualByComparingTo("44550");   // 単価どおり。税は内
        assertThat(result.getTaxAmount()).isEqualByComparingTo("4050");      // round(44,550 × 10 / 110)
        assertThat(result.getItems()).allSatisfy(item -> assertThat(item.getPriceTaxMode()).isEqualTo("INCL"));
    }

    /** 旧版はここで混在を受けていた（行ごと抜/込）。今は入口で拒否し、何も保存しない。旧混在単の再保存は実 PG の統合テストが守る。 */
    @Test
    void newMixedSaleIsRefusedBeforeAnythingIsSaved() {
        assertThatThrownBy(() -> slipService.create(saleRequest(null, "EXCL", "INCL")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage(com.scrapmetalrecycling.util.SaleOrderPriceTaxMode.MIXED_MESSAGE);
        verify(slipMapper, never()).insert(any(Slip.class));
    }


    @Nested
    @DisplayName("格の大秤の出所（V203・第 3 条〔仮番〕）: 保存して DTO で返す・計算は変えない")
    class ScaleSourceTests {
        private CreateSlipRequest.CreateSlipItemRequest.CreateSlipItemRequestBuilder base() {
            return CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("鉄スクラップ")
                    .grossWeight(new BigDecimal("5620"))
                    .emptyWeight(new BigDecimal("2380"))
                    .dustRate(BigDecimal.ZERO)
                    .weightDeduction(BigDecimal.ZERO)
                    .unitPrice(new BigDecimal("30"));
        }

        @Test
        @DisplayName("TRUCK と COPY を受け取ったまま返す・金額は出所なしと同じ")
        void savesAndReturnsSource() {
            SlipItemDTO plain = createAndGetFirstItem(base().build());
            SlipItemDTO dto = createAndGetFirstItem(base()
                    .grossScaleSource("TRUCK").grossScaleValue(new BigDecimal("5620")).grossScaleTakeId(41L)
                    .tareScaleSource("COPY").tareScaleValue(null).build());
            assertThat(dto.getGrossScaleSource()).isEqualTo("TRUCK");
            assertThat(dto.getGrossScaleValue()).isEqualByComparingTo("5620");
            assertThat(dto.getGrossScaleTakeId()).isEqualTo(41L);
            assertThat(dto.getTareScaleSource()).isEqualTo("COPY");
            assertThat(dto.getTareScaleValue()).isNull();
            assertThat(dto.getTareScaleTakeId()).isNull();
            assertThat(dto.getAmount()).isEqualByComparingTo(plain.getAmount());
            assertThat(dto.getNetWeight()).isEqualByComparingTo(plain.getNetWeight());
        }

        @Test
        @DisplayName("出所を送らない（旧い画面・VBA）→ 3 列とも NULL")
        void absentIsNull() {
            SlipItemDTO dto = createAndGetFirstItem(base().build());
            assertThat(dto.getGrossScaleSource()).isNull();
            assertThat(dto.getGrossScaleValue()).isNull();
            assertThat(dto.getTareScaleSource()).isNull();
        }

        @Test
        @DisplayName("怪しい出所は黙って落とす・保存は止めない")
        void junkDroppedWithoutBlocking() {
            SlipItemDTO dto = createAndGetFirstItem(base()
                    .grossScaleSource("HAND").grossScaleValue(new BigDecimal("5620"))
                    .tareScaleSource("TRUCK").tareScaleValue(new BigDecimal("-1")).tareScaleTakeId(9L).build());
            assertThat(dto.getGrossScaleSource()).isNull();
            assertThat(dto.getTareScaleSource()).isNull();
            assertThat(dto.getTareScaleTakeId()).isNull();
        }
    }
}
