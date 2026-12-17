package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.HonninTotalsService.Group;
import com.scrapmetalrecycling.service.HonninTotalsService.Slip;
import com.scrapmetalrecycling.service.HonninTotalsService.Totals;
import com.scrapmetalrecycling.service.HonninTotalsService.UnitQty;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * {@link HonninTotalsService} の合計を Excel にする（合計・品目別・月別・伝票一覧の 4 枚）。計算はしない。
 * 書類なので画面の言語では変えず、いつも日本語。数量は<b>単位ごとに列を分ける</b>（Excel で足しても kg と本が混ざらない）。
 */
public final class HonninTotalsXlsx {

    static final String REST_LABEL = "品目の明細に無い分";
    private static final DateTimeFormatter D = DateTimeFormatter.ofPattern("yyyy/MM/dd");
    private static final DateTimeFormatter DT = DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm");

    private final Workbook wb = new XSSFWorkbook();
    private final CellStyle text = wb.createCellStyle();
    private final CellStyle head = wb.createCellStyle();
    private final CellStyle title = wb.createCellStyle();
    private final CellStyle yen = wb.createCellStyle();
    private final CellStyle qty = wb.createCellStyle();
    private final Totals t;
    private final List<String> units;

    private HonninTotalsXlsx(Totals t) {
        this.t = t;
        Set<String> all = new LinkedHashSet<>(List.of("kg"));
        t.qty().forEach(u -> all.add(u.unit()));
        t.slips().forEach(s -> s.qty().forEach(u -> all.add(u.unit())));
        this.units = List.copyOf(all);
        Font bold = wb.createFont();
        bold.setBold(true);
        Font big = wb.createFont();
        big.setBold(true);
        big.setFontHeightInPoints((short) 14);
        title.setFont(big);
        head.setFont(bold);
        head.setBorderBottom(BorderStyle.THIN);
        yen.setDataFormat(wb.createDataFormat().getFormat("#,##0"));
        qty.setDataFormat(wb.createDataFormat().getFormat("#,##0.0#"));
    }

    /** @param name 画面で選んだ人の名前（全部の伝票なら null） */
    public static byte[] of(Totals t, String name, LocalDateTime now) {
        HonninTotalsXlsx x = new HonninTotalsXlsx(t);
        try (Workbook wb = x.wb; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            x.summary(name, now);
            x.groups("品目別", "品目", t.products(), true);
            x.groups("月別", "月", t.months(), false);
            x.slips();
            wb.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("合計の Excel を作れませんでした", e);
        }
    }

    public static String fileName(Totals t, String name) {
        String who = name == null || name.isBlank() ? "全部の伝票" : name.trim().replaceAll("[\\\\/:*?\"<>|\\s\\p{Cntrl}]+", "");
        return "取引の合計_" + who + "_" + t.count() + "件.xlsx";
    }

    private void summary(String name, LocalDateTime now) {
        Sheet s = wb.createSheet("合計");
        widths(s, 24, 40);
        int r = 0;
        put(s.createRow(r++), 0, title, "取引の合計");
        r++;
        r = pair(s, r, "お名前", name == null || name.isBlank() ? "全部の伝票" : name.trim());
        r = pair(s, r, "期間", t.from() == null ? "" : day(t.from()) + " 〜 " + day(t.to()));
        Row n = s.createRow(r++);
        put(n, 0, head, "取引の回数");
        num(n, 1, yen, t.count());
        for (String u : units) {
            Row q = s.createRow(r++);
            put(q, 0, head, unitHead(u));
            num(q, 1, qty, qtyOf(t.qty(), u).doubleValue());
        }
        Row y = s.createRow(r++);
        put(y, 0, head, "お支払いした金額（円・税込）");
        num(y, 1, yen, t.amount());
        r = pair(s, r, "作成日時", now.format(DT));
        r++;
        put(s.createRow(r++), 0, text, "2026年9月26日以降の取引だけです（それより前は旧 Excel の記録）。作廃した伝票・売却の伝票・まだ印刷していない伝票は入っていません。");
        if (t.restSlips() > 0) {
            put(s.createRow(r), 0, text, "品目の金額の合計が伝票の金額と違う伝票が " + t.restSlips() + " 件あります。差は「" + REST_LABEL + "」に入れています。");
        }
    }

