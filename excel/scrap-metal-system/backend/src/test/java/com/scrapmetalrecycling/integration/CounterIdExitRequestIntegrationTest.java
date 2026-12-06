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
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * OCR 平板 v3.2 T3b ③（大王 10-10 草稿）: 証件が読めない／時間切れの頁で、客が「証明書がない」を押すと<b>PC へ知らせるだけ</b>。
 * 道（客が書く／代わりに打つ…の 4 つ）は選ばない —— 選ぶのは今までどおり操作員（裁定 09-18「控制权在操作员」）。
 * 独立合成 PG15（実 SQL）。
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterIdExitRequestIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    UUID device, session;
    CounterSessionService sessions;

    @BeforeAll static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach void setup() {
        jdbc.execute("TRUNCATE counter_devices,counter_shifts,customers,slips,counter_sessions CASCADE");
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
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

    @Test void thePcSeesTheCustomersNoIdOnItsNextReadAndNoRouteIsChosen() {
        assertThat(sessions.find(session).orElseThrow().idExitRequestedAt()).isNull();
        AtomicInteger woken = new AtomicInteger();
        sessions.addWaiter(woken::incrementAndGet);

        sessions.requestIdExit(session, device);

        var row = sessions.find(session).orElseThrow();
        assertThat(row.idExitRequestedAt()).isNotBlank();
        assertThat(row.idExitRoute()).isNull();   // 道は選ばない（操作員が選ぶ）
        assertThat(woken.get()).isPositive();      // 待っている平板を起こす（「係員に連絡しました」へ）
    }

    @Test void anotherDeviceCannotPressIt() {
        assertThatThrownBy(() -> sessions.requestIdExit(session, UUID.randomUUID())).isInstanceOf(RuntimeException.class);
        assertThat(sessions.find(session).orElseThrow().idExitRequestedAt()).isNull();
    }

    @Test void thePcCannotForgeOrEraseIt() {
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRequestedAt\":\"2000-01-01T00:00\"}");
        assertThat(sessions.find(session).orElseThrow().idExitRequestedAt()).isNull();
        sessions.requestIdExit(session, device);
        String pressed = sessions.find(session).orElseThrow().idExitRequestedAt();
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\"}");
        assertThat(sessions.find(session).orElseThrow().idExitRequestedAt()).isEqualTo(pressed);
    }

    @Test void aReceptionThatAlreadyHasAnIdOrARouteOrASignatureIgnoresIt() {
        jdbc.update("UPDATE counter_sessions SET display_json='{\"mode\":\"PURCHASE\",\"idExitRoute\":\"OPERATOR_INPUT\"}' WHERE id=?", session);
        assertThatThrownBy(() -> sessions.requestIdExit(session, device)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET display_json='{\"mode\":\"PURCHASE\"}', signed_at=now() WHERE id=?", session);
        assertThatThrownBy(() -> sessions.requestIdExit(session, device)).isInstanceOf(IllegalStateException.class);
        assertThat(sessions.find(session).orElseThrow().idExitRequestedAt()).isNull();
    }

    /** 平板が台に置かせた 1 枚を受付へ結ぶ（読めた／読めなかったは ocr_status と ocr_json で決まる） */
    private long attachIntake(String ocrStatus, String ocrJson) {
        Long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, image_bytes, source, ocr_status, ocr_json, created_at) "
                + "VALUES ('9902','FRONT','image/jpeg',3,?,decode('000102','hex'),'COUNTER',?,?,?) RETURNING id",
                Long.class, UUID.randomUUID().toString().replace("-", "").repeat(2), ocrStatus, ocrJson, LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?", intake, session);
        return intake;
    }

    /*
     * 🔴 本番 10-17（1.0 只読実測）: 14 日で 1254 受付・成功 1 回、id-exit-request の 409 が 22 回。
     * 断られた受付は全部 intake_id が在った —— 客が一度置いて読めなかった（「もう一度置いてください」）時点で
     * 預かりは結ばれている。読めなかった 1 枚を「もう証件がある」と数えていた。
     */
    @Test void aCardThatCouldNotBeReadDoesNotCountAsHavingAnId() {
        attachIntake("FAILED", null);
        sessions.requestIdExit(session, device);
        var row = sessions.find(session).orElseThrow();
        assertThat(row.idExitRequestedAt()).isNotBlank();
        assertThat(row.idDocumentRead()).isFalse();   // PC の「証明書がない」の知らせもこれで出る
    }

    @Test void aReadThatFinishedEmptyAlsoDoesNotCount() {   // 平板の readingIsEmpty と同じ口径（DONE でも氏名・住所が空なら「もう一度」）
        attachIntake("DONE", "{\"isReadable\":false}");
        sessions.requestIdExit(session, device);
        assertThat(sessions.find(session).orElseThrow().idExitRequestedAt()).isNotBlank();
    }

    @Test void aReadStillRunningAlsoDoesNotCount() {   // 時間切れ（平板は「係員がご案内します」）
        attachIntake("PENDING", null);
        sessions.requestIdExit(session, device);
        assertThat(sessions.find(session).orElseThrow().idExitRequestedAt()).isNotBlank();
    }

    @Test void aCardThatWasReadIsStillRefused() {
        attachIntake("DONE", "{\"isReadable\":true,\"name\":\"合成 太郎\",\"address\":\"架空県テスト市1-2-3\"}");
        assertThatThrownBy(() -> sessions.requestIdExit(session, device)).isInstanceOf(IllegalStateException.class);
        var row = sessions.find(session).orElseThrow();
        assertThat(row.idExitRequestedAt()).isNull();
        assertThat(row.idDocumentRead()).isTrue();
    }

    @Test void afterSigningItIsRefusedEvenWithAnUnreadCard() {
        attachIntake("FAILED", null);
        jdbc.update("UPDATE counter_sessions SET signed_at=now() WHERE id=?", session);
        assertThatThrownBy(() -> sessions.requestIdExit(session, device)).isInstanceOf(IllegalStateException.class);
        assertThat(sessions.find(session).orElseThrow().idExitRequestedAt()).isNull();
    }

    /*
     * Codex 審査 #883: 1 回目は記録されたが 204 が平板へ届かず（網の瞬断・時間切れ）、平板が送り直す。
     * その間に PC が知らせを見て道を選んでいたら、送り直しは 409 で全部落ち、平板は「届かなかった」と言ってしまう ——
     * 店員はもう応じているのに客には「直接お声がけください」が出る。既に記録した知らせは何が起きた後でも成功で返す。
     */
    @Test void aRetryAfterThePcAlreadyChoseARouteStillSucceeds() {
        sessions.requestIdExit(session, device);
        String pressed = sessions.find(session).orElseThrow().idExitRequestedAt();
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"idExitRoute\":\"OPERATOR_INPUT\"}");
        assertThat(sessions.find(session).orElseThrow().idExitRoute()).isEqualTo("OPERATOR_INPUT");

        sessions.requestIdExit(session, device);   // 送り直し —— 断らない

        var row = sessions.find(session).orElseThrow();
        assertThat(row.idExitRequestedAt()).isEqualTo(pressed);        // 最初の時刻のまま
        assertThat(row.idExitRoute()).isEqualTo("OPERATOR_INPUT");     // 店員の選んだ道も動かさない
    }

    @Test void aRetryAfterTheCardWasReadOrSignedStillSucceeds() {
        long intake = attachIntake("FAILED", null);
        sessions.requestIdExit(session, device);
        String pressed = sessions.find(session).orElseThrow().idExitRequestedAt();
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='DONE', ocr_json=? WHERE id=?",
                "{\"isReadable\":true,\"name\":\"合成 太郎\",\"address\":\"架空県テスト市1-2-3\"}", intake);
        jdbc.update("UPDATE counter_sessions SET signed_at=now() WHERE id=?", session);

        sessions.requestIdExit(session, device);

        assertThat(sessions.find(session).orElseThrow().idExitRequestedAt()).isEqualTo(pressed);
    }

    @Test void aRetryOnAnotherDeviceOrAFinishedReceptionIsStillRefused() {   // 早く返すのは本人の受付の中だけ
        sessions.requestIdExit(session, device);
        assertThatThrownBy(() -> sessions.requestIdExit(session, UUID.randomUUID())).isInstanceOf(RuntimeException.class);
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
        assertThatThrownBy(() -> sessions.requestIdExit(session, device)).isInstanceOf(RuntimeException.class);
    }

    @Test void noCardMeansNotRead() {
        assertThat(sessions.find(session).orElseThrow().idDocumentRead()).isFalse();
    }
}
