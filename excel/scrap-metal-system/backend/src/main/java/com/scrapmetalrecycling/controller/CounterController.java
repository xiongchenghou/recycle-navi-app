package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterCodeHasher;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterIdAutoTranscribeService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import com.scrapmetalrecycling.util.CounterNetworkMatch;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * PC 側（操作員の画面）から受付セッションを動かす口（V93）。<b>JWT。</b>
 *
 * <p>iPad が使う {@code /counter-agent/**} とは<b>別の接頭辞</b>にしてある。
 * 同じ接頭辞にぶら下げると、設備通路の白名単へ足し忘れた端点が JWT を要求されたり、
 * 逆に足しすぎた端点が<b>共有資格だけで通る</b>ようになる（{@code /scanner-agent/jobs/} の
 * Javadoc が警告しているのがまさにこれ）。</p>
 *
 * <h2>権限</h2>
 * <ul>
 *   <li><b>既存の受付条操作は JWT のみ</b>（ロール制限なし）—— 受付は現場作業で、
 *       OPERATOR が日常的に押す。中断／再開／取消は現在有効な本人か ADMIN に限る</li>
 *   <li><b>元タブ不在の復旧は ADMIN／OPERATOR</b> —— 本人の受付か管理者に限り、
 *       device／session／確認時の updatedAt を服務端で照合する</li>
 *   <li><b>端末の登録・無効化は ADMIN</b> —— 資格を配る行為なので操作員には開けない</li>
 * </ul>
 */
@RestController
@RequestMapping("/counter")
@RequiredArgsConstructor
@Slf4j
public class CounterController {

    private final CounterSessionService sessions;
    /** 「証明書がない」の札（2026-10-17）。手で組む既存のテストを壊さないよう構築子に足さない（無ければ札を載せない） */
    @org.springframework.beans.factory.annotation.Autowired
    private com.scrapmetalrecycling.service.CounterNoIdCueService noIdCues;
    /** 「会社名の確認」の札（2026-10-18）。同じ理由で構築子に足さない */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.scrapmetalrecycling.service.CounterCompanyCheckService companyChecks;
    /** 5 万以上の特典で客が選んだもの（2026-10-25）。同じ理由で構築子に足さない */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.scrapmetalrecycling.service.CounterPerkChoiceService perkChoices;
    /** PC のタブの角標（OCR iPad 流程改版 第②便）。同じ理由で構築子に足さない（無ければ角標を載せない） */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.scrapmetalrecycling.service.CounterTabletNoticeService tabletNotices;
    /** 固定端末の登録（V166）。手で組む既存のテストを壊さないよう構築子に足さない（無ければ「第 1 段」として扱う） */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.scrapmetalrecycling.service.RegisteredTerminalService registry;
    /** 営業開始で外場の営業の班も開く（大王 2026-10-19 総司令窓「営業開始時外场班一起自动开」） */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.scrapmetalrecycling.service.FieldShiftService fieldShifts;
    /** 明細待ちスロットの開関を回の一覧に載せる（2026-11-18）。同じ理由で構築子に足さない（無ければ載せない） */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.scrapmetalrecycling.service.CounterSlotService slots;
    private final com.scrapmetalrecycling.service.CounterManualDeclarationService manualDeclarations;
    private final CounterShiftService shifts;
    /** 便6: 伝票が決まった瞬間に、預かっていた写しを顧客へ移すため。 */
    private final CustomerIdDocumentIntakeService intake;
    private final CounterSignatureService signatures;
    private final SlipLegalLedgerService legalLedger;
    private final CounterIdAutoTranscribeService autoTranscribe;
    private final CounterDeviceService devices;
    private final CounterCodeHasher hasher;
    private final CurrentActorService actors;


    // ================================================================
    // 受付セッション（JWT のみ）
    // ================================================================

    public record RequestSessionBody(UUID deviceId, String pcTabKey, String plateNo,
                                     Long customerId, Long slipId, String displayJson,
                                     String consentVersion, String receptionMode, UUID verificationId,
                                     List<com.scrapmetalrecycling.service.CounterQuickVisitService.AssessmentLine> verificationItems,
                                     UUID replaceUnsignedSessionId, List<Long> savedSlipIds) {}

    public record SessionIdResponse(UUID sessionId) {}
    public record ReuseManualBody(Long customerId,UUID sourceSessionId) {}
    @RequireRole({"ADMIN","OPERATOR"})
    @GetMapping("/sessions/{sessionId}/manual-declaration")
    public java.util.Optional<com.scrapmetalrecycling.service.CounterManualDeclarationService.Profile> manualDeclaration(
            HttpServletRequest http,@PathVariable UUID sessionId,@RequestParam Long customerId) {
        return manualDeclarations.history(sessionId,customerId,actors.requireActor(http));
    }
    public record OperatorDeclarationBody(String name,String address,String phone,String age,String registrationKind) {}
    /** 「我们代为输入」: 操作員が PC で転記した申告を iPad の確認へ渡す。権限・所有者・状態は service が持つ。 */
    @RequireRole({"ADMIN","OPERATOR"})
    @PostMapping("/sessions/{sessionId}/operator-declaration")
    public ResponseEntity<Void> transcribeOperatorDeclaration(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody OperatorDeclarationBody body) {
        manualDeclarations.transcribe(sessionId,body == null ? null : new com.scrapmetalrecycling.service.CounterManualDeclarationService.OperatorDeclaration(
                body.name(),body.address(),body.phone(),body.age(),body.registrationKind()),actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }
    @RequireRole({"ADMIN","OPERATOR"})
    @PostMapping("/sessions/{sessionId}/manual-declaration/reuse")
    public ResponseEntity<Void> reuseManualDeclaration(HttpServletRequest http,@PathVariable UUID sessionId,@RequestBody ReuseManualBody body) {
        manualDeclarations.reuse(sessionId,body.customerId(),body.sourceSessionId(),actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    /** {@code verificationItems}: 新規受付と同じく PC の今の明細（本人資料の求め方 identityCheck を決め直す・販売は送らない） */
    public record RestartSessionBody(UUID deviceId, java.time.LocalDateTime expectedUpdatedAt, String pcTabKey, String plateNo,
                                     Long customerId, Long slipId, String displayJson, String consentVersion,
                                     List<com.scrapmetalrecycling.service.CounterQuickVisitService.AssessmentLine> verificationItems) {}
    public record CancelBody(String reason) {}
    public record DisplayBody(String displayJson,
                              List<com.scrapmetalrecycling.service.CounterQuickVisitService.AssessmentLine> verificationItems) {
        public DisplayBody(String displayJson) { this(displayJson,null); }
    }

    public record VerbalConfirmBody(Long slipId, String reason, String note) {}

    /**
     * 買取で iPad が使えないとき、署名なしで進める記録（受付に印を押し、受付を畳む）。
     * 誰が押したかは操作員の資格から取る。金額・税・署名の保存・法定台帳の判断は変えない。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/ipad-unavailable")
    public java.util.Map<String, Object> ipadUnavailable(HttpServletRequest http, @PathVariable UUID sessionId,
                                                         @RequestBody IpadUnavailableBody body) {
        sessions.recordIpadUnavailableFromPc(sessionId, body.slipId(), body.reason(), body.note(), actors.requireActor(http));
        return java.util.Map.of("recorded", true);
    }

    /** 受付が無い伝票（iPad へ渡せなかった）に、同じ記録を伝票の監査ログへだけ残す */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/slips/{slipId}/ipad-unavailable")
    public java.util.Map<String, Object> ipadUnavailableForSlip(HttpServletRequest http, @PathVariable Long slipId,
                                                                @RequestBody IpadUnavailableBody body) {
        boolean wrote = sessions.recordIpadUnavailableForSlip(slipId, body.reason(), body.note(), actors.requireActor(http));
        return java.util.Map.of("recorded", wrote);
    }

    /** @param slipId 受付の方では任意（保存済みなら伝票番号つきで監査に残す）。伝票の方では URL の slipId を使う */
    public record IpadUnavailableBody(Long slipId, String reason, String note) {}

    /**
     * 門の出口「口頭で確認しました」（0 の決定 2026-09-27）。理由は必須、「その他」は備考も必須。
     * 誰が押したかは操作員の資格から取る（画面から名乗らせない）。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/details-verbal-confirmation")
    public java.util.Map<String, Object> verbalConfirmation(HttpServletRequest http, @RequestBody VerbalConfirmBody body) {
        CurrentActor actor = actors.requireActor(http);
        Long total = sessions.recordVerbalConfirmation(body.slipId(), body.reason(), body.note(), actor.name());
        java.util.Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("recorded", true);
        out.put("total", total);
        return out;
    }
    /**
     * @param contactId 便5。法人のとき、操作員が選んだ（または今日生えた）担当者。
     *                  個人客は null —— 写しは顧客本人の物として入る
     */
    public record AttachSlipBody(Long slipId, Long contactId, Boolean replaceVisitVerification,String pcTabKey) {
        public AttachSlipBody(Long slipId, Long contactId) { this(slipId,contactId,false,null); }
        public AttachSlipBody(Long slipId, Long contactId,Boolean replaceVisitVerification) { this(slipId,contactId,replaceVisitVerification,null); }
    }
    /** 受付条が読む署名の控え。{@code pngBase64} は見た目、残りは「どう書かれたか」 */
    public record SignatureResponse(CounterSignatureService.SignatureMeta meta, String pngBase64) {}

    // ================================================================
    // 受付の回（今日のコード・テストの回）—— V123・大王 2026-09-21 / 09-27 草稿 G・BOARD #66
    // 朝の開始は現場の操作員が押すので ADMIN / OPERATOR（三層一致: 菜单・路由・API）
    // ================================================================

    /**
     * 回に入った OCR 平板 1 台。{@code network} は見ている PC と同じネットワークか（SAME / OTHER / UNKNOWN・番地は出さない）。
     * {@code registeredTerminalId} は登録端末の id —— PC は「この端末へ送る」をこれで覚える（翌日も同じ）。
     * null なら今日だけの端末（6 桁で入った・0 時で切れる）。
     */
    public record ShiftDeviceView(UUID id, String name, java.time.LocalDateTime joinedAt,
                                  java.time.LocalDateTime lastSeenAt, String network, UUID registeredTerminalId,
                                  boolean todayOnly) {}

    /**
     * {@code code}: テストの回は出す。営業の回は「未登録の端末を通さない」が切れている間（二段の上線の第 1 段）だけ出す。
     * {@code fieldOpened}: 営業開始で外場の営業の班も開いたか（開くときだけ。外場が失敗しても OCR は止めない）
     */
    public record ShiftView(UUID id, String mode, String code, String openedBy,
                            java.time.LocalDateTime openedAt, List<ShiftDeviceView> devices, Boolean fieldOpened,
                            Boolean perkLotteryOn) {
        public ShiftView(UUID id, String mode, String code, String openedBy,
                         java.time.LocalDateTime openedAt, List<ShiftDeviceView> devices) {
            this(id, mode, code, openedBy, openedAt, devices, null, null);
        }
        public ShiftView(UUID id, String mode, String code, String openedBy,
                         java.time.LocalDateTime openedAt, List<ShiftDeviceView> devices, Boolean fieldOpened) {
            this(id, mode, code, openedBy, openedAt, devices, fieldOpened, null);
        }
    }

    /**
     * 明細待ちスロットの開関（{@code perkLotteryOn}・裁定 243 で止めている間は false）。
     * PC 右上の当たりの札（{@code SlotPrizeDriver}）が、切れている間は 5 秒ごとの問いを打たないために読む ——
     * 設定の画面（{@code /company-settings/counter-perk-lottery}）は管理者だけなので、操作員の PC はこちらで知る。
     * 判らなければ null（前端は今までどおり聞く）。
     */
    private Boolean perkLotteryOn() {
        if (slots == null) return null;
        try {
            return slots.enabled();
        } catch (RuntimeException e) {
            log.warn("スロットの開関を読めませんでした（回の一覧は返す）: {}", e.toString());
            return null;
        }
    }

    private List<ShiftDeviceView> deviceViews(UUID shiftId, HttpServletRequest http) {
        String pcSource = CompanyLookupController.clientIp(http);
        return shifts.devicesOf(shiftId).stream()
                .map(d -> {
                    java.util.Optional<CounterDeviceService.DeviceSighting> seen =
                            devices == null ? java.util.Optional.empty() : devices.sightingOf(d.id());
                    String network = CounterNetworkMatch.of(pcSource, seen.map(CounterDeviceService.DeviceSighting::source).orElse(null));
                    return new ShiftDeviceView(d.id(), d.name(), d.joinedAt(), d.lastSeenAt(), network,
                            d.registeredTerminalId(), d.todayOnly());
                })
                .toList();
    }

    private String visibleCode(CounterShiftService.Shift s) {
        if (!"LIVE".equals(s.mode())) return s.code();
        return registry != null && registry.requireRegistered() ? null : s.code();
    }

    public record OpenShiftBody(String mode) {}

    /** 自分に見える開いている回（営業の回と、自分が開いたテストの回）と、そこに入った iPad */
    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/shifts")
    public List<ShiftView> shifts(HttpServletRequest http) {
        CurrentActor actor = actors.requireActor(http);
        List<CounterShiftService.Shift> open = shifts.openShiftsFor(actor.operatorId());
        // 回が 1 つも開いていなければ札も聞かない —— 開関を読みに行かない
        Boolean lotteryOn = open.isEmpty() ? null : perkLotteryOn();
        return open.stream()
                .map(s -> new ShiftView(s.id(), s.mode(), visibleCode(s), s.openedBy(), s.openedAt(),
                        deviceViews(s.id(), http), null, lotteryOn))
                .toList();
    }

    /**
     * 営業開始（LIVE）／テスト開始（TEST）。開いていればその回を返す（2 度押してもコードは増えない）。
     *
     * <p>🔴 TEST は管理者だけ（権限監査 F5・大王 2026-11-13 問答卡「后端也只准管理员」）。前端は以前から
     * 管理者にしか入口を出していなかったが、後端は操作員でも開けた。営業の回（LIVE）は従来どおり全員。</p>
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/shifts")
    public ShiftView openShift(HttpServletRequest http, @RequestBody OpenShiftBody body) {
        CurrentActor actor = actors.requireActor(http);
        if (body != null && "TEST".equals(body.mode()) && !actor.isAdmin())
            throw new ForbiddenOperationException("テストの回は管理者だけが開けます");
        CounterShiftService.Shift s = shifts.open(body == null ? null : body.mode(), actor.operatorId(), actor.name());
        Boolean fieldOpened = "LIVE".equals(s.mode()) ? openFieldLive(actor) : null;
        return new ShiftView(s.id(), s.mode(), visibleCode(s), s.openedBy(), s.openedAt(), deviceViews(s.id(), http),
                fieldOpened, perkLotteryOn());
    }

    /**
     * 営業開始で外場の営業の班も開く（既に開いていればそのまま）。🔴 外場が失敗しても OCR の営業開始は止めない
     * （宁可记错，也不能挡营业）—— 失敗は false で返し、外場作業の頁の「班を開く」で開き直せる。
     */
    private boolean openFieldLive(CurrentActor actor) {
        if (fieldShifts == null) return false;
        try {
            fieldShifts.open("LIVE", actor);
            return true;
        } catch (RuntimeException e) {
            log.warn("営業開始で外場の班を開けなかった（OCR は開いた）: {}", e.toString());
            return false;
        }
    }

    /** 営業終了。自分に見える回だけ閉じられる（他人のテストの回は 404） */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/shifts/{shiftId}/close")
    public ResponseEntity<Void> closeShift(HttpServletRequest http, @PathVariable UUID shiftId) {
        CurrentActor actor = actors.requireActor(http);
        boolean visible = shifts.openShiftsFor(actor.operatorId()).stream().anyMatch(s -> s.id().equals(shiftId));
        if (!visible) throw new ResourceNotFoundException("開いている回が見つかりません");
        shifts.close(shiftId, actor.name());
        return ResponseEntity.noContent().build();
    }

    /** 「このお客様を iPad へ」。端末が塞がっていれば 409（先に一時中断を押す）。 */
    @PostMapping("/sessions")
    public ResponseEntity<SessionIdResponse> request(HttpServletRequest http,
                                                     @RequestBody RequestSessionBody body) {
        CurrentActor actor = actors.requireActor(http);
        UUID id = sessions.request(body.deviceId(), actor.operatorId(), actor.name(),
                body.pcTabKey(), body.plateNo(), body.customerId(), body.slipId(),
                body.displayJson(), body.consentVersion(), body.receptionMode(),body.verificationId(),body.verificationItems(),body.replaceUnsignedSessionId());
        // 受付はもう出来ている。控えの失敗で「OCR へ渡す」を失敗にしない（結び付けの時に断られ、強制印刷の出口がある）
        try {
            sessions.noteHandoffSlips(id,body.savedSlipIds());
        } catch (RuntimeException e) {
            log.warn("渡した時の保存済み伝票を控えられません: session={} reason={}",id,e.getMessage());
        }
        return ResponseEntity.ok(new SessionIdResponse(id));
    }

    /**
     * この PC の既定 iPad が<b>いま送れる状態か</b>（大王の裁定 2026-09-18・②）。
     *
     * <h2>なぜ要るか</h2>
     * <p>大王の原話「根本就没有活着的可扫描的进程，为什么还可以点击交给ipad，交给谁呢？」——
     * iPad の受付画面をどこにも開いていない状態で「交给 iPad」が普通に押せ、
     * 画面は緑で「送りました」と言い、iPad は永久に点かなかった。
     * {@link CounterSessionService#request} 側でも断る（409）が、
     * <b>押す前に灰色になっている</b>ほうが早い。</p>
     *
     * <h2>🔴 なぜ {@code /counter/devices}（ADMIN）を使わないか</h2>
     * <p>端末の<b>一覧</b>は資格を配る画面のもので、操作員には開けない。ここが返すのは
     * 「<b>その 1 台</b>が送れるか」だけ —— 名簿でも、他の端末の存在でもない。
     * {@code deviceId} は操作員の PC が localStorage に持っている値そのものなので、
     * この端点が新しく明かす事実は無い。</p>
     *
     * <p>⚠️ {@code message} は日本語の全文（toast 用）。<b>画面の分岐は {@code readiness} で書く</b> ——
     * 文面で分岐すると三言語化で壊れる。</p>
     */
    @GetMapping("/device-state")
    public ResponseEntity<CounterSessionService.DeviceState> deviceState(
            @RequestParam(required = false) UUID deviceId) {
        CounterSessionService.DeviceState state = sessions.deviceState(deviceId);
        // 「証明書がない」の札（2026-10-17 草稿 v2）。端末が分からなければ探しようが無い（署名の札と同じ線）
        if (state.readiness() == CounterSessionService.DeviceReadiness.UNKNOWN) return ResponseEntity.ok(state);
        if (noIdCues != null) state = state.withIdExitRequests(noIdCues.requestsOn(deviceId));
        // 「会社名の確認」の札（2026-10-18 草稿 v2）: 客の「違います」と、客が直した会社名
        if (companyChecks != null) state = state.withCompanyChecks(companyChecks.cuesOn(deviceId));
        // 5 万以上の特典で客が選んだもの（2026-10-25 D 草稿 MreiqSQC51Cz1jxUbPMuZZ）: 出納帳へ記入するまで右上の札
        if (perkChoices != null) state = state.withPerkChoices(perkChoices.cuesOn(deviceId));
        /* その客のタブの角標（第②便・草稿 52HLVbtLd7ojozowwZKt12）。失効・無効の端末には出さない（断る理由は端末の側）。
           離線は「平板と通信できていません」の赤 —— 占めている受付があるときだけ */
        if (tabletNotices != null && (state.ready() || state.readiness() == CounterSessionService.DeviceReadiness.OFFLINE))
            state = state.withTabBadge(tabletNotices.badgeOn(deviceId, state.ready()));
        return ResponseEntity.ok(state);
    }

    /** 客の「違います」に係員が応じる: {@code name} があれば会社名を直して（主档へ）、無ければ「このままで OK」で OCR へ戻す */
    @RequireRole({"ADMIN","OPERATOR"})
    @PostMapping("/sessions/{sessionId}/company-check/resolve")
    public ResponseEntity<Void> resolveCompanyCheck(HttpServletRequest http, @PathVariable UUID sessionId,
                                                    @RequestBody CompanyCheckResolveRequest body) {
        if (companyChecks == null) throw new IllegalStateException("会社名の確認を受け付けられません");
        companyChecks.staffResolve(sessionId, body.pcTabKey(), body.name(), actors.requireActor(http).name());
        return ResponseEntity.noContent().build();
    }

    /** 「お客様が会社名を直しました」の札を閉じる（主档は直ったまま・何も戻さない） */
    @RequireRole({"ADMIN","OPERATOR"})
    @PostMapping("/sessions/{sessionId}/company-check/ack")
    public ResponseEntity<Void> ackCompanyCheck(@PathVariable UUID sessionId, @RequestBody CompanyCheckResolveRequest body) {
        if (companyChecks == null) throw new IllegalStateException("会社名の確認を受け付けられません");
        companyChecks.ackEdit(sessionId, body.pcTabKey());
        return ResponseEntity.noContent().build();
    }

    public record CompanyCheckResolveRequest(String pcTabKey, String name) {}

    /** 特典の札の ×（その選択だけ閉じる。客が「変更」すれば新しい札が出る） */
    @RequireRole({"ADMIN","OPERATOR"})
    @PostMapping("/sessions/{sessionId}/perk-choice/ack")
    public ResponseEntity<Void> ackPerkChoice(@PathVariable UUID sessionId, @RequestBody PerkChoiceAckRequest body) {
        if (perkChoices == null) throw new IllegalStateException("特典の札を閉じられません");
        perkChoices.ack(sessionId, body == null ? null : body.pcTabKey());
        return ResponseEntity.noContent().build();
    }

    public record PerkChoiceAckRequest(String pcTabKey) {}

    /** JWT の PC だけが、現在開いた伝票の回执を読む。個人資料・署名は返さない。 */
    @GetMapping("/slips/{slipId}/details-receipt")
    public ResponseEntity<CounterSessionService.DetailsReceipt> detailsReceipt(@PathVariable Long slipId) {
        return sessions.findDetailsReceipt(slipId).map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    /** 受付条が 1.5 秒おきに読む（V74 のスキャン帯と同じ間隔）。 */
    @GetMapping("/sessions/{sessionId}")
    public ResponseEntity<CounterSessionService.SessionRow> find(@PathVariable UUID sessionId) {
        return sessions.find(sessionId).map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /** その伝票タブにぶら下がっているもの ——「待機中」小牌の母数（裁定 62-5c）。 */
    @GetMapping("/sessions")
    public ResponseEntity<List<CounterSessionService.SessionRow>> byTab(
            @RequestParam String pcTabKey) {
        return ResponseEntity.ok(sessions.findLiveByTab(pcTabKey));
    }

    /**
     * 一時中断。<b>内容は残る</b>（裁定 62-5a）。客が車のナンバーを見に出たとき用。
     * 取消と混ぜないこと —— 取消は内容を捨てる。
     */
    @PostMapping("/sessions/{sessionId}/suspend")
    public ResponseEntity<Void> suspend(HttpServletRequest http, @PathVariable UUID sessionId) {
        sessions.operateFromPc(sessionId, "SUSPEND", null, actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    public record RecoveryBody(UUID deviceId, java.time.LocalDateTime expectedUpdatedAt, String action) {}

    @RequireRole({"ADMIN", "OPERATOR"})
    @GetMapping("/devices/{deviceId}/recovery")
    public List<CounterSessionService.RecoverySession> recoverySessions(HttpServletRequest http, @PathVariable UUID deviceId) {
        return sessions.recoverySessions(deviceId, actors.requireActor(http));
    }

    @GetMapping("/sessions/{sessionId}/recovery-result")
    public CounterSessionService.RecoveryResult recoveryResult(HttpServletRequest http, @PathVariable UUID sessionId,
                                                               @RequestParam UUID deviceId,
                                                               @RequestParam(required=false) String pcTabKey) {
        return sessions.recoveryResult(sessionId,deviceId,pcTabKey,actors.requireActor(http));
    }

    @PostMapping("/sessions/{sessionId}/recovery")
    public ResponseEntity<Void> recoverSession(HttpServletRequest http, @PathVariable UUID sessionId,
                                               @RequestBody RecoveryBody body) {
        sessions.recoverSession(sessionId,body.deviceId(),body.expectedUpdatedAt(),body.action(),actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/restart")
    public ResponseEntity<SessionIdResponse> restartSession(HttpServletRequest http, @PathVariable UUID sessionId,
                                                           @RequestBody RestartSessionBody body) {
        UUID next = sessions.restartSession(sessionId,body.deviceId(),body.expectedUpdatedAt(),actors.requireActor(http),
                body.pcTabKey(),body.plateNo(),body.customerId(),body.slipId(),body.displayJson(),body.consentVersion(),
                body.verificationItems());
        return ResponseEntity.ok(new SessionIdResponse(next));
    }

    /** 中断からの復帰（受付条の「待機中」小牌を押したとき）。 */
    @PostMapping("/sessions/{sessionId}/resume")
    public ResponseEntity<Void> resume(HttpServletRequest http, @PathVariable UUID sessionId) {
        sessions.operateFromPc(sessionId, "RESUME", null, actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    /** 取消。<b>内容は捨てる</b>（裁定 4-3）。 */
    @PostMapping("/sessions/{sessionId}/cancel")
    public ResponseEntity<Void> cancel(HttpServletRequest http, @PathVariable UUID sessionId,
                                       @RequestBody(required = false) CancelBody body) {
        sessions.operateFromPc(sessionId, "CANCEL", body == null ? null : body.reason(), actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    /** 操作員が受け取った。ここを通って初めて主档へ書く資格ができる。 */
    /**
     * iPad へ見せる内容を差し替える（明細を送る・氏名住所を送る）。
     *
     * <p>🔴 <b>操作員が押したときだけ送る</b>（自動で送らない）。打っている途中の
     * 半端な明細が客の画面に流れると、客は「まだ増えるのか」が判らず、
     * 操作員は直すたびに客の視線を引く。送る瞬間を人が決める。</p>
     */
    @PutMapping("/sessions/{sessionId}/display")
    public ResponseEntity<Void> display(@PathVariable UUID sessionId, @RequestBody DisplayBody body) {
        sessions.updateDisplay(sessionId, body.displayJson(), body.verificationItems());
        return ResponseEntity.noContent().build();
    }

    /**
     * 車牌の 3 格だけを書く（操作員が PC で打った格）。明細と違い<b>打つたびに送る</b> ——
     * 客が iPad の「この内容で進む」で待っているので（大王 2026-09-27 09:3x「要方便两边录入」）。
     * 規則は {@link CounterSessionService#updatePlate}。
     */
    @PutMapping("/sessions/{sessionId}/plate")
    public ResponseEntity<Void> plate(@PathVariable UUID sessionId, @RequestBody java.util.Map<String, String> body) {
        sessions.updatePlate(sessionId, null, body);
        return ResponseEntity.noContent().build();
    }

    /**
     * 計量中の品目数だけを書く（G3・裁定 185 ②）。明細が届くまで iPad の上の予約枠に「係員が計量しています · N 品目」。
     * 金額・品名・重量は送らない。iPad は今の輪詢で読む（新しい輪詢を足さない）。規則は {@link CounterSessionService#updateWeighingItems}。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PutMapping("/sessions/{sessionId}/weighing")
    public ResponseEntity<Void> weighing(HttpServletRequest http, @PathVariable UUID sessionId, @RequestBody WeighingBody body) {
        sessions.updateWeighingItems(sessionId, body == null ? null : body.items(), actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    public record WeighingBody(Integer items) {}

    /**
     * 受け取った受付に伝票を結び付ける（V94）。
     *
     * <p>これを呼ばないと署名の {@code slip_id} が NULL のままで、
     * 三連票の「ごサイン」枠が空で刷られる。</p>
     */
    @PostMapping("/sessions/{sessionId}/attach-slip")
    public ResponseEntity<AttachSlipResult> attachSlip(HttpServletRequest http, @PathVariable UUID sessionId,
                                                       @RequestBody AttachSlipBody body) {
        sessions.requireSeparateVisitorWriter(sessionId,body.pcTabKey());
        if (body.contactId()!=null && sessions.isCorporateQuick(sessionId))
            throw new IllegalArgumentException("快速署名では担当者を付け替えません");
        if (Boolean.TRUE.equals(body.replaceVisitVerification())) sessions.attachSlip(sessionId,body.slipId(),true,actors.requireActor(http));
        else sessions.attachSlip(sessionId, body.slipId());
        if (sessions.isSaleSession(sessionId)) return ResponseEntity.ok(AttachSlipResult.nothingToDo());
        signatures.attachToSlip(sessionId, body.slipId());
        if (sessions.isCorporateQuick(sessionId)) {
            refreshLegalLedger(body.slipId());
            return ResponseEntity.ok(AttachSlipResult.nothingToDo());
        }
        return ResponseEntity.ok(afterAttach(http, sessionId, body.slipId(), body.contactId()).result());
    }

    /**
     * 署名を伝票へ結んだ後の後始末（写しを客へ渡す → 証件で補う → 申告の電話・職業 → 台帳）。
     * 開単頁の {@code attach-slip} と履歴印刷前の結び付け（裁定 252〔仮番〕）が同じ 1 本を通る。
     */
    private PostAttach afterAttach(HttpServletRequest http, UUID sessionId, Long slipId, Long contactId) {
        // 🔴 <b>順序が意味を持つ</b>（便6 段6 の InOrder 守衛）: 写しが顧客へ移って初めて
        //    `customer_id_documents` が読めるようになり、書類種別・有効期限・年齢が台帳に載る。
        //    先に台帳を書くと 1 便ぶん古い内容が残る。
        // 🔴 渡す<b>前</b>に「伝票の顧客が証件を持っていたか」を控える（渡すと同じ面が置き換わり判らなくなる）。
        //    持っていなかった以前のお客様だけ、証件で補う（大王 2026-09-29）
        StepFailures failures = new StepFailures();
        boolean hadIdDocument = hadIdDocumentBefore(sessionId, slipId, failures);
        Handover handed = handOverIdDocument(sessionId, contactId);
        if (handed.threw()) failures.mark();
        AttachSlipResult handover = handed.result();
        // 🔴 写しが渡った<b>後</b>（生年月日を写しから読む）・台帳の書き直しの<b>前</b>（台帳は主档の住所も読む）
        if (handover.handedOver()) {
            handover = handover.withTranscribed(autoTranscribe(http, sessionId, slipId, hadIdDocument, failures));
            autoConfirmIdentity(http, sessionId, slipId, handed.documentId(), failures);
        }
        // 🔴 申告の電話・職業を主档へ（Q-20260927-12）。写しの有無に関わらず（証件なしの便でも）・台帳の前
        fillDeclaredContact(http, sessionId, slipId, failures);
        if (!refreshLegalLedger(slipId)) failures.mark();
        return new PostAttach(handover, !failures.any());
    }

    /**
     * 後始末の各段が<b>例外で</b>落ちたか（Codex #1654 P2）。各段は投げずに握るので、外の catch では見えない。
     * 「渡す写しが無い」「顧客が付いていない（NO_CUSTOMER）」のような業務の結果は数えない —— 再試行では直らず、人が預かり一覧で直す。
     */
    private static final class StepFailures {
        private boolean any;
        void mark() { any = true; }
        boolean any() { return any; }
    }

    /**
     * 後始末の結果。{@code result} は開単頁へ返す写しの結果、{@code allStepsRan} はどの段も例外で落ちなかったか
     * （写しの引き渡し・主档の補い・本人確認・申告・台帳）。
     * この成否は {@code AttachSlipResult} に載せない（開単頁の契約は変えない）—— 履歴の印刷前と再試行だけが読む。
     */
    private record PostAttach(AttachSlipResult result, boolean allStepsRan) {}

    /**
     * 結んだ 1 枚の後始末を通し、<b>落ちたら false</b>（投げない・印刷を止めない）。
     * 落ちたとき残すのは伝票の番号と「型@位置」の鎖だけ —— 例外の本文には客の資料が混ざり得る。
     */
    private boolean postAttachOne(HttpServletRequest http, UUID sessionId, Long slipId, String path) {
        try {
            if (sessions.isCorporateQuick(sessionId)) return refreshLegalLedger(slipId);
            return afterAttach(http, sessionId, slipId, null).allStepsRan();
        } catch (RuntimeException e) {
            log.warn("{} post-attach failed: slip_id={} where={}", path, slipId,
                    com.scrapmetalrecycling.util.ThrowableWhere.of(e));
            return false;
        }
    }

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.scrapmetalrecycling.service.HistoryPrintSignatureLinkService historyPrintLinks;

    /**
     * 取引履歴から刷る直前に、署名済みで未結び付けの受付がちょうど 1 件なら結ぶ（大王 2026-11-10「A」・裁定 252〔仮番〕）。
     *
     * <p>🔴 <b>印刷を止めない</b>: 断らず・投げず、結べなかった理由を返すだけ（前端は一行を出して刷る）。
     * 結べたら開単頁の {@code attach-slip} と同じ後始末（写し・主档・台帳）を伝票ごとに通す。</p>
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/slips/{slipId}/link-signature-for-print")
    public ResponseEntity<HistoryPrintLinkResult> linkSignatureForPrint(HttpServletRequest http, @PathVariable Long slipId) {
        if (historyPrintLinks == null)
            return ResponseEntity.ok(new HistoryPrintLinkResult(false,
                    com.scrapmetalrecycling.service.HistoryPrintSignatureLinkService.REFUSED, 0, List.of(), List.of()));
        var result = historyPrintLinks.linkBeforePrint(slipId);
        List<Long> failed = new java.util.ArrayList<>();
        if (result.linked()) {
            // 結び付けは済んでいる。後始末が落ちても印刷は止めず、落ちた枚を画面へ返す（監査 08-swallow P1）
            for (Long id : result.slipIds())
                if (!postAttachOne(http, result.sessionId(), id, "history-print")) failed.add(id);
        }
        return ResponseEntity.ok(new HistoryPrintLinkResult(result.linked(), result.reason(), result.count(),
                result.slipIds(), List.copyOf(failed)));
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/slips/{slipId}/retry-post-attach")
    public ResponseEntity<PostAttachRetryResult> retryPostAttach(HttpServletRequest http, @PathVariable Long slipId) {
        UUID sessionId = slipId == null ? null : sessions.sessionForSlip(slipId).orElse(null);
        if (sessionId == null) return ResponseEntity.ok(new PostAttachRetryResult(false, NO_SESSION));
        // 売りの受付は結び付け後の後始末を持たない（attach-slip と同じ）
        if (sessions.isSaleSession(sessionId)) return ResponseEntity.ok(new PostAttachRetryResult(true, null));
        boolean ok = postAttachOne(http, sessionId, slipId, "post-attach retry");
        return ResponseEntity.ok(new PostAttachRetryResult(ok, ok ? null : FAILED));
    }

    static final String NO_SESSION = "NO_SESSION";
    static final String FAILED = "FAILED";

    /** 再試行の結果。{@code ok=false} でも 200（印刷と結び付けは済んでいる・画面が一行で言う） */
    public record PostAttachRetryResult(boolean ok, String reason) {}

    /** 受付の id は返さない（画面は理由と件数だけ使う）。 */
    public record HistoryPrintLinkResult(boolean linked, String reason, int count, List<Long> slipIds,
                                         List<Long> postAttachFailed) {}

    /**
     * 伝票を結び付けた結果。<b>写しが移せたかを画面へ返すためだけに在る</b>。
     *
     * <p>🔴 以前ここは 204（本文なし）で、写しの移し替えが失敗しても
     * サーバのログに WARN が 1 行増えるだけだった。2026-09-18 に本番で
     * <b>10 件の預かりが 1 つも移っていなかった</b>ことが判ったが、
     * 操作員の画面は一片の異常も出していない —— 誰も気付きようがなかった
     * （`degrade-silently-is-a-lie-on-screen`）。</p>
     *
     * <p>{@code handedOver=false} でも<b>取引は成立している</b>。
     * 写しは預かり一覧に残るので、人が後から紐付けられる ——
     * 画面はそこへの出口を示す（`guard-must-offer-an-exit`）。</p>
     *
     * <p>⚠️ 台帳の書き直し（{@code refreshLegalLedger}）の成否は<b>ここに載せていない</b>。
     * あちらは失敗しても自分でログを残し、次の保存点で書き直される —— 一方こちらは
     * <b>法定の本人確認の控えが顧客に付かない</b>ので、その場で人が知る必要がある。</p>
     *
     * @param attempted 移すべき写しが在ったか。false なら「何も無かった」＝正常
     * @param handedOver 実際に移せたか
     * @param reason 移せなかった理由（例外のクラス名。PII は入れない）
     */
    public record AttachSlipResult(boolean attempted, boolean handedOver, String reason,
                                   List<CounterIdAutoTranscribeService.Change> transcribed,
                                   /* 護欄で自動では揃えなかった（10-12 Q1）。付け足しの項目で、無ければ null（知らない PC は読まない） */
                                   CounterIdAutoTranscribeService.Held autofillHeld) {
        static AttachSlipResult nothingToDo() { return new AttachSlipResult(false, false, null, List.of(), null); }
        static AttachSlipResult ok() { return new AttachSlipResult(true, true, null, List.of(), null); }
        static AttachSlipResult failed(String reason) { return new AttachSlipResult(true, false, reason, List.of(), null); }
        AttachSlipResult withTranscribed(CounterIdAutoTranscribeService.Result result) {
            return new AttachSlipResult(attempted, handedOver, reason, result.changes(), result.held());
        }
    }

    /** 「証件に合わせる」の要求。{@code expected}・{@code expectedDocument} は押した時に画面が見ていた今の登録と今回の証明書（楽観錠） */
    public record AutofillApplyBody(Long slipId, Long customerId, CounterIdAutoTranscribeService.Snapshot expected,
                                    CounterIdAutoTranscribeService.Snapshot expectedDocument) {}

    /**
     * 護欄で自動では揃えなかった登録を、操作員が「証件に合わせる」で揃える（10-12 Q1・A 審 P1-2）。
     * 前提（受付と伝票・顧客・今回の証件・権限・楽観錠）は {@link CounterIdAutoTranscribeService#apply} が見る。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/autofill/apply")
    public List<CounterIdAutoTranscribeService.Change> applyAutofill(HttpServletRequest http, @PathVariable UUID sessionId,
                                                                    @RequestBody AutofillApplyBody body) {
        if (body == null || body.slipId() == null || body.customerId() == null) throw new IllegalArgumentException("伝票とお客様を指定してください");
        return autoTranscribe.apply(sessionId, body.slipId(), body.customerId(), body.expected(), body.expectedDocument(), actors.requireActor(http));
    }

    /** 「今の登録のまま」の要求 */
    public record AutofillKeepBody(Long slipId, Long customerId) {}

    /** 護欄で止めた一行で操作員が「今の登録のまま」を選んだ。主档は変えず、この受付では二度と出さない（D 草稿 v2）。 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/autofill/keep")
    public ResponseEntity<Void> keepAutofill(HttpServletRequest http, @PathVariable UUID sessionId, @RequestBody AutofillKeepBody body) {
        if (body == null || body.slipId() == null || body.customerId() == null) throw new IllegalArgumentException("伝票とお客様を指定してください");
        autoTranscribe.keep(sessionId, body.slipId(), body.customerId(), actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    /**
     * 証件で一意に確かめたお客様の氏名・住所・生年月日を、証件の内容へ自動で揃える（大王 2026-09-27・裁定表 #352）。
     * 判断と書き込みは {@link CounterIdAutoTranscribeService} だけが持つ。
     *
     * <p>⚠️ 失敗しても投げない —— 伝票・署名・写しは済んでいる。揃わなかっただけで取引は成立している。</p>
     */
    /** 読めなければ「持っていた」側へ倒す（以前のお客様を補う道を開けない） */
    private boolean hadIdDocumentBefore(UUID sessionId, Long slipId, StepFailures failures) {
        if (slipId == null) return true;
        try {
            return autoTranscribe.slipCustomerHadIdDocument(slipId);
        } catch (RuntimeException e) {
            failures.mark();
            log.warn("counter: id document probe failed session={} slip_id={} reason={}",
                    sessionId, slipId, e.getClass().getSimpleName());
            return true;
        }
    }

    private CounterIdAutoTranscribeService.Result autoTranscribe(HttpServletRequest http, UUID sessionId, Long slipId,
                                                                boolean hadIdDocumentBefore, StepFailures failures) {
        if (slipId == null) return CounterIdAutoTranscribeService.Result.none();
        try {
            var result = autoTranscribe.transcribeWithGuard(sessionId, slipId, actors.requireActor(http), hadIdDocumentBefore);
            return result == null ? CounterIdAutoTranscribeService.Result.none() : result;
        } catch (RuntimeException e) {
            failures.mark();
            log.warn("counter: auto transcribe failed session={} slip_id={} reason={}",
                    sessionId, slipId, e.getClass().getSimpleName());
            return CounterIdAutoTranscribeService.Result.none();
        }
    }

    /**
     * 客が iPad で読ませた証件を、この取引のお客様の写しへ移す（便6）。
     *
     * <h2>なぜ伝票が決まった瞬間なのか</h2>
     *
     * <p>受付を始めた時点では顧客が居ないことがある（初めての客・車で来なかった客）。
     * だから写しは<b>顧客未定の預かり</b>へ入れてある（V77）。
     * 伝票が決まった瞬間が、この接客で「誰と取引したか」がもう動かなくなる時点。</p>
     *
     * <h2>🔴 失敗しても伝票の紐付けは壊さない</h2>
     *
     * <p>写しが移らなくても<b>取引は成立している</b>。ここで例外を投げると、
     * 署名と伝票の紐付けまで巻き戻り、三連票の「ごサイン」枠が空で刷られる ——
     * 移せなかった写しは<b>預かり一覧に残る</b>ので、人が後から紐付けられる。
     * だから例外は握る。</p>
     *
     * <h2>🔴 ただし握った結果は必ず画面へ返す（2026-09-18）</h2>
     *
     * <p>以前はここで WARN を 1 行残すだけだった。本番で<b>4 回の受付が 4 回とも
     * 失敗していた</b>（目的地の CHECK に 'COUNTER' が無かった。V106 で修正）のに、
     * 操作員の画面には何の異常も出ず、サーバのログを読むまで誰も気付けなかった。
     * <b>握るのと黙るのは別の判断</b> —— 握るのは正しく、黙るのは嘘だった。</p>
     */
    /** 引き渡しの結果と、渡した先の写しの id（渡せなかったら null）。{@code threw} は例外で落ちたか（NO_CUSTOMER は false） */
    private record Handover(AttachSlipResult result, Long documentId, boolean threw) {}

    private Handover handOverIdDocument(UUID sessionId, Long contactId) {
        return sessions.idDocumentHandover(sessionId).map(h -> {
            /* 🔴 預かりは在るのに<b>顧客が付いていない</b>受付（2026-09-19 に本番で 27 件）。
               ここを黙って `nothingToDo` に倒すと、操作員は写しが宙に浮いたことを永久に知れない
               —— 預かり一覧に積み上がるだけで、法定の本人確認の控えが顧客に付かない。 */
            if (h.customerId() == null) {
                log.warn("counter: id document intake={} has no customer on session={}", h.intakeId(), sessionId);
                return new Handover(AttachSlipResult.failed("NO_CUSTOMER"), null, false);
            }
            try {
                // iPad は誰でもないので、責任者はこの受付を送った操作員
                Long resolvedContactId = sessions.resolveHandoverContact(sessionId, contactId);
                long documentId = intake.attach(h.customerId(), resolvedContactId, h.intakeId(),
                        new CurrentActor(h.operatorId(), null, h.operatorName(), null, Set.of()));
                return new Handover(AttachSlipResult.ok(), documentId > 0 ? documentId : null, false);
            } catch (RuntimeException e) {
                // 別のお客様へ既に紐付いていた（409）等。<b>預かりは消えない</b>ので人が直せる
                log.warn("counter: could not hand over the id document intake={} customer={} reason={}",
                        h.intakeId(), h.customerId(), e.getClass().getSimpleName());
                // ⚠️ 理由はクラス名まで。例外本文には顧客名・住所が混ざり得る（画面へ出す値）
                return new Handover(AttachSlipResult.failed(e.getClass().getSimpleName()), null, true);
            }
        }).orElseGet(() -> new Handover(AttachSlipResult.nothingToDo(), null, false));
    }

    /**
     * 🔴 正常な便は本人確認を自動で済ませる（大王 2026-09-27 12:5x 問答卡・草稿 L）。判断と書き込みは
     * {@link CounterIdAutoTranscribeService#confirmIdentity} だけが持つ。印が付かなかった便は小札が「要確認」のまま残り、
     * 操作員が押して確かめる。
     *
     * <p>⚠️ 失敗しても投げない —— 伝票・署名・写しは済んでいる。自動で済まなかっただけで、人が後から確かめられる。</p>
     */
    private void autoConfirmIdentity(HttpServletRequest http, UUID sessionId, Long slipId, Long documentId, StepFailures failures) {
        if (slipId == null || documentId == null) return;
        try {
            CurrentActor actor = actors.requireActor(http);
            // 個人・証件で一意に認めた客が先。法人の司機（PC が会社を選んだ便）はその司機の写しだけ（Q-20261009-05 G1）
            if (!autoTranscribe.confirmIdentity(sessionId, slipId, documentId, actor))
                autoTranscribe.confirmDriverIdentity(sessionId, slipId, documentId, actor);
        } catch (RuntimeException e) {
            failures.mark();
            log.warn("counter: auto identity confirmation failed session={} slip_id={} reason={}",
                    sessionId, slipId, e.getClass().getSimpleName());
        }
    }

    /**
     * 客が iPad で答えた電話・職業を伝票の顧客の主档へ（大王 2026-09-27 Q-20260927-12・BOARD #95）。
     * 判断と書き込みは {@link CounterIdAutoTranscribeService#fillDeclaredContact} だけが持つ。
     *
     * <p>🔴 以前は前端の「受け取る」と顧客の作成の順序頼みで、新客の初回に抜けることがあった
     * （同日 2 回目の iPad に電話・職業が出なかった）。伝票と受付が結び付くここは必ず通る。</p>
     *
     * <p>⚠️ 失敗しても投げない —— 伝票・署名は済んでいる。前端の書き戻しと次回の受付で後から埋まる。</p>
     */
    private void fillDeclaredContact(HttpServletRequest http, UUID sessionId, Long slipId, StepFailures failures) {
        if (slipId == null) return;
        try {
            autoTranscribe.fillDeclaredContact(sessionId, slipId, actors.requireActor(http));
        } catch (RuntimeException e) {
            failures.mark();
            log.warn("counter: declared contact fill failed session={} slip_id={} reason={}",
                    sessionId, slipId, e.getClass().getSimpleName());
        }
    }

    /**
     * 台帳をこの受付の内容で書き直す（便6 段6）。
     *
     * <h2>🔴 なぜ伝票の保存点では足りないのか</h2>
     *
     * <p>{@code SlipService} の保存点でも台帳は書かれるが、<b>その瞬間
     * {@code counter_sessions.slip_id} はまだ NULL</b> —— 前端は「伝票を保存して id を貰う」→
     * 「{@code attach-slip} を撃つ」の順で動くので、保存点から受付を引くと<b>必ず</b>空を引く
     * （2026-09-18 にコードで確認。{@code SlipForm.tsx} の save → {@code attachCounterSlip}）。
     * だから結び付いた<b>直後のここで</b>もう一度書く。{@code upsertFor} は
     * {@code ON CONFLICT (slip_id)} の upsert なので、2 度目は差し替えになる。</p>
     *
     * <p>これを抜くと、客が iPad で申告した職業・年齢と「確認の方法」が
     * <b>例外もテスト失敗も出さずに</b>永久に NULL のままになる
     * （{@code last-hop-never-connected} と同じ形）。</p>
     *
     * <h2>⚠️ {@code handOverIdDocument} の後で呼ぶこと</h2>
     *
     * <p>写しが顧客へ移って初めて {@code customer_id_documents} が読めるようになり、
     * 書類種別・有効期限・（生年月日からの）年齢が台帳に載る。先に呼ぶと 1 便ぶん古い。</p>
     *
     * <p>⚠️ 失敗しても投げない。伝票も署名の紐付けも既に済んでおり、
     * 台帳は {@code backfillMissing()} と再保存で後から拾える。</p>
     */
    private boolean refreshLegalLedger(Long slipId) {
        if (slipId == null) return true;
        try {
            legalLedger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "カウンター受付");
            return true;
        } catch (RuntimeException e) {
            // 本文は書かない（客の資料が混ざり得る）。伝票の番号と「型@位置」の鎖で後から追える
            log.warn("counter: could not refresh the legal ledger slip_id={} where={}",
                    slipId, com.scrapmetalrecycling.util.ThrowableWhere.of(e));
            return false;
        }
    }

    /** 客が書いた署名（受付条での確認・印刷の材料）。無ければ 404。 */
    @GetMapping("/sessions/{sessionId}/signature")
    public ResponseEntity<SignatureResponse> signature(@PathVariable UUID sessionId) {
        CounterSignatureService.SignatureMeta meta = signatures.findMeta(sessionId)
                .orElseThrow(() -> new ResourceNotFoundException("この受付の署名はまだありません"));
        String png = signatures.findPng(sessionId)
                .map(b -> java.util.Base64.getEncoder().encodeToString(b))
                .orElse(null);
        return ResponseEntity.ok(new SignatureResponse(meta, png));
    }

    /** 明細の確認（V134）。無ければ 204 ＝「お客様確認：未」。確認の有無で印刷は止めない */
    @GetMapping("/sessions/{sessionId}/detail-confirmation")
    public ResponseEntity<com.scrapmetalrecycling.service.CounterDetailConfirmations.View> detailConfirmation(
            @PathVariable UUID sessionId) {
        return sessions.detailConfirmationView(sessionId).map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.noContent().build());
    }

    /** 販売の確認署名の画像（PC の「署名を見る」）。無ければ 404 */
    @GetMapping(value = "/sessions/{sessionId}/detail-confirmation/signature", produces = "image/png")
    public ResponseEntity<byte[]> detailConfirmationSignature(@PathVariable UUID sessionId) {
        byte[] png = sessions.detailConfirmationSignature(sessionId)
                .orElseThrow(() -> new ResourceNotFoundException("確認の署名はありません"));
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(png);
    }

    /**
     * 「iPad を閉じる」（V134）。確認済みで iPad に出ている明細を、PC の係員が閉じる。
     * 印刷・出納帳へ記入では閉じないので、これが唯一の口（日終いの自動閉鎖を除く）。二度押しは 204 のまま。
     */
    @PostMapping("/sessions/{sessionId}/close-ipad")
    public ResponseEntity<Void> closeIpad(HttpServletRequest http, @PathVariable UUID sessionId,
                                          @RequestParam(name = "printed", defaultValue = "false") boolean printed) {
        // printed=true は「印刷成功」に伴う閉じ（後から「再表示」できる）。係員が自分で閉じたものは再表示しない
        sessions.closeIpadFromPc(sessionId, actors.requireActor(http), printed);
        return ResponseEntity.noContent().build();
    }

    /**
     * PC が印刷を出した（裁定 253〔仮番〕・大王 2026-11-10）。確認済みで iPad に出ている明細は 30 秒後に自動で閉じる。
     * 確認が無い受付には何もしない（204 のまま）。印刷は止めない —— 前端は失敗しても黙って進む。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/print-sent")
    public ResponseEntity<Void> printSent(HttpServletRequest http, @PathVariable UUID sessionId) {
        sessions.markPrintSent(sessionId, actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    /**
     * 明細の撤回（大王 2026-11-25「D 确认前随时撤回」）。客が iPad で確定を押す前なら、送った明細を iPad から下ろす。
     * 直して送り直すまで確認・印刷・出納帳記入は止まる。{@code printed=true} なら PC が「前の紙は破棄」を出す。
     * 確認済み・未送信は 409。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/withdraw-details")
    public ResponseEntity<CounterSessionService.WithdrawResult> withdrawDetails(HttpServletRequest http, @PathVariable UUID sessionId) {
        return ResponseEntity.ok(sessions.withdrawDetails(sessionId, actors.requireActor(http)));
    }

    /**
     * 取引履歴から刷った（裁定 253〔仮番〕）。伝票に結び付いた受付の確認済み明細を 30 秒後に閉じる。
     * 確認が無ければ何もしない（204）。印刷は止めない —— 前端は失敗しても黙って進む。
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/slips/{slipId}/print-sent")
    public ResponseEntity<Void> slipPrintSent(HttpServletRequest http, @PathVariable Long slipId) {
        sessions.markPrintSentForSlip(slipId, actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    /** 「再表示」（裁定 253〔仮番〕）。印刷に伴って閉じた明細を iPad へもう一度出す（30 秒で閉じる）。出せないときは 409 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/sessions/{sessionId}/reshow-ipad")
    public ResponseEntity<Void> reshowIpad(HttpServletRequest http, @PathVariable UUID sessionId) {
        sessions.reshowIpad(sessionId, actors.requireActor(http));
        return ResponseEntity.noContent().build();
    }

    /** 伝票を消した（新規・リセット）とき、受け取ったが結び付いていない受付をタブから放す（記録は残す） */
    @PostMapping("/sessions/{sessionId}/release-tab")
    public ResponseEntity<Void> releaseFromTab(@PathVariable UUID sessionId) {
        sessions.releaseFromTab(sessionId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/sessions/{sessionId}/collect")
    public ResponseEntity<CounterSessionService.SessionRow> collect(@PathVariable UUID sessionId) {
        return ResponseEntity.ok(sessions.collect(sessionId));
    }

    // ================================================================
    // 端末の登録簿（ADMIN）
    // ================================================================

    public record IssueDeviceBody(String deviceName, String kind) {}

    /**
     * 端末一覧 + この機能が使える状態か。
     *
     * <p>{@code pepperConfigured=false} のときは画面が「まだ使えません」と<b>言う</b>——
     * 黙って発行だけ失敗させると、押した人には原因が分からない
     * （`degrade-silently-is-a-lie-on-screen` の教訓）。</p>
     */
    public record DeviceListResponse(List<CounterDeviceService.DeviceRow> devices,
                                     boolean pepperConfigured,
                                     Timings timings) {}

    /**
     * いま効いている秒数（2026-09-18 追加）。
     *
     * <p>🔴 <b>なぜ要るか。</b> この 4 つは環境変数でしか動かせないのに、
     * <b>いま何秒なのかが画面のどこにも出ていなかった</b>。3 台の iPad が現に動いている状態で
     * 現場が「なぜ離線と出る」「なぜ客が書き終える前に切れる」と聞いたとき、
     * サーバの `.env` を読める人にしか答えられない。
     * 画面が黙っているのは、画面が嘘をついているのと同じ
     * （`degrade-silently-is-a-lie-on-screen` —— 上の {@code pepperConfigured} と同じ理由）。</p>
     *
     * <p>⚠️ <b>覗き窓であって書き換え口ではない。</b> 正本は application.properties の
     * {@code app.counter.*}。画面から変えられるようにするには設定表（＋移行）が要る ——
     * まず「見える」だけを入れる。</p>
     *
     * <p>⚠️ <b>長ポーリングは「設定値」ではなく「実際に効く上限」を出す。</b>
     * 心跳は poll に相乗りしているので、待っている間 {@code last_seen_at} は進まない ——
     * だから {@code app.counter.long-poll-ms} をいくら大きくしても
     * {@link CounterSessionService#maxLongPollMillis()}（離線判定 − 安全代）で頭を押さえられる。
     * 設定値のほうを画面に出すと、<b>効いていない数字</b>を見せることになる。</p>
     *
     * @param sessionExpiresMinutes 受付 1 件が無効になるまでの分。客が書き終える前に切れたらここ
     * @param offlineAfterSeconds   端末が何秒音沙汰無しなら「離線」と見なすか
     * @param longPollCapMillis     長ポーリングで実際に待てる上限（離線判定から導かれる）
     */
    public record Timings(int sessionExpiresMinutes,
                          int offlineAfterSeconds,
                          long longPollCapMillis) {}

    /** 受付の無操作タイムアウトを変える（1〜60 分・大王 2026-09-26「后台可调节」）。 */
    public record IdleMinutesRequest(Integer minutes) {}

    /** 変えた後の値。画面はこれで「いま効いている」を描き直す */
    public record IdleMinutesResponse(int minutes) {}

    /**
     * 受付の無操作タイムアウト（分）を変える。値の正本は {@code company_settings.counter_idle_minutes}（V121）。
     * 変えた値は<b>次に客が操作した時</b>から効く（いま開いている受付の期限は書き換えない）。
     */
    @RequireRole("ADMIN")
    @PutMapping("/idle-minutes")
    public ResponseEntity<IdleMinutesResponse> updateIdleMinutes(@RequestBody IdleMinutesRequest body) {
        return ResponseEntity.ok(new IdleMinutesResponse(sessions.updateIdleMinutes(body == null ? null : body.minutes())));
    }

    @RequireRole("ADMIN")
    @GetMapping("/devices")
    public ResponseEntity<DeviceListResponse> listDevices() {
        return ResponseEntity.ok(new DeviceListResponse(
                devices.list(),
                hasher.isConfigured(),
                new Timings(sessions.expiresMinutes(), sessions.offlineAfterSeconds(),
                        sessions.maxLongPollMillis())));
    }

    /**
     * 端末を登録して資格コードを 1 本発行する。
     *
     * <p>🔴 <b>{@code plainCode} はこの応答にしか存在しない。</b> DB には照合用の値しか
     * 残らないので、後から「あの端末のコードは何だったか」には答えられない。
     * 画面はこれを QR にして端末へ読ませ、閉じたら二度と出さない。</p>
     */
    public record IssuedResponse(CounterDeviceService.DeviceRow device, String plainCode) {}

    @RequireRole("ADMIN")
    @PostMapping("/devices")
    public ResponseEntity<IssuedResponse> issueDevice(HttpServletRequest http,
                                                      @RequestBody IssueDeviceBody body) {
        CurrentActor actor = actors.requireAdmin(http);
        CounterDeviceService.IssuedDevice issued =
                devices.issue(body.deviceName(), body.kind(), actor.loginCode());
        return ResponseEntity.ok(new IssuedResponse(issued.device(), issued.plainCode()));
    }

    /** 1 台だけ無効化する（裁定 63-4: 予備機も長期資格を持つので丸ごとではなく 1 台ずつ）。 */
    @RequireRole("ADMIN")
    @PostMapping("/devices/{deviceId}/revoke")
    public ResponseEntity<Void> revokeDevice(HttpServletRequest http, @PathVariable UUID deviceId) {
        CurrentActor actor = actors.requireAdmin(http);
        devices.revoke(deviceId, actor.loginCode());
        return ResponseEntity.noContent().build();
    }

    /**
     * その iPad を<b>いま</b>新しい版へ読み込み直させる（大王 2026-10-27「营业中不换版」の手動の出口）。
     * 客が居れば iPad はその接客が終わってから読み込み直す。読み込み直した後は誰かが一度画面に触れるまで音が出ない。
     */
    @RequireRole("ADMIN")
    @PostMapping("/devices/{deviceId}/reload")
    public ResponseEntity<Void> reloadDevice(HttpServletRequest http, @PathVariable UUID deviceId) {
        actors.requireAdmin(http);
        devices.requestReload(deviceId, java.time.Instant.now());
        return ResponseEntity.noContent().build();
    }

    /** その端末をいま何が押さえているか（BOARD #41）。顧客名は出さない（裁定 B-5）。 */
    @RequireRole("ADMIN")
    @GetMapping("/devices/{deviceId}/occupancy")
    public ResponseEntity<CounterSessionService.DeviceOccupancy> deviceOccupancy(@PathVariable UUID deviceId) {
        return ResponseEntity.ok(sessions.occupancyOf(deviceId));
    }

    public record ForceReleaseResponse(int released) {}

    /**
     * 🔴 強制解放（BOARD #41）。その端末の終わっていない受付を全部片付ける。取り消せない操作 ——
     * 画面が二度確かめてから呼ぶ。同意して送信した申告は残る（既存の取消と同じ）。
     */
    @RequireRole("ADMIN")
    @PostMapping("/devices/{deviceId}/force-release")
    public ResponseEntity<ForceReleaseResponse> forceRelease(HttpServletRequest http, @PathVariable UUID deviceId) {
        CurrentActor actor = actors.requireAdmin(http);
        return ResponseEntity.ok(new ForceReleaseResponse(sessions.forceRelease(deviceId, actor.loginCode())));
    }

    public record DeleteDeviceResponse(CounterDeviceService.DeleteOutcome outcome) {}

    /**
     * 使えなくなった端末を一覧から消す（V115）。まだ使える端末は 409（先に無効化させる）。
     * 受付・署名に使われた端末は行を残して隠す —— 結果は {@code outcome} で返す。
     */
    @RequireRole("ADMIN")
    @DeleteMapping("/devices/{deviceId}")
    public ResponseEntity<DeleteDeviceResponse> deleteDevice(HttpServletRequest http,
                                                             @PathVariable UUID deviceId) {
        CurrentActor actor = actors.requireAdmin(http);
        return ResponseEntity.ok(new DeleteDeviceResponse(devices.delete(deviceId, actor.loginCode())));
    }
}
