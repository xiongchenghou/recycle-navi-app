package com.scrapmetalrecycling.integration;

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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 「証明書がない」第二便（大王 2026-10-17「照草稿做」・草稿 v2）: PC 右上の札と、道を選んだ後に<b>読めなかった預かりが道を塞がない</b>こと。
 * 本番 10-17: 断られた受付は全部、客が一度置いて読めなかった預かりが結ばれていた。第一便で「知らせ」は通るようになったが、
 * そのまま「客が書く／代わりに打つ」を選ぶと下流（手入力の判定）は「今回の証件が在る」と見て道を断っていた。独立合成 PG15。
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterNoIdCueIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    UUID device, session;
    CounterSessionService sessions;
    CounterStoredFrontDocumentService storedFront;
    CounterNoIdCueService cues;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void setup() {
        jdbc.execute("TRUNCATE counter_devices,counter_shifts,customers,slips,counter_sessions,customer_id_document_intake CASCADE");
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        storedFront = mock(CounterStoredFrontDocumentService.class);   // 旧写しの判定そのものは CounterStoredFrontDocumentIntegrationTest
        cues = new CounterNoIdCueService(jdbc, storedFront);
        device = UUID.randomUUID();
        UUID shift = UUID.randomUUID();
        var now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,?)", shift, now);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) "
                + "VALUES (?,'合成受付','PRIMARY',?,?,?,'ACTIVE',?,'合成管理者',?,?)", device, "s".repeat(32), "h".repeat(64), "0".repeat(64), now, now, shift);
        session = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,created_at,updated_at,expires_at) "
                + "VALUES (?,?,1,'合成担当者','tab-1','9902','PROFILE','IN_PROGRESS',?,?,?,?)", session, device, "{\"mode\":\"PURCHASE\"}", now, now, now.plusHours(2));
    }

    private long attachIntake(String ocrStatus, String ocrJson) {
        Long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, image_bytes, source, ocr_status, ocr_json, created_at) "
                + "VALUES ('9902','FRONT','image/jpeg',3,?,decode('000102','hex'),'COUNTER',?,?,?) RETURNING id",
                Long.class, UUID.randomUUID().toString().replace("-", "").repeat(2), ocrStatus, ocrJson, LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?", intake, session);
        return intake;
    }
    private Long intakeOf() { return jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id=?", Long.class, session); }
    private boolean manual() {
        return jdbc.queryForObject("SELECT intake_id IS NULL FROM counter_sessions WHERE id=?", Boolean.class, session)
                && sessions.find(session).orElseThrow().idExitRoute() != null;
    }

    @Test void noCardUntilTheCustomerPresses() {
        assertThat(cues.requestsOn(device)).isEmpty();
    }

    @Test void aCardAppearsForTheDeviceWithTheTabAndPlate() {
        attachIntake("FAILED", null);
        sessions.requestIdExit(session, device);
        var cards = cues.requestsOn(device);
        assertThat(cards).hasSize(1);
        var card = cards.getFirst();
        assertThat(card.sessionId()).isEqualTo(session);
        assertThat(card.pcTabKey()).isEqualTo("tab-1");
        assertThat(card.plateNo()).isEqualTo("9902");
        assertThat(card.requestedAt()).isNotNull();
        assertThat(card.storedCopy()).isFalse();
        assertThat(card.recommended()).isEqualTo("CUSTOMER_INPUT");   // 新しいお客様・資料なし → 客が書く
        assertThat(cues.requestsOn(UUID.randomUUID())).isEmpty();      // 別の端末の PC には出さない
    }

    @Test void aCorporateDriverIsRecommendedToBeTypedForAndAStoredCopyWinsWhenUsable() {
        jdbc.update("UPDATE counter_sessions SET display_json='{\"mode\":\"PURCHASE\",\"partyKind\":\"CORPORATE\"}' WHERE id=?", session);
        sessions.requestIdExit(session, device);
        assertThat(cues.requestsOn(device).getFirst().recommended()).isEqualTo("OPERATOR_INPUT");
        when(storedFront.storedCopyUsable(any())).thenReturn(true);
        var card = cues.requestsOn(device).getFirst();
        assertThat(card.storedCopy()).isTrue();
        assertThat(card.recommended()).isEqualTo("STORED_COPY");
    }

    /** 🔴 本番 10-17 の形: 読めなかった 1 枚が結ばれたまま「客が書く」を選ぶ → 手入力の道として通る */
    @Test void choosingCustomerInputDetachesTheUnreadCardSoTheManualRouteWorks() {
        attachIntake("FAILED", null);
        sessions.requestIdExit(session, device);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"CUSTOMER_INPUT\"}");
        assertThat(intakeOf()).isNull();
        assertThat(manual()).isTrue();
        assertThat(cues.requestsOn(device)).isEmpty();   // 道を選んだら札は役目を終える
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_intake", Integer.class)).isOne();   // 預かりの行は消さない
    }

    @Test void choosingOperatorInputAlsoDetachesAnEmptyRead() {
        attachIntake("DONE", "{\"isReadable\":false}");
        sessions.requestIdExit(session, device);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"OPERATOR_INPUT\"}");
        assertThat(intakeOf()).isNull();
        assertThat(manual()).isTrue();
    }

    /** 待っている間にもう一度置いて読めた → 読めたほうを採る（道を選んでも外さない）・札も消える */
    @Test void aCardThatWasReadIsKeptAndTheCueDisappears() {
        sessions.requestIdExit(session, device);
        long read = attachIntake("DONE", "{\"isReadable\":true,\"name\":\"合成 太郎\",\"address\":\"架空県テスト市1-2-3\"}");
        assertThat(cues.requestsOn(device)).isEmpty();
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"CUSTOMER_INPUT\"}");
        assertThat(intakeOf()).isEqualTo(read);
    }

    @Test void sendingDetailsWithoutARouteKeepsTheUnreadCard() {   // 道を選ぶまでは何も外さない（客がもう一度置ける）
        long unread = attachIntake("FAILED", null);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\"}");
        assertThat(intakeOf()).isEqualTo(unread);
    }

    /*
     * A 審査 #886 RETURN: 置いた証件がまだ読み取り中（PENDING）のうちに客が「証明書がない」を押し、店員が道を選んだ。
     * 読み取り中を「読めなかった」と数えて外すと、数秒後に読めた証件が受付から消える（読めた証拠が負ける）。
     * 外すのは読み終わって読めなかった（FAILED／SKIPPED／DONE だが氏名・住所なし）ものだけ。
     */
    @Test void aCardStillBeingReadIsNotDetachedWhenARouteIsChosen() {
        long pending = attachIntake("PENDING", null);
        sessions.requestIdExit(session, device);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"CUSTOMER_INPUT\"}");
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='DONE', ocr_json=? WHERE id=?",
                "{\"isReadable\":true,\"name\":\"合成 太郎\",\"address\":\"架空県テスト市1-2-3\"}", pending);
        assertThat(intakeOf()).isEqualTo(pending);
        assertThat(manual()).isFalse();   // 読めた証件が勝つ
    }

    /** 道は表示に残り続け、明細を送るたびに通る。道を選んだ後に置いた 1 枚（読み取り中）も外さない */
    @Test void aCardPlacedAfterTheRouteWasChosenIsNotDetachedByTheNextDetailsPush() {
        sessions.requestIdExit(session, device);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"CUSTOMER_INPUT\"}");
        long pending = attachIntake("PENDING", null);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"CUSTOMER_INPUT\",\"items\":[]}");
        assertThat(intakeOf()).isEqualTo(pending);
    }

    /** 読み取りが終わって読めなかったと判った後の明細の送信で外れる（読み取り中に選んだ道も、終われば効く） */
    @Test void onceTheReadFinishesUnreadTheNextDetailsPushDetachesIt() {
        long pending = attachIntake("PENDING", null);
        sessions.requestIdExit(session, device);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"CUSTOMER_INPUT\"}");
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='FAILED' WHERE id=?", pending);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"CUSTOMER_INPUT\",\"items\":[]}");
        assertThat(intakeOf()).isNull();
        assertThat(manual()).isTrue();
    }

    @Test void aSkippedReadIsAlsoFinishedUnread() {
        attachIntake("SKIPPED", null);
        sessions.requestIdExit(session, device);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"OPERATOR_INPUT\"}");
        assertThat(intakeOf()).isNull();
    }

    @Test void signedOrExpiredReceptionsShowNoCard() {
        sessions.requestIdExit(session, device);
        jdbc.update("UPDATE counter_sessions SET signed_at=now() WHERE id=?", session);
        assertThat(cues.requestsOn(device)).isEmpty();
        jdbc.update("UPDATE counter_sessions SET signed_at=NULL, expires_at=? WHERE id=?", LocalDateTime.now().minusMinutes(1), session);
        assertThat(cues.requestsOn(device)).isEmpty();
    }
}
