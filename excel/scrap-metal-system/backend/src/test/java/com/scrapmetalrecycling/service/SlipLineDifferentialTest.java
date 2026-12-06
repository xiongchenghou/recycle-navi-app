package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.SlipItem;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 行計算の<b>差分テスト</b>: 搬出（SlipService の private メソッド → 純関数）の前後で、
 * 2,000 組以上の入力に対する結果が<b>桁（scale）まで一致</b>することの証明。
 *
 * <p>やり方: 旧実装（{@code SlipService.calculateAndBuildItem} の 4 引数版・private）を<b>反射で直接</b>呼び、
 * 入力ごとの結果（ダスト引・正味・金額・税区分・各入力の正規化値、または例外の型と文言）を
 * {@code src/test/resources/slipline/slip-line-baseline.csv} に記録する。搬出後も<b>同じ反射呼び出し</b>
 * （ラッパーとして同名メソッドを残す）で同じ入力を流し、<b>基線と 1 文字も違わない</b>ことを断言する。
 * 基線の取得は搬出<b>前</b>の現行コードで行う（{@code -Dslipline.record=true}）。</p>
 *
 * <p>入力は固定シードの疑似乱数＋手で選んだ境界。軸: 種別（PURCHASE/SALE）× 5 円取整の有無
 * （Web 経路 true／VBA 経路 false）× 税区分（EXCL/INCL）× 重量・皮重・ダスト率・重量引・単価の組み合わせ
 * （1010.9/5.55%/100 型の丸め境界・ダスト率 0/100・基礎重量が負・正味が負・5 円の境界・範囲の上下限・
 * 小数 3〜4 桁の重量・金額のみの調整行とその拒否）。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("行計算の差分テスト（搬出の前後で逐位一致）")
class SlipLineDifferentialTest {
    private static final Path BASELINE = Path.of("src/test/resources/slipline/slip-line-baseline.csv");
    private static final long SEED = 20261005L;
    private static final int RANDOM_CASES = 2400;

    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;
    @Mock private com.scrapmetalrecycling.mapper.SlipMapper slipMapper;
    @Mock private com.scrapmetalrecycling.mapper.SlipItemMapper slipItemMapper;
    @Mock private com.scrapmetalrecycling.mapper.ProductMapper productMapper;
    @Mock private NotificationService notificationService;
    @Mock private com.scrapmetalrecycling.mapper.CustomerMapper customerMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private CashManagementService cashManagementService;
    @Mock private InventoryService inventoryService;
    @Mock private com.scrapmetalrecycling.mapper.VbaSyncLogMapper vbaSyncLogMapper;
    @Mock private com.scrapmetalrecycling.mapper.SlipNoReservationMapper slipNoReservationMapper;
    @Mock private ShipmentService shipmentService;
    @InjectMocks private SlipService slipService;

    private record Input(String type, boolean fiveYen, String gross, String empty, String dust, String wd,
                         String price, String amount, String mode) {
        String key() {
            return String.join(",", type, String.valueOf(fiveYen), n(gross), n(empty), n(dust), n(wd), n(price), n(amount), n(mode));
        }
        private static String n(String s) { return s == null ? "~" : s; }
    }

    private static BigDecimal d(String s) { return s == null ? null : new BigDecimal(s); }

    /** 1 入力を旧実装（反射）へ流して、結果を 1 行の文字列にする。例外は型と文言まで残す */
    private String evaluate(Input in) {
        CreateSlipRequest.CreateSlipItemRequest req = CreateSlipRequest.CreateSlipItemRequest.builder()
                .productName("検証品").grossWeight(d(in.gross())).emptyWeight(d(in.empty())).dustRate(d(in.dust()))
                .weightDeduction(d(in.wd())).unitPrice(d(in.price())).amount(d(in.amount()))
                .priceTaxMode(in.mode()).build();
        try {
            SlipItem it = ReflectionTestUtils.invokeMethod(slipService, "calculateAndBuildItem", 1, req, in.type(), in.fiveYen());
            return "OK|" + String.join("|",
                    s(it.getGrossWeight()), s(it.getEmptyWeight()), s(it.getDustRate()), s(it.getDustDeduction()),
                    s(it.getWeightDeduction()), s(it.getNetWeight()), s(it.getUnitPrice()), String.valueOf(it.getPriceTaxMode()),
                    s(it.getAmount()));
        } catch (RuntimeException e) {
            return "EX|" + e.getClass().getSimpleName() + "|" + e.getMessage();
        }
    }

