package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.dto.SlipSearchCriteria;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.SlipSearchConditions;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.LocalDateTime;
import java.util.LinkedHashSet;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 取引履歴の名前検索（裁定〔仮番〕・大王 2026-11-04「空格打在哪都是同一个人」）を実 PostgreSQL で確かめる。
 * 本番の控え名は 78% が空白入り、ふりがなは 99.9% がひらがな —— どちらも文字列の比較だけのテストでは見えない。
 * 名前はすべて架空。
 */
@Testcontainers(disabledWithoutDocker = true)
class SlipNameSearchIntegrationTest {

    private static final LocalDateTime AT = LocalDateTime.of(2026, 10, 1, 10, 0);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("slip_name_search").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private int slipNumber;

    private long halfSpace;     // 控え「山田 太郎」
    private long fullSpace;     // 控え「山田　次郎」
    private long kanaCustomer;  // 控え「鈴木 一郎」・ふりがな「すずき いちろう」
    private long corporate;     // 控え「株式会社 田中商店」
    private long yugen;         // 控え「（有）佐藤工業」
    private long variant;       // 控え「渡邉 健」
    private long fullLatin;     // 控え「ＡＢＣ商事」
    private long halfLatin;     // 控え「abc興業」
    private long percent;       // 控え「100%商店」
    private long renamed;       // 控え「旧姓 花子」・今の名前「新姓 花子」
    private long contact;       // 控え「高橋建設」・担当者「中村 真」
    private long mergedAway;    // 控え「統合元」・統合済みの顧客「統合 済子」

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("slip-name-search", new JdbcTransactionFactory(), source));
        configuration.addMapper(SlipMapper.class);
        configuration.addMapper(CustomerMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void fixture() throws Exception {
        session = factory.openSession(false);
        execute("DELETE FROM slips");
        slipNumber = 970_000;

        halfSpace = slip("山田 太郎", null);
        fullSpace = slip("山田　次郎", null);
        long suzuki = insertId("INSERT INTO customers(name,name_kana) VALUES (?,?) RETURNING id", "鈴木 一郎", "すずき いちろう");
        kanaCustomer = slip("鈴木 一郎", suzuki);
        corporate = slip("株式会社 田中商店", null);
        yugen = slip("（有）佐藤工業", null);
        variant = slip("渡邉 健", null);
        fullLatin = slip("ＡＢＣ商事", null);
        halfLatin = slip("abc興業", null);
        percent = slip("100%商店", null);
        long now = insertId("INSERT INTO customers(name) VALUES (?) RETURNING id", "新姓 花子");
        renamed = slip("旧姓 花子", now);
        long company = insertId("INSERT INTO customers(name) VALUES (?) RETURNING id", "高橋建設");
        execute("INSERT INTO customer_contacts(customer_id,name,created_at,updated_at) VALUES (?,?,now(),now())", company, "中村 真");
        contact = slip("高橋建設", company);
        long survivor = insertId("INSERT INTO customers(name) VALUES (?) RETURNING id", "統合先");
        long merged = insertId("INSERT INTO customers(name,merged_into_customer_id) VALUES (?,?) RETURNING id", "統合 済子", survivor);
        mergedAway = slip("統合元", merged);
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"山田太郎", "山田 太郎", "山田　太郎", "山田太 郎", "山 田太郎", "太郎 山田", "郎 山田太"})
    @DisplayName("空白をどこに打っても、語の順が逆でも、同じ人に当たる")
    void spacesAnywhereFindTheSamePerson(String query) {
        assertThat(names(query)).containsExactly(halfSpace);
    }

    @Test
    @DisplayName("語はすべて当たる必要がある（別の人の名を足すと広がらない）・全角空白の控えにも当たる")
    void everyTokenMustMatch() {
        assertThat(names("山田")).containsExactlyInAnyOrder(halfSpace, fullSpace);
        assertThat(names("山田次郎")).containsExactly(fullSpace);
        assertThat(names("太郎 次郎")).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"すずき", "スズキ", "ｽｽﾞｷ", "すずきいちろう", "すずき いちろう", "イチロウ スズキ", "鈴木一郎"})
    @DisplayName("ふりがなはひらがな・カタカナ・半角カタカナのどれでも当たる（本番はひらがなで保存）")
    void kanaInAnyForm(String query) {
        assertThat(names(query)).containsExactly(kanaCustomer);
    }

    @ParameterizedTest
    @ValueSource(strings = {"田中商店", "株式会社田中商店", "株式会社 田中", "(株)田中", "（株）田中", "㈱田中", "田中 (株)"})
    @DisplayName("法人の書き方が違っても当たる")
    void corporateWritings(String query) {
        assertThat(names(query)).containsExactly(corporate);
    }

    @Test
    @DisplayName("有限会社と（有）も同じ・法人の語だけを打っても従来どおり控えに当たる")
    void yugenAndCorporateWordsAlone() {
        assertThat(names("有限会社佐藤")).containsExactly(yugen);
        assertThat(names("佐藤工業")).containsExactly(yugen);
        assertThat(names("株式会社")).containsExactly(corporate);
        assertThat(names("会社")).containsExactly(corporate);
    }

    @ParameterizedTest
    @ValueSource(strings = {"渡辺健", "渡邊 健", "渡邉健"})
    @DisplayName("異体字は同じ人（大王 2026-10-11）")
    void variantKanji(String query) {
        assertThat(names(query)).containsExactly(variant);
    }

    @ParameterizedTest
    @ValueSource(strings = {"abc", "ABC", "ＡＢＣ", "ａｂｃ"})
    @DisplayName("全角半角・大文字小文字を区別しない")
    void widthAndCase(String query) {
        assertThat(names(query)).containsExactlyInAnyOrder(fullLatin, halfLatin);
    }

    @Test
    @DisplayName("% と _ は文字そのもの（全件に当たらない）")
    void wildcardsAreLiteral() {
        assertThat(names("%")).containsExactly(percent);
        assertThat(names("％")).containsExactly(percent);
        assertThat(names("_")).isEmpty();
    }

    @Test
    @DisplayName("今の名前・担当者の名前は空白なしでも届く・統合済みの顧客には届かない")
    void throughTheCustomer() {
        assertThat(names("新姓花子")).containsExactly(renamed);
        assertThat(names("中村真")).containsExactly(contact);
        assertThat(names("統合済子")).as("統合で消した顧客の名前では引かない").doesNotContain(mergedAway);
    }

    @Test
    @DisplayName("0 件の案内: 登録があるかは名前の揃え方と同じ判定・統合済みと空は「無し」")
    void customerKnownUsesTheSameMatching() {
        CustomerMapper customers = session.getMapper(CustomerMapper.class);
        assertThat(SlipSearchConditions.customerKnown("新姓花子", customers)).isTrue();
        assertThat(SlipSearchConditions.customerKnown("新姓 花子", customers)).isTrue();
        assertThat(SlipSearchConditions.customerKnown("中村真", customers)).as("担当者の名前").isTrue();
        assertThat(SlipSearchConditions.customerKnown("存在しない名前", customers)).isFalse();
        assertThat(SlipSearchConditions.customerKnown("統合済子", customers)).isFalse();
        assertThat(SlipSearchConditions.customerKnown("　 ", customers)).as("空白だけは調べない").isFalse();
    }

    @Test
    @DisplayName("🔴 車号は伝票に書かれた番号だけ（裁定 189〔仮番〕）: 同じ客の別の車の伝票は車号では出さず、名前では出す")
    void plateFindsOnlyTheSlipThatCarriesIt() throws Exception {
        long owner = insertId("INSERT INTO customers(name,plate_no) VALUES (?,?) RETURNING id", "車両 持男", "4298");
        execute("INSERT INTO customer_former_identities(customer_id,former_plate_no) VALUES (?,?)", owner, "1111");
        long onPlate = slip("車両 持男", owner);
        long otherCar = slip("車両 持男", owner);
        execute("UPDATE slips SET plate_no=? WHERE id=?", "4298", onPlate);
        execute("UPDATE slips SET plate_no=? WHERE id=?", "7777", otherCar);

        assertThat(plates("4298")).containsExactly(onPlate);
        assertThat(plates("7777")).containsExactly(otherCar);
        assertThat(plates("1111")).as("旧車号の控えは無い").isEmpty();
        assertThat(names("車両持男")).containsExactlyInAnyOrder(onPlate, otherCar);
    }

    private Set<Long> plates(String plate) {
        SlipSearchCriteria c = new SlipSearchCriteria();
        c.setPlateNo(plate);
        c.setDateFrom(AT.minusDays(1));
        c.setDateTo(AT.plusDays(1));
        SlipSearchConditions.BuiltSearch built =
                SlipSearchConditions.build(c, session.getMapper(CustomerMapper.class), session.getMapper(SlipMapper.class));
        Set<Long> out = new LinkedHashSet<>();
        for (Slip s : session.getMapper(SlipMapper.class).selectList(built.wrapper())) out.add(s.getId());
        return out;
    }

    private Set<Long> names(String query) {
        SlipSearchCriteria c = new SlipSearchCriteria();
        c.setCustomerName(query);
        c.setDateFrom(AT.minusDays(1));
        c.setDateTo(AT.plusDays(1));
        SlipSearchConditions.BuiltSearch built =
                SlipSearchConditions.build(c, session.getMapper(CustomerMapper.class), session.getMapper(SlipMapper.class));
        Set<Long> out = new LinkedHashSet<>();
        for (Slip s : session.getMapper(SlipMapper.class).selectList(built.wrapper())) out.add(s.getId());
        return out;
    }

    private long slip(String snapshotName, Long customerId) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,slip_type,status,total_amount)"
                + " VALUES (?,?,?,?,'PURCHASE','PRINTED',1000) RETURNING id", ++slipNumber, AT, customerId, snapshotName);
    }

    private long insertId(String sql, Object... values) throws Exception {
        try (PreparedStatement st = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) st.setObject(i + 1, values[i]);
            try (ResultSet r = st.executeQuery()) {
                r.next();
                session.clearCache();
                return r.getLong(1);
            }
        }
    }

    private void execute(String sql, Object... values) throws Exception {
        try (PreparedStatement st = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) st.setObject(i + 1, values[i]);
            st.executeUpdate();
            session.clearCache();
        }
    }
}
