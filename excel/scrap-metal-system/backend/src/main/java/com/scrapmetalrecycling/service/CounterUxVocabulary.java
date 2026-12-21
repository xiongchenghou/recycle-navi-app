package com.scrapmetalrecycling.service;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * OCR 平板の使用統計の語彙（大王 2026-10-18）—— 受け取ってよい頁名・控件名の<b>列挙の白名単</b>。
 *
 * <p>🔴 客の資料を入れないための本体。形（小文字の機械の語）だけで通すと、配線を誤った端末から
 * ローマ字の氏名や区切りつきの電話が控件名として入り得る（#930 Codex 審査）。ここに無い語の事象は捨てる。</p>
 *
 * <p>正本は前端 {@code frontend/src/utils/counterUxVocabulary.ts}。鍵盤の 1 字（{@code phone-key-5} 等）は
 * 前端が鍵盤の名前（{@code phone-key}）へ束ねてから送るので、ここには束ねた名前だけが在る。
 * 一致は {@code CounterUxVocabularyFrontEndParityTest} が見る —— 片方へ足したらもう片方へも足す。</p>
 */
final class CounterUxVocabulary {

    private CounterUxVocabulary() {
    }

    static final Set<String> PAGES = Set.of(
            "unregistered", "idle", "cancelled", "offline", "quick", "p03", "p03_staff", "p04", "p05", "p06", "p07",
            "p08", "p09", "p10", "p11_phone", "p11_address", "p11_name", "p11_age", "p13", "p14", "p15", "p15_company", "p15_company_wait",
            "p16", "p17", "p18", "s0", "s1", "s2", "step_identity", "step_profile", "step_done");

