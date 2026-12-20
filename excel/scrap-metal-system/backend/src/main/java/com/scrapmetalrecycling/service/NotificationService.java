package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.NotificationDelivery;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;

import com.scrapmetalrecycling.util.NotificationTemplateRenderer;
import com.scrapmetalrecycling.util.DailyReportEmail;
import com.scrapmetalrecycling.util.DailyReportSlackCard;
import com.scrapmetalrecycling.util.SlipSlackCard;
import java.math.BigDecimal;

/**
 * 通知送信サービス
 *
 * 設定の読み込み優先順位:
 *   1. DB (notification_settings テーブル) — Web管理画面から設定可能
 *   2. 環境変数 (application.properties) — フォールバック
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class NotificationService {

    private final JavaMailSender defaultMailSender;
    private final SlipMapper slipMapper;
    private final CustomerMapper customerMapper;
    private final com.scrapmetalrecycling.mapper.ProductMapper productMapper;
    private final com.scrapmetalrecycling.mapper.PriceHistoryMapper priceHistoryMapper;
    private final NotificationSettingsService notificationSettingsService;
    private final CompanySettingsService companySettingsService;
    private final NotificationDeliveryLedgerService deliveryLedger;
    private final com.scrapmetalrecycling.mapper.SlipAuditLogMapper slipAuditLogMapper;

    // ── 環境変数フォールバック ──
    @Value("${app.notification.email.enabled:false}")
    private boolean envEmailEnabled;

    @Value("${app.notification.email.to:}")
    private String envEmailTo;

    @Value("${spring.mail.username:}")
    private String envEmailFrom;

    @Value("${app.notification.line.enabled:false}")
    private boolean envLineEnabled;

    @Value("${app.notification.line.bot-token:}")
    private String envLineBotToken;

    @Value("${app.notification.line.group-id:}")
    private String envLineGroupId;

    @Value("${app.notification.slack.enabled:false}")
    private boolean envSlackEnabled;

    @Value("${app.notification.slack.webhook-url:}")
    private String envSlackWebhookUrl;

    @Value("${app.env-label:Web}")
    private String envLabel;

    /**
     * DB設定を取得（DBに未設定ならenv varsにフォールバック）
     */
    private NotificationSettings getEffectiveSettings() {
        NotificationSettings db = notificationSettingsService.get();
        // DBに保存済み（IDがある）ならDB設定を優先
        if (db.getId() != null) {
            return db;
        }
        // DB未設定 → 環境変数から構築
        return NotificationSettings.builder()
                .emailEnabled(envEmailEnabled)
                .emailTo(envEmailTo)
                .smtpUsername(envEmailFrom)
                .lineEnabled(envLineEnabled)
                .lineBotToken(envLineBotToken)
                .lineGroupId(envLineGroupId)
                .slackEnabled(envSlackEnabled)
                .slackWebhookUrl(envSlackWebhookUrl)
                .autoNotifyOnCreate(true)
                .build();
    }

    /**
     * 🔴 テスト伝票（「テスト開始」の回に打った伝票）は、メール・LINE・Slack のどれからも外へ出さない。
     * 自動・操作員の明示・訂正カード・管理画面の再送・売掛金リマインダの全部がこの 1 つの判定を使う。
     */
    public static boolean isBlockedTestSlip(Boolean isTest) {
        return Boolean.TRUE.equals(isTest);
    }

    /** 台帳のキーが伝票の物なら伝票 id（{@code SLIP_CREATED:id[:Pn]}・{@code SLIP_CORRECTION:種別:id:版…}）。違えば null。 */
    private static Long slipIdOfEventKey(String eventKey) {
        if (eventKey == null) return null;
        java.util.regex.Matcher m = SLIP_EVENT_KEY.matcher(eventKey);
        return m.find() ? Long.valueOf(m.group(1)) : null;
    }

    private static final java.util.regex.Pattern SLIP_EVENT_KEY =
            java.util.regex.Pattern.compile("^(?:SLIP_CREATED|SLIP_CORRECTION:[A-Z_]+):(\\d+)(?::|$)");

    /**
     * 伝票保存時の通知送信
     */
    public void notifySlipCreated(SlipDTO slip) {
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getAutoNotifyOnCreate())) {
            log.info("Auto-notify on create is disabled");
            return;
        }
        sendSlipCreated(slip, settings);
    }

    /**
     * 印刷済みへ変わった伝票の通知（後端が必ず送る経路・大王 2026-10-18「印刷时后端必发」）。
     *
     * <p>{@link #notifySlipCreated} と違い「保存時に自動通知」（autoNotifyOnCreate）を見ない。
     * あの開関は保存の瞬間に送るかどうかの設定で、印刷の通知まで止めると
     * F8・自動印刷・強制印刷が再び黙る。チャネルごとの有効/無効だけに従い、
     * キーは同じ {@code SLIP_CREATED:id} なので前端経路と二重にならない。</p>
     */
    public void notifySlipPrinted(SlipDTO slip) {
        sendSlipCreated(slip, getEffectiveSettings());
    }

    private void sendSlipCreated(SlipDTO slip, NotificationSettings settings) {
        if (isBlockedTestSlip(slip.getIsTest())) return;
        // 🔴 伝票ごとの自動通知は Slack のカードだけ（大王 2026-10-18 問答卡「邮件只收日报・周报・月报」）。
        // メール・LINE は自動では送らない。開単画面で人が明示的に選んだ便（notifySlipCreatedChannel）は別。
        if (Boolean.TRUE.equals(settings.getSlackEnabled())) {
            deliverSlipSlackCard(slip);
        }
    }

    /**
     * カードは印刷済みになってから初めて作る（PR #925 Codex P1）。
     * 保存しただけの伝票で台帳のキーを先取りすると、印刷の取消・失敗でもカードが残り、
     * 「本日 N 件目」も印刷前の時点で数えてしまう。印刷が COMMIT した後の経路が最初の 1 通になる。
     */
    static boolean isPrintedForCard(SlipDTO slip) {
        return "PRINTED".equals(slip.getStatus()) || "LEDGER_CONFIRMED".equals(slip.getStatus());
    }

    private static String slipEventKey(SlipDTO slip) {
        return "SLIP_CREATED:" + (slip.getId() == null ? "NO-" + slip.getSlipNo() : slip.getId());
    }

    /**
     * 伝票カードの台帳キー（版ごと）。印刷取消のあと印刷し直したら新しいカードを送る（RULINGS 99・Codex 指摘 ②）——
     * 固定の {@code SLIP_CREATED:id} では (event_key, channel) の一意制約で 2 枚目が黙って落ちる。
     * 版 0 は従来どおりの {@code SLIP_CREATED:id}（切替前に送った台帳と同じ）、版 n は {@code SLIP_CREATED:id:Pn}。
     * 日報の「伝票通知 送信済」は両方を数える（DailyReportMapper#attention）。
     */
    static String slipCardKey(SlipDTO slip, int generation) {
        return generation <= 0 ? slipEventKey(slip) : slipEventKey(slip) + ":P" + generation;
    }

    /** 版 = この伝票の印刷取消の回数（監査ログの CANCEL_PRINT）。取れなければ 0（従来のキー）。 */
    int cardGeneration(Long slipId) {
        if (slipId == null || slipAuditLogMapper == null) return 0;
        try {
            return Math.max(0, slipAuditLogMapper.countByAction(slipId, "CANCEL_PRINT"));
        } catch (Exception e) {
            log.warn("伝票カード: 版が数えられません slipId={} {}", slipId, e.toString());
            return 0;
        }
    }

    /** そのキーのカードが Slack へ本当に届いたか（SENT だけ。IN_PROGRESS・FAILED・メール・LINE は数えない・RULINGS 99 ①）。 */
    private boolean anyCardSentUpTo(SlipDTO slip, int gen) {
        for (int g = gen; g >= 0; g--) if (slackSent(slipCardKey(slip, g))) return true;
        return false;
    }

    private boolean slackSent(String eventKey) {
        NotificationDelivery d = deliveryLedger.find(eventKey, "SLACK");
        return d != null && "SENT".equals(d.getStatus());
    }

    /**
     * 伝票カードを Slack へ 1 度だけ送る。台帳の subject に宛先（買取伝票／販売伝票）、
     * html_body に Block Kit の本文、body に読める平文を残す —— 再送は台帳の行だけで同じ物を同じ宛先へ出せる。
     */
    private boolean deliverSlipSlackCard(SlipDTO slip) {
        if (!isPrintedForCard(slip)) {
            log.info("伝票カード: 印刷前なので送らない（印刷の COMMIT 後に送る） slipNo={}", slip.getSlipNo());
            return true;
        }
        int gen = cardGeneration(slip.getId());
        String eventKey = slipCardKey(slip, gen);
        SlipSlackCard.Card card = editCardOrNull(slip, gen);
        if (card == null) card = SlipSlackCard.build(slip, slipCardContext(slip));
        return deliverOnce(eventKey, "SLIP_CREATED", "SLACK", card.route(), card.fallbackText(), card.payloadJson());
    }

    /**
     * 印刷後の訂正（大王 10-19 ④）。印刷済みの伝票は直接は直せず「印刷取消 → 直す → 印刷し直す」を通るので、
     * 印刷し直した版のカードを、前の版のカードが届いていて金額か明細が変わったときだけ
     * 「✏️ 訂正 旧 → 新」に替える。前の中身は印刷取消の監査ログ（old_data）から読む。
     * 変わっていない・前のカードが届いていない・読めない → null（普通のカード）。
     */
    private SlipSlackCard.Card editCardOrNull(SlipDTO slip, int gen) {
        if (gen <= 0 || !slackSent(slipCardKey(slip, gen - 1))) return null;
        try {
            String json = slipAuditLogMapper.latestOldData(slip.getId(), "CANCEL_PRINT");
            if (json == null || json.isBlank()) return null;
            SlipDTO before = beforeFromAudit(json);
            if (!com.scrapmetalrecycling.util.SlipCorrectionSlackCard.amountOrItemsChanged(before, slip)) return null;
            var event = new com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Event(
                    com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.EDIT, slip, before, before.getPrintedAt(),
                    firstNonBlank(requestOperator(), slip.getOperatorName()), slip.getPrintedAt() != null ? slip.getPrintedAt() : nowJst(), null);
            return com.scrapmetalrecycling.util.SlipCorrectionSlackCard.build(event, correctionTotals(slip));
        } catch (Exception e) {
            log.warn("伝票カード: 訂正の前の中身が読めないので普通のカードにする slipNo={} {}", slip.getSlipNo(), e.toString());
            return null;
        }
    }

    private static final com.fasterxml.jackson.databind.ObjectMapper AUDIT_JSON = new com.fasterxml.jackson.databind.ObjectMapper();

    /**
     * 印刷取消の監査行（Slip エンティティを Spring の ObjectMapper で書いたもの・時刻は ISO）から、
     * 訂正カードに要る項目だけを拾う。SlipDTO へ直に読むと {@code @JsonFormat("yyyy-MM-dd HH:mm:ss")} とぶつかって必ず落ちる。
     */
    static SlipDTO beforeFromAudit(String json) throws java.io.IOException {
        com.fasterxml.jackson.databind.JsonNode n = AUDIT_JSON.readTree(json);
        SlipDTO d = new SlipDTO();
        d.setSlipType(text(n, "slipType"));
        d.setPaymentMethod(text(n, "paymentMethod"));
        d.setTotalAmount(decimal(n, "totalAmount"));
        d.setPrintedAt(dateTime(text(n, "printedAt")));
        // 続き・分割の束は印紙代を引かない（payable）—— 落とすと旧版だけ ¥200 引かれて偽の差額が出る
        String cont = text(n, "continuationOfSlipId");
        d.setContinuationOfSlipId(cont == null || cont.isBlank() ? null : Long.valueOf(cont));
        String split = text(n, "splitGroupKey");
        d.setSplitGroupKey(split == null || split.isBlank() ? null : java.util.UUID.fromString(split));
        java.util.List<com.scrapmetalrecycling.dto.SlipItemDTO> items = new java.util.ArrayList<>();
        for (com.fasterxml.jackson.databind.JsonNode i : n.path("items")) {
            com.scrapmetalrecycling.dto.SlipItemDTO it = new com.scrapmetalrecycling.dto.SlipItemDTO();
            it.setProductName(text(i, "productName"));
            it.setNetWeight(decimal(i, "netWeight"));
            it.setUnitPrice(decimal(i, "unitPrice"));
            it.setAmount(decimal(i, "amount"));
            items.add(it);
        }
        d.setItems(items);
        return d;
    }

    private static String text(com.fasterxml.jackson.databind.JsonNode n, String f) {
        com.fasterxml.jackson.databind.JsonNode v = n.get(f);
        return v == null || v.isNull() ? null : v.asText();
    }

    private static java.math.BigDecimal decimal(com.fasterxml.jackson.databind.JsonNode n, String f) {
        String s = text(n, f);
        return s == null || s.isBlank() ? null : new java.math.BigDecimal(s);
    }

    private static LocalDateTime dateTime(String s) {
        if (s == null || s.isBlank()) return null;
        return LocalDateTime.parse(s.length() > 10 && s.charAt(10) == ' ' ? s.replace(' ', 'T') : s);
    }

    /**
     * 伝票カードを送った後の作廃・印刷取消・削除を、同じチャネルへ赤い訂正カードで知らせる
     * （大王 2026-10-19 草稿 v1 点頭・RULINGS 99）。取引が COMMIT した後に送り、失敗しても業務は止めない。
     *
     * <p>送るのは「その版の伝票カードが Slack に SENT」のときだけ。キーは事件ごと・版ごとに別
     * （{@code SLIP_CORRECTION:<種類>:<id>:<版>}）なので再送も重複防止も効く。削除は、同じ版の作廃カードが
     * 届いていれば送らない（金額はもう引いてある・D 草稿 10-19）。テスト伝票は送らない（伝票カードと同じ）。</p>
     *
     * @param slip 消える前・変わる前の中身（作廃は作廃した後の行でよい。金額・明細・印刷時刻を使う）
     */
    public void notifySlipCorrectionAfterCommit(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind kind,
                                                SlipDTO slip, String operator, String reason) {
        if (slip == null || slip.getId() == null || isBlockedTestSlip(slip.getIsTest())) return;
        String who = firstNonBlank(operator, requestOperator());
        LocalDateTime at = nowJst();
        Runnable send = () -> {
            try {
                deliverSlipCorrection(kind, slip, who, at, reason);
            } catch (Exception e) {
                log.warn("訂正カードの送信に失敗: kind={} slipNo={} {}", kind, slip.getSlipNo(), e.toString());
            }
        };
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isSynchronizationActive()) {
            org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                    new org.springframework.transaction.support.TransactionSynchronization() {
                        @Override
                        public void afterCommit() {
                            send.run();
                        }
                    });
        } else {
            send.run();
        }
    }

    /** COMMIT 後に呼ぶ本体（試験から直接呼べるよう分けてある）。送った／送る必要が無い → true。 */
    boolean deliverSlipCorrection(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind kind,
                                  SlipDTO slip, String operator, LocalDateTime at, String reason) {
        if (!Boolean.TRUE.equals(getEffectiveSettings().getSlackEnabled())) return true;
        int gen = cardGeneration(slip.getId());
        // 印刷取消は自分の監査行がもう COMMIT されているので、取り消した版は 1 つ前
        if (kind == com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.CANCEL_PRINT) gen = Math.max(0, gen - 1);
        // 印刷取消は取り消した版そのもの。作廃・削除は「その伝票のカードがどれか 1 枚でも届いたか」（今の版から 0 まで）——
        // 取消→作廃→削除（10-18 No.101565 の実際の流れ）でも事件ごとに 1 枚（RULINGS 99 d）・切替前に取消歴のある伝票も拾う
        boolean cardSent = kind == com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.CANCEL_PRINT
                ? slackSent(slipCardKey(slip, gen)) : anyCardSentUpTo(slip, gen);
        if (!cardSent) {
            log.info("訂正カード: 原カードが届いていないので送らない kind={} slipNo={}", kind, slip.getSlipNo());
            return true;
        }
        // 作廃↔復元は同じ版で何度でも起こり得る → 復元の回数（監査 RESTORE・自分の行は COMMIT 済み）をキーに足す
        int restores = restoreCount(slip.getId());
        String key = correctionKey(kind, slip.getId(), gen, restores);
        if (kind == com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.DELETE
                && slackSent(correctionKey(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.VOID, slip.getId(), gen, restores))) {
            log.info("訂正カード: 作廃カードが届いているので削除は送らない slipNo={}", slip.getSlipNo());
            return true;
        }
        // 復元（大王 10-19 問答卡）: 戻した作廃のカードが届いていて、印刷済み側へ戻ったときだけ（SAVED へ戻れば累計に入らない）
        if (kind == com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.RESTORE && ("SAVED".equals(slip.getStatus()) || slip.getStatus() == null
                || !slackSent(correctionKey(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.VOID, slip.getId(), gen, restores - 1)))) {
            log.info("訂正カード: 作廃カードが無い／未印刷へ戻ったので復元は送らない slipNo={}", slip.getSlipNo());
            return true;
        }
        var event = new com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Event(kind, slip, null, slip.getPrintedAt(),
                operator, at, reason);
        SlipSlackCard.Card card = com.scrapmetalrecycling.util.SlipCorrectionSlackCard.build(event, correctionTotals(slip));
        return deliverOnce(key, "SLIP_CORRECTION", "SLACK", card.route(), card.fallbackText(), card.payloadJson());
    }

    static String correctionKey(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind kind, Long slipId, int gen) {
        return correctionKey(kind, slipId, gen, 0);
    }

    /** 作廃・削除・復元は復元の回数で分ける（0 回目は従来どおり R を付けない）。印刷取消・訂正は版だけで一意。 */
    static String correctionKey(com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind kind, Long slipId, int gen, int restores) {
        String base = "SLIP_CORRECTION:" + kind.name() + ":" + slipId + ":" + gen;
        boolean byRestore = kind == com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.VOID || kind == com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.DELETE || kind == com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Kind.RESTORE;
        return byRestore && restores > 0 ? base + ":R" + restores : base;
    }

    int restoreCount(Long slipId) {
        if (slipId == null || slipAuditLogMapper == null) return 0;
        try {
            return Math.max(0, slipAuditLogMapper.countByAction(slipId, "RESTORE"));
        } catch (Exception e) {
            log.warn("訂正カード: 復元の回数が数えられない slipId={} {}", slipId, e.toString());
            return 0;
        }
    }

    /**
     * 訂正した後の「今」の累計。伝票カードと同じ口径（同じ区分・作廃と未印刷を除く・取引日で日と月を切る）で、
     * この伝票を特別扱いしない（slipId=-1）—— 作廃・取消・削除した伝票は自然に外れ、直した伝票は新しい額で入る。
     */
    com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Totals correctionTotals(SlipDTO slip) {
        String type = SlipSlackCard.isSale(slip) ? "SALE" : "PURCHASE";
        LocalDateTime now = nowJst();
        LocalDateTime tx = slip.getTransactionDate() != null ? slip.getTransactionDate() : now;
        LocalDateTime dayStart = tx.toLocalDate().atStartOfDay();
        LocalDateTime asOf = now.isBefore(tx) ? tx : now;
        try {
            Map<String, Object> d = slipMapper.notifyDayProgress(type, dayStart, dayStart.plusDays(1), asOf, -1L);
            Map<String, Object> m = slipMapper.notifyDayProgress(type, tx.toLocalDate().withDayOfMonth(1).atStartOfDay(),
                    dayStart.plusDays(1), asOf, -1L);
            return new com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Totals(
                    d == null ? null : intOf(d.get("cnt")), d == null ? null : decOf(d.get("amount")),
                    m == null ? null : decOf(m.get("amount")));
        } catch (Exception e) {
            log.warn("訂正カード: 累計が取れません slipNo={} {}", slip.getSlipNo(), e.toString());
            return com.scrapmetalrecycling.util.SlipCorrectionSlackCard.Totals.empty();
        }
    }

    private static LocalDateTime nowJst() {
        return LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE);
    }

    /** 画面から来た要求なら、JwtAuthFilter が置いた操作員名（印刷取消・印刷には引数で来ない）。 */
    static String requestOperator() {
        try {
            var attrs = org.springframework.web.context.request.RequestContextHolder.getRequestAttributes();
            if (attrs == null) return null;
            Object v = attrs.getAttribute("operatorName", org.springframework.web.context.request.RequestAttributes.SCOPE_REQUEST);
            return v instanceof String str && !str.isBlank() ? str : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static String firstNonBlank(String a, String b) {
        return a != null && !a.isBlank() ? a : (b != null && !b.isBlank() ? b : null);
    }

    /**
     * カードの累計を「この伝票の時点で」数える。どの問い合わせが落ちても通知は止めず、その欄だけ空にする。
     * 時点は印刷時刻（無ければ今）。日・年・月の境は取引日で切る（JST の業務日）。
     */
    SlipSlackCard.Context slipCardContext(SlipDTO slip) {
        String type = SlipSlackCard.isSale(slip) ? "SALE" : "PURCHASE";
        LocalDateTime asOf = slip.getPrintedAt() != null ? slip.getPrintedAt()
                : LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE);
        LocalDateTime tx = slip.getTransactionDate() != null ? slip.getTransactionDate() : asOf;
        if (asOf.isBefore(tx)) asOf = tx;
        LocalDateTime dayStart = tx.toLocalDate().atStartOfDay();
        Long id = slip.getId();

        Integer dayCount = null;
        BigDecimal dayAmount = null, dayWeight = null, lastWeek = null, monthAmount = null;
        try {
            Map<String, Object> d = slipMapper.notifyDayProgress(type, dayStart, dayStart.plusDays(1), asOf, id);
            if (d != null) {
                dayCount = intOf(d.get("cnt"));
                dayAmount = decOf(d.get("amount"));
                dayWeight = decOf(d.get("weight"));
            }
            Map<String, Object> w = slipMapper.notifyDayProgress(type, dayStart.minusDays(7), dayStart.minusDays(6),
                    asOf.minusDays(7), -1L);
            if (w != null) lastWeek = decOf(w.get("amount"));
            // 今月累計: 同じ口径（区分・この伝票の時点まで・作廃と保存だけを除く）で月初から
            Map<String, Object> m = slipMapper.notifyDayProgress(type, tx.toLocalDate().withDayOfMonth(1).atStartOfDay(),
                    dayStart.plusDays(1), asOf, id);
            if (m != null) monthAmount = decOf(m.get("amount"));
        } catch (Exception e) {
            log.warn("伝票カード: 本日の累計が取れません slipNo={} {}", slip.getSlipNo(), e.toString());
        }

        Integer visits = null, yearVisits = null, allVisits = null;
        BigDecimal yearAmount = null;
        LocalDateTime prev = null;
        String kind = null;
        if (slip.getCustomerId() != null) {
            try {
                Map<String, Object> c = slipMapper.notifyCustomerStats(slip.getCustomerId(), type,
                        tx.toLocalDate().withDayOfYear(1).atStartOfDay(), tx, asOf, id);
                if (c != null) {
                    visits = intOf(c.get("visits"));
                    allVisits = intOf(c.get("all_visits"));
                    // Excel の退避履歴がある・前から主档がある客は、Web で初めての伝票でも新規にしない（NewCustomerSql）。
                    // 札の判定は allVisits ≦ 1 だけを見るので、老客の印があれば通算 2 回以上として渡す。
                    if (Boolean.TRUE.equals(c.get("prior_record")) && allVisits != null && allVisits < 2) allVisits = 2;
                    yearVisits = intOf(c.get("year_visits"));
                    yearAmount = decOf(c.get("year_amount"));
                    prev = timeOf(c.get("prev_at"));
                }
            } catch (Exception e) {
                log.warn("伝票カード: 客の累計が取れません slipNo={} {}", slip.getSlipNo(), e.toString());
            }
            try {
                Customer cu = customerMapper.selectById(slip.getCustomerId());
                if (cu != null) kind = cu.getCustomerKind();
            } catch (Exception e) {
                log.warn("伝票カード: 顧客区分が取れません slipNo={} {}", slip.getSlipNo(), e.toString());
            }
        }

        Integer newToday = null, newMonth = null;
        try {
            Map<String, Object> n = slipMapper.notifyNewCustomerCounts(dayStart,
                    tx.toLocalDate().withDayOfMonth(1).atStartOfDay(), asOf, id);
            if (n != null) {
                newToday = intOf(n.get("today"));
                newMonth = intOf(n.get("month"));
            }
        } catch (Exception e) {
            log.warn("伝票カード: 新規客の数が取れません slipNo={} {}", slip.getSlipNo(), e.toString());
        }

        boolean forced = slip.getTransactionProfileChoice() != null
                && CounterTransactionProfileService.isForcedPrint(slip.getTransactionProfileChoice().toString());
        return new SlipSlackCard.Context(dayCount, dayAmount, dayWeight, lastWeek, visits, yearVisits,
                yearAmount, prev, newToday, newMonth, kind, forced, allVisits, monthAmount,
                shopPrices(slip, "SALE".equals(type), tx));
    }

    /**
     * 伝票の時点の店頭価格（裁定 366 ⑦）。買取＝商品の買値・販売＝売値。
     * 伝票の後で価格を変えていれば、その後で最初の変更の旧い値が伝票の時点の価格（同じ日に変えた場合もこれで伝票の時の値になる）。
     * 取れない品目は載せない。何が落ちても通知は止めない（印が出ないだけ）。
     */
    private Map<Long, BigDecimal> shopPrices(SlipDTO slip, boolean sale, LocalDateTime at) {
        Map<Long, BigDecimal> out = new java.util.HashMap<>();
        if (slip.getItems() == null) return out;
        for (com.scrapmetalrecycling.dto.SlipItemDTO it : slip.getItems()) {
            Long pid = it.getProductId();
            if (pid == null || out.containsKey(pid)) continue;
            try {
                BigDecimal price;
                com.scrapmetalrecycling.entity.PriceHistory later = sale
                        ? priceHistoryMapper.findFirstSalePriceChangeAfter(pid, at)
                        : priceHistoryMapper.findFirstBuyPriceChangeAfter(pid, at);
                if (later != null) {
                    price = sale ? later.getOldSalePrice() : later.getOldPrice();
                } else {
                    com.scrapmetalrecycling.entity.Product p = productMapper.selectById(pid);
                    price = p == null ? null : (sale ? p.getSalePrice() : p.getUnitPrice());
                }
                if (price != null && price.signum() > 0) out.put(pid, price);
            } catch (Exception e) {
                log.warn("伝票カード: 店頭価格が取れません slipNo={} productId={} {}", slip.getSlipNo(), pid, e.toString());
            }
        }
        return out;
    }

    private static Integer intOf(Object o) { return o instanceof Number n ? n.intValue() : null; }

    private static BigDecimal decOf(Object o) {
        if (o instanceof BigDecimal b) return b;
        if (o instanceof Number n) return new BigDecimal(n.toString());
        return null;
    }

    private static LocalDateTime timeOf(Object o) {
        if (o instanceof LocalDateTime t) return t;
        if (o instanceof java.sql.Timestamp ts) return ts.toLocalDateTime();
        return null;
    }

    /**
     * メール送信
     */
    public boolean sendEmail(String subject, String body) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("メール送信")) return false;
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getEmailEnabled())) {
            log.info("Email notification is disabled");
            return false;
        }

        String to = settings.getEmailTo();
        if (to == null || to.isBlank()) {
            log.info("Email notification: no recipient configured");
            return false;
        }

        try {
            JavaMailSender sender = resolveMailSender(settings);
            String from = settings.getSmtpUsername() != null ? settings.getSmtpUsername() : envEmailFrom;

            SimpleMailMessage msg = new SimpleMailMessage();
            msg.setFrom(from);
            msg.setTo(to.split(","));
            msg.setSubject(subject);
            msg.setText(body);
            sender.send(msg);
            log.info("Email sent to: {}", to);
            return true;
        } catch (Exception e) {
            log.error("Failed to send email: {}", e.getMessage());
            return false;
        }
    }

    /**
     * 添付つきメール送信（税理士報告のZIP送付用）。
     *
     * <p>sendEmail と違い宛先を引数で受ける: 税理士へ送る本番と、
     * オーナー自身へ送るテストで宛先が違うため。settings.emailTo は使わない。
     * 失敗は false でなく例外 — 「送れたつもり」が一番危ない経路なので、
     * 呼び出し側（Controller）にそのまま伝えて画面に出す。</p>
     */
    public void sendEmailWithAttachment(String to, String subject, String body,
                                        String attachmentName, byte[] attachment) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("メール送信（添付）")) throw new IllegalStateException("デモ環境ではメールを送りません");
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getEmailEnabled())) {
            throw new IllegalStateException("メール通知が無効です（通知設定で有効化してください）");
        }
        if (to == null || to.isBlank()) {
            throw new IllegalArgumentException("宛先が指定されていません");
        }
        try {
            JavaMailSender sender = resolveMailSender(settings);
            String from = settings.getSmtpUsername() != null ? settings.getSmtpUsername() : envEmailFrom;

            jakarta.mail.internet.MimeMessage mime = sender.createMimeMessage();
            org.springframework.mail.javamail.MimeMessageHelper helper =
                    new org.springframework.mail.javamail.MimeMessageHelper(mime, true, "UTF-8");
            helper.setFrom(from);
            helper.setTo(to.split(","));
            helper.setSubject(subject);
            helper.setText(body, false);
            helper.addAttachment(attachmentName,
                    new org.springframework.core.io.ByteArrayResource(attachment));
            sender.send(mime);
            log.info("Email with attachment sent to: {} ({}, {} bytes)", to, attachmentName, attachment.length);
        } catch (jakarta.mail.MessagingException | org.springframework.mail.MailException e) {
            log.error("Failed to send email with attachment: {}", e.getMessage());
            throw new IllegalStateException("メール送信に失敗しました: " + e.getMessage(), e);
        }
    }

    /**
     * DB設定のSMTPパラメータでMailSenderを構築（DBに設定があれば動的切替）
     */
    private JavaMailSender resolveMailSender(NotificationSettings settings) {
        // DB設定にSMTP情報があれば動的に構築
        if (settings.getId() != null && settings.getSmtpHost() != null
                && settings.getSmtpUsername() != null && settings.getSmtpPassword() != null) {
            JavaMailSenderImpl sender = new JavaMailSenderImpl();
            sender.setHost(settings.getSmtpHost());
            sender.setPort(settings.getSmtpPort() != null ? settings.getSmtpPort() : 465);
            sender.setUsername(settings.getSmtpUsername());
            sender.setPassword(settings.getSmtpPassword());
            sender.setProtocol("smtp");
            sender.setDefaultEncoding("UTF-8");

            Properties props = sender.getJavaMailProperties();
            props.put("mail.smtp.auth", "true");
            if (Boolean.TRUE.equals(settings.getSmtpSslEnabled())) {
                props.put("mail.smtp.ssl.enable", "true");
                props.put("mail.smtp.starttls.enable", "false");
            } else {
                props.put("mail.smtp.ssl.enable", "false");
                props.put("mail.smtp.starttls.enable", "true");
                props.put("mail.smtp.starttls.required", "true");
            }
            props.put("mail.smtp.connectiontimeout", "5000");
            props.put("mail.smtp.timeout", "5000");
            props.put("mail.smtp.writetimeout", "5000");

            return sender;
        }
        // DBに完全なSMTP設定がなければデフォルト（application.properties）のMailSenderを使用
        return defaultMailSender;
    }

    /**
     * LINE Bot API でメッセージ送信
     */
    public boolean sendLineMessage(String message) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("LINE 送信")) return false;
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getLineEnabled())) {
            log.info("LINE notification is disabled");
            return false;
        }

        String token = settings.getLineBotToken();
        String groupId = settings.getLineGroupId();

        if (token == null || token.isBlank()) {
            log.warn("LINE Bot Token not configured");
            return false;
        }
        if (groupId == null || groupId.isBlank()) {
            log.warn("LINE group ID not configured");
            return false;
        }

        try {
            String json = String.format(
                    "{\"to\":\"%s\",\"messages\":[{\"type\":\"text\",\"text\":\"%s\"}]}",
                    groupId, escapeJson(message)
            );

            HttpClient client = HttpClient.newBuilder()
                    .connectTimeout(java.time.Duration.ofSeconds(5))
                    .build();
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create("https://api.line.me/v2/bot/message/push"))
                    .timeout(java.time.Duration.ofSeconds(10))
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + token)
                    .POST(HttpRequest.BodyPublishers.ofString(json))
                    .build();

            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 200) {
                log.info("LINE message sent successfully");
                return true;
            } else {
                log.error("LINE API error: {} {}", response.statusCode(), response.body());
                return false;
            }
        } catch (Exception e) {
            log.error("Failed to send LINE message: {}", e.getMessage());
            return false;
        }
    }

    /**
     * Slack Incoming Webhook でメッセージ送信。
     *
     * <p>旧 Excel VBA（{@code SendSlackMessage}）と同じ方式 — Webhook URL に
     * {@code {"text": ...}} を POST するだけ。VBA で使っている URL をそのまま
     * 設定画面に貼れる。</p>
     *
     * <p>Slack は成功時に本文 {@code "ok"} を返すが、判定は他チャネルと揃えて
     * ステータス 200 のみで行う（本文はエラー時のログに出す）。失敗は false を
     * 返すだけで例外は投げない — 呼び出し元の伝票保存やスケジュールジョブを
     * 落とさないための既存規約。</p>
     *
     * <p><b>LINE と違い、宛先 URL は運用者が画面に貼った文字列</b>（LINE は定数の
     * エンドポイントにトークンをヘッダで載せる）。この違いが 2 つの実害を生むので
     * 個別に手当てしている:</p>
     * <ul>
     *   <li><b>ログへのシークレット漏れ</b> — Webhook URL は「知っていれば誰でも
     *       そのチャンネルへ投稿できる」実質パスワード。{@code URI.create} が投げる
     *       {@code IllegalArgumentException} のメッセージは<b>入力文字列全体</b>を
     *       埋め込む仕様なので、素朴に {@code e.getMessage()} をログへ出すと
     *       生の URL が平文で残り、API 出力を丁寧にマスクしている意味が消える。
     *       URI 組み立てを try の外へ出し、外側の catch でも URL を伏せる。</li>
     *   <li><b>無期限ブロック</b> — 打ち間違えたホストが TCP を張ったまま応答しないと
     *       {@code send} は戻ってこない。伝票保存の同期経路から呼ばれるため
     *       タイムアウトを明示する。</li>
     * </ul>
     */
    public boolean sendSlackMessage(String message) {
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getSlackEnabled())) {
            log.info("Slack notification is disabled");
            return false;
        }

        return postSlack(settings.getSlackWebhookUrl(),
                String.format("{\"text\":\"%s\"}", escapeJson(message)));
    }

    /**
     * 緊急ロック・解除・回復コード使用の知らせ（V219・大王 2026-11-20 卡答「发」）。
     * #経営日報（非公開）へ送り、未設定なら既定の Webhook へ落とす —— 本文は誰が・いつ押したかだけで、
     * 金額や客の情報は載せないので既定へ落としてよい（経営日報の本文とは扱いが違う）。
     * 平文（{@code *} の mrkdwn なし・環境名なし＝裁定 97）。
     */
    public boolean sendSecurityAlert(String message) {
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getSlackEnabled())) {
            log.info("Slack notification is disabled");
            return false;
        }
        String url = notBlankOrNull(settings.getSlackReportWebhookUrl());
        if (url == null) url = settings.getSlackWebhookUrl();
        return postSlack(url, String.format("{\"text\":\"%s\"}", escapeJson(message)));
    }

    /**
     * 価格差の知らせ（裁定 306〔仮番〕・{@code RetentionAlertService}）。<b>#経営日報（非公開）にだけ</b>送る。
     * 本文に客の名前と当社・相手の単価が載るので、未設定でも既定の Webhook へは落とさない
     * （{@link #sendSecurityAlert} と違う点）。送れなければ false —— 呼び手は控えを書かず次の枠で送り直す。
     */
    public boolean sendSlackReportOnly(String message) {
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getSlackEnabled())) {
            log.info("Slack notification is disabled");
            return false;
        }
        String url = notBlankOrNull(settings.getSlackReportWebhookUrl());
        if (url == null) {
            log.warn("#経営日報 の Webhook が未設定のため、価格差の知らせを送りません");
            return false;
        }
        return postSlack(url, String.format("{\"text\":\"%s\"}", escapeJson(message)));
    }

    /**
     * 「テスト送信」: 既定・#買取伝票・#販売伝票・#経営日報の Webhook へ<b>それぞれ</b>テスト文を送る。
     * 以前は既定の 1 本だけで、宛先の欄が間違っていても「成功」と出た（2026-10-18 大王
     * 「发送成功了，但是那两个频道收不到东西」）。未設定の欄は送らずに NOT_SET と返す。
     * 戻り値は宛先（DEFAULT / PURCHASE / SALE / REPORT）→ SENT / FAILED / NOT_SET の順序付き表。
     */
    public Map<String, String> sendSlackTestAll() {
        Map<String, String> out = new LinkedHashMap<>();
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getSlackEnabled())) {
            log.info("Slack notification is disabled");
            return out;
        }
        out.put("DEFAULT", slackTestTo(settings.getSlackWebhookUrl(), "既定"));
        out.put("PURCHASE", slackTestTo(settings.getSlackPurchaseWebhookUrl(), "#買取伝票"));
        out.put("SALE", slackTestTo(settings.getSlackSaleWebhookUrl(), "#販売伝票"));
        out.put("REPORT", slackTestTo(settings.getSlackReportWebhookUrl(), "#経営日報"));
        return out;
    }

    private String slackTestTo(String url, String label) {
        if (url == null || url.isBlank()) return "NOT_SET";
        String msg = "🔔 テスト通知（" + label + " の Webhook）\nこのチャンネルに届いていれば設定は正しく構成されています。";
        return postSlack(url, String.format("{\"text\":\"%s\"}", escapeJson(msg))) ? "SENT" : "FAILED";
    }

    /**
     * Block Kit の本文を宛先ごとの Webhook へ送る（伝票カード）。
     * 宛先の Webhook が未設定なら既定の Webhook へ落とす —— 新しい欄を埋める前でも通知は止まらない。
     */
    public boolean sendSlackPayload(String route, String payloadJson) {
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getSlackEnabled())) {
            log.info("Slack notification is disabled");
            return false;
        }
        return postSlack(slackWebhookFor(settings, route), payloadJson);
    }

    /**
     * 宛先（買取伝票／販売伝票／経営日報）の Webhook。伝票の宛先が未設定なら既定の Webhook。
     * 🔴 経営日報だけは既定へ落とさない（未設定なら null）—— 既定は公開チャンネルで、
     * 売上・差額・上位の客を全員に見せてしまう。
     */
    static String slackWebhookFor(NotificationSettings settings, String route) {
        if (DailyReportSlackCard.ROUTE_REPORT.equals(route)) {
            return notBlankOrNull(settings.getSlackReportWebhookUrl());
        }
        String routed = SlipSlackCard.ROUTE_PURCHASE.equals(route) ? settings.getSlackPurchaseWebhookUrl()
                : SlipSlackCard.ROUTE_SALE.equals(route) ? settings.getSlackSaleWebhookUrl() : null;
        return routed != null && !routed.isBlank() ? routed : settings.getSlackWebhookUrl();
    }

    private static String notBlankOrNull(String s) {
        return s != null && !s.isBlank() ? s : null;
    }

    private boolean postSlack(String raw, String json) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("Slack 送信")) return false;
        if (raw == null || raw.isBlank()) {
            log.warn("Slack webhook URL not configured");
            return false;
        }
        // 貼り付け事故で紛れ込む前後の空白を落とす。isBlank() は「全部空白」しか
        // 弾かないので、末尾に空白1個の URL はここまで到達する。
        final String webhookUrl = raw.trim();

        // URI 組み立ては try の外。ここで投げる例外のメッセージには URL 全体が入る。
        URI endpoint;
        try {
            endpoint = URI.create(webhookUrl);
        } catch (IllegalArgumentException e) {
            log.error("Slack webhook URL の形式が不正です（URL 自体はログに出しません）");
            return false;
        }

        try {
            HttpClient client = HttpClient.newBuilder()
                    .connectTimeout(java.time.Duration.ofSeconds(5))
                    .build();
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(endpoint)
                    .timeout(java.time.Duration.ofSeconds(10))
                    .header("Content-Type", "application/json; charset=UTF-8")
                    .POST(HttpRequest.BodyPublishers.ofString(json, java.nio.charset.StandardCharsets.UTF_8))
                    .build();

            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 200) {
                log.info("Slack message sent successfully");
                return true;
            } else {
                log.error("Slack API error: {} {}", response.statusCode(), response.body());
                return false;
            }
        } catch (Exception e) {
            log.error("Failed to send Slack message: {}", redactWebhookUrl(e.getMessage(), webhookUrl));
            return false;
        }
    }

    /**
     * 例外メッセージから Webhook URL を伏せる。
     *
     * <p>どの例外型がメッセージに URL を含むかを列挙して漏れるより、
     * 「出す直前に既知のシークレットを消す」ほうが確実なのでこの形にした。</p>
     */
    private String redactWebhookUrl(String msg, String webhookUrl) {
        if (msg == null || msg.isEmpty()) return "(メッセージなし)";
        if (webhookUrl == null || webhookUrl.isEmpty()) return msg;
        return msg.replace(webhookUrl, "<webhook url redacted>");
    }

    /**
     * 同期健全性アラート通知（メール + LINE）— F5/B2。
     *
     * <p>V13 の時点では非OK判定は {@code log.warn} にしか出ておらず、
     * <b>誰も読まない場所にしか出ていなかった</b>。Excel 側で伝票が黙って落ちても
     * （{@code SyncToWeb.bas} は検証NG・HTTP失敗のいずれでも無言終了する）
     * 現場にも管理者にも合図が届かないため、F5 の検出が実質的に無力だった。</p>
     *
     * <p>各チャネルの enabled 判定は
     * {@code sendEmail}/{@code sendLineMessage}/{@code sendSlackMessage} 側が行い、送信失敗は
     * {@code log.warn} だけで<b>呼び出し元（スケジュールジョブ）を絶対に落とさない</b>。
     * 宛先は {@code notification_settings}（1行）の emailTo / lineGroupId をそのまま使う。</p>
     *
     * <p>「いつ鳴らすか」は {@code SyncHealthService} が判断し、本サービスは同じ判定結果が
     * 再実行されても event/channel 台账によって外部へ二重送信しない。</p>
     */
    public void notifySyncHealthAlert(com.scrapmetalrecycling.dto.SyncHealthDTO.DayReport report) {
        try {
            String message = buildSyncHealthAlertMessage(report);
            String subject = "【同期健全性" + ("ALERT".equals(report.getStatus()) ? "警報" : "注意") + "】"
                    + report.getBusinessDate();
            String eventKey = stableEventKey("SYNC_HEALTH", report.getBusinessDate() + "|" + message);
            deliverEnabledChannels(eventKey, "SYNC_HEALTH", subject, message);
        } catch (Exception e) {
            log.warn("同期健全性アラート通知の送信に失敗: {}", e.getMessage());
        }
    }

    /**
     * 売掛金リマインダ通知（V41）— 期日接近・超過の売掛を買主ごとにまとめて1通で送る。
     *
     * <p>{@code notifySyncHealthAlert} と同じ分業: いつ鳴らすかは
     * {@code ReceivableReminderService} が判断し、同じ対象の再実行は通知台账が二重送信を止める。</p>
     *
     * <p>戻り値だけ形が違う: <b>いずれかのチャネルで送信に成功したか</b>を返す。
     * 呼び出し元は true のときだけ防重複標記を刻む — 全チャネル失敗した朝に標記だけ
     * 刻まれると、その欠款は段階が上がるまで二度と鳴らない（静かな握り潰し）ため。</p>
     */
    public boolean notifyReceivableReminder(java.util.List<com.scrapmetalrecycling.dto.ReceivableReminderTarget> targets,
                                            java.time.LocalDate targetDate) {
        try {
            String message = buildReceivableMessage(targets, targetDate);
            String subject = "【売掛金リマインダ】" + DateTimeFormatter.ofPattern("yyyy/MM/dd").format(targetDate)
                    + " 対象 " + targets.size() + "社";
            String eventKey = stableEventKey("RECEIVABLE_REMINDER", targetDate + "|" + message);
            return deliverEnabledChannels(eventKey, "RECEIVABLE_REMINDER", subject, message);
        } catch (Exception e) {
            log.warn("売掛金リマインダの送信に失敗: {}", e.getMessage());
            return false;
        }
    }

    /** 売掛金リマインダの本文組み立て（テンプレート差し込み。未設定なら既定書式） */
    String buildReceivableMessage(java.util.List<com.scrapmetalrecycling.dto.ReceivableReminderTarget> targets,
                                  java.time.LocalDate targetDate) {
        NotificationSettings settings = getEffectiveSettings();
        return NotificationTemplateRenderer.render(
                NotificationTemplateRenderer.orDefault(
                        settings.getReceivableTemplate(),
                        NotificationTemplateRenderer.DEFAULT_RECEIVABLE_TEMPLATE),
                receivableValues(targets, targetDate, settings.getReceivableItemTemplate()));
    }

    /** リマインダ本文テンプレートへ差し込む値。{明細} は買主ブロックを社数ぶん展開したもの。 */
    private Map<String, String> receivableValues(
            java.util.List<com.scrapmetalrecycling.dto.ReceivableReminderTarget> targets,
            java.time.LocalDate targetDate, String itemTemplate) {
        java.math.BigDecimal total = targets.stream()
                .map(com.scrapmetalrecycling.dto.ReceivableReminderTarget::amount)
                .filter(java.util.Objects::nonNull)
                .reduce(java.math.BigDecimal.ZERO, java.math.BigDecimal::add);
        int countTotal = targets.stream()
                .mapToInt(com.scrapmetalrecycling.dto.ReceivableReminderTarget::shipmentCount).sum();

        Map<String, String> v = new java.util.LinkedHashMap<>();
        v.put("対象日", DateTimeFormatter.ofPattern("yyyy/MM/dd").format(targetDate));
        v.put("会社名", companyName());
        v.put("買主数", String.valueOf(targets.size()));
        v.put("件数合計", String.valueOf(countTotal));
        v.put("合計金額", String.format("%,.0f", total.doubleValue()));
        v.put("明細", renderReceivableTargets(targets, itemTemplate));
        v.put("環境", ""); // 環境名は出さない（大王 10-18）。旧テンプレの {環境} は空で埋めて字面を残さない
        return v;
    }

    /** 買主ブロックの展開。伝票の {@link #renderItems} と同じ行間契約（複数行テンプレは社間に空行）。 */
    private String renderReceivableTargets(
            java.util.List<com.scrapmetalrecycling.dto.ReceivableReminderTarget> targets, String itemTemplate) {
        if (targets == null || targets.isEmpty()) return "";
        String tpl = NotificationTemplateRenderer.orDefault(
                itemTemplate, NotificationTemplateRenderer.DEFAULT_RECEIVABLE_ITEM_TEMPLATE);
        StringBuilder sb = new StringBuilder();
        for (com.scrapmetalrecycling.dto.ReceivableReminderTarget t : targets) {
            Map<String, String> v = new java.util.LinkedHashMap<>();
            v.put("買主名", t.customerName() == null ? "" : t.customerName());
            v.put("未収額", String.format("%,.0f", t.amount() == null ? 0d : t.amount().doubleValue()));
            v.put("件数", String.valueOf(t.shipmentCount()));
            v.put("状態", receivableStatusLabel(t));
            if (sb.length() > 0) {
                sb.append(tpl.contains("\n") ? "\n\n" : "\n");
            }
            sb.append(NotificationTemplateRenderer.render(tpl, v));
        }
        return sb.toString();
    }

    /** 買主ブロック末尾の状態表示。超過が最優先（危険が期日案内に埋もれないように）。 */
    private static String receivableStatusLabel(com.scrapmetalrecycling.dto.ReceivableReminderTarget t) {
        if (t.maxOverdueDays() > 0) return "（`超過 " + t.maxOverdueDays() + "日`）";
        if (t.minDaysUntil() <= 0) return "（`本日期日`）";
        return "（期日まであと" + t.minDaysUntil() + "日）";
    }

    /**
     * 保存前のリマインダテンプレートで本文を描画して返す（送信はしない）。
     * {@link #previewSlipMessage} と同じ原則 — 本番と同一の描画経路を通し、値はサンプル。
     */
    public String previewReceivableMessage(String receivableTemplate, String receivableItemTemplate) {
        return NotificationTemplateRenderer.render(
                NotificationTemplateRenderer.orDefault(
                        receivableTemplate, NotificationTemplateRenderer.DEFAULT_RECEIVABLE_TEMPLATE),
                receivableValues(sampleReceivableTargets(), java.time.LocalDate.now(), receivableItemTemplate));
    }

    /** プレビュー用のサンプル買主ブロック（DB は触らない。超過・本日・接近の3態を見せる）。 */
    private static java.util.List<com.scrapmetalrecycling.dto.ReceivableReminderTarget> sampleReceivableTargets() {
        return java.util.List.of(
                new com.scrapmetalrecycling.dto.ReceivableReminderTarget(
                        "北村金属（株）", new java.math.BigDecimal("11162558"), 2, 12, 0),
                new com.scrapmetalrecycling.dto.ReceivableReminderTarget(
                        "長尾メタル（株）", new java.math.BigDecimal("4916835"), 1, 0, 0),
                new com.scrapmetalrecycling.dto.ReceivableReminderTarget(
                        "西田金属", new java.math.BigDecimal("2388925"), 1, 0, 3));
    }

    /** 同期健全性アラートの本文組み立て（現場が読んで次の行動が分かる粒度にする） */
    String buildSyncHealthAlertMessage(com.scrapmetalrecycling.dto.SyncHealthDTO.DayReport report) {
        StringBuilder sb = new StringBuilder();
        sb.append("【同期健全性 ").append(report.getStatus()).append("】\n");
        sb.append(report.getBusinessDate()).append("\n");

        if (report.getGapCount() > 0) {
            sb.append("伝票番号の欠番 ").append(report.getGapCount()).append(" 件");
            if (report.getGaps() != null && !report.getGaps().isEmpty()) {
                String numbers = report.getGaps().stream()
                        .limit(20)
                        .map(g -> String.valueOf(g.getSlipNo()))
                        .collect(java.util.stream.Collectors.joining(", "));
                sb.append(": ").append(numbers);
                if (report.getGapCount() > 20) {
                    sb.append(" 他");
                }
            }
            sb.append("\n");
        }
        if (report.getVbaErrorCount() > 0) {
            sb.append("VBA同期エラー ").append(report.getVbaErrorCount()).append(" 件（未解消）\n");
        }
        if (report.getSyncLagMinutes() != null) {
            sb.append("同期ラグ ").append(report.getSyncLagMinutes()).append(" 分\n");
        }
        if (report.isScanSkipped()) {
            sb.append("※ 欠番検査を実行できていません（走査範囲が異常）\n");
        }
        if (report.isZeroSlipBusinessDay()) {
            sb.append("※ この営業日の伝票が1件も Web に届いていません（0件）\n");
        }
        // 0件の日に「伝票番号と突き合わせて」と言っても突き合わせる番号が無い。
        // 受け取った人がその場で出来ることを、状況に合わせて名指しする。
        // Excel 由来の信号を測っていない日に Excel の同期状態を探させるのは、受け取った人を無駄に走らせるだけでなく
        // 「この通知は的外れだ」と学習させて、本物の欠番通知まで読まれなくする。
        if (report.isVbaChannelRetired()) {
            if (report.isZeroSlipBusinessDay()) {
                sb.append("営業日ですが、この日の伝票が1件も入力されていません。"
                        + "入力漏れか、休業日設定の漏れかを確認してください。\n");
            } else {
                sb.append("伝票番号が飛んでいます。削除された伝票か、保存に失敗した伝票が"
                        + "ないか確認してください。\n");
            }
        } else if (report.isZeroSlipBusinessDay()) {
            sb.append("まず Excel 側にこの日の伝票があるか確認してください。"
                    + "あるのに Web に無い場合は、Excel を開いている PC が起動しているか・"
                    + "ブックが開いたままかを見てください。\n");
        } else {
            sb.append("Excel の伝票が Web に届いていない可能性があります。"
                    + "Excel 側の伝票番号と突き合わせてください。\n");
        }
        return sb.toString().stripTrailing();
    }

    public String buildSlipMessagePublic(SlipDTO slip) {
        return buildSlipMessage(slip);
    }

    /**
     * 伝票通知の本文を組み立てる。
     *
     * <p>V39 でテンプレート差し込みへ移した。<b>テンプレート未設定なら
     * 移行前と 1 文字も変わらない</b>（既定が旧実装の出力と逐字一致）。</p>
     */
    private String buildSlipMessage(SlipDTO slip) {
        NotificationSettings settings = getEffectiveSettings();
        String template = normalizeLegacyTotalUnitSuffix(NotificationTemplateRenderer.orDefault(
                settings.getSlipTemplate(), NotificationTemplateRenderer.DEFAULT_SLIP_TEMPLATE));
        return NotificationTemplateRenderer.render(
                template,
                slipValues(slip, settings));
    }

    /** 本文テンプレートへ差し込む値。{明細} は明細テンプレートを行数ぶん展開したもの。 */
    private Map<String, String> slipValues(SlipDTO slip, NotificationSettings settings) {
        SlipFacts f = slipFacts(slip);
        Map<String, String> v = new java.util.LinkedHashMap<>();
        v.put("本日件数", String.valueOf(f.todayCount));
        v.put("伝票番号", String.valueOf(slip.getSlipNo()));
        v.put("顧客名", f.customerName);
        v.put("車号", f.plateNo);
        v.put("新規タグ", f.newTag);
        v.put("取引日時", f.dateStr);
        v.put("取引日", f.dateOnly);
        v.put("会社名", companyName());
        v.put("入力者", f.operatorName);
        v.put("明細", renderItems(slip, settings));
        v.put("合計重量", f.quantitySummary);
        v.put("合計金額", String.format("%,.0f", f.totalAmount));
        v.put("本日売上", String.format("%,d", f.todaySales));
        v.put("環境", ""); // 環境名は出さない（大王 10-18）。旧テンプレの {環境} は空で埋めて字面を残さない
        return v;
    }

    /** 明細ブロック。1 行も無いときは空文字（罫線だけが残る）。 */
    private String renderItems(SlipDTO slip, NotificationSettings settings) {
        if (slip.getItems() == null || slip.getItems().isEmpty()) return "";
        String tpl = NotificationTemplateRenderer.orDefault(
                settings.getSlipItemTemplate(), NotificationTemplateRenderer.DEFAULT_SLIP_ITEM_TEMPLATE);
        StringBuilder sb = new StringBuilder();
        int no = 0;
        for (SlipItemDTO item : slip.getItems()) {
            no++;
            Map<String, String> v = new java.util.LinkedHashMap<>();
            v.put("行番号", String.valueOf(no));
            v.put("品名", item.getProductName() == null ? "" : item.getProductName());
            // 調整行(運賃・ダスト費の控除)は重量も単価も持たない。
            // 「0.0kg × ¥0 = ¥-3,000」と出すと読む人には壊れて見えるので空にする。
            boolean adjRow = isAdjustmentRow(item);
            v.put("正味重量", adjRow ? "" : String.format("%.1f", num(item.getNetWeight())));
            v.put("単位", adjRow ? "" : unitOf(item));
            v.put("単価", adjRow ? "" : String.format("%,.0f", num(item.getUnitPrice())));
            v.put("金額", String.format("%,.0f", num(item.getAmount())));
            if (sb.length() > 0) {
                // 品目が複数行に組まれるテンプレートのときだけ、品目間に空行を入れる。
                // 1行テンプレート（簡潔プリセット等）では詰めて並べたいので入れない。
                sb.append(tpl.contains("\n") ? "\n\n" : "\n");
            }
            sb.append(NotificationTemplateRenderer.render(tpl, v));
        }
        return sb.toString();
    }

    private static double num(java.math.BigDecimal b) { return b == null ? 0 : b.doubleValue(); }

    /**
     * 旧テンプレートはプレースホルダの外に kg を固定していた。値側を単位内訳へ直す際に
     * ここだけ除き、DB に保存済みの標準・簡潔テンプレートも「kg kg」にならないようにする。
     */
    private static String normalizeLegacyTotalUnitSuffix(String template) {
        return template.replace("正味総重量：*{合計重量}", "正味総数量：*{合計重量}")
                .replace("{合計重量} kg", "{合計重量}")
                .replace("{合計重量}kg", "{合計重量}");
    }

    /** 記録時の明細単位だけで作る通知用内訳。異なる単位は加算しない。 */
    public static String quantitySummary(SlipDTO slip) {
        Map<String, java.math.BigDecimal> byUnit = new LinkedHashMap<>();
        if (slip.getItems() != null) {
            for (SlipItemDTO item : slip.getItems()) {
                if (isAdjustmentRow(item) || zeroAmt(item.getNetWeight())) continue;
                String unit = com.scrapmetalrecycling.util.UnitRule.effective(item.getUnit(), item.getProductName());
                byUnit.merge(unit, item.getNetWeight(), java.math.BigDecimal::add);
            }
        }
        java.util.List<String> parts = new java.util.ArrayList<>();
        byUnit.forEach((unit, quantity) -> parts.add(formatQuantity(quantity) + " " + unit));
        if (!parts.isEmpty()) return String.join(" · ", parts);
        if (slip.getItems() == null || slip.getItems().isEmpty()) {
            return zeroAmt(slip.getTotalNetWeight()) ? "—" : "内訳未確認";
        }
        return "—";
    }

    private static String formatQuantity(java.math.BigDecimal quantity) {
        DecimalFormat format = new DecimalFormat("#,##0.##", DecimalFormatSymbols.getInstance(Locale.JAPAN));
        return format.format(quantity);
    }

    /**
     * 「金額のみの調整行」か（運賃・ダスト費の控除など）。
     * 判定は SlipLineCalculator.compute（旧 SlipService.calculateAndBuildItem）/ PdfService.isAdjustmentRow と同じ署名。
     * 重量も単価も持たない行に「0.0kg × ¥0」と書くと、読む人には壊れて見える。
     */
    /** 調整行で重量・単価の位置に置く空セル（列がずれないように td 自体は出す） */
    private static final String EMPTY_TD = "<td></td>";

    private static boolean isAdjustmentRow(SlipItemDTO it) {
        java.math.BigDecimal amt = it.getAmount();
        if (amt == null || amt.signum() == 0) return false;
        return zeroAmt(it.getGrossWeight()) && zeroAmt(it.getEmptyWeight())
                && zeroAmt(it.getDustDeduction()) && zeroAmt(it.getWeightDeduction())
                && zeroAmt(it.getNetWeight()) && zeroAmt(it.getUnitPrice());
    }

    private static boolean zeroAmt(java.math.BigDecimal v) {
        return v == null || v.signum() == 0;
    }

    /** 明細の単位。単位は kg か 本 のみ（空は kg、品名にタイヤは 本）。 */
    private static String unitOf(SlipItemDTO item) {
        return com.scrapmetalrecycling.util.UnitRule.effective(item.getUnit(), item.getProductName());
    }

    /** 本文とメール表の両方が使う、伝票から導いた値。 */
    private record SlipFacts(int todayCount, long todaySales, boolean isNewCustomer, String newTag,
                             String customerName, String plateNo, String operatorName, String dateStr,
                             String dateOnly, String quantitySummary, double totalAmount) {}

    /** 会社設定の会社名。取れなければ空（通知の失敗にはしない）。 */
    private String companyName() {
        try {
            var c = companySettingsService.get();
            return c != null && c.getCompanyName() != null ? c.getCompanyName() : "";
        } catch (Exception e) {
            log.warn("会社名の取得に失敗: {}", e.getMessage());
            return "";
        }
    }

    private SlipFacts slipFacts(SlipDTO slip) {
        String dateStr = slip.getTransactionDate() != null
                ? DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm").format(slip.getTransactionDate()) : "";
        String dateOnly = slip.getTransactionDate() != null
                ? DateTimeFormatter.ofPattern("yyyy/MM/dd").format(slip.getTransactionDate()) : "";

        int todayCount = 0;
        long todaySales = 0;
        try {
            LocalDateTime dayStart = LocalDate.now().atStartOfDay();
            LocalDateTime dayEnd = dayStart.plusDays(1);
            Map<String, Object> summary = slipMapper.aggregateSummary(dayStart, dayEnd);
            if (summary != null) {
                todayCount = ((Number) summary.getOrDefault("slip_count", 0)).intValue();
                todaySales = ((Number) summary.getOrDefault("total_amount", 0)).longValue();
            }
        } catch (Exception e) {
            log.warn("Failed to get today summary: {}", e.getMessage());
        }

        boolean isNewCustomer = false;
        try {
            String plate = slip.getPlateNo();
            if (plate != null && !plate.isBlank()) {
                LambdaQueryWrapper<Customer> cqw = new LambdaQueryWrapper<>();
                cqw.eq(Customer::getPlateNo, plate);
                isNewCustomer = customerMapper.selectCount(cqw) == 0;
            }
        } catch (Exception e) { /* ignore */ }

        return new SlipFacts(
                todayCount, todaySales, isNewCustomer,
                isNewCustomer ? " \uD83C\uDD95\u65B0\u898F" : "",
                slip.getCustomerName() != null ? slip.getCustomerName() : "",
                slip.getPlateNo() != null ? slip.getPlateNo() : "",
                slip.getOperatorName() != null ? slip.getOperatorName() : "",
                dateStr, dateOnly,
                quantitySummary(slip),
                slip.getTotalAmount() != null ? slip.getTotalAmount().doubleValue() : 0);
    }

    private String escapeJson(String text) {
        return text.replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", "\\n")
                .replace("\r", "")
                .replace("\t", "\\t");
    }

    public boolean isEmailEnabled() {
        return Boolean.TRUE.equals(getEffectiveSettings().getEmailEnabled());
    }

    public boolean isLineEnabled() {
        return Boolean.TRUE.equals(getEffectiveSettings().getLineEnabled());
    }

    public boolean isSlackEnabled() {
        return Boolean.TRUE.equals(getEffectiveSettings().getSlackEnabled());
    }

    /**
     * 自動通知を event/channel 単位で一度だけ送る。既に SENT なら成功扱いで返し、
     * FAILED は管理画面の明示的な再送まで触らない。外部サービスのタイムアウト後に
     * 自動で連打すると二重通知になり得るため、再送は人が台账を見て行う。
     */
    private boolean deliverOnce(String eventKey, String eventType, String channel,
                                String subject, String body, String htmlBody) {
        NotificationDeliveryLedgerService.Claim claim = deliveryLedger.claim(
                eventKey, eventType, channel, subject, body, htmlBody);
        NotificationDelivery delivery = claim.delivery();
        if (!claim.created()) return "SENT".equals(delivery.getStatus());

        boolean sent = sendDelivery(delivery);
        deliveryLedger.complete(delivery.getId(), sent,
                sent ? null : channel + " の送信が完了しませんでした。設定を確認して再送してください");
        return sent;
    }

    private boolean deliverEnabledChannels(String eventKey, String eventType,
                                           String emailSubject, String message) {
        NotificationSettings settings = getEffectiveSettings();
        boolean anySent = false;
        if (Boolean.TRUE.equals(settings.getEmailEnabled())) {
            anySent |= deliverOnce(eventKey, eventType, "EMAIL", emailSubject, message, null);
        }
        if (Boolean.TRUE.equals(settings.getLineEnabled())) {
            anySent |= deliverOnce(eventKey, eventType, "LINE", null, message, null);
        }
        if (Boolean.TRUE.equals(settings.getSlackEnabled())) {
            anySent |= deliverOnce(eventKey, eventType, "SLACK", null, message, null);
        }
        return anySent;
    }

    /** 定時の競合価格日報。既存仕様どおりメールと Slack だけを対象にする。 */
    public boolean notifyCompetitorDailyReport(String previousSignature, String signature,
                                               String subject, String message) {
        String transition = (previousSignature == null ? "<none>" : previousSignature) + "->" + signature;
        String eventKey = stableEventKey("COMPETITOR_DAILY_REPORT", transition);
        NotificationSettings settings = getEffectiveSettings();
        boolean anySent = false;
        if (Boolean.TRUE.equals(settings.getEmailEnabled())) {
            anySent |= deliverOnce(eventKey, "COMPETITOR_DAILY_REPORT", "EMAIL", subject, message, null);
        }
        if (Boolean.TRUE.equals(settings.getSlackEnabled())) {
            anySent |= deliverOnce(eventKey, "COMPETITOR_DAILY_REPORT", "SLACK", null, message, null);
        }
        return anySent;
    }

    /**
     * 営業日報（大王 2026-10-18 草稿 v2）: Slack は #経営日報 へカード、メールは平文（メールが受けるのは日報・週報・月報だけ）。
     * 1 日につき「締め済」と「未締め」をそれぞれ 1 度だけ —— 19:00 に未締めで出した日でも、後で締めれば締め済の版が 1 通出る。
     * 締め直し（10-16 結算後も改可）では再送しない。
     */
    /** 営業日報の送信台帳のキー（日付＋締め済／未締め）。補償の走査も同じキーで探す。 */
    public static String dailyReportEventKey(java.time.LocalDate date, boolean closed) {
        return "DAILY_REPORT:" + date + (closed ? ":CLOSED" : ":UNCLOSED");
    }

    /** 営業日報を送る口が 1 つでも開いているか（メール、または Slack＋#経営日報 の Webhook）。補償の走査が空回りしないため。 */
    public boolean hasDailyReportChannel() {
        NotificationSettings settings = getEffectiveSettings();
        return Boolean.TRUE.equals(settings.getEmailEnabled())
                || (Boolean.TRUE.equals(settings.getSlackEnabled())
                    && slackWebhookFor(settings, DailyReportSlackCard.ROUTE_REPORT) != null);
    }

    public boolean notifyDailyReport(DailyReportSlackCard.Report report, DailyReportEmail.Extras extras) {
        String eventKey = dailyReportEventKey(report.date(), report.closed());
        NotificationSettings settings = getEffectiveSettings();
        DailyReportSlackCard.Card card = DailyReportSlackCard.build(report);
        boolean anySent = false;
        if (Boolean.TRUE.equals(settings.getEmailEnabled())) {
            // メールは HTML（草稿 v2・件名＝結論）。本文の平文は HTML を読めない受信側への代わり
            anySent |= deliverOnce(eventKey, "DAILY_REPORT", "EMAIL", DailyReportEmail.subject(report), card.plainText(),
                    DailyReportEmail.html(report, extras));
        }
        // #経営日報 の Webhook が無ければ Slack は送らない（既定の公開チャンネルへ落とさない・メールは送る）
        if (Boolean.TRUE.equals(settings.getSlackEnabled())
                && slackWebhookFor(settings, DailyReportSlackCard.ROUTE_REPORT) != null) {
            anySent |= deliverOnce(eventKey, "DAILY_REPORT", "SLACK", DailyReportSlackCard.ROUTE_REPORT,
                    card.plainText(), card.payloadJson());
        }
        return anySent;
    }

    /**
     * 金属行情の周报・快报（大王 2026-10-31・草稿 7asd8Ak7d6UrRz6xnqD77m）。メールだけ（HTML＋平文）・event ごとに 1 回。
     * 旧「【価格変動アラート】」（値が ¥10 動くたびに LINE/Slack/メール）はこれに置き換えた。
     */
    public boolean notifyMetalMarketEmail(String eventKey, String eventType, String subject, String plain, String html) {
        if (!Boolean.TRUE.equals(getEffectiveSettings().getEmailEnabled())) return false;
        return deliverOnce(eventKey, eventType, "EMAIL", subject, plain, html);
    }

    /** 保存後アクションの伝票通知。自動通知と同じキーを使い、同じ伝票を二重送信しない。 */
    public boolean notifySlipCreatedChannel(SlipDTO slip, String channel) {
        if (isBlockedTestSlip(slip.getIsTest())) return false;
        String eventKey = "SLIP_CREATED:" + (slip.getId() == null ? "NO-" + slip.getSlipNo() : slip.getId());
        String normalized = channel == null ? "" : channel.trim().toUpperCase(Locale.ROOT);
        String message = buildSlipMessage(slip);
        String subject = "伝票 No." + slip.getSlipNo() + " が作成されました";
        return switch (normalized) {
            case "EMAIL" -> {
                NotificationSettings settings = getEffectiveSettings();
                String html = Boolean.TRUE.equals(settings.getEmailHtmlEnabled()) ? buildSlipEmailHtml(slip) : null;
                yield deliverOnce(eventKey, "SLIP_CREATED", "EMAIL", subject, message, html);
            }
            case "LINE" -> deliverOnce(eventKey, "SLIP_CREATED", "LINE", null, message, null);
            case "SLACK" -> deliverSlipSlackCard(slip);
            default -> false;
        };
    }

    private boolean sendDelivery(NotificationDelivery delivery) {
        return switch (delivery.getChannel()) {
            case "EMAIL" -> delivery.getHtmlBody() == null || delivery.getHtmlBody().isBlank()
                    ? sendEmail(delivery.getSubject(), delivery.getBody())
                    : sendEmailHtml(delivery.getSubject(), delivery.getHtmlBody(), delivery.getBody());
            case "LINE" -> sendLineMessage(delivery.getBody());
            case "SLACK" -> delivery.getHtmlBody() == null || delivery.getHtmlBody().isBlank()
                    ? sendSlackMessage(delivery.getBody())
                    : sendSlackPayload(delivery.getSubject(), delivery.getHtmlBody());
            default -> false;
        };
    }

    /** ADMIN の明示操作だけが FAILED を再送できる。SENT の再送は ledger 側で拒否する。 */
    public com.scrapmetalrecycling.dto.NotificationDeliveryDTO retryDelivery(long id) {
        Long slipId = slipIdOfEventKey(deliveryLedger.find(id).getEventKey());
        com.scrapmetalrecycling.entity.Slip slip = slipId == null ? null : slipMapper.selectById(slipId);
        if (slip != null && isBlockedTestSlip(slip.getIsTest())) {
            throw new IllegalStateException("テスト伝票のため送信しません");
        }
        NotificationDelivery delivery = deliveryLedger.claimRetry(id);
        boolean sent = sendDelivery(delivery);
        deliveryLedger.complete(delivery.getId(), sent,
                sent ? null : delivery.getChannel() + " の再送が完了しませんでした。設定を確認してください");
        return com.scrapmetalrecycling.dto.NotificationDeliveryDTO.from(deliveryLedger.find(id));
    }

    private static String stableEventKey(String type, String value) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return type + ":" + java.util.HexFormat.of().formatHex(digest);
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    // ══════════════════ プレビュー（V39）══════════════════

    /**
     * 保存前のテンプレートで本文を描画して返す（送信はしない）。
     *
     * <p><b>本番と同じ {@link #renderItems} / 差し込み処理を通す</b> — 前端で
     * 別実装すると必ず見た目がずれるので、描画は 1 か所に寄せてある。
     * 集計値（本日件数・本日売上）は DB を叩かずサンプル値を使う。</p>
     */
    public String previewSlipMessage(String slipTemplate, String slipItemTemplate) {
        NotificationSettings s = NotificationSettings.builder()
                .slipTemplate(slipTemplate).slipItemTemplate(slipItemTemplate).build();
        SlipDTO sample = sampleSlip();

        Map<String, String> v = new java.util.LinkedHashMap<>();
        v.put("本日件数", "12");
        v.put("伝票番号", String.valueOf(sample.getSlipNo()));
        v.put("顧客名", sample.getCustomerName());
        v.put("車号", sample.getPlateNo());
        v.put("新規タグ", " 🆕新規");
        v.put("取引日時", DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm").format(sample.getTransactionDate()));
        v.put("取引日", DateTimeFormatter.ofPattern("yyyy/MM/dd").format(sample.getTransactionDate()));
        v.put("会社名", companyName());
        v.put("入力者", sample.getOperatorName());
        v.put("明細", renderItems(sample, s));
        v.put("合計重量", quantitySummary(sample));
        v.put("合計金額", String.format("%,.0f", sample.getTotalAmount().doubleValue()));
        v.put("本日売上", "486,300");
        v.put("環境", ""); // 環境名は出さない（大王 10-18）。旧テンプレの {環境} は空で埋めて字面を残さない

        return NotificationTemplateRenderer.render(
                normalizeLegacyTotalUnitSuffix(NotificationTemplateRenderer.orDefault(
                        slipTemplate, NotificationTemplateRenderer.DEFAULT_SLIP_TEMPLATE)), v);
    }

    /** メール（表形式）のプレビュー HTML。版面は固定なのでサンプル伝票をそのまま描く。 */
    public String previewSlipEmailHtml() {
        return buildSlipEmailHtml(sampleSlip());
    }

    /** プレビュー用のサンプル伝票（DB は触らない）。 */
    private SlipDTO sampleSlip() {
        SlipDTO s = new SlipDTO();
        s.setSlipNo(90142);
        s.setCustomerName("仁和商事（株）");
        s.setPlateNo("習志野 100 あ 12-34");
        s.setOperatorName("四本松 誠");
        s.setTransactionDate(LocalDateTime.now());
        s.setItems(java.util.List.of(
                sampleItem("雑線（銅率：70%）", "200.0", "12.5", "5.0", "182.5", "620", "113150", "kg"),
                sampleItem("ピカ銅", "46.0", "2.0", "0.0", "44.0", "1380", "60720", "kg"),
                sampleItem("タイヤ小（14-15インチ）", "8.0", "0.0", "0.0", "8.0", "150", "1200", "本")));
        s.setTotalNetWeight(new java.math.BigDecimal("234.5"));
        s.setTotalAmount(new java.math.BigDecimal("175070"));
        return s;
    }

    private SlipItemDTO sampleItem(String name, String gross, String empty, String deduct,
                                   String net, String unit, String amount, String countUnit) {
        SlipItemDTO i = new SlipItemDTO();
        i.setProductName(name);
        i.setGrossWeight(new java.math.BigDecimal(gross));
        i.setEmptyWeight(new java.math.BigDecimal(empty));
        i.setDustRate(java.math.BigDecimal.ZERO);
        i.setWeightDeduction(new java.math.BigDecimal(deduct));
        i.setNetWeight(new java.math.BigDecimal(net));
        i.setUnitPrice(new java.math.BigDecimal(unit));
        i.setAmount(new java.math.BigDecimal(amount));
        i.setUnit(countUnit);
        return i;
    }

    // ══════════════════ メールの表形式（V39）══════════════════

    /**
     * HTML メール送信（プレーンテキスト代替つき）。
     *
     * <p>旧 Excel VBA は 8 列の表を HTML で送っていたのに、Web 版は LINE/Slack と同じ
     * プレーンテキストを送っていた（明細が読みにくい）。ここで表形式へ戻す。</p>
     *
     * <p><b>multipart/alternative で送る</b> — HTML を表示しないメーラーや通知プレビューでは
     * plainAlt が出る。plainAlt には本文テンプレートの描画結果をそのまま渡すので、
     * 「表が出ない環境では今までと同じものが届く」形になる。</p>
     *
     * <p>失敗は false を返すだけ（例外は投げない）— {@link #sendEmail} と同じ規約。</p>
     */
    public boolean sendEmailHtml(String subject, String html, String plainAlt) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("メール送信（HTML）")) return false;
        NotificationSettings settings = getEffectiveSettings();
        if (!Boolean.TRUE.equals(settings.getEmailEnabled())) {
            log.info("Email notification is disabled");
            return false;
        }
        String to = settings.getEmailTo();
        if (to == null || to.isBlank()) {
            log.info("Email notification: no recipient configured");
            return false;
        }
        try {
            JavaMailSender sender = resolveMailSender(settings);
            String from = settings.getSmtpUsername() != null ? settings.getSmtpUsername() : envEmailFrom;

            jakarta.mail.internet.MimeMessage mime = sender.createMimeMessage();
            org.springframework.mail.javamail.MimeMessageHelper helper =
                    new org.springframework.mail.javamail.MimeMessageHelper(mime, true, "UTF-8");
            helper.setFrom(from);
            helper.setTo(to.split(","));
            helper.setSubject(subject);
            helper.setText(plainAlt == null ? "" : plainAlt, html);   // (plain, html) の順
            sender.send(mime);
            log.info("HTML email sent to: {}", to);
            return true;
        } catch (Exception e) {
            log.error("Failed to send HTML email: {}", e.getMessage());
            return false;
        }
    }

    /**
     * 伝票通知のメール本文（HTML）。旧 Excel VBA の版面をそのまま持ってきている
     * — 概要表 + 8 列の明細表（品名/総重量/空重量/ダスト率/重量引き/正味重量/単価/金額）。
     *
     * <p>値は必ず {@link #escapeHtml} を通す。品名や顧客名に {@code <} が入っていても
     * 版面が壊れない（そして HTML として解釈されない）ようにするため。</p>
     */
    String buildSlipEmailHtml(SlipDTO slip) {
        SlipFacts f = slipFacts(slip);
        StringBuilder rows = new StringBuilder();
        if (slip.getItems() != null) {
            for (SlipItemDTO it : slip.getItems()) {
                boolean adj = isAdjustmentRow(it);
                rows.append("<tr>")
                    .append("<td>").append(escapeHtml(it.getProductName())).append("</td>")
                    .append(adj ? EMPTY_TD : numTd(it.getGrossWeight(), "%,.1f", false))
                    .append(adj ? EMPTY_TD : numTd(it.getEmptyWeight(), "%,.1f", false))
                    .append(adj ? EMPTY_TD : numTd(it.getDustRate(), "%,.1f", false))
                    .append(adj ? EMPTY_TD : numTd(it.getWeightDeduction(), "%,.1f", false))
                    .append(adj ? EMPTY_TD : "<td style='text-align:right;font-weight:bold;'>"
                            + String.format("%,.1f", num(it.getNetWeight()))
                            + " " + escapeHtml(unitOf(it)) + "</td>")
                    .append(adj ? EMPTY_TD : numTd(it.getUnitPrice(), "¥%,.0f", false))
                    .append(numTd(it.getAmount(), "¥%,.0f", true))
                    .append("</tr>");
            }
        }
        if (rows.length() == 0) {
            rows.append("<tr><td colspan='8' style='text-align:center;color:#777;'>明細なし</td></tr>");
        }

        return "<html><head><meta charset='UTF-8'><style>"
             + "body{font-family:Arial,'Meiryo',sans-serif;color:#222;background:#f6f7f9;margin:0;padding:18px;}"
             + ".box{max-width:980px;background:#fff;border:1px solid #ddd;margin:0 auto;padding:18px;}"
             + ".title{font-size:22px;font-weight:bold;color:#1b5e20;margin-bottom:6px;}"
             + ".sub{color:#666;margin-bottom:16px;}"
             + ".summary{width:100%;border-collapse:collapse;margin-bottom:16px;}"
             + ".summary td{border:1px solid #ddd;padding:8px;}"
             + ".label{background:#f0f4f0;font-weight:bold;width:150px;}"
             + ".sales{background:#fff4d6;font-size:18px;font-weight:bold;color:#b45309;}"
             + ".total{background:#e8f5e9;font-size:18px;font-weight:bold;color:#1b5e20;}"
             + ".items{width:100%;border-collapse:collapse;margin-top:10px;}"
             + ".items th{background:#4CAF50;color:white;padding:8px;border:1px solid #ccc;text-align:center;}"
             + ".items td{padding:8px;border:1px solid #ddd;}"
             + ".footer{margin-top:16px;color:#666;font-size:12px;}"
             + "</style></head><body><div class='box'>"
             + "<div class='title'>伝票通知</div>"
             + "<div class='sub'>本日 " + f.todayCount() + " 件目 ／ " + escapeHtml(f.dateStr()) + "</div>"
             + "<table class='summary'>"
             + "<tr><td class='label'>伝票No.</td><td>" + slip.getSlipNo() + "</td>"
             + "<td class='label'>車号</td><td>" + escapeHtml(f.plateNo()) + escapeHtml(f.newTag()) + "</td></tr>"
             + "<tr><td class='label'>顧客名</td><td colspan='3'>" + escapeHtml(f.customerName()) + " 様</td></tr>"
             + "<tr><td class='label'>取引日時</td><td>" + escapeHtml(f.dateStr()) + "</td>"
             + "<td class='label'>入力者</td><td>" + escapeHtml(f.operatorName()) + "</td></tr>"
             + "<tr><td class='label'>正味総数量</td><td>" + escapeHtml(f.quantitySummary()) + "</td>"
             + "<td class='label'>総額</td><td class='total'>" + String.format("¥%,.0f", f.totalAmount()) + "</td></tr>"
             + "<tr><td class='label'>本日売上</td>"
             + "<td colspan='3' class='sales'>" + String.format("¥%,d", f.todaySales()) + "</td></tr>"
             + "</table>"
             + "<table class='items'><tr>"
             + "<th>品名</th><th>総重量</th><th>空重量</th><th>ダスト率</th>"
             + "<th>重量引き</th><th>正味重量</th><th>単価</th><th>金額</th>"
             + "</tr>" + rows + "</table>"
             + "<div class='footer'>このメールはリサイクル管理システムから自動送信されています。</div>"
             + "</div></body></html>";
    }

    private String numTd(java.math.BigDecimal v, String fmt, boolean bold) {
        String style = bold ? "text-align:right;font-weight:bold;" : "text-align:right;";
        return "<td style='" + style + "'>" + String.format(fmt, num(v)) + "</td>";
    }

    /** HTML エスケープ。値に {@code <} が入っても版面が壊れない／解釈されないようにする。 */
    static String escapeHtml(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replace("\"", "&quot;").replace("'", "&#39;");
    }
}