    private static String s(BigDecimal v) { return v == null ? "~" : v.toPlainString(); }

    // ── 入力の生成（決定的） ──

    private static final String[] GROSS = {"0", "0.1", "0.005", "0.7", "1", "5", "10", "25.1", "55.5", "95.3", "100", "233", "313.3",
            "333.6", "348.3", "1010.9", "1500", "99999.9", "100000", "123.456", "7.1234"};
    private static final String[] EMPTY = {null, "0", "10", "20", "480", "99999.9", "-1"};
    private static final String[] DUST = {null, "0", "3", "5", "5.15", "5.55", "7.65", "4.9985", "100", "100.01", "-1", "0.01", "12.345"};
    private static final String[] WD = {null, "0", "2", "3", "150", "99999.9", "100000"};
    private static final String[] PRICE = {null, "0", "3", "10", "25", "40", "87.5", "100", "130", "0.01", "33.33", "-10", "-0.01",
            "9999999", "-9999999", "10000000", "-10000000"};
    private static final String[] MODE = {null, "EXCL", "INCL", "BOGUS"};

    private static String pick(Random r, String[] a) { return a[r.nextInt(a.length)]; }

    private static String randWeight(Random r) {
        int kind = r.nextInt(5);
        if (kind == 0) return pick(r, GROSS);
        if (kind == 1) return String.valueOf(r.nextInt(2000)) + "." + r.nextInt(10);
        if (kind == 2) return String.valueOf(r.nextInt(100000)) + "." + r.nextInt(10);
        if (kind == 3) return String.valueOf(r.nextInt(300)) + "." + String.format("%02d", r.nextInt(100));
        return String.valueOf(r.nextInt(50)) + "." + String.format("%03d", r.nextInt(1000));
    }

    private static String randPrice(Random r) {
        int kind = r.nextInt(4);
        if (kind == 0) return pick(r, PRICE);
        if (kind == 1) return String.valueOf(r.nextInt(300));
        if (kind == 2) return String.valueOf(r.nextInt(500)) + "." + r.nextInt(10);
        return String.valueOf(-r.nextInt(200));
    }

    private static List<Input> inputs() {
        List<Input> all = new ArrayList<>();
        Random r = new Random(SEED);
        // 手で選んだ境界は種別×経路の 4 通りすべてで流す
        String[][] edges = {
                {"100", null, "5", null, "25", null, null},
                {"1010.9", "0", "5.55", "0", "100", null, null},
                {"313.3", "0", "5.15", "0", "100", null, null},
                {"348.3", "0", "7.65", "0", "100", null, null},
                {"333.6", "0", "4.9985", "0", "100", null, null},
                {"55.5", "0", "3", "0", "10", null, null},
                {"1500", "480", "3", "2", "87.5", null, null},
                {"10", "10", "0", "0", "100", null, null},
                {"100", "20", "100", "0", "50", null, null},
                {"0.005", "0", "100", "0", "100", null, null},
                {"25.1", "0", "0", "0", "-10", null, null},
                {"99999.9", "0", "0", "0", "9999999", null, null},
                {"5", "0", "0", "0", "1", null, null},        // 5 円の境界ちょうど
                {"4.9", "0", "0", "0", "1", null, null},      // 5 円の直前
                {"10", "20", "0", "0", "100", null, null},    // 皮重 > 総重（基礎重量が負・正味も負）
                {"100", "0", "0", "150", "25", null, null},   // 重量引 > 総重（正味が負）
                {null, null, null, null, null, "-2", null},   // 調整行
                {null, null, null, null, null, "37120", null},
                {null, null, null, null, null, "12.5", null},
                {null, null, null, null, null, "10000000", null},
                {"1", null, null, null, null, "100", null},   // 重量があるのに金額を直接指定
                {"10", null, null, null, "100", null, "INCL"},
        };
        for (String type : new String[]{"PURCHASE", "SALE"}) {
            for (boolean fiveYen : new boolean[]{true, false}) {
                for (String[] e : edges) all.add(new Input(type, fiveYen, e[0], e[1], e[2], e[3], e[4], e[5], e[6]));
            }
        }
        for (int i = 0; i < RANDOM_CASES; i++) {
            String type = r.nextBoolean() ? "PURCHASE" : "SALE";
            boolean fiveYen = r.nextBoolean();
            String gross = randWeight(r);
            String empty = r.nextInt(3) == 0 ? pick(r, EMPTY) : (r.nextBoolean() ? null : String.valueOf(r.nextInt(30)));
            String dust = r.nextInt(3) == 0 ? pick(r, DUST) : (r.nextBoolean() ? null : String.valueOf(r.nextInt(12)) + "." + r.nextInt(100));
            String wd = r.nextInt(3) == 0 ? pick(r, WD) : (r.nextBoolean() ? null : String.valueOf(r.nextInt(5)));
            String price = randPrice(r);
            String amount = r.nextInt(25) == 0 ? String.valueOf(r.nextInt(9000) - 4500) : null;
            String mode = r.nextInt(4) == 0 ? pick(r, MODE) : null;
            all.add(new Input(type, fiveYen, gross, empty, dust, wd, price, amount, mode));
        }
        return all;
    }

