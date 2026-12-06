package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.entity.CompetitorQuoteReport;
import com.scrapmetalrecycling.entity.RetentionCandidateReview;
import com.scrapmetalrecycling.entity.RetentionContact;
import com.scrapmetalrecycling.entity.RetentionWatchCustomer;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.RetentionService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.List;

/**
 * 価格に敏感な客の引き留め（裁定 306〔仮番〕第①便）。
 * 店員（ADMIN／OPERATOR）が札・候補の答え・聞いた店頭価格・連絡の記録を書く。単価・伝票には触れない。
 * 記録の「誰が」は {@link CurrentActorService#requireActor} —— 書けないなら操作させない。
 */
@RestController
@RequestMapping("/retention")
@RequireRole({"ADMIN", "OPERATOR"})
public class RetentionController {

    private final RetentionService retention;
    private final CurrentActorService actors;

    public RetentionController(RetentionService retention, CurrentActorService actors) {
        this.retention = retention;
        this.actors = actors;
    }

    /** 今日の価格差・来ていない常連・候補の数 */
    @GetMapping("/overview")
    public RetentionService.Overview overview() {
        return retention.overview();
    }

    @GetMapping("/gaps")
    public List<RetentionService.ProductGap> gaps() {
        return retention.gapsToday();
    }

    /** 1 客の札と今日の価格差（第②便の開単の提示が読む） */
    @GetMapping("/customers/{customerId}")
    public RetentionService.CustomerStatus customer(@PathVariable Long customerId) {
        return retention.customerStatus(customerId);
    }

    /** 開単の提示 1 行（第②便）。札の無い客は watched=false だけ。単価・伝票には触れない */
    @GetMapping("/customers/{customerId}/order-hint")
    public RetentionService.OrderHint orderHint(@PathVariable Long customerId) {
        return retention.orderHint(customerId);
    }

    /** 付ける／付いている札の中身（比べている店・主に売る品目・メモ）を直す。付けた人・時刻は最初のまま */
    public record WatchRequest(String competitorLabel, List<Long> focusProductIds, String note) {}

    @PutMapping("/customers/{customerId}/watch")
    public RetentionWatchCustomer mark(@PathVariable Long customerId, @RequestBody(required = false) WatchRequest body,
                                       HttpServletRequest req) {
        String actor = actors.requireActor(req).name();
        return retention.mark(customerId, "MANUAL", body == null ? null : body.competitorLabel(),
                body == null ? null : body.focusProductIds(), body == null ? null : body.note(), actor);
    }

    @DeleteMapping("/customers/{customerId}/watch")
    public void unmark(@PathVariable Long customerId, HttpServletRequest req) {
        retention.unmark(customerId, actors.requireActor(req).name());
    }

    public record ReviewRequest(String decision, LocalDate snoozeUntil) {}

    @PostMapping("/customers/{customerId}/review")
    public RetentionCandidateReview review(@PathVariable Long customerId, @RequestBody ReviewRequest body,
                                           HttpServletRequest req) {
        return retention.review(customerId, body.decision(), body.snoozeUntil(), actors.requireActor(req).name());
    }

    /** 押し間違いの「取り消す」。最新の答えだけ（それ以外は 409） */
    @PostMapping("/customers/{customerId}/review/{reviewId}/undo")
    public void undoReview(@PathVariable Long customerId, @PathVariable Long reviewId, HttpServletRequest req) {
        retention.undoReview(customerId, reviewId, actors.requireActor(req).name());
    }

    /** その客から聞いた店頭価格（当社のその日の価格つき） */
    @GetMapping("/customers/{customerId}/quotes")
    public List<RetentionService.CustomerQuote> customerQuotes(@PathVariable Long customerId) {
        return retention.quotesOf(customerId);
    }

    @GetMapping("/customers/{customerId}/contacts")
    public List<RetentionContact> contacts(@PathVariable Long customerId) {
        return retention.contactsOf(customerId);
    }

    public record ContactRequest(String channel, String result, LocalDateTime contactedAt, String note) {}

    @PostMapping("/customers/{customerId}/contacts")
    public RetentionContact addContact(@PathVariable Long customerId, @RequestBody ContactRequest body,
                                       HttpServletRequest req) {
        return retention.addContact(customerId, body.channel(), body.result(), body.contactedAt(), body.note(),
                actors.requireActor(req).name());
    }

    @GetMapping("/quotes")
    public List<CompetitorQuoteReport> quotes(@RequestParam(defaultValue = "30") int days) {
        return retention.recentQuotes(days);
    }

    public record QuoteRequest(String competitorCode, Long productId, BigDecimal pricePerKg, LocalDate quotedOn,
                               Long customerId, String note) {}

    @PostMapping("/quotes")
    public CompetitorQuoteReport addQuote(@RequestBody QuoteRequest body, HttpServletRequest req) {
        return retention.addQuote(body.competitorCode(), body.productId(), body.pricePerKg(), body.quotedOn(),
                body.customerId(), body.note(), actors.requireActor(req).name());
    }

    @PostMapping("/quotes/{id}/void")
    public void voidQuote(@PathVariable Long id, HttpServletRequest req) {
        retention.voidQuote(id, actors.requireActor(req).name());
    }

    /** 効果: その月に一覧に入った人のうち 30 日以内に戻った人・結果待ち・連絡の数（month = YYYY-MM・省略で今月） */
    @GetMapping("/stats")
    public RetentionService.MonthStats stats(@RequestParam(required = false) String month) {
        YearMonth ym;
        try {
            ym = month == null || month.isBlank() ? YearMonth.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE)
                    : YearMonth.parse(month);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "month は YYYY-MM");
        }
        return retention.monthStats(ym);
    }
}
