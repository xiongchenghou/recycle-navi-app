package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.EmergencyLockService;
import com.scrapmetalrecycling.service.LookupDeviceService;
import com.scrapmetalrecycling.service.OperatorSessionService;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.LookupDeviceService.LookupPrincipal;
import com.scrapmetalrecycling.util.JwtUtil;
import io.jsonwebtoken.Claims;
import lombok.extern.slf4j.Slf4j;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

@Slf4j
@Component
public class JwtAuthFilter implements HandlerInterceptor {

    /** 認証が切られている（{@code app.auth.enabled=false}）印。サーバー内だけの属性で、要求から偽れない。 */
    static final String AUTH_DISABLED_ATTR = "authDisabled";

    /** 完全一致のみ。前方一致は使わない（新規エンドポイントが意図せず公開されるのを防ぐ） */
    private static final Set<String> PUBLIC_PATHS = Set.of(
            "/auth/login",
            "/auth/branding",
            // ログイン画面の相場板(大王承認 2026-08-14 案B)。金額と日付のみの読取専用 —
            // 廃品置場の建値は競合他社も自社サイトで公開している業界慣行の範囲
            "/auth/market-board",
            // お客様に見せる「相場のうごき」頁（大王 2026-11-19 問答卡「不用登录的链接页」）。読取専用・引数なし。
            // 出すのは相場の円/kg と、官网で公開済みの品目のいまの買取価格だけ（MetalTrendController）
            "/public/metal-trend",
            // 「デモ環境」の札を出すかだけ（演示套件・DemoController）。読取専用・引数なし・本番は常に false
            "/public/demo-status",
            // 受付 iPad が 6 桁を打つ旧来の口（BOARD #66）。コード自体が認証材料で、
            // 端点が回数制限つきで照合する。入れたあとは X-Counter-Key の通路（COUNTER_AGENT_PATHS）
            "/counter-agent/join",
            // 固定端末の登録（V166・大王 2026-10-19）。enter は登録の鍵（256 bit）で、code / enroll は
            // 10 分・1 回きりの 6 桁かテストの回のコードで入る。どれも端点が自分で照合する（code / enroll は回数制限つき）
            "/counter-agent/enter",
            "/counter-agent/code",
            "/counter-agent/enroll",
            // 店舗アプリの登録（V212〔仮番〕・大王 2026-11-11）。10 分・1 回きりの 6 桁で入る。端点が自分で照合する（回数制限つき）
            "/store-agent/enroll",
            // 緊急ロックの紙の回復コード（V219〔仮番〕・大王 2026-11-20）。特別アカウントがパスワードを忘れたとき、
            // ロック中でもログインせずに付け直す口。端点がコードを照合する（回数制限つき・外れの理由は言わない）
            "/emergency-lock/recover"
            // /auth/operators は氏名一覧の公開をやめるため 2026-07 に非公開化（要JWT）
    );

    /** VBA(Excel)連携専用: X-Vba-Key ヘッダーが必須。完全一致 */
    private static final Set<String> VBA_PATHS = Set.of(
            "/slips/vba-sync",
            "/slips/vba-sync-batch",
            "/slips/vba-pull",
            "/slips/vba-today-count",
            "/slips/vba-max-slip-no",
            "/slips/reserve-slip-no",
            "/slips/vba-slip-numbers",
            "/stats/vba-shiire-matrix",
            "/inventory/outbound/vba-sync",
            "/inventory/outbound/vba-pull",
            "/customers/vba-pull"
    );

    /**
     * VBA連携でパスパラメータを持つエンドポイント（前方一致）。
     *
     * <ul>
     *   <li>{@code /slips/vba-ledger-confirm/{slipNo}} — Excel の「記録する」から呼ばれる</li>
     *   <li>{@code /slips/by-no/{slipNo}} — <b>2026-07-31 追加</b>。
     *       {@code modManualSync.ManualPushToWeb} は push 後の検証として
     *       X-Vba-Key だけを付けてこのパスを GET するが、
     *       PUBLIC にも VBA にも載っていなかったため<b>常に 401</b> になり、
     *       実際には同期が成功していても手動ツールが毎回「送信失敗」と報告していた。
     *       読み取り専用かつ VBA は検証済みキーを既に持っているので許可する。
     *       VBA/Excel は凍結（オーナー決定）なので .bas 側は直せない — Web 側で受ける。</li>
     * </ul>
     *
     * <p>前方一致なので {@code /slips/by-no/} 配下は全て VBA キー経路になる。
     * 現状この配下は {@code GET /slips/by-no/{slipNo}}（読み取り専用）のみ。
     * 書き込み系を後からこの配下にぶら下げないこと。</p>
     */
    private static final Set<String> VBA_PATH_PREFIXES = Set.of(
            "/slips/vba-ledger-confirm/",
            "/slips/by-no/"
    );

    /**
     * スキャナ常駐エージェント専用（V74）: {@code X-Scanner-Key} ヘッダーが必須。<b>完全一致</b>。
     *
     * <p><b>VBA チャネル（X-Vba-Key）と鍵を分ける。</b> 9/1 の切源手順は
     * {@code VBA_API_KEY} を空にして Excel 入口を閉じるので、そこへ相乗りすると
     * <b>同じ日にスキャナ連携も死ぬ</b>。別の環境変数（{@code SCANNER_AGENT_KEY}）で守る。</p>
     */
    private static final Set<String> SCANNER_AGENT_PATHS = Set.of(
            "/scanner-agent/poll"
    );

    /**
     * スキャナエージェントの作業端点（前方一致）。job id を持つのでここだけ前方一致にする。
     *
     * <p>配下は {@code progress} / {@code result} / {@code print-result} / {@code fail} の 4 本。</p>
     *
     * <p>⚠️ <b>この配下にブラウザ向けの端点をぶら下げないこと。</b> 前方一致なので、
     * 後から {@code /scanner-agent/jobs/} の下に画面用の端点を足すと、それは
     * <b>JWT ではなく共有鍵だけで通る</b>ようになる（＝ロール検査も素通りする）。
     * 画面向けは {@code /scanner-agent/status} のようにこの接頭辞の外へ置く。</p>
     */
    private static final Set<String> SCANNER_AGENT_PATH_PREFIXES = Set.of(
            "/scanner-agent/jobs/"
    );
    private static final String SLIP_PRINT_AGENT_PREFIX = "/scanner-agent/jobs/slip-print/";
    private static final Set<String> SLIP_PRINT_AGENT_ACTIONS = Set.of("pdf", "validity", "print-result");

