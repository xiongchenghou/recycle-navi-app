package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.PayLaterRowDTO;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.mapper.PayLaterMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 後日払い（大王 2026-09-27）の「未払い一覧」と「支払う」。
 * 金の動き（出納帳へ 1 行・待ちを支払済みへ）は {@link CashManagementService#payLater} が 1 か所で持つ。
 */
@Service
@RequiredArgsConstructor
public class PayLaterService {

    /** 払ったものを一覧に出す期間 */
    static final int PAID_WINDOW_DAYS = 60;

    private final PayLaterMapper mapper;
    private final CashManagementService cashManagementService;

    @Transactional(readOnly = true)
    public List<PayLaterRowDTO> list(String state) {
        if ("paid".equalsIgnoreCase(state)) {
            return mapper.findPaidSince(LocalDate.now(JstBusinessDate.ZONE).minusDays(PAID_WINDOW_DAYS).atStartOfDay());
        }
        return mapper.findOpen();
    }

    /** 首页・出納帳の帯: 今日が約定日 N 件・期限切れ N 件（どちらも 0 なら画面は帯を出さない） */
    @Transactional(readOnly = true)
    public Map<String, Long> summary() {
        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        return Map.of("dueToday", mapper.countDueOn(today), "overdue", mapper.countOverdue(today));
    }

    @Transactional(readOnly = true)
    public PayLaterRowDTO findBySlipNo(int slipNo) {
        PayLaterRowDTO row = mapper.findBySlipNo(slipNo);
        if (row == null) {
            throw new ResourceNotFoundException("伝票No." + slipNo + " の後日払いは見つかりません");
        }
        return row;
    }

    /**
     * 支払う。1 度きり（2 度目・2 台同時は {@link CashManagementService#payLater} の行ロックの中で止まる）。
     * 伝票を刷っていなければ払えない（紙がお客様の手に無い）。
     */
    @Transactional
    public PayLaterRowDTO pay(long slipId, String operatorName) {
        PayLaterRowDTO before = mapper.findBySlipId(slipId);
        if (before == null) {
            throw new ResourceNotFoundException("後日払いの伝票が見つかりません: " + slipId);
        }
        if ("PAID".equals(before.getStatus())) {
            throw new IllegalStateException(paidMessage(before));
        }
        cashManagementService.payLater(slipId, operatorName);
        return mapper.findBySlipId(slipId);
    }

    static String paidMessage(PayLaterRowDTO row) {
        LocalDateTime at = row.getPaidAt();
        String when = at == null ? "" : at.getMonthValue() + "/" + at.getDayOfMonth() + " ";
        return "この伝票は " + when + "支払済みです" + (row.getPaidBy() == null ? "" : "（担当 " + row.getPaidBy() + "）")
                + "。二重に支払うことはできません";
    }
}
