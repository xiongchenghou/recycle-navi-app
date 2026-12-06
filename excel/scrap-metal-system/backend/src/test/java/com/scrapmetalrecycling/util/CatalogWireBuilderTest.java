package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.PublicPriceItemWire;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 自前の producer が組んだ wire v2 が、金様と<b>逐字节で</b>同じになること。
 *
 * <p>「checksum が合う」だけでは足りない。canonical 化を挟むので、キー順も空白も
 * 違っていて checksum は通るのに、送るバイトは金様と別物ということが起こり得る。
 * HMAC は生バイトに掛かるので、そこが違えば官网の検証は落ちる。
 * だから金様を<b>組み直して</b>バイト列を比べる。</p>
 */
@DisplayName("wire v2 producer: 金様を組み直して逐字节で一致する")
class CatalogWireBuilderTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private final CatalogContractBundle bundle = CatalogContractBundle.load();

    /** 金様の本文から 18 項を読み出して、こちらの DTO に載せ替える */
    private List<PublicPriceItemWire> itemsOf(JsonNode root) {
        List<PublicPriceItemWire> out = new ArrayList<>();
        for (JsonNode n : root.path("items")) {
            out.add(new PublicPriceItemWire(
                    n.path("publicItemId").asText(),
                    n.path("slug").asText(),
                    n.path("displayMode").asText(),
                    n.path("priceLow").isNull() ? null : n.path("priceLow").asInt(),
                    n.path("priceHigh").isNull() ? null : n.path("priceHigh").asInt(),
                    n.path("unit").asText(),
                    LocalDate.parse(n.path("effectiveDate").asText()),
                    LocalDate.parse(n.path("validUntil").asText())));
        }
        return out;
    }

    @Nested
    @DisplayName("金様の再構成")
    class GoldenReconstruction {

        @Test
        @DisplayName("publication v2 を組み直すと 4527 バイトが 1 バイトも違わず一致する")
        void rebuildsPublicationByteForByte() throws IOException {
            byte[] golden = bundle.file("fixtures/catalog-publication-v2.json");
            JsonNode g = MAPPER.readTree(golden);

            byte[] built = CatalogWireBuilder.publication(
                    g.path("eventId").asText(),
                    g.path("candidateId").asText(),
                    g.path("publisherEpoch").asLong(),
                    g.path("revision").asLong(),
                    g.path("baseRevision").asLong(),
                    g.path("baseChecksum").asText(),
                    g.path("origin").asText(),
                    g.path("rollbackOfRevision").isNull() ? null : g.path("rollbackOfRevision").asLong(),
                    g.path("mappingVersion").asText(),
                    OffsetDateTime.parse(g.path("effectiveAt").asText()),
                    OffsetDateTime.parse(g.path("publishedAt").asText()),
                    itemsOf(g));

            assertThat(built).as("逐字节で一致").isEqualTo(golden);
            assertThat(built.length).isEqualTo(4527);
        }

        @Test
        @DisplayName("shadow 候補 v2 も 4370 バイトで一致する")
        void rebuildsShadowCandidateByteForByte() throws IOException {
            byte[] golden = bundle.file("fixtures/catalog-shadow-candidate-v2.json");
            JsonNode g = MAPPER.readTree(golden);

            byte[] built = CatalogWireBuilder.shadowCandidate(
                    g.path("eventId").asText(),
                    g.path("candidateId").asText(),
                    g.path("shadowEpoch").asText(),
                    g.path("sourceVersion").asLong(),
                    g.path("mappingVersion").asText(),
                    OffsetDateTime.parse(g.path("generatedAt").asText()),
                    itemsOf(g));

            assertThat(built).isEqualTo(golden);
            assertThat(built.length).isEqualTo(4370);
        }

        @Test
        @DisplayName("state 問い合わせも 97 バイトで一致する")
        void rebuildsStateQueryByteForByte() throws IOException {
            byte[] golden = bundle.file("fixtures/catalog-state-query-v2.json");
            JsonNode g = MAPPER.readTree(golden);
            assertThat(CatalogWireBuilder.stateQuery(g.path("eventId").asText())).isEqualTo(golden);
        }

        @Test
        @DisplayName("組み直した本文の HMAC も金様の署名と一致する（= 実際に送れる）")
        void rebuiltBodySignsToTheGoldenSignature() throws IOException {
            byte[] golden = bundle.file("fixtures/catalog-publication-v2.json");
            JsonNode g = MAPPER.readTree(golden);
            JsonNode v = MAPPER.readTree(bundle.file("fixtures/catalog-publication-v2.vector.json"));
            JsonNode h = v.path("headers");

            byte[] built = CatalogWireBuilder.publication(
                    g.path("eventId").asText(), g.path("candidateId").asText(),
                    g.path("publisherEpoch").asLong(), g.path("revision").asLong(),
                    g.path("baseRevision").asLong(), g.path("baseChecksum").asText(),
                    g.path("origin").asText(), null, g.path("mappingVersion").asText(),
                    OffsetDateTime.parse(g.path("effectiveAt").asText()),
                    OffsetDateTime.parse(g.path("publishedAt").asText()),
                    itemsOf(g));

            assertThat(CatalogSigner.sign(v.path("testSecret").asText(),
                    h.path("x-jinwa-event-id").asText(),
                    Long.parseLong(h.path("x-jinwa-timestamp").asText()),
                    h.path("x-jinwa-key-id").asText(), built))
                    .isEqualTo(h.path("x-jinwa-signature").asText());
        }
    }

    @Nested
    @DisplayName("組み立て時に止める（官网へ送る前に落とす）")
    class ProducerSideRejections {

        private List<PublicPriceItemWire> golden18() throws IOException {
            return itemsOf(MAPPER.readTree(bundle.file("fixtures/catalog-publication-v2.json")));
        }

        private byte[] publish(List<PublicPriceItemWire> items) {
            return CatalogWireBuilder.publication(
                    "22222222-2222-4222-8222-222222222222",
                    "33333333-3333-4333-8333-333333333333",
                    2L, 130L, 128L,
                    "sha256:05fdd3bb7309a7e7cf79479fd660c7840834f2f2c1141cd082ec8fa60278456b",
                    "order_ui", null, "public-map-2030-01-01.1",
                    OffsetDateTime.parse("2030-01-02T08:00:00+09:00"),
                    OffsetDateTime.parse("2030-01-02T08:00:00+09:00"),
                    items);
        }

        @Test
        @DisplayName("17 項でも 19 項でも拒否（部分公開はしない）")
        void exactlyEighteenItems() throws IOException {
            List<PublicPriceItemWire> short17 = new ArrayList<>(golden18());
            short17.remove(0);
            assertThatThrownBy(() -> publish(short17)).hasMessageContaining("18 項");

            List<PublicPriceItemWire> long19 = new ArrayList<>(golden18());
            long19.add(long19.get(0));
            assertThatThrownBy(() -> publish(long19)).hasMessageContaining("18 項");
        }

        @Test
        @DisplayName("生効日が effectiveAt の JST 業務日とずれていたら組み立てない（1 日ずれの検出）")
        void itemDateMustEqualJstBusinessDay() throws IOException {
            List<PublicPriceItemWire> items = new ArrayList<>(golden18());
            PublicPriceItemWire first = items.get(0);
            items.set(0, new PublicPriceItemWire(first.publicItemId(), first.slug(), first.displayMode(),
                    first.priceLow(), first.priceHigh(), first.unit(),
                    first.effectiveDate().minusDays(1), first.validUntil()));

            assertThatThrownBy(() -> publish(items))
                    .hasMessageContaining("日付規則違反")
                    .hasMessageContaining("iron-scrap");
        }

        @Test
        @DisplayName("rollback でないのに rollbackOfRevision を載せたら拒否（逆も同じ）")
        void rollbackShapeIsEnforced() throws IOException {
            List<PublicPriceItemWire> items = golden18();
            OffsetDateTime at = OffsetDateTime.parse("2030-01-02T08:00:00+09:00");
            assertThatThrownBy(() -> CatalogWireBuilder.publication(
                    "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333",
                    2L, 130L, 128L, "sha256:" + "0".repeat(64),
                    "order_ui", 100L, "m.1", at, at, items))
                    .hasMessageContaining("rollback 以外");

            assertThatThrownBy(() -> CatalogWireBuilder.publication(
                    "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333",
                    2L, 130L, 128L, "sha256:" + "0".repeat(64),
                    "rollback", null, "m.1", at, at, items))
                    .hasMessageContaining("rollbackOfRevision が必要");
        }
    }

    @Nested
    @DisplayName("公開項目の値そのもの（DTO の段階で異常を止める）")
    class ItemValueRules {

        private final LocalDate d = LocalDate.of(2030, 1, 2);
        private final LocalDate u = LocalDate.of(2030, 1, 31);

        private PublicPriceItemWire item(String mode, Integer low, Integer high) {
            return new PublicPriceItemWire("8536d12a-7c89-5437-ae20-08d9eb4a9600", "iron-scrap",
                    mode, low, high, "kg", d, u);
        }

        @Test
        @DisplayName("負数と 0 は<b>钳零も丸めもせず</b>拒否する")
        void negativeAndZeroAreRejectedNotClamped() {
            assertThatThrownBy(() -> item("reference", -5, -5)).hasMessageContaining("正の整数");
            assertThatThrownBy(() -> item("reference", 0, 0)).hasMessageContaining("正の整数");
        }

        @Test
        @DisplayName("quote は両価 null。値が入っていたら拒否")
        void quoteMustHaveNullPrices() {
            assertThat(item("quote", null, null).priceLow()).isNull();
            assertThatThrownBy(() -> item("quote", 100, 100)).hasMessageContaining("両価とも null");
        }

        @Test
        @DisplayName("quote 以外で価格が無いのは拒否")
        void nonQuoteNeedsPrices() {
            assertThatThrownBy(() -> item("reference", null, null)).hasMessageContaining("両価とも値が必要");
        }

        @Test
        @DisplayName("reference / highest は両価が同値（range だけが low < high を許す）")
        void referenceAndHighestNeedEqualPrices() {
            assertThatThrownBy(() -> item("reference", 100, 200)).hasMessageContaining("同値");
            assertThatThrownBy(() -> item("highest", 100, 200)).hasMessageContaining("同値");
            assertThat(item("range", 100, 200).priceHigh()).isEqualTo(200);
            assertThatThrownBy(() -> item("range", 200, 100)).hasMessageContaining("priceLow > priceHigh");
        }

        @Test
        @DisplayName("taxIncluded は常に true（設定できる場所が無い）")
        void taxIncludedIsAlwaysTrue() {
            assertThat(item("reference", 49, 49).taxIncluded()).isTrue();
        }

        @Test
        @DisplayName("validUntil が生効日より前なら拒否")
        void validUntilNotBeforeEffectiveDate() {
            assertThatThrownBy(() -> new PublicPriceItemWire(
                    "8536d12a-7c89-5437-ae20-08d9eb4a9600", "iron-scrap", "reference",
                    49, 49, "kg", u, d)).hasMessageContaining("validUntil");
        }
    }
}
