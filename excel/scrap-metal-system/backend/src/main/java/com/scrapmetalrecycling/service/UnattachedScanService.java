package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;

/**
 * 🔴 <b>扫过证件却没挂到客户名下的受付</b>（大王 2026-10-12 問答卡「照这个做」・草図 W2Q6dqoNbqTDqR85RchtT8）。
 *
 * <p>受付で証件を読み、署名もして伝票も切ったのに、その写しが客の档案へ挂かっていない ——
 * 次の来店でまた読ませることになる。2026-10-12 に本番で 19 人見つかった（主档の住所が空・姓だけ、が原因。#788・#795 で直した）。
 * 直した後も別の原因が出たら<b>当日ここに出る</b>ようにする。開単は止めない・弹窗も出さない（データ健康ページの一欄だけ）。</p>
 *
 * <p>操作員が選べるのは 2 つ:
 * 「この方に紐付け」＝受付で PC が選んでいた客へ挂ける（主档が姓だけなら全名へ広げる・大王 10-12「当同一人，名字补成全名」）、
 * 「別の方なので紐付けない」＝代理の方・家族など。判断を {@code counter_intake_unattached_reviews} に残して一覧から外す。
 * どちらも受付・台帳の行は書き換えない。</p>
 */
@Service
@RequiredArgsConstructor
public class UnattachedScanService {
    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    /** 遡る日数。古いものは次の来店で読み直されている */
    static final int DAYS = 30;

    private final JdbcTemplate jdbc;
    private final CustomerIdDocumentIntakeService intakes;
    private final CustomerService customers;

    public record Row(long intakeId, String sessionId, LocalDateTime receivedAt, long customerId,
                      String masterName, String idName, String slipNos, String reason) {}

    /**
     * 対象: 完了した本番の受付・OCR 済みの表面・誰にも挂かっていない・客が統合されていない・法人でない・
     * この預かり以降の表面の写しが客に無い（あれば次回は読ませない）・「別の方」と判断されていない。
     */
    private static final String SELECT = """
            SELECT i.id AS intake_id, s.id::text AS session_id, s.created_at AS received_at, c.id AS customer_id, c.name AS master_name,
                   c.customer_kind, c.invoice_registration,
                   COALESCE(NULLIF(s.submitted_json::json->'declared'->>'name',''), i.id_name, i.ocr_json::json->>'name') AS id_name,
                   (SELECT string_agg(sl.slip_no::text, ',' ORDER BY sl.slip_no) FROM counter_session_slips css
                      JOIN slips sl ON sl.id = css.slip_id WHERE css.session_id = s.id) AS slip_nos,
                   (SELECT count(*) FROM customers d WHERE d.merged_into_customer_id IS NULL AND d.id <> c.id
                      AND NOT COALESCE(d.is_test, false)
                      AND regexp_replace(d.name, '[[:space:]　]', '', 'g') = regexp_replace(c.name, '[[:space:]　]', '', 'g')) AS same_name_others
            FROM counter_sessions s
            JOIN customer_id_document_intake i ON i.id = s.intake_id
            JOIN customers c ON c.id = s.customer_id
            WHERE s.status = 'COMPLETED' AND NOT s.test_mode AND NOT COALESCE(i.is_test, false)
              AND i.ocr_status = 'DONE' AND i.side = 'FRONT' AND i.attached_customer_id IS NULL
              AND c.merged_into_customer_id IS NULL AND NOT COALESCE(c.is_test, false)
              AND COALESCE(c.customer_kind, '') <> 'CORPORATE'
              AND NOT EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = c.id AND d.side = 'FRONT'
                              AND NOT COALESCE(d.is_test, false) AND d.created_at >= i.created_at)
              AND NOT EXISTS (SELECT 1 FROM counter_intake_unattached_reviews r WHERE r.intake_id = i.id)
            """;

    @Transactional(readOnly = true)
    public List<Row> list() {
        return jdbc.queryForList(SELECT + " AND s.created_at >= ? ORDER BY s.created_at DESC LIMIT 200",
                Timestamp.valueOf(LocalDateTime.now(JST).minusDays(DAYS))).stream()
                .filter(r -> !corporate(r)).map(UnattachedScanService::row).toList();
    }

    /** 受付で PC が選んでいた客へ挂ける。主档が姓だけ（証件はその姓の全名）なら名前を全名へ広げる */
    @Transactional
    public Row attach(long intakeId, CurrentActor actor) {
        Row row = current(intakeId);
        intakes.attach(row.customerId(), null, intakeId, actor);
        if ("SURNAME_ONLY".equals(row.reason()))
            customers.update(row.customerId(), CustomerDTO.builder().name(row.idName().strip()).build(), actor.name());
        return row;
    }

    /** 別の方なので挂けない。判断を残して一覧から外す（受付・証件・顧客は書き換えない） */
    @Transactional
    public void dismiss(long intakeId, CurrentActor actor) {
        current(intakeId);
        jdbc.update("INSERT INTO counter_intake_unattached_reviews(intake_id, decision, reviewed_by_operator_id, reviewed_by_name, reviewed_at) "
                        + "VALUES (?, 'NOT_SAME_PERSON', ?, ?, ?) ON CONFLICT (intake_id) DO NOTHING",
                intakeId, actor.operatorId(), actor.name(), Timestamp.valueOf(LocalDateTime.now(JST)));
    }

    /** いま一覧に載っている行だけを操作できる（別の画面で先に処理されていたら止める） */
    private Row current(long intakeId) {
        var rows = jdbc.queryForList(SELECT + " AND i.id = ?", intakeId).stream().filter(r -> !corporate(r)).toList();
        if (rows.isEmpty())
            throw new IdDocumentException(HttpStatus.CONFLICT, "UNATTACHED_SCAN_GONE", "この受付はもう一覧にありません（先に処理されています）");
        return row(rows.getFirst());
    }

    /**
     * 法人は対象外（運転手の写しを会社の档案へ挂けない）。Excel 時代の法人は区分が空で名前だけ「株式会社…」が多いので、
     * SQL の customer_kind だけでは足りない —— 後端の唯一の判定 {@link CustomerCategoryResolver#isCorporate} で見る（A 審 #799 P2）。
     */
    private static boolean corporate(Map<String, Object> r) {
        return CustomerCategoryResolver.isCorporate((String) r.get("customer_kind"), (String) r.get("master_name"),
                (String) r.get("invoice_registration"));
    }

    static Row row(Map<String, Object> r) {
        String master = (String) r.get("master_name");
        String id = (String) r.get("id_name");
        long others = ((Number) r.get("same_name_others")).longValue();
        Object at = r.get("received_at");
        return new Row(((Number) r.get("intake_id")).longValue(), (String) r.get("session_id"),
                at instanceof Timestamp ts ? ts.toLocalDateTime() : null, ((Number) r.get("customer_id")).longValue(),
                master, id, (String) r.get("slip_nos"), reason(master, id, others));
    }

    /**
     * 一覧に出す理由。並びは「人が判断すべき強さ」順:
     * 同名の別档案がある（どの档案か迷う）→ 名前が同じ → 主档が姓だけ → 名前が違う（代理・家族かもしれない）。
     */
    static String reason(String master, String id, long sameNameOthers) {
        if (sameNameOthers > 0) return "DUPLICATE_NAME";
        String a = JapaneseNameNormalizer.identityKey(master);
        if (!a.isEmpty() && a.equals(JapaneseNameNormalizer.identityKey(id))) return "SAME_NAME";
        if (CounterDocumentMatch.legacyNameCompatible(master, id)) return "SURNAME_ONLY";
        return "NAME_DIFFERS";
    }
}
