package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import java.util.*;

/** One deletion policy for the authoritative command guard and the advisory FIELD read. */
final class FieldWorkDeletionPolicy {
    private FieldWorkDeletionPolicy() {}
    /**
     * 外場の「この来場を削除」を断る理由。伝票になっていない来場は消せる（大王 2026-10-23 問答卡「只要没成伝票都能删」）——
     * 送信済み・内場へ戻した後・PC が標签を開いた・旧い履歴の来場も消せる。断るのは「もう閉じている」と「伝票へ結び付いた痕がある」だけ。
     * 消しても読取・要求・出所・標签登録の行は 1 行も消さない（soft-finalize）。PC で開いている標签は「外場で削除」へ変わる。
     */
    static String reason(JdbcTemplate jdbc,UUID work,Map<String,Object> w) {
        if(!"open".equals(w.get("lifecycle")))return "WORK_NOT_EDITABLE";
        return associationReason(jdbc,work);
    }
    /** 内場への引き渡しの痕（binding/head/adoption/core target/pending）のどれかが在れば理由コード。終わった関連も歴史として数える。 */
    static String associationReason(JdbcTemplate jdbc,UUID work) {
        for(String table:List.of("shared_work_core_bindings","shared_work_binding_heads","shared_work_adoptions","shared_work_adoption_sources","shared_work_core_targets","shared_work_pending_revisions")) {
            if(Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM "+table+" WHERE work_id=?)",Boolean.class,work)))return "WORK_HAS_ASSOCIATIONS";
        }
        return null;
    }
}
