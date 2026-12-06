package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.controller.UiPrefsController;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.UiPrefsRepository;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.UiPrefsService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.Set;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 画面の好み（V153 operator_ui_prefs）を実 PostgreSQL 15 と HTTP で固定する。
 * 🔴 本人の分だけ読み書きできること／後に書いたものが勝つこと／白名単・object・16KB の守りを確かめる。
 */
@Testcontainers(disabledWithoutDocker = true)
class UiPrefsPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ui_prefs_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private static UiPrefsRepository repo;
    private final AtomicLong who = new AtomicLong(7);
    private MockMvc mvc;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        repo = new UiPrefsRepository(jdbc);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM operator_ui_prefs");
        CurrentActorService actors = mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenAnswer(i ->
                new CurrentActor(who.get(), "op" + who.get(), "操作員" + who.get(), "OPERATOR", Set.of()));
        UiPrefsService service = new UiPrefsService(repo, new ObjectMapper());
        mvc = MockMvcBuilders.standaloneSetup(new UiPrefsController(actors, service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private static final String VALUE = "{\"value\":{\"showFav\":true,\"favSide\":\"R\",\"templates\":[null,null,null]}}";

    @Test
    @DisplayName("値が無ければ 204。書けば 200 で同じ object が返り、updatedAt は +09:00")
    void roundTrip() throws Exception {
        mvc.perform(get("/ui-prefs/product.selector")).andExpect(status().isNoContent());
        mvc.perform(put("/ui-prefs/product.selector").contentType(MediaType.APPLICATION_JSON).content(VALUE))
                .andExpect(status().isOk()).andExpect(jsonPath("$.updatedAt").value(org.hamcrest.Matchers.endsWith("+09:00")));
        mvc.perform(get("/ui-prefs/product.selector")).andExpect(status().isOk())
                .andExpect(jsonPath("$.key").value("product.selector"))
                .andExpect(jsonPath("$.value.favSide").value("R"))
                .andExpect(jsonPath("$.value.showFav").value(true));
    }

    @Test
    @DisplayName("🔴 後に書いたものが勝つ（同じ人が 2 台で開いたとき）")
    void lastWriteWins() throws Exception {
        mvc.perform(put("/ui-prefs/product.selector").contentType(MediaType.APPLICATION_JSON).content("{\"value\":{\"v\":1}}")).andExpect(status().isOk());
        mvc.perform(put("/ui-prefs/product.selector").contentType(MediaType.APPLICATION_JSON).content("{\"value\":{\"v\":2}}")).andExpect(status().isOk());
        mvc.perform(get("/ui-prefs/product.selector")).andExpect(jsonPath("$.value.v").value(2));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM operator_ui_prefs", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 他の操作員の好みは見えない・消せない（対象はログイン者だけ）")
    void isolatedPerOperator() throws Exception {
        mvc.perform(put("/ui-prefs/product.selector").contentType(MediaType.APPLICATION_JSON).content(VALUE)).andExpect(status().isOk());
        who.set(8);
        mvc.perform(get("/ui-prefs/product.selector")).andExpect(status().isNoContent());
        mvc.perform(delete("/ui-prefs/product.selector")).andExpect(status().isNoContent());
        who.set(7);
        mvc.perform(get("/ui-prefs/product.selector")).andExpect(status().isOk());   // 7 の分は 8 の削除で消えていない
    }

    @Test
    @DisplayName("DELETE で消える（もう一度 GET は 204）。無い物を消しても 204")
    void deleteRemoves() throws Exception {
        mvc.perform(put("/ui-prefs/product.pickLog").contentType(MediaType.APPLICATION_JSON).content("{\"value\":{\"entries\":[]}}")).andExpect(status().isOk());
        mvc.perform(delete("/ui-prefs/product.pickLog")).andExpect(status().isNoContent());
        mvc.perform(get("/ui-prefs/product.pickLog")).andExpect(status().isNoContent());
        mvc.perform(delete("/ui-prefs/product.pickLog")).andExpect(status().isNoContent());
    }

    @Test
    @DisplayName("nav.menu（左メニューの開き方・★・組の開閉・2026-10-26）は白名単に居て往復できる")
    void navMenuRoundTrips() throws Exception {
        String menu = "{\"value\":{\"mode\":\"pinned\",\"favorites\":[\"/cash\"],\"openGroups\":[\"money\"]}}";
        mvc.perform(put("/ui-prefs/nav.menu").contentType(MediaType.APPLICATION_JSON).content(menu)).andExpect(status().isOk());
        mvc.perform(get("/ui-prefs/nav.menu")).andExpect(status().isOk())
            .andExpect(jsonPath("$.value.mode").value("pinned"));
    }

    @Test
    @DisplayName("🔴 白名単に無い key・形の悪い key は 400（読みも書きも消しも）")
    void unknownKeysRejected() throws Exception {
        for (String key : new String[]{"other.thing", "Product.selector", "x", "a b"}) {
            mvc.perform(get("/ui-prefs/" + key.replace(" ", "%20"))).andExpect(status().isBadRequest());
            mvc.perform(put("/ui-prefs/" + key.replace(" ", "%20")).contentType(MediaType.APPLICATION_JSON).content(VALUE)).andExpect(status().isBadRequest());
            mvc.perform(delete("/ui-prefs/" + key.replace(" ", "%20"))).andExpect(status().isBadRequest());
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM operator_ui_prefs", Integer.class)).isZero();
    }

    @Test
    @DisplayName("🔴 value は JSON object だけ（配列・文字列・欠落は 400）／16KB を超えたら 400")
    void valueShapeAndSize() throws Exception {
        for (String body : new String[]{"{\"value\":[1,2]}", "{\"value\":\"x\"}", "{\"value\":null}", "{}"}) {
            mvc.perform(put("/ui-prefs/history.columns").contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isBadRequest());
        }
        String big = "{\"value\":{\"pad\":\"" + "あ".repeat(6000) + "\"}}";          // 日本語 3 バイト×6000 ≒ 18KB
        mvc.perform(put("/ui-prefs/history.columns").contentType(MediaType.APPLICATION_JSON).content(big)).andExpect(status().isBadRequest());
        String ok = "{\"value\":{\"pad\":\"" + "a".repeat(15000) + "\"}}";            // 16KB 未満は通る
        mvc.perform(put("/ui-prefs/history.columns").contentType(MediaType.APPLICATION_JSON).content(ok)).andExpect(status().isOk());
    }

    @Test
    @DisplayName("表そのものも守る: key の形が悪い行・配列の value は DB が拒む")
    void tableConstraints() {
        assertThatThrownBy(() -> jdbc.update("INSERT INTO operator_ui_prefs VALUES (1,'Bad.Key','{}'::jsonb,now())")).isInstanceOf(Exception.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO operator_ui_prefs VALUES (1,'history.columns','[1]'::jsonb,now())")).isInstanceOf(Exception.class);
    }

    @Test
    @DisplayName("操作員を消すとき deleteAll は その人の分だけ消す")
    void deleteAllOnlyThatOperator() {
        repo.upsert(1, "history.columns", "{}", java.time.LocalDateTime.now());
        repo.upsert(1, "product.selector", "{}", java.time.LocalDateTime.now());
        repo.upsert(2, "history.columns", "{}", java.time.LocalDateTime.now());
        assertThat(repo.deleteAll(1)).isEqualTo(2);
        assertThat(repo.find(2, "history.columns")).isPresent();
        assertThat(repo.find(1, "history.columns")).isEmpty();
    }
}