    /**
     * 来場カメラの常駐エージェント専用（V80）: {@code X-Yard-Key} ヘッダーが必須。<b>完全一致だけ</b>。
     *
     * <p><b>前方一致を 1 つも持たないのは意図的。</b> スキャナ側は job id のために
     * {@code /scanner-agent/jobs/} を前方一致にしていて、その Javadoc 自身が
     * 「配下に画面用の端点を足すと共有鍵だけで通る」と警告している。こちらは
     * <b>id を URL に持たない設計</b>（すべて POST + ボディ）なので、その穴を最初から作らない。
     * 端点を足すときは、この集合に<b>フルパスを 1 行ずつ</b>書くこと。</p>
     *
     * <p><b>鍵は VBA とも スキャナ とも分ける</b>（{@code YARD_AGENT_KEY}）。
     * 9/1 の切源手順は {@code VBA_API_KEY} を空にするので相乗りすると同じ日に死ぬし、
     * スキャナ鍵に相乗りすると<b>事務所の複合機を止めた日にカメラも止まる</b>。
     * 逆も同じ —— カメラの鍵が漏れてもスキャナは巻き込まれない。</p>
     *
     * <p>ブラウザ向けの {@code /yard/**} はこの集合に入れない（あちらは JWT + ロール）。</p>
     */
    private static final Set<String> YARD_AGENT_PATHS = Set.of(
            "/yard-agent/heartbeat",
            "/yard-agent/events",
            "/yard-agent/waiting"
    );

    /**
     * 秤の常駐エージェント（樹莓派・2026-10-24）専用: {@code X-Scale-Key} ヘッダーが必須。<b>完全一致だけ</b>。
     *
     * <p>鍵は {@code SCALE_AGENT_KEY}。<b>他のどの鍵とも分ける</b>（スキャナ・来場カメラを止めた日に秤まで止めない）。
     * 未設定なら通路ごと 403（fail-closed）。前方一致を持たないのは {@link #YARD_AGENT_PATHS} と同じ理由。
     * 画面向けの {@code /scale/**} はここに入れない（あちらは JWT + ロール）。</p>
     */
    private static final Set<String> SCALE_AGENT_PATHS = Set.of(
            "/scale-agent/reading",
            "/scale-agent/commands",
            "/scale-agent/command-result",
            "/scale-agent/history-batch",
            "/scale-agent/port-status"
    );

    /**
     * 監視カメラの常駐代理（camera-agent・事務所 Windows・大王 2026-11-11 問答卡）専用: {@code X-Camera-Key} が必須。<b>完全一致だけ</b>。
     *
     * <p>鍵は {@code CAMERA_AGENT_KEY}。<b>他のどの鍵とも分ける</b>（閲覧トークンの {@code CAMERA_VIEW_KEY}・来場カメラの {@code X-Yard-Key} とも別）。
     * 未設定なら通路ごと 403（fail-closed）。画面向けの {@code /camera/**} はここに入れない（あちらは JWT + ロール）。</p>
     */
    private static final Set<String> CAMERA_AGENT_PATHS = Set.of(
            "/camera-agent/commands",
            "/camera-agent/command-result",
            "/camera-agent/command-image",
            "/camera-agent/look-frame",
            "/camera-agent/look-end"
    );

    /**
     * 会社しらべ（独立フロント kaisha.recycle-navi.co.jp）の端末通路（V98）。<b>完全一致だけ</b>。
     *
     * <p>JWT ではなく<b>端末の令牌</b>（Cookie {@code lookup_device} / 頭 {@code X-Lookup-Device}）で通す。
     * {@code /company-lookup/activate} だけは資格なしで通し、端点自身が登録コードを照合する。</p>
     *
     * <p><b>2 本の車道は互いに開けない。</b> JWT を持っていてもこの通路は開かず（業務員は {@code /nta}）、
     * 端末の令牌で {@code /nta/*} は開かない。国税庁の App ID は 1 つなので、
     * どちらから来たかを {@code NtaLookupService} の車道（{@code Lane}）で分けて数える。</p>
     *
     * <p>前方一致を 1 つも持たないのは {@link #YARD_AGENT_PATHS} と同じ理由。端点を足すときは
     * <b>フルパスを 1 行ずつ</b>ここへ。</p>
     */
    private static final Set<String> COMPANY_LOOKUP_PATHS = Set.of(
            "/company-lookup/activate",
            "/company-lookup/session",
            "/company-lookup/corporations",
            "/company-lookup/registrations"
    );
    private static final String COMPANY_LOOKUP_ACTIVATE = "/company-lookup/activate";

    /**
     * 店舗アプリ（店舗端の統一代理・V212〔仮番〕・大王 2026-11-11）専用: {@code X-Store-Agent-Key} ヘッダーが必須。<b>完全一致だけ</b>。
     *
     * <p>資格は端末ごとの行（固定端末の登録・用途 STORE）なので、ここは「名乗ったか」までしか見ない。
     * どの端末かは {@code StoreAgentController} が DB で照合する（受付 iPad の {@code X-Counter-Key} と同じ作り）。
     * 今の 4 代理の共有鍵とは<b>別の通路</b> —— 片方を止めた日にもう片方を道連れにしない。</p>
     */
    private static final Set<String> STORE_AGENT_PATHS = Set.of(
            "/store-agent/config",
            "/store-agent/heartbeat"
    );

