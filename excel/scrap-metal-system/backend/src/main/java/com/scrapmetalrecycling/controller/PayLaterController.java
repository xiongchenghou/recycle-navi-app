package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.PayLaterRowDTO;
import com.scrapmetalrecycling.service.PayLaterService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * 後日払い（大王 2026-09-27）: 未払い一覧・今日期日と期限切れの件数・伝票 No で探す・支払う。
 *
 * <p>役割の注釈は付けない —— 大王 11:1x「所有操作员都能按『支払う』（记经手人）」。
 * 誰が押したかは JWT の操作員名を担当として残す（ボディでは受けない＝なりすまし防止）。</p>
 */
@RestController
@RequestMapping("/pay-later")
@RequiredArgsConstructor
public class PayLaterController {

    private final PayLaterService payLaterService;

    /** state=open（既定・まだ）/ paid（払った・直近 60 日） */
    @GetMapping
    public List<PayLaterRowDTO> list(@RequestParam(name = "state", required = false) String state) {
        return payLaterService.list(state);
    }

    @GetMapping("/summary")
    public Map<String, Long> summary() {
        return payLaterService.summary();
    }

    @GetMapping("/slip/{slipNo}")
    public PayLaterRowDTO bySlipNo(@PathVariable int slipNo) {
        return payLaterService.findBySlipNo(slipNo);
    }

    @PostMapping("/{slipId}/pay")
    public PayLaterRowDTO pay(@PathVariable long slipId, HttpServletRequest request) {
        return payLaterService.pay(slipId, (String) request.getAttribute("operatorName"));
    }
}
