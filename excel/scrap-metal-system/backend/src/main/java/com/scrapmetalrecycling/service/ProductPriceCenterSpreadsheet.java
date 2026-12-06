package com.scrapmetalrecycling.service;

import org.apache.poi.openxml4j.util.ZipSecureFile;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/** 价格中心专用的受限 XLSX 格式；不接受公式、多工作表或任意列结构。 */
public final class ProductPriceCenterSpreadsheet {
    private static final int MAX_FILE_BYTES = 1_048_576;
    private static final List<String> HEADERS = List.of(
            "商品コード", "商品名（変更不可）", "単位（変更不可）", "内部状態（変更不可）",
            "価格（円）", "官网公开（公開/非公開）", "行バージョン（変更不可）");

    static {
        ZipSecureFile.setMinInflateRatio(0.01d);
        ZipSecureFile.setMaxEntrySize(5L * 1024 * 1024);
        ZipSecureFile.setMaxTextSize(1L * 1024 * 1024);
    }

    public byte[] writeTemplate(List<PriceCenterService.ProductImportRow> rows) {
        try (XSSFWorkbook workbook = new XSSFWorkbook(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet("官网価格中心");
            Row header = sheet.createRow(0);
            for (int column = 0; column < HEADERS.size(); column++) {
                header.createCell(column).setCellValue(HEADERS.get(column));
                sheet.setColumnWidth(column, column == 1 ? 8_000 : 4_800);
            }
            for (int index = 0; index < rows.size(); index++) {
                PriceCenterService.ProductImportRow source = rows.get(index);
                Row row = sheet.createRow(index + 1);
                row.createCell(0).setCellValue(source.canonicalCode());
                row.createCell(1).setCellValue(source.name());
                row.createCell(2).setCellValue(source.unit());
                row.createCell(3).setCellValue(source.internalActive() ? "有効" : "停止");
                row.createCell(4).setCellValue(source.price().longValueExact());
                row.createCell(5).setCellValue(source.websitePublicActive() ? "公開" : "非公開");
                row.createCell(6).setCellValue(source.rowVersion());
            }
            sheet.createFreezePane(0, 1);
            workbook.write(output);
            return output.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("Excel テンプレートを作成できませんでした", e);
        }
    }

    public List<PriceCenterService.ProductImportRow> readTemplate(byte[] source) {
        if (source == null || source.length == 0 || source.length > MAX_FILE_BYTES) {
            throw new IllegalArgumentException("1MB 以下の Excel テンプレートを指定してください");
        }
        try (XSSFWorkbook workbook = new XSSFWorkbook(new ByteArrayInputStream(source))) {
            if (workbook.getNumberOfSheets() != 1) {
                throw new IllegalArgumentException("Excel テンプレートは 1 シートのみ使用できます");
            }
            var sheet = workbook.getSheetAt(0);
            if (sheet.getLastRowNum() < 1) {
                throw new IllegalArgumentException("Excel テンプレートに商品行がありません");
            }
            for (int column = 0; column < HEADERS.size(); column++) {
                if (!HEADERS.get(column).equals(cellText(sheet.getRow(0), column, 1))) {
                    throw new IllegalArgumentException("Excel テンプレートの見出しが一致しません");
                }
            }
            List<PriceCenterService.ProductImportRow> rows = new ArrayList<>();
            for (int rowIndex = 1; rowIndex <= sheet.getLastRowNum(); rowIndex++) {
                int displayRow = rowIndex + 1;
                Row row = sheet.getRow(rowIndex);
                if (row == null) throw new IllegalArgumentException("Excel テンプレートに空行があります（" + displayRow + " 行目）");
                String canonicalCode = required(cellText(row, 0, displayRow), displayRow, "商品コード");
                String name = required(cellText(row, 1, displayRow), displayRow, "商品名");
                String unit = required(cellText(row, 2, displayRow), displayRow, "単位");
                boolean internalActive = switch (cellText(row, 3, displayRow)) {
                    case "有効" -> true;
                    case "停止" -> false;
                    default -> throw new IllegalArgumentException("内部状態は有効または停止です（" + displayRow + " 行目）");
                };
                BigDecimal price = positiveInteger(cellText(row, 4, displayRow), displayRow, "価格");
                boolean websitePublicActive = switch (cellText(row, 5, displayRow)) {
                    case "公開" -> true;
                    case "非公開" -> false;
                    default -> throw new IllegalArgumentException("官网公开は公開または非公開です（" + displayRow + " 行目）");
                };
                long rowVersion = nonNegativeInteger(cellText(row, 6, displayRow), displayRow, "行バージョン");
                rows.add(new PriceCenterService.ProductImportRow(canonicalCode, name, unit, internalActive,
                        price, websitePublicActive, rowVersion));
            }
            return List.copyOf(rows);
        } catch (IOException e) {
            throw new IllegalArgumentException("Excel テンプレートを読み込めませんでした", e);
        }
    }

    private String cellText(Row row, int column, int displayRow) {
        if (row == null || row.getCell(column) == null) {
            throw new IllegalArgumentException("Excel テンプレートの必須セルが空です（" + displayRow + " 行目）");
        }
        Cell cell = row.getCell(column);
        if (cell.getCellType() == CellType.FORMULA) {
            throw new IllegalArgumentException("Excel テンプレート内の数式は使用できません（" + displayRow + " 行目）");
        }
        return new DataFormatter().formatCellValue(cell).trim();
    }

    private String required(String value, int displayRow, String name) {
        if (value.isBlank()) throw new IllegalArgumentException(name + " は必須です（" + displayRow + " 行目）");
        return value;
    }

    private BigDecimal positiveInteger(String value, int displayRow, String name) {
        long result = nonNegativeInteger(value, displayRow, name);
        if (result < 1) throw new IllegalArgumentException(name + " は 1 以上の整数です（" + displayRow + " 行目）");
        return BigDecimal.valueOf(result);
    }

    private long nonNegativeInteger(String value, int displayRow, String name) {
        try {
            long result = new BigDecimal(value).longValueExact();
            if (result < 0) throw new NumberFormatException();
            return result;
        } catch (NumberFormatException | ArithmeticException e) {
            throw new IllegalArgumentException(name + " は 0 以上の整数です（" + displayRow + " 行目）");
        }
    }
}
