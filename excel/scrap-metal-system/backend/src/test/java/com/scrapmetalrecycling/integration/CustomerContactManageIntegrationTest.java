package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerContactUpsertRequest;
import com.scrapmetalrecycling.service.CustomerContactService;
import com.scrapmetalrecycling.service.CustomerContactService.ContactInUseException;
import com.scrapmetalrecycling.service.CustomerContactService.MergeRequest;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 法人の司機名簿の管理（2026-10-31 司機管理 V12・大王 定稿 A）: 収起／削除の門／重複の合併。
 * 合成データだけ（本番の顧客・司機の名前は使わない）。
 */
@Testcontainers(disabledWithoutDocker = true)
class CustomerContactManageIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("contact_manage_test").withUsername("test").withPassword("test");
    private static JdbcTemplate jdbc;
    private CustomerContactService service;
    private long company;
    private final CurrentActor actor = new CurrentActor(7L, "operator", "架空担当", "OPERATOR", Set.of());

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void setup() {
        jdbc.execute("TRUNCATE customer_contact_audit, counter_voice_familiar_overrides, counter_voice_page_seen, counter_signature_revisions, "
                + "customer_id_documents, slips, customer_contacts, customers CASCADE");
        company = jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, customer_kind, created_at, updated_at) "
                + "VALUES ('', '9038', '合成株式会社', 'CORPORATE', now(), now()) RETURNING id", Long.class);
        service = new CustomerContactService(jdbc, new ObjectMapper().findAndRegisterModules());
    }

    long contact(String name, String phone, LocalDate birth) {
        return service.create(company, new CustomerContactUpsertRequest(name, phone, null, birth, false), actor).id();
    }

    void document(long contact, String side, String docNo) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,id_name,"
                        + "id_birth_date,doc_no,doc_type,created_at) VALUES (?,?,?,'image/png',1,?,?,'UPLOAD','合成 一郎','1990-01-02',?,"
                        + "'DRIVERS_LICENSE',now())",
                company, contact, side, "0".repeat(64), new byte[]{1}, docNo);
    }

    long slip(long contact, LocalDateTime at, String status) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,"
                        + "total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,visitor_contact_id,created_at) "
                        + "VALUES ((SELECT coalesce(max(slip_no),900000)+1 FROM slips),?,?,'合成株式会社','9038','合成操作員',10,1000,91,"
                        + "'PURCHASE',?,'CASH',?,now()) RETURNING id",
                Long.class, at, company, status, contact);
    }

    long audits(String action) {
        return jdbc.queryForObject("SELECT count(*) FROM customer_contact_audit WHERE action = ?", Long.class, action);
    }

    @Test
    void aDriverWithSlipsOrIdPhotosCannotBeDeletedAndKeepsEverything() {
        long withSlip = contact("合成 一郎", null, null), withPhoto = contact("合成 二郎", null, null), clean = contact("合成 三郎", null, null);
        slip(withSlip, LocalDateTime.now(), "VOID");   // 作廃でも伝票の来た人は消さない
        document(withPhoto, "FRONT", "h1");

        assertThatThrownBy(() -> service.delete(company, withSlip, actor)).isInstanceOf(ContactInUseException.class);
        assertThatThrownBy(() -> service.delete(company, withPhoto, actor)).isInstanceOf(ContactInUseException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents", Long.class)).isEqualTo(1);
        var listed = service.list(company);
        assertThat(listed).extracting(c -> c.name() + ":" + c.manage().deletable())
                .containsExactlyInAnyOrder("合成 一郎:false", "合成 二郎:false", "合成 三郎:true");

        service.delete(company, clean, actor);
        assertThat(service.list(company)).hasSize(2);
        assertThat(audits("DELETE")).isEqualTo(1);
    }

    @Test
    void hidingKeepsTheDriverListedAsHiddenAndRecordsWhoAndWhen() {
        long id = contact("合成 一郎", "000-0000-0011", null);
        slip(id, LocalDateTime.of(2026, 10, 13, 10, 0), "SAVED");
        var hidden = service.setHidden(company, id, true, actor);
        assertThat(hidden.id()).isEqualTo(id);
        var row = service.list(company).getFirst();
        assertThat(row.manage().hiddenAt()).isNotNull();
        assertThat(row.manage().hiddenByName()).isEqualTo("架空担当");
        assertThat(row.manage().slipCount()).isEqualTo(1);
        assertThat(row.manage().lastVisitDate()).isEqualTo(LocalDate.of(2026, 10, 13));
        // 2 度押しても監査は 1 行
        service.setHidden(company, id, true, actor);
        assertThat(audits("HIDE")).isEqualTo(1);
        service.setHidden(company, id, false, actor);
        assertThat(service.list(company).getFirst().manage().hiddenAt()).isNull();
        assertThat(audits("RESTORE")).isEqualTo(1);
    }

    @Test
    void duplicatesAreShownAndMergingKeepsEveryPhotoAndSlipOnTheSurvivor() {
        long kept = contact("合成 一郎", "000-0000-0011", null);
        long gone = contact("合成　一郎", "000-0000-0022", LocalDate.of(1990, 1, 2));
        long other = contact("別人 花子", null, null);
        service.update(company, gone, new CustomerContactUpsertRequest("合成　一郎", "000-0000-0022", "ゴウセイ イチロウ",
                LocalDate.of(1990, 1, 2), true), actor);
        document(kept, "FRONT", "h1");
        document(gone, "FRONT", "h1");
        document(gone, "BACK", null);
        long s1 = slip(kept, LocalDateTime.of(2026, 10, 1, 9, 0), "SAVED");
        long s2 = slip(gone, LocalDateTime.of(2026, 10, 13, 9, 0), "SAVED");
        jdbc.update("INSERT INTO counter_voice_familiar_overrides(person_kind,person_id,mode,source,updated_by,updated_at) VALUES ('CONTACT',?,'ALWAYS_MUTE','PC','合成',now())", gone);

        var before = service.list(company);
        assertThat(before.stream().filter(c -> c.id() == kept).findFirst().orElseThrow().manage().duplicateOf()).containsExactly(gone);
        assertThat(before.stream().filter(c -> c.id() == kept).findFirst().orElseThrow().manage().duplicateReason()).isEqualTo("DOC_NO");
        assertThat(before.stream().filter(c -> c.id() == other).findFirst().orElseThrow().manage().duplicateOf()).isEmpty();

        // 電話が 2 人で違う ―― 選ばずに押すと止まる（黙ってどちらかに決めない）
        assertThatThrownBy(() -> service.merge(company, kept, new MergeRequest(gone, Map.of()), actor))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("電話");
        long documents = jdbc.queryForObject("SELECT count(*) FROM customer_id_documents", Long.class);

        var merged = service.merge(company, kept, new MergeRequest(gone, Map.of("phone", "SOURCE")), actor);
        assertThat(merged.phone()).isEqualTo("000-0000-0022");
        assertThat(merged.name()).isEqualTo("合成 一郎");                         // 同じ値（空白違い）は残す方のまま
        assertThat(merged.furigana()).isEqualTo("ゴウセイ イチロウ");             // 片方だけの値は自動で寄せる
        assertThat(merged.birthDate()).isEqualTo(LocalDate.of(1990, 1, 2));
        assertThat(merged.primary()).isTrue();                                   // 吸収側が主担当なら残す方へ

        // 写しは 1 枚も消えない。残す方に無い裏だけ移り、重なる表は吸収された行に残る
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents", Long.class)).isEqualTo(documents);
        assertThat(jdbc.queryForObject("SELECT contact_id FROM customer_id_documents WHERE side='BACK'", Long.class)).isEqualTo(kept);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE side='FRONT' AND contact_id=?", Long.class, gone)).isEqualTo(1);
        assertThat(jdbc.queryForList("SELECT visitor_contact_id FROM slips WHERE id IN (?,?)", Long.class, s1, s2)).containsOnly(kept);
        assertThat(jdbc.queryForObject("SELECT person_id FROM counter_voice_familiar_overrides", Long.class)).isEqualTo(kept);

        var after = service.list(company);
        assertThat(after).extracting(c -> c.id()).containsExactlyInAnyOrder(kept, other);
        var survivor = after.stream().filter(c -> c.id() == kept).findFirst().orElseThrow();
        assertThat(survivor.manage().slipCount()).isEqualTo(2);
        assertThat(survivor.manage().idDocumentCount()).isEqualTo(3);
        assertThat(survivor.manage().duplicateOf()).isEmpty();
        assertThat(survivor.manage().deletable()).isFalse();
        assertThat(jdbc.queryForObject("SELECT merged_into_contact_id FROM customer_contacts WHERE id=?", Long.class, gone)).isEqualTo(kept);

        // 選ばれなかった値は監査に残る
        String discarded = jdbc.queryForObject("SELECT after_json->'discarded'->>'phone' FROM customer_contact_audit WHERE action='MERGE'", String.class);
        assertThat(discarded).isEqualTo("000-0000-0011");
        assertThat(jdbc.queryForObject("SELECT actor_name FROM customer_contact_audit WHERE action='MERGE'", String.class)).isEqualTo("架空担当");

        // 吸収された行は直せない・消せない・もう一度合併できない
        assertThatThrownBy(() -> service.delete(company, gone, actor)).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> service.merge(company, kept, new MergeRequest(gone, Map.of()), actor)).isInstanceOf(RuntimeException.class);
    }

    @Test
    void aSecondMergeFlattensTheChainSoMatchingNeedsOneHop() {
        long a = contact("合成 一郎", null, null), b = contact("合成 一郎", null, null), c = contact("合成 一郎", null, null);
        service.merge(company, b, new MergeRequest(a, Map.of()), actor);
        service.merge(company, c, new MergeRequest(b, Map.of()), actor);
        assertThat(jdbc.queryForList("SELECT merged_into_contact_id FROM customer_contacts WHERE id IN (?,?)", Long.class, a, b)).containsOnly(c);
        assertThat(service.list(company)).extracting(x -> x.id()).containsExactly(c);
    }

    /** 署名し直しの控えを 1 行（受付は無くてよい：控えは外部キーを持たない） */
    void revision(long contact) {
        jdbc.update("INSERT INTO counter_signature_revisions (id, session_id, contact_id, reason, voided_at) VALUES (?, ?, ?, 'EDIT', now())",
                java.util.UUID.randomUUID(), java.util.UUID.randomUUID(), contact);
    }

    @Test
    @org.junit.jupiter.api.DisplayName("🔴 合併したら署名し直しの控えも残す方へ付け替える。前の合併で吸収された人を指したままの控えも一緒に（裁定 168・大王 11-01）")
    void mergingRepointsSignatureRevisionsToTheSurvivor() {
        long a = contact("合成 一郎", null, null), b = contact("合成 一郎", null, null), c = contact("合成 一郎", null, null);
        long other = contact("合成 二郎", null, null);
        // a はこの修正の前に b へ吸収された（控えは a を指したまま残っている）
        jdbc.update("UPDATE customer_contacts SET merged_into_contact_id = ?, merged_at = now() WHERE id = ?", b, a);
        revision(a); revision(b); revision(b); revision(other);

        service.merge(company, c, new MergeRequest(b, Map.of()), actor);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signature_revisions WHERE contact_id = ?", Long.class, c)).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signature_revisions WHERE contact_id = ?", Long.class, other)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signature_revisions", Long.class)).isEqualTo(4);
        assertThat(jdbc.queryForObject("SELECT after_json->>'repointedRevisions' FROM customer_contact_audit WHERE action='MERGE'", String.class))
                .isEqualTo("3");
    }

    @Test
    void cannotMergeADriverOfAnotherCompanyOrItself() {
        long mine = contact("合成 一郎", null, null);
        long otherCompany = jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, created_at, updated_at) "
                + "VALUES ('', '9039', '別の合成会社', now(), now()) RETURNING id", Long.class);
        long theirs = service.create(otherCompany, new CustomerContactUpsertRequest("合成 一郎", null, null, null, false), actor).id();
        assertThatThrownBy(() -> service.merge(company, mine, new MergeRequest(theirs, Map.of()), actor)).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> service.merge(company, mine, new MergeRequest(mine, Map.of()), actor)).isInstanceOf(IllegalArgumentException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_contacts WHERE merged_into_contact_id IS NOT NULL", Long.class)).isZero();
    }
}