    private List<String> currentLines() {
        List<String> lines = new ArrayList<>();
        int i = 0;
        for (Input in : inputs()) lines.add(i++ + "|" + in.key() + "|" + evaluate(in));
        return lines;
    }

    @Test
    @DisplayName("3 引数の旧い入口（VBA 経路が使う）は、5円取整なし（false）と同じ結果を返す — 既定値を取り違えない")
    void threeArgumentOverloadIsTheVbaPath() {
        int checked = 0;
        for (Input in : inputs()) {
            if (in.fiveYen()) continue;
            CreateSlipRequest.CreateSlipItemRequest req = CreateSlipRequest.CreateSlipItemRequest.builder()
                    .productName("検証品").grossWeight(d(in.gross())).emptyWeight(d(in.empty())).dustRate(d(in.dust()))
                    .weightDeduction(d(in.wd())).unitPrice(d(in.price())).amount(d(in.amount()))
                    .priceTaxMode(in.mode()).build();
            String viaThreeArg;
            try {
                SlipItem it = ReflectionTestUtils.invokeMethod(slipService, "calculateAndBuildItem", 1, req, in.type());
                viaThreeArg = "OK|" + s(it.getDustDeduction()) + "|" + s(it.getNetWeight()) + "|" + s(it.getAmount()) + "|" + it.getPriceTaxMode();
            } catch (RuntimeException e) {
                viaThreeArg = "EX|" + e.getClass().getSimpleName() + "|" + e.getMessage();
            }
            String viaFour = evaluate(in);
            // OK の並び: 0=OK 1=総重 2=皮重 3=ダスト率 4=ダスト引 5=重量引 6=正味 7=単価 8=税区分 9=金額
            String[] c = viaFour.split("\\|");
            String shortFour = viaFour.startsWith("OK|") ? "OK|" + c[4] + "|" + c[6] + "|" + c[9] + "|" + c[8] : viaFour;
            // 比べる列: ダスト引・正味・金額・税区分（OK のとき）／例外の型と文言
            assertThat(viaThreeArg).as("入力 " + in.key()).isEqualTo(shortFour);
            checked++;
        }
        assertThat(checked).as("比べた入力数").isGreaterThan(1000);
    }

    @Test
    @DisplayName("現行の行計算は、記録した基線と逐位一致する（搬出前に取得・搬出後も同じ）")
    void matchesRecordedBaseline() throws IOException {
        List<String> now = currentLines();
        // 母数: 入力が十分な数あり、例外ケースも正常ケースも含まれること（空振りで緑にならない）
        assertThat(now.size()).as("入力の組数").isGreaterThanOrEqualTo(2000);
        assertThat(now.stream().filter(l -> l.contains("|OK|")).count()).as("正常ケース").isGreaterThan(1000);
        assertThat(now.stream().filter(l -> l.contains("|EX|")).count()).as("例外ケース").isGreaterThan(100);
        assertThat(now.stream().filter(l -> l.startsWith(l.split("\\|")[0] + "|PURCHASE,false")).count())
                .as("VBA 経路（5円取整なし）の買い").isGreaterThan(100);

        if (Boolean.getBoolean("slipline.record")) {
            Files.createDirectories(BASELINE.getParent());
            Files.write(BASELINE, now, StandardCharsets.UTF_8);
            System.out.println("slipline baseline recorded: " + now.size() + " lines");
            return;
        }
        assertThat(BASELINE).as("基線が無い。搬出前の現行コードで -Dslipline.record=true を付けて 1 度流すこと").exists();
        List<String> base = Files.readAllLines(BASELINE, StandardCharsets.UTF_8);
        assertThat(now.size()).as("組数").isEqualTo(base.size());
        for (int i = 0; i < base.size(); i++) {
            assertThat(now.get(i)).as("入力 #" + i + " の結果が基線と違う").isEqualTo(base.get(i));
        }
    }
}
