package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.CreateSlipRequest.CreateSlipItemRequest;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 整単の税別（2026-10-05）の入口検査。判断は {@link SaleOrderPriceTaxMode#prepare} に一本化されている。 */
@DisplayName("販売の整単税別: 入口の検査と旧混在単の保護")
class SaleOrderPriceTaxModeTest {

    private static CreateSlipItemRequest line(String mode, String price) {
        return CreateSlipItemRequest.builder().productId(7L).productName("雑鉄")
                .grossWeight(new BigDecimal("100")).unitPrice(new BigDecimal(price)).priceTaxMode(mode).build();
    }

    private static CreateSlipRequest request(String header, CreateSlipItemRequest... lines) {
        return CreateSlipRequest.builder().salePriceTaxMode(header).taxRate(BigDecimal.TEN)
                .items(new ArrayList<>(List.of(lines))).build();
    }

    private static SlipItem stored(long id, String mode, String price) {
        return SlipItem.builder().id(id).productId(7L).productName("雑鉄").grossWeight(new BigDecimal("100"))
                .unitPrice(new BigDecimal(price)).priceTaxMode(mode).build();
    }

    private static Slip slip(BigDecimal taxRate, SlipItem... items) {
        return Slip.builder().slipType("SALE").taxRate(taxRate).items(new ArrayList<>(List.of(items))).build();
    }

    private static List<String> modes(CreateSlipRequest r) {
        return r.getItems().stream().map(CreateSlipItemRequest::getPriceTaxMode).toList();
    }

    // ---- 新規 -------------------------------------------------------------------------------

    @Test @DisplayName("仕入には触らない（行の値もそのまま）")
    void purchaseIsUntouched() {
        CreateSlipRequest r = request("INCL", line("EXCL", "10"));
        SaleOrderPriceTaxMode.prepare(r, "PURCHASE", null);
        assertThat(modes(r)).containsExactly("EXCL");
    }

    @Test @DisplayName("ヘッダが INCL なら、行が無指定でも全行 INCL にそろえる")
    void headerSetsEveryLine() {
        CreateSlipRequest r = request("INCL", line(null, "10"), line("", "20"));
        SaleOrderPriceTaxMode.prepare(r, "SALE", null);
        assertThat(modes(r)).containsExactly("INCL", "INCL");
    }

    @Test @DisplayName("ヘッダ無し: 行の明示値が全部同じならそれ、何も無ければ EXCL")
    void headerOptionalForOldClients() {
        CreateSlipRequest incl = request(null, line("INCL", "10"), line(null, "20"));
        SaleOrderPriceTaxMode.prepare(incl, "SALE", null);
        assertThat(modes(incl)).containsExactly("INCL", "INCL");
        CreateSlipRequest none = request(null, line(null, "10"));
        SaleOrderPriceTaxMode.prepare(none, "SALE", null);
        assertThat(modes(none)).containsExactly("EXCL");
    }

    @Test @DisplayName("新しい混在は 400（ヘッダ有無を問わず）。価格は黙って換算しない")
    void newMixedIsRejected() {
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(request(null, line("EXCL", "10"), line("INCL", "20")), "SALE", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessage(SaleOrderPriceTaxMode.MIXED_MESSAGE);
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(request("INCL", line("EXCL", "10")), "SALE", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessage(SaleOrderPriceTaxMode.MIXED_MESSAGE);
    }

    @Test @DisplayName("ヘッダの値が EXCL/INCL 以外なら 400")
    void invalidHeaderIsRejected() {
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(request("TAX_FREE", line(null, "10")), "SALE", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("EXCL または INCL");
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "ヘッダ「{0}」は拒否（既定にも免税にもならない）")
    @org.junit.jupiter.params.provider.ValueSource(strings = {"", " ", "excl", "Incl", "NONE", "TAX_FREE", "EXEMPT"})
    void invalidHeaderVariantsAreRejected(String header) {
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(request(header, line(null, "10")), "SALE", null))
                .isInstanceOf(IllegalArgumentException.class);
    }

    // ---- 更新 -------------------------------------------------------------------------------

    @Test @DisplayName("保存済みが INCL で、ヘッダも行も無指定なら INCL を引き継ぐ（EXCL に戻さない）")
    void updateInheritsStoredMode() {
        CreateSlipRequest r = request(null, line(null, "10"));
        SaleOrderPriceTaxMode.prepare(r, "SALE", slip(BigDecimal.TEN, stored(1, "INCL", "10")));
        assertThat(modes(r)).containsExactly("INCL");
    }

    @Test @DisplayName("ヘッダを送れば保存済みの税別を明示的に替えられる")
    void headerChangesStoredMode() {
        CreateSlipRequest r = request("EXCL", line(null, "10"));
        SaleOrderPriceTaxMode.prepare(r, "SALE", slip(BigDecimal.TEN, stored(1, "INCL", "10")));
        assertThat(modes(r)).containsExactly("EXCL");
    }

    @Test @DisplayName("旧内税（tax_rate NULL）は税区分の外: 全行 EXCL のまま、INCL ヘッダは 400")
    void legacyInternalTaxStaysOutside() {
        Slip old = slip(null, stored(1, "EXCL", "10"));
        CreateSlipRequest plain = request(null, line("INCL", "10"));
        plain.setTaxRate(null);
        SaleOrderPriceTaxMode.prepare(plain, "SALE", old);
        assertThat(modes(plain)).containsExactly("EXCL");
        CreateSlipRequest incl = request("INCL", line(null, "10"));
        incl.setTaxRate(null);
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(incl, "SALE", old))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("旧内税");
    }

    @Test @DisplayName("旧内税（tax_rate NULL）でも、行の税別が不正値なら黙って EXCL に直さず 400")
    void legacyInternalDoesNotEraseAnInvalidRowMode() {
        CreateSlipRequest r = request(null, line("TAX_FREE", "10"));
        r.setTaxRate(null);
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(r, "SALE", slip(null, stored(1, "EXCL", "10"))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    // ---- 旧混在単 ----------------------------------------------------------------------------

    private static Slip legacyMixed() {
        return slip(BigDecimal.TEN, stored(11, "EXCL", "44"), stored(12, "INCL", "550"));
    }

    private static CreateSlipItemRequest same(long itemId, String price, String mode) {
        CreateSlipItemRequest l = line(mode, price);
        l.setItemId(itemId);
        return l;
    }

    @Test @DisplayName("旧混在単: 明細を触らない再保存は、行ごとの原値のまま通る")
    void legacyMixedResaveKeepsStoredModes() {
        CreateSlipRequest r = request(null, same(11, "44", null), same(12, "550", null));
        SaleOrderPriceTaxMode.prepare(r, "SALE", legacyMixed());
        assertThat(modes(r)).containsExactly("EXCL", "INCL");
    }

    @Test @DisplayName("旧混在単: 単価を直す・行を足す・行ごとの値を変える再保存は、ヘッダ無しなら 400")
    void legacyMixedBusinessChangeNeedsExplicitMode() {
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(
                request(null, same(11, "45", null), same(12, "550", null)), "SALE", legacyMixed()))
                .isInstanceOf(IllegalArgumentException.class).hasMessage(SaleOrderPriceTaxMode.MIXED_MESSAGE);
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(
                request(null, same(11, "44", null), same(12, "550", null), line(null, "10")), "SALE", legacyMixed()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(
                request(null, same(11, "44", "INCL"), same(12, "550", "INCL")), "SALE", legacyMixed()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test @DisplayName("旧混在単: 明細はそのままでも税率だけ変える再保存は、ヘッダ無しなら 400（黙って新税率で再計算しない）")
    void legacyMixedRateChangeNeedsExplicitMode() {
        CreateSlipRequest r = request(null, same(11, "44", null), same(12, "550", null));
        r.setTaxRate(new BigDecimal("8"));
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(r, "SALE", legacyMixed()))
                .isInstanceOf(IllegalArgumentException.class).hasMessage(SaleOrderPriceTaxMode.MIXED_MESSAGE);
    }

    @Test @DisplayName("旧混在単: 画面が品目 ID を送らない（自由入力の品名）だけなら「触っていない」と見なす。品名が違えば 400")
    void legacyMixedWithoutProductIdIsStillUnchanged() {
        CreateSlipItemRequest first = same(11, "44", null), second = same(12, "550", null);
        first.setProductId(null);
        second.setProductId(null);
        CreateSlipRequest r = request(null, first, second);
        SaleOrderPriceTaxMode.prepare(r, "SALE", legacyMixed());
        assertThat(modes(r)).containsExactly("EXCL", "INCL");
        CreateSlipItemRequest renamed = same(11, "44", null);
        renamed.setProductId(null);
        renamed.setProductName("別の品名");
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(request(null, renamed, same(12, "550", null)), "SALE", legacyMixed()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test @DisplayName("旧混在単: 品名は同じでも別の品目 ID を送ってきたら（品目の付け替え）、ヘッダ無しなら 400")
    void legacyMixedProductSwapNeedsExplicitMode() {
        CreateSlipItemRequest swapped = same(11, "44", null);
        swapped.setProductId(8L);   // 保存済みは 7。品名「雑鉄」はそのまま
        assertThatThrownBy(() -> SaleOrderPriceTaxMode.prepare(request(null, swapped, same(12, "550", null)), "SALE", legacyMixed()))
                .isInstanceOf(IllegalArgumentException.class).hasMessage(SaleOrderPriceTaxMode.MIXED_MESSAGE);
    }

    @Test @DisplayName("旧混在単: ヘッダを送れば全行をその税別へそろえる（単価は換算せず読み替え）")
    void legacyMixedWithHeaderUnifies() {
        CreateSlipRequest r = request("INCL", same(11, "44", null), same(12, "550", null));
        SaleOrderPriceTaxMode.prepare(r, "SALE", legacyMixed());
        assertThat(modes(r)).containsExactly("INCL", "INCL");
        assertThat(r.getItems().get(0).getUnitPrice()).isEqualByComparingTo("44");
    }

    // ---- 導出 -------------------------------------------------------------------------------

    @Test @DisplayName("storedMode: 全行同値ならそれ、混在・明細未読込・仕入は null、旧内税は EXCL")
    void storedModeDerivation() {
        assertThat(SaleOrderPriceTaxMode.storedMode(slip(BigDecimal.TEN, stored(1, "INCL", "1"), stored(2, "INCL", "2")))).isEqualTo("INCL");
        assertThat(SaleOrderPriceTaxMode.storedMode(legacyMixed())).isNull();
        assertThat(SaleOrderPriceTaxMode.storedMode(slip(BigDecimal.TEN))).isNull();
        assertThat(SaleOrderPriceTaxMode.storedMode(Slip.builder().slipType("PURCHASE").taxRate(BigDecimal.TEN)
                .items(new ArrayList<>(List.of(stored(1, "INCL", "1")))).build())).isNull();
        assertThat(SaleOrderPriceTaxMode.storedMode(slip(null, stored(1, "INCL", "1")))).isEqualTo("EXCL");
        assertThat(SaleOrderPriceTaxMode.isLegacyMixed(legacyMixed())).isTrue();
        assertThat(SaleOrderPriceTaxMode.isLegacyMixed(slip(BigDecimal.TEN, stored(1, "INCL", "1")))).isFalse();
    }
}
