package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.ExpenseAccountDTO.QuickCreateResult;
import com.scrapmetalrecycling.service.ExpenseAccountService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 小口現金の「その場で科目を足す」を<b>実 PostgreSQL</b>で確かめる（V6）。
 * 単体テストは mapper を差し替えているので、排他ロックの SQL・一意制約・実際の採番・HTTP の権限はここでしか見えない。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=expense-account-quick-create-test-only-secret",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
class ExpenseAccountQuickCreatePostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("expense_account_quick").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired ExpenseAccountService service;
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;

    private int accountCount() {
        return jdbc.queryForObject("SELECT count(*) FROM expense_accounts", Integer.class);
    }

    @Test
    void createsUnderTheChosenCategoryWithAutomaticCodeAndAlias() {
        QuickCreateResult r = service.quickCreate("実庫の清掃用品", "車両・交通", "検査");

        assertThat(r.isCreated()).isTrue();
        assertThat(r.getAccount().getCode()).matches("V\\d{2}");
        var row = jdbc.queryForMap("SELECT major_category,is_active,is_fallback,sort_order FROM expense_accounts WHERE id=?",
                r.getAccount().getId());
        assertThat(row).containsEntry("major_category", "車両・交通").containsEntry("is_active", true)
                .containsEntry("is_fallback", false);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM expense_account_aliases WHERE account_id=? AND source='QUICK'",
                Integer.class, r.getAccount().getId())).isEqualTo(1);
        assertThat(service.listOptions()).extracting(o -> o.getName()).contains("実庫の清掃用品");
    }

    @Test
    void sameNameAndOldSpellingReuseTheExistingAccountWithoutAnyInsert() {
        int before = accountCount();
        QuickCreateResult seeded = service.quickCreate("ガソリン", "その他", "検査");   // 既存「ガソリン代」
        assertThat(seeded.isCreated()).isFalse();
        assertThat(seeded.getAccount().getName()).isEqualTo("ガソリン代");

        QuickCreateResult first = service.quickCreate("実庫の重複検査", "車両・交通", "検査");
        QuickCreateResult again = service.quickCreate(" 実庫の重複検査 ", "工場用品・作業用品", "検査");
        assertThat(again.isCreated()).isFalse();
        assertThat(again.getAccount().getId()).isEqualTo(first.getAccount().getId());
        assertThat(accountCount()).isEqualTo(before + 1);
    }

    @Test
    void concurrentCreationsGetDistinctCodesAndDuplicateNamesCollapseToOne() throws Exception {
        int before = accountCount();
        int n = 8;
        ExecutorService pool = Executors.newFixedThreadPool(n);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<QuickCreateResult>> distinct = new ArrayList<>();
        List<Future<QuickCreateResult>> same = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            final int k = i;
            distinct.add(pool.submit(() -> { go.await(); return service.quickCreate("並行別名" + k, "工場用品・作業用品", "検査"); }));
            same.add(pool.submit(() -> { go.await(); return service.quickCreate("並行同名", "事務所・事務用品", "検査"); }));
        }
        go.countDown();
        List<String> codes = new ArrayList<>();
        for (var f : distinct) codes.add(f.get(60, TimeUnit.SECONDS).getAccount().getCode());
        long created = 0;
        for (var f : same) if (f.get(60, TimeUnit.SECONDS).isCreated()) created++;
        pool.shutdownNow();

        assertThat(codes).as("同時に作っても採番が重ならない（一意制約違反にならない）").doesNotHaveDuplicates().hasSize(n);
        assertThat(created).as("同じ名前を同時に作っても 1 件だけ").isEqualTo(1);
        assertThat(accountCount()).isEqualTo(before + n + 1);
    }

    @Test
    void httpOperatorMayCreateButAnUnlistedRoleMayNot() throws Exception {
        long operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                + "VALUES ('科目作成者','quick-acct-op','OPERATOR',TRUE,NULL) RETURNING id", Long.class);
        mvc.perform(post("/expense-accounts/quick").requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"HTTP作成の科目\",\"majorCategory\":\"事務所・事務用品\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.created").value(true))
                .andExpect(jsonPath("$.account.majorCategory").value("事務所・事務用品"));
        mvc.perform(post("/expense-accounts/quick").requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"HTTP作成の科目\",\"majorCategory\":\"事務所・事務用品\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(false));
        mvc.perform(post("/expense-accounts/quick").requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "x").requestAttr("role", "VIEWER")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"通してはいけない\",\"majorCategory\":\"事務所・事務用品\"}"))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM expense_accounts WHERE name='通してはいけない'", Integer.class)).isZero();
    }

    @Test
    void aTokenWithAStaleRoleClaimIsJudgedByTheCurrentDbRole() throws Exception {
        // 降権された操作員の旧 token（クレームは OPERATOR のまま）。JwtAuthFilter は role の変更で世代を上げないので、
        // @RequireRole だけだと 24 時間通ってしまう。DB の「いまの」role で止める
        long operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                + "VALUES ('降権された人','quick-acct-demoted','VIEWER',TRUE,NULL) RETURNING id", Long.class);
        mvc.perform(post("/expense-accounts/quick").requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"旧tokenで作る科目\",\"majorCategory\":\"事務所・事務用品\"}"))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM expense_accounts WHERE name='旧tokenで作る科目'", Integer.class)).isZero();
        // 無効化された操作員の旧 token も同じく止まる
        jdbc.update("UPDATE operators SET role='OPERATOR', active=FALSE WHERE id=?", operatorId);
        mvc.perform(post("/expense-accounts/quick").requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"旧tokenで作る科目\",\"majorCategory\":\"事務所・事務用品\"}"))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM expense_accounts WHERE name='旧tokenで作る科目'", Integer.class)).isZero();
    }
}
