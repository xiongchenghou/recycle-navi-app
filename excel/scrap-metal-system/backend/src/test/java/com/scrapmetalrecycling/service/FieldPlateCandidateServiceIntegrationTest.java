package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 外場の車番候補（{@link FieldPlateCandidateService}）を Flyway の本物の表で引く。
 * 🔴 返事に客の資料（名前・住所・電話・id）が<b>1 つも混ざらない</b>ことをバイト列で確かめる。
 */
@Testcontainers(disabledWithoutDocker = true)
class FieldPlateCandidateServiceIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    FieldPlateCandidateService service;
    final FieldBusinessCodec codec = new FieldBusinessCodec();

    static final String NAME = "車番候補試験太郎";
    static final String ADDRESS = "群馬県候補市試験町1-2-3";
    static final String PHONE = "090-1111-2222";

    @BeforeAll
    static void migrate() {
        var source = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void clean() {
        jdbc.execute("TRUNCATE slips, customers RESTART IDENTITY CASCADE");
        service = new FieldPlateCandidateService(jdbc);
    }

    long customer(String plateNo, String region, String klass, String kana, String extraSql) {
        Long id = jdbc.queryForObject("INSERT INTO customers(name, address, phone, plate_no, plate_region, plate_class, plate_kana, created_at, updated_at) "
                + "VALUES (?,?,?,?,?,?,?, TIMESTAMP '2026-01-01 09:00', TIMESTAMP '2026-01-01 09:00') RETURNING id",
                Long.class, NAME, ADDRESS, PHONE, plateNo, region, klass, kana);
        if (extraSql != null) jdbc.update("UPDATE customers SET " + extraSql + " WHERE id = ?", id);
        return id;
    }

    long seq = 0;
    void slip(Long customerId, String plateNo, String region, String klass, String kana, String date, String status, boolean test) {
        seq++;
        jdbc.update("INSERT INTO slips(slip_no, slip_type, customer_id, customer_name, plate_no, plate_region, plate_class, plate_kana, "
                + "transaction_date, status, is_test, total_amount) VALUES (?,?,?,?,?,?,?,?, CAST(? AS timestamp), ?, ?, 0)",
                90000 + (int) seq, "PURCHASE", customerId, NAME, plateNo, region, klass, kana, date, status, test);
    }

    @SuppressWarnings("unchecked")
    List<List<String>> plates(String number) {
        var items = (List<Map<String, Object>>) service.candidates(number).get("items");
        var out = new ArrayList<List<String>>();
        for (var i : items) out.add(List.of((String) i.get("number"), (String) i.get("region"), (String) i.get("class"), (String) i.get("kana")));
        return out;
    }

    @Test
    void customerAndSlipPlatesAreMergedNewestFirstAndDeduped() {
        long c = customer("1234", "群馬", "300", "あ", null);
        slip(c, "1234", "群馬", "300", "あ", "2026-10-20 10:00", "PRINTED", false);   // 档案と同じ車牌 → 1 つに畳む
        slip(c, "1234", "高崎", "500", "さ", "2026-10-25 10:00", "PRINTED", false);   // 一番新しい
        slip(null, "1234", "前橋", "800", "", "2026-10-10 10:00", "SAVED", false);    // 客の無い伝票の車牌も出す
        slip(c, "9999", "品川", "100", "い", "2026-10-26 10:00", "PRINTED", false);   // 別の車番は出さない
        assertThat(plates("1234")).containsExactly(
                List.of("1234", "高崎", "500", "さ"),
                List.of("1234", "群馬", "300", "あ"),
                List.of("1234", "前橋", "800", ""));
    }

    @Test
    void voidTestMergedDormantAndAllBlankRowsAreLeftOut() {
        slip(null, "1234", "作廃", "111", "あ", "2026-10-20 10:00", "VOID", false);
        slip(null, "1234", "試験", "222", "あ", "2026-10-20 10:00", "PRINTED", true);
        slip(null, "1234", "", " ", "", "2026-10-21 10:00", "PRINTED", false);
        long kept = customer("1234", "生きて", "333", "う", null);
        long target = customer("5555", "", "", "", null);
        customer("1234", "統合済", "444", "え", "merged_into_customer_id = " + target);
        customer("1234", "休眠", "555", "お", "dormant_at = TIMESTAMP '2026-10-01 00:00'");
        customer("1234", "試験客", "666", "か", "is_test = TRUE");   // テスト開始の码で作った客（PC の PlateSuggestionService と同じく除く）
        assertThat(kept).isPositive();
        assertThat(plates("1234")).containsExactly(List.of("1234", "生きて", "333", "う"));
    }

    @Test
    void storedLeadingZerosStillMatch() {   // 保存済みの車号は 0887 のことがある（plateHistory B13 と同じ扱い）
        long c = customer("0887", "群馬", "300", "あ", null);
        slip(null, "0887", "高崎", "500", "さ", "2026-10-25 10:00", "PRINTED", false);
        slip(null, "887", "前橋", "800", "か", "2026-10-20 10:00", "PRINTED", false);
        slip(null, "8870", "品川", "100", "い", "2026-10-26 10:00", "PRINTED", false);   // 後ろのゼロは別の車番
        slip(null, "87", "大宮", "400", "う", "2026-10-26 10:00", "PRINTED", false);
        assertThat(c).isPositive();
        var expected = List.of(
                List.of("887", "高崎", "500", "さ"),
                List.of("887", "前橋", "800", "か"),
                List.of("887", "群馬", "300", "あ"));
        assertThat(plates("887")).containsExactlyElementsOf(expected);
        assertThat(plates("0887")).extracting(l -> l.subList(1, 4))
                .containsExactlyElementsOf(expected.stream().map(l -> l.subList(1, 4)).toList());
    }

    @Test
    void atMostEightCandidates() {
        for (int i = 0; i < 12; i++) slip(null, "4321", "地" + i, String.valueOf(100 + i), "あ", "2026-10-" + (10 + i) + " 10:00", "PRINTED", false);
        var got = plates("4321");
        assertThat(got).hasSize(8);
        assertThat(got.get(0)).containsExactly("4321", "地11", "111", "あ");   // 最新が先頭
    }

    @Test
    void replyCarriesOnlyPlateFieldsAndNoCustomerData() {
        long c = customer("1234", "群馬", "300", "あ", null);
        slip(c, "1234", "高崎", "500", "さ", "2026-10-25 10:00", "PRINTED", false);
        var reply = service.candidates("1234");
        assertThat(reply.keySet()).containsExactly("wireVersion", "items");
        assertThat(reply.get("wireVersion")).isEqualTo("field-plate-candidates/1");
        @SuppressWarnings("unchecked") var items = (List<Map<String, Object>>) reply.get("items");
        assertThat(items).hasSize(2);   // 母数: 空の返事で「客の資料が無い」と言わない
        for (var i : items) assertThat(i.keySet()).containsExactly("number", "region", "class", "kana");
        String wire = new String(codec.encode(reply, 65536), java.nio.charset.StandardCharsets.UTF_8);
        assertThat(wire).contains("高崎", "群馬");   // 陽性対照: 車牌は載っている
        assertThat(wire).doesNotContain(NAME, ADDRESS, PHONE, "customer", "name", "address", "phone", "\"id\"", Long.toString(c) + ",");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "0", "00", "0000"})
    void blankAndZeroNeverLookUp(String number) {
        slip(null, "0", "徒歩", "000", "あ", "2026-10-25 10:00", "PRINTED", false);
        assertThat(service.candidates(number).get("items")).asList().isEmpty();
        assertThat(service.candidates(null).get("items")).asList().isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"12345", "12a", "-1", " 12", "１２"})
    void malformedNumberIsRejected(String number) {
        assertThatThrownBy(() -> service.candidates(number)).isInstanceOf(FieldProtocolException.class)
                .satisfies(e -> assertThat(((FieldProtocolException) e).status()).isEqualTo(400));
    }

    @Test
    void decodesAsStrictJsonForTheTerminal() throws Exception {
        slip(null, "1234", "高崎", "500", "さ", "2026-10-25 10:00", "PRINTED", false);
        JsonNode n = new ObjectMapper().readTree(codec.encode(service.candidates("1234"), 65536));
        assertThat(Set.copyOf(iter(n.fieldNames()))).isEqualTo(Set.of("wireVersion", "items"));
        assertThat(n.get("items").get(0).get("class").asText()).isEqualTo("500");
    }

    // ── known(): PC の「外場新建」橙標（大王 11-08 卡答・D 稿 QRctRcYn） ──

    @Test
    void knownFindsTheSamePlateInCustomersOrSlipsAndNothingElse() {
        long c = customer("1234", "群馬", "300", "あ", null);
        slip(c, "1234", "高崎", "500", "さ", "2026-10-25 10:00", "PRINTED", false);
        assertThat(service.known("1234", "群馬", "300", "あ")).isTrue();    // 陽性対照: 顧客档案
        assertThat(service.known("1234", " 高崎 ", "500", "さ")).isTrue();   // 陽性対照: 伝票（前後の空白は落とす）
        assertThat(service.known("1234", "高崎", "500", "す")).isFalse();    // かなが違う＝新しい車牌
        assertThat(service.known("1234", "高崎", "", "")).isFalse();         // 一部だけ一致は在ると言わない
        assertThat(service.known("9999", "群馬", "300", "あ")).isFalse();    // 別の車番の車牌は数えない
    }

    @Test
    void knownComparesRegionClassAndKanaEachOnSlipsAndOnCustomers() {
        // 顧客档案だけに在る車牌（この客の伝票は別の車番）
        long c = customer("1234", "群馬", "300", "あ", null);
        slip(c, "5678", "群馬", "300", "あ", "2026-10-25 10:00", "PRINTED", false);
        // 伝票だけに在る車牌（伝票の客の档案は別の車番）
        long other = customer("7777", "前橋", "100", "た", null);
        slip(other, "1234", "高崎", "500", "さ", "2026-10-25 11:00", "PRINTED", false);

        assertThat(service.known("1234", "群馬", "300", "あ")).isTrue();    // 陽性対照: 顧客側
        assertThat(service.known("1234", "高崎", "500", "さ")).isTrue();    // 陽性対照: 伝票側
        // 顧客側: 1 つだけ違えば新しい車牌
        assertThat(service.known("1234", "前橋", "300", "あ")).isFalse();   // 地名だけ違う
        assertThat(service.known("1234", "群馬", "301", "あ")).isFalse();   // 分類番号だけ違う
        assertThat(service.known("1234", "群馬", "300", "い")).isFalse();   // かなだけ違う
        // 伝票側: 1 つだけ違えば新しい車牌
        assertThat(service.known("1234", "太田", "500", "さ")).isFalse();   // 地名だけ違う
        assertThat(service.known("1234", "高崎", "501", "さ")).isFalse();   // 分類番号だけ違う
        assertThat(service.known("1234", "高崎", "500", "し")).isFalse();   // かなだけ違う
    }

    @Test
    void knownUsesTheSameScopeAsCandidates() {
        slip(null, "1234", "作廃", "111", "あ", "2026-10-20 10:00", "VOID", false);
        slip(null, "1234", "試験", "222", "あ", "2026-10-20 10:00", "PRINTED", true);
        long target = customer("5555", "", "", "", null);
        customer("1234", "統合済", "444", "え", "merged_into_customer_id = " + target);
        customer("1234", "休眠", "555", "お", "dormant_at = TIMESTAMP '2026-10-01 00:00'");
        customer("1234", "試験客", "666", "か", "is_test = TRUE");
        customer("1234", "生きて", "333", "う", null);
        assertThat(service.known("1234", "生きて", "333", "う")).isTrue();   // 陽性対照
        assertThat(service.known("1234", "作廃", "111", "あ")).isFalse();
        assertThat(service.known("1234", "試験", "222", "あ")).isFalse();
        assertThat(service.known("1234", "統合済", "444", "え")).isFalse();
        assertThat(service.known("1234", "休眠", "555", "お")).isFalse();
        assertThat(service.known("1234", "試験客", "666", "か")).isFalse();
    }

    @Test
    void knownMatchesLeadingZerosAndHasNoEightLimit() {
        slip(null, "0887", "高崎", "500", "さ", "2026-10-01 10:00", "PRINTED", false);   // 一番古い＝候補の 8 件からは落ちる
        for (int i = 0; i < 12; i++) slip(null, "887", "地" + i, String.valueOf(100 + i), "あ", "2026-10-" + (10 + i) + " 10:00", "PRINTED", false);
        assertThat(plates("887")).extracting(l -> l.get(1)).doesNotContain("高崎");
        assertThat(service.known("887", "高崎", "500", "さ")).isTrue();
        assertThat(service.known("0887", "高崎", "500", "さ")).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "0", "00"})
    void knownTreatsBlankNumberOrBlankPlateAsKnown(String number) {
        assertThat(service.known(number, "群馬", "300", "あ")).isTrue();
        assertThat(service.known(null, "群馬", "300", "あ")).isTrue();
        assertThat(service.known("1234", "", " ", null)).isTrue();   // 3 つとも空は印を付ける物が無い
    }

    @ParameterizedTest
    @ValueSource(strings = {"12345", "12a", "１２"})
    void knownRejectsMalformedNumber(String number) {
        assertThatThrownBy(() -> service.known(number, "群馬", "300", "あ")).isInstanceOf(FieldProtocolException.class);
    }

    static List<String> iter(java.util.Iterator<String> it) { var l = new ArrayList<String>(); it.forEachRemaining(l::add); return l; }
}
