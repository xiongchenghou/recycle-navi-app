package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.controller.ProductSelectorTemplateController;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.ProductSelectorTemplateRepository;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.ProductSelectorTemplateService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 商品選択の模板（V201・裁定 201〔仮番〕）を実 PostgreSQL 15 と HTTP で固定する。
 * 🔴 旧い版は消えない（DB が UPDATE/DELETE/TRUNCATE を拒む）／保存は新しい版・同じ中身は版を作らない／
 * 戻すのも新しい版／錠は保存・改名・回収箱を断る／回収箱は行を消さない／取り込みは同じ中身を二重に作らない。
 */
@Testcontainers(disabledWithoutDocker = true)
class ProductSelectorTemplatePostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ps_template_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private static DataSource ds;
    private final AtomicReference<String> who = new AtomicReference<>("counter1");
    private final ObjectMapper json = new ObjectMapper();
    private MockMvc mvc;
    private ProductSelectorTemplateService service;

    @BeforeAll
    static void migrate() {
        ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        // 試験の間だけ trigger を外して片付ける（本番の経路には無い操作）
        // （1 本の文字列＝同じ接続で流す。SimpleDriverDataSource は呼ぶたびに別の接続）
        jdbc.execute("SET session_replication_role = replica; DELETE FROM product_selector_template_events; "
                + "DELETE FROM product_selector_template_versions; DELETE FROM product_selector_templates; SET session_replication_role = DEFAULT");
        CurrentActorService actors = mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenAnswer(i -> new CurrentActor(1L, who.get(), "共用", "ADMIN", Set.of()));
        service = new ProductSelectorTemplateService(new ProductSelectorTemplateRepository(jdbc), new ObjectMapper());
        mvc = MockMvcBuilders.standaloneSetup(new ProductSelectorTemplateController(actors, service))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private static String snap(int first) {
        return "{\"headerColors\":{\"鉄類\":\"blue\"},\"showFav\":false,\"showFreq\":true,\"favSide\":\"L\","
                + "\"layout\":{\"cols\":[[" + first + ",2],[3]],\"cats\":{\"" + first + "\":\"鉄類\"}}}";
    }

    private Map<?, ?> postJson(String url, String body) throws Exception {
        MvcResult r = mvc.perform(post(url).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk()).andReturn();
        return json.readValue(r.getResponse().getContentAsString(), Map.class);
    }

    private long create(String name, int first) throws Exception {
        Map<?, ?> r = postJson("/product-selector-templates",
                "{\"name\":\"" + name + "\",\"snapshot\":" + snap(first) + ",\"signedName\":\"架空 太郎\",\"browser\":\"pc-7B1C\",\"viewportW\":1920,\"viewportH\":1009}");
        return ((Number) ((Map<?, ?>) r.get("template")).get("id")).longValue();
    }

    private int versionCount(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM product_selector_template_versions WHERE template_id = ?", Integer.class, id);
    }

    @Test
    @DisplayName("作ると v1。保存のたびに新しい版、旧い版は残る。同じ中身（鍵の順だけ違う）は版を作らない")
    void saveAppendsVersions() throws Exception {
        long id = create("見本A", 1);
        mvc.perform(post("/product-selector-templates/" + id + "/versions").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"snapshot\":" + snap(9) + ",\"signedName\":\"見本 花子\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.changed").value(true))
                .andExpect(jsonPath("$.template.current.versionNo").value(2))
                .andExpect(jsonPath("$.template.current.signedName").value("見本 花子"))
                .andExpect(jsonPath("$.template.current.savedBy").value("counter1"));
        // 鍵の順を変えただけ＝同じ中身
        String reordered = "{\"layout\":{\"cats\":{\"9\":\"鉄類\"},\"cols\":[[9,2],[3]]},\"favSide\":\"L\",\"showFreq\":true,\"showFav\":false,\"headerColors\":{\"鉄類\":\"blue\"}}";
        mvc.perform(post("/product-selector-templates/" + id + "/versions").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"snapshot\":" + reordered + "}"))
                .andExpect(jsonPath("$.changed").value(false))
                .andExpect(jsonPath("$.template.current.versionNo").value(2));
        // 分類の写し（layout.cats）だけ違っても同じ中身（主档で分類を変えただけで「変わった」にしない）
        String catsOnly = snap(9).replace("\"9\":\"鉄類\"", "\"9\":\"銅類\"");
        mvc.perform(post("/product-selector-templates/" + id + "/versions").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"snapshot\":" + catsOnly + "}"))
                .andExpect(jsonPath("$.changed").value(false));
        assertThat(versionCount(id)).isEqualTo(2);
        // 一覧の current は今の版（v2）。版と模板を結ぶ条件が崩れると v1 や別の版が混ざる（A 意見 J1 #1491）
        mvc.perform(get("/product-selector-templates"))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].current.versionNo").value(2))
                .andExpect(jsonPath("$[0].current.snapshot.layout.cols[0][0]").value(9));
        mvc.perform(get("/product-selector-templates/" + id + "/versions"))
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].versionNo").value(2))
                .andExpect(jsonPath("$[1].versionNo").value(1))
                .andExpect(jsonPath("$[1].snapshot.layout.cols[0][0]").value(1));
    }

    @Test
    @DisplayName("旧い版へ戻すのは新しい版（v3＝v1 の中身）。間の v2 も残る")
    void revertIsANewVersion() throws Exception {
        long id = create("見本A", 1);
        postJson("/product-selector-templates/" + id + "/versions", "{\"snapshot\":" + snap(9) + "}");
        mvc.perform(post("/product-selector-templates/" + id + "/revert").contentType(MediaType.APPLICATION_JSON).content("{\"versionNo\":1}"))
                .andExpect(jsonPath("$.changed").value(true))
                .andExpect(jsonPath("$.template.current.versionNo").value(3))
                .andExpect(jsonPath("$.template.current.note").value("v1 へ戻す"))
                .andExpect(jsonPath("$.template.current.snapshot.layout.cols[0][0]").value(1));
        assertThat(versionCount(id)).isEqualTo(3);
        mvc.perform(post("/product-selector-templates/" + id + "/revert").contentType(MediaType.APPLICATION_JSON).content("{\"versionNo\":99}"))
                .andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("🔒 錠の模板は保存・戻す・改名・回収箱を 409 TEMPLATE_LOCKED で断る。錠を外せばまた書ける（密码なし・記録が残る）")
    void lockRefusesWrites() throws Exception {
        long id = create("見本A", 1);
        postJson("/product-selector-templates/" + id + "/lock", "{\"signedName\":\"架空 太郎\"}");
        mvc.perform(post("/product-selector-templates/" + id + "/versions").contentType(MediaType.APPLICATION_JSON).content("{\"snapshot\":" + snap(9) + "}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("TEMPLATE_LOCKED"));
        mvc.perform(put("/product-selector-templates/" + id + "/name").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"別\"}"))
                .andExpect(status().isConflict());
        mvc.perform(post("/product-selector-templates/" + id + "/trash"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("TEMPLATE_LOCKED"));
        mvc.perform(post("/product-selector-templates/" + id + "/revert").contentType(MediaType.APPLICATION_JSON).content("{\"versionNo\":1}"))
                .andExpect(status().isConflict());
        assertThat(versionCount(id)).isEqualTo(1);
        who.set("counter2");
        postJson("/product-selector-templates/" + id + "/unlock", "{}");
        mvc.perform(post("/product-selector-templates/" + id + "/versions").contentType(MediaType.APPLICATION_JSON).content("{\"snapshot\":" + snap(9) + "}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.template.current.versionNo").value(2));
        mvc.perform(get("/product-selector-templates/events").param("templateId", String.valueOf(id)))
                .andExpect(jsonPath("$[0].kind").value("SAVE"))
                .andExpect(jsonPath("$[1].kind").value("UNLOCK"))
                .andExpect(jsonPath("$[1].actor").value("counter2"))
                .andExpect(jsonPath("$[2].kind").value("LOCK"))
                .andExpect(jsonPath("$[2].signedName").value("架空 太郎"))
                .andExpect(jsonPath("$[3].kind").value("CREATE"));
    }

    @Test
    @DisplayName("回収箱は行を消さない。回収箱の模板は保存を 409 TEMPLATE_DELETED で断り、戻せばまた使える")
    void trashKeepsRow() throws Exception {
        long id = create("見本B", 1);
        mvc.perform(post("/product-selector-templates/" + id + "/trash"))
                .andExpect(jsonPath("$.template.deletedBy").value("counter1"));
        mvc.perform(get("/product-selector-templates")).andExpect(jsonPath("$[0].deletedAt").isNotEmpty());
        mvc.perform(post("/product-selector-templates/" + id + "/versions").contentType(MediaType.APPLICATION_JSON).content("{\"snapshot\":" + snap(9) + "}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("TEMPLATE_DELETED"));
        mvc.perform(post("/product-selector-templates/" + id + "/restore"))
                .andExpect(jsonPath("$.changed").value(true)).andExpect(jsonPath("$.template.deletedAt").isEmpty());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM product_selector_templates", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("取り込み（import）は同じ中身の模板が既にあれば作らない。普通の新規は同じ中身でも作る（別名保存）")
    void importDedupes() throws Exception {
        long id = create("見本A", 1);
        Map<?, ?> r = postJson("/product-selector-templates", "{\"name\":\"取込\",\"import\":true,\"snapshot\":" + snap(1) + "}");
        assertThat(r.get("changed")).isEqualTo(false);
        assertThat(((Number) ((Map<?, ?>) r.get("template")).get("id")).longValue()).isEqualTo(id);
        Map<?, ?> r2 = postJson("/product-selector-templates", "{\"name\":\"別名\",\"snapshot\":" + snap(1) + "}");
        assertThat(r2.get("changed")).isEqualTo(true);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM product_selector_templates", Integer.class)).isEqualTo(2);
        mvc.perform(get("/product-selector-templates/events").param("limit", "1")).andExpect(jsonPath("$[0].kind").value("CREATE"));
    }

    @Test
    @DisplayName("中身の守り: object でない・配置に id 以外・16KB 超は 400。名前は 12 字で切る")
    void validatesSnapshot() throws Exception {
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"x\",\"snapshot\":[1,2]}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"x\",\"snapshot\":{\"layout\":{\"cols\":[[\"a\"]]}}}"))
                .andExpect(status().isBadRequest());
        String big = "{\"name\":\"x\",\"snapshot\":{\"pad\":\"" + "あ".repeat(6000) + "\"}}";
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON).content(big))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"一二三四五六七八九十十一十二十三\",\"snapshot\":" + snap(1) + "}"))
                .andExpect(jsonPath("$.template.name").value("一二三四五六七八九十十一"));
    }

    @Test
    @DisplayName("🔴 DB が旧い版・記録・模板の行を消させない（UPDATE・DELETE・TRUNCATE の全部）")
    void databaseRefusesRewrites() throws Exception {
        long id = create("見本A", 1);
        assertThatThrownBy(() -> jdbc.update("UPDATE product_selector_template_versions SET snapshot = '{}'::jsonb WHERE template_id = ?", id))
                .hasMessageContaining("追記のみ");
        assertThatThrownBy(() -> jdbc.update("DELETE FROM product_selector_template_versions WHERE template_id = ?", id))
                .hasMessageContaining("追記のみ");
        assertThatThrownBy(() -> jdbc.execute("TRUNCATE product_selector_template_versions CASCADE"))
                .hasMessageContaining("追記のみ");
        assertThatThrownBy(() -> jdbc.update("UPDATE product_selector_template_events SET actor = 'x'"))
                .hasMessageContaining("追記のみ");
        assertThatThrownBy(() -> jdbc.update("DELETE FROM product_selector_template_events"))
                .hasMessageContaining("追記のみ");
        assertThatThrownBy(() -> jdbc.execute("TRUNCATE product_selector_template_events"))
                .hasMessageContaining("追記のみ");
        assertThatThrownBy(() -> jdbc.update("DELETE FROM product_selector_templates WHERE id = ?", id))
                .hasMessageContaining("追記のみ");
        assertThatThrownBy(() -> jdbc.execute("TRUNCATE product_selector_templates CASCADE"))
                .hasMessageContaining("追記のみ");
        assertThat(versionCount(id)).isEqualTo(1);
    }

    @Test
    @DisplayName("2 台が同時に初めて取り込んでも模板は 1 つ（後の方は先の commit を待ってから同じ中身を見つける・Codex P2 #1491）")
    void concurrentImportsDedupe() throws Exception {
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        CurrentActor actor = new CurrentActor(1L, "counter1", "共用", "ADMIN", Set.of());
        Object snapshot = json.readValue(snap(7), Map.class);
        CountDownLatch created = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CompletableFuture<ProductSelectorTemplateService.Result> first = CompletableFuture.supplyAsync(() -> tx.execute(s -> {
            var r = service.create(actor, "PC-1", snapshot, null, true);
            created.countDown();
            try { release.await(10, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            return r;
        }));
        assertThat(created.await(10, TimeUnit.SECONDS)).isTrue();
        CompletableFuture<ProductSelectorTemplateService.Result> second = CompletableFuture.supplyAsync(() ->
                tx.execute(s -> service.create(actor, "PC-2", snapshot, null, true)));
        Thread.sleep(700);
        assertThat(second).as("先の取り込みが commit するまで待つ").isNotDone();
        release.countDown();
        var a = first.get(10, TimeUnit.SECONDS);
        var b = second.get(10, TimeUnit.SECONDS);
        assertThat(a.changed()).isTrue();
        assertThat(b.changed()).isFalse();
        assertThat(b.template().id()).isEqualTo(a.template().id());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM product_selector_templates", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("2 台が同じ v1 から同時に保存しても、後の保存は先の commit を待って v3 になる（v2 を上書きしない・版の番号も割れない）")
    void concurrentSavesDoNotOverwrite() throws Exception {
        long id = create("見本A", 1);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        CurrentActor actor = new CurrentActor(1L, "counter1", "共用", "ADMIN", Set.of());
        Object first5 = json.readValue(snap(5), Map.class);
        Object first6 = json.readValue(snap(6), Map.class);
        CountDownLatch saved = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CompletableFuture<ProductSelectorTemplateService.Result> pc1 = CompletableFuture.supplyAsync(() -> tx.execute(s -> {
            var r = service.save(actor, id, first5, null);
            saved.countDown();
            try { release.await(10, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            return r;
        }));
        assertThat(saved.await(10, TimeUnit.SECONDS)).isTrue();
        CompletableFuture<ProductSelectorTemplateService.Result> pc2 = CompletableFuture.supplyAsync(() ->
                tx.execute(s -> service.save(actor, id, first6, null)));
        Thread.sleep(700);
        assertThat(pc2).as("先の保存が commit するまで待つ（行の錠）").isNotDone();
        release.countDown();
        var a = pc1.get(10, TimeUnit.SECONDS);
        var b = pc2.get(10, TimeUnit.SECONDS);
        assertThat(a.template().current().versionNo()).isEqualTo(2);
        assertThat(b.template().current().versionNo()).isEqualTo(3);
        assertThat(versionCount(id)).isEqualTo(3);
        mvc.perform(get("/product-selector-templates/" + id + "/versions"))
                .andExpect(jsonPath("$[0].versionNo").value(3))
                .andExpect(jsonPath("$[0].snapshot.layout.cols[0][0]").value(6))
                .andExpect(jsonPath("$[1].versionNo").value(2))
                .andExpect(jsonPath("$[1].snapshot.layout.cols[0][0]").value(5));
    }

    @Test
    @DisplayName("旧い模板の取り込み（import）で新しく作った物は記録に IMPORT と残る（手で作った CREATE と分ける）")
    void importIsRecordedAsImport() throws Exception {
        Map<?, ?> r = postJson("/product-selector-templates", "{\"name\":\"取込\",\"import\":true,\"snapshot\":" + snap(4) + "}");
        assertThat(r.get("changed")).isEqualTo(true);
        long id = ((Number) ((Map<?, ?>) r.get("template")).get("id")).longValue();
        mvc.perform(get("/product-selector-templates/events").param("templateId", String.valueOf(id)))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].kind").value("IMPORT"));
        // 同じ中身をもう一度取り込んでも、模板も記録も増えない
        postJson("/product-selector-templates", "{\"name\":\"取込\",\"import\":true,\"snapshot\":" + snap(4) + "}");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM product_selector_templates", Integer.class)).isEqualTo(1);
        mvc.perform(get("/product-selector-templates/events").param("templateId", String.valueOf(id)))
                .andExpect(jsonPath("$.length()").value(1));
    }

    // ── #1491 A 意見の追いテスト（S9・S6・C1・\u0000・16KB） ──

    @Test
    @DisplayName("取り込みは回収箱の模板を「同じ中身」に数えない（回収箱の物を返すと、画面の枠に削除済の模板が入る・A 意見 S9）")
    void importIgnoresTrashed() throws Exception {
        long trashed = create("見本A", 1);
        postJson("/product-selector-templates/" + trashed + "/trash", "{}");
        Map<?, ?> r = postJson("/product-selector-templates", "{\"name\":\"取込\",\"import\":true,\"snapshot\":" + snap(1) + "}");
        assertThat(r.get("changed")).isEqualTo(true);
        Map<?, ?> t = (Map<?, ?>) r.get("template");
        assertThat(((Number) t.get("id")).longValue()).isNotEqualTo(trashed);
        assertThat(t.get("deletedAt")).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM product_selector_templates", Integer.class)).isEqualTo(2);
    }

    @Test
    @DisplayName("回収箱の模板は錠をかけられない（409 TEMPLATE_DELETED・記録も増えない・A 意見 S6）")
    void trashedCannotBeLocked() throws Exception {
        long id = create("見本B", 1);
        postJson("/product-selector-templates/" + id + "/trash", "{}");
        int events = jdbc.queryForObject("SELECT count(*) FROM product_selector_template_events WHERE template_id = ?", Integer.class, id);
        mvc.perform(post("/product-selector-templates/" + id + "/lock").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("TEMPLATE_DELETED"));
        assertThat(jdbc.queryForObject("SELECT locked FROM product_selector_templates WHERE id = ?", Boolean.class, id)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM product_selector_template_events WHERE template_id = ?", Integer.class, id)).isEqualTo(events);
    }

    @Test
    @DisplayName("🔒 Controller は ADMIN・OPERATOR だけ（注解を外すと誰でも書ける・A 意見 C1）")
    void controllerRequiresStaffRole() {
        com.scrapmetalrecycling.config.RequireRole role =
                ProductSelectorTemplateController.class.getAnnotation(com.scrapmetalrecycling.config.RequireRole.class);
        assertThat(role).as("クラスに @RequireRole が在る").isNotNull();
        assertThat(Set.of(role.value())).isEqualTo(Set.of("ADMIN", "OPERATOR"));
        for (java.lang.reflect.Method m : ProductSelectorTemplateController.class.getDeclaredMethods()) {
            com.scrapmetalrecycling.config.RequireRole own = m.getAnnotation(com.scrapmetalrecycling.config.RequireRole.class);
            if (own != null) assertThat(Set.of(own.value())).as(m.getName() + " が役割を広げていない").isSubsetOf(Set.of("ADMIN", "OPERATOR"));
        }
    }

    @Test
    @DisplayName("文字列に \\u0000 が入っても 500 にしない（中身は 400・名前と署名は落として保存）")
    void nulCharacterIsNot500() throws Exception {
        // PostgreSQL の jsonb / text は U+0000 を受けない。素通しすると DB で落ちて 500
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"x\",\"snapshot\":{\"headerColors\":{\"鉄\\u0000類\":\"blue\"}}}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"朝\\u0000用\",\"signedName\":\"架空\\u0000太郎\",\"snapshot\":" + snap(1) + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.template.name").value("朝用"))
                .andExpect(jsonPath("$.template.current.signedName").value("架空太郎"));
    }

    @Test
    @DisplayName("本物の U+0000 だけを止める: 値の中・配列の中も 400／文字どおりの「\\u0000」（逆斜線＋5 字）は保存できる（Codex P2）")
    void onlyRealNulIsRejectedNotLiteralBackslashU0000() throws Exception {
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"x\",\"snapshot\":{\"headerColors\":{\"鉄類\":\"bl\\u0000ue\"}}}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"x\",\"snapshot\":{\"hidden\":[\"a\",[\"b\\u0000\"]]}}"))
                .andExpect(status().isBadRequest());
        // JSON の "\\u0000" ＝ 逆斜線と u0000 の 6 字（NUL ではない）。分類名にこう書いた店でも保存できる
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"y\",\"snapshot\":{\"headerColors\":{\"鉄\\\\u0000類\":\"x\\\\u0000y\"}}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.template.current.snapshot.headerColors.*").value(org.hamcrest.Matchers.contains("x\\u0000y")))
                .andExpect(jsonPath("$.template.current.snapshot.headerColors.keys()").value(org.hamcrest.Matchers.contains("鉄\\u0000類")));
    }

    @Test
    @DisplayName("16KB は実物の 3 倍（180 品目・12 分類）で約 7KB。上限はちょうど 16384 byte まで（UTF-8 で数える）")
    void snapshotSizeAtRealScale() throws Exception {
        // 本番の選品は 2026-11-13 時点で約 60 品目・12 分類（本機の写しの庫も 62 品目・12 分類）。
        // 実測の容量: 12 分類で約 445 品目まで（1 品目 ≈ 34 byte＝並びの id と分類の写し）＝本番の約 7 倍。10 倍（600 品目）は 26KB で入らない
        StringBuilder cols = new StringBuilder("[");
        StringBuilder cats = new StringBuilder("{");
        StringBuilder colors = new StringBuilder("{");
        for (int c = 0; c < 12; c++) {
            cols.append(c == 0 ? "" : ",").append('[');
            for (int k = 0; k < 15; k++) {
                int id = 10000 + c * 15 + k;
                cols.append(k == 0 ? "" : ",").append(id);
                cats.append(cats.length() == 1 ? "" : ",").append('"').append(id).append("\":\"分類").append(c).append("（雑品）\"");
            }
            cols.append(']');
        }
        for (int c = 0; c < 12; c++) colors.append(c == 0 ? "" : ",").append("\"分類").append(c).append("（雑品）\":\"blue\"");
        String snapshot = "{\"headerColors\":" + colors + "},\"showFav\":true,\"showFreq\":true,\"favSide\":\"L\","
                + "\"layout\":{\"cols\":" + cols + "],\"cats\":" + cats + "}}}";
        String canonical = json.writeValueAsString(json.readTree(snapshot)); // 鍵の順を揃えても長さは変わらない
        int bytes = canonical.getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
        assertThat(bytes).as("3 倍の規模の実寸（byte）").isBetween(6_000, 8_000);
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"大\",\"snapshot\":" + snapshot + "}"))
                .andExpect(status().isOk());
        // 境目: 正規化後ちょうど 16384 byte は通り、1 byte 増やすと 400
        int base = "{\"pad\":\"\"}".length(); // 10 byte
        int room = ProductSelectorTemplateService.MAX_SNAPSHOT_BYTES - base;
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"境\",\"snapshot\":{\"pad\":\"" + "a".repeat(room) + "\"}}"))
                .andExpect(status().isOk());
        mvc.perform(post("/product-selector-templates").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"超\",\"snapshot\":{\"pad\":\"" + "a".repeat(room + 1) + "\"}}"))
                .andExpect(status().isBadRequest());
    }
}
