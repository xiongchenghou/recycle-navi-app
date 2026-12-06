package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static com.scrapmetalrecycling.service.ProductFeedWireBuilder.build;
import static com.scrapmetalrecycling.service.ProductFeedWireBuilder.priceFor;
import static com.scrapmetalrecycling.service.ProductFeedWireBuilder.unitFor;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * ProductFeedWireBuilder: Plan B の危険が全部集まる 1 クラスの固定。
 *
 * <p>実測発見 4 件（単位・取整・真偽値・時刻）はどれも「サイレントに意味が反転する」
 * 経路——例外を投げること自体より先に、<b>何をデフォルト値として仮定してはいけないか</b>
 * を確かめるテスト群になっている。官网側の受信パーサ（order-feed-schema.ts、Task 5）は
 * 既に確定済みで厳格にしか読まないので、ここで一致しなければ両者は繋がらない。</p>
 */
@DisplayName("ProductFeedWireBuilder: 单位/取整/布尔/时间 四个危险の固定")
class ProductFeedWireBuilderTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static ProductFeedWireBuilder.ProductRow row(
            long id, String canonicalCode, String nameJa, BigDecimal unitPrice, String unit,
            String category, int sortOrder, Boolean isActive, boolean autoCreated,
            long rowVersion, LocalDateTime updatedAt) {
        return new ProductFeedWireBuilder.ProductRow(
                id, canonicalCode, nameJa, unitPrice, unit, category, sortOrder,
                isActive, autoCreated, rowVersion, updatedAt);
    }

    /** テストの既定値を埋めた 1 行。1 つだけ値を変えたいテストが土台にする */
    private static ProductFeedWireBuilder.ProductRow defaultRow() {
        return row(1L, "prod-00001", "鉄くず", new BigDecimal("49.00"), "kg", "鉄類",
                10, true, false, 3L, LocalDateTime.of(2026, 8, 22, 10, 0, 0));
    }

    private static ProductFeedWireBuilder.ProductRow rowWithActive(Boolean active) {
        return row(1L, "prod-00001", "鉄くず", new BigDecimal("49.00"), "kg", "鉄類",
                10, active, false, 3L, LocalDateTime.of(2026, 8, 22, 10, 0, 0));
    }

    private static List<ProductFeedWireBuilder.PublicItemControl> allPublicItems() {
        return PriceCenterCatalog.items().stream()
                .map(item -> new ProductFeedWireBuilder.PublicItemControl(item.publicItemId(), true))
                .toList();
    }

    private static List<ProductFeedWireBuilder.PublicProductControl> publicProducts() {
        return List.of(new ProductFeedWireBuilder.PublicProductControl(
                "prod-00001", true, 5, "鉄くず（持込）", "鉄スクラップ"));
    }

    @Nested
    @DisplayName("商品级官网公开控制")
    class PublicProducts {
        @Test
        @DisplayName("商品级快照按订单系统指定的公开、排序、显示名和分类输出")
        void writesProductLevelPublicControls() throws Exception {
            JsonNode root = MAPPER.readTree(ProductFeedWireBuilder.buildProductPublicSnapshot(
                    List.of(defaultRow()), publicProducts(), "e1", 100L));
            JsonNode controls = root.path("publicProducts");

            assertThat(root.has("publicItems")).isFalse();
            assertThat(controls).hasSize(1);
            assertThat(controls.get(0).path("sourceProductId").asText()).isEqualTo("prod-00001");
            assertThat(controls.get(0).path("active").isBoolean()).isTrue();
            assertThat(controls.get(0).path("active").asBoolean()).isTrue();
            assertThat(controls.get(0).path("sortOrder").asInt()).isEqualTo(5);
            assertThat(controls.get(0).path("displayNameJa").asText()).isEqualTo("鉄くず（持込）");
            assertThat(controls.get(0).path("category").asText()).isEqualTo("鉄スクラップ");
        }

        @Test
        @DisplayName("商品级控制不能重复、不能指向本快照以外的商品")
        void rejectsDuplicateAndUnknownProductControls() {
            assertThatThrownBy(() -> ProductFeedWireBuilder.buildProductPublicSnapshot(List.of(defaultRow()), List.of(
                    publicProducts().getFirst(), publicProducts().getFirst()), "e", 1L))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> ProductFeedWireBuilder.buildProductPublicSnapshot(List.of(defaultRow()), List.of(
                    new ProductFeedWireBuilder.PublicProductControl(
                            "prod-99999", true, 1, null, null)), "e", 1L))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        // ---- wire v1.1: displayMode / 区間（省键策略） ----

        private ProductFeedWireBuilder.PublicProductControl controlWith(
                String displayMode, Long low, Long high) {
            ProductFeedWireBuilder.PublicProductControl base = publicProducts().getFirst();
            return new ProductFeedWireBuilder.PublicProductControl(base.sourceProductId(),
                    base.active(), base.sortOrder(), base.displayNameJa(), base.category(),
                    displayMode, low, high);
        }

        @Test
        @DisplayName("金样: range 行の displayMode/priceLow/priceHigh の位置と形をバイトで固定")
        void rangeControlGoldenBytes() {
            String built = new String(ProductFeedWireBuilder.buildProductPublicSnapshot(
                    List.of(defaultRow()), List.of(controlWith("range", 400L, 900L)), "e1", 100L),
                    java.nio.charset.StandardCharsets.UTF_8);
            assertThat(built).contains(
                    "\"displayNameJa\":\"鉄くず（持込）\",\"category\":\"鉄スクラップ\","
                            + "\"displayMode\":\"range\",\"priceLow\":400,\"priceHigh\":900}");
        }

        @Test
        @DisplayName("reference は键ごと省く — 旧 5 引数の快照とバイト同値（意図しない漂移の検出器）")
        void referenceModeIsByteIdenticalToTheLegacyShape() {
            byte[] legacy = ProductFeedWireBuilder.buildProductPublicSnapshot(
                    List.of(defaultRow()), publicProducts(), "e1", 100L);
            byte[] explicit = ProductFeedWireBuilder.buildProductPublicSnapshot(
                    List.of(defaultRow()), List.of(controlWith("reference", null, null)), "e1", 100L);
            assertThat(explicit).isEqualTo(legacy);
            assertThat(new String(legacy, java.nio.charset.StandardCharsets.UTF_8))
                    .doesNotContain("displayMode").doesNotContain("priceLow");
        }

        @Test
        @DisplayName("highest / quote は displayMode 键のみ（価格键は出さない）")
        void singleFigureModesCarryOnlyTheModeKey() {
            for (String mode : List.of("highest", "quote")) {
                String built = new String(ProductFeedWireBuilder.buildProductPublicSnapshot(
                        List.of(defaultRow()), List.of(controlWith(mode, null, null)), "e1", 100L),
                        java.nio.charset.StandardCharsets.UTF_8);
                assertThat(built).contains("\"displayMode\":\"" + mode + "\"}")
                        .doesNotContain("priceLow").doesNotContain("priceHigh");
            }
        }

        @Test
        @DisplayName("契約違反は送信前に拒否: range の欠値・逆転・0円、未知モード、非 range の価格键")
        void rejectsContractViolationsBeforeAnyByteLeaves() {
            for (ProductFeedWireBuilder.PublicProductControl bad : List.of(
                    controlWith("range", 400L, null),
                    controlWith("range", null, 900L),
                    controlWith("range", 900L, 400L),
                    controlWith("range", 0L, 900L),
                    controlWith("market", null, null),
                    controlWith("reference", 400L, 900L),
                    controlWith("quote", 400L, null))) {
                assertThatThrownBy(() -> ProductFeedWireBuilder.buildProductPublicSnapshot(
                        List.of(defaultRow()), List.of(bad), "e", 1L))
                        .as(bad.displayMode() + "/" + bad.priceLow() + "/" + bad.priceHigh())
                        .isInstanceOf(IllegalArgumentException.class);
            }
        }
    }

    @Nested
    @DisplayName("官网公开控制: 完整固定 18 项")
    class PublicItems {
        @Test
        @DisplayName("新 overload 严格输出 18 个 unique publicItems boolean")
        void newOverloadWritesCompletePublicItems() throws Exception {
            byte[] built = build(List.of(defaultRow()), allPublicItems(), "e1", 100L);
            JsonNode controls = MAPPER.readTree(built).path("publicItems");

            assertThat(controls).hasSize(18);
            assertThat(controls.get(0).path("publicItemId").asText())
                    .isEqualTo("8536d12a-7c89-5437-ae20-08d9eb4a9600");
            assertThat(controls.get(0).path("active").isBoolean()).isTrue();
            assertThat(controls.get(0).path("active").asBoolean()).isTrue();
            assertThat(controls.get(0).fieldNames()).toIterable()
                    .containsExactlyInAnyOrder("publicItemId", "active");
        }

        @Test
        @DisplayName("欠失、重复、未知 publicItemId 都拒绝，不发送半快照")
        void rejectsIncompleteDuplicateAndUnknownControls() {
            List<ProductFeedWireBuilder.PublicItemControl> complete = allPublicItems();
            assertThatThrownBy(() -> build(List.of(defaultRow()), complete.subList(0, 17), "e", 1L))
                    .isInstanceOf(IllegalArgumentException.class);

            List<ProductFeedWireBuilder.PublicItemControl> duplicate = new ArrayList<>(complete);
            duplicate.set(17, duplicate.get(0));
            assertThatThrownBy(() -> build(List.of(defaultRow()), duplicate, "e", 1L))
                    .isInstanceOf(IllegalArgumentException.class);

            List<ProductFeedWireBuilder.PublicItemControl> unknown = new ArrayList<>(complete);
            unknown.set(17, new ProductFeedWireBuilder.PublicItemControl(
                    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", false));
            assertThatThrownBy(() -> build(List.of(defaultRow()), unknown, "e", 1L))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("旧 overload の wire は 1 byte も変わらない")
        void legacyOverloadRemainsByteStable() {
            String expected = "{\"eventId\":\"e1\",\"generatedAt\":100,\"items\":["
                    + "{\"sourceProductId\":\"prod-00001\",\"nameJa\":\"鉄くず\",\"price\":49,"
                    + "\"unit\":\"kg\",\"category\":\"鉄類\",\"sortOrder\":10,\"active\":true,"
                    + "\"autoCreated\":false,\"rowVersion\":3,"
                    + "\"updatedAt\":\"2026-08-22T10:00:00+09:00\"}]}";
            assertThat(new String(build(List.of(defaultRow()), "e1", 100L), UTF_8))
                    .isEqualTo(expected);
        }
    }

    @Nested
    @DisplayName("単位マッピング（穷尽・未知は既定値を当てず例外）")
    class UnitMapping {

        @Test
        @DisplayName("kg / 本 / 個 / 台 は穷尽の 4 通り")
        void mapsAllFourKnownUnits() {
            assertThat(unitFor("kg", 1L)).isEqualTo("kg");
            assertThat(unitFor("本", 1L)).isEqualTo("item");
            assertThat(unitFor("個", 1L)).isEqualTo("item");
            assertThat(unitFor("台", 1L)).isEqualTo("item");
        }

        @Test
        @DisplayName("未知の単位は商品を名指しして例外——デフォルトを当てない")
        void unknownUnitThrowsNamingProductAndUnit() {
            assertThatThrownBy(() -> unitFor("箱", 42L))
                    .isInstanceOf(ProductFeedWireBuilder.UnknownUnitException.class)
                    .hasMessageContaining("箱")
                    .hasMessageContaining("42");
        }

        @Test
        @DisplayName("例外は unit と productId を構造化して持つ（ログに拾えるように）")
        void exceptionCarriesStructuredFields() {
            ProductFeedWireBuilder.UnknownUnitException ex = assertThrows(
                    ProductFeedWireBuilder.UnknownUnitException.class, () -> unitFor("箱", 42L));
            assertThat(ex.unit()).isEqualTo("箱");
            assertThat(ex.productId()).isEqualTo(42L);
        }

        @Test
        @DisplayName("build() 経由でも実際の行 id が例外に載る（テスト用のダミー id ではない）")
        void buildPropagatesRealProductId() {
            ProductFeedWireBuilder.ProductRow bad = row(777L, "prod-00777", "謎の品目",
                    new BigDecimal("10.00"), "箱", "その他", 1, true, false, 1L,
                    LocalDateTime.of(2026, 8, 22, 9, 0, 0));

            ProductFeedWireBuilder.UnknownUnitException ex = assertThrows(
                    ProductFeedWireBuilder.UnknownUnitException.class,
                    () -> build(List.of(bad), "e1", 100L));
            assertThat(ex.productId()).isEqualTo(777L);
            assertThat(ex.unit()).isEqualTo("箱");
        }
    }

    @Nested
    @DisplayName("取整（D9）: 整数円へ HALF_UP。負数は钳零せず例外")
    class Rounding {

        @Test
        @DisplayName("49円 +3% = 50.47 は 50 円になる（切り捨てでも 51 でもない）")
        void roundsHalfUpToWholeYen() {
            assertThat(priceFor(new BigDecimal("50.47"))).isEqualTo(50L);
        }

        @Test
        @DisplayName("50.50 は HALF_UP で 51")
        void roundsUpAtExactHalf() {
            assertThat(priceFor(new BigDecimal("50.50"))).isEqualTo(51L);
        }

        @Test
        @DisplayName("50.00 はそのまま 50")
        void wholeYenIsUnchanged() {
            assertThat(priceFor(new BigDecimal("50.00"))).isEqualTo(50L);
        }

        @Test
        @DisplayName("負の単価は钳零せず例外にする（運賃・ダスト控除由来。SlipService は許容している）")
        void negativePriceThrowsRatherThanClamping() {
            assertThatThrownBy(() -> priceFor(new BigDecimal("-1.00")))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("0 円はそのまま通る（CHECK price >= 0 の境界）")
        void zeroPriceIsAllowed() {
            assertThat(priceFor(new BigDecimal("0.00"))).isEqualTo(0L);
        }
    }

    @Nested
    @DisplayName("真偽値: 本物の JSON リテラル。文字列にしない")
    class Booleans {

        @Test
        @DisplayName("active:false は真偽値リテラルで出る。文字列 \"false\" ではない")
        void activeIsRealBooleanLiteral() throws Exception {
            String json = new String(build(List.of(rowWithActive(false)), "e1", 100L), UTF_8);
            assertThat(json).contains("\"active\":false");
            assertThat(json).doesNotContain("\"active\":\"false\"");

            JsonNode root = MAPPER.readTree(json);
            assertThat(root.path("items").get(0).path("active").isBoolean()).isTrue();
        }

        @Test
        @DisplayName("is_active が NULL でも崩れず false 扱い（COALESCE 意味論）")
        void nullIsActiveCoalescesToFalse() {
            String json = new String(build(List.of(rowWithActive(null)), "e1", 100L), UTF_8);
            assertThat(json).contains("\"active\":false");
            assertThat(json).doesNotContain("\"active\":\"false\"");
        }

        @Test
        @DisplayName("active:true も本物の真偽値リテラル")
        void trueIsAlsoRealLiteral() {
            String json = new String(build(List.of(rowWithActive(true)), "e1", 100L), UTF_8);
            assertThat(json).contains("\"active\":true");
        }

        @Test
        @DisplayName("autoCreated も同じ扱い（str() で文字列化しない）")
        void autoCreatedIsRealBooleanLiteralToo() {
            ProductFeedWireBuilder.ProductRow r = defaultRow();
            ProductFeedWireBuilder.ProductRow withAutoCreated = row(
                    r.id(), r.canonicalCode(), r.nameJa(), r.unitPrice(), r.unit(), r.category(),
                    r.sortOrder(), r.isActive(), true, r.rowVersion(), r.updatedAt());

            String json = new String(build(List.of(withAutoCreated), "e1", 100L), UTF_8);
            assertThat(json).contains("\"autoCreated\":true");
            assertThat(json).doesNotContain("\"autoCreated\":\"true\"");
        }
    }

    @Nested
    @DisplayName("category: NULL・空文字列・空白のみは「未分類」へ既定化（COALESCE 意味論。未知の単位とは違い組み立ては止めない）")
    class Category {

        @Test
        @DisplayName("category が NULL でも例外にならず「未分類」で埋まる")
        void nullCategoryCoalescesToPlaceholder() throws Exception {
            ProductFeedWireBuilder.ProductRow r = defaultRow();
            ProductFeedWireBuilder.ProductRow withNullCategory = row(
                    r.id(), r.canonicalCode(), r.nameJa(), r.unitPrice(), r.unit(), null,
                    r.sortOrder(), r.isActive(), r.autoCreated(), r.rowVersion(), r.updatedAt());

            byte[] built = build(List.of(withNullCategory), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);
            assertThat(item.path("category").asText()).isEqualTo("未分類");
        }

        @Test
        @DisplayName("category が空文字列でも例外にならず「未分類」で埋まる（REST 経路に検証が無く到達し得る）")
        void emptyStringCategoryCoalescesToPlaceholder() throws Exception {
            ProductFeedWireBuilder.ProductRow r = defaultRow();
            ProductFeedWireBuilder.ProductRow withEmptyCategory = row(
                    r.id(), r.canonicalCode(), r.nameJa(), r.unitPrice(), r.unit(), "",
                    r.sortOrder(), r.isActive(), r.autoCreated(), r.rowVersion(), r.updatedAt());

            byte[] built = build(List.of(withEmptyCategory), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);
            assertThat(item.path("category").asText()).isEqualTo("未分類");
        }

        @Test
        @DisplayName("category が空白のみでも例外にならず「未分類」で埋まる（REST 経路は trim しないので同じく到達し得る）")
        void whitespaceOnlyCategoryCoalescesToPlaceholder() throws Exception {
            ProductFeedWireBuilder.ProductRow r = defaultRow();
            ProductFeedWireBuilder.ProductRow withBlankCategory = row(
                    r.id(), r.canonicalCode(), r.nameJa(), r.unitPrice(), r.unit(), "   ",
                    r.sortOrder(), r.isActive(), r.autoCreated(), r.rowVersion(), r.updatedAt());

            byte[] built = build(List.of(withBlankCategory), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);
            assertThat(item.path("category").asText()).isEqualTo("未分類");
        }

        @Test
        @DisplayName("通常の category はそのまま素通しする（回帰: 既定化で通常経路を壊していない）")
        void nonNullCategoryPassesThroughUnchanged() throws Exception {
            ProductFeedWireBuilder.ProductRow r = defaultRow();

            byte[] built = build(List.of(r), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);
            assertThat(item.path("category").asText()).isEqualTo(r.category());
            assertThat(item.path("category").asText()).isEqualTo("鉄類");
        }
    }

    @Nested
    @DisplayName("時刻: 明示オフセット付き。裸の LocalDateTime にしない")
    class Timestamps {

        @Test
        @DisplayName("updatedAt は +09:00 付きの ISO-8601 で出る")
        void updatedAtHasExplicitJstOffset() {
            String json = new String(build(List.of(defaultRow()), "e1", 100L), UTF_8);
            assertThat(json).containsPattern("\"updatedAt\":\"[0-9-]{10}T[0-9:]{8}\\+09:00\"");
        }

        @Test
        @DisplayName("秒より細かい精度が LocalDateTime に乗っていても壊れない（切り捨てて 8 桁 HH:mm:ss）")
        void subSecondPrecisionDoesNotBreakThePattern() {
            ProductFeedWireBuilder.ProductRow r = row(1L, "prod-00001", "鉄くず",
                    new BigDecimal("49.00"), "kg", "鉄類", 10, true, false, 3L,
                    LocalDateTime.of(2026, 8, 22, 10, 0, 0, 123_456_789));

            String json = new String(build(List.of(r), "e1", 100L), UTF_8);
            assertThat(json).containsPattern("\"updatedAt\":\"[0-9-]{10}T[0-9:]{8}\\+09:00\"");
        }
    }

    @Nested
    @DisplayName("金様: 1 行の完全なバイト列をリテラルで固定する")
    class GoldenByteLiteral {

        @Test
        @DisplayName("1 行だけの feed は、この正確な JSON バイト列と一致する")
        void singleRowMatchesExactLiteral() {
            byte[] built = build(List.of(defaultRow()), "e1", 100L);

            String expected = "{\"eventId\":\"e1\",\"generatedAt\":100,\"items\":["
                    + "{\"sourceProductId\":\"prod-00001\",\"nameJa\":\"鉄くず\",\"price\":49,"
                    + "\"unit\":\"kg\",\"category\":\"鉄類\",\"sortOrder\":10,\"active\":true,"
                    + "\"autoCreated\":false,\"rowVersion\":3,"
                    + "\"updatedAt\":\"2026-08-22T10:00:00+09:00\"}]}";

            assertThat(new String(built, UTF_8)).isEqualTo(expected);
        }

        @Test
        @DisplayName("行が無ければ items は空配列で、封筒だけが残る")
        void noRowsMatchesExactLiteral() {
            byte[] built = build(List.of(), "e1", 100L);
            assertThat(new String(built, UTF_8)).isEqualTo("{\"eventId\":\"e1\",\"generatedAt\":100,\"items\":[]}");
        }
    }

    @Nested
    @DisplayName("バイト確定性（HMAC 署名の前提）")
    class ByteDeterminism {

        @Test
        @DisplayName("同じ入力を 2 回渡すと 1 バイトも違わず一致する")
        void sameInputProducesIdenticalBytes() {
            List<ProductFeedWireBuilder.ProductRow> rows = List.of(defaultRow(),
                    row(2L, "prod-00002", "銅くず", new BigDecimal("1234.56"), "個", "非鉄",
                            20, false, true, 9L, LocalDateTime.of(2026, 8, 22, 23, 59, 59)));

            assertThat(build(rows, "e1", 100L)).isEqualTo(build(rows, "e1", 100L));
        }

        @Test
        @DisplayName("行の順序は並べ替えない。順序が違えばバイトも違う")
        void rowOrderIsPreservedNotSorted() {
            ProductFeedWireBuilder.ProductRow a = defaultRow();
            ProductFeedWireBuilder.ProductRow b = row(2L, "prod-00002", "銅くず",
                    new BigDecimal("10.00"), "kg", "非鉄", 20, true, false, 1L,
                    LocalDateTime.of(2026, 8, 22, 12, 0, 0));

            byte[] ab = build(List.of(a, b), "e1", 100L);
            byte[] ba = build(List.of(b, a), "e1", 100L);
            assertThat(ab).isNotEqualTo(ba);
        }

        @Test
        @DisplayName("空の items でも組み立ては拒否せず、消費端側の empty_order_feed 判定に委ねる")
        void emptyRowsProducesEmptyItemsArray() throws Exception {
            byte[] built = build(List.of(), "e1", 100L);
            JsonNode root = MAPPER.readTree(built);
            assertThat(root.path("items").isArray()).isTrue();
            assertThat(root.path("items")).isEmpty();
        }
    }

    @Nested
    @DisplayName("封筒の形（消费端 hard contract と逐フィールド一致）")
    class EnvelopeShape {

        @Test
        @DisplayName("eventId / generatedAt / items の 3 フィールドだけ")
        void envelopeHasExactlyContractFields() throws Exception {
            byte[] built = build(List.of(defaultRow()), "evt-1", 1755840000L);
            JsonNode root = MAPPER.readTree(built);

            assertThat(root.path("eventId").asText()).isEqualTo("evt-1");
            assertThat(root.path("generatedAt").isIntegralNumber()).isTrue();
            assertThat(root.path("generatedAt").asLong()).isEqualTo(1755840000L);
            assertThat(root.path("items").isArray()).isTrue();

            List<String> names = new ArrayList<>();
            root.fieldNames().forEachRemaining(names::add);
            assertThat(names).containsExactlyInAnyOrder("eventId", "generatedAt", "items");
        }

        @Test
        @DisplayName("行は canonicalCode を sourceProductId として送る。id でも name でもない")
        void sourceProductIdIsCanonicalCodeNotIdOrName() throws Exception {
            byte[] built = build(List.of(defaultRow()), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);

            assertThat(item.path("sourceProductId").asText()).isEqualTo("prod-00001");
            assertThat(item.path("sourceProductId").asText()).isNotEqualTo("1");
            assertThat(item.path("sourceProductId").asText()).isNotEqualTo("鉄くず");
        }

        @Test
        @DisplayName("price は整数（小数点を含まない JSON number）")
        void priceIsIntegerNotDecimal() throws Exception {
            byte[] built = build(List.of(defaultRow()), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);
            assertThat(item.path("price").isIntegralNumber()).isTrue();
        }

        @Test
        @DisplayName("各行は契約が定めた 10 フィールドだけを持つ（多すぎず少なすぎず）")
        void itemHasExactlyContractFields() throws Exception {
            byte[] built = build(List.of(defaultRow()), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);

            List<String> names = new ArrayList<>();
            item.fieldNames().forEachRemaining(names::add);
            assertThat(names).containsExactlyInAnyOrder(
                    "sourceProductId", "nameJa", "price", "unit", "category",
                    "sortOrder", "active", "autoCreated", "rowVersion", "updatedAt");
        }

        @Test
        @DisplayName("sortOrder は負数も通す（may be negative）")
        void sortOrderMayBeNegative() throws Exception {
            ProductFeedWireBuilder.ProductRow r = row(1L, "prod-00001", "鉄くず",
                    new BigDecimal("49.00"), "kg", "鉄類", -5, true, false, 3L,
                    LocalDateTime.of(2026, 8, 22, 10, 0, 0));

            byte[] built = build(List.of(r), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);
            assertThat(item.path("sortOrder").asInt()).isEqualTo(-5);
        }
    }

    @Nested
    @DisplayName("文字列エスケープ（手組み JSON の基本正当性）")
    class StringEscaping {

        @Test
        @DisplayName("品名にクォートやバックスラッシュが入っても正当な JSON のまま復元できる")
        void escapesQuotesAndBackslashes() throws Exception {
            ProductFeedWireBuilder.ProductRow r = defaultRow();
            ProductFeedWireBuilder.ProductRow weird = row(
                    r.id(), r.canonicalCode(), "\"特価\"品\\A", r.unitPrice(), r.unit(),
                    r.category(), r.sortOrder(), r.isActive(), r.autoCreated(),
                    r.rowVersion(), r.updatedAt());

            byte[] built = build(List.of(weird), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);
            assertThat(item.path("nameJa").asText()).isEqualTo("\"特価\"品\\A");
        }

        @Test
        @DisplayName("改行を含む category も正当な JSON のまま復元できる")
        void escapesNewlines() throws Exception {
            ProductFeedWireBuilder.ProductRow r = defaultRow();
            ProductFeedWireBuilder.ProductRow weird = row(
                    r.id(), r.canonicalCode(), r.nameJa(), r.unitPrice(), r.unit(),
                    "行A\n行B", r.sortOrder(), r.isActive(), r.autoCreated(),
                    r.rowVersion(), r.updatedAt());

            byte[] built = build(List.of(weird), "e1", 100L);
            JsonNode item = MAPPER.readTree(built).path("items").get(0);
            assertThat(item.path("category").asText()).isEqualTo("行A\n行B");
        }
    }
}
