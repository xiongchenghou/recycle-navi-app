package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CashExpenseRequest;
import org.springframework.stereotype.Component;

import java.time.LocalDate;

/**
 * 🔴 小口現金の支出の<b>日付の門</b>。<b>今日（サーバー業務日）の記録だけ通す</b>。
 *
 * <p>従来、後端に日付の検査が無く、直接 API を叩けば<b>明日でも去年でも</b>任意の日付で書けた（前端が業務日に
 * 固定していただけ）。現金管理モードでは、帳簿の日付だけ過去・現金事件は今日、で小口帳と現金管理の 2 冊が分裂する。</p>
 *
 * <p>過去日付の補記（大王 2026-10-05「補記は A」: 旧モードだけ・監査・送付済みの月は理由必須）は、この門を
 * 画面・監査と一緒に次の段で開ける。この段では<b>閉じたまま</b>にする。</p>
 *
 * <p>旧モードの書込み（{@link CashTwoWalletCommandService}）と現金管理モードの書込み
 * （{@link CashBusinessTransactionService}）の両方がここを呼ぶ。<b>同じキーの再送（冪等の再生）はこの門より前に
 * 返している</b>ので、翌日に再送しても弾かない。</p>
 */
@Component
public class PettyExpenseDateGuard {

    private final CashControlService cashControl;

    public PettyExpenseDateGuard(CashControlService cashControl) {
        this.cashControl = cashControl;
    }

    public void require(CashExpenseRequest command, boolean cashControlStarted) {
        LocalDate serverDate = cashControl.closingServerTime().businessDate();
        LocalDate date = command.getDate();
        if (date.isAfter(serverDate)) {
            throw cashControl.businessValidation("CASH_EXPENSE_DATE_FUTURE",
                    "費用日付は今日（" + serverDate + "）より後にできません");
        }
        if (date.isBefore(serverDate)) {
            throw cashControl.businessConflict("CASH_BACKDATE_NOT_ALLOWED", cashControlStarted
                    ? "現金管理を開始しているため、過去の日付には記録できません。当日の分として記録してください"
                    : "過去の日付への記録は現在できません。業務日（" + serverDate + "）の分として記録してください。"
                            + "日付が変わっていたら画面を開き直してください");
        }
    }
}
