package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.Invoice;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;
import java.util.Map;

@Mapper
public interface InvoiceMapper extends BaseMapper<Invoice> {

    /** 顧客の請求書一覧（取消・無効化済みを除く。旧ACTIVE行と新ISSUED/PARTIAL/PAID行の両方を含む） */
    @Select("SELECT * FROM invoices WHERE customer_id = #{customerId} " +
            "AND status NOT IN ('CANCELLED', 'INACTIVE') ORDER BY invoice_no")
    List<Invoice> findByCustomerId(@Param("customerId") Long customerId);

    @Select("SELECT * FROM invoices WHERE " +
            "invoice_no LIKE CONCAT('%', #{keyword}, '%') " +
            "OR customer_name LIKE CONCAT('%', #{keyword}, '%') " +
            "ORDER BY updated_at DESC NULLS LAST")
    List<Invoice> search(@Param("keyword") String keyword);

    /**
     * 月末締めで発行した本物の請求書だけを返す（F8-D）。
     *
     * <p>この表には性質の違う 2 種類の行が同居している — 顧客詳細で手入力する
     * 「請求書番号メモ」(ACTIVE/INACTIVE) と、出荷を集約して発行した請求書
     * (ISSUED/PARTIAL/PAID/CANCELLED)。売掛金画面に出すのは後者だけなので、
     * 一覧の時点で分ける（画面側で status を見て弾くと、メモ行が混じった件数が
     * そのまま「今月の請求書は 87 件」として出る）。</p>
     */
    @Select("SELECT * FROM invoices WHERE status IN ('ISSUED','PARTIAL','PAID','CANCELLED') " +
            "ORDER BY issue_date DESC NULLS LAST, id DESC")
    List<Invoice> findIssuedFamily();

    /** 請求書ごとの紐付け出荷件数。一覧の件数列を 1 往復で埋めるため（請求書 1 件ずつ数えない） */
    @Select("SELECT invoice_id AS invoice_id, COUNT(*) AS cnt FROM shipments " +
            "WHERE invoice_id IS NOT NULL GROUP BY invoice_id")
    List<Map<String, Object>> countShipmentsByInvoice();
}
