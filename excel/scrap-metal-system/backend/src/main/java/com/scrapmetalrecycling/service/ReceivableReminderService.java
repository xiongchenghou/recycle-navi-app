package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.ReceivableReminderTarget;
import com.scrapmetalrecycling.dto.ReceivableShipmentDTO;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import com.scrapmetalrecycling.util.ReceivableReminderStage;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 売掛金リマインダ（V41）— 期日接近・超過の売掛を毎朝まとめて通知する。
 *
 * <h2>分業（SyncHealthService と同構）</h2>
 * <ul>
 *   <li><b>いつ鳴らすか</b>はここの責務: 段階判定 + 防重複（shipments.reminder_notified_*）</li>
 *   <li><b>どう送るか</b>は NotificationService: テンプレート描画 + 3 チャネル送信</li>
 * </ul>
 *
 * <h2>防重複の規則</h2>
 * 段階（UPCOMING → DUE_TODAY → WARN → ALERT → SEVERE）が「最後に通知した段階」より
 * <b>上がったときだけ</b>鳴らす。同じ段階で毎朝鳴らすと3日で誰も読まなくなる
 * （SyncHealth の「3件目でグループがミュートされる」教訓と同じ）。
 * 標記は<b>送信に成功した朝だけ</b>刻む — 全チャネル失敗の朝に刻むと、その欠款は
 * 段階が上がるまで沈黙する。刻まなければ翌朝の実行がそのまま再試行になる。
 *
 * <h2>取数の口径</h2>
 * {@link PaymentService#listReceivableShipments()} — 売掛金画面・KPI と同一母数。
 * 画面に出ない欠款が通知だけに出る（またはその逆）事故を構造的に防ぐ。
 */
@Service
@Slf4j
public class ReceivableReminderService {

    static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final PaymentService paymentService;
    private final NotificationService notificationService;
    private final NotificationSettingsService notificationSettingsService;
    private final SyncHealthService syncHealthService;
    private final ShipmentMapper shipmentMapper;

    /** properties 側の運用キルスイッチ（画面の ON/OFF は notification_settings 側） */
    private final boolean enabled;

    /** 期日の何日前から「接近」として通知するか */
    private final int daysBefore;

    /**
     * 並行実行ガード（package-private はテスト用）。「読み出し→送信→標記」の間に
     * ロックが無いと、9:00 の定期実行と「今すぐ実行」の同時撃発や ADMIN 2 人の連打で
     * 同じ内容が二重送信される（標記は送信後なので互いを止められない）。
     * 単一 EC2 インスタンス運用なのでプロセス内ガードで足りる。
     */
    final AtomicBoolean running = new AtomicBoolean(false);

    public ReceivableReminderService(
            PaymentService paymentService,
            NotificationService notificationService,
            NotificationSettingsService notificationSettingsService,
            SyncHealthService syncHealthService,
            ShipmentMapper shipmentMapper,
            @Value("${app.receivable-reminder.enabled:true}") boolean enabled,
            @Value("${app.receivable-reminder.days-before:3}") int daysBefore) {
        this.paymentService = paymentService;
        this.notificationService = notificationService;
        this.notificationSettingsService = notificationSettingsService;
        this.syncHealthService = syncHealthService;
        this.shipmentMapper = shipmentMapper;
        this.enabled = enabled;
        this.daysBefore = daysBefore;
    }

    /**
     * 毎朝の定期実行。cron は毎日撃発し、休業日はここで消化する
     * （nightlySnapshot と同じ形 — 盆・正月に催收を鳴らさない）。
     */
    @Scheduled(cron = "${app.receivable-reminder.cron:0 0 9 * * *}", zone = "Asia/Tokyo")
    public void morningReminder() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("売掛金リマインダ")) return;
        if (!enabled) {
            log.debug("売掛金リマインダは properties で無効");
            return;
        }
        LocalDate today = LocalDate.now(JST);
        if (!syncHealthService.isBusinessDay(today)) {
            log.debug("売掛金リマインダ: {} は休業日のためスキップ", today);
            return;
        }
        try {
            runOnce();
        } catch (Exception e) {
            // 通知がスケジュールジョブを落とすことは絶対にしない（全 @Scheduled 共通の形）
            log.error("売掛金リマインダに失敗しました", e);
        }
    }

    /**
     * 1 回ぶんの実行本体（スケジュールと設定画面の「今すぐ送信」の共通経路）。
     *
     * @return sent / targetCustomers / targetShipments / reason（画面のトースト用）
     */
    public Map<String, Object> runOnce() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("売掛金リマインダ（今すぐ）")) return result(false, 0, 0, "デモ環境では送りません");
        // 二重起動ガード: 定期実行と「今すぐ実行」の同時撃発・連打での二重送信を防ぐ
        if (!running.compareAndSet(false, true)) {
            return result(false, 0, 0, "リマインダは実行中です");
        }
        try {
            return runOnceLocked();
        } finally {
            running.set(false);
        }
    }

    private Map<String, Object> runOnceLocked() {
        LocalDate today = LocalDate.now(JST);
        NotificationSettings settings = notificationSettingsService.get();
        if (!Boolean.TRUE.equals(settings.getReceivableReminderEnabled())) {
            return result(false, 0, 0, "リマインダが設定で OFF になっています");
        }

        // テスト伝票の売掛は催収しない（画面の売掛金には従来どおり出る）
        List<ReceivableShipmentDTO> rows = paymentService.listReceivableShipments().stream()
                .filter(r -> !NotificationService.isBlockedTestSlip(r.getTestSlip())).toList();

        // 発火が要る行 = 段階が付き、かつ「最後に通知した段階」より上がっている行。
        // 期日スナップショットが現期日と食い違う行（再約定済み）は未通知として扱う —
        // これが無いと SEVERE 通知後に期日を延ばした欠款が永久に沈黙する。
        Map<Long, String> severityByShipment = new LinkedHashMap<>();
        List<ReceivableShipmentDTO> due = new ArrayList<>();
        for (ReceivableShipmentDTO r : rows) {
            if (r.getPaymentDueDate() == null) continue;   // 期日不明は判定材料が無い
            long daysUntil = ChronoUnit.DAYS.between(today, r.getPaymentDueDate());
            String severity = severityOf(daysUntil, daysBefore);
            if (severity == null) continue;
            String notified = Objects.equals(r.getPaymentDueDate(), r.getReminderNotifiedDueDate())
                    ? r.getReminderNotifiedSeverity() : null;
            if (rank(severity) <= rank(notified)) continue;
            severityByShipment.put(r.getShipmentId(), severity);
            due.add(r);
        }
        if (due.isEmpty()) {
            return result(false, 0, 0, "通知対象がありません（期日接近・超過の売掛なし、または通知済み）");
        }

        // 表示は「発火した買主の全未収行」で集計する — 発火行だけを合算すると
        // 「未収 ¥X」が買主の実際の未収残高より小さく出て、催收電話の数字が画面と食い違う。
        // 防重複は「いつ鳴らすか」と標記対象の決定にだけ使い、金額の口径には使わない。
        Set<String> dueCustomerKeys = new LinkedHashSet<>();
        for (ReceivableShipmentDTO r : due) {
            dueCustomerKeys.add(customerKey(r));
        }
        List<ReceivableShipmentDTO> displayRows = rows.stream()
                .filter(r -> dueCustomerKeys.contains(customerKey(r)))
                .toList();

        List<ReceivableReminderTarget> targets = aggregateByCustomer(displayRows, today);
        boolean sent = notificationService.notifyReceivableReminder(targets, today);
        if (!sent) {
            log.warn("売掛金リマインダ: 全チャネルで送信できませんでした（対象 {}社 {}件。標記は刻まず次回再試行）",
                    targets.size(), due.size());
            return result(false, targets.size(), due.size(),
                    "送信できませんでした（メール/LINE/Slack の設定を確認してください）");
        }

        LocalDateTime now = LocalDateTime.now(JST);
        for (ReceivableShipmentDTO r : due) {
            shipmentMapper.markReminderNotified(
                    r.getShipmentId(), severityByShipment.get(r.getShipmentId()),
                    r.getPaymentDueDate(), now);
        }
        log.info("売掛金リマインダ送信: {}社 {}件（表示口径 {}件）", targets.size(), due.size(), displayRows.size());
        return result(true, targets.size(), due.size(), null);
    }

    /** customer_name はスナップショット文字列 — customerId でまとめ、無い行だけ名前で救済 */
    private static String customerKey(ReceivableShipmentDTO r) {
        return r.getCustomerId() != null ? "id:" + r.getCustomerId() : "name:" + r.getCustomerName();
    }

    /**
     * 買主単位へ畳む。渡すのは<b>その買主の全未収行</b>（発火行だけではない）—
     * 未収額・件数・最長超過が画面の買主別と同じ数字になる。
     * 並びは超過が深い順 → 残額の大きい順（画面の買主別と同じ思想）。
     */
    private List<ReceivableReminderTarget> aggregateByCustomer(
            List<ReceivableShipmentDTO> rows, LocalDate today) {
        Map<String, List<ReceivableShipmentDTO>> byCustomer = new LinkedHashMap<>();
        for (ReceivableShipmentDTO r : rows) {
            byCustomer.computeIfAbsent(customerKey(r), k -> new ArrayList<>()).add(r);
        }
        List<ReceivableReminderTarget> targets = new ArrayList<>();
        for (List<ReceivableShipmentDTO> ships : byCustomer.values()) {
            BigDecimal amount = ships.stream()
                    .map(ReceivableShipmentDTO::getRemaining)
                    .filter(Objects::nonNull)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);
            int maxOverdue = 0;
            int minUntil = Integer.MAX_VALUE;
            for (ReceivableShipmentDTO s : ships) {
                if (s.getPaymentDueDate() == null) continue;   // 期日不明行は金額にだけ乗せる
                long d = ChronoUnit.DAYS.between(today, s.getPaymentDueDate());
                if (d < 0) maxOverdue = Math.max(maxOverdue, (int) -d);
                minUntil = Math.min(minUntil, (int) Math.max(d, 0));
            }
            targets.add(new ReceivableReminderTarget(
                    ships.get(0).getCustomerName(), amount, ships.size(), maxOverdue,
                    minUntil == Integer.MAX_VALUE ? 0 : minUntil));
        }
        targets.sort(Comparator
                .comparingInt(ReceivableReminderTarget::maxOverdueDays).reversed()
                .thenComparing(Comparator.comparing(ReceivableReminderTarget::amount,
                        Comparator.nullsLast(Comparator.naturalOrder())).reversed()));
        return targets;
    }

    /**
     * 段階判定。daysUntil = 期日 − 今日（負 = 超過日数）。
     * 段階の切り分けは画面の {@code utils/receivableSchedule.ts}
     * （due-today / warn≤7 / alert≤30 / severe&gt;30）と同じ口径 + 接近（UPCOMING）。
     */
    static String severityOf(long daysUntil, int daysBefore) {
        ReceivableReminderStage stage = ReceivableReminderStage.fromDaysUntil(daysUntil, daysBefore);
        return stage == null ? null : stage.name();
    }

    /** 未知・null は 0（＝どの段階が来ても「上がった」と判定され、必ず鳴る側に倒れる） */
    static int rank(String severity) {
        return ReceivableReminderStage.rankOf(severity);
    }

    private static Map<String, Object> result(boolean sent, int customers, int shipments, String reason) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("sent", sent);
        m.put("targetCustomers", customers);
        m.put("targetShipments", shipments);
        if (reason != null) m.put("reason", reason);
        return m;
    }
}
