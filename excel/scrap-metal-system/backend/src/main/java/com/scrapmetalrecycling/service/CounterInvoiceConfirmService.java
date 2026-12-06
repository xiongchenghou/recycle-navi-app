package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * iPad「資料の確認」で個人事業主の登録番号を客に確かめる（屋号 PR-B2・D 草稿 v2 K6t6ZYrWzBgCeAp5Jvw8Ma ③・大王 10-31 点頭）。
 *
 * <ul>
 *   <li>出すかどうかは PC が「OCR へ渡す」瞬間に決める（{@link #stamp}）—— 頁を開いた後に号码块が出入りしない（裁定 111）。
 *       出すのは: PC が選んだ顧客が個人事業主・登録番号がある・その番号を客がまだ確かめていない・この伝票が個人名義でない。</li>
 *   <li>客の答え（{@code declared.invoiceAnswer}＝CONFIRMED / DENIED）は資料の確認と一緒に届く（{@link #sanitize}）。
 *       答えは顧客の档案に記録する（{@link #record}・テストの受付は記録しない）。</li>
 *   <li>DENIED の受付から保存した伝票は登録番号を刷らない（{@link #deniedOnSession} → {@code CUSTOMER_DENIED}）。
 *       署名・印刷は止めない（宁可错也不能挡营业）。</li>
 * </ul>
 */
public final class CounterInvoiceConfirmService {
    /** 受付の display に書く鍵（サーバだけが書く。PC の送った同名の鍵は捨てる） */
    public static final String KEY = "invoiceConfirm";
    /** PC がこの伝票を個人名義にして渡したときの印（号码块を出さない）。PC が書く */
    public static final String PERSONAL = "slipNamePersonal";
    /** declared の中の客の答え */
    public static final String ANSWER = "invoiceAnswer";
    public static final String CONFIRMED = "CONFIRMED";
    public static final String DENIED = "DENIED";
    private static final Pattern NUMBER = Pattern.compile("^T\\d{13}$");

    private CounterInvoiceConfirmService() {}

    /**
     * display に {@code invoiceConfirm: {number, customerId}} を書く。人が決まらない・読めないときは書かない（＝号码块なし・今までどおり）。
     * 🔴 交接の取引の中で走るので保存点で囲む（落ちても受付を止めない）。
     */
    static void stamp(JdbcTemplate jdbc, ObjectNode display, Long customerId) {
        display.remove(KEY);
        if (customerId == null || display.path(PERSONAL).asBoolean(false)) return;
        jdbc.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) con -> {
            java.sql.Savepoint sp = con.getAutoCommit() ? null : con.setSavepoint();
            try {
                List<Map<String, Object>> rows = jdbc.queryForList(
                        "SELECT customer_kind, invoice_registration, invoice_registration_confirmed_number "
                                + "FROM customers WHERE id=?", customerId);
                if (!rows.isEmpty()) {
                    String number = needsConfirm(rows.getFirst());
                    if (number != null) display.putObject(KEY).put("number", number).put("customerId", customerId);
                }
                if (sp != null) con.releaseSavepoint(sp);
            } catch (RuntimeException e) {
                display.remove(KEY);
                if (sp != null) con.rollback(sp);
            }
            return null;
        });
    }

    /** 確かめる番号（不要なら null）: 個人事業主・形の正しい番号・客がまだその番号を確かめていない */
    static String needsConfirm(Map<String, Object> customer) {
        if (!"SOLE_PROPRIETOR".equals(customer.get("customer_kind"))) return null;
        Object raw = customer.get("invoice_registration");
        String number = raw == null ? null : raw.toString().strip();
        if (number == null || !NUMBER.matcher(number).matches()) return null;
        return number.equals(customer.get("invoice_registration_confirmed_number")) ? null : number;
    }

    /** 客の答えを確かめる: 号码块を出した受付の CONFIRMED / DENIED だけ残す（それ以外は捨てる） */
    static void sanitize(ObjectNode declared, JsonNode display) {
        String answer = declared.path(ANSWER).asText("");
        if (!display.path(KEY).isObject() || !(CONFIRMED.equals(answer) || DENIED.equals(answer))) declared.remove(ANSWER);
    }

    /**
     * 答えを档案に記録する。番号が渡した時のまま（店員がその間に直していない）の顧客だけ。テストの受付は書かない。
     * CONFIRMED は「この番号を確かめた」を残すので次から号码块は出ない。DENIED は確かめた番号を変えない —— 店員が直すまで（直さなくても）次の来店でまた出る。
     */
    static void record(JdbcTemplate jdbc, JsonNode display, JsonNode declared, boolean testMode, LocalDateTime now) {
        String answer = declared.path(ANSWER).asText("");
        JsonNode stamp = display.path(KEY);
        if (testMode || answer.isEmpty() || !stamp.isObject()) return;
        long customerId = stamp.path("customerId").asLong(0);
        String number = stamp.path("number").asText("");
        if (customerId <= 0 || number.isEmpty()) return;
        if (CONFIRMED.equals(answer)) {
            jdbc.update("UPDATE customers SET invoice_registration_confirmed_number=?, invoice_registration_answer=?, "
                    + "invoice_registration_answered_at=? WHERE id=? AND invoice_registration=?",
                    number, CONFIRMED, now, customerId, number);
        } else if (DENIED.equals(answer)) {
            jdbc.update("UPDATE customers SET invoice_registration_answer=?, invoice_registration_answered_at=? "
                    + "WHERE id=? AND invoice_registration=?", DENIED, now, customerId, number);
        }
    }

    /** 受付で客が「番号が違います」と答えたか（伝票に番号を刷らない）。読めなければ false（今までどおり刷る） */
    public static boolean deniedOnSession(JdbcTemplate jdbc, UUID sessionId) {
        if (jdbc == null || sessionId == null) return false;
        List<String> rows = jdbc.queryForList(
                "SELECT submitted_json::jsonb #>> '{declared," + ANSWER + "}' FROM counter_sessions WHERE id=?", String.class, sessionId);
        return !rows.isEmpty() && Objects.equals(DENIED, rows.getFirst());
    }
}
