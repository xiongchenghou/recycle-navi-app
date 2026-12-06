package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.MetalTrendService;
import com.scrapmetalrecycling.util.MetalTrend;
import com.scrapmetalrecycling.util.MetalTrend.Group;
import com.scrapmetalrecycling.util.MetalTrend.Item;
import com.scrapmetalrecycling.util.MetalTrend.Payload;
import com.scrapmetalrecycling.util.MetalTrend.Point;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * お客様に見せる「相場のうごき」頁の口（公開 {@code /public/metal-trend}）。
 * 公開面なので「何を出すか」より<b>「何を出さないか」</b>が本体 ——
 * 応答に載る名前を逐字で固定し、内部の列（id・掛率・売価・操作者・ドル建て・為替）が 1 つでも足されたら落ちる。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("MetalTrendController 客向けの相場頁の口（公開）")
class MetalTrendControllerTest {

    @Mock
    private MetalTrendService service;

    @Mock
    private AuthService authService;

    @Mock
    private AuthTokenEpochService tokenEpochService;

    private static Payload sample() {
        Item priced = new Item("ピカ線", "Bare bright", "光亮铜", "kg", "price",
                new BigDecimal("1700"), null, null, new BigDecimal("-60"), "2026-11-17");
        Item ranged = new Item("雑線", "Mixed wire", "杂线", "kg", "range",
                null, new BigDecimal("300"), new BigDecimal("600"), null, null);
        return new Payload("2026-11-19",
                Map.of("COPPER", List.of(new Point("2026-11-19", new BigDecimal("2020")))),
                List.of(new Group("copper", "COPPER", List.of(priced, ranged))));
    }

    private static List<String> fieldNames(JsonNode node) {
        List<String> names = new ArrayList<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }

    @Test
    @DisplayName("🔴 応答に載る名前はこれだけ（内部の列が 1 つでも増えたら落ちる）")
    void exposesOnlyTheseFields() throws Exception {
        when(service.current()).thenReturn(sample());

        ResponseEntity<Payload> res = new MetalTrendController(service).get();
        // 本番と同じ「null は出さない」設定で JSON にして、名前を逐字で見る
        ObjectMapper om = new ObjectMapper().setSerializationInclusion(JsonInclude.Include.NON_NULL);
        JsonNode json = om.readTree(om.writeValueAsString(res.getBody()));

        assertThat(fieldNames(json)).containsExactlyInAnyOrder("asOf", "metals", "groups");
        assertThat(fieldNames(json.get("metals").get("COPPER").get(0))).containsExactlyInAnyOrder("d", "v");
        JsonNode group = json.get("groups").get(0);
        assertThat(fieldNames(group)).containsExactlyInAnyOrder("id", "metal", "products");
        assertThat(fieldNames(group.get("products").get(0))).containsExactlyInAnyOrder(
                "name", "nameEn", "nameZh", "unit", "mode", "price", "changeDiff", "changeDate");
        assertThat(fieldNames(group.get("products").get(1))).containsExactlyInAnyOrder(
                "name", "nameEn", "nameZh", "unit", "mode", "priceLow", "priceHigh");
    }

    @Test
    @DisplayName("🔴 品目の型そのものに内部の列が無い（足す人はここで「同業者に見られてよいか」を決める）")
    void itemRecordHasNoInternalComponents() {
        List<String> names = new ArrayList<>();
        for (var c : Item.class.getRecordComponents()) {
            names.add(c.getName());
        }

        assertThat(names).containsExactly("name", "nameEn", "nameZh", "unit", "mode",
                "price", "priceLow", "priceHigh", "changeDiff", "changeDate");
    }

    @Test
    @DisplayName("5 分は使い回してよいと応答に書く（中継や端末が覚える）")
    void sendsCacheHeader() {
        when(service.current()).thenReturn(MetalTrend.empty());

        ResponseEntity<Payload> res = new MetalTrendController(service).get();

        assertThat(res.getStatusCode().value()).isEqualTo(200);
        assertThat(res.getHeaders().getCacheControl()).contains("max-age=300").contains("public");
    }

    @Test
    @DisplayName("材料が無い日は空の応答（200）")
    void emptyPayloadIsStillOk() {
        when(service.current()).thenReturn(MetalTrend.empty());

        Payload body = new MetalTrendController(service).get().getBody();

        assertThat(body.asOf()).isNull();
        assertThat(body.groups()).isEmpty();
    }

    // ---- 公開の通路は「この 1 本・完全一致」だけ ----

    private JwtAuthFilter filter() {
        return new JwtAuthFilter(authService, tokenEpochService, true, "vba-key", true, "scanner-key", "yard-key");
    }

    private boolean passes(String method, String path) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest(method, "/api" + path);
        req.setContextPath("/api");
        return filter().preHandle(req, new MockHttpServletResponse(), new Object());
    }

    @Test
    @DisplayName("【陽性対照】/public/metal-trend は JWT なしで通る")
    void publicPathPassesWithoutToken() throws Exception {
        assertThat(passes("GET", "/public/metal-trend")).isTrue();
    }

    @Test
    @DisplayName("🔴 /public の配下でも他のパスは通らない（前方一致にしていない）")
    void siblingsUnderPublicAreNotOpen() throws Exception {
        for (String path : List.of("/public", "/public/", "/public/metal-trend/", "/public/metal-trend/x",
                "/public/products", "/public/metal-trendx", "/public-prices/status")) {
            assertThat(passes("GET", path)).as("JWT なしで通ってはいけない: " + path).isFalse();
        }
    }
}
