package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.LocalDateTime;

/**
 * 本人確認書を刷る —— <b>刷るたびに監査を残す</b>（大王 2026-09-26 12:1x
 * 「每打印一次都记审计（谁、什么时候、哪一张伝票）」）。
 *
 * <p>🔴 <b>監査が書けなければ紙も返さない</b>（同じトランザクション）。証件の画像の口
 * （{@code GET /id-document-intake/{id}/image}）と同じ向き —— 生年月日・証件番号・証件の写しが
 * 載った紙が、誰が刷ったか分からないまま出ていく形を作らない。</p>
 *
 * <ul>
 *   <li>伝票の監査 {@code slip_audit_log}: action {@code HONNIN_PRINT}・誰（id と名前）・いつ・どの伝票</li>
 *   <li>証件の写しを紙に載せた便だけ、証件の閲覧 {@code INTAKE_VIEW} も残す（画面で見たのと同じ扱い）</li>
 * </ul>
 */
@Service
public class HonninKakuninPrintService {

    private final HonninKakuninPdfService pdf;
    private final JdbcTemplate jdbc;
    private final CustomerIdDocumentAuditService idAudit;

    public HonninKakuninPrintService(HonninKakuninPdfService pdf, JdbcTemplate jdbc,
                                     CustomerIdDocumentAuditService idAudit) {
        this.pdf = pdf;
        this.jdbc = jdbc;
        this.idAudit = idAudit;
    }

    @Transactional
    public byte[] print(long slipId, CurrentActor actor) {
        if (Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM slip_legal_ledger l WHERE l.slip_id = ?"
                + " AND NOT (" + HonninKakuninScope.IN_SCOPE_L + "))", Boolean.class, slipId))) {
            throw new IllegalArgumentException(HonninKakuninScope.REASON);
        }
        HonninKakuninPdfService.Printed printed = pdf.render(slipId, actor.name());
        jdbc.update("INSERT INTO slip_audit_log (slip_id, slip_no, action, new_data, operator_id, operator_name, created_at) "
                        + "VALUES (?, ?, 'HONNIN_PRINT', ?, ?, ?, ?)",
                slipId, printed.slipNo(),
                "{\"intakeId\":" + (printed.intakeId() == null ? "null" : printed.intakeId()) + "}",
                actor.operatorId(), actor.name(),
                Timestamp.valueOf(LocalDateTime.now(JstBusinessDate.ZONE)));
        if (printed.intakeId() != null) {
            idAudit.recordIntake(printed.intakeId(), "FRONT", "INTAKE_VIEW", actor,
                    "本人確認書を印刷（伝票 No." + printed.slipNo() + "）");
        }
        return printed.pdf();
    }
}
