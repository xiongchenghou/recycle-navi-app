package com.scrapmetalrecycling.mapper;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 売り側の消込 {@code payment_allocations} の<b>読み手を全部数え、FEE（振込手数料として締めた行・V210 の kind）を
 * 数えるか数えないかを 1 件ずつ決めておく</b>守衛（裁定 261③）。
 *
 * <p>口径は 2 つ（＋現金外の経費が FEE だけを読む口 1 つ・裁定 275）:</p>
 * <ul>
 *   <li><b>伝票・出荷・売掛の側</b>（「締まったか」「残りはいくらか」）は FEE も足す ——
 *       手数料で締めた組は入金済・錠・催収の母数から外れる。だから SQL に {@code kind} を<b>書かない</b></li>
 *   <li><b>入金・通帳の側</b>（「お金はいくら入ったか・どこへ充てたか」）は FEE を足さない ——
 *       足すと 120,000 円の入金が 121,550 円充てたことになり、未充当が負になる。だから {@code kind = 'PAYMENT'} を<b>書く</b></li>
 * </ul>
 *
 * <p>新しく {@code payment_allocations} を読む SQL を書いたら、ここに無いので赤になる。どちらの側かを決めて表へ 1 行足すこと。
 * 行の中身は 1 行の原文（前後の空白を除く）で突き合わせる —— 句を書き換えたら同じく赤になり、もう一度決め直す。</p>
 */
class PaymentAllocationKindScopeTest {

    private static final Path MAIN = Paths.get("src/main/java/com/scrapmetalrecycling");
    /** purchase_payment_allocations（買い側）は別の表なので数えない */
    private static final Pattern TABLE = Pattern.compile("(?<![a-z_])payment_allocations(?![a-z_])");

    /**
     * FEE（振込手数料として締めた差額）だけを読む口は 2 つ —— 現金外の経費「支払手数料」（裁定 275）。小口現金の帳簿の注記行と
     * 税理士の「振込手数料一覧」が 1 つ目から、請求書の内訳の「手数料」が 2 つ目から読む。経緯の「¥X として締めた」の額は従来どおり監査の new_data が持つ（取消で消えない）。
     */
    enum Side { SHIPMENT, PAYMENT, FEE, NEUTRAL }

    /** 「ファイル名 | 行の原文」→ 側。NEUTRAL は額を足さない読み（有無・行の取得・取消の後始末）で、kind を問わない */
    private static final Map<String, Side> REGISTRY = new LinkedHashMap<>();

    static {
        // 実体の宣言
        reg("PaymentAllocation.java", "@TableName(\"payment_allocations\")", Side.NEUTRAL);
        // 入金の側（お金）: FEE を足さない
        reg("PaymentMapper.java",
                "\"LEFT JOIN payment_allocations pa ON pa.payment_id = p.id AND pa.kind = 'PAYMENT' \" +", Side.PAYMENT);
        reg("PaymentAllocationMapper.java",
                "@Select(\"SELECT COALESCE(SUM(allocated_amount), 0) FROM payment_allocations WHERE payment_id = #{paymentId} AND kind = 'PAYMENT'\")",
                Side.PAYMENT);
        reg("SalesInspectionService.java",
                "+ \"       (SELECT COALESCE(SUM(x.allocated_amount),0) FROM payment_allocations x WHERE x.payment_id = p.id AND x.kind = 'PAYMENT') AS allocated_total \"",
                Side.PAYMENT);
        // 現金外の経費「支払手数料」（裁定 275）: FEE だけを読む
        reg("PaymentAllocationMapper.java",
                "+ \"  FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id AND pa.kind = 'FEE' \"", Side.FEE);
        // 請求書の内訳で「手数料」を分けて見せる（裁定 275）: FEE だけを読む
        reg("PaymentAllocationMapper.java",
                "@Select(\"SELECT COALESCE(SUM(allocated_amount), 0) FROM payment_allocations WHERE shipment_id = #{shipmentId} AND kind = 'FEE'\")",
                Side.FEE);
        // 入金の行を取るだけ（toDTO は FEE を除いて並べる・取消は FEE ごと消す）
        reg("PaymentAllocationMapper.java",
                "@Select(\"SELECT * FROM payment_allocations WHERE payment_id = #{paymentId} ORDER BY created_at\")", Side.NEUTRAL);
        // 出荷・売掛・伝票の側（締まったか）: FEE も足す
        reg("PaymentAllocationMapper.java",
                "@Select(\"SELECT * FROM payment_allocations WHERE shipment_id = #{shipmentId} ORDER BY created_at\")", Side.SHIPMENT);
        reg("PaymentAllocationMapper.java",
                "@Select(\"SELECT COALESCE(SUM(allocated_amount), 0) FROM payment_allocations WHERE shipment_id = #{shipmentId}\")",
                Side.SHIPMENT);
        reg("PaymentAllocationMapper.java",
                "\"  FROM payment_allocations GROUP BY shipment_id\")", Side.SHIPMENT);
        reg("ShipmentMapper.java",
                "\"           FROM payment_allocations GROUP BY shipment_id) pa ON pa.shipment_id = s.id \" +", Side.SHIPMENT);
        reg("SaleStatementDocumentService.java",
                "+ \" (SELECT COALESCE(SUM(pa.allocated_amount),0) FROM payment_allocations pa JOIN shipments sh ON sh.id = pa.shipment_id \"",
                Side.SHIPMENT);
        reg("SalesInspectionService.java",
                "+ \"       (SELECT COALESCE(SUM(pa.allocated_amount),0) FROM payment_allocations pa JOIN shipments sh ON sh.id = pa.shipment_id \"",
                Side.SHIPMENT);
        reg("SalesInspectionService.java",
                "+ \" AND NOT EXISTS (SELECT 1 FROM payment_allocations pa WHERE pa.shipment_id = shipments.id)\",", Side.SHIPMENT);
        // 支払条件を入れた時に期日を引き直す売掛金（REDRAWABLE_SH・第 4 便③）: 手数料で締めた組も「入金あり」として引き直さない
        reg("SalesInspectionService.java",
                "+ \" AND NOT EXISTS (SELECT 1 FROM payment_allocations pa WHERE pa.shipment_id = sh.id) \";", Side.SHIPMENT);
        // 中立: 入金の額（p.amount）で探す・入金の行を引く・取消で触った伝票を集める
        reg("SalesInspectionService.java",
                "+ \"          OR EXISTS (SELECT 1 FROM shipments sh JOIN payment_allocations pa ON pa.shipment_id = sh.id \"",
                Side.NEUTRAL);
        reg("SalesInspectionService.java",
                "+ \"  FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id \"", Side.NEUTRAL);
        reg("SalesInspectionService.java",
                "\"SELECT DISTINCT sh.slip_id FROM payment_allocations pa JOIN shipments sh ON sh.id = pa.shipment_id \"",
                Side.NEUTRAL);
    }

