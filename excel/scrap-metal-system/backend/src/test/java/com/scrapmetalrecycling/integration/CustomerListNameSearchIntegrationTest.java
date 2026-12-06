package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 顧客一覧の名前検索: 空白の位置・全半角・ひらカタ・異体字・法人の語が違っても同じ人
 * （取引履歴の裁定 189〔仮番〕と同じ鍵。一覧だけ打ったままの LIKE で、空白 1 つで見つからなかった）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 顧客一覧は、名前の書き方が違っても本人を引ける（実 DB）")
class CustomerListNameSearchIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired CustomerService customerService;
    @Autowired CustomerMapper customerMapper;

    private Customer customer(String name, String kana, String kind) {
        Customer c = new Customer();
        c.setName(name);
        c.setNameKana(kana);
        c.setPlateNo("7801");
        c.setCustomerKind(kind);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    @SuppressWarnings("unchecked")
    private List<Long> search(String name) {
        Map<String, Object> result = customerService.advancedSearchPaged(
                null, name, null, null, null, null, null, null, null, null, 1, 50, null);
        return ((List<CustomerDTO>) result.get("list")).stream().map(CustomerDTO::getId).toList();
    }

    @Test
    @DisplayName("🔴 空白の位置が違っても、語の順が違っても同じ人")
    void spacingDoesNotMatter() {
        Customer spaced = customer("架空 太一郎", null, "INDIVIDUAL");
        Customer joined = customer("仮名次郎丸", null, "INDIVIDUAL");
        assertThat(search("架空 太一郎")).as("陽性対照: 打ったまま").contains(spaced.getId());
        assertThat(search("架空太一郎")).contains(spaced.getId());
        assertThat(search("架空太 一郎")).contains(spaced.getId());
        assertThat(search("架空　太一郎")).as("全角の空白").contains(spaced.getId());
        assertThat(search("太一郎 架空")).as("語の順").contains(spaced.getId());
        assertThat(search("仮名 次郎丸")).contains(joined.getId());
        assertThat(search("架空 次郎丸")).as("陰性対照: 全部の語が当たらない人は出さない")
                .doesNotContain(spaced.getId(), joined.getId());
    }

    @Test
    @DisplayName("🔴 全半角・ひらカタ・異体字・法人の語の違いも同じ人")
    void writingDoesNotMatter() {
        Customer kana = customer("カクウヤマ", null, "INDIVIDUAL");
        Customer old = customer("架空 邊吉", null, "INDIVIDUAL");
        Customer corp = customer("株式会社 架空金属", null, "CORPORATE");
        Customer furigana = customer("読み仮名人", "かくう よみと", "INDIVIDUAL");
        assertThat(search("かくうやま")).contains(kana.getId());
        assertThat(search("ｶｸｳﾔﾏ")).contains(kana.getId());
        assertThat(search("架空 辺吉")).as("異体字").contains(old.getId());
        assertThat(search("（株）架空金属")).as("法人の語").contains(corp.getId());
        assertThat(search("架空金属 株式会社")).contains(corp.getId());
        assertThat(search("株式会社")).as("法人の語だけでも打ったままなら当たる").contains(corp.getId());
        assertThat(search("カクウ ヨミト")).as("ふりがな").contains(furigana.getId());
        assertThat(search("かくうよみと")).as("ふりがな・空白なし").contains(furigana.getId());
    }

    @Test
    @DisplayName("🔴 資料の状態の人数も、一覧と同じ人を数える")
    @SuppressWarnings("unchecked")
    void statusCountsCountTheSamePeople() {
        Customer spaced = customer("架空 人数確", null, "INDIVIDUAL");
        Map<String, Object> result = customerService.advancedSearchPaged(
                null, "架空人数確", null, null, null, null, null, null, null, null, null,
                1, 50, null, null, null, null, null, true);
        assertThat(((List<CustomerDTO>) result.get("list")).stream().map(CustomerDTO::getId).toList())
                .containsExactly(spaced.getId());
        Map<String, Long> phone = ((Map<String, Map<String, Long>>) result.get("statusCounts")).get("phone");
        assertThat(phone.get("has") + phone.get("missing")).isEqualTo(1L);
    }
}
