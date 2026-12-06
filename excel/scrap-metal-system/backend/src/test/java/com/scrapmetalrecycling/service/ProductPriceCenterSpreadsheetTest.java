package com.scrapmetalrecycling.service;

import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.lang.reflect.Method;
import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ProductPriceCenterSpreadsheetTest {

    private final List<PriceCenterService.ProductImportRow> roster = List.of(
            new PriceCenterService.ProductImportRow("prod-00001", "鉄くず", "kg", true,
                    BigDecimal.valueOf(43), true, 4L),
            new PriceCenterService.ProductImportRow("prod-00002", "銅A", "kg", true,
                    BigDecimal.valueOf(900), false, 8L));

    @Test
    void workbookTemplateRoundTripsTheExactImportRoster() throws Exception {
        Object spreadsheet = spreadsheet();
        Method write = spreadsheet.getClass().getMethod("writeTemplate", List.class);
        Method read = spreadsheet.getClass().getMethod("readTemplate", byte[].class);

        byte[] workbook = (byte[]) write.invoke(spreadsheet, roster);

        @SuppressWarnings("unchecked")
        List<PriceCenterService.ProductImportRow> parsed =
                (List<PriceCenterService.ProductImportRow>) read.invoke(spreadsheet, workbook);
        assertThat(parsed).containsExactlyElementsOf(roster);
    }

    @Test
    void workbookTemplateRejectsFormulaCellsInsteadOfEvaluatingThem() throws Exception {
        Object spreadsheet = spreadsheet();
        Method write = spreadsheet.getClass().getMethod("writeTemplate", List.class);
        Method read = spreadsheet.getClass().getMethod("readTemplate", byte[].class);
        byte[] workbook = (byte[]) write.invoke(spreadsheet, roster);
        try (XSSFWorkbook xlsx = new XSSFWorkbook(new ByteArrayInputStream(workbook));
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            xlsx.getSheetAt(0).getRow(1).getCell(4).setCellFormula("1+42");
            xlsx.write(output);
            byte[] formulaWorkbook = output.toByteArray();

            assertThatThrownBy(() -> read.invoke(spreadsheet, formulaWorkbook))
                    .hasRootCauseInstanceOf(IllegalArgumentException.class)
                    .hasRootCauseMessage("Excel テンプレート内の数式は使用できません（2 行目）");
        }
    }

    private Object spreadsheet() throws Exception {
        return Class.forName("com.scrapmetalrecycling.service.ProductPriceCenterSpreadsheet")
                .getConstructor().newInstance();
    }
}
