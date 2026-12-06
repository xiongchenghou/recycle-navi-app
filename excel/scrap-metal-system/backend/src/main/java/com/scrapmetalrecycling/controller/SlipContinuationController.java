package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.SlipContinuationService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 7 行を超えた取引の続き伝票（V124・BOARD #34）。読み取りだけ —— 作るのは {@code POST /slips}
 * （{@code continuationOfSlipId}）、受付への結び付けは {@code POST /counter/sessions/{id}/attach-slip}。
 *
 * <p>{@code SlipController} と同じ {@code /slips} の下。権限も {@code GET /slips/{id}} と同じ（ログイン済みなら読める）。</p>
 */
@RestController
@RequestMapping("/slips")
@RequiredArgsConstructor
public class SlipContinuationController {

    private final SlipContinuationService continuations;

    /** 行数 n をどう分けるか（各枚の行数）。🔴 開単頁の分隔線はこれだけを見る —— 前端に切り方を置かない */
    @GetMapping("/continuation-plan")
    public ResponseEntity<List<Integer>> plan(@RequestParam int rows) {
        return ResponseEntity.ok(continuations.plan(rows));
    }

    /** その伝票の束（作廃を除く・1 枚目が先頭）と、後端の各枚の合計を足した束の合計 */
    /** 拆単の束（V138）。束が無ければ 204。印紙を引き受ける伝票・束の合計は後端が算出する（画面は計算し直さない） */
    @GetMapping("/{id}/split-bundle")
    public ResponseEntity<SlipContinuationService.SplitBundle> splitBundle(@PathVariable Long id) {
        return continuations.splitBundleOf(id).map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    @GetMapping("/{id}/continuation-group")
    public ResponseEntity<SlipContinuationService.Group> group(@PathVariable Long id) {
        return ResponseEntity.ok(continuations.groupOf(id));
    }
}
