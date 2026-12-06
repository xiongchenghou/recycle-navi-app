package com.scrapmetalrecycling.service;

import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import java.util.UUID;

/**
 * 伝票の初回印刷（{@code PATCH /slips/{id}/mark-printed?fieldWorkId=}）に乗せて、戻し中に強制印刷した外場の来場を「印刷済み」にする
 * （D 草稿 v2・大王 2026-10-19「退回中断网强制印刷」）。
 *
 * <p>🔴 伝票の印刷済みは先に確定している（別の取引）。ここが何で落ちても伝票の返事は変えない —— 結果は札だけで返し、
 * FAILED なら PC が外場の口で取り直す（宁可错也不能挡营业）。外場の機能が切ってある後端では何もしない。</p>
 */
@Slf4j
@Service
public class FieldSlipPrintMarker {
    private final ObjectProvider<FieldLaunchService> launch;
    private final CurrentActorService actors;
    private final boolean enabled;

    public FieldSlipPrintMarker(ObjectProvider<FieldLaunchService> launch, CurrentActorService actors,
                                @Value("${app.field.enabled:false}") boolean enabled) {
        this.launch = launch;
        this.actors = actors;
        this.enabled = enabled;
    }

    /** fieldWorkId が無ければ null（札を付けない）。MARKED / FINAL / FAILED */
    public String mark(String fieldWorkId, long slipId, HttpServletRequest request) {
        return mark(fieldWorkId, slipId, null, null, request);
    }

    /** seenEpoch/seenSeq: PC が取り込んでいた外場の位置（V164・両方あるときだけ残す） */
    public String mark(String fieldWorkId, long slipId, Long seenEpoch, Long seenSeq, HttpServletRequest request) {
        if (fieldWorkId == null || fieldWorkId.isBlank()) return null;
        if (!enabled) return "FAILED";
        UUID work;
        try {
            work = UUID.fromString(fieldWorkId);
        } catch (IllegalArgumentException e) {
            return "FAILED";
        }
        try {
            FieldLaunchService service = launch.getIfAvailable();
            if (service == null) return "FAILED";
            FieldLaunchService.SeenCursor seen = seenEpoch != null && seenSeq != null ? new FieldLaunchService.SeenCursor(seenEpoch, seenSeq) : null;
            service.markPrintedFromSlip(actors.requireActor(request), work, slipId, seen);
            return "MARKED";
        } catch (FieldProtocolException e) {
            return "ALREADY_FINAL".equals(e.code()) || "SLIP_NOT_FOUND".equals(e.code()) ? "FINAL" : "FAILED";
        } catch (RuntimeException e) {
            log.warn("戻し中の強制印刷を外場へ伝えられませんでした slip={} work={}: {}", slipId, work, e.toString());
            return "FAILED";
        }
    }

    /**
     * 伝票の初回印刷・出納帳への記入の後に呼ぶ: 外場の来場の 1 枚目として結ばれた伝票なら来場を閉じる（裁定 116・2026-10-30）。
     * 🔴 印刷・記入はもう確定している（別の取引）。ここが何で落ちても返事は変えない（記録だけ）。戻り値: 閉じたら true
     */
    public boolean markLinked(Long slipId, HttpServletRequest request) {
        if (!enabled || slipId == null) return false;
        try {
            FieldLaunchService service = launch.getIfAvailable();
            return service != null && service.markPrintedFromLinkedSlip(actors.requireActor(request), slipId);
        } catch (RuntimeException e) {
            log.warn("印刷・記入した伝票の外場の来場を閉じられませんでした slip={}: {}", slipId, e.toString());
            return false;
        }
    }

    /**
     * 交易履歴（単票・一括）で作廃した伝票のうち、外場の来場の 1 枚目として結ばれたものの来場を終わらせる（裁定 145〔仮番〕）。
     * 🔴 作廃はもう確定している（別の取引）。ここが何で落ちても作廃の返事は変えない（1 枚ずつ・落ちたら記録だけ）。
     * 戻り値: 終わらせた来場の数
     */
    public int endVoided(java.util.List<Long> slipIds, HttpServletRequest request) {
        if (!enabled || slipIds == null || slipIds.isEmpty()) return 0;
        FieldLaunchService service = launch.getIfAvailable();
        if (service == null) return 0;
        int ended = 0;
        for (Long id : slipIds) {
            if (id == null) continue;
            try {
                if (service.endFromVoidedSlip(actors.requireActor(request), id)) ended++;
            } catch (RuntimeException e) {
                log.warn("作廃した伝票の外場の来場を終わらせられませんでした slip={}: {}", id, e.toString());
            }
        }
        return ended;
    }
}
