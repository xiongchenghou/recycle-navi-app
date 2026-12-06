package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.SlipSearchCriteria;
import com.scrapmetalrecycling.dto.SlipSearchSummaryDTO;
import com.scrapmetalrecycling.dto.SlipIdThumbDTO;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.SlipIdEvidenceService;
import com.scrapmetalrecycling.service.SlipSearchSummaryService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.InitBinder;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/**
 * 取引履歴（/history）の改版で足す読み口（大王 2026-10-10 v8 草稿・規格 §3.7）。
 *
 * <p>{@code SlipController} に相乗りしないのは、あちらが {@code CurrentActorService} を依存に持たないから
 * （{@code SlipPhotoController} と同じ判断）。リテラルの {@code /slips/id-thumbs} はテンプレートの
 * {@code /slips/{id}} より優先されるので衝突しない（既存の {@code /slips/photo-thumbs}・{@code /slips/search} と同じ）。</p>
 *
 * <p>証件の小図（{@code /slips/id-thumbs}）と期間集計（{@code /slips/search/summary}）。
 * CSV（{@code /slips/search/export.csv}）も規格ではここへ置く予定（別の便）。</p>
 *
 * <h2>権限</h2>
 * <ul>
 *   <li>{@code GET /slips/id-thumbs} … ADMIN・OPERATOR（顧客の証件の閲覧と同じ段）＋ DB で今の操作員を確かめる。
 *       1 頁につき監査 1 行（R2）</li>
 *   <li>{@code GET /slips/search/summary} … ADMIN・OPERATOR の<b>両方</b>が期間の金額を見られる（大王 2026-10-10 R1）。日付の裁剪なし</li>
 * </ul>
 */
@RestController
@RequestMapping("/slips")
@RequiredArgsConstructor
public class SlipHistoryController {

    private final SlipIdEvidenceService slipIdEvidenceService;
    private final CurrentActorService currentActorService;
    private final SlipSearchSummaryService summaryService;

    /** 日付は必須の {@code @RequestParam} で受ける（欠けたら 400）。criteria 側の日付には束縛させない */
    @InitBinder
    void disallowDates(WebDataBinder binder) {
        binder.setDisallowedFields("dateFrom", "dateTo");
    }

    @GetMapping("/search/summary")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<SlipSearchSummaryDTO> summary(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo,
            @ModelAttribute SlipSearchCriteria criteria) {
        criteria.setDateFrom(dateFrom.atStartOfDay());
        criteria.setDateTo(dateTo.plusDays(1).atStartOfDay());
        return ResponseEntity.ok(summaryService.summarize(criteria));
    }

    /**
     * 0 件の画面の「お客様の登録はありますが、伝票はありません」のための読み口（大王 2026-11-04）。
     * 打ち間違いと「本当に伝票が無い」を見分けるだけなので、当たったか否かしか返さない。
     */
    @GetMapping("/search/customer-known")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<java.util.Map<String, Boolean>> customerKnown(@RequestParam String customerName) {
        return ResponseEntity.ok(java.util.Map.of("known", summaryService.customerKnown(customerName)));
    }

    /**
     * 頁の伝票の証件の小図を一括で返す。出せる小図の在る伝票だけが返る（疎ら）。
     *
     * <p>受けるのは<b>伝票 id だけ</b>（預かり id・控え id は受けない ＝ 1 枚ずつ数え上げる入口にしない）。
     * 態は後端が計算し直す。100 件を超えたら 400。{@code Cache-Control: no-store}（個人情報の画像なので
     * ブラウザ・中継に残させない。顧客の証件の画像端点と同じ）。</p>
     */
    @GetMapping("/id-thumbs")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<List<SlipIdThumbDTO>> idThumbs(@RequestParam("slipIds") String slipIds,
                                                         HttpServletRequest request) {
        CurrentActor actor = currentActorService.requireActor(request);
        List<SlipIdThumbDTO> body = slipIdEvidenceService.thumbs(parseIds(slipIds), actor);
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(body);
    }

    static List<Long> parseIds(String raw) {
        List<Long> ids = new ArrayList<>();
        if (raw == null || raw.isBlank()) return ids;
        for (String part : raw.split(",")) {
            String trimmed = part.trim();
            if (trimmed.isEmpty()) continue;
            try {
                ids.add(Long.parseLong(trimmed));
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException("伝票IDの指定が不正です: " + trimmed);
            }
        }
        return ids;
    }
}
