package com.scrapmetalrecycling.util;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 会計年度（財年）の計算。<b>9月起算</b>。
 *
 * <p>Excel の売鉄記録は毎年 8 月末で締めて新しいシートに切り替えていた
 * （売鉄記録202408 / 売鉄記録202409-202508 …）。業主の年度感覚がそれなので、
 * 売鉄記録ページの「年度」もそこに合わせる。</p>
 *
 * <p>FY2026 = 2026-09-01 〜 2027-08-31。区間は常に<b>半開</b>
 * [開始, 翌年度開始) で扱う — 末日を含む閉区間にすると、同じ日の
 * 23:59:59 の伝票が落ちる／二重に数える事故が起きる。</p>
 */
public final class FiscalYearUtil {

    /** 年度の開始月（9月） */
    public static final int FISCAL_START_MONTH = 9;

    private FiscalYearUtil() {
    }

    /** その日が属する会計年度。8/31 は前年度、9/1 から新年度。 */
    public static int fiscalYearOf(LocalDate date) {
        return date.getMonthValue() >= FISCAL_START_MONTH ? date.getYear() : date.getYear() - 1;
    }

    public static int fiscalYearOf(LocalDateTime dateTime) {
        return fiscalYearOf(dateTime.toLocalDate());
    }

    /** 年度の開始時刻（FY2026 → 2026-09-01T00:00） */
    public static LocalDateTime fiscalStart(int fiscalYear) {
        return LocalDate.of(fiscalYear, FISCAL_START_MONTH, 1).atStartOfDay();
    }

    /** 年度の終端（<b>含まない</b>）。FY2026 → 2027-09-01T00:00 */
    public static LocalDateTime fiscalEndExclusive(int fiscalYear) {
        return fiscalStart(fiscalYear + 1);
    }

    /** 月の開始時刻 */
    public static LocalDateTime monthStart(int year, int month) {
        return LocalDate.of(year, month, 1).atStartOfDay();
    }

    /** 月の終端（<b>含まない</b>） */
    public static LocalDateTime monthEndExclusive(int year, int month) {
        return monthStart(year, month).plusMonths(1);
    }

    /**
     * 年度内の n 番目（0-11）の月の実年月。
     * FY2026 なら 0→2026-09, 3→2026-12, 4→2027-01。
     */
    public static LocalDate fiscalMonthAt(int fiscalYear, int index) {
        return LocalDate.of(fiscalYear, FISCAL_START_MONTH, 1).plusMonths(index);
    }
}