    /**
     * カウンター受付端末（iPad）専用（V93）: {@code X-Counter-Key} ヘッダーが必須。<b>完全一致だけ</b>。
     *
     * <p>🔴 <b>他の 2 通路と 1 点だけ作りが違う。</b> スキャナとカメラは env の共有鍵 1 本を
     * ここで照合して終わりだが、カウンターは<b>1 台ずつ無効化できる</b>必要があるので
     * （裁定 63-4 / 67-1）、資格は {@code counter_devices} の行として持つ。
     * <b>ここは「ヘッダーが在るか」までしか見ない</b> —— どの端末かの照合は
     * {@code CounterAgentController.requireDevice} が DB を引いてやる
     * （フィルタで毎回 DB を引くのは、この層の仕事ではない）。</p>
     *
     * <p>だから<b>この通路の fail-closed は env ではなく「登録された端末が 1 台も無ければ
     * 誰も照合を通らない」で成立する</b>。加えて pepper 未設定なら端末を 1 台も発行できない
     * （{@code CounterCodeHasher.requireConfigured}）ので、設定を忘れた環境で
     * 「誰でも入れる口」が開くことはない。</p>
     *
     * <p>ブラウザ向けの {@code /counter/**}（PC 側）はこの集合に入れない ——
     * あちらは JWT + ロール。<b>接頭辞を分けてあるのは、足し忘れ・足しすぎの両方を
     * 起こりにくくするため</b>（{@code /scanner-agent/jobs/} の前方一致が警告している穴）。</p>
     *
     * <p>⚠️ 端点を足すときは<b>フルパスを 1 行</b>足す。足し忘れると JWT を要求されて
     * iPad から届かない —— 静かに壊れるのではなく<b>その機能だけが動かない</b>ので気づける。</p>
     */
    private static final Set<String> COUNTER_AGENT_PATHS = Set.of(
            "/counter-agent/poll",
            // 顔で探す頁（大王 11-23: 操作員が PC で始め、iPad が自分でカメラを開く・大王 11-25）:
            // 出すべき探索を待つ・押した合図・顔を合わせている間の 1 枚。候補は返さない
            "/counter-agent/face-lookup-poll",
            "/counter-agent/face-lookup-signal",
            "/counter-agent/face-lookup-frame",
            // 収めた旧い道（V216 の隠形版）。古い画面のままの iPad 向けに口だけ残す: いつも false・受け取って捨てる
            "/counter-agent/face-enabled",
            "/counter-agent/face-probe",
            "/counter-agent/face-reference",
            "/counter-agent/face-report",
            // 平板の今の様子（PC のタブの角標・OCR iPad 流程改版 第②便）
            "/counter-agent/tablet-notice",
            // 口コミのお願いの大きい画面を出した（裁定 280〔仮番〕）
            "/counter-agent/review-shown",
            // 価格のお知らせ（SMS）の同意カード（裁定 306〔仮番〕第③便）: 5 秒出した・客のスイッチ・結果の読み直し
            "/counter-agent/price-notify",
            "/counter-agent/price-notify-shown",
            "/counter-agent/price-notify-state",
            // 模擬スキャン: テスト用受付コードの受付だけ（サーバーが test_mode を読んで判定・営業の回は 409）
            "/counter-agent/test-scan",
            "/counter-agent/session",
            "/counter-agent/confirm",
            "/counter-agent/reject",
            // OCR 平板 v3.2 T3b ③: 客の「証明書がない」（PC へ知らせるだけ）
            "/counter-agent/id-exit-request",
            // 法人の「会社名の確認」（2026-10-18）: 客の「はい、次へ／違います／自分で直す」
            "/counter-agent/company-check",
            "/counter-agent/step",
            // 便3: 段を動かさずに申告だけを控える（停筆 1 秒ごと）
            "/counter-agent/declared",
            "/counter-agent/signature",
            "/counter-agent/split-not-same",
            // V134: 販売の明細確認＋署名（買取は /confirm が同じ印を控える）
            "/counter-agent/detail-confirmation",
            "/counter-agent/id-document",
            "/counter-agent/handwriting-name",
            // 便4: 住所の選択肢。日本郵便の公開データだけを返し、顧客は引けない（裁定 B-12）
            "/counter-agent/postal/regions",
            "/counter-agent/postal/code",
            "/counter-agent/postal/cities",
            "/counter-agent/postal/towns",
            // BOARD #45: 車牌の「よく使う」。店全体の多い順だけ（客の id を受け取らない・裁定 B-5）
            "/counter-agent/plate-suggestions",
            // 画面を PC へ映す（大王 2026-10-16）。rrweb の束を 1 秒ごとに送る
            "/counter-agent/screen",
            // 録画の開関・容量の状態だけを返す（束も客も返さない）
            "/counter-agent/screen/config",
            // 使用統計（大王 2026-10-18）。頁・釦・欄の機械の語だけ（客の資料は受け口が捨てる）
            "/counter-agent/ux-events",
            // OCR の音声案内で切った句の名前だけ（大王 2026-10-19・客の資料は持たない）
            "/counter-agent/voice-cues",
            // 熟練モード: 頁の案内を聞き終えた印だけ（人は受付から取る・客の資料は受け取らない）
            "/counter-agent/voice-familiar/page-seen",
            // 客が右上の札で声を切る／戻す（大王 2026-11-24）。自分の受付だけ・向きだけ（人は受付から取る）
            "/counter-agent/voice-familiar/customer",
            // 5 万以上の特典（大王 2026-10-25）: 盆の品と、客が選んだものの写し戻し（自分の受付だけ）
            "/counter-agent/perks",
            "/counter-agent/perk-choice",
            // 明細待ちスロット（大王 2026-10-28）: 自分の買取の受付で 1 回だけ抽く（来店記録も同じ応答・金額は返さない）
            "/counter-agent/perk-lottery/draw",
            "/counter-agent/perk-lottery/status",
            // BOARD #55/#61: 法人の会社頁から社名で国税庁を探す。生きた受付が要る・番号は返さない
            "/counter-agent/company-lookup",
            "/counter-agent/registration",
            "/counter-agent/registration/select",
            "/counter-agent/registration/confirm",
            "/counter-agent/registration/resolve-document"
    );

    private final AuthService authService;
    private final AuthTokenEpochService tokenEpochService;
    private final boolean authEnabled;
    private final String vbaApiKey;
    private final String scannerAgentKey;
    private final String yardAgentKey;
    /** 会社しらべの端末を特定する。null なら通路は閉じている（既存の 7 引数以下のコンストラクタ） */
    private final LookupDeviceService lookupDevices;

    /**
     * 外場端末（{@code /field-agent/*}）の完全一致の許可リストを JWT なしで通すか。
     * 🔴 <b>{@code app.field.enabled=true} のときだけ</b>（既定 false）。以前は常に通していたので、外場の端点が
     * 1 つも無い本番でも、この許可リストへの要求は JWT 検査を飛ばしていた。
     * コンストラクタ引数にしない（呼び出し 27 か所・多数のオーバーロードを触らないため）。テストは {@link #setFieldEnabled}。
     */
    @Value("${app.field.enabled:false}")
    private boolean fieldEnabled;