    private int pair(Sheet s, int r, String label, String value) {
        Row row = s.createRow(r);
        put(row, 0, head, label);
        put(row, 1, text, value);
        return r + 1;
    }

    private void groups(String sheet, String first, List<Group> groups, boolean rest) {
        Sheet s = wb.createSheet(sheet);
        widths(s, 30, 10);
        int r = 0;
        Row h = s.createRow(r++);
        put(h, 0, head, first);
        put(h, 1, head, "取引の回数");
        unitHeads(s, h, 2);
        put(h, 2 + units.size(), head, "金額（円）");
        s.setColumnWidth(2 + units.size(), 16 * 256);
        for (Group g : groups) {
            Row x = s.createRow(r++);
            put(x, 0, text, g.label() == null ? "（記録なし）" : g.label());
            num(x, 1, yen, g.slips());
            qtys(x, 2, g.qty());
            num(x, 2 + units.size(), yen, g.amount());
        }
        if (rest && t.restSlips() > 0) {
            Row x = s.createRow(r++);
            put(x, 0, text, REST_LABEL);
            num(x, 1, yen, t.restSlips());
            num(x, 2 + units.size(), yen, t.restAmount());
        }
        Row f = s.createRow(r);
        put(f, 0, head, "合計");
        num(f, 1, yen, t.count());
        qtys(f, 2, t.qty());
        num(f, 2 + units.size(), yen, t.amount());
        s.createFreezePane(0, 1);
    }

    private void slips() {
        Sheet s = wb.createSheet("伝票一覧");
        widths(s, 12, 18, 26, 22, 50);
        String[] heads = {"伝票番号", "取引日時", "名義", "車牌", "品目"};
        Row h = s.createRow(0);
        for (int i = 0; i < heads.length; i++) put(h, i, head, heads[i]);
        unitHeads(s, h, heads.length);
        int yenCol = heads.length + units.size();
        put(h, yenCol, head, "金額（円）");
        s.setColumnWidth(yenCol, 16 * 256);
        int r = 1;
        for (Slip x : t.slips()) {
            Row row = s.createRow(r++);
            row.createCell(0).setCellValue(x.slipNo());
            put(row, 1, text, x.at() != null ? x.at().format(DT) : day(x.on()));
            put(row, 2, text, x.name());
            put(row, 3, text, x.plate());
            put(row, 4, text, x.items());
            qtys(row, heads.length, x.qty());
            num(row, yenCol, yen, x.amount());
        }
        s.createFreezePane(0, 1);
    }

    private void unitHeads(Sheet s, Row h, int col) {
        for (int i = 0; i < units.size(); i++) {
            put(h, col + i, head, unitHead(units.get(i)));
            s.setColumnWidth(col + i, 14 * 256);
        }
    }

    private static String unitHead(String unit) {
        return "kg".equals(unit) ? "重量（kg）" : "数量（" + unit + "）";
    }

    /** 無い単位の欄は空のまま（0 と書くと「0 だった」になる） */
    private void qtys(Row row, int col, List<UnitQty> qtys) {
        for (int i = 0; i < units.size(); i++) {
            BigDecimal q = qtyOf(qtys, units.get(i));
            if (q.signum() != 0) num(row, col + i, qty, q.doubleValue());
        }
    }

    private static BigDecimal qtyOf(List<UnitQty> qtys, String unit) {
        return qtys.stream().filter(u -> u.unit().equals(unit)).map(UnitQty::qty).findFirst().orElse(BigDecimal.ZERO);
    }

    private static String day(LocalDate d) {
        return d == null ? "" : d.format(D);
    }

    private static void widths(Sheet s, int... chars) {
        for (int i = 0; i < chars.length; i++) s.setColumnWidth(i, chars[i] * 256);
    }

    private static void put(Row row, int col, CellStyle style, String value) {
        Cell c = row.createCell(col);
        c.setCellValue(value == null ? "" : value);
        c.setCellStyle(style);
    }

    private static void num(Row row, int col, CellStyle style, double value) {
        Cell c = row.createCell(col);
        c.setCellValue(value);
        c.setCellStyle(style);
    }
}
