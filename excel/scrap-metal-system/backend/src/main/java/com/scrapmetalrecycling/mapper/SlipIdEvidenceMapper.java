package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.SlipIdEvidenceSql;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

/**
 * 取引履歴の「証件」列（規格 §3.5・§3.7）の読み口。<b>画像のバイトは 1 つも選ばない</b>
 * （原図は 1 枚 平均 344KB。1 頁 100 行で 30MB を超える）。バイトは小図の端点が 1 枚ずつ
 * id と sha256 で引く（{@code SlipIdEvidenceService}）。
 */
@Mapper
public interface SlipIdEvidenceMapper {

    /**
     * 伝票ごとの証件の態と、表示に要る事実を 1 本で引く（一覧の 1 頁につき 1 回）。
     *
     * <ul>
     *   <li>{@code state} … {@link SlipIdEvidenceSql#STATE}</li>
     *   <li>{@code intake_*} … 台帳が凍結した受付の預かり（表）。小図の端点は {@code intake_side='FRONT'} を自分で確かめる
     *       （台帳のもう 1 本の書き込み経路は表裏を見ていない）</li>
     *   <li>{@code on_file_since} … 顧客の控え（表）が<b>初めて</b>登録された時刻。
     *       {@code customer_id_documents.created_at} は撮り直しの upsert で上書きされる（＝今の控えを取った時刻）ので、
     *       監査の「取得系」動作の最古と LEAST を取る（監査の無い古い行の受け皿）。</li>
     *   <li>{@code file_front_doc_type} … 小図の端点が選ぶのと同じ 1 枚（個人の枠を先・新しい順）の書類種別</li>
     *   <li>{@code has_back} … 裏が在るか（どの枠でも）。「なし」の伝票の「裏だけ在る」に使う</li>
     *   <li>{@code personal_back_doc_type} … 個人の枠（{@code contact_id IS NULL}）の・テストでない裏<b>自身</b>の書類種別。
     *       拡大が取りに行く裏もこの 1 枚（顧客の画像端点を担当者なしで呼ぶ）。NULL ＝ 裏が無いか種別不明 ＝ 出さない
     *       （表の種別からは推さない —— 表と裏は別々に上書きされる。{@code SlipIdEvidenceService#backViewable}）</li>
     * </ul>
     */
    @Select("<script>"
            + "SELECT slips.id AS slip_id, slips.customer_id AS customer_id, slips.transaction_date AS transaction_date, "
            + SlipIdEvidenceSql.STATE + " AS state, "
            + "l.id_front_intake_id AS id_front_intake_id, l.antique_check_method AS antique_check_method, "
            + "i.side AS intake_side, i.sha256 AS intake_sha256, i.created_at AS intake_created_at, "
            + "i.ocr_extracted_at AS intake_ocr_extracted_at, i.expires_on AS intake_expires_on, "
            + "i.doc_type AS intake_doc_type, "
            + "LEAST("
            + "(SELECT MIN(a.created_at) FROM customer_id_document_audit a "
            + "WHERE a.customer_id = slips.customer_id AND a.document_side = 'FRONT' "
            + "AND a.action IN ('UPLOAD','SCAN','ATTACH','FORCE_ATTACH')), "
            + "(SELECT MIN(d.created_at) FROM customer_id_documents d WHERE d.customer_id = slips.customer_id "
            + "AND d.side = 'FRONT' AND NOT d.is_test)"
            + ") AS on_file_since, "
            + "(SELECT d.doc_type FROM customer_id_documents d WHERE d.customer_id = slips.customer_id "
            + "AND d.side = 'FRONT' AND NOT d.is_test "
            + "ORDER BY (d.contact_id IS NULL) DESC, d.created_at DESC, d.id DESC LIMIT 1) AS file_front_doc_type, "
            + "EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = slips.customer_id "
            + "AND d.side = 'BACK' AND NOT d.is_test) AS has_back, "
            + "(SELECT d.doc_type FROM customer_id_documents d WHERE d.customer_id = slips.customer_id "
            + "AND d.side = 'BACK' AND d.contact_id IS NULL AND NOT d.is_test "
            + "ORDER BY d.created_at DESC, d.id DESC LIMIT 1) AS personal_back_doc_type "
            + "FROM slips "
            + "LEFT JOIN slip_legal_ledger l ON l.slip_id = slips.id "
            + "LEFT JOIN customer_id_document_intake i ON i.id = l.id_front_intake_id "
            + "WHERE slips.id IN "
            + "<foreach item='sid' collection='ids' open='(' separator=',' close=')'>#{sid}</foreach>"
            + "</script>")
    List<Map<String, Object>> findForSlips(@Param("ids") List<Long> ids);

    /**
     * 「控えだけ」（{@code ON_FILE}）の伝票に出す、顧客の控えの表を 1 顧客 1 枚選ぶ。
     *
     * <p>選び方は {@link #findForSlips} の {@code file_front_doc_type} と同じ（個人の枠を先・新しい順）。
     * テストの写しは出さない（{@link SlipIdEvidenceSql#STATE} の ON_FILE と同じ条件）。</p>
     */
    @Select("<script>"
            + "SELECT DISTINCT ON (d.customer_id) d.id AS document_id, d.customer_id AS customer_id, "
            + "d.contact_id AS contact_id, d.sha256 AS sha256, d.doc_type AS doc_type, d.created_at AS created_at "
            + "FROM customer_id_documents d "
            + "WHERE d.side = 'FRONT' AND NOT d.is_test AND d.customer_id IN "
            + "<foreach item='cid' collection='customerIds' open='(' separator=',' close=')'>#{cid}</foreach> "
            + "ORDER BY d.customer_id, (d.contact_id IS NULL) DESC, d.created_at DESC, d.id DESC"
            + "</script>")
    List<Map<String, Object>> findFileFronts(@Param("customerIds") List<Long> customerIds);
}