    /**
     * 秤の常駐エージェントの鍵（{@code app.auth.scale-agent-key}・既定は空＝通路を閉じる）。
     * {@link #fieldEnabled} と同じくコンストラクタ引数にしない（呼び出し・オーバーロードを触らない）。
     * 直接 new したテストでは空＝閉じたまま。テストは {@link #setScaleAgentKey}。
     */
    @Value("${app.auth.scale-agent-key:}")
    private String scaleAgentKey = "";

    /** 監視カメラの常駐代理の鍵（{@code app.auth.camera-agent-key}・既定は空＝通路を閉じる）。注入の仕方は {@link #scaleAgentKey} と同じ */
    @Value("${app.auth.camera-agent-key:}")
    private String cameraAgentKey = "";

    /**
     * 店舗アプリ（V211〔仮番〕・第 2 期）が動かすスキャナ代理を通すための照合。無ければ店舗アプリの鍵では通さない。
     * コンストラクタ引数にしない（{@link #scaleAgentKey} と同じ理由）。循環を避けて遅延で受ける。
     */
    private com.scrapmetalrecycling.service.StoreAgentService storeAgents;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setStoreAgents(@org.springframework.context.annotation.Lazy com.scrapmetalrecycling.service.StoreAgentService storeAgents) {
        this.storeAgents = storeAgents;
    }

    /** テスト用。コンテキストでは {@code app.auth.camera-agent-key} が注入される */
    void setCameraAgentKey(String cameraAgentKey) {
        this.cameraAgentKey = cameraAgentKey;
    }

    /** テスト用。コンテキストでは {@code app.auth.scale-agent-key} が注入される */
    void setScaleAgentKey(String scaleAgentKey) {
        this.scaleAgentKey = scaleAgentKey;
    }

    /** テスト用。コンテキストでは {@code app.field.enabled} が注入される */
    void setFieldEnabled(boolean fieldEnabled) {
        this.fieldEnabled = fieldEnabled;
    }

    /**
     * Excel(VBA) 連携の通路を開けておくか（{@code app.vba.channel-enabled}・<b>既定 false＝閉</b>）。
     *
     * <p>2026-10-23 大王の問答卡で閉じた。本番の実測では Excel からの最後の伝票同期が 2026-09-30
     * （No.53351）、最後の出納帳記入が 10-05、nginx の 10-13〜10-23 に VBA 端点への要求は 0 件。
     * Web が 09-26 から日常の主系統になり、Excel 緊急モードも #1057 で撤去済み ——
     * 開いたままだと、どこかの PC に残った Excel が鍵さえ持てば伝票を書き込める。</p>
     *
     * <p>閉じている間は {@link #VBA_PATHS}・{@link #VBA_PATH_PREFIXES} の全端点が<b>鍵の検査より前に 410</b>。
     * 403 ではなく 410 にするのは「鍵が違う」と「通路そのものを止めた」を区別するため。
     * 表・履歴の伝票・{@code vba_sync_logs} には触れない。再開は環境変数
     * {@code VBA_CHANNEL_ENABLED=true}＋再起動（鍵 {@code VBA_API_KEY} の検査はその後も従来どおり）。</p>
     *
     * <p>{@link #fieldEnabled} と同じく引数にしない。<b>直接 new したテストでは true（従来の振る舞い）</b>のまま、
     * Spring の文脈では {@code @Value} が既定 false で上書きする。テストは {@link #setVbaChannelEnabled}。</p>
     */
    @Value("${app.vba.channel-enabled:false}")
    private boolean vbaChannelEnabled = true;

    /** テスト用。コンテキストでは {@code app.vba.channel-enabled} が注入される */
    void setVbaChannelEnabled(boolean vbaChannelEnabled) {
        this.vbaChannelEnabled = vbaChannelEnabled;
    }

    /**
     * 緊急ロック（V219）。既存の構築子群（テストが直接呼ぶ）を増やさないよう setter で入れる。
     * 本番では Spring が必ず入れる（required）。テストで null のときは門を掛けない。
     */
    private EmergencyLockService emergencyLockService;

    @org.springframework.beans.factory.annotation.Autowired
    public void setEmergencyLockService(EmergencyLockService emergencyLockService) {
        this.emergencyLockService = emergencyLockService;
    }

    /**
     * 人ごとの世代（V222〔仮番〕・裁定 305）。緊急ロックと同じく setter で入れる。
     * 本番では Spring が必ず入れる。テストで null のときは人ごとの判定をしない。
     */
    private OperatorSessionService operatorSessionService;

    @org.springframework.beans.factory.annotation.Autowired
    public void setOperatorSessionService(OperatorSessionService operatorSessionService) {
        this.operatorSessionService = operatorSessionService;
    }

    @org.springframework.beans.factory.annotation.Autowired
    public JwtAuthFilter(AuthService authService,
                         AuthTokenEpochService tokenEpochService,
                         @Value("${app.auth.enabled:true}") boolean authEnabled,
                         @Value("${app.auth.vba-api-key:}") String vbaApiKey,
                         @Value("${app.sync-health.vba-enabled:true}") boolean vbaSignalMonitoringEnabled,
                         @Value("${app.auth.scanner-agent-key:}") String scannerAgentKey,
                         @Value("${app.auth.yard-agent-key:}") String yardAgentKey,
                         LookupDeviceService lookupDevices) {
        this.authService = authService;
        this.tokenEpochService = tokenEpochService;
        this.authEnabled = authEnabled;
        this.vbaApiKey = vbaApiKey;
        this.scannerAgentKey = scannerAgentKey;
        this.yardAgentKey = yardAgentKey;
        this.lookupDevices = lookupDevices;
    }

    /**
     * 既存の 7 引数コンストラクタ。<b>消さないこと</b> —— {@code JwtAuthFilterYardPathTest} や
     * 統合テストが直接呼んでいる。会社しらべの端末通路は閉じたもの（null）として委譲する。
     */
    public JwtAuthFilter(AuthService authService, AuthTokenEpochService tokenEpochService,
                         boolean authEnabled, String vbaApiKey, boolean vbaChannelEnabled,
                         String scannerAgentKey, String yardAgentKey) {
        this(authService, tokenEpochService, authEnabled, vbaApiKey, vbaChannelEnabled,
                scannerAgentKey, yardAgentKey, null);
    }

