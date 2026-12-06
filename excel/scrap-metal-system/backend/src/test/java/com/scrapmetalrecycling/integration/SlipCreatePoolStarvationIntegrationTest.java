package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.service.SlipAuditService;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 伝票の保存が<b>接続を 2 本要求しない</b>ことを守る（ACC-002 / P1 接続プールの自己デッドロック）。
 *
 * <h2>何が起きたか（2026-09-21 検収で実測）</h2>
 * <p>{@code SlipService} はクラス単位の {@code @Transactional} で、保存の間じゅう接続を 1 本握る。
 * その内側で呼ぶ {@code SlipAuditService.logAction} が {@code REQUIRES_NEW} だったため、
 * 監査ログを書く瞬間に<b>もう 1 本</b>を Hikari に要求していた。同時保存が
 * プール上限（既定 10）に達すると、全員が「1 本持って 1 本待つ」形で固まり、
 * 30 秒後に 10 件とも 500・伝票 0 枚になった:</p>
 * <pre>
 * HikariPool-1 - Connection is not available, request timed out after 30009ms
 *   (total=10, active=10, idle=0, waiting=1)
 *   at SlipAuditService.logAction ← SlipService.createInternal
 * </pre>
 *
 * <h2>この護りの効かせ方</h2>
 * <p>プールを 2 本に絞り、別スレッドが 1 本を握ったまま待つ状態で伝票を 1 枚保存する。
 * 保存側に残る接続は 1 本だけなので、監査ログが 2 本目を要求する形（REQUIRES_NEW）に
 * 戻すと <b>1 秒で取得失敗して必ず赤くなる</b>。afterCommit へ動かしても赤い ——
 * afterCommit の時点では外側の接続がまだ返却されていない（Spring の
 * {@code processCommit} は同期コールバックの後に {@code cleanupAfterCompletion} を呼ぶ）。</p>
 *
 * <p>直し方は<b>同じ接続の savepoint</b>（{@code PROPAGATION_NESTED}）。監査の INSERT が
 * 失敗しても savepoint まで戻すだけで外側は生き続け（PostgreSQL の「取引が abort 状態」に
 * 巻き込まれない）、外側が巻き戻れば監査行も一緒に消える（伝票の無い監査行を残さない）。
 * 下の 3 本はその 3 つの性質をそれぞれ固定する。</p>
 *
 * <p>⚠️ Mockito の単体テストでは原理的に見えない —— 代理が無く伝播属性が効かないため、
 * 接続を何本使うかという問いが存在しない。真の PostgreSQL と真の Spring 代理でしか測れない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=slip-pool-starvation-test-only-secret-do-not-use",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
        "app.id-document.scan-jobs.sweep.enabled=false",
        "app.id-document.ocr.enabled=false",
        // 🔴 この 3 行が護りの本体。プール 2 本・取得待ち 1 秒。
        "spring.datasource.hikari.maximum-pool-size=2",
        "spring.datasource.hikari.minimum-idle=2",
        "spring.datasource.hikari.connection-timeout=1000",
})
@DisplayName("統合: 伝票保存は接続を 1 本しか使わない（監査ログは同じ接続の savepoint）")
class SlipCreatePoolStarvationIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("slip_pool_starvation")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired SlipService slipService;
    @Autowired SlipAuditService auditService;
    @Autowired CustomerMapper customerMapper;
    @Autowired ProductMapper productMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager txManager;

    @Test
    @DisplayName("他の取引が 1 本握っていて残り 1 本でも、伝票は保存でき監査ログも 1 行残る")
    void createNeedsOnlyOneConnectionEvenWhenPoolIsNearlyExhausted() throws Exception {
        CountDownLatch held = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        ExecutorService holder = Executors.newSingleThreadExecutor();
        try {
            // 別スレッドが接続 1 本を取引の中で握ったまま待つ（同時に走っている別の保存の代役）
            Future<?> occupying = holder.submit(() -> new TransactionTemplate(txManager).executeWithoutResult(tx -> {
                jdbc.queryForObject("SELECT 1", Integer.class);
                held.countDown();
                try {
                    if (!release.await(20, TimeUnit.SECONDS)) {
                        throw new IllegalStateException("release を待ちきれなかった");
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(e);
                }
            }));
            assertThat(held.await(5, TimeUnit.SECONDS)).as("前提: 別スレッドが接続を 1 本握った").isTrue();

            // 残りは 1 本。ここで 2 本目を要求する形（監査ログの REQUIRES_NEW）なら 1 秒で取得失敗して落ちる
            SlipDTO created = slipService.create(purchaseRequest());

            assertThat(created.getId()).isNotNull();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE id=?", Integer.class, created.getId()))
                    .isEqualTo(1);
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action='CREATE'", Integer.class, created.getId()))
                    .as("監査ログ CREATE は 1 行")
                    .isEqualTo(1);

            release.countDown();
            occupying.get(10, TimeUnit.SECONDS);
        } finally {
            release.countDown();
            holder.shutdownNow();
            assertThat(holder.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        }
    }

    @Test
    @DisplayName("監査ログの INSERT が失敗しても外側の取引は壊れない（savepoint で切り離す）")
    void auditInsertFailureDoesNotPoisonOuterTransaction() {
        long slipId = probeSlipId();
        Slip slip = Slip.builder().id(slipId).slipNo(999_999).build();
        // action は VARCHAR(40)。41 文字以上は PostgreSQL が拒否し、savepoint が無ければ
        // 取引全体が「abort 状態」になって以降の文が全部 "current transaction is aborted" で落ちる
        String tooLong = "X".repeat(200);

        new TransactionTemplate(txManager).executeWithoutResult(tx -> {
            jdbc.queryForObject("SELECT 1", Integer.class);
            auditService.logAction(slip, tooLong, null, "pool-proof");          // 失敗するが投げない
            // 外側の取引がまだ使えることを、素の SQL と MyBatis の両方で確かめる
            assertThat(jdbc.queryForObject("SELECT 1", Integer.class)).isEqualTo(1);
            auditService.logAction(slip, "POOL_SAVEPOINT_PROBE", null, "pool-proof");
        });

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action='POOL_SAVEPOINT_PROBE'",
                Integer.class, slipId))
                .as("失敗した 1 行の後でも、同じ取引の中で書いた監査ログは残る")
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=?", Integer.class, slipId))
                .as("失敗した長い action の行は入っていない")
                .isEqualTo(1);
    }

    @Test
    @DisplayName("外側の取引が巻き戻れば監査ログも一緒に消える（伝票の無い監査行を残さない）")
    void auditRollsBackWithOuterTransaction() {
        long slipId = probeSlipId();
        Slip slip = Slip.builder().id(slipId).slipNo(999_998).build();

        assertThatThrownBy(() -> new TransactionTemplate(txManager).executeWithoutResult(tx -> {
            auditService.logAction(slip, "POOL_ROLLBACK_PROBE", null, "pool-proof");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=?", Integer.class, slipId))
                    .as("取引の中では見える")
                    .isEqualTo(1);
            throw new IllegalStateException("deliberate outer rollback");
        })).isInstanceOf(IllegalStateException.class).hasMessage("deliberate outer rollback");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=?", Integer.class, slipId))
                .as("巻き戻った操作の監査行は残らない")
                .isEqualTo(0);
    }

    @Test
    @DisplayName("取引の外から呼んでも監査ログは書ける（呼び出し経路が変わっても静かに消えない）")
    void auditOutsideAnyTransactionStillWrites() {
        long slipId = probeSlipId();
        Slip slip = Slip.builder().id(slipId).slipNo(999_997).build();

        auditService.logAction(slip, "POOL_NO_TX_PROBE", null, "pool-proof");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=?", Integer.class, slipId))
                .isEqualTo(1);
    }

    // ====================================================================
    //  SALE の派生（在庫 OUTBOUND・売掛金の出荷）も同じ接続の savepoint（2026-09-25）
    // ====================================================================

    @Test
    @DisplayName("SALE: 残り 1 本でも伝票・在庫出荷・売掛金の出荷が全部できる（派生も 2 本目を要求しない）")
    void saleCreateAndItsDerivationsNeedOnlyOneConnection() throws Exception {
        CountDownLatch held = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        ExecutorService holder = Executors.newSingleThreadExecutor();
        try {
            Future<?> occupying = holder.submit(() -> new TransactionTemplate(txManager).executeWithoutResult(tx -> {
                jdbc.queryForObject("SELECT 1", Integer.class);
                held.countDown();
                try {
                    if (!release.await(20, TimeUnit.SECONDS)) throw new IllegalStateException("release を待ちきれなかった");
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(e);
                }
            }));
            assertThat(held.await(5, TimeUnit.SECONDS)).as("前提: 別スレッドが接続を 1 本握った").isTrue();

            SlipDTO created = slipService.create(saleRequest(true));

            assertThat(count("SELECT count(*) FROM slips WHERE id=?", created.getId())).isEqualTo(1);
            assertThat(count("SELECT count(*) FROM outbound_shipments WHERE slip_id=?", created.getId()))
                    .as("在庫出荷(OUTBOUND)は 1 行 —— REQUIRES_NEW なら 1 秒で取得失敗し、握られて 0 行になる")
                    .isEqualTo(1);
            assertThat(count("SELECT count(*) FROM shipments WHERE slip_id=? AND source='SLIP'", created.getId()))
                    .as("売掛金の派生出荷は 1 行").isEqualTo(1);

            release.countDown();
            occupying.get(10, TimeUnit.SECONDS);
        } finally {
            release.countDown();
            holder.shutdownNow();
            assertThat(holder.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        }
    }

    @Test
    @DisplayName("SALE: 外側の取引が巻き戻れば派生も消える（伝票の無い在庫出荷・売掛金を残さない）")
    void saleDerivationsRollBackWithTheSlip() {
        CreateSlipRequest req = saleRequest(true);
        Long[] slipId = new Long[1];

        assertThatThrownBy(() -> new TransactionTemplate(txManager).executeWithoutResult(tx -> {
            slipId[0] = slipService.create(req).getId();
            throw new IllegalStateException("deliberate outer rollback");
        })).isInstanceOf(IllegalStateException.class).hasMessage("deliberate outer rollback");

        assertThat(slipId[0]).as("前提: 伝票は作られていた").isNotNull();
        assertThat(count("SELECT count(*) FROM slips WHERE id=?", slipId[0])).isZero();
        assertThat(count("SELECT count(*) FROM outbound_shipments WHERE slip_id=?", slipId[0]))
                .as("伝票の無い在庫出荷が残っている（REQUIRES_NEW の形）").isZero();
        assertThat(count("SELECT count(*) FROM shipments WHERE slip_id=?", slipId[0]))
                .as("伝票の無い売掛金の出荷が残っている（REQUIRES_NEW の形）").isZero();
    }

    @Test
    @DisplayName("SALE: 在庫出荷の作成が DB で落ちても伝票は保存され、その後の売掛金の出荷も作れる")
    void saleOutboundFailureKeepsTheSlipAndLaterStatementsWork() {
        // 在庫出荷の明細 INSERT を DB の触発器でわざと落とす。以前は「品目 id 無しの明細が
        // product_id NOT NULL に当たる」ことを失敗の種にしていたが、V170 でその列は NULL 可になり
        // 品目マスタに無い売りも出荷を作るようになった（裁定 110）ので、種を触発器へ移した。
        // savepoint が無ければ PostgreSQL は取引を abort 状態にし、後の売掛金の INSERT も
        // 伝票のコミットも "current transaction is aborted" で全部落ちる。
        jdbc.execute("""
                CREATE OR REPLACE FUNCTION pool_test_fail_outbound_item() RETURNS trigger AS $$
                BEGIN
                  IF NEW.product_name LIKE '在庫出荷を落とす%' THEN
                    RAISE EXCEPTION 'deliberate outbound item failure';
                  END IF;
                  RETURN NEW;
                END $$ LANGUAGE plpgsql""");
        jdbc.execute("CREATE TRIGGER pool_test_fail_outbound_item BEFORE INSERT ON outbound_shipment_items "
                + "FOR EACH ROW EXECUTE FUNCTION pool_test_fail_outbound_item()");
        try {
            SlipDTO created = slipService.create(saleRequest(false));

            assertThat(count("SELECT count(*) FROM slips WHERE id=?", created.getId()))
                    .as("在庫出荷の失敗で伝票ごと消えてはいけない").isEqualTo(1);
            assertThat(count("SELECT count(*) FROM outbound_shipments WHERE slip_id=?", created.getId()))
                    .as("前提: 在庫出荷は本当に失敗している（失敗しない fixture では何も守れない）").isZero();
            assertThat(count("SELECT count(*) FROM shipments WHERE slip_id=? AND source='SLIP'", created.getId()))
                    .as("失敗の後の売掛金の出荷は作れている＝取引は abort 状態になっていない").isEqualTo(1);
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS pool_test_fail_outbound_item ON outbound_shipment_items");
            jdbc.execute("DROP FUNCTION IF EXISTS pool_test_fail_outbound_item()");
        }
    }

    private int count(String sql, Long id) {
        Integer n = jdbc.queryForObject(sql, Integer.class, id);
        return n == null ? 0 : n;
    }

    /** @param withProductId false なら品目 id を付けず、名前を「在庫出荷を落とす…」にする（触発器の的） */
    private CreateSlipRequest saleRequest(boolean withProductId) {
        Customer buyer = new Customer();
        buyer.setName("プール検証買主" + UUID.randomUUID().toString().substring(0, 8));
        buyer.setPlateNo("9997");
        customerMapper.insert(buyer);

        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        if (withProductId) {
            Product product = Product.builder().name("プール検証品目" + UUID.randomUUID().toString().substring(0, 8))
                    .unit("kg").unitPrice(new BigDecimal("40")).dustRate(BigDecimal.ZERO).category("鉄").build();
            productMapper.insert(product);
            item.setProductId(product.getId());
            item.setProductName(product.getName());
        } else {
            item.setProductName("在庫出荷を落とす" + UUID.randomUUID().toString().substring(0, 8));
        }
        item.setGrossWeight(new BigDecimal("100.0"));
        item.setUnitPrice(new BigDecimal("40"));

        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(buyer.getId());
        req.setCustomerName(buyer.getName());
        req.setPlateNo(buyer.getPlateNo());
        req.setOperatorName("プール検証操作員");
        req.setSlipType("SALE");
        req.setPaymentMethod("TRANSFER");
        req.setSkipNotification(true);
        req.setItems(List.of(item));
        return req;
    }

    /** slips に実在しない id（slip_audit_log に FK は無いので監査行だけで検査できる） */
    private static long probeSlipId() {
        return 900_000_000L + Math.floorMod(UUID.randomUUID().hashCode(), 90_000_000);
    }

    private CreateSlipRequest purchaseRequest() {
        Customer customer = new Customer();
        customer.setName("プール検証客");
        customer.setPlateNo("9998");
        customerMapper.insert(customer);

        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("鉄くず");
        item.setGrossWeight(new BigDecimal("100.0"));
        item.setUnitPrice(new BigDecimal("40"));

        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(customer.getId());
        req.setCustomerName(customer.getName());
        req.setPlateNo(customer.getPlateNo());
        req.setOperatorName("プール検証操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setSkipNotification(true);
        req.setItems(List.of(item));
        return req;
    }
}
