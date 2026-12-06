package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.TimeZone;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 伝票の「取引日」が<b>JVM 既定タイムゾーンに左右されない</b>ことを守る。
 *
 * <h2>何が起きたか（2026-09-16）</h2>
 * <p>{@code SlipService} は取引日を引数なしの {@code LocalDateTime.now()} で焼いていた。
 * これは JVM 既定ゾーンを読むが、既定を JST にしているのは
 * {@code ScrapMetalApplication.main()} の {@code TimeZone.setDefault} <b>だけ</b>。
 * {@code @SpringBootTest} は main() を通らないので、CI（ubuntu = UTC）では
 * <b>UTC 15:00〜24:00 のあいだ取引日が 1 日前にずれた</b>。</p>
 *
 * <p>実害: 現金の締めガードは {@code CashControlService} が {@code atZone(JST)} で
 * 日付を出すのに、伝票側はずれた日付を渡していたため、<b>締め済みの日なのに
 * ガードが発火せず伝票が 1 枚生まれた</b>（{@code CashBusinessOrderHandoverPostgresIntegrationTest}
 * が赤くなり、その副産物として伝票番号の重複まで起きた）。
 * 同じ系の中に時計が 2 つあった、という形の事故。</p>
 *
 * <h2>この護りの効かせ方</h2>
 * <p>JVM 既定ゾーンを<b>わざと JST と日付が食い違う値</b>へ一時的に差し替えて伝票を作り、
 * 焼かれた取引日が JST の「今日」であることを見る。修正（{@code now(JST)}）を外すと
 * 既定ゾーン側の日付が焼かれるので<b>必ず赤くなる</b>。</p>
 *
 * <h2>{@code BusinessTimeZoneTest} との分担（片方を消さないこと）</h2>
 * <ul>
 *   <li>{@code config.BusinessTimeZoneTest} — <b>テスト環境</b>が本番と同じゾーンで
 *       走っているかを見る（pom の surefire 設定が生きているかの見張り）。二の矢の見張り。</li>
 *   <li>この護り — <b>本番コードの振る舞い</b>を見る。既定ゾーンが何であろうと
 *       取引日は業務ゾーンで決まる、という本命のほうを見張る。だから
 *       <b>わざと既定ゾーンをずらして</b>検査する。</li>
 * </ul>
 * <p>前者だけだと「テストでは出ないが main() を通らない入り口では出る」形が残り、
 * 後者だけだと pom の設定が外れたことに気づけない。<b>両方要る。</b></p>
 *
 * <p>⚠️ ずらし先を固定値にしてはいけない。JST−21h（UTC−12）は JST 21:00 以降だと
 * 同じ日付に戻ってしまい、その時間帯だけ<b>前提が崩れて断言が空転する</b>。
 * だから時刻に応じて前日側／翌日側を選び、しかも
 * <b>「本当に日付が違うこと」を先に断言</b>してから本題に入る。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=slip-timezone-test-only-secret-do-not-use",
})
@DisplayName("統合: 伝票の取引日は JVM 既定ゾーンではなく業務ゾーン（JST）で決まる")
class SlipBusinessTimeZoneIntegrationTest {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("slip_business_timezone")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    /**
     * JST の「今日」と<b>必ず違う日付になる</b>ゾーンを返す。
     * JST 21:00 を境に、前日側（UTC−12）と翌日側（UTC+14）を使い分ける。
     */
    private static ZoneId zoneThatDisagreesWithJst() {
        return ZonedDateTime.now(JST).getHour() < 21 ? ZoneOffset.ofHours(-12) : ZoneOffset.ofHours(14);
    }

    @Test
    @DisplayName("JVM 既定ゾーンが JST と食い違っていても、取引日は JST の当日になる")
    void transactionDateFollowsBusinessZoneNotJvmDefault() {
        ZoneId skewed = zoneThatDisagreesWithJst();
        LocalDate businessToday = LocalDate.now(JST);

        // 前提の申告 — ここが崩れると本題の断言は何も守らなくなる（固定値にしない理由）
        assertThat(LocalDate.now(skewed))
                .as("ずらし先 %s は JST の当日 %s と違う日付でなければ、この護りは空転する",
                        skewed, businessToday)
                .isNotEqualTo(businessToday);

        TimeZone original = TimeZone.getDefault();
        SlipDTO created;
        try {
            TimeZone.setDefault(TimeZone.getTimeZone(skewed));
            // 素の now() を使っていれば、ここで焼かれる日付は skewed 側になる
            created = slipService.create(purchaseRequest());
        } finally {
            TimeZone.setDefault(original);
        }

        LocalDateTime persisted = jdbc.queryForObject(
                "SELECT transaction_date FROM slips WHERE id=?", LocalDateTime.class, created.getId());

        assertThat(persisted).as("取引日が DB に入っていない").isNotNull();
        assertThat(persisted.toLocalDate())
                .as("取引日は業務ゾーン（JST）の当日であるべき。JVM 既定（%s）の %s に引きずられている",
                        skewed, LocalDate.now(skewed))
                .isEqualTo(businessToday);
    }

    private CreateSlipRequest purchaseRequest() {
        Customer customer = new Customer();
        customer.setName("時区検証客");
        customer.setPlateNo("9999");
        customerMapper.insert(customer);

        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("鉄くず");
        item.setGrossWeight(new BigDecimal("100.0"));
        item.setUnitPrice(new BigDecimal("40"));

        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(customer.getId());
        req.setCustomerName(customer.getName());
        req.setPlateNo(customer.getPlateNo());
        req.setOperatorName("時区検証操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return req;
    }
}
