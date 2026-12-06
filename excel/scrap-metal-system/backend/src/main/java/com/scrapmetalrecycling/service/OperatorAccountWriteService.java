package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;

/**
 * 操作員の名前・ログイン ID・検証用の札を書き換えるときの「付随する行」の始末（V222〔仮番〕・裁定 305〔仮番〕）。
 * 呼び出し側の取引の中で走る（変更の記録と同じ取引）。
 *
 * <ul>
 *   <li>名前を変えたら旧い名前を残す —— 伝票は担当者を<b>名前の文字列</b>で持つので、
 *       残さないと 30 日の伝票・実績・削除の門から過去の伝票が消える</li>
 *   <li>ログイン ID を変えたら、ID を鍵にしている行（できること・紙の回復コード）を一緒に移す。
 *       移さないと「現金準備金」が黙って外れる（operator_capabilities は login_code が鍵）</li>
 * </ul>
 */
@Service
public class OperatorAccountWriteService {

    private final JdbcTemplate jdbcTemplate;

    public OperatorAccountWriteService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    /** 旧い名前を 1 行残す */
    public void rememberFormerName(long operatorId, String formerName, String changedByLoginCode) {
        jdbcTemplate.update(
                "INSERT INTO operator_former_names (operator_id, former_name, changed_at, changed_by_login_code) "
                        + "VALUES (?,?,?,?)",
                operatorId, formerName, OffsetDateTime.now(JstBusinessDate.ZONE), changedByLoginCode);
    }

    /** ほかの人（今の名前・旧い名前）がその名前を使っていないか。使っていれば true */
    public boolean nameTakenByOthers(long operatorId, String name) {
        Boolean taken = jdbcTemplate.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM operators WHERE id <> ? AND name = ?) "
                        + "OR EXISTS (SELECT 1 FROM operator_former_names WHERE operator_id <> ? AND former_name = ?)",
                Boolean.class, operatorId, name, operatorId, name);
        return Boolean.TRUE.equals(taken);
    }

    /**
     * その ID を鍵にしている行が既にいくつあるか（できること・紙の回復コード）。
     *
     * <p>誰のものでもない ID に前の人の行が残っていることがある（#1800 より前に ID を変えた人の取り残し、
     * 移行で入れた行など）。そこへ ID を変えると、同じ「できること」なら一意制約で 500、
     * 違うなら<b>前の人の権限を黙って引き継ぐ</b>。どちらも起こさないため、変える前に数える
     * （PR #1800 A 審査の指摘）。</p>
     */
    public long countLoginCodeKeyedRows(String loginCode) {
        Long n = jdbcTemplate.queryForObject(
                "SELECT (SELECT COUNT(*) FROM operator_capabilities WHERE login_code = ?) "
                        + "+ (SELECT COUNT(*) FROM emergency_recovery_codes WHERE login_code = ?)",
                Long.class, loginCode, loginCode);
        return n == null ? 0L : n;
    }

    /** ID を鍵にしている行を新しい ID へ移す */
    public void moveLoginCodeKeyedRows(String oldLoginCode, String newLoginCode) {
        jdbcTemplate.update("UPDATE operator_capabilities SET login_code = ? WHERE login_code = ?",
                newLoginCode, oldLoginCode);
        jdbcTemplate.update("UPDATE emergency_recovery_codes SET login_code = ? WHERE login_code = ?",
                newLoginCode, oldLoginCode);
    }

    /** 検証用の札。変わったら true */
    public boolean setTestAccount(long operatorId, boolean testAccount) {
        return jdbcTemplate.update(
                "UPDATE operators SET is_test_account = ? WHERE id = ? AND is_test_account IS DISTINCT FROM ?",
                testAccount, operatorId, testAccount) > 0;
    }
}
