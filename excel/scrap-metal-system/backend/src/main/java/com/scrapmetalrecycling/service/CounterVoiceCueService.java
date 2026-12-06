package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CounterVoiceCueRepository;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * OCR の音声案内を句ごとに入れたり切ったりする（大王 2026-10-18 裁定・10-19 草稿 v1 承認）。
 *
 * <p>🔴 <b>切った句だけを覚える</b>。知らない句・行の無い句はオン（既定は全部オン）。
 * 画面の表示は変えない —— 声を出すかどうかだけ。日本語・英語は同じ開関。</p>
 */
@Service
public class CounterVoiceCueService {

    /** 句の名前の形（表の CHECK と同じ）。一覧そのものは前端が持つ */
    static final Pattern CUE = Pattern.compile("^[A-Za-z0-9_]{1,40}$");
    /** 1 回で変えられる句の上限（「すべてオフ」でも 30 句ほど） */
    static final int MAX_CHANGES = 100;

    private final CounterVoiceCueRepository repo;

    public CounterVoiceCueService(CounterVoiceCueRepository repo) {
        this.repo = repo;
    }

    /** PC の設定画面へ。切った句の一覧と、最後に変えた人・時刻 */
    public record StateOut(List<String> disabled, LocalDateTime updatedAt, String updatedBy) { }

    /** 端末へ。切った句の名前だけ（誰が変えたかは渡さない） */
    public record AgentOut(List<String> disabled) { }

    /** 句の名前 → オンか。まとめて変えられる（グループ・すべて） */
    public record ChangesIn(Map<String, Boolean> cues) { }

    public StateOut state() {
        List<CounterVoiceCueRepository.Row> rows = repo.all();
        CounterVoiceCueRepository.Row last = rows.stream()
                .filter(r -> r.updatedAt() != null)
                .max(java.util.Comparator.comparing(CounterVoiceCueRepository.Row::updatedAt))
                .orElse(null);
        return new StateOut(rows.stream().filter(r -> !r.enabled()).map(CounterVoiceCueRepository.Row::cue).toList(),
                last == null ? null : last.updatedAt(), last == null ? null : last.updatedBy());
    }

    public AgentOut forAgent() {
        return new AgentOut(repo.disabledCues());
    }

    @Transactional
    public StateOut change(ChangesIn in, String by) {
        if (in == null || in.cues() == null || in.cues().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "変える句がありません");
        }
        if (in.cues().size() > MAX_CHANGES) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "一度に変えられる句が多すぎます");
        }
        Map<String, Boolean> checked = new LinkedHashMap<>();
        in.cues().forEach((cue, on) -> {
            if (cue == null || !CUE.matcher(cue).matches() || on == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "句の指定が不正です");
            }
            checked.put(cue, on);
        });
        LocalDateTime at = LocalDateTime.now(JstBusinessDate.ZONE);
        checked.forEach((cue, on) -> repo.upsert(cue, on, by, at));
        return state();
    }
}
