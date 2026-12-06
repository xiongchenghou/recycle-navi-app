package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.CustomerDeletionAudit;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 顧客管理の一括「隠す（休眠）／隠すのを戻す／削除」（大王 2026-10-22 客户页大改・草稿 方案 1）。
 *
 * <p>1 回の呼び出しで選んだ全員を処理し、<b>1 人ずつ結果を返す</b>（止められた人は理由つき）。
 * 1 人の失敗で他の人を巻き戻さない —— 1 人ごとに既存の単件処理（{@link CustomerDormancyService#setDormant}・
 * {@link CustomerService#delete}）をそれぞれのトランザクションで呼ぶので、門も事件・削除の控えも単件と同じ。</p>
 *
 * <p>{@code dryRun} は何も書かずに「やったらどうなるか」だけ返す（削除の確認画面が「消す N 人」と、一緒に消える物の提醒
 * {@code warnings} を出す）。<b>削除は止めない</b>（大王 2026-11-02・{@link CustomerService#delete}）—— 止まるのは
 * 居ない人と、想定外の失敗だけ。</p>
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class CustomerBatchActionService {

    /** 1 回に扱う上限（一覧の 1 頁の最大より十分大きく、誤操作で全件に掛からない程度） */
    public static final int MAX_IDS = 500;

    public enum Action { HIDE, UNHIDE, DELETE }

    /** DONE=処理した／WOULD_DO=下見で処理できる／UNCHANGED=既にその状態／BLOCKED=門で止めた／NOT_FOUND／FAILED=想定外の失敗 */
    public enum Outcome { DONE, WOULD_DO, UNCHANGED, BLOCKED, NOT_FOUND, FAILED }

    /** BLOCKED の理由（隠すだけ）。削除は止めない */
    public static final String CORPORATE = "CORPORATE";

    /** {@code warnings}: 削除で一緒に消える物の提醒（{@link CustomerService.DeleteCheck#warnings}）。削除以外は空 */
    public record Item(long id, String name, String plateNo, Outcome outcome, String reason, String message,
                       Long slips, Long invoices, Long idImages, List<String> warnings) {
        Item(long id, String name, String plateNo, Outcome outcome, String reason, String message) {
            this(id, name, plateNo, outcome, reason, message, null, null, null, List.of());
        }
    }

    public record Result(Action action, boolean dryRun, List<Item> results, Map<Outcome, Integer> counts) {}

    private final CustomerService customerService;
    private final CustomerDormancyService dormancyService;
    private final JdbcTemplate jdbc;

    public static Action parseAction(String value) {
        if (value == null || value.isBlank()) throw new IllegalArgumentException("action は HIDE / UNHIDE / DELETE を指定してください");
        try {
            return Action.valueOf(value.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("action は HIDE / UNHIDE / DELETE を指定してください: " + value);
        }
    }

    public Result run(Action action, List<Long> requestedIds, boolean dryRun, CustomerDeletionAudit.Actor actor) {
        if (requestedIds == null || requestedIds.isEmpty()) throw new IllegalArgumentException("ids を 1 件以上指定してください");
        List<Long> ids = new ArrayList<>(new LinkedHashSet<>(requestedIds));
        ids.removeIf(java.util.Objects::isNull);
        if (ids.isEmpty()) throw new IllegalArgumentException("ids を 1 件以上指定してください");
        if (ids.size() > MAX_IDS) throw new IllegalArgumentException("一度に扱えるのは " + MAX_IDS + " 人までです（" + ids.size() + " 人）");

        Map<Long, Map<String, Object>> live = liveRows(ids);
        String operator = actor == null ? null : actor.operatorName();
        List<Item> items = new ArrayList<>(ids.size());
        for (Long id : ids) {
            Map<String, Object> row = live.get(id);
            if (row == null) {
                items.add(new Item(id, null, null, Outcome.NOT_FOUND, null, null));
                continue;
            }
            String name = (String) row.get("name");
            String plateNo = (String) row.get("plate_no");
            items.add(switch (action) {
                case HIDE, UNHIDE -> hideOrWake(id, name, plateNo, row, action == Action.HIDE, dryRun, operator);
                case DELETE -> delete(id, name, plateNo, dryRun, actor);
            });
        }
        Map<Outcome, Integer> counts = new LinkedHashMap<>();
        for (Item item : items) counts.merge(item.outcome(), 1, Integer::sum);
        if (!dryRun) log.info("顧客の一括操作 action={} by={} counts={}", action, operator, counts);
        return new Result(action, dryRun, Collections.unmodifiableList(items), counts);
    }

    /** 統合済み（merged_into）は一覧に出ない＝居ない扱い。休眠の単件処理と同じ母数 */
    private Map<Long, Map<String, Object>> liveRows(List<Long> ids) {
        String marks = String.join(",", Collections.nCopies(ids.size(), "?"));
        Map<Long, Map<String, Object>> byId = new HashMap<>();
        for (Map<String, Object> r : jdbc.queryForList("SELECT id, name, plate_no, customer_kind, invoice_registration, "
                + "dormant_at IS NOT NULL AS dormant FROM customers WHERE merged_into_customer_id IS NULL AND id IN (" + marks + ")",
                ids.toArray())) {
            byId.put(((Number) r.get("id")).longValue(), r);
        }
        return byId;
    }

    private Item hideOrWake(long id, String name, String plateNo, Map<String, Object> row, boolean hide,
                            boolean dryRun, String operator) {
        boolean dormant = Boolean.TRUE.equals(row.get("dormant"));
        if (dormant == hide) return new Item(id, name, plateNo, Outcome.UNCHANGED, null, null);
        if (hide && CustomerCategoryResolver.isCorporate((String) row.get("customer_kind"), name, (String) row.get("invoice_registration"))) {
            return new Item(id, name, plateNo, Outcome.BLOCKED, CORPORATE, "法人は隠せません");
        }
        if (dryRun) return new Item(id, name, plateNo, Outcome.WOULD_DO, null, null);
        try {
            dormancyService.setDormant(id, hide, operator);
            return new Item(id, name, plateNo, Outcome.DONE, null, null);
        } catch (RuntimeException e) {
            log.warn("顧客の一括{}に失敗 customerId={} type={} message={}", hide ? "休眠" : "休眠解除", id,
                    e.getClass().getSimpleName(), e.getMessage());
            return new Item(id, name, plateNo, Outcome.FAILED, null, e.getMessage());
        }
    }

    private Item delete(long id, String name, String plateNo, boolean dryRun, CustomerDeletionAudit.Actor actor) {
        CustomerService.DeleteCheck check = customerService.deleteCheck(id);
        if (check == null) return new Item(id, name, plateNo, Outcome.NOT_FOUND, null, null);
        Outcome ok = dryRun ? Outcome.WOULD_DO : Outcome.DONE;
        if (!dryRun) {
            try {
                customerService.delete(id, actor);
            } catch (DataIntegrityViolationException e) {
                // 外部キーが ON DELETE を持たない、delete() がまだ知らない表から参照されている
                log.warn("顧客の一括削除: 参照が残っていて消せない customerId={} message={}", id, e.getMostSpecificCause().getMessage());
                return new Item(id, name, plateNo, Outcome.FAILED, null, "他の記録から参照されているため削除できません",
                        check.slips(), check.invoices(), check.idImages(), check.warnings());
            } catch (RuntimeException e) {
                log.warn("顧客の一括削除に失敗 customerId={} type={} message={}", id, e.getClass().getSimpleName(), e.getMessage());
                return new Item(id, name, plateNo, Outcome.FAILED, null, e.getMessage(),
                        check.slips(), check.invoices(), check.idImages(), check.warnings());
            }
        }
        return new Item(id, name, plateNo, ok, null, null, check.slips(), check.invoices(), check.idImages(), check.warnings());
    }
}
