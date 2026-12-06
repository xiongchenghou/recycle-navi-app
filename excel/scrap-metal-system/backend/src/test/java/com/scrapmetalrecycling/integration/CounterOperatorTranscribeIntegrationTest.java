package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.util.Base64;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 「我们代为输入」（大王 2026-10-07）: 客が身分証を出せないとき、操作員が PC で氏名・住所・電話・年齢を転記し、
 * iPad は確認と署名だけにする。転記は証件の提示でも客の手書きでもないので、来源は OPERATOR_TRANSCRIBED と刻む。
 * 独立合成 PG15（実 SQL）。
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterOperatorTranscribeIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static final ObjectMapper JSON = new ObjectMapper();
    static final CurrentActor OWNER = new CurrentActor(1L, null, "合成担当者", "OPERATOR", Set.of());
    static final CounterManualDeclarationService.OperatorDeclaration FORM =
            new CounterManualDeclarationService.OperatorDeclaration("合成 次郎", "合成県合成市1-2-3", "090-0000-0001", "41", null);

    UUID device, session;
    CounterManualDeclarationService manual;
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
        manual = new CounterManualDeclarationService(jdbc, sessions);
        device = UUID.randomUUID();
        UUID shift = UUID.randomUUID();
        var now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'LIVE','123456','合成担当',1,?)", shift, now);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) "
                + "VALUES (?,'合成受付','PRIMARY',?,?,?,'ACTIVE',?,'合成管理者',?,?)", device, "s".repeat(32), "h".repeat(64), "0".repeat(64), now, now, shift);
        session = reception(null, "{\"idExitRoute\":\"OPERATOR_INPUT\",\"mode\":\"PURCHASE\"}");
    }

    UUID reception(Long customer, String display) {
        UUID id = UUID.randomUUID();
        var now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,customer_id,step,status,display_json,created_at,updated_at,expires_at) "
                + "VALUES (?,?,1,'合成担当者','tab-1','9902',?,'PROFILE','IN_PROGRESS',?,?,?,?)", id, device, customer, display, now, now, now.plusHours(2));
        return id;
    }

    java.util.Map<String, Object> row() { return jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id=?", session); }
    JsonNode json(Object raw) {
        try { return JSON.readTree(String.valueOf(raw)); } catch (Exception e) { throw new IllegalStateException(e); }
    }

    @Test void transcribingWritesTheDeclarationWithAnHonestSourceAndTouchesNothingElse() {
        var before = row();
        manual.transcribe(session, FORM, OWNER);
        var after = row();

        var submitted = json(after.get("submitted_json"));
        assertThat(submitted.path("declared").path("name").asText()).isEqualTo("合成 次郎");
        assertThat(submitted.path("declared").path("address").asText()).isEqualTo("合成県合成市1-2-3");
        assertThat(submitted.path("declared").path("phone").asText()).isEqualTo("090-0000-0001");
        assertThat(submitted.path("declared").path("age").asText()).isEqualTo("41");
        assertThat(submitted.path("declared").path("registrationKind").asText()).isEqualTo("INDIVIDUAL");
        var source = submitted.path("declarationSource");
        assertThat(source.path("kind").asText()).isEqualTo("OPERATOR_TRANSCRIBED");
        assertThat(source.path("operatorId").asLong()).isEqualTo(1L);
        assertThat(source.path("operatorName").asText()).isEqualTo("合成担当者");
        assertThat(source.path("at").asText()).isNotBlank();
        // 客が直したことにしない・証件を提示したことにしない
        assertThat(submitted.path("declared").has("edited")).isFalse();
        assertThat(submitted.has("idDocument")).isFalse();
        assertThat(submitted.has("identityConfirmed")).isFalse();

        var marker = json(after.get("display_json")).path("operatorTranscription");
        assertThat(marker.path("version").asText()).isNotBlank();
        assertThat(marker.path("operatorId").asLong()).isEqualTo(1L);
        assertThat(marker.path("version").asText()).isEqualTo(source.path("version").asText());

        for (String col : new String[]{"intake_id", "identity_resolution", "signed_at", "consent_agreed_at", "collected_at",
                "slip_id", "customer_id", "plate_no", "pc_tab_key", "step", "status", "device_id", "operator_id"})
            assertThat(after.get(col)).as(col).isEqualTo(before.get(col));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?", Integer.class, session)).isZero();
        assertThat(json(after.get("display_json")).path("idExitRoute").asText()).isEqualTo("OPERATOR_INPUT");
    }

    /** 🔴 PC は display_json を受け取らない（SessionRow）。代理入力の道と転記の印をここで明示しないと、PC に入口が出ない（実ブラウザで発見） */
    @Test void thePcReadingCarriesTheOperatorInputRouteAndTheTranscriptionMarkWithoutTheDisplay() {
        var before = sessions.find(session).orElseThrow();
        assertThat(before.idExitRoute()).isEqualTo("OPERATOR_INPUT");
        assertThat(before.operatorTranscription()).isNull();
        manual.transcribe(session, FORM, OWNER);
        var after = sessions.find(session).orElseThrow();
        var marker = json(row().get("display_json")).path("operatorTranscription");
        assertThat(after.operatorTranscription().version()).isEqualTo(marker.path("version").asText());
        assertThat(after.operatorTranscription().operatorName()).isEqualTo("合成担当者");
        assertThat(after.operatorTranscription().at()).isNotBlank();
        // 同じ端末に生きた受付は 1 つだけなので、同じ受付の display を書き換えて残りの道を見る
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?", "{\"idExitRoute\":\"CUSTOMER_INPUT\",\"mode\":\"PURCHASE\"}", session);
        var customerRoute = sessions.find(session).orElseThrow();
        assertThat(customerRoute.idExitRoute()).isEqualTo("CUSTOMER_INPUT");
        assertThat(customerRoute.operatorTranscription()).isNull();
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?", "{\"mode\":\"PURCHASE\"}", session);
        assertThat(sessions.find(session).orElseThrow().idExitRoute()).isNull();
    }

    /**
     * 🔴 転記した申告は iPad が登録の状態（GET /counter-agent/registration）から読み戻して確認の顔に載せる。道は OPERATOR_INPUT のままなので、
     * CUSTOMER_INPUT だけを通す門だと 400「証明書を読み取ってください」で、客の画面は住所・電話が空のままになる（2026-10-10 実ブラウザで発見）。
     * 転記の前は従来どおり断る（iPad は待ちの顔）。
     */
    @Test void theTabletCanReadBackTheTranscribedDeclarationButNotBeforeTranscription() {
        var registration = new CounterPartyRegistrationService(jdbc);
        assertThatThrownBy(() -> registration.state(session, device)).hasMessageContaining("証明書を読み取ってください");
        manual.transcribe(session, FORM, OWNER);
        var state = registration.state(session, device);
        assertThat(state.selection().path("kind").asText()).isEqualTo("INDIVIDUAL");
        assertThat(state.declared().path("address").asText()).isEqualTo(FORM.address());
        assertThat(state.declared().path("phone").asText()).isNotBlank();
        assertThat(state.declared().path("age").asText()).isEqualTo(FORM.age());
        // 形が化けた印（版が無い）は転記なし扱い
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",
                "{\"idExitRoute\":\"OPERATOR_INPUT\",\"mode\":\"PURCHASE\",\"operatorTranscription\":{}}", session);
        assertThatThrownBy(() -> registration.state(session, device)).hasMessageContaining("証明書を読み取ってください");
    }

    @Test void theTabletIsWokenSoItCanShowTheFilledConfirmation() {
        var woken = new AtomicInteger();
        sessions.addWaiter(woken::incrementAndGet);
        manual.transcribe(session, FORM, OWNER);
        assertThat(woken.get()).isEqualTo(1);
    }

    @Test void theContactCorrectionLayerIsServerOwnedAndSurvivesAPcDisplayUpdate() {
        String layer = "{\"version\":\"v1\",\"fields\":{\"name\":\"訂正 太郎\"}}";
        jdbc.update("UPDATE counter_sessions SET display_json = ?::text WHERE id = ?",
                "{\"idExitRoute\":\"OPERATOR_INPUT\",\"mode\":\"PURCHASE\",\"operatorCorrection\":" + layer + "}", session);
        // PC が古い画面（鍵なし）や偽の鍵を載せて明細を更新しても、サーバの訂正層は残る
        sessions.updateDisplay(session, "{\"idExitRoute\":\"OPERATOR_INPUT\",\"mode\":\"PURCHASE\"}");
        assertThat(json(row().get("display_json")).path("operatorCorrection").path("fields").path("name").asText()).isEqualTo("訂正 太郎");
        sessions.updateDisplay(session, "{\"idExitRoute\":\"OPERATOR_INPUT\",\"mode\":\"PURCHASE\",\"operatorCorrection\":{\"version\":\"forged\",\"fields\":{\"name\":\"偽\"}}}");
        var after = json(row().get("display_json")).path("operatorCorrection");
        assertThat(after.path("version").asText()).isEqualTo("v1");
        assertThat(after.path("fields").path("name").asText()).isEqualTo("訂正 太郎");
    }

    @Test void aSecondTranscriptionBeforeSigningReplacesTheFirstWithANewVersion() {
        manual.transcribe(session, FORM, OWNER);
        String first = json(row().get("display_json")).path("operatorTranscription").path("version").asText();
        manual.transcribe(session, new CounterManualDeclarationService.OperatorDeclaration("合成 次郎", "合成県合成市9-9", "090-0000-0001", "41", null), OWNER);
        var after = row();
        assertThat(json(after.get("submitted_json")).path("declared").path("address").asText()).isEqualTo("合成県合成市9-9");
        assertThat(json(after.get("display_json")).path("operatorTranscription").path("version").asText()).isNotEqualTo(first);
    }

    @Test void theSoleProprietorKindIsKeptAndTheCorporateKindIsRefused() {
        manual.transcribe(session, new CounterManualDeclarationService.OperatorDeclaration("合成 次郎", "合成県合成市1-2-3", "090-0000-0001", "41", "SOLE_PROPRIETOR"), OWNER);
        assertThat(json(row().get("submitted_json")).path("declared").path("registrationKind").asText()).isEqualTo("SOLE_PROPRIETOR");
        assertThatThrownBy(() -> manual.transcribe(session,
                new CounterManualDeclarationService.OperatorDeclaration("合成 次郎", "合成県合成市1-2-3", "090-0000-0001", "41", "CORPORATE"), OWNER))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test void onlyTheOwnerOrAnAdminOperatorMayTranscribe() {
        var before = row();
        assertThatThrownBy(() -> manual.transcribe(session, FORM, new CurrentActor(2L, null, "別担当者", "OPERATOR", Set.of())))
                .isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(() -> manual.transcribe(session, FORM, new CurrentActor(1L, null, "閲覧者", "VIEWER", Set.of())))
                .isInstanceOf(ForbiddenOperationException.class);
        assertThatThrownBy(() -> manual.transcribe(session, FORM, null)).isInstanceOf(ForbiddenOperationException.class);
        assertThat(row()).isEqualTo(before);
    }

    long attachIntake(String ocrStatus, String ocrJson) {
        long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,image_bytes,sha256,byte_size,source,ocr_status,ocr_json,created_at) "
                + "VALUES ('FRONT','image/png',?,?,1,'COUNTER',?,?,?) RETURNING id", Long.class, new byte[]{1}, "a".repeat(64), ocrStatus, ocrJson, LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET intake_id=? WHERE id=?", intake, session);
        return intake;
    }

    /** 2026-10-17「証明書がない」第二便: 置いたが読めなかった 1 枚は代理入力を塞がない。結び付きだけ外し、預かりの行は残す */
    @Test void unreadIntakeIsDetachedAndTheTranscriptionGoesThrough() {
        long intake = attachIntake("FAILED", null);
        manual.transcribe(session, FORM, OWNER);
        assertThat(row().get("intake_id")).isNull();
        assertThat(json(row().get("submitted_json")).path("declarationSource").path("kind").asText()).isEqualTo("OPERATOR_TRANSCRIBED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE id=?", Integer.class, intake)).isEqualTo(1);
    }

    /** 読み取り中で断るときは「待てば通る」と言う（操作員が何を待てばいいか判る） */
    @Test void aCardStillBeingReadIsRefusedWithAWaitMessageAndKept() {
        long pending = attachIntake("PENDING", null);
        assertThatThrownBy(() -> manual.transcribe(session, FORM, OWNER))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("読み取り中");
        assertThat(((Number) row().get("intake_id")).longValue()).isEqualTo(pending);
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='FAILED' WHERE id=?", pending);
        manual.transcribe(session, FORM, OWNER);   // 読み終わって読めなかったら通る
        assertThat(row().get("intake_id")).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"no-route", "customer-route", "expired", "signed", "collected", "slip", "sale", "quick", "intake", "intake-reading", "unread-intake-signed", "suspended", "cancelled",
            "completed", "corporate", "merged", "signature-row"})
    void refusesAnIneligibleReceptionAndChangesNothing(String shape) {
        Long customer = null;
        if (shape.equals("corporate") || shape.equals("merged")) {
            customer = jdbc.queryForObject("INSERT INTO customers(name,plate_no,customer_kind) VALUES ('合成客','8801','INDIVIDUAL') RETURNING id", Long.class);
            jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?", customer, session);
        }
        switch (shape) {
            case "no-route" -> jdbc.update("UPDATE counter_sessions SET display_json='{\"mode\":\"PURCHASE\"}' WHERE id=?", session);
            case "customer-route" -> jdbc.update("UPDATE counter_sessions SET display_json='{\"idExitRoute\":\"CUSTOMER_INPUT\"}' WHERE id=?", session);
            case "expired" -> jdbc.update("UPDATE counter_sessions SET expires_at=CURRENT_TIMESTAMP-INTERVAL '1 day' WHERE id=?", session);
            case "signed" -> jdbc.update("UPDATE counter_sessions SET signed_at=? WHERE id=?", LocalDateTime.now(), session);
            case "collected" -> jdbc.update("UPDATE counter_sessions SET collected_at=? WHERE id=?", LocalDateTime.now(), session);
            case "slip" -> {
                long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,created_at) "
                        + "VALUES (987655,CURRENT_DATE,'合成','9902','合成担当者',10,1000,91,'PURCHASE','SAVED','CASH',?) RETURNING id", Long.class, LocalDateTime.now());
                jdbc.update("UPDATE counter_sessions SET slip_id=? WHERE id=?", slip, session);
            }
            case "sale" -> jdbc.update("UPDATE counter_sessions SET display_json='{\"idExitRoute\":\"OPERATOR_INPUT\",\"mode\":\"SALE\"}' WHERE id=?", session);
            case "quick" -> jdbc.update("UPDATE counter_sessions SET reception_mode='CORPORATE_QUICK' WHERE id=?", session);
            // 読めた証件が在る受付は断る（読めなかった預かりは道を塞がない → unreadIntakeIsDetachedAndTheTranscriptionGoesThrough）
            case "intake" -> attachIntake("DONE", "{\"isReadable\":true,\"name\":\"合成 太郎\",\"address\":\"架空県テスト市1-2-3\"}");
            // 読み取り中の 1 枚は外さずに断る（数秒後に読めるかもしれない —— A 審査 #886）
            case "intake-reading" -> attachIntake("PENDING", null);
            // 読めなかった預かりがあっても、他の断る理由（署名済み）があれば何も変えずに断る —— 預かりも外さない
            case "unread-intake-signed" -> {
                attachIntake("FAILED", null);
                jdbc.update("UPDATE counter_sessions SET signed_at=? WHERE id=?", LocalDateTime.now(), session);
            }
            case "suspended" -> jdbc.update("UPDATE counter_sessions SET status='SUSPENDED' WHERE id=?", session);
            case "cancelled" -> jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
            case "completed" -> jdbc.update("UPDATE counter_sessions SET status='COMPLETED',submitted_at=CURRENT_TIMESTAMP,submitted_json='{}' WHERE id=?", session);
            case "corporate" -> jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?", customer);
            case "merged" -> {
                long other = jdbc.queryForObject("INSERT INTO customers(name,plate_no) VALUES ('別の合成客','8822') RETURNING id", Long.class);
                jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?", other, customer);
            }
            case "signature-row" -> jdbc.update("INSERT INTO counter_signatures(id,session_id,device_id,stroke_json,image_png,image_width,image_height,stroke_count,point_count,duration_ms,has_pressure,input_kind,captured_at,created_at) "
                    + "VALUES (gen_random_uuid(),?,?,'[[1,2,3]]',?,10,10,3,1,500,false,'TOUCH',?,?)", session, device, new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 1}, LocalDateTime.now(), LocalDateTime.now());
        }
        var before = row();
        assertThatThrownBy(() -> manual.transcribe(session, FORM, OWNER)).isInstanceOf(IllegalStateException.class);
        assertThat(row()).isEqualTo(before);
    }

    @ParameterizedTest
    @ValueSource(strings = {"blank-name", "blank-address", "blank-phone", "no-age", "age-zero", "age-121", "age-text", "long-name", "long-address", "bad-phone"})
    void refusesIncompleteOrImplausibleFieldsAndChangesNothing(String shape) {
        String name = "合成 次郎", address = "合成県合成市1-2-3", phone = "090-0000-0001", age = "41";
        switch (shape) {
            case "blank-name" -> name = "  ";
            case "blank-address" -> address = "";
            case "blank-phone" -> phone = null;
            case "no-age" -> age = null;
            case "age-zero" -> age = "0";
            case "age-121" -> age = "121";
            case "age-text" -> age = "四十一";
            case "long-name" -> name = "あ".repeat(101);
            case "long-address" -> address = "あ".repeat(301);
            case "bad-phone" -> phone = "電話";
        }
        var before = row();
        var form = new CounterManualDeclarationService.OperatorDeclaration(name, address, phone, age, null);
        assertThatThrownBy(() -> manual.transcribe(session, form, OWNER)).isInstanceOf(IllegalArgumentException.class);
        assertThat(row()).isEqualTo(before);
    }

    @Test void thePcCannotForgeOrEraseTheServerOwnedMarkerThroughTheDetailsPush() {
        manual.transcribe(session, FORM, OWNER);
        String marker = json(row().get("display_json")).path("operatorTranscription").toString();
        sessions.updateDisplay(session, "{\"idExitRoute\":\"OPERATOR_INPUT\",\"mode\":\"PURCHASE\",\"operatorTranscription\":{\"version\":\"forged\"}}");
        assertThat(json(row().get("display_json")).path("operatorTranscription").toString()).isEqualTo(marker);
        sessions.updateDisplay(session, "{\"idExitRoute\":\"OPERATOR_INPUT\",\"mode\":\"PURCHASE\"}");
        assertThat(json(row().get("display_json")).path("operatorTranscription").toString()).isEqualTo(marker);
    }

    @Test void aNewReceptionNeverInheritsAForgedMarker() {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
        UUID fresh = sessions.request(device, 1L, "合成担当者", "tab-2", "7777", null, null,
                "{\"mode\":\"PURCHASE\",\"operatorTranscription\":{\"version\":\"forged\"}}", "v1");
        assertThat(json(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, fresh)).has("operatorTranscription")).isFalse();
    }

    @Test void theTabletConfirmationKeepsTheTranscribedSourceAndRefusesAStaleOrMissingVersion() {
        manual.transcribe(session, FORM, OWNER);
        String version = json(row().get("display_json")).path("operatorTranscription").path("version").asText();
        String forgedSource = "{\"declared\":{\"name\":\"合成 次郎\",\"address\":\"合成県合成市1-2-3\",\"phone\":\"090-0000-0001\",\"age\":\"41\"},"
                + "\"declarationSource\":{\"kind\":\"MANUAL\"},\"operatorTranscriptionVersion\":\"" + version + "\"}";
        sessions.markStep(session, device, "SIGNATURE", forgedSource);
        var stored = json(row().get("submitted_json"));
        assertThat(stored.path("declarationSource").path("kind").asText()).isEqualTo("OPERATOR_TRANSCRIBED");
        assertThat(stored.path("declarationSource").path("operatorName").asText()).isEqualTo("合成担当者");
        assertThat(stored.has("operatorTranscriptionVersion")).isFalse();
        assertThat(stored.has("idDocument")).isFalse();

        String stale = "{\"declared\":{\"name\":\"古い値\",\"address\":\"旧住所\",\"phone\":\"090-0000-0009\"},\"operatorTranscriptionVersion\":\"old\"}";
        assertThatThrownBy(() -> sessions.saveDeclared(session, device, stale)).isInstanceOf(IllegalStateException.class);
        String missing = "{\"declared\":{\"name\":\"古い値\",\"address\":\"旧住所\",\"phone\":\"090-0000-0009\"}}";
        assertThatThrownBy(() -> sessions.saveDeclared(session, device, missing)).isInstanceOf(IllegalStateException.class);
        assertThat(json(row().get("submitted_json")).path("declared").path("name").asText()).isEqualTo("合成 次郎");
    }

    @Test void aSignatureCapturedAgainstTheScreenFromBeforeTheTranscriptionIsRefused() {
        manual.transcribe(session, FORM, OWNER);
        jdbc.update("UPDATE counter_sessions SET step='SIGNATURE' WHERE id=?", session);
        assertThatThrownBy(() -> new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(session, device,
                Base64.getEncoder().encodeToString(new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 2}),
                "[[4,5,6]]", 10, 10, 3, 1, 500, false, "TOUCH", 1000L, "{\"idExitRoute\":\"OPERATOR_INPUT\"}", "test-v1")))
                .isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?", Integer.class, session)).isZero();
        assertThat(row().get("signed_at")).isNull();
    }

    /** A 条件 1: 転記→確認→署名→収下→法定台帳の 1 行。台帳は「証件の提示なし・申告＋署名（④）」と読み、来源は転記のまま */
    @Test void legalLedgerStillReadsATranscribedVisitAsNoIdPresentedDeclarationPlusSignature() {
        manual.transcribe(session, FORM, OWNER);
        String display = jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, session);
        String version = json(display).path("operatorTranscription").path("version").asText();
        String envelope = "{\"declared\":{\"name\":\"合成 次郎\",\"address\":\"合成県合成市1-2-3\",\"phone\":\"090-0000-0001\",\"age\":\"41\"},"
                + "\"operatorTranscriptionVersion\":\"" + version + "\"}";
        sessions.markStep(session, device, "SIGNATURE", envelope);
        new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(session, device,
                Base64.getEncoder().encodeToString(new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 2}),
                "[[4,5,6]]", 10, 10, 3, 1, 500, false, "TOUCH", 1000L, display, "test-v1"));
        sessions.markStep(session, device, "DETAILS", envelope);
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,created_at) "
                + "VALUES (987660,CURRENT_DATE,'合成 次郎','9902','合成担当者',100,30000,2727,'PURCHASE','SAVED','CASH',?) RETURNING id", Long.class, LocalDateTime.now());
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_name,category,net_weight,unit_price,amount) VALUES (?,1,'試験鉄','鉄類',100,300,30000)", slip);
        jdbc.update("UPDATE counter_sessions SET slip_id=?,status='COMPLETED',submitted_at=CURRENT_TIMESTAMP,collected_at=CURRENT_TIMESTAMP WHERE id=?", slip, session);
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,?)", session, slip, LocalDateTime.now());

        new SlipLegalLedgerService(jdbc).upsertFor(slip, SlipLegalLedgerService.Origin.WEB);

        var ledger = jdbc.queryForMap("SELECT counterparty_name,antique_check_method,theft_law_check,id_front_intake_id,id_doc_expiry_state FROM slip_legal_ledger WHERE slip_id=?", slip);
        assertThat(ledger.get("antique_check_method")).isEqualTo("DECLARATION_AND_SIGNATURE");
        assertThat(ledger.get("id_front_intake_id")).as("証明書の預かりを凍結していない").isNull();
        assertThat(ledger.get("theft_law_check")).as("銅なし＝対象外。提示済みにも書かない").isNull();
        assertThat(String.valueOf(ledger.get("id_doc_expiry_state"))).isIn("NONE", "null");
        assertThat(json(row().get("submitted_json")).path("declarationSource").path("kind").asText()).isEqualTo("OPERATOR_TRANSCRIBED");
    }

    @Test void wholeChainTranscribeConfirmSignThenNoMoreEditsAreAccepted() {
        manual.transcribe(session, FORM, OWNER);
        String display = jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, session);
        String version = json(display).path("operatorTranscription").path("version").asText();
        String envelope = "{\"declared\":{\"name\":\"合成 次郎\",\"address\":\"合成県合成市1-2-3\",\"phone\":\"090-0000-0001\",\"age\":\"41\"},"
                + "\"operatorTranscriptionVersion\":\"" + version + "\"}";
        sessions.markStep(session, device, "SIGNATURE", envelope);
        new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(session, device,
                Base64.getEncoder().encodeToString(new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 2}),
                "[[4,5,6]]", 10, 10, 3, 1, 500, false, "TOUCH", 1000L, display, "test-v1"));
        sessions.markStep(session, device, "DETAILS", envelope);
        var after = row();
        assertThat(after.get("signed_at")).isNotNull();
        assertThat(after.get("intake_id")).isNull();
        var submitted = json(after.get("submitted_json"));
        assertThat(submitted.path("declarationSource").path("kind").asText()).isEqualTo("OPERATOR_TRANSCRIBED");
        assertThat(submitted.has("idDocument")).isFalse();
        // 台帳が「証件の提示なし・申告＋署名（④）」と読む形のまま: 預かりは無く、道は手入力のまま
        assertThat(json(after.get("display_json")).path("idExitRoute").asText()).isEqualTo("OPERATOR_INPUT");
        // 署名後は PC も置き換えられない
        assertThatThrownBy(() -> manual.transcribe(session, FORM, OWNER)).isInstanceOf(IllegalStateException.class);
    }
}