    /**
     * 既存の 6 引数コンストラクタ。<b>消さないこと</b> ——
     * {@code JwtAuthFilterScannerPathTest} などが直接呼んでいる。
     * 来場カメラの鍵は空（＝その経路は閉じている）として委譲する。
     */
    JwtAuthFilter(AuthService authService, AuthTokenEpochService tokenEpochService,
                  boolean authEnabled, String vbaApiKey, boolean vbaChannelEnabled,
                  String scannerAgentKey) {
        this(authService, tokenEpochService, authEnabled, vbaApiKey, vbaChannelEnabled,
                scannerAgentKey, "");
    }

    JwtAuthFilter(AuthService authService, AuthTokenEpochService tokenEpochService,
                  boolean authEnabled, String vbaApiKey) {
        this(authService, tokenEpochService, authEnabled, vbaApiKey, true, "");
    }

    JwtAuthFilter(AuthService authService, AuthTokenEpochService tokenEpochService,
                  boolean authEnabled, String vbaApiKey, boolean vbaChannelEnabled) {
        this(authService, tokenEpochService, authEnabled, vbaApiKey, vbaChannelEnabled, "");
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws Exception {
        String path = request.getRequestURI();
        String contextPath = request.getContextPath();
        if (contextPath != null && !contextPath.isEmpty() && path.startsWith(contextPath)) {
            path = path.substring(contextPath.length());
        }
        // Skip auth if disabled
        if (!authEnabled) {
            // 認証を切った開発環境では、鍵の通路の印（@AgentChannelOnly）も問わない。
            // 印が付かないまま RoleAuthInterceptor へ行くと、正しい経路・正しい鍵でも代理の端点が全部 403 になる
            request.setAttribute(AUTH_DISABLED_ATTR, Boolean.TRUE);
            return true;
        }

        // Allow CORS preflight
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }

        // リクエストボディ上限 20MB（base64画像エンドポイントの肥大化・DoS防止。
        // Nginx側 client_max_body_size と二重の防御線）
        long contentLength = request.getContentLengthLong();
        if (contentLength > 20L * 1024 * 1024) {
            response.setStatus(413);
            response.setContentType("application/json");
            response.getWriter().write("{\"error\":\"リクエストサイズが大きすぎます（上限20MB）\"}");
            return false;
        }

        // 緊急ロック（V219・大王 2026-11-20）: 受付 iPad・外場・照会端末の画面も止める。
        // 印刷・スキャナ・秤・カメラ・来場の常駐代理は資料を見せないので止めない（大王卡答）
        if (emergencyLockService != null && isLockdownDevicePath(path)) {
            Boolean locked = lockdownStateOrRespond(response);
            if (locked == null) return false;
            if (locked) {
                writeLockdown(response);
                return false;
            }
        }

        // Check public paths
        if (fieldEnabled && FieldDeviceFilter.PATHS.contains(path)) {
            // FIELD-specific interceptor proves credentials on this exact allowlist.
            // 🔴 外場が無効（既定）のときは通さない＝通常の JWT 検査へ落ちる（トークン無しは 401）
            return true;
        }

        if (PUBLIC_PATHS.contains(path)) {
            return true;
        }

        if (isCompanyLookupPath(path)) {
            // 登録そのものは資格なし（端点が登録コードを照合する）。それ以外は端末の令牌が要る
            if (COMPANY_LOOKUP_ACTIVATE.equals(path)) {
                return true;
            }
            Optional<LookupPrincipal> principal =
                    lookupDevices == null ? Optional.empty() : lookupDevices.authenticate(request);
            if (principal.isEmpty()) {
                response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                response.setContentType("application/json");
                response.setCharacterEncoding(StandardCharsets.UTF_8.name());
                response.getWriter().write("{\"error\":\"この端末は登録されていません\"}");
                return false;
            }
            // 端末はロールを持たない別系統の認証。VBA / スキャナ / 来場カメラと同じ通行証
            request.setAttribute("lookupChannel", Boolean.TRUE);
            request.setAttribute("lookupPrincipal", principal.get());
            return true;
        }

        if (isCounterAgentPath(path)) {
            // ⚠️ ここは「名乗ったか」までしか見ない。どの端末かは端点側が DB で照合する
            //（資格が端末ごとの行なので、共有鍵のような定数比較ができない）
            String provided = request.getHeader("X-Counter-Key");
            if (provided == null || provided.isBlank()) {
                response.setStatus(HttpServletResponse.SC_FORBIDDEN);
                response.setContentType("application/json");
                response.setCharacterEncoding(StandardCharsets.UTF_8.name());
                response.getWriter().write("{\"error\":\"受付端末の資格が必要です\"}");
                return false;
            }
            // エージェントはロールを持たない別系統の認証（VBA / スキャナ / カメラと同じ通行証）
            request.setAttribute("counterAgentChannel", Boolean.TRUE);
            return true;
        }

        if (isStoreAgentPath(path)) {
            // ⚠️ 名乗ったかだけ。どの端末かは端点側が DB で照合する（共有鍵のような定数比較ができない）
            String provided = request.getHeader("X-Store-Agent-Key");
            if (provided == null || provided.isBlank()) {
                response.setStatus(HttpServletResponse.SC_FORBIDDEN);
                response.setContentType("application/json");
                response.setCharacterEncoding(StandardCharsets.UTF_8.name());
                response.getWriter().write("{\"error\":\"店舗アプリの資格が必要です\"}");
                return false;
            }
            // 代理はロールを持たない別系統の認証（受付 iPad と同じ通行証）
            request.setAttribute("storeAgentChannel", Boolean.TRUE);
            return true;
        }

        if (isScaleAgentPath(path)) {
            boolean ok = checkScaleKey(request, response);
            if (ok) {
                // 樹莓派はロールを持たない別系統の認証（来場カメラと同じ通行証）
                request.setAttribute("scaleAgentChannel", Boolean.TRUE);
            }
            return ok;
        }

        if (isCameraAgentPath(path)) {
            boolean ok = checkSharedKey(request, response, "X-Camera-Key", cameraAgentKey, "監視カメラ連携キーが無効です");
            if (ok) {
                // 代理はロールを持たない別系統の認証（秤と同じ通行証）
                request.setAttribute("cameraAgentChannel", Boolean.TRUE);
            }
            return ok;
        }

        if (isYardAgentPath(path)) {
            boolean ok = checkYardKey(request, response);
            if (ok) {
                // エージェントはロールを持たない別系統の認証。VBA / スキャナと同じ通行証。
                request.setAttribute("yardAgentChannel", Boolean.TRUE);
            }
            return ok;
        }

        if (isScannerAgentPath(path)) {
            boolean ok = checkScannerKey(request, response);
            if (ok) {
                // エージェントはロールを持たない別系統の認証。VBA チャネルと同じ通行証。
                request.setAttribute("scannerAgentChannel", Boolean.TRUE);
            }
            return ok;
        }

        if (isVbaPath(path)) {
            if (!vbaChannelEnabled) {
                // 鍵の正否は見ない（閉じた通路で鍵の当たり外れを答えない）
                response.setStatus(HttpServletResponse.SC_GONE);
                response.setContentType("application/json");
                response.setCharacterEncoding(StandardCharsets.UTF_8.name());
                response.getWriter().write("{\"error\":\"Excel 連携は停止しました（Web で入力してください）\"}");
                return false;
            }
            boolean ok = checkVbaKey(request, response);
            if (ok) {
                // VBA チャネルは JWT ロールを持たない。RoleAuthInterceptor が
                // @RequireRole 付きクラス配下の VBA 端点（/inventory/outbound/vba-pull 等）を
                // 誤って 403 にしないための通行証（F6 で顕在化）
                request.setAttribute("vbaChannel", Boolean.TRUE);
            }
            return ok;
        }

        // Extract Bearer token
        String authHeader = request.getHeader("Authorization");
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType("application/json");
            response.getWriter().write("{\"error\":\"認証が必要です\"}");
            return false;
        }

