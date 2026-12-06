package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.service.DuplicateCustomerWorkbenchService;
import com.scrapmetalrecycling.service.DuplicateCustomerWorkbenchService.Approval;
import com.scrapmetalrecycling.service.DuplicateCustomerWorkbenchService.Confidence;
import com.scrapmetalrecycling.service.DuplicateCustomerWorkbenchService.ExecuteResult;
import com.scrapmetalrecycling.service.DuplicateCustomerWorkbenchService.Group;
import com.scrapmetalrecycling.service.DuplicateCustomerWorkbenchService.Kind;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 重複客户工作台 W1 を実 DB で端から端まで（大王 2026-10-10）。
 * G2 同証件・G3 同登録番号・G1 同車号＋姓の検出、groupKey 漂移の跳ばし、控え表の行数照合（負向）、勾選、
 * 証件の「面ごとに 1 枚が残す档案へ・余りは統合元に残る」、F3 の付け替え（預かり証件の id だけ・社名点検の 2 場合）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 重複客户工作台 W1（実 DB）")
class DuplicateCustomerWorkbenchIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired CustomerMergeService mergeService;
    @MockitoSpyBean DuplicateCustomerWorkbenchService workbench;
    @Autowired JdbcTemplate jdbc;

    private static final String ADMIN = "管理員テスト";

    private Customer customer(String name, String plateNo, String invoice, LocalDate birth, String phone) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plateNo);
        c.setBirthDate(birth);
        c.setPhone(phone);
        c.setInvoiceRegistration(invoice);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private void slip(Customer c) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("工作台テスト銅");
        item.setGrossWeight(new BigDecimal("10"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(BigDecimal.valueOf(100));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        slipService.create(req);
    }

    private void idDoc(Customer c, String side, String name, LocalDate birth, String docNo, String type) {
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, id_name, id_birth_date, "
                        + "doc_no, doc_type, created_at, ocr_status) VALUES (?, ?, 'image/png', 1, repeat(?, 64), ?, 'UPLOAD', ?, ?, ?, ?, ?, 'DONE')",
                c.getId(), side, side.equals("FRONT") ? "1" : "2", new byte[]{1}, name, birth, docNo, type, LocalDateTime.now());
    }

    private static String uniq() { return UUID.randomUUID().toString().replace("-", "").substring(0, 8); }

    private Group groupWith(Kind kind, Customer... members) {
        List<Long> want = new ArrayList<>();
        for (Customer m : members) want.add(m.getId());
        return workbench.plan().groups().stream().filter(g -> g.kind() == kind
                && g.members().stream().map(DuplicateCustomerWorkbenchService.Member::id).toList().containsAll(want)
                && g.members().size() == want.size()).findFirst().orElse(null);
    }

    private ExecuteResult run(Group g, Long target, Map<String, Long> picks) {
        return workbench.execute(List.of(new Approval(g.groupKey(), target, picks)), ADMIN);
    }

    /** その客の customer_events（CONTACT_INFO_CHANGE）のうち、指定項目の内容 */
    private List<String> events(Customer c, String field) {
        return jdbc.queryForList("SELECT event_content FROM customer_events WHERE customer_id = ? AND event_type = 'CONTACT_INFO_CHANGE' "
                + "AND event_content LIKE ? ORDER BY id", String.class, c.getId(), "%\"field\":\"" + field + "\"%");
    }

    private Long mergedInto(Customer c) {
        return jdbc.queryForObject("SELECT merged_into_customer_id FROM customers WHERE id = ?", Long.class, c.getId());
    }

    // ───────────── G2 ─────────────

    // ───────────── 同規範化名＋同車号（G4） ─────────────

    @Test
    @DisplayName("G4: 名前の書き方だけ違う（空白／旧字体）＋同じ車号 → 高信度の組。残す档案は情報がいちばん多い方、統一名は証明書OCR名→なければ空白つきの写法")
    void sameNormalizedNameAndPlateIsAHighConfidenceGroupWithUnifiedName() {
        String u = uniq();
        Customer a = customer("斎藤" + u + "悠平", "8161", null, null, null);          // 空白なし・情報少ない
        Customer b = customer("斎藤" + u + " 悠平", "8161", null, null, "090-1111-2222"); // 空白あり・電話あり
        Group g = groupWith(Kind.SAME_NAME_PLATE, a, b);
        assertThat(g).as("名前の空白だけ違う 2 档が組になる").isNotNull();
        assertThat(g.confidence()).isEqualTo(Confidence.HIGH);
        assertThat(g.defaultTargetId()).as("情報が多い方（電話あり）を残す").isEqualTo(b.getId());
        assertThat(g.unifiedName()).as("空白つきの写法").isEqualTo("斎藤" + u + " 悠平");

        // 旧字体＋証件OCR名: 証件の写法が統一名
        Customer c = customer("髙草木" + u + " 敬", "8162", null, null, null);
        Customer d = customer("高草木" + u + " 敬", "8162", null, null, null);
        idDoc(c, "FRONT", "髙草木" + u + " 敬", LocalDate.of(1980, 1, 1), "9" + uniq().replaceAll("[^0-9]", "3") + "00555", "運転免許証");
        Group g2 = groupWith(Kind.SAME_NAME_PLATE, c, d);
        assertThat(g2).isNotNull();
        assertThat(g2.unifiedName()).as("証明書OCR名があればそれ").isEqualTo("髙草木" + u + " 敬");
    }

    @Test
    @DisplayName("G4: 一方の名前が他方の前置き（姓だけ・名が途中まで・語の境目なし）＋同じ車号 → 要確認（MANUAL）の組。統一名は長い方の名前のまま（姓／名の境の空白は推測して足さない）")
    void namePrefixWithSamePlateIsAManualGroupWithSpacedUnifiedName() {
        String u = uniq();
        Customer shortOne = customer("元木" + u, "8191", null, null, null);               // 姓だけ
        Customer fullOne = customer("元木" + u + "真一", "8191", null, null, "090-7777-8888"); // 空白のない全名
        Group g = groupWith(Kind.SAME_NAME_PLATE, shortOne, fullOne);
        assertThat(g).as("前置き関係＋同車号が組になる").isNotNull();
        assertThat(g.confidence()).as("語の境目が分からないので人が確かめる").isEqualTo(Confidence.MANUAL);
        assertThat(g.defaultTargetId()).isEqualTo(fullOne.getId());
        assertThat(g.unifiedName()).as("空白は推測して足さない").isEqualTo("元木" + u + "真一");
        ExecuteResult r = run(g, null, Map.of());
        assertThat(r.merged()).as("結果 %s", r).isEqualTo(1);
        assertThat(customerMapper.selectById(fullOne.getId()).getName()).isEqualTo("元木" + u + "真一");
    }

    @Test
    @DisplayName("G4: 同名でも車号が違う／車牌の各項が矛盾する／法人は組にしない")
    void sameNamePlateDoesNotGroupDifferentPeople() {
        String u = uniq();
        Customer a = customer("佐々木" + u + "拓哉", "8171", null, null, null);
        Customer b = customer("佐々木" + u + " 拓哉", "8172", null, null, null);        // 車号が違う
        assertThat(groupWith(Kind.SAME_NAME_PLATE, a, b)).isNull();
        Customer c = customer("山本" + u + "一郎", "8173", null, null, null);
        Customer d = customer("山本" + u + " 一郎", "8173", null, null, null);
        jdbc.update("UPDATE customers SET plate_region = '湘南', region = '湘南' WHERE id = ?", c.getId());
        jdbc.update("UPDATE customers SET plate_region = '横浜', region = '横浜' WHERE id = ?", d.getId());
        assertThat(groupWith(Kind.SAME_NAME_PLATE, c, d)).as("地名が違えば別の車").isNull();
        Customer e = customer("株式会社試験" + u, "8174", null, null, null);
        Customer f = customer("株式会社 試験" + u, "8174", null, null, null);
        assertThat(groupWith(Kind.SAME_NAME_PLATE, e, f)).as("法人は対象外").isNull();
    }

    @Test
    @DisplayName("G4 実行: 統合後、残す档案の名前が統一名になり、旧い名前は旧名に残り、伝票は集まる。字段の旧→新が customer_events に残る")
    void executingTheNamePlateGroupAppliesTheUnifiedNameAndKeepsTheOldOne() {
        String u = uniq();
        Customer a = customer("安達" + u + "英一", "8181", null, null, null);
        Customer b = customer("安達" + u + " 英一", "8181", null, null, "080-3333-4444");
        slip(a); slip(a); slip(b);
        Group g = groupWith(Kind.SAME_NAME_PLATE, a, b);
        assertThat(g).isNotNull();
        ExecuteResult r = run(g, null, Map.of());
        assertThat(r.merged()).as("結果 %s", r).isEqualTo(1);
        Customer keep = customerMapper.selectById(b.getId());
        assertThat(keep.getName()).isEqualTo("安達" + u + " 英一");
        assertThat(mergedInto(a)).isEqualTo(b.getId());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, b.getId())).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, a.getId())).isZero();

        // 残す档案の名前が統一名と違う場合（空白なしの方が情報多い）: 統一名へ直り、旧い名前が旧名に残る
        Customer c = customer("須藤" + u + " 靖俊", "8182", null, null, null);
        Customer d = customer("須藤" + u + "靖俊", "8182", null, null, "090-5555-6666");
        ExecuteResult r2 = run(groupWith(Kind.SAME_NAME_PLATE, c, d), null, Map.of());
        assertThat(r2.merged()).as("結果 %s", r2).isEqualTo(1);
        assertThat(customerMapper.selectById(d.getId()).getName()).as("統一名（空白つき）").isEqualTo("須藤" + u + " 靖俊");
        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?", String.class, d.getId()))
                .contains("須藤" + u + "靖俊");
        assertThat(events(customerMapper.selectById(d.getId()), "name")).hasSize(1);
    }


    @Test
    @DisplayName("既に別の合併で退役した行が同じ一意キーを占めていても、新しい合併（名前＋車牌五項の勾選）は通る（原 海斗 #37149←#47187 済み・#46618 を並入、の同型）")
    void anEarlierMergedRowHoldingTheKeyDoesNotBlockAnotherMerge() {
        // 本番と同じ「旧い定義の索引」を先に立て、V149 の本文を流して置き換わることを確かめてから合併する
        // （DataInitializer が新しい述語で作る環境では、移行の効果を見ずに通ってしまうため）
        jdbc.execute("DROP INDEX IF EXISTS uk_customer_plate_full");
        jdbc.execute("CREATE UNIQUE INDEX uk_customer_plate_full ON customers (COALESCE(plate_region,''), COALESCE(plate_class,''), "
                + "COALESCE(plate_kana,''), COALESCE(plate_no,''), name) WHERE plate_no IS NOT NULL AND plate_no <> ''");
        try {
            jdbc.execute(new String(new org.springframework.core.io.ClassPathResource("db/migration/V149__customer_plate_key_live_rows_only.sql")
                    .getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
        assertThat(jdbc.queryForObject("SELECT indexdef FROM pg_indexes WHERE indexname = 'uk_customer_plate_full'", String.class))
                .as("V149 で述語に merged_into_customer_id IS NULL が入る").contains("merged_into_customer_id IS NULL");
        String no = "9" + uniq().replaceAll("[^0-9]", "4") + "00987";
        LocalDate birth = LocalDate.of(1992, 9, 10);
        String u = uniq();
        String full = "原" + u + " 海斗";
        Customer target = customer("原" + u, "8151", null, null, null);                 // 残す档案: 姓だけ・車牌詳細なし
        Customer earlier = customer(full, "8151", null, null, null);                    // 以前の合併で退役済み（今回の組には入らない）
        jdbc.update("UPDATE customers SET plate_region = '湘南', region = '湘南', plate_class = '364', plate_kana = 'み' WHERE id = ?", earlier.getId());
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", target.getId(), earlier.getId());
        Customer source = customer(full, "8152", null, null, null);                     // 今回の統合元: 同名・同じ車牌詳細・別の車号
        jdbc.update("UPDATE customers SET plate_region = '湘南', region = '湘南', plate_class = '364', plate_kana = 'み' WHERE id = ?", source.getId());
        idDoc(target, "FRONT", "原 海斗", birth, no, "運転免許証");
        idDoc(source, "FRONT", "原 海斗", birth, no, "運転免許証");
        Group g = groupWith(Kind.SAME_DOCUMENT, target, source);
        assertThat(g).isNotNull();

        ExecuteResult r = run(g, null, Map.of("name", source.getId(), "plateDetail", source.getId()));
        assertThat(r.merged()).as("結果 %s", r).isEqualTo(1);
        Map<String, Object> row = jdbc.queryForMap("SELECT name, plate_region, plate_class, plate_kana, plate_no FROM customers WHERE id = ?", target.getId());
        assertThat(row.get("name")).isEqualTo(full);
        assertThat(row.get("plate_kana")).isEqualTo("み");
        assertThat(row.get("plate_no")).isEqualTo("8151");
        assertThat(mergedInto(source)).isEqualTo(target.getId());
        assertThat(mergedInto(earlier)).as("以前に退役した行はそのまま").isEqualTo(target.getId());
    }


    @Test
    @DisplayName("G2: 勾選なしの空欄補完（残档の車牌三項が空・同名の統合元に値あり）でも、補完で残档が退役行と同じ一意キーになる前に車号が外れて合併が通る")
    void fillEmptyPlateDetailFromASameNameSourceDoesNotCollide() {
        String no = "9" + uniq().replaceAll("[^0-9]", "5") + "00789";
        LocalDate birth = LocalDate.of(1985, 7, 8);
        String name = "同名" + uniq();
        // 同名・同じ車号。車牌三項ありの行を先に作り（同じキーにならない）、車牌三項が空の残档を後から作る（番号が大きい方が統合元になるので逆順）
        Customer target = customer(name, "8141", null, null, null);   // 車牌三項が空
        jdbc.update("UPDATE customers SET plate_no = '8142' WHERE id = ?", target.getId()); // 一旦ずらす
        Customer source = customer(name, "8141", null, null, null);
        jdbc.update("UPDATE customers SET plate_region = '大分', region = '大分', plate_class = '400', plate_kana = 'つ' WHERE id = ?", source.getId());
        jdbc.update("UPDATE customers SET plate_no = '8141' WHERE id = ?", target.getId()); // 空の残档を同じ車号へ戻す（キーは車牌三項が違うので別物）
        idDoc(target, "FRONT", "同名 太郎", birth, no, "運転免許証");
        idDoc(source, "FRONT", "同名 太郎", birth, no, "運転免許証");
        Group g = groupWith(Kind.SAME_DOCUMENT, target, source);
        assertThat(g).isNotNull();

        ExecuteResult r = run(g, null, Map.of());
        assertThat(r.merged()).as("結果 %s", r).isEqualTo(1);
        Map<String, Object> row = jdbc.queryForMap("SELECT plate_region, plate_class, plate_kana, plate_no FROM customers WHERE id = ?", target.getId());
        assertThat(row.get("plate_region")).as("空欄は統合元の値で補われる").isEqualTo("大分");
        assertThat(row.get("plate_class")).isEqualTo("400");
        assertThat(row.get("plate_kana")).isEqualTo("つ");
        assertThat(row.get("plate_no")).isEqualTo("8141");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id = ?", String.class, source.getId()))
                .as("退役行の車号キーは解放されている").isNull();
    }


    @Test
    @DisplayName("G2: 統合元の名前＋車牌五項を勾選で採ると、退役した統合元が同じ一意キー（uk_customer_plate_full）を占めていても合併が通る（原 海斗／森 忠男 の同型）")
    void picksOfNameAndPlateDetailDoNotCollideWithTheRetiredSourcesKey() {
        String no = "9" + uniq().replaceAll("[^0-9]", "6") + "00456";
        LocalDate birth = LocalDate.of(1990, 5, 6);
        String u = uniq();
        Customer target = customer("原" + u, "8131", null, null, null);            // 姓だけ・車牌詳細なし
        Customer source = customer("原" + u + " 海斗", "8131", null, null, null);  // 全名・車牌詳細あり・同じ車号
        jdbc.update("UPDATE customers SET plate_region = '湘南', region = '湘南', plate_class = '364', plate_kana = 'み' WHERE id = ?", source.getId());
        idDoc(target, "FRONT", "原 海斗", birth, no, "運転免許証");
        idDoc(source, "FRONT", "原 海斗", birth, no, "運転免許証");
        Group g = groupWith(Kind.SAME_DOCUMENT, target, source);
        assertThat(g).isNotNull();

        ExecuteResult r = run(g, null, Map.of("name", source.getId(), "plateDetail", source.getId()));
        assertThat(r.merged()).as("結果 %s", r).isEqualTo(1);
        Map<String, Object> row = jdbc.queryForMap("SELECT name, plate_region, plate_class, plate_kana, plate_no FROM customers WHERE id = ?", target.getId());
        assertThat(row.get("name")).isEqualTo(source.getName());
        assertThat(row.get("plate_region")).isEqualTo("湘南");
        assertThat(row.get("plate_class")).isEqualTo("364");
        assertThat(row.get("plate_kana")).isEqualTo("み");
        assertThat(row.get("plate_no")).as("残す档案の車号は保たれる").isEqualTo("8131");
        assertThat(mergedInto(source)).isEqualTo(target.getId());
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id = ?", String.class, source.getId()))
                .as("退役行の車号だけが外れる（元の値は控え表／former_identities に残る）").isNull();
    }


    @Test
    @DisplayName("G2 同じ種類・同じ番号の証明書 → 高信度の組。既定の残す档案は番号が小さい方。伝票は集まり、同じ面の証明書は統合元に余る")
    void sameDocumentNumberIsAHighConfidenceGroupAndMergesKeepingTheOldestId() {
        String no = "9" + uniq().replaceAll("[^0-9]", "7") + "00123";
        LocalDate birth = LocalDate.of(1975, 3, 4);
        Customer a = customer("証明書A" + uniq(), "8101", null, null, null);
        Customer b = customer("証明書B" + uniq(), "8102", null, null, "090-1111-2222");
        Customer other = customer("証明書C" + uniq(), "8103", null, null, null);
        slip(a); slip(b); slip(b);
        idDoc(a, "FRONT", "山田 太郎", birth, no, "運転免許証");
        idDoc(b, "FRONT", "山田 太郎", birth, no, "運転免許証");
        idDoc(b, "BACK", null, null, null, "運転免許証");
        idDoc(other, "FRONT", "別人 一郎", LocalDate.of(1990, 1, 1), no.substring(1) + "5", "運転免許証");

        Group g = groupWith(Kind.SAME_DOCUMENT, a, b);
        assertThat(g).as("同じ証明書番号の 2 人が組になる").isNotNull();
        assertThat(g.confidence()).isEqualTo(Confidence.HIGH);
        assertThat(g.defaultTargetId()).as("既定は番号の小さい方（大王 Q-14 の規則を G2 にも）").isEqualTo(a.getId());
        assertThat(g.documentsStayingBehind()).as("FRONT が 2 枚→1 枚は統合元に余る").isEqualTo(1);
        assertThat(workbench.plan().groups()).as("陰性対照: 別の番号の人は組にならない")
                .noneMatch(x -> x.members().stream().anyMatch(m -> m.id() == other.getId()));

        ExecuteResult r = run(g, null, Map.of());
        assertThat(r.merged()).isEqualTo(1);
        assertThat(r.results().get(0).readback().ok()).isTrue();
        assertThat(r.results().get(0).outcome()).isEqualTo(DuplicateCustomerWorkbenchService.Outcome.MERGED);
        assertThat(mergedInto(b)).isEqualTo(a.getId());
        assertThat(mergedInto(a)).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, a.getId())).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id = ?", String.class, a.getId()))
                .as("残す档案の空欄は統合元の値で補う").isEqualTo("090-1111-2222");
        assertThat(events(a, "phone")).as("自動の空欄補完も旧→新で customer_events に残る").hasSize(1);
        assertThat(events(a, "phone").get(0)).contains("\"from\":\"\"").contains("090-1111-2222").contains("\"source\":\"DUP_WORKBENCH\"");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id = ?", Integer.class, a.getId()))
                .as("FRONT は元から 1 枚＋BACK が移る").isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id = ?", Integer.class, b.getId()))
                .as("余った FRONT は統合元に残る（消えない）").isEqualTo(1);
        assertThat(r.results().get(0).readback().documentsLeftOnSources()).isEqualTo(1);
        // バッチ記録と控え表
        Map<String, Object> batch = jdbc.queryForMap("SELECT * FROM customer_merge_batches WHERE id = ?", r.batchId());
        assertThat(batch.get("operator_name")).isEqualTo(ADMIN);
        assertThat(batch.get("merged_count")).isEqualTo(1);
        assertThat(batch.get("finished_at")).isNotNull();
        for (String t : List.of("customers_dup_backup_", "slips_dup_backup_", "customer_id_documents_dup_backup_", "customer_contacts_dup_backup_",
                "customer_id_document_intake_dup_backup_", "payments_dup_backup_", "invoices_dup_backup_", "shipments_dup_backup_")) {
            assertThat(jdbc.queryForObject("SELECT count(*) FROM information_schema.tables WHERE table_name = ?", Integer.class, t + r.backupSuffix()))
                    .as("控え表 " + t).isEqualTo(1);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips_dup_backup_" + r.backupSuffix() + " WHERE customer_id = ?", Integer.class, b.getId()))
                .as("控えには移す前の客番号が残る").isEqualTo(2);
    }

    @Test
    @DisplayName("G2 生年月日＋氏名だけが同じ → 要人工（批量に入れない）／法人と個人の混在も要人工")
    void sameBirthdateAndNameWithDifferentDocNumbersIsManual() {
        LocalDate birth = LocalDate.of(1966, 6, 6);
        String name = "人工" + uniq();
        Customer a = customer(name, "8111", null, null, null);
        Customer b = customer(name + "2", "8112", null, null, null);
        idDoc(a, "FRONT", name + " 次郎", birth, null, "運転免許証");
        idDoc(b, "FRONT", name + "次郎", birth, null, "運転免許証");
        Group g = groupWith(Kind.SAME_DOCUMENT, a, b);
        assertThat(g).isNotNull();
        assertThat(g.confidence()).isEqualTo(Confidence.MANUAL);
    }

    // ───────────── G3 ─────────────

    @Test
    @DisplayName("G3 同じ登録番号: 名前も同じなら高信度・違えば要人工。勾選した項目だけ統合元の値になり、旧名は残る")
    void sameInvoiceNumberAndPicks() {
        String inv = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getMostSignificantBits()) % 10_000_000_000_000L);
        String inv2 = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getLeastSignificantBits()) % 10_000_000_000_000L);
        String base = "仁和" + uniq();
        Customer same1 = customer(base, "8121", inv, null, null);
        Customer same2 = customer(base, "8122", inv, null, null);
        Customer diff1 = customer("本店" + uniq(), "8123", inv2, null, "03-0000-0001");
        Customer diff2 = customer("支店" + uniq(), "8124", inv2, null, "03-0000-0002");
        assertThat(groupWith(Kind.SAME_INVOICE, same1, same2).confidence()).isEqualTo(Confidence.HIGH);
        Group manual = groupWith(Kind.SAME_INVOICE, diff1, diff2);
        assertThat(manual.confidence()).isEqualTo(Confidence.MANUAL);

        String oldName = diff1.getName();
        ExecuteResult r = run(manual, null, Map.of("name", diff2.getId(), "phone", diff2.getId()));
        assertThat(r.merged()).isEqualTo(1);
        Map<String, Object> row = jdbc.queryForMap("SELECT name, phone FROM customers WHERE id = ?", diff1.getId());
        assertThat(row.get("name")).as("勾選した名前は統合元の値").isEqualTo(diff2.getName());
        assertThat(row.get("phone")).as("勾選した電話は埋まっていても統合元の値で上書き").isEqualTo("03-0000-0002");
        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?", String.class, diff1.getId()))
                .as("旧い名前は旧名として残る").contains(oldName);
        assertThat(events(diff1, "phone")).as("勾選で上書きした電話は 旧→新 が残る").hasSize(1);
        assertThat(events(diff1, "phone").get(0)).contains("03-0000-0001").contains("03-0000-0002");
        assertThat(events(diff1, "name").get(0)).contains(oldName).contains(diff2.getName());
    }

    @Test
    @DisplayName("🔴 登録番号を勾選で上書きすると 旧→新・状態・照会日時が customer_events に残る（税務に効く値の追跡）")
    void overwritingTheInvoiceNumberLeavesAnAuditTrail() {
        String no = "8" + uniq().replaceAll("[^0-9]", "5") + "00987";
        LocalDate birth = LocalDate.of(1971, 7, 7);
        String invA = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getMostSignificantBits()) % 10_000_000_000_000L);
        String invB = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getLeastSignificantBits()) % 10_000_000_000_000L);
        Customer a = customer("登番A" + uniq(), "8221", invA, null, null);
        Customer b = customer("登番B" + uniq(), "8222", invB, null, null);
        jdbc.update("UPDATE customers SET invoice_registration_status = 'UNVERIFIED' WHERE id = ?", a.getId());
        jdbc.update("UPDATE customers SET invoice_registration_status = 'VERIFIED_REGISTERED', invoice_registration_verification_source = 'NTA_API', invoice_registration_verified_at = ? WHERE id = ?",
                Timestamp.valueOf(LocalDateTime.of(2026, 10, 1, 8, 0)), b.getId());
        idDoc(a, "FRONT", "登番 太郎", birth, no, "運転免許証");
        idDoc(b, "FRONT", "登番 太郎", birth, no, "運転免許証");
        Group g = groupWith(Kind.SAME_DOCUMENT, a, b);
        assertThat(run(g, null, Map.of("invoiceRegistration", b.getId())).merged()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT invoice_registration FROM customers WHERE id = ?", String.class, a.getId())).isEqualTo(invB);
        assertThat(events(a, "invoiceRegistration").get(0)).contains(invA).contains(invB);
        assertThat(events(a, "invoiceRegistrationStatus").get(0)).contains("\"from\":\"UNVERIFIED\"").contains("\"to\":\"VERIFIED_REGISTERED\"");
        assertThat(events(a, "invoiceRegistrationVerifiedAt")).hasSize(1);
    }

    @Test
    @DisplayName("merge が持ち込む証明書の種類・番号も事件に残る。番号は全桁を出さず伏せ字（E1 と同じ IdDocumentMask）")
    void carriedIdDocumentTypeAndMaskedNumberAreRecorded() {
        String inv = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getMostSignificantBits()) % 10_000_000_000_000L);
        Customer a = customer("持込A" + uniq(), "8231", inv, null, null);
        Customer b = customer("持込B" + uniq(), "8232", inv, null, null);
        jdbc.update("UPDATE customers SET id_document_type = '運転免許証', id_document_no = 'AB987654321012' WHERE id = ?", b.getId());
        Group g = groupWith(Kind.SAME_INVOICE, a, b);
        assertThat(run(g, null, Map.of()).merged()).isEqualTo(1);
        assertThat(events(a, "idDocumentType").get(0)).contains("運転免許証");
        String noEvent = events(a, "idDocumentNo").get(0);
        assertThat(noEvent).as("番号は事件に伏せ字で残る").doesNotContain("AB987654321012").contains("1012");
    }

    @Test
    @DisplayName("勾選なしなら残す档案の埋まっている値は触らない（電話は残す档案のまま）")
    void withoutPicksTheTargetValuesAreKept() {
        String inv = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getMostSignificantBits()) % 10_000_000_000_000L);
        Customer a = customer("保持" + uniq(), "8131", inv, null, "03-1111-1111");
        Customer b = customer("保持" + uniq(), "8132", inv, null, "03-2222-2222");
        Group g = groupWith(Kind.SAME_INVOICE, a, b);
        assertThat(run(g, null, Map.of()).merged()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id = ?", String.class, a.getId())).isEqualTo("03-1111-1111");
        assertThat(events(a, "phone")).as("変わっていない項目の事件は作らない").isEmpty();
    }

    @Test
    @DisplayName("操作員が残す档案を別の成員に換えられる（番号の大きい方を残す）／成員でない番号は実行しない")
    void theOperatorMayChooseAnotherTarget() {
        String inv = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getMostSignificantBits()) % 10_000_000_000_000L);
        Customer a = customer("換え" + uniq(), "8141", inv, null, null);
        Customer b = customer("換え" + uniq(), "8142", inv, null, null);
        Customer stranger = customer("他人" + uniq(), "8143", null, null, null);
        Group g = groupWith(Kind.SAME_INVOICE, a, b);
        ExecuteResult bad = run(g, stranger.getId(), Map.of());
        assertThat(bad.merged()).isZero();
        assertThat(bad.results().get(0).note()).contains("成員ではない");
        assertThat(mergedInto(a)).isNull();
        assertThat(run(g, b.getId(), Map.of()).merged()).isEqualTo(1);
        assertThat(mergedInto(a)).isEqualTo(b.getId());
        assertThat(mergedInto(b)).isNull();
    }

    // ───────────── G1 ─────────────

    @Test
    @DisplayName("G1 同車号の姓だけ＋全名は #661 の組をそのまま使い、番号の小さい老档案が残る")
    void plateSurnameGroupsReuseTheExistingPlan() {
        String s = "霜" + uniq().replaceAll("[0-9a-f]", "").length();
        String surname = "霜工" + uniq().substring(0, 4).replaceAll("[0-9a-f]", "あ");
        Customer old = customer(surname, "8151", null, null, null);
        Customer full = customer(surname + " 直輝", "8151", null, LocalDate.of(1980, 1, 2), null);
        slip(old); slip(full);
        Group g = groupWith(Kind.PLATE_SURNAME, old, full);
        assertThat(g).isNotNull();
        assertThat(g.confidence()).isEqualTo(Confidence.HIGH);
        assertThat(g.defaultTargetId()).isEqualTo(old.getId());
        ExecuteResult r = run(g, null, Map.of());
        assertThat(r.merged()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, old.getId())).isEqualTo(surname + " 直輝");
        assertThat(mergedInto(full)).isEqualTo(old.getId());
    }

    @Test
    @DisplayName("同じ車号・同じ姓に別々の全名（家族かもしれない）は組にせず、読み取り専用の区へ出す。成員に支払条件・前払・買掛件数が付く")
    void ambiguousFamilyGroupsAreReadOnlyAndMembersCarryPaymentTerms() {
        String surname = "森工" + uniq().substring(0, 4).replaceAll("[0-9a-f]", "い");
        Customer old = customer(surname, "8211", null, null, null);
        Customer a = customer(surname + " 太郎", "8211", null, null, null);
        Customer b = customer(surname + " 花子", "8211", null, null, null);
        jdbc.update("UPDATE customers SET default_payment_method = 'MONTHLY', closing_day = 20 WHERE id = ?", old.getId());
        jdbc.update("INSERT INTO customer_prepaid_balances (customer_id, balance, updated_at) VALUES (?, 1500, ?)", old.getId(), LocalDateTime.now());
        DuplicateCustomerWorkbenchService.Plan plan = workbench.plan();
        assertThat(plan.groups()).noneMatch(g -> g.members().stream().anyMatch(m -> m.id() == old.getId()));
        DuplicateCustomerWorkbenchService.ReadOnlyGroup ro = plan.readOnly().stream()
                .filter(x -> x.members().stream().anyMatch(m -> m.id() == old.getId())).findFirst().orElse(null);
        assertThat(ro).as("家族かもしれない組は読み取り専用で出る").isNotNull();
        assertThat(ro.reason()).contains("別々の全名");
        DuplicateCustomerWorkbenchService.Member m = ro.members().stream().filter(x -> x.id() == old.getId()).findFirst().orElseThrow();
        assertThat(m.defaultPaymentMethod()).isEqualTo("MONTHLY");
        assertThat(m.closingDay()).isEqualTo(20);
        assertThat(m.prepaidBalance()).isEqualByComparingTo("1500");
        assertThat(m.openPayables()).isZero();
    }

    // ───────────── 守り ─────────────

    @Test
    @DisplayName("🔴 プレビュー後に成員が変わった組は実行しない（groupKey 漂移）。変えていない組は通る")
    void driftedGroupIsSkippedNotExecuted() {
        String inv = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getMostSignificantBits()) % 10_000_000_000_000L);
        Customer a = customer("漂移" + uniq(), "8161", inv, null, null);
        Customer b = customer("漂移" + uniq(), "8162", inv, null, null);
        Group g = groupWith(Kind.SAME_INVOICE, a, b);
        jdbc.update("UPDATE customers SET phone = '03-9999-9999', updated_at = ? WHERE id = ?", Timestamp.valueOf(LocalDateTime.now()), b.getId());

        ExecuteResult r = run(g, null, Map.of());
        assertThat(r.merged()).isZero();
        assertThat(r.skipped()).isEqualTo(1);
        assertThat(r.results().get(0).note()).contains("プレビュー後に変わった");
        assertThat(r.results().get(0).outcome()).isEqualTo(DuplicateCustomerWorkbenchService.Outcome.SKIPPED);
        assertThat(mergedInto(b)).as("何も動いていない").isNull();
        assertThat(groupWith(Kind.SAME_INVOICE, a, b)).as("数え直せば新しい groupKey で再び出る").isNotNull();
    }

    @Test
    @DisplayName("🔴 計画の数え直しの後・事務に入る直前に成員が変わっても、ロック後の再照合で止まる（実行しない）")
    void changeBetweenReplanAndTransactionIsCaughtUnderTheLock() {
        String inv = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getMostSignificantBits()) % 10_000_000_000_000L);
        Customer a = customer("隙間" + uniq(), "8241", inv, null, null);
        Customer b = customer("隙間" + uniq(), "8242", inv, null, null);
        Group g = groupWith(Kind.SAME_INVOICE, a, b);
        Mockito.doAnswer(x -> {
            jdbc.update("UPDATE customers SET phone = '03-5555-5555', updated_at = ? WHERE id = ?", Timestamp.valueOf(LocalDateTime.now()), b.getId());
            return null;
        }).when(workbench).beforeGroupExecuted(Mockito.anyString());
        ExecuteResult r = run(g, null, Map.of());
        assertThat(r.merged()).isZero();
        assertThat(r.results().get(0).outcome()).isEqualTo(DuplicateCustomerWorkbenchService.Outcome.SKIPPED);
        assertThat(r.results().get(0).note()).contains("ロックを取った時点");
        assertThat(mergedInto(b)).isNull();
    }

    @Test
    @DisplayName("🔴 控え表の行数が元と合わなければ 1 組も実行しない（負向）")
    void aShortBackupStopsTheWholeBatch() {
        String inv = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getMostSignificantBits()) % 10_000_000_000_000L);
        Customer a = customer("控え" + uniq(), "8171", inv, null, null);
        Customer b = customer("控え" + uniq(), "8172", inv, null, null);
        slip(b);
        Group g = groupWith(Kind.SAME_INVOICE, a, b);
        Mockito.doAnswer(inv2 -> {
            String suffix = inv2.getArgument(0);
            jdbc.update("DELETE FROM slips_dup_backup_" + suffix);   // 控えの伝票行を消す＝行数が元と合わなくなる
            return null;
        }).when(workbench).afterBackupCreated(Mockito.anyString());

        assertThatThrownBy(() -> run(g, null, Map.of())).isInstanceOf(IllegalStateException.class).hasMessageContaining("控え表の行数");
        assertThat(mergedInto(b)).as("1 組も実行していない").isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, b.getId())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT note FROM customer_merge_batches ORDER BY id DESC LIMIT 1", String.class)).contains("控え");
    }

    @Test
    @DisplayName("1 回の上限（50 組）を超えた承認は拒否・勾選の指定が不正な組は実行しない")
    void batchLimitAndInvalidPicks() {
        List<Approval> many = new ArrayList<>();
        for (int i = 0; i < DuplicateCustomerWorkbenchService.MAX_GROUPS_PER_BATCH + 1; i++) many.add(new Approval("k" + i, null, Map.of()));
        assertThatThrownBy(() -> workbench.execute(many, ADMIN)).isInstanceOf(IllegalArgumentException.class);

        String inv = "T" + String.format("%013d", Math.abs(UUID.randomUUID().getMostSignificantBits()) % 10_000_000_000_000L);
        Customer a = customer("不正" + uniq(), "8181", inv, null, null);
        Customer b = customer("不正" + uniq(), "8182", inv, null, null);
        Group g = groupWith(Kind.SAME_INVOICE, a, b);
        ExecuteResult r = run(g, null, Map.of("id", b.getId()));
        assertThat(r.merged()).isZero();
        assertThat(r.results().get(0).note()).contains("勾選できない項目");
        assertThat(mergedInto(b)).isNull();
    }

    // ───────────── F3: 合併で取り残されていた参照 ─────────────

    @Test
    @DisplayName("F3 預かり証明書（intake）の紐付け先は付け替わり、attached_at は動かない（CHECK ck_cid_intake_attached_pair）")
    void intakeAttachmentFollowsTheMergeAndKeepsItsTimestamp() {
        Customer target = customer("預かりT" + uniq(), "8191", null, null, null);
        Customer source = customer("預かりS" + uniq(), "8192", null, null, null);
        LocalDateTime attachedAt = LocalDateTime.of(2026, 10, 1, 9, 30, 0);
        Long intakeId = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, image_bytes, source, "
                + "attached_customer_id, attached_at, created_at) VALUES ('8192', 'FRONT', 'image/png', 1, repeat('3', 64), ?, 'UPLOAD', ?, ?, ?) RETURNING id",
                Long.class, new byte[]{1}, source.getId(), attachedAt, LocalDateTime.now());
        mergeService.merge(target.getId(), source.getId(), "F3テスト", ADMIN);
        Map<String, Object> row = jdbc.queryForMap("SELECT attached_customer_id, attached_at FROM customer_id_document_intake WHERE id = ?", intakeId);
        assertThat(row.get("attached_customer_id")).isEqualTo(target.getId());
        assertThat(((Timestamp) row.get("attached_at")).toLocalDateTime()).isEqualTo(attachedAt);
    }

    private void review(Customer c, String checked) {
        jdbc.update("INSERT INTO company_name_reviews (customer_id, checked_name, grade, closed, candidate_count, nta_calls, checked_at) "
                + "VALUES (?, ?, 'HIGH', false, 1, 1, ?)", c.getId(), checked, LocalDateTime.now());
    }

    @Test
    @DisplayName("F3 社名点検の控え: 残す側に在れば残す側を保つ／無ければ統合元から搬ぶ")
    void companyNameReviewsFollowTheMergeInBothCases() {
        Customer t1 = customer("点検T1" + uniq(), "8201", null, null, null);
        Customer s1 = customer("点検S1" + uniq(), "8202", null, null, null);
        review(t1, "T側の社名"); review(s1, "S側の社名");
        mergeService.merge(t1.getId(), s1.getId(), "F3テスト", ADMIN);
        assertThat(jdbc.queryForObject("SELECT checked_name FROM company_name_reviews WHERE customer_id = ?", String.class, t1.getId()))
                .as("両方に在れば残す側の控えを保つ").isEqualTo("T側の社名");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM company_name_reviews WHERE customer_id = ?", Integer.class, s1.getId()))
                .as("統合元の控えは残す側へ搬ばない（統合元に残る）").isEqualTo(1);

        Customer t2 = customer("点検T2" + uniq(), "8203", null, null, null);
        Customer s2 = customer("点検S2" + uniq(), "8204", null, null, null);
        review(s2, "S側だけの社名");
        mergeService.merge(t2.getId(), s2.getId(), "F3テスト", ADMIN);
        assertThat(jdbc.queryForObject("SELECT checked_name FROM company_name_reviews WHERE customer_id = ?", String.class, t2.getId()))
                .as("残す側に無ければ統合元から搬ぶ").isEqualTo("S側だけの社名");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM company_name_reviews WHERE customer_id = ?", Integer.class, s2.getId())).isZero();
    }
}
