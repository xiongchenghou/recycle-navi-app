package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

/**
 * 🔴 B2（銅なし 1 万円未満は証件を読まない）は大王 2026-10-12 に取り消し。2026-10-14 本番でその残りが当たり、
 * 証件を読まずに確認頁へ飛んだ。いまは金額・品目にかかわらず証件の預かりが無ければ登録頁を開かない。
 * 以下の箇条は取り消し前の B2 の仕様（記録として残す）:
 *
 * <ul>
 *   <li>証件の預かりが無くても登録形式の頁が開ける（今までは「証明書を読み取ってください」で止まった）</li>
 *   <li>本人確認の時刻は刻まない（証件を見ていない）。申告の来歴は {@code NAME_SIGN}（第④種の申告とは名乗らない）</li>
 *   <li>登録形式は申告の便と同じく平板の手元で決める（サーバの select は証件を照らすので呼ばない）</li>
 *   <li>厳しい側（FULL）の便は今までどおり証件が要る（対照）</li>
 * </ul>
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterNameSignNoScanIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final ObjectMapper JSON = new ObjectMapper();
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    CounterPartyRegistrationService registration;
    CounterSessionService sessions;
    UUID device;
    UUID session;
    long iron;
    long copper;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void setup() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,counter_shifts,customer_id_documents,customer_contacts,customer_former_identities,customer_id_document_intake,slips,customers CASCADE");
        registration = new CounterPartyRegistrationService(jdbc);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        UUID shift = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','246810','合成管理者',1,?)", shift, now);
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) VALUES (?,'合成受付','PRIMARY',?,?,?,'ACTIVE',?,'合成管理者',?,?)",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now, now, shift);
        session = UUID.randomUUID();
        // 証件の預かりが無い受付（intake_id NULL）
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,created_at,updated_at,expires_at) VALUES (?,?,1,'合成操作員','tab-1',?,'IDENTITY','IN_PROGRESS','{}',?,?,?)",
                session, device, UUID.randomUUID().toString().substring(0, 8), LocalDateTime.now(), LocalDateTime.now(), LocalDateTime.now().plusHours(2));
        iron = product("合成鉄B2", "鉄類");
        copper = product("合成電線B2", "線類");
    }

    long product(String name, String category) {
        return jdbc.queryForObject("INSERT INTO products(name,category,unit_price) VALUES (?,?,100) ON CONFLICT(name) DO UPDATE SET category=EXCLUDED.category RETURNING id",
                Long.class, name, category);
    }
    static List<CounterQuickVisitService.AssessmentLine> items(long productId, long amount) {
        return List.of(new CounterQuickVisitService.AssessmentLine(productId, amount));
    }
    static String nameOnly() {
        return "{\"declared\":{\"name\":\"架空 花子\",\"address\":\"\",\"phone\":\"\"}}";
    }
    String column(String name) {
        return jdbc.queryForObject("SELECT " + name + "::text FROM counter_sessions WHERE id=?", String.class, session);
    }

    @Test void aSmallIronVisitWithoutADocumentStillNeedsTheDocument() throws Exception {
        // 🔴 2026-10-14 本番: 5,850 円の便で証件を読まずに確認頁へ飛んだ（B2 の残り）。大王 10-12「没有扫描过的…都要扫描」
        sessions.updateDisplay(session, "{}", items(iron, 585));
        assertThatThrownBy(() -> registration.state(session, device)).hasMessageContaining("証明書を読み取ってください");
        // 以前に NAME_SIGN と書かれた受付（配布の前に出た便）でも証件なしでは開かない
        jdbc.update("UPDATE counter_sessions SET display_json='{\"identityCheck\":\"NAME_SIGN\"}' WHERE id=?", session);
        assertThatThrownBy(() -> registration.state(session, device)).hasMessageContaining("証明書を読み取ってください");
        assertThat(column("identity_confirmed_at")).isNull();
    }

    @Test void copperOrUnknownDetailsStillNeedTheDocument() {
        sessions.updateDisplay(session, "{}", items(copper, 585));
        assertThatThrownBy(() -> registration.state(session, device)).hasMessageContaining("証明書を読み取ってください");
        sessions.updateDisplay(session, "{}", null);
        assertThatThrownBy(() -> registration.state(session, device)).hasMessageContaining("証明書を読み取ってください");
    }
}