        String token = authHeader.substring(7);
        try {
            Claims claims = authService.getJwtUtil().parseToken(token);

            // トークン世代（V44）。9/1 リセットは operators を TRUNCATE ... RESTART IDENTITY
            // するので、リセット前の sub=1 はリセット後の<b>別人</b>に当たる。
            // リセット事務で世代を上げると、ここで発行済みトークンが一斉に落ちる。
            long tokenEpoch = JwtUtil.tokenEpochOf(claims);
            long currentEpoch;
            try {
                // 【復審 003 P1-06】以前は「URI に /public-prices か /excel-emergency を
                // 含むか」で fresh を切り替えていた。だが日常改価の本体（PUT /products/{id}、
                // PUT /products/batch-price）はこの部分文字列に<b>掛からない</b>——
                // 「価格に触る経路」を URI の見た目で列挙する時点で漏れが構造的に生まれる
                // （今日見つかったのがこの 2 つでも、明日また別の経路が増えるかもしれない）。
                //
                // 列挙をやめて<b>全リクエストで fresh を読む</b>。読むのは主キー 1 行の
                // SELECT で、キャッシュを外す動機だった「無駄」はこの規模の運用では
                // 無視できる——一方、旧 token が価格を動かせる窓が残るコストのほうが高い。
                currentEpoch = tokenEpochService.currentFresh();
            } catch (AuthTokenEpochService.TokenEpochUnavailableException e) {
                // 世代が読めない = 失効済みかどうか判定できない。
                // ここで既定 1 に倒すと<b>リセットで殺したはずのトークンが蘇る</b>（復審 P1-13）。
                // 401 にしないのは、再ログインしても直らない種類の故障だから。
                log.error("トークン世代を確認できないため認証を通さない: {}", e.getMessage());
                response.setStatus(HttpServletResponse.SC_SERVICE_UNAVAILABLE);
                response.setContentType("application/json");
                response.setCharacterEncoding("UTF-8");
                response.getWriter().write(
                        "{\"error\":\"認証基盤が一時的に利用できません。しばらくしてからお試しください\"}");
                return false;
            }
            // 緊急ロック中は特別アカウント以外を通さない（V219）。世代の不一致より先に見る ——
            // ロックで追い出された人には「期限切れ」ではなく「ロック中」と言うため
            if (emergencyLockService != null) {
                Boolean locked = lockdownStateOrRespond(response);
                if (locked == null) return false;
                if (locked && !emergencyLockService.holdsEmergencyLock(Long.parseLong(claims.getSubject()))) {
                    writeLockdown(response);
                    return false;
                }
            }
            if (tokenEpoch != currentEpoch) {
                response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                response.setContentType("application/json");
                response.getWriter().write("{\"error\":\"セッションは無効になりました。再度ログインしてください\"}");
                return false;
            }
            // 人ごとの世代（V222〔仮番〕）。停止・役割の変更・パスワード再設定・強制ログアウトは
            // ここで数秒のうちに効く（それまでは次の朝 4:00 まで旧い権限のまま通っていた）。
            if (operatorSessionService != null) {
                long operatorId = Long.parseLong(claims.getSubject());
                OperatorSessionService.SessionState state;
                try {
                    state = operatorSessionService.current(operatorId);
                } catch (OperatorSessionService.SessionStateUnavailableException e) {
                    // 止めた人かどうか判定できない = 通さない（全社の世代と同じく 503）
                    log.error("操作員の世代を確認できないため認証を通さない: {}", e.getMessage());
                    response.setStatus(HttpServletResponse.SC_SERVICE_UNAVAILABLE);
                    response.setContentType("application/json");
                    response.setCharacterEncoding("UTF-8");
                    response.getWriter().write(
                            "{\"error\":\"認証基盤が一時的に利用できません。しばらくしてからお試しください\"}");
                    return false;
                }
                String revoked = revokedReason(state, JwtUtil.operatorEpochOf(claims));
                if (revoked != null) {
                    writeSessionRevoked(response, revoked, state == null ? null : state.detail());
                    return false;
                }
            }

            request.setAttribute("operatorId", Long.parseLong(claims.getSubject()));
            // 注意: この 2 つは<b>トークンの中身</b>であって「今」ではない。
            // 価格の審計身元と発布権限には使わないこと（CurrentActorService が DB から引き直す）。
            request.setAttribute("operatorName", claims.get("name", String.class));
            request.setAttribute("role", claims.get("role", String.class));
            return true;
        } catch (Exception e) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType("application/json");
            response.getWriter().write("{\"error\":\"トークンが無効または期限切れです\"}");
            return false;
        }
    }

    /**
     * 人ごとの判定（V222〔仮番〕）。通すなら null、落とすなら理由。
     * 行が無い（消された）・停止中は世代に関係なく DEACTIVATED。
     * 世代が合わないのに理由が残っていない（手で世代を上げた等）は LOGGED_OUT_BY_ADMIN と読む。
     */
    static String revokedReason(OperatorSessionService.SessionState state,
                                long tokenOperatorEpoch) {
        if (state == null || !state.active()) {
            return OperatorSessionService.DEACTIVATED;
        }
        if (state.epoch() == tokenOperatorEpoch) return null;
        String reason = state.reason();
        return reason != null ? reason : OperatorSessionService.LOGGED_OUT_BY_ADMIN;
    }

    /**
     * 401 に理由を載せる。前端の重登小窓が理由ごとに題を変える（D 稿 4 種）。
     * code は「再ログインで直る期限切れ」と区別するための固定値。
     */
    private static void writeSessionRevoked(HttpServletResponse response, String reason, String detail)
            throws java.io.IOException {
        response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
        response.setContentType("application/json");
        response.setCharacterEncoding("UTF-8");
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("error", "セッションは無効になりました。再度ログインしてください");
        body.put("code", "SESSION_REVOKED");
        body.put("reason", reason);
        if (detail != null && OperatorSessionService.ROLE_CHANGED.equals(reason)) {
            body.put("detail", detail);
        }
        response.getWriter().write(REVOKED_JSON.writeValueAsString(body));
    }

    private static final ObjectMapper REVOKED_JSON =
            new ObjectMapper();

    /** 緊急ロックで止める端末の通路（受付 iPad・外場・照会端末）。常駐代理は入れない */
    static boolean isLockdownDevicePath(String path) {
        return path.startsWith("/field-agent/")
                || path.startsWith("/counter-agent/")
                || isCompanyLookupPath(path)
                || isCounterAgentPath(path);
    }

    /** ロック中か。読めなければ 503 を書いて null（失効を判定できないときは通さない） */
    private Boolean lockdownStateOrRespond(HttpServletResponse response) throws java.io.IOException {
        try {
            return emergencyLockService.isLocked();
        } catch (Exception e) {
            log.error("緊急ロックの状態を読めないため通さない: {}", e.getMessage());
            response.setStatus(HttpServletResponse.SC_SERVICE_UNAVAILABLE);
            response.setContentType("application/json");
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            response.getWriter().write(
                    "{\"error\":\"認証基盤が一時的に利用できません。しばらくしてからお試しください\"}");
            return null;
        }
    }

    private static void writeLockdown(HttpServletResponse response) throws java.io.IOException {
        response.setStatus(423);
        response.setContentType("application/json");
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.getWriter().write(EmergencyLockService.LOCKED_BODY);
    }

    /**
     * VBA チャネル判定。固定パスは<b>完全一致</b>、パスパラメータを持つものだけ
     * <b>前方一致</b>（新規エンドポイントが意図せず VBA キーで通るのを防ぐ）。
     */
    static boolean isVbaPath(String path) {
        if (path == null) return false;
        if (VBA_PATHS.contains(path)) return true;
        for (String prefix : VBA_PATH_PREFIXES) {
            // 配下はどちらも「値ひとつ」を取る端点（{slipNo}）。
            // 素の startsWith だと /slips/by-no/../../auth/me も VBA 通路に分類される
            if (matchesPathSegments(path, prefix, 1)) return true;
        }
        return false;
    }

    /** 監視カメラの常駐代理の経路か。<b>完全一致のみ</b> */
    static boolean isCameraAgentPath(String path) {
        return path != null && CAMERA_AGENT_PATHS.contains(path);
    }

    /** 秤の常駐エージェントの経路か。<b>完全一致のみ</b> */
    static boolean isScaleAgentPath(String path) {
        return path != null && SCALE_AGENT_PATHS.contains(path);
    }

    /**
     * スキャナエージェント通路の判定（V74）。{@code /scanner-agent/poll} は<b>完全一致</b>、
     * {@code /scanner-agent/jobs/} 配下だけ<b>前方一致</b>。
     *
     * <p><b>{@code /scanner-agent/status} は意図的にここへ載せていない。</b>
     * あれは「エージェントは生きているか」を<b>画面が</b>見る端点なので JWT で守る。
     * エージェント自身は自分の生死を問い合わせる必要が無い。</p>
     */
    /** 来場カメラ連携の経路か（V80）。<b>完全一致のみ</b> —— 前方一致は 1 つも持たない */
    static boolean isYardAgentPath(String path) {
        return path != null && YARD_AGENT_PATHS.contains(path);
    }

    /** 会社しらべの端末通路か（V98）。<b>完全一致のみ</b> */
    static boolean isCompanyLookupPath(String path) {
        return path != null && COMPANY_LOOKUP_PATHS.contains(path);
    }

    /** 店舗アプリの経路か（V212〔仮番〕）。<b>完全一致のみ</b> */
    static boolean isStoreAgentPath(String path) {
        return path != null && STORE_AGENT_PATHS.contains(path);
    }

    /** カウンター受付端末の経路か（V93）。<b>完全一致のみ</b> —— 前方一致は 1 つも持たない */
    static boolean isCounterAgentPath(String path) {
        return path != null && COUNTER_AGENT_PATHS.contains(path);
    }

    static boolean isScannerAgentPath(String path) {
        if (path == null) return false;
        if (SCANNER_AGENT_PATHS.contains(path)) return true;
        if (path.startsWith(SLIP_PRINT_AGENT_PREFIX)) {
            // #430 は旧スキャンより1段深い。予約した枝を旧2段の通路へ落とさない。
            if (!matchesPathSegments(path, SLIP_PRINT_AGENT_PREFIX, 2)) return false;
            String[] segments = path.substring(SLIP_PRINT_AGENT_PREFIX.length()).split("/", -1);
            return segments[0].matches("[1-9][0-9]*") && SLIP_PRINT_AGENT_ACTIONS.contains(segments[1]);
        }
        for (String prefix : SCANNER_AGENT_PATH_PREFIXES) {
            // 配下は {jobId}/{動作} の 2 セグメント固定
            if (matchesPathSegments(path, prefix, 2)) return true;
        }
        return false;
    }

    /**
     * 前方一致の判定を<b>形</b>で締める。
     *
     * <p>接頭辞の後ろが「空でない・{@code .} でも {@code ..} でもないセグメント」
     * ちょうど {@code expectedSegments} 個であることを要求する。</p>
     *
     * <p><b>なぜ必要か</b>: ここに渡ってくるのは正規化前の {@code request.getRequestURI()}。
     * 素の {@code startsWith} だと {@code /scanner-agent/jobs/../../auth/me} が
     * 「共有鍵だけで通る集合」に分類される。今日は Spring がこの形を経路解決しないので
     * 昇格には至らないが（実測で確認済み）、鍵だけで通る集合に traversal 形を
     * 入れておく理由が無い。</p>
     *
     * <p>⚠️ {@code /slips/by-no/} は<b>本番稼働中の Excel</b> が叩く経路。
     * {@code /slips/by-no/12345} が VBA 通路のままであることを
     * {@code JwtAuthFilterScannerPathTest} が明示的に固定している —— 締めすぎると
     * 手動同期ツールが全部 401 に戻る（2026-07-31 に一度起きた事故と同じ形）。</p>
     */
    private static boolean matchesPathSegments(String path, String prefix, int expectedSegments) {
        if (!path.startsWith(prefix)) return false;
        String remainder = path.substring(prefix.length());
        if (remainder.isEmpty()) return false;
        String[] segments = remainder.split("/", -1);
        if (segments.length != expectedSegments) return false;
        for (String segment : segments) {
            if (segment.isEmpty() || segment.equals(".") || segment.equals("..")) return false;
        }
        return true;
    }

    /** VBA_API_KEY 未設定時は VBA チャネル全体を閉じる（fail-closed） */
    private boolean checkVbaKey(HttpServletRequest request, HttpServletResponse response) throws Exception {
        String provided = request.getHeader("X-Vba-Key");
        boolean valid = vbaApiKey != null && !vbaApiKey.isBlank()
                && provided != null
                && MessageDigest.isEqual(
                        vbaApiKey.getBytes(StandardCharsets.UTF_8),
                        provided.getBytes(StandardCharsets.UTF_8));
        if (!valid) {
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType("application/json");
            response.getWriter().write("{\"error\":\"VBA連携キーが無効です\"}");
            return false;
        }
        return true;
    }

    /** SCANNER_AGENT_KEY 未設定時はスキャナ通路全体を閉じる（fail-closed） */
    /**
     * 来場カメラ連携キーの検査（V80）。<b>鍵が未設定なら経路ごと閉じる</b>（fail-closed）——
     * 設定し忘れた環境で「誰でも画像を投げ込める口」が開くほうが、機能が動かないより悪い。
     * 比較は {@link MessageDigest#isEqual}（長さ差以外は定数時間）。
     */
    private boolean checkYardKey(HttpServletRequest request, HttpServletResponse response) throws Exception {
        String provided = request.getHeader("X-Yard-Key");
        boolean valid = yardAgentKey != null && !yardAgentKey.isBlank()
                && provided != null
                && MessageDigest.isEqual(
                        yardAgentKey.getBytes(StandardCharsets.UTF_8),
                        provided.getBytes(StandardCharsets.UTF_8));
        if (!valid) {
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType("application/json");
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            response.getWriter().write("{\"error\":\"来場カメラ連携キーが無効です\"}");
            return false;
        }
        return true;
    }

    /** 共有鍵の検査。<b>鍵が未設定なら経路ごと閉じる</b>（fail-closed）。比較は定数時間。403 の本文は通路ごとに分ける */
    private boolean checkSharedKey(HttpServletRequest request, HttpServletResponse response,
                                   String header, String expected, String errorMessage) throws Exception {
        String provided = request.getHeader(header);
        boolean valid = expected != null && !expected.isBlank()
                && provided != null
                && MessageDigest.isEqual(
                        expected.getBytes(StandardCharsets.UTF_8),
                        provided.getBytes(StandardCharsets.UTF_8));
        if (!valid) {
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType("application/json");
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            response.getWriter().write("{\"error\":\"" + errorMessage + "\"}");
            return false;
        }
        return true;
    }

    /** 秤の鍵の検査。<b>鍵が未設定なら経路ごと閉じる</b>（fail-closed）。比較は定数時間 */
    private boolean checkScaleKey(HttpServletRequest request, HttpServletResponse response) throws Exception {
        String provided = request.getHeader("X-Scale-Key");
        boolean valid = scaleAgentKey != null && !scaleAgentKey.isBlank()
                && provided != null
                && MessageDigest.isEqual(
                        scaleAgentKey.getBytes(StandardCharsets.UTF_8),
                        provided.getBytes(StandardCharsets.UTF_8));
        if (!valid) {
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType("application/json");
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            response.getWriter().write("{\"error\":\"秤連携キーが無効です\"}");
            return false;
        }
        return true;
    }

    private boolean checkScannerKey(HttpServletRequest request, HttpServletResponse response) throws Exception {
        // 店舗アプリ（第 2 期）: 共有鍵ではなく端末の鍵で来た。いま印刷・スキャンの租約を持つ PC だけ通す（裁定 34 をサーバーで止める）
        String storeKey = request.getHeader("X-Store-Agent-Key");
        if (storeKey != null && !storeKey.isBlank()) {
            boolean holds = storeAgents != null
                    && storeAgents.holdsModule(storeKey, com.scrapmetalrecycling.service.StoreAgentModule.PRINT_SCAN);
            if (!holds) {
                response.setStatus(HttpServletResponse.SC_FORBIDDEN);
                response.setContentType("application/json");
                response.setCharacterEncoding(StandardCharsets.UTF_8.name());
                response.getWriter().write("{\"error\":\"この PC はいま印刷・スキャンを担当していません（店舗アプリ）\"}");
            }
            return holds;
        }
        String provided = request.getHeader("X-Scanner-Key");
        boolean valid = scannerAgentKey != null && !scannerAgentKey.isBlank()
                && provided != null
                && MessageDigest.isEqual(
                        scannerAgentKey.getBytes(StandardCharsets.UTF_8),
                        provided.getBytes(StandardCharsets.UTF_8));
        if (!valid) {
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType("application/json");
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            response.getWriter().write("{\"error\":\"スキャナ連携キーが無効です\"}");
            return false;
        }
        return true;
    }
}
