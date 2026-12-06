package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.CreateSlipRequest.CreateSlipItemRequest;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;

import java.math.BigDecimal;
import java.util.List;
import java.util.Objects;

/**
 * 販売伝票の「整単」税別（大王 2026-10-05: 含税／不含税の二択・行ごとに混ぜない・別税別は別伝票）。
 *
 * <p>DDL は増やさない。整単の値は各行の {@code slip_items.price_tax_mode} に<b>全行同じ値</b>で保存し、
 * 読み出しは行から導く（{@link #storedMode}）。金額・税の式は一字も変えない —— 印刷・税理士 CSV・出荷派生・
 * 快照は既に行ごとの値を読んでいるので、全行同値はその特例にすぎない。</p>
 *
 * <p>ここは<b>入口の検査</b>。新しい混在は受けない。ただし<b>既に混在している旧伝票</b>は、明細を触らない再保存なら
 * 原値のまま通す（原額を勝手に換算しない）。</p>
 */
public final class SaleOrderPriceTaxMode {
    private SaleOrderPriceTaxMode() {}

    public static final String MIXED_MESSAGE =
            "販売伝票は同じ税区分で作成してください。税込と税抜は別の伝票にしてください";

    /**
     * 要求の各行 {@code priceTaxMode} を整単の値へそろえる（要求を書き換える）。違反は IllegalArgumentException（→ 400）。
     *
     * @param previous 更新のときだけ明細つきで渡す。新規は null
     */
    public static void prepare(CreateSlipRequest request, String slipType, Slip previous) {
        if (!SlipTaxCalculator.isSale(slipType)) return;
        List<CreateSlipItemRequest> lines = request.getItems();
        if (lines == null || lines.isEmpty()) return; // 明細必須の検査は既存側の担当

        String header = request.getSalePriceTaxMode();
        if (header != null && !"EXCL".equals(header) && !"INCL".equals(header))
            throw new IllegalArgumentException("salePriceTaxMode は EXCL または INCL で指定してください");

        boolean previousSale = previous != null && SlipTaxCalculator.isSale(previous.getSlipType());

        // V25 以前の旧内税販売（tax_rate IS NULL）: 税区分の概念の外。画面が 10 を補って再計算させない。
        if (previousSale && previous.getTaxRate() == null && request.getTaxRate() == null) {
            if ("INCL".equals(header))
                throw new IllegalArgumentException("旧内税伝票の税区分を変える場合は税率も明示してください");
            lines.forEach(line -> { PriceTaxMode.normalize(line.getPriceTaxMode()); line.setPriceTaxMode("EXCL"); }); // 不正値は直さず 400
            return;
        }

        // 既に混在している旧伝票。ヘッダ無し＝明細を触らない再保存だけ原値で通す。
        if (previousSale && isLegacyMixed(previous) && header == null) {
            if (!sameBusinessInputs(request, previous)) throw new IllegalArgumentException(MIXED_MESSAGE);
            for (int i = 0; i < lines.size(); i++)
                lines.get(i).setPriceTaxMode(PriceTaxMode.normalize(previous.getItems().get(i).getPriceTaxMode()));
            return;
        }

        String selected = header;
        for (CreateSlipItemRequest line : lines) {
            if (line.getPriceTaxMode() == null || line.getPriceTaxMode().isBlank()) continue;
            String mode = PriceTaxMode.normalize(line.getPriceTaxMode());
            if (selected != null && !selected.equals(mode)) throw new IllegalArgumentException(MIXED_MESSAGE);
            selected = mode;
        }
        if (selected == null && previousSale) selected = storedMode(previous);
        if (selected == null) selected = "EXCL";
        String finalMode = selected;
        lines.forEach(line -> line.setPriceTaxMode(finalMode));
    }

    /** 記録済み明細から整単の値を導く。販売以外・明細未読込・混在は null、旧内税は EXCL。 */
    public static String storedMode(Slip slip) {
        if (slip == null || !SlipTaxCalculator.isSale(slip.getSlipType())) return null;
        if (slip.getTaxRate() == null) return "EXCL";
        if (slip.getItems() == null || slip.getItems().isEmpty()) return null; // 明細を読んでいない DTO で「抜」と断言しない
        String mode = null;
        for (SlipItem item : slip.getItems()) {
            String next = PriceTaxMode.normalize(item.getPriceTaxMode());
            if (mode != null && !mode.equals(next)) return null;
            mode = next;
        }
        return mode;
    }

    /** 明細が EXCL と INCL の両方を持つ販売伝票（旧画面の「行ごと抜/込」で作られたもの）。 */
    public static boolean isLegacyMixed(Slip slip) {
        return slip != null && SlipTaxCalculator.isSale(slip.getSlipType()) && slip.getTaxRate() != null
                && slip.getItems() != null && !slip.getItems().isEmpty() && storedMode(slip) == null;
    }

    /** 明細の中身（品目・重量・単価・各税別）が保存済みと同じか。備考・顧客などは見ない。 */
    private static boolean sameBusinessInputs(CreateSlipRequest request, Slip previous) {
        if (request.getTaxRate() != null && request.getTaxRate().compareTo(previous.getTaxRate()) != 0) return false;
        List<SlipItem> stored = previous.getItems();
        if (request.getItems().size() != stored.size()) return false;
        for (int i = 0; i < stored.size(); i++) {
            CreateSlipItemRequest req = request.getItems().get(i);
            SlipItem item = stored.get(i);
            if (req.getItemId() != null && !Objects.equals(req.getItemId(), item.getId())) return false;
            // 品目 ID は画面が送ってきたときだけ比べる（自由入力の品名は ID 無しで来ることがある）。品名は常に比べる。
            if ((req.getProductId() != null && !Objects.equals(req.getProductId(), item.getProductId()))
                    || !Objects.equals(req.getProductName(), item.getProductName())
                    || !same(req.getGrossWeight(), item.getGrossWeight())
                    || !same(req.getEmptyWeight(), item.getEmptyWeight())
                    || !same(req.getDustRate(), item.getDustRate())
                    || !same(req.getWeightDeduction(), item.getWeightDeduction())
                    || !same(req.getUnitPrice(), item.getUnitPrice())) return false;
            // 行ごとの税別を送ってきた場合は、保存済みと同じときだけ「触っていない」と見なす。
            if (req.getPriceTaxMode() != null && !req.getPriceTaxMode().isBlank()
                    && !PriceTaxMode.normalize(req.getPriceTaxMode()).equals(PriceTaxMode.normalize(item.getPriceTaxMode())))
                return false;
        }
        return true;
    }

    private static boolean same(BigDecimal a, BigDecimal b) {
        return (a == null ? BigDecimal.ZERO : a).compareTo(b == null ? BigDecimal.ZERO : b) == 0;
    }
}
