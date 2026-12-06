package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.controller.CustomerController;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 顧客管理「資料の状態」4 項（大王 2026-10-22 客户页大改）を、実 HTTP・実 MyBatis 分页・Flyway の PostgreSQL で確かめる。
 * 絞り込み・人数・行の印が同じ式で動くこと、証件は写しの印ではなく画像の有無で見ることを固定する。
 */
@Testcontainers(disabledWithoutDocker = true)
class CustomerDataStatusFilterIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("customer_data_status_test").withUsername("test").withPassword("test");

    /** Flyway の種データと混ざらないよう、合成客は全員この地域に置いて絞る */
    private static final String REGION = "資料状態試験";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static SqlSessionFactory factory;
    private SqlSession session;
    private JdbcTemplate jdbc;
    private MockMvc mvc;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("data-status-test", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void open() {
        session = factory.openSession(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        CustomerService service = new CustomerService(session.getMapper(CustomerMapper.class),
                mock(SlipMapper.class), session.getMapper(CustomerFormerIdentityMapper.class),
                new com.scrapmetalrecycling.mapper.CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
        mvc = MockMvcBuilders.standaloneSetup(new CustomerController(service, mock(CustomerMergeService.class),
                        mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class)))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @Test
    void idImageLooksAtLiveFrontImagesNotTheCopiedMark() throws Exception {
        long front = customer("画像 あり", null, null, null);
        image(front, "FRONT", false);
        long markOnly = customer("印 だけ", null, null, null);   // 上線時の一括の印だけ（画像なし）
        jdbc.update("UPDATE customers SET id_document_copied_at = now() WHERE id = ?", markOnly);
        long testOnly = customer("試験 画像", null, null, null);
        image(testOnly, "FRONT", true);
        long backOnly = customer("裏 だけ", null, null, null);
        image(backOnly, "BACK", false);
        long corp = customer("合成運送株式会社", null, null, "CORPORATE");
        long driverA = contact(corp, "運転 甲", null);
        long driverB = contact(corp, "運転 乙", null);
        image(corp, "FRONT", false, driverA);
        image(corp, "FRONT", false, driverB);

        assertThat(ids(perform(base().param("statusIdImage", "HAS")))).containsExactlyInAnyOrder(front, corp);
        assertThat(ids(perform(base().param("statusIdImage", "MISSING"))))
                .containsExactlyInAnyOrder(markOnly, testOnly, backOnly);
        Map<Long, JsonNode> rows = rows(perform(base()));
        assertThat(rows.get(front).path("dataStatus").path("idImageCount").asInt()).isEqualTo(1);
        assertThat(rows.get(corp).path("dataStatus").path("idImageCount").asInt()).isEqualTo(2);
        assertThat(rows.get(markOnly).path("dataStatus").path("idImageCount").asInt()).isZero();
        assertThat(rows.get(testOnly).path("dataStatus").path("idImageCount").asInt()).isZero();
    }

    @Test
    void nameFollowsRulingA_spaceOrIdNameIsFull_shortIsSurname_longIsUnsure() throws Exception {
        // 大王 2026-10-22 問答卡「口径 A」。DeductionGate.hasFullName（4 文字以上＝全名）とは別の口径
        Map<String, String> expected = new java.util.LinkedHashMap<>();
        expected.put("山田 太郎", "FULL");
        expected.put("山田　太郎", "FULL");
        expected.put("林 一", "FULL");
        expected.put("山田太郎", "UNSURE");
        expected.put("佐々木", "UNSURE");
        expected.put("マリア", "UNSURE");
        expected.put("ABCD", "UNSURE");
        expected.put("田中", "SURNAME_ONLY");
        expected.put(" 田中 ", "SURNAME_ONLY");
        expected.put("田中\t", "SURNAME_ONLY");
        expected.put("高", "SURNAME_ONLY");
        Map<Long, String> byId = new HashMap<>();
        expected.forEach((n, tier) -> byId.put(customer(n, null, null, null), tier));
        // 証明書で読んだ氏名と（空白を除いて）一致すれば、空白の無い主档でも全名
        long byIdName = customer("鈴木一郎", null, null, null);
        image(byIdName, "FRONT", false, null, "鈴木 一郎");
        byId.put(byIdName, "FULL");
        long testDoc = customer("佐藤花子", null, null, null);        // テストの写しは見ない
        image(testDoc, "FRONT", true, null, "佐藤 花子");
        byId.put(testDoc, "UNSURE");
        long backDoc = customer("加藤次郎", null, null, null);        // 裏面は見ない
        image(backDoc, "BACK", false, null, "加藤 次郎");
        byId.put(backDoc, "UNSURE");
        long longer = customer("伊藤", null, null, null);             // 主档が姓だけなら証明書が全名でも姓だけ
        image(longer, "FRONT", false, null, "伊藤 健");
        byId.put(longer, "SURNAME_ONLY");
        long shortCorp = customer("丸A", null, null, "CORPORATE");   // 法人は短くても判定しない
        long soleShort = customer("丸B", null, null, "SOLE_PROPRIETOR");
        byId.put(soleShort, "SURNAME_ONLY");

        Map<String, List<Long>> byChoice = new HashMap<>();
        for (String c : List.of("FULL", "SURNAME_ONLY", "UNSURE")) {
            byChoice.put(c, ids(perform(base().param("statusName", c.toLowerCase(java.util.Locale.ROOT)))));
        }
        byId.forEach((id, tier) -> byChoice.forEach((c, hit) -> assertThat(hit.contains(id))
                .as("客 %d は %s のときだけ出る（選んだのは %s）", id, tier, c).isEqualTo(c.equals(tier))));
        assertThat(byChoice.get("FULL")).contains(shortCorp);

        Map<Long, JsonNode> rows = rows(perform(base()));
        assertThat(rows.get(shortCorp).path("dataStatus").path("name").asText()).isEqualTo("CORPORATE");
        byId.forEach((id, tier) -> assertThat(rows.get(id).path("dataStatus").path("name").asText())
                .as("客 %d の印", id).isEqualTo(tier));
    }

    @Test
    void phoneCountsContactsAndBlankIsMissing_addressMatchesTheOldMissingFilter() throws Exception {
        long master = customer("電話 主档", "横浜市", "0901111", null);
        long viaContact = customer("電話 連絡先", "", null, null);
        contact(viaContact, "本人", "0802222");
        long blank = customer("電話 空白", null, "  ", null);
        contact(blank, "空白の連絡先", " ");
        long none = customer("電話 なし", "　", null, null);

        assertThat(ids(perform(base().param("statusPhone", "HAS")))).containsExactlyInAnyOrder(master, viaContact);
        assertThat(ids(perform(base().param("statusPhone", "MISSING")))).containsExactlyInAnyOrder(blank, none);
        // 住所は既存の「住所未入力」と同じ母集団（全角空白だけの住所は「有」のまま）
        assertThat(ids(perform(base().param("statusAddress", "MISSING"))))
                .containsExactlyInAnyOrderElementsOf(ids(perform(base().param("addressMissing", "true"))))
                .containsExactlyInAnyOrder(viaContact, blank);
        Map<Long, JsonNode> rows = rows(perform(base()));
        assertThat(rows.get(viaContact).path("dataStatus").path("phone").asBoolean()).isTrue();
        assertThat(rows.get(viaContact).path("dataStatus").path("address").asBoolean()).isFalse();
        assertThat(rows.get(none).path("dataStatus").path("phone").asBoolean()).isFalse();
        assertThat(rows.get(none).path("dataStatus").path("address").asBoolean()).isTrue();
    }

    @Test
    void filtersStackAndEachCountIgnoresOnlyItsOwnCondition() throws Exception {
        long imgNoTel = customer("甲 一", "横浜市", null, null);
        image(imgNoTel, "FRONT", false);
        long imgTel = customer("乙 二", "横浜市", "0901", null);
        image(imgTel, "FRONT", false);
        long noImgNoTel = customer("丙", null, null, null);
        long noImgTel = customer("丁", "", "0902", null);

        JsonNode stacked = perform(base().param("statusIdImage", "HAS").param("statusPhone", "MISSING")
                .param("statusCounts", "true"));
        assertThat(ids(stacked)).containsExactly(imgNoTel);
        assertThat(stacked.path("total").asInt()).isEqualTo(1);
        JsonNode counts = stacked.path("statusCounts");
        // 画像の人数は「電話 欠け」だけ掛けて数える（画像の条件は外す）: 甲(有)・丙(欠)
        assertThat(counts.path("idImage").path("has").asInt()).isEqualTo(1);
        assertThat(counts.path("idImage").path("missing").asInt()).isEqualTo(1);
        // 電話の人数は「画像 有」だけ掛けて数える: 乙(有)・甲(欠)
        assertThat(counts.path("phone").path("has").asInt()).isEqualTo(1);
        assertThat(counts.path("phone").path("missing").asInt()).isEqualTo(1);
        // 住所・氏名は両方の条件を掛けたまま＝結果の 1 人（甲）だけで数える
        assertThat(counts.path("address").path("has").asInt()).isEqualTo(1);
        assertThat(counts.path("address").path("missing").asInt()).isZero();
        assertThat(counts.path("name").path("full").asInt()).isEqualTo(1);
        assertThat(counts.path("name").path("surnameOnly").asInt()).isZero();
        assertThat(counts.path("name").path("unsure").asInt()).isZero();

        // 押した人数がそのまま結果の人数になる
        JsonNode all = perform(base().param("statusCounts", "true"));
        for (String key : List.of("idImage", "name", "address", "phone")) {
            assertThat(sum(all.path("statusCounts").path(key))).as(key).isEqualTo(4);
        }
        assertThat(all.path("statusCounts").path("name").path("surnameOnly").asInt()).isEqualTo(2);
        assertThat(perform(base().param("statusPhone", "HAS")).path("total").asInt())
                .isEqualTo(all.path("statusCounts").path("phone").path("has").asInt());
        assertThat(ids(perform(base().param("statusName", "SURNAME_ONLY").param("statusAddress", "MISSING"))))
                .containsExactlyInAnyOrder(noImgNoTel, noImgTel);
        // 人数を頼まなければ載せない（他の画面の検索を重くしない）
        assertThat(perform(base()).has("statusCounts")).isFalse();
    }

    @Test
    void plainListAlsoCarriesTheMarks() throws Exception {
        long id = customer("一覧 印", "横浜市", "0903", null);
        JsonNode page = perform(get("/customers").param("page", "1").param("size", "500"));
        JsonNode row = rows(page).get(id);
        assertThat(row).isNotNull();
        assertThat(row.path("dataStatus").path("name").asText()).isEqualTo("FULL");
        assertThat(row.path("dataStatus").path("phone").asBoolean()).isTrue();

        // 既定一覧（絞り込みなし）も各選択肢の人数を載せる。母集団は一覧と同じ（統合済み・休眠を除く）
        long dormant = customer("休眠 客", null, null, null);
        jdbc.update("UPDATE customers SET dormant_at = now() WHERE id = ?", dormant);
        page = perform(get("/customers").param("page", "1").param("size", "500"));
        JsonNode search = perform(get("/customers/search").param("page", "1").param("size", "1")
                .param("statusCounts", "true"));
        for (String key : List.of("idImage", "name", "address", "phone")) {
            JsonNode c = page.path("statusCounts").path(key);
            assertThat(sum(c)).isEqualTo(page.path("total").asInt());
            assertThat(c).isEqualTo(search.path("statusCounts").path(key));
        }
        assertThat(rows(page)).doesNotContainKey(dormant);
    }

    @ParameterizedTest
    @ValueSource(strings = {"?statusPhone=YES&page=1", "?statusIdImage=HAS", "?statusCounts=true",
            "?statusName=SURNAME_ONLY&page=1&q=山田", "?statusAddress=HAS&page=0",
            "?statusName=HAS&page=1", "?statusIdImage=UNSURE&page=1"})
    void badOrUnpagedStatusParamsAreRejected(String query) throws Exception {
        mvc.perform(get("/customers/search" + query)).andExpect(status().isBadRequest());
    }

    private MockHttpServletRequestBuilder base() {
        return get("/customers/search").param("page", "1").param("size", "50").param("region", REGION);
    }

    private JsonNode perform(MockHttpServletRequestBuilder request) throws Exception {
        session.clearCache();
        return JSON.readTree(mvc.perform(request).andExpect(status().isOk()).andReturn()
                .getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
    }

    private static int sum(JsonNode counts) {
        int total = 0;
        for (JsonNode n : counts) total += n.asInt();
        return total;
    }

    private List<Long> ids(JsonNode response) {
        List<Long> ids = new ArrayList<>();
        response.path("list").forEach(row -> ids.add(row.path("id").asLong()));
        return ids;
    }

    private Map<Long, JsonNode> rows(JsonNode response) {
        Map<Long, JsonNode> map = new HashMap<>();
        response.path("list").forEach(row -> map.put(row.path("id").asLong(), row));
        return map;
    }

    private long customer(String name, String address, String phone, String kind) {
        return jdbc.queryForObject("INSERT INTO customers(name,address,phone,region,customer_kind) "
                + "VALUES(?,?,?,?,?) RETURNING id", Long.class, name, address, phone, REGION, kind);
    }

    private long contact(long customerId, String name, String phone) {
        return jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,phone,created_at,updated_at) "
                + "VALUES(?,?,?,now(),now()) RETURNING id", Long.class, customerId, name, phone);
    }

    private void image(long customerId, String side, boolean test) {
        image(customerId, side, test, null);
    }

    private void image(long customerId, String side, boolean test, Long contactId) {
        image(customerId, side, test, contactId, null);
    }

    private void image(long customerId, String side, boolean test, Long contactId, String idName) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,"
                        + "source,is_test,created_at,id_name) VALUES (?,?,?,'image/png',1,?,?,'UPLOAD',?,?,?)",
                customerId, contactId, side, "0".repeat(64), new byte[]{1}, test, LocalDateTime.now(), idName);
    }
}
