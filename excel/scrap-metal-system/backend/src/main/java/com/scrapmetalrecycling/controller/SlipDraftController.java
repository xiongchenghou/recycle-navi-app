package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.entity.SlipDraft;
import com.scrapmetalrecycling.service.SlipDraftService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 伝票の下書き（V18）。
 *
 * <p><b>{@code @Valid} を付けない</b>のがこの Controller の要点である。
 * 下書きは「情報が揃う前に保存する」ためのものなので、
 * Bean Validation が入口で 400 を返してしまうと機能自体が成立しない
 * （{@code CreateSlipRequest} は顧客名・品名・重量・単価を必須にしている）。</p>
 *
 * <p>権限は「ログインしていること」のみ。下書きは各自の書きかけであり、
 * 本人以外は読み書きできない（サービス層で所有者を確認する）。
 * 作った本人が消せるので、F6 で物理削除が ADMIN 限定になっている
 * 伝票本体とは違い、掃除に管理者を必要としない。</p>
 */
@RestController
@RequestMapping("/slip-drafts")
@RequiredArgsConstructor
public class SlipDraftController {

    private final SlipDraftService draftService;

    @GetMapping
    public ResponseEntity<List<SlipDraft>> list(HttpServletRequest http) {
        return ResponseEntity.ok(draftService.listMine(operatorId(http)));
    }

    @GetMapping("/{id}")
    public ResponseEntity<SlipDraft> get(@PathVariable Long id, HttpServletRequest http) {
        return ResponseEntity.ok(draftService.get(id, operatorId(http)));
    }

    /** 待ちの今の態（V179）。行が無くても 404 にせず GONE を返す（元のタブが「伝票になった」を知る） */
    @GetMapping("/{id}/state")
    public ResponseEntity<SlipDraftService.WaitState> state(@PathVariable Long id) {
        return ResponseEntity.ok(draftService.waitState(id));
    }

    /** 検証しない。中途半端な内容こそがこの API の入力である */
    @PostMapping
    public ResponseEntity<SlipDraft> create(@RequestBody SlipDraft draft, HttpServletRequest http) {
        SlipDraft saved = draftService.create(draft, operatorId(http), operatorName(http));
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @PutMapping("/{id}")
    public ResponseEntity<SlipDraft> update(@PathVariable Long id,
                                            @RequestBody SlipDraft draft,
                                            HttpServletRequest http) {
        return ResponseEntity.ok(draftService.update(id, draft, operatorId(http), operatorName(http)));
    }

    /** 全員の「⏸ 第 N 回待ち」（V179）。誰の物でも見える（車号の知らせ・待合算の一覧） */
    @GetMapping("/pending")
    public ResponseEntity<List<SlipDraft>> pending() {
        return ResponseEntity.ok(draftService.listPending());
    }

    /**
     * 「⏸ 第 N 回待ち」（V179）。本文は下書きと同じ形（id があれば上書き、無ければ作る）。
     * 検証しないのは下書きと同じ —— 1 回目の明細が途中でも置ける。
     */
    @PostMapping("/wait")
    public ResponseEntity<SlipDraft> markWaiting(@RequestBody SlipDraft draft,
                                                 @RequestParam int round,
                                                 HttpServletRequest http) {
        return ResponseEntity.ok(draftService.markWaiting(draft, round, operatorId(http), operatorName(http)));
    }

    /** 「続けて入れる」（V179）。誰の待ちでも取れる。元のタブは書けなくなる */
    @PostMapping("/{id}/take")
    public ResponseEntity<SlipDraft> take(@PathVariable Long id,
                                          @RequestParam String holderToken,
                                          HttpServletRequest http) {
        return ResponseEntity.ok(draftService.take(id, holderToken, operatorId(http), operatorName(http)));
    }

    /** 「取りやめ」（V179）。誰でも押せる。行は消さず誰がいつ押したかを残す */
    @PostMapping("/{id}/cancel-pending")
    public ResponseEntity<Void> cancelPending(@PathVariable Long id, HttpServletRequest http) {
        draftService.cancelPending(id, operatorId(http), operatorName(http));
        return ResponseEntity.noContent().build();
    }

    /** 破棄。確定して伝票になった後もここで消す */
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id, HttpServletRequest http) {
        draftService.delete(id, operatorId(http));
        return ResponseEntity.noContent().build();
    }

    private Long operatorId(HttpServletRequest http) {
        return (Long) http.getAttribute("operatorId");
    }

    private String operatorName(HttpServletRequest http) {
        Object n = http.getAttribute("operatorName");
        return n != null ? n.toString() : null;
    }
}