    static final Set<String> CONTROLS = Set.of(
            "actions", "actions-back", "address", "address-card", "address-choose-new", "address-edit-input", "address-partial",
            "address-remind", "address-remind-later", "address-remind-main", "address-remind-now", "age", "age-key",
            "age-key-back", "age-range", "age-value", "camera-busy", "camera-denied", "camera-no-api",
            "camera-no-picture", "camera-no-scanner", "camera-open-failed", "camera-open-timeout", "camera-portrait",
            "camera-unplugged", "card-guide", "company-panel", "company-pending",
            "company-person-hint", "company-phone", "company-phone-edit", "company-summary", "company_phone", "company-check", "company-check-phone", "company-check-phone-edit", "company-compare", "company-compare-after", "company-compare-before", "company-confirmed", "company-edit", "company-edit-back", "company-edit-check", "company-edit-clear", "company-edit-hint", "company-edit-input", "company-error", "company-fix-self", "company-form-gk", "company-form-ippan", "company-form-kk", "company-form-yk", "company-name", "company-not-correct", "company-pos-end", "company-pos-front", "company-preview", "company-preview-again", "company-preview-name", "company-preview-warn", "company-preview-yes", "company-staff-fixed", "company-wait", "company-wait-name", "company-yes", "contact-address-master",
            "contact-back", "contact-dialog", "contact-edit-back", "contact-editor", "contact-invoice-hint",
            "contact-list", "contact-name", "contact-name-master", "contact-notice", "contact-ok", "contact-pick",
            "contact-pick-new", "contact-picker", "contact-save", "contact-screen", "details-actual-payment",
            "details-all-shown", "details-back", "details-box", "details-closes-in-pill", "details-closing-line", "details-confirmed", "details-drink", "details-drink-still", "details-drink-text", "details-head", "details-item-name",
            "details-item-name-ja", "details-look-frame", "details-look-here", "details-more", "details-more-fade", "details-ok", "details-pay-label", "details-pay-same", "details-receipt", "details-receipt-gomi", "details-receipt-stamp", "details-remarks", "details-adjustment", "details-breakdown", "details-net", "details-head-sub", "details-head-unit", "details-leader", "details-leader-net", "details-unit-price", "details-amount", "details-end", "details-remarks-close", "details-remarks-full", "details-remarks-sheet", "details-row-no",
            "details-slip-group", "details-slip-subtotal", "details-stamp", "details-summary", "details-table", "details-tax-note", "details-total",
            "details-total-waiting", "details-waiting", "details-waiting-text", "details-weighing", "done", "done-next-time", "invoice-confirm", "invoice-correct", "invoice-denied-message", "invoice-number", "invoice-undo", "invoice-wrong", "link-unstable", "slot", "slot-shown", "slot-hidden", "slot-stage", "slot-see-details", "slot-back-to-machine", "slot-record", "slot-with-record", "drink-big", "drink-big-box", "drink-big-dim",
            "drink-big-line1", "drink-big-line2", "drink-big-video", "drink-perk", "drink-perk-progress", "drink-perk-video", "edit-cancel", "edit-input", "edit-save", "face-layout",
            "forget-strip", "gate", "gate-amounts", "gate-note", "gate-push", "gate-record", "gate-verbal",
            "gate-verbal-form", "handoff", "handoff-test", "identity-candidates", "identity-card", "identity-dialog",
            "idexit-retry", "idexit-reuse", "idle-anim", "idle-anim-cap", "idle-anim-sub", "idle-company", "idle-dots", "idle-video", "idle-voice-credit", "ipad-audit", "ipad-bypass", "ipad-legal", "ipad-note",
            "ipad-record", "join-back", "join-choose", "join-choose-register", "join-choose-today", "join-digits",
            "join-done", "join-done-ok", "join-error", "join-joined", "join-key", "join-name", "join-name-input",
            "join-name-submit", "join-open-pad", "join-pad", "join-test-code", "join-unregistered", "join-wait",
            "join-wait-name", "join-where", "join-zh", "kind", "kind-back", "kind-next", "kind-options",
            "last-visit", "manual-source", "no-id-needed", "no-id-slot", "name", "name-editor-stub", "name-use-id", "not-me", "not-me-ask",
            "not-me-back", "not-me-confirm", "not-me-name", "offline-face", "offline-retrying", "operator-input", "operator-input-legal",
            "operator-input-name", "operator-input-send", "operator-input-sent", "pen-demo", "pen-return", "perk-back", "perk-new", "perk-new-back-to-gift", "perk-new-cards", "perk-new-change", "perk-new-close", "perk-new-decline", "perk-new-got", "perk-new-idle-close", "perk-new-item", "perk-new-presenter", "perk-new-qr", "perk-new-review", "perk-new-see-details", "perk-new-sub", "perk-new-video", "perk-band", "perk-band-change", "perk-band-slot", "perk-band-text", "perk-confirm", "perk-decline", "perk-item", "perk-omakase", "perk-open-video", "perk-overlay", "perk-tray", "price-notify-card", "price-notify-chip", "price-notify-line", "price-notify-phone", "price-notify-pop", "price-notify-pop-close", "price-notify-pop-line", "price-notify-pop-switch", "price-notify-save-fail", "price-notify-shown", "price-notify-switch", "price-notify-title", "price-notify-unknown", "receive", "receive-amount", "receive-back", "receive-foot", "receive-label", "receive-message", "receive-note", "receive-see-details", "receive-steps", "receive-thanks", "review-big", "review-big-close", "review-big-qr", "review-card", "review-full-shown", "review-how", "review-qr", "review-small", "review-small-shown", "review-stars", "review-stars-only", "review-title", "phone", "phone-back", "phone-done",
            "phone-auto-done", "phone-entry-hint", "phone-hint", "phone-key", "phone-key-back", "phone-keys", "phone-no-phone-hint", "phone-open-empty", "phone-open-prefilled", "phone-prefix", "phone-prefixes", "phone-pad", "phone-skip",
            "phone-skip-back", "phone-skip-go", "phone-skip-notice", "phone-value", "plate", "plate-area",
            "plate-class", "plate-class-clear", "plate-class-common", "plate-class-done", "plate-class-keys",
            "plate-close", "plate-done", "plate-done-bottom", "plate-done-close", "plate-done-top", "plate-jump",
            "plate-jump-class", "plate-jump-kana", "plate-jump-region", "plate-kana", "plate-not-mine",
            "plate-optional", "plate-optional-empty", "plate-pad", "plate-plateno", "plate-preview", "plate-region",
            "plate-region-all", "plate-region-areas", "plate-region-frequent", "plate-region-more",
            "plate-region-open", "plate-skip", "plate-source", "plate-source-change", "plate-source-label",
            "portrait-notice", "profile-back", "profile-contact-vehicle", "profile-editor", "profile-greet", "profile-identity", "profile-list",
            "profile-next-time", "profile-not-me", "profile-ok", "profile-ready-panel", "profile-rescan",
            "profile-screen", "progress", "quick-plate-layer", "read-as", "recovery", "recovery-exact-old-session",
            "recovery-new-device-session", "recovery-old-signed", "recovery-other-new-session", "rescan-ask",
            "rescan-no", "rescan-yes", "resign", "resign-edited", "resign-printed", "resign-sign", "resign-signed",
            "row-address", "row-address-edit", "row-address-firm-mark", "row-address-missing-hint",
            "row-address-value", "row-age", "row-age-edit", "row-contact", "row-name", "row-name-edit",
            "row-name-fix-note", "row-name-hint", "row-name-value", "row-occupation", "row-phone", "row-phone-edit",
            "row-phone-required", "row-phone-value", "row-plate", "row-plate-edit", "row-plate-note",
            "row-plate-call-staff", "row-plate-not-mine", "row-plate-value", "sale-ask-staff", "sale-closing-line", "sale-confirmed", "sale-details", "sale-error", "sale-ok",
            "sale-plate", "sale-table", "sale-tax-note", "sale-totals", "sale-waiting", "scan-beam", "scan-camera-card", "scan-check",
            "scan-frame", "scan-fx", "scan-kinds", "scan-message", "scan-no-id", "scan-no-id-float", "scan-no-id-sent", "scan-no-id-status",
            "scan-read", "scan-retry-first", "scan-retry-second", "scan-retry-third", "scan-skip", "scan-spinner", "scan-sweep", "scan-video", "screen-banner", "sign-back",
            "sign-canvas", "sign-clear", "sign-consent", "sign-demo", "sign-tools", "sign-toolrow", "sign-driver", "sign-edit-plate", "sign-guide",
            "sign-here", "sign-mini", "sign-box-demo", "sign-line", "sign-watermark",
            "sign-pad", "sign-plate-call-staff", "sign-plate-not-mine", "sign-pad__demo", "sign-pad__guide", "sign-pen-chip", "sign-preview", "sign-show-example", "sign-small", "sign-submit",
            "sign-tip", "sign-undo", "sign-ways", "split-drink", "split-drink-cell", "split-drink-go", "split-drink-hint", "split-drink-invite", "split-drink-perk", "split-drink-perk-change", "split-drink-perk-text", "split-handback", "split-next", "split-resign", "split-resign-go", "split-start", "split-take", "split-turn", "stand-video", "stand-video-caption", "stand-video-detected", "stand-video-play",
            "stand-video-player", "stand-video-retry", "stand-video-skip", "stand-video-steps", "stand-video-still", "stand-video-top",
            "stand-video-tap", "tablet", "take-back", "take-back-overlay", "test-badge", "test-scan",
            "test-scan-fail", "test-scan-returning", "unknown-step", "vehicle-source", "veil", "voice-chip", "voice-notice", "wait-breath", "wait-operator", "yes");

