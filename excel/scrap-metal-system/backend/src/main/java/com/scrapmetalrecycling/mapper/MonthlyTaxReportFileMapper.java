package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.MonthlyTaxReportFile;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface MonthlyTaxReportFileMapper extends BaseMapper<MonthlyTaxReportFile> {

    @Select("SELECT * FROM monthly_tax_report_files WHERE report_id = #{reportId} AND file_type = #{fileType} LIMIT 1")
    MonthlyTaxReportFile findByReportIdAndType(@Param("reportId") Long reportId,
                                               @Param("fileType") String fileType);

    /**
     * ファイル一覧（本体バイトは含まない — 一覧表示・メール草稿用）。
     * サイズ・行数は SQL 側で計算して返す（content 本体は転送しない）。
     * 行数 = LF 改行数 − 1（ヘッダ行を除く。ZIP は null）。
     */
    @Select("SELECT id, report_id, file_type, file_name, created_at, "
            + "length(content) AS byte_size, "
            + "CASE WHEN file_type <> 'ZIP' THEN "
            + "greatest(0, length(convert_from(content, 'UTF8')) "
            + " - length(replace(convert_from(content, 'UTF8'), chr(10), '')) - 1) "
            + "ELSE NULL END AS row_count "
            + "FROM monthly_tax_report_files WHERE report_id = #{reportId} ORDER BY id")
    List<MonthlyTaxReportFile> findMetaByReportId(@Param("reportId") Long reportId);
}
