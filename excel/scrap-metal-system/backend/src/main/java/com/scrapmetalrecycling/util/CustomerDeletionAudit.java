package com.scrapmetalrecycling.util;

import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;

/**
 * 顧客を消したら、誰が・いつ・どこから・誰を消したかを残す（大王 2026-10-10 P0 ⑤「删除不禁止但记操作者」・A 案）。
 *
 * <p>🔴 削除は止めない。控えるのは顧客 ID・氏名・車号・区分と、操作員・時刻・IP だけ（住所・電話・証件は控えない）。
 * 顧客の行を消す<b>前に</b>、同じトランザクションの中で呼ぶ（{@code CustomerService.delete}）。
 * 控えの表（V148 {@code customer_deletion_audit}）は外部キーを持たないので、顧客の行が消えても残る。</p>
 *
 * <p>行の写しは 1 本の {@code INSERT … SELECT} で取る —— 居ない顧客なら 0 行（何も書かない）。</p>
 */
public final class CustomerDeletionAudit {

    /** 消した人。operatorId・operatorName は JWT から、clientIp は nginx の後ろの送り元 */
    public record Actor(Long operatorId, String operatorName, String clientIp) {}

    private CustomerDeletionAudit() {}

    /** @return 書いた行数（居ない顧客なら 0） */
    public static int record(JdbcTemplate jdbc, Long customerId, Actor actor) {
        Actor who = actor == null ? new Actor(null, null, null) : actor;
        return jdbc.update("INSERT INTO customer_deletion_audit"
                        + "(customer_id, customer_name, plate_no, customer_kind, operator_id, operator_name, client_ip, deleted_at) "
                        + "SELECT id, name, plate_no, customer_kind, ?, ?, ?, ? FROM customers WHERE id = ?",
                who.operatorId(), who.operatorName(), who.clientIp(),
                LocalDateTime.now(JstBusinessDate.ZONE), customerId);
    }
}
