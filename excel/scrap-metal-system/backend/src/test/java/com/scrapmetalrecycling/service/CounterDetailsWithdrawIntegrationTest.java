package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.CounterDetailsConfirm;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

/**
 * 明細の撤回（大王 2026-11-25 問答卡「D 确认前随时撤回（推荐）」）。実 DB で:
 * 客が確定を押す前なら係員は送った明細を下ろせる → iPad から明細が消え、その版は確認も印刷もできない →
 * 直して送り直すと撤回は終わり、新しい版で確認・印刷できる。撤回は誰が・いつ・どの版かを残す。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("明細の撤回（客の確定前・実 DB）")
class CounterDetailsWithdrawIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static JdbcTemplate jdbc;
    private static CounterSessionService sessions;
    private UUID device, session;
    private long slipId;
    private static final CurrentActor OWNER = new CurrentActor(7L, "owner", "合成担当", "OPERATOR", Set.of());
    private static final String SENT = "{\"mode\":\"PURCHASE\",\"items\":[{\"name\":\"架空鉄\",\"amount\":1000}],"
            + "\"total\":\"¥1,000\",\"remarks\":\"架空\",\"detailsRev\":\"r1\",\"detailsTotalYen\":1000,"
            + "\"detailsSync\":{\"rev\":\"r1\",\"total\":1000}}";

    @BeforeAll static void database() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 3, 40);
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,slips CASCADE");
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        session = UUID.randomUUID();
        // 署名が済み、PC が明細 r1（¥1,000）を送ってある買取。客はまだ確定を押していない
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                + "signed_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DETAILS','IN_PROGRESS',?,"
                + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '3 minutes')", session, device, SENT);
        slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,customer_name,status,slip_type,total_amount,tax_amount,"
                + "total_net_weight,transaction_date) VALUES (990001,'架空 太郎','PRINTED','PURCHASE',1000,0,10,CURRENT_DATE) "
                + "RETURNING id", Long.class);
        jdbc.update("UPDATE counter_sessions SET slip_id = ? WHERE id = ?", slipId, session);
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) VALUES (?, ?, 1, CURRENT_TIMESTAMP)",
                session, slipId);
    }

    private JsonNode display() throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, session));
    }

    private String status() {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?", String.class, session);
    }

    @Test @DisplayName("撤回: iPad から明細を下ろし、版を撤回中にして、誰が・いつ・どの版・合計を残す。球は PC へ戻る")
    void withdrawHidesDetailsAndRecords() throws Exception {
        LocalDateTime before = LocalDateTime.now();
        assertThat(sessions.withdrawDetails(session, OWNER).printed()).as("まだ刷っていない").isFalse();

        JsonNode d = display();
        assertThat(d.path("items").isArray() && d.path("items").isEmpty()).as("iPad は待ちの画面へ").isTrue();
        assertThat(d.has("detailsRev")).isFalse();
        assertThat(d.has("total")).isFalse();
        assertThat(d.has("remarks")).isFalse();
        JsonNode sync = d.path("detailsSync");
        assertThat(sync.has("rev")).as("送信済みの版は消える（PC の釦が「送る」へ戻る）").isFalse();
        assertThat(sync.path("withdrawnRev").asText()).isEqualTo("r1");
        assertThat(sync.path("withdrawals")).singleElement().satisfies(w -> {
            assertThat(w.path("rev").asText()).isEqualTo("r1");
            assertThat(w.path("total").asLong()).isEqualTo(1000);
            assertThat(w.path("by").asText()).isEqualTo("合成担当");
            assertThat(w.path("operatorId").asLong()).isEqualTo(7);
            assertThat(w.path("at").asText()).isNotBlank();
        });
        assertThat(status()).isEqualTo("IN_PROGRESS");
        assertThat(jdbc.queryForObject("SELECT expires_at FROM counter_sessions WHERE id=?", LocalDateTime.class, session))
                .as("客の無操作 3 分で切らない").isAfter(before.plusHours(11));
        assertThat(sessions.findDetailsReceipt(slipId).orElseThrow().details().withdrawnRev()).isEqualTo("r1");

        sessions.withdrawDetails(session, OWNER);
        assertThat(display().path("detailsSync").path("withdrawals")).as("2 度押しは記録を増やさない").hasSize(1);
    }

    @Test @DisplayName("撤回した版は iPad で確定できない（古い画面が残っていても）")
    void confirmRejectedWhileWithdrawn() {
        sessions.withdrawDetails(session, OWNER);
        assertThatThrownBy(() -> sessions.confirm(session, device, "{}", "DETAILS"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("係員が明細を直しています");
        assertThat(status()).isEqualTo("IN_PROGRESS");
    }

    @Test @DisplayName("撤回中は印刷・出納帳記入の門が止める（確認の記録がまだ無くても）")
    void gateBlocksWhileWithdrawn() {
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).as("対照: 撤回前は止めない").isEmpty();
        sessions.withdrawDetails(session, OWNER);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId).orElseThrow().message())
                .isEqualTo(CounterDetailsConfirm.WITHDRAWN);
    }

    @Test @DisplayName("販売も撤回中は印刷の門が止める（普段は客の確定を待たない販売でも・Codex #1871）")
    void saleGateBlocksWhileWithdrawn() {
        jdbc.update("UPDATE counter_sessions SET display_json = replace(display_json, '\"PURCHASE\"', '\"SALE\"') WHERE id = ?", session);
        jdbc.update("UPDATE slips SET slip_type = 'SALE' WHERE id = ?", slipId);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).as("対照: 販売は普段止めない").isEmpty();
        sessions.withdrawDetails(session, OWNER);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId).orElseThrow().message())
                .isEqualTo(CounterDetailsConfirm.WITHDRAWN);
        sessions.updateDisplay(session, "{\"mode\":\"SALE\",\"items\":[{\"name\":\"架空鉄\",\"amount\":1000}],"
                + "\"total\":\"¥1,000\",\"detailsRev\":\"r2\",\"detailsTotalYen\":1000}");
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).as("送り直せば販売はまた止めない").isEmpty();
    }

    @Test @DisplayName("刷った後の撤回は printed=true（PC が「前の紙は破棄」を出す）")
    void withdrawAfterPrintReportsPrinted() {
        sessions.markPrintSent(session, OWNER);
        assertThat(sessions.withdrawDetails(session, OWNER).printed()).isTrue();
    }

    @Test @DisplayName("直して送り直すと撤回は終わる: 新しい版を確認でき、門も通る。撤回の記録は残る")
    void resendEndsWithdrawal() throws Exception {
        sessions.withdrawDetails(session, OWNER);
        // 明細を積まない送信（ナンバー等）では、下ろした明細を戻さない
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"items\":[{\"name\":\"架空鉄\"}],\"total\":\"¥1,000\"}");
        assertThat(display().path("items").isEmpty()).isTrue();
        assertThat(display().has("total")).isFalse();
        assertThat(display().path("detailsSync").path("withdrawnRev").asText()).isEqualTo("r1");

        jdbc.update("UPDATE slips SET total_amount = 1200 WHERE id = ?", slipId);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"items\":[{\"name\":\"架空鉄\",\"amount\":1200}],"
                + "\"total\":\"¥1,200\",\"detailsRev\":\"r2\",\"detailsTotalYen\":1200}");
        JsonNode sync = display().path("detailsSync");
        assertThat(sync.has("withdrawnRev")).isFalse();
        assertThat(sync.path("rev").asText()).isEqualTo("r2");
        assertThat(sync.path("withdrawals")).as("撤回の記録は残す").hasSize(1);
        assertThat(display().path("items")).hasSize(1);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).isEmpty();

        sessions.confirm(session, device, "{}", "DETAILS");
        assertThat(status()).isEqualTo("COMPLETED");
        assertThat(display().path("detailsSync").path("confirmedRev").asText()).isEqualTo("r2");
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).isEmpty();
    }

    @Test @DisplayName("客が確定した後・まだ送っていない受付は撤回しない（409）")
    void refusesWhenConfirmedOrNotSent() {
        sessions.confirm(session, device, "{}", "DETAILS");
        assertThatThrownBy(() -> sessions.withdrawDetails(session, OWNER))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("もう明細を確認しました");

        jdbc.update("UPDATE counter_sessions SET status='IN_PROGRESS', display_json='{\"mode\":\"PURCHASE\"}' WHERE id=?", session);
        assertThatThrownBy(() -> sessions.withdrawDetails(session, OWNER))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("まだ明細を iPad へ送っていません");
    }

    @Test @DisplayName("🔴 出口: 撤回したまま受付が終わった（取消＝送り直せない）伝票は「口頭で確認しました」で撤回を終えて通る")
    void verbalEndsWithdrawalWhenSessionGone() throws Exception {
        sessions.withdrawDetails(session, OWNER);
        sessions.cancel(session, "架空の取消");
        jdbc.update("UPDATE slips SET total_amount = 1200 WHERE id = ?", slipId);
        assertThatThrownBy(() -> sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"items\":[],\"detailsRev\":\"r2\",\"detailsTotalYen\":1200}"))
                .as("対照: 終わった受付へは送り直せない").isInstanceOf(com.scrapmetalrecycling.config.ResourceNotFoundException.class);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).as("対照: 止まったまま").isPresent();

        assertThat(sessions.recordVerbalConfirmation(slipId, "CUSTOMER_LEFT", "", "合成担当")).isEqualTo(1200L);

        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).as("印刷・記入へ進める").isEmpty();
        JsonNode sync = display().path("detailsSync");
        assertThat(sync.has("withdrawnRev")).isFalse();
        assertThat(sync.path("withdrawals")).as("撤回の記録は残す").hasSize(1);
        assertThat(sync.path("log")).singleElement().satisfies(e -> {
            assertThat(e.path("kind").asText()).isEqualTo("VERBAL");
            assertThat(e.path("withdrawnRev").asText()).as("どの版の撤回を口頭で終えたか").isEqualTo("r1");
            assertThat(e.path("total").asLong()).isEqualTo(1200);
        });
        jdbc.update("UPDATE slips SET total_amount = 1300 WHERE id = ?", slipId);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).as("口頭の後に金額が動けばまた止める").isPresent();
    }

    @Test @DisplayName("口頭で撤回を終えた後: 新しい版を送れば客の確認を待つ。下ろした版は iPad で確定できないまま")
    void resendAfterVerbalNeedsCustomerAgain() {
        sessions.withdrawDetails(session, OWNER);
        sessions.recordVerbalConfirmation(slipId, "IPAD_UNAVAILABLE", "", "合成担当");
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).isEmpty();
        assertThatThrownBy(() -> sessions.confirm(session, device, "{}", "DETAILS", null, "r1"))
                .isInstanceOf(IllegalStateException.class);
        sessions.updateDisplay(session, "{\"mode\":\"PURCHASE\",\"items\":[{\"name\":\"架空鉄\",\"amount\":1000}],"
                + "\"total\":\"¥1,000\",\"detailsRev\":\"r2\",\"detailsTotalYen\":1000}");
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId).orElseThrow().message())
                .isEqualTo(CounterDetailsConfirm.NOT_RECONFIRMED);
    }

    @Test @DisplayName("口頭で撤回を終えた後、版を名乗らない普通の iPad の確定が遅れて届いても断る（口頭で確かめた金額を消さない・A 審 #1872 意見 1）")
    void lateTabletConfirmAfterVerbalIsRefused() throws Exception {
        sessions.withdrawDetails(session, OWNER);
        sessions.recordVerbalConfirmation(slipId, "IPAD_UNAVAILABLE", "", "合成担当");

        assertThatThrownBy(() -> sessions.confirm(session, device, "{}", "DETAILS"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("係員が明細を直しています");

        assertThat(status()).isEqualTo("IN_PROGRESS");
        assertThat(display().path("detailsSync").path("confirmedTotal").asLong()).isEqualTo(1000);
        jdbc.update("UPDATE slips SET total_amount = 1300 WHERE id = ?", slipId);
        assertThat(CounterSessionService.detailsConfirmBlock(jdbc, slipId)).as("口頭の後に金額が動けば止める").isPresent();
    }

    @Test @DisplayName("口頭で撤回を終えた後に刷り直すと、前の紙の印（printedRev）は消える")
    void reprintAfterVerbalClearsStalePaper() throws Exception {
        sessions.markPrintSent(session, OWNER);
        sessions.withdrawDetails(session, OWNER);
        sessions.recordVerbalConfirmation(slipId, "OTHER", "電話で了承", "合成担当");
        assertThat(display().path("detailsSync").path("printedRev").asText()).as("刷り直すまでは前の紙を破棄と言う").isEqualTo("r1");
        sessions.markPrintSent(session, OWNER);
        assertThat(display().path("detailsSync").has("printedRev")).isFalse();
    }

    @Test @DisplayName("撤回中（口頭で終えていない）に印刷の知らせが来ても、前の紙の印は消さない")
    void printNoticeWhileWithdrawnKeepsStalePaper() throws Exception {
        sessions.markPrintSent(session, OWNER);
        sessions.withdrawDetails(session, OWNER);
        sessions.markPrintSent(session, OWNER);
        assertThat(display().path("detailsSync").path("printedRev").asText()).isEqualTo("r1");
    }

    @Test @DisplayName("中断中の受付は「中断中」と言って撤回しない（終わったとは言わない）")
    void refusesWhileSuspendedWithOwnWords() {
        jdbc.update("UPDATE counter_sessions SET status='SUSPENDED' WHERE id=?", session);
        assertThatThrownBy(() -> sessions.withdrawDetails(session, OWNER))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("中断中");
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE id=?", session);
        assertThatThrownBy(() -> sessions.withdrawDetails(session, OWNER)).as("対照: 終わった受付")
                .isInstanceOf(com.scrapmetalrecycling.config.ResourceNotFoundException.class);
    }

    @Test @DisplayName("🔴 販売は確定しても IN_PROGRESS のまま —— それでも確定した版は撤回しない（確認の印・常駐の確認のどちらか一方だけでも）")
    void refusesConfirmedSaleStillInProgress() throws Exception {
        jdbc.update("UPDATE counter_sessions SET display_json = replace(display_json, '\"PURCHASE\"', '\"SALE\"') WHERE id = ?", session);
        sessions.confirmSaleDetails(session, device, "r1", 1000L,
                new CounterDetailConfirmations.SaleSignature(new byte[]{1, 2, 3}, 100, 50, 10, 1));
        assertThat(status()).as("販売の確定は受付を閉じない").isEqualTo("IN_PROGRESS");
        assertConfirmedRefused();

        String both = jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, session);
        // 印（confirmedRev）が無くても、有効な確認の記録だけで断る
        com.fasterxml.jackson.databind.node.ObjectNode d = (com.fasterxml.jackson.databind.node.ObjectNode) JSON.readTree(both);
        ((com.fasterxml.jackson.databind.node.ObjectNode) d.path("detailsSync")).remove("confirmedRev");
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?", d.toString(), session);
        assertConfirmedRefused();
        // 確認の記録が閉じていても、印だけで断る
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?", both, session);
        jdbc.update("UPDATE counter_detail_confirmations SET closed_at=CURRENT_TIMESTAMP, closed_reason='PC' WHERE session_id=?", session);
        assertConfirmedRefused();
    }

    private void assertConfirmedRefused() throws Exception {
        assertThatThrownBy(() -> sessions.withdrawDetails(session, OWNER))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("もう明細を確認しました");
        assertThat(display().path("detailsSync").has("withdrawnRev")).isFalse();
    }
}