    private static void reg(String file, String line, Side side) {
        REGISTRY.put(file + " | " + line, side);
    }

    private static List<String> readers() throws IOException {
        List<String> found = new ArrayList<>();
        try (Stream<Path> files = Files.walk(MAIN)) {
            for (Path f : files.filter(p -> p.toString().endsWith(".java")).sorted().toList()) {
                for (String raw : Files.readAllLines(f, StandardCharsets.UTF_8)) {
                    String line = raw.trim();
                    if (line.startsWith("*") || line.startsWith("/*") || line.startsWith("//")) continue; // 説明文
                    if (TABLE.matcher(line).find()) found.add(f.getFileName() + " | " + line);
                }
            }
        }
        return found;
    }

    @Test
    void everyReaderOfPaymentAllocationsIsClassified() throws IOException {
        List<String> found = readers();
        // 母数: 探し方が壊れて 0 件で緑にならないこと（2026-11-13 時点で 18 行）
        assertThat(found).as("payment_allocations を読む行が見つからない＝探し方が壊れている").hasSizeGreaterThanOrEqualTo(18);
        assertThat(found)
                .as("新しい読み手は FEE（振込手数料の行）を数えるか決めて REGISTRY へ足す（伝票・出荷・売掛＝数える／入金・通帳＝数えない）")
                .allMatch(REGISTRY::containsKey);
        assertThat(REGISTRY.keySet()).as("表に在って源に無い行（消えた・書き換えた）").allMatch(found::contains);
    }

    @Test
    void transferFeeExpenseExcludesTestSlips() throws NoSuchMethodException {
        // 税理士の売上記録はテスト伝票の出荷を外す。手数料だけ正式資料へ出ないように同じ口径（裁定 275・Codex 査読 #1648）
        String sql = String.join("", PaymentAllocationMapper.class
                .getMethod("findTransferFeesByPaymentDate", java.time.LocalDate.class, java.time.LocalDate.class)
                .getAnnotation(org.apache.ibatis.annotations.Select.class).value());
        assertThat(sql).contains("LEFT JOIN slips s").contains(com.scrapmetalrecycling.util.SlipTestScope.NOT_TEST_S);
    }

    @Test
    void paymentSideExcludesFeeAndShipmentSideCountsIt() {
        REGISTRY.forEach((key, side) -> {
            String sql = key.substring(key.indexOf(" | ") + 3);
            switch (side) {
                case PAYMENT -> assertThat(sql).as("入金の側は FEE を足さない: " + key).contains("kind = 'PAYMENT'");
                case FEE -> assertThat(sql).as("現金外の経費は FEE の行だけを読む: " + key).contains("kind = 'FEE'");
                case SHIPMENT -> assertThat(sql).as("伝票・出荷・売掛の側は FEE も足す（kind で絞らない）: " + key)
                        .doesNotContain("kind");
                case NEUTRAL -> { }
            }
        });
        assertThat(REGISTRY.values()).contains(Side.PAYMENT, Side.SHIPMENT, Side.FEE);
    }
}