    /** 明細待ちスロットが画面から外れた事象の控件名。これだけ TAP でも長さ（画面に出ていた ms）を持つ */
    static final String SLOT_HIDDEN_CONTROL = "slot-hidden";

    /**
     * 平板が待った接口（前端 {@code UX_API_ENDPOINTS}・無感監視 第 4 歩・裁定 302）。事象 API の控件名は
     * {@code api:} ＋ {@code /counter-agent/} の後ろ（{@code /} は {@code .}）。名前だけ —— 問い合わせ・本文は入らない。
     */
    static final List<String> API_ENDPOINTS = List.of(
            "code", "company-check", "confirm", "declared", "detail-confirmation", "enroll", "enter", "face-lookup-frame",
            "face-lookup-signal", "handwriting-name", "id-document", "id-exit-request", "perk-choice",
            "perk-lottery/draw", "perk-lottery/status", "perks", "plate-suggestions", "postal/cities", "postal/code",
            "postal/regions", "postal/towns", "price-notify", "price-notify-shown", "price-notify-state", "registration", "registration/confirm", "registration/resolve-document",
            "registration/select", "reject", "review-shown", "screen/config", "signature", "split-not-same", "step",
            "tablet-notice", "test-scan", "voice-cues", "voice-familiar/customer", "voice-familiar/page-seen");

    /** API 以外の事象では受けない */
    static final Set<String> API_CONTROLS = API_ENDPOINTS.stream()
            .map(p -> "api:" + p.replace('/', '.')).collect(java.util.stream.Collectors.toUnmodifiableSet());

    /** 声の句（前端 {@code UX_VOICE_CUES}）。事象 VOICE の控件名は「句.言語.結果」 */
    static final List<String> VOICE_CUES = List.of(
            "p03", "p04", "p05", "p05_third", "p06", "p07", "p07_again", "p08", "p09", "p10_phone", "p10_address", "p10_name",
            "p10_name_mismatch", "p10_age", "p10_check", "p10_noid", "p10_done", "p11_phone", "p11_address", "p11_name",
            "p11_age", "p12", "p13", "p14", "p15", "p15_company", "p16", "p17_wait", "p17", "p17_drink_cash", "p17_drink_slip", "p17_thanks_cash", "p17_thanks_slip",
            "p17_special_open", "p17_special_open_item", "p17_special_ok_cash", "p17_special_ok_slip", "p17_special_ok_item_cash", "p17_special_ok_item_slip", "p17_special_no_cash", "p17_special_no_slip", "p18", "s1", "s2", "take_back", "forget", "p_press_here",
            "slot_start", "slot_reach", "slot_cola_under", "slot_cola_over", "slot_normal", "slot_miss_under", "slot_miss_over", "slot_miss_perk", "slot_details",
            "split_mine", "split_next", "split_same", "split_first");

    static final List<String> VOICE_LANGS = List.of("ja", "en");

    /** 声 1 回の行く末（前端 {@code UX_VOICE_OUTCOMES}） */
    static final List<String> VOICE_OUTCOMES = List.of(
            "off", "start", "ended", "cut", "blocked", "error", "synth", "silent", "familiar");

    /** 3 つの列挙の掛け合わせだけ（大王 2026-10-22・OCR の声の追跡）。VOICE 以外の事象では受けない */
    static final Set<String> VOICE_CONTROLS = voiceControls();

    private static Set<String> voiceControls() {
        Set<String> out = new HashSet<>();
        for (String c : VOICE_CUES) {
            for (String l : VOICE_LANGS) {
                for (String o : VOICE_OUTCOMES) out.add(c + "." + l + "." + o);
            }
        }
        return Set.copyOf(out);
    }
}
