package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CompanyNameReview;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

/** 社名点検の控え（V125）。 */
@Mapper
public interface CompanyNameReviewMapper extends BaseMapper<CompanyNameReview> {

    /**
     * 次に点検する顧客（id 順・{@code afterId} より後）。統合された顧客は外す。
     * 控えが無い顧客と、控えを取った後に名前が変わった顧客だけ。法人かどうかは呼ぶ側
     * （{@code CustomerCategoryResolver}）が決める —— 同じ規則を SQL にもう 1 つ書かない。
     */
    @Select("SELECT c.id, c.name, c.customer_kind AS \"customerKind\", "
            + "c.invoice_registration AS \"invoiceRegistration\", "
            + "COALESCE(NULLIF(c.plate_region, ''), c.region) AS \"regionHint\" "
            + "FROM customers c LEFT JOIN company_name_reviews r ON r.customer_id = c.id "
            + "WHERE c.merged_into_customer_id IS NULL AND c.name IS NOT NULL AND btrim(c.name) <> '' "
            + "AND c.id > #{afterId} "
            + "AND (r.customer_id IS NULL OR r.checked_name <> c.name) "
            + "ORDER BY c.id LIMIT #{limit}")
    List<Map<String, Object>> findNextToReview(@Param("afterId") long afterId, @Param("limit") int limit);

    /**
     * 一覧（法人でない行・統合された顧客の行は出さない）。いまの顧客名も一緒に返す（点検後に変わっていれば画面で分かる）。
     * 統合された顧客の控えは統合先へ移さない（CustomerMergeContactsIntegrationTest の NOT_REPOINTED に理由）
     */
    @Select("SELECT r.customer_id AS \"customerId\", c.name AS \"currentName\", r.checked_name AS \"checkedName\", "
            + "r.grade, r.hit_step AS \"hitStep\", r.official_name AS \"officialName\", "
            + "r.corporate_number AS \"corporateNumber\", r.registration_number AS \"registrationNumber\", "
            + "r.invoice_registered AS \"invoiceRegistered\", r.address, r.closed, "
            + "r.candidate_count AS \"candidateCount\", r.reasons, r.attempts, r.checked_at AS \"checkedAt\" "
            + "FROM company_name_reviews r JOIN customers c ON c.id = r.customer_id "
            + "WHERE r.grade <> 'NOT_CORPORATE' AND c.merged_into_customer_id IS NULL "
            + "ORDER BY CASE r.grade WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'CHECK' THEN 3 ELSE 4 END, r.customer_id")
    List<Map<String, Object>> findListRows();

    /** 等級ごとの件数（NOT_CORPORATE も含む —— 進み具合の母数に使う） */
    @Select("SELECT grade, COUNT(*) AS n FROM company_name_reviews GROUP BY grade")
    List<Map<String, Object>> countByGrade();

    /** 統合されていない顧客の総数（進み具合の母数） */
    @Select("SELECT COUNT(*) FROM customers WHERE merged_into_customer_id IS NULL AND name IS NOT NULL AND btrim(name) <> ''")
    long countLiveCustomers();
}
