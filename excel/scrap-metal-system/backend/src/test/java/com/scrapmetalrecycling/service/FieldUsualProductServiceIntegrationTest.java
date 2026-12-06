package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 外場「この車のいつもの」（{@link FieldUsualProductService}）を Flyway の本物の表で引く。
 * 並び・数え方（伝票の枚数）・除外（作廃・テスト・販売・停止・品名の食い違い・窓の外）を 1 つずつ固定する。
 */
@Testcontainers(disabledWithoutDocker = true)
class FieldUsualProductServiceIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    FieldUsualProductService service;
    final FieldBusinessCodec codec = new FieldBusinessCodec();
    static final LocalDate TODAY = LocalDate.of(2026, 10, 31);
    static final String NAME = "いつもの試験太郎";

    @BeforeAll
    static void migrate() {
        var source = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void clean() {
        jdbc.execute("TRUNCATE slip_items, slips, customers, products RESTART IDENTITY CASCADE");
        service = new FieldUsualProductService(jdbc);
    }

    long product(String name) {
        return jdbc.queryForObject("INSERT INTO products(name, unit_price, is_active) VALUES (?, 100, TRUE) RETURNING id", Long.class, name);
    }

    long customer(String plateNo, String extraSql) {
        Long id = jdbc.queryForObject("INSERT INTO customers(name, plate_no, created_at, updated_at) "
                + "VALUES (?, ?, TIMESTAMP '2026-01-01 09:00', TIMESTAMP '2026-01-01 09:00') RETURNING id", Long.class, NAME, plateNo);
        if (extraSql != null) jdbc.update("UPDATE customers SET " + extraSql + " WHERE id = ?", id);
        return id;
    }

    int seq = 0;
    /** 伝票 1 枚と、その明細（品目 id の並び。同じ id を 2 回書けば 2 行） */
    long slip(Long customerId, String plateNo, String date, String type, String status, boolean test, long... productIds) {
        seq++;
        long id = jdbc.queryForObject("INSERT INTO slips(slip_no, slip_type, customer_id, customer_name, plate_no, transaction_date, status, is_test, total_amount) "
                + "VALUES (?,?,?,?,?, CAST(? AS timestamp), ?, ?, 0) RETURNING id", Long.class,
                90000 + seq, type, customerId, NAME, plateNo, date, status, test);
        for (long p : productIds) {
            String name = jdbc.queryForObject("SELECT name FROM products WHERE id = ?", String.class, p);
            jdbc.update("INSERT INTO slip_items(slip_id, product_id, product_name) VALUES (?,?,?)", id, p, name);
        }
        return id;
    }

    long buy(String plateNo, String date, long... productIds) { return slip(null, plateNo, date, "PURCHASE", "PRINTED", false, productIds); }

    /** v を付けない聞き方（今の外場）—— 下の旧い試験は全部これで、v=2 を足しても 1 つも変わらないこと */
    List<List<Object>> list(String number, String key) { return list(number, null, key); }

    /** v=2 の聞き方（手套版の 12 格） */
    List<List<Object>> list2(String number, String key) { return list(number, "2", key); }

    @SuppressWarnings("unchecked")
    List<List<Object>> list(String number, String v, String key) {
        var out = new ArrayList<List<Object>>();
        for (var i : (List<Map<String, Object>>) service.usual(number, v, TODAY).get(key)) out.add(List.of(i.get("productId"), i.get("count")));
        return out;
    }

    /** 重さつきの 1 行（皮重・総重量・正味）。正味だけ直接入れた行は総重量 0（CLAUDE.md「重量の集計は net_weight を読む」） */
    void weigh(long slipId, long productId, String empty, String gross, String net) {
        String name = jdbc.queryForObject("SELECT name FROM products WHERE id = ?", String.class, productId);
        jdbc.update("INSERT INTO slip_items(slip_id, product_id, product_name, empty_weight, gross_weight, net_weight) "
                + "VALUES (?,?,?, CAST(? AS numeric), CAST(? AS numeric), CAST(? AS numeric))", slipId, productId, name, empty, gross, net);
    }

    static List<Object> row(long id, int count) { return List.of(Long.toString(id), count); }

    @Test
    void vehicleCountsSlipsInTheLastFiveVisitsMostFirst() {
        long cu = product("銅"), al = product("アルミ"), fe = product("鉄"), old = product("真鍮");
        buy("1234", "2026-09-01 10:00", old);                 // 6 枚目より古い —— 数えない
        buy("1234", "2026-10-01 10:00", fe);
        buy("1234", "2026-10-05 10:00", al, al);              // 同じ伝票の 2 行は 1 枚
        buy("1234", "2026-10-10 10:00", cu, al);
        buy("1234", "2026-10-15 10:00", cu);
        buy("1234", "2026-10-20 10:00", cu, fe);
        buy("9999", "2026-10-30 10:00", old, old);            // 別の車
        assertThat(list("1234", "vehicle")).containsExactly(row(cu, 3), row(fe, 2), row(al, 2));   // 同数は最後に出た新しい順（鉄 10-20 ＞ アルミ 10-10）
    }

    @Test
    void masterPlateBringsTheCustomersSlipsEvenUnderAnotherPlate() {
        long cu = product("銅"), al = product("アルミ");
        long c = customer("1234", null);
        slip(c, "5678", "2026-10-20 10:00", "PURCHASE", "PRINTED", false, cu);   // 主档の車号で引ける
        buy("1234", "2026-10-10 10:00", al);
        long merged = customer("1234", "merged_into_customer_id = " + c);
        slip(merged, "7777", "2026-10-21 10:00", "PURCHASE", "PRINTED", false, product("統合済の品"));
        long dormant = customer("1234", null);
        slip(dormant, "7777", "2026-10-22 10:00", "PURCHASE", "PRINTED", false, product("休眠の品"));
        // 伝票を入れると V150 の trigger が休眠を起こすので、伝票の後で寝かせる
        jdbc.update("UPDATE customers SET dormant_at = TIMESTAMP '2026-10-30 00:00' WHERE id = ?", dormant);
        long tester = customer("1234", "is_test = TRUE");
        slip(tester, "7777", "2026-10-23 10:00", "PURCHASE", "PRINTED", false, product("試験客の品"));
        assertThat(list("1234", "vehicle")).containsExactly(row(cu, 1), row(al, 1));
    }

    @Test
    void voidTestAndSaleSlipsAreNotVisits() {
        long cu = product("銅"), x = product("作廃の品"), y = product("試験の品"), z = product("売りの品");
        buy("1234", "2026-10-01 10:00", cu);
        // 新しい 5 枚がどれも数えない種類 —— 窓を食わずに古い 1 枚が残ること
        for (int i = 0; i < 2; i++) slip(null, "1234", "2026-10-2" + i + " 10:00", "PURCHASE", "VOID", false, x);
        for (int i = 0; i < 2; i++) slip(null, "1234", "2026-10-2" + (2 + i) + " 10:00", "PURCHASE", "PRINTED", true, y);
        slip(null, "1234", "2026-10-25 10:00", "SALE", "PRINTED", false, z);
        assertThat(list("1234", "vehicle")).containsExactly(row(cu, 1));
        assertThat(list("", "shop")).containsExactly(row(cu, 1));
    }

    @Test
    void inactiveUnmasteredAndMismatchedNamesAreNotCounted() {
        long cu = product("銅"), stopped = product("停止の品"), ghost = product("偽 id の先");
        jdbc.update("UPDATE products SET is_active = FALSE WHERE id = ?", stopped);
        long s = buy("1234", "2026-10-20 10:00", cu, stopped);
        jdbc.update("INSERT INTO slip_items(slip_id, product_id, product_name) VALUES (?, NULL, '手打ちの品')", s);
        jdbc.update("INSERT INTO slip_items(slip_id, product_id, product_name) VALUES (?, ?, 'Excel の別の品')", s, ghost);   // VBA の品目コードが偶然 id と重なった行
        jdbc.update("INSERT INTO slip_items(slip_id, product_id, product_name) VALUES (?, ?, '銅(込)')", s, product("銅（込）"));   // 半角括弧の控えは同じ品目
        assertThat(list("1234", "vehicle")).extracting(r -> r.get(0))
                .containsExactlyInAnyOrder(Long.toString(cu), Long.toString(cu + 3));
    }

    @Test
    void garbageNamedProductsAreNeverOffered() {
        // ゴミ代は slip_off_charges で品目ではない（151）—— 万一ゴミという名の商品が主档に在っても外場の上段に出さない（2.0 10-31）
        long cu = product("銅"), garbage = product("ゴミ"), mixed = product("ゴミ（混載）");
        buy("1234", "2026-10-20 10:00", cu, garbage, mixed);
        assertThat(list("1234", "vehicle")).containsExactly(row(cu, 1));
        assertThat(list(null, "shop")).containsExactly(row(cu, 1));
    }

    @Test
    void shopIsTopSixBySlipCount() {
        long[] p = new long[8];
        for (int i = 0; i < 8; i++) p[i] = product("品" + i);
        for (int i = 0; i < 8; i++) for (int n = 0; n <= i; n++) buy(String.valueOf(100 + n), "2026-10-" + (10 + n) + " 10:00", p[i]);
        assertThat(list(null, "shop")).containsExactly(row(p[7], 8), row(p[6], 7), row(p[5], 6), row(p[4], 5), row(p[3], 4), row(p[2], 3));
        assertThat(list(null, "vehicle")).isEmpty();
    }

    @Test
    void shopWindowIsTheLastNinetyDaysIncludingToday() {
        long inside = product("窓の中"), outside = product("窓の外");
        buy("100", "2026-08-02 23:59", outside, outside);   // 窓（08-03〜10-31）の外
        buy("100", "2026-08-03 00:00", inside);            // 窓の初日 0 時は入る
        buy("100", "2026-10-31 18:00", inside);            // 今日も入る
        buy("100", "2026-11-01 00:00", outside, outside);   // 明日（VBA 同期は未来の日付も受ける）は入らない
        assertThat(list(null, "shop")).containsExactly(row(inside, 2));
    }

    @Test
    void futureSlipsAreNotRecentVisits() {
        long cu = product("銅"), future = product("未来の品");
        for (int d = 21; d <= 25; d++) buy("1234", "2026-10-" + d + " 10:00", cu);
        buy("1234", "2026-11-01 00:00", future);   // 明日の日付の伝票が最近 5 枚の 1 枚を押し出さない
        assertThat(list("1234", "vehicle")).containsExactly(row(cu, 5));
    }

    @Test
    void vehicleAtMostSix() {
        long[] p = new long[9];
        for (int i = 0; i < 9; i++) p[i] = product("品" + i);
        buy("1234", "2026-10-20 10:00", p);
        assertThat(list("1234", "vehicle")).hasSize(6);
    }

    @Test
    void storedLeadingZerosStillMatch() {
        long cu = product("銅"), al = product("アルミ");
        buy("0887", "2026-10-20 10:00", cu);
        buy("887", "2026-10-21 10:00", al);
        buy("8870", "2026-10-22 10:00", product("後ろのゼロ"));
        assertThat(list("887", "vehicle")).containsExactly(row(al, 1), row(cu, 1));
        assertThat(list("0887", "vehicle")).isEqualTo(list("887", "vehicle"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "0", "00", "0000"})
    void blankAndZeroNeverLookUpTheVehicle(String number) {
        buy("0", "2026-10-25 10:00", product("徒歩の品"));
        assertThat(list(number, "vehicle")).isEmpty();
        assertThat(list(number, "shop")).hasSize(1);   // 全店のほうは出る
    }

    @ParameterizedTest
    @ValueSource(strings = {"12345", "12a", "-1", " 12", "１２"})
    void malformedNumberIsRejected(String number) {
        assertThatThrownBy(() -> service.usual(number, null, TODAY)).isInstanceOf(FieldProtocolException.class)
                .satisfies(e -> assertThat(((FieldProtocolException) e).status()).isEqualTo(400));
    }

    @Test
    void wireCarriesOnlyIdsAndCounts() throws Exception {
        long c = customer("1234", null);
        long cu = product("銅");
        slip(c, "1234", "2026-10-25 10:00", "PURCHASE", "PRINTED", false, cu);
        var reply = service.usual("1234", null, TODAY);
        assertThat(reply.keySet()).containsExactly("wireVersion", "vehicle", "shop");
        byte[] bytes = codec.encode(reply, 65536);
        JsonNode n = new ObjectMapper().readTree(bytes);
        assertThat(n.get("wireVersion").asText()).isEqualTo("field-usual-products/1");
        JsonNode first = n.get("vehicle").get(0);   // 母数: 空の返事で「余計な物は無い」と言わない
        assertThat(List.of(iter(first.fieldNames()))).containsExactly("productId", "count");
        assertThat(first.get("productId").isTextual()).isTrue();
        assertThat(first.get("count").isInt()).isTrue();
        assertThat(new String(bytes, StandardCharsets.UTF_8)).doesNotContain(NAME, "銅", "customer");
    }

    // ── v=2: 手套版の 12 格（大王 2026-11-10 Q1「本車優先・全店の近 8 週の小秤常用で 12 格まで埋める」） ──
    // 「小秤」の実装口径（2.0 2026-11-10 放行・上線後の数字で調整してよい）: その行の皮重 < 500kg かつ 重さ < 1500kg／近 56 日／伝票の枚数

    @Test
    void v2ShopCountsOnlySmallScaleRows() {
        long ok = product("小秤の品"), tare499 = product("皮重499"), tare500 = product("皮重500"),
                gross1499 = product("総重量1499.9"), gross1500 = product("総重量1500"), net1500 = product("正味だけ1500"), net1499 = product("正味だけ1499.9");
        long s = buy("100", "2026-10-20 10:00");
        weigh(s, ok, "0", "32.5", "32.5");
        weigh(s, tare499, "499.9", "900", "400.1");
        weigh(s, tare500, "500", "900", "400");            // 皮重 500 —— 車ごと大秤に乗った行
        weigh(s, gross1499, "0", "1499.9", "1499.9");
        weigh(s, gross1500, "0", "1500", "1500");          // 1500 —— 大秤の重さ
        weigh(s, net1500, "0", "0", "1500");               // 正味だけ直接入れた行（総重量 0）も重さで外す
        weigh(s, net1499, "0", "0", "1499.9");
        assertThat(list2(null, "shop")).extracting(r -> r.get(0))
                .containsExactlyInAnyOrder(Long.toString(ok), Long.toString(tare499), Long.toString(gross1499), Long.toString(net1499));
        // v を付けなければ今までどおり 7 つとも数えて上位 6（母数: 外した 3 つは「商品として数えられない」のではない）
        assertThat(list(null, "shop")).hasSize(6);
    }

    @Test
    void v2ShopCountsSlipsNotRowsAndOnlyTheSlipsWithASmallRow() {
        long cu = product("銅"), al = product("アルミ");
        long a = buy("100", "2026-10-20 10:00");
        weigh(a, cu, "0", "10", "10");
        weigh(a, cu, "0", "20", "20");                     // 同じ伝票の 2 行は 1 枚
        long b = buy("200", "2026-10-21 10:00");
        weigh(b, cu, "3000", "9000", "6000");              // 大秤の行だけの伝票は枚数に入らない
        weigh(b, al, "0", "5", "5");
        long c = buy("300", "2026-10-22 10:00");
        weigh(c, al, "0", "7", "7");
        assertThat(list2(null, "shop")).containsExactly(row(al, 2), row(cu, 1));
    }

    @Test
    void v2ShopWindowIsTheLastFiftySixDaysIncludingToday() {
        long inside = product("窓の中"), outside = product("窓の外");
        buy("100", "2026-09-05 23:59", outside, outside);   // 窓（09-06〜10-31 の 56 日）の外
        buy("100", "2026-09-06 00:00", inside);            // 窓の初日 0 時は入る
        buy("100", "2026-10-31 18:00", inside);            // 今日も入る
        buy("100", "2026-11-01 00:00", outside, outside);   // 明日は入らない
        assertThat(list2(null, "shop")).containsExactly(row(inside, 2));
        assertThat(list(null, "shop")).containsExactly(row(inside, 2), row(outside, 1));   // v なしは 90 日のまま（09-05 が入る）
    }

    @Test
    void v2ShopAtMostTwentyFourAndVehicleStillSix() {
        long[] p = new long[26];
        for (int i = 0; i < 26; i++) p[i] = product("品" + i);
        buy("1234", "2026-10-20 10:00", p);
        assertThat(list2("1234", "shop")).hasSize(24);
        assertThat(list2("1234", "vehicle")).hasSize(6);
    }

    @Test
    void v2VehicleKeepsThisCarsBigScaleRows() {
        // この車の履歴は秤で絞らない（Q1「本車の前 5 枚で使った品名」）—— 絞るのは全店の補いだけ
        long fe = product("鉄");
        long s = buy("1234", "2026-10-20 10:00");
        weigh(s, fe, "3000", "9000", "6000");
        assertThat(list2("1234", "vehicle")).containsExactly(row(fe, 1));
        assertThat(list2("1234", "shop")).isEmpty();
    }

    @Test
    void v2WireCarriesItsOwnVersionAndTheSameTwoKeys() throws Exception {
        long cu = product("銅");
        buy("1234", "2026-10-25 10:00", cu);
        var reply = service.usual("1234", "2", TODAY);
        assertThat(reply.keySet()).containsExactly("wireVersion", "vehicle", "shop");
        JsonNode n = new ObjectMapper().readTree(codec.encode(reply, 65536));
        assertThat(n.get("wireVersion").asText()).isEqualTo("field-usual-products/2");
        assertThat(List.of(iter(n.get("shop").get(0).fieldNames()))).containsExactly("productId", "count");
        assertThat(service.usual("1234", null, TODAY).get("wireVersion")).isEqualTo("field-usual-products/1");
    }

    @Test
    void twentyFourItemsFitTheReplyBudget() {
        // 返事の上限 65536 バイト（FieldAgentController.reply）に 6＋24 件が 19 桁の id でも入ること
        var items = new ArrayList<Object>();
        for (int i = 0; i < 24; i++) items.add(FieldUsualProductService.item("9223372036854775" + (100 + i), Integer.MAX_VALUE));
        var reply = new java.util.LinkedHashMap<String, Object>();
        reply.put("wireVersion", "field-usual-products/2"); reply.put("vehicle", items.subList(0, 6)); reply.put("shop", items);
        assertThat(codec.encode(reply, 65536).length).isLessThan(4096);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "1", "3", "02", "2 ", "two"})
    void unknownVersionIsRejected(String v) {
        assertThatThrownBy(() -> service.usual("1234", v, TODAY)).isInstanceOf(FieldProtocolException.class)
                .satisfies(e -> assertThat(((FieldProtocolException) e).status()).isEqualTo(400));
    }

    static String[] iter(java.util.Iterator<String> it) { var l = new ArrayList<String>(); it.forEachRemaining(l::add); return l.toArray(String[]::new); }
}
