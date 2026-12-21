package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.CounterIpadAutoClose;
import com.scrapmetalrecycling.util.CounterAwaitRelease;
import com.scrapmetalrecycling.util.CounterPerkHold;
import com.scrapmetalrecycling.util.CounterIdentityCheck;
import com.scrapmetalrecycling.util.CounterIdleExpiry;
import com.scrapmetalrecycling.util.CounterSuspendDeadline;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.Objects;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * カウンターの受付セッション（V93）—— PC と iPad をつなぐ「机の上の紙きれ」。
 *
 * <h2>2 台は直接つながらない</h2>
 * <p>PC がこの行を書き、iPad が読む。iPad が書き、PC が読む。端末どうしの対にも、
 * 同じ Wi-Fi にいることにも依存しない（裁定 33）。</p>
 *
 * <h2>長ポーリング —— 手本は V74 の {@code CustomerIdScanJobService}</h2>
 * <p>iPad が「自分の仕事はあるか」と訊き、サーバーは<b>すぐ答えず最大 25 秒抱える</b>。
 * その間に PC がボタンを押せば {@link #request} が待ち手を起こし、その場で渡す。
 * 押してから iPad が光るまでが「次の巡回まで」ではなく「即座」になる。</p>
 *
 * <p>🔴 {@link #claimPending} が {@code REQUIRES_NEW} なのは、{@link #request} の
 * afterCommit から呼ばれるから —— 既定の {@code REQUIRED} だと引き取りの UPDATE が
 * <b>commit 済みの</b>トランザクションへ相乗りして巻き戻る（V74 で実際に踏んだ形）。</p>
 *
 * <h2>書きかけの内容は主档へ落とさない</h2>
 * <p>{@code submitted_json} は「客が送信したが、まだ操作員が受け取っていない」内容の置き場。
 * 取消・期限切れでこの行ごと消えるので、顧客主档に「書きかけ」は 1 行も残らない（C-10）。
 * 同意を押していない内容はそもそもここにも入らない（裁定 67-2）。</p>
 *
 * <p>時刻はアプリが JST で書く（RDS の {@code now()} は UTC で 9 時間ずれる）。</p>
 */
@Service
@Slf4j
public class CounterSessionService {

    static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    /** 心跳が切れない余裕。待ち時間はオフライン判定からこれを引いた値で頭を押さえる。 */
    private static final long HEARTBEAT_SAFETY_MS = 5_000L;

    /** 1 回の掃除で片付ける上限。現場の依頼を列から押し出さない（V74 と同じ作法）。 */
    private static final int SWEEP_BATCH = 50;

    /**
     * 客が iPad で<b>最初に見る段</b>（大王の裁定 2026-09-15）。
     *
     * <p>🔴 <b>{@code IDENTITY} ではなく {@code PROFILE}</b> —— PC で車号を打って押した瞬間、
     * iPad は<b>証明書の頁</b>を出す。大王の原話「扫描过后才能确认客户啊，
     * 我们在pc端输入车号后，就应该让客户拿证件扫描」。</p>
     *
     * <p>便 2 では先に「〇〇様ですか？」を出していたが、裁定 4「新客も老客も毎回証件を読ませる」と
     * 裁定 55-1「先に読み取り、あとで確認」が入った後は<b>順番が逆</b>になっていた ——
     * 誰なのかは読んでから判ることなので、読む前に名前を見せて頷かせる頁は情報を 1 つも生まない。</p>
     *
     * <p>⚠️ {@code IDENTITY} は<b>捨てていない</b>。法人のとき（便 5）に
     * 「お取引先の確認 —— この会社の方ですか？」として使う段として空けてある
     * （大王: 法人は会社名・担当者名を出して「是我／不是我」、<b>証件は読まない</b>）。
     * CHECK 制約も画面もそのまま残す。</p>
     */
    private static final String OPENING_STEP = "PROFILE";

    /**
     * 🔴 <b>明確に同意した申告は捨てない</b>（RC-EXPIRY-KEEP-DECLARATION・2026-09-25 → 同意の定義 2026-09-26）。
     *
     * <p>🔴🔴 <b>2026-09-26 13:3x 大王問答卡（Q-20260924-05 ②）で「保留の条件」が変わった。</b>
     * 「明確な同意」＝ 客が「同意して送信」を押し、<b>サーバがその時の同意文案の版と時刻を控えた</b>もの
     * （{@code consent_agreed_version} と {@code consent_agreed_at}・V117）。<b>署名の筆跡だけでは同意にならない</b>。
     * 🔴 <b>移行期</b>（総指揮 0・2026-09-26）: 古い iPad は版を送らないので、いまは<b>時刻だけ</b>で判定する
     * （版の無い同意＝legacy。{@code CounterSignatureService.recordConsent} が warn を残す）。
     * 移行期の終わりは未定 —— 決まったらここに {@code AND consent_agreed_version IS NOT NULL} を足す。
     * 以下の「署名した」は 09-25 時点の口径で、いまは上の定義に置き換わっている。</p>
     *
     * <p>取消・「私ではありません」・期限切れは<b>署名前</b>の書きかけだけを捨てる。署名は明細より前
     * （裁定 09-19）なので、署名を済ませた客が明細を待つ間に 10 分を越えると、以前は掃除が申告を
     * NULL にし、<b>何に署名したのか分からない署名</b>だけが残った（本番で 1 件・Q-20260924-05）。
     * 署名した申告と署名は法定の記録で、期限切れ・取消・やり直しのどれでも消さない。</p>
     *
     * <p>「署名した」は 2 つのどちらか: 署名の時刻（{@code signed_at}）が刻まれている、
     * または署名の行（{@code counter_signatures}）が在る —— 絵の保存と時刻は別の要求で届くので、
     * 片方だけの瞬間がある。⚠️ 状態の遷移（iPad を空ける）はこれまでどおり。変えるのは中身だけ。</p>
     *
     * <p>⚠️ 使う UPDATE は {@code counter_sessions} を別名なしで更新すること（相関の {@code counter_sessions.id}）。</p>
     */
    static final String DISCARD_DECLARATION_UNLESS_SIGNED =
            "submitted_json = CASE WHEN consent_agreed_at IS NOT NULL "
                    + "THEN submitted_json ELSE NULL END";

    private static final int NAME_MAX = 100;
    private static final int REASON_MAX = 40;
    private static final int TAB_MAX = 128;

    private final JdbcTemplate jdbc;

    /** 一時中断の期限に使う営業終了。システムで営業時間を持つのは sync-health の設定だけ */
    private LocalTime suspendBusinessEnd = LocalTime.of(17, 0);

    @Value("${app.sync-health.business-hours.end:17:00}")
    void setSuspendBusinessEnd(String end) {
        this.suspendBusinessEnd = LocalTime.parse(end.trim());
    }
    /** 設定表が読めないときだけ使う分（application.properties・既定 3）。正本は company_settings.counter_idle_minutes（V121） */
    private final int fallbackIdleMinutes;
    private final int offlineAfterSeconds;

    /** 長ポーリングで待っている iPad たち。起こすだけで、引き取りは待ち手自身がやる。 */
    private final List<Runnable> waiters = new CopyOnWriteArrayList<>();

    /** 法人の担当者を名簿へ残す（便5）。attachSlip から 1 度だけ呼ぶ */
    private final CorporateContactRecorder corporateContactRecorder;

    /** 証件から控えを引き当てる（便1 の最後の 1 ホップ）。markStep から呼ぶ */
    private final CounterIdentityBinder identityBinder;

    public CounterSessionService(
            JdbcTemplate jdbc,
            CorporateContactRecorder corporateContactRecorder,
            CounterIdentityBinder identityBinder,
            @Value("${app.counter.session-expires-minutes:3}") int fallbackIdleMinutes,
            @Value("${app.counter.offline-after-seconds:40}") int offlineAfterSeconds) {
        this.jdbc = jdbc;
        this.corporateContactRecorder = corporateContactRecorder;
        this.identityBinder = identityBinder;
        this.fallbackIdleMinutes = fallbackIdleMinutes;
        this.offlineAfterSeconds = offlineAfterSeconds;
    }

    /**
     * 画面へ出すための読み取り（2026-09-18）。
     *
     * <p>この 2 つは環境変数でしか動かせないのに、<b>いま何秒なのかが画面のどこにも出ていなかった</b>。
     * 現場が「なぜ離線と出るのか」「なぜ客が入力し終える前に切れるのか」を問うたとき、
     * 誰も答えられない状態だった（サーバの `.env` を読める人にしか見えない）。</p>
     *
     * <p>⚠️ 値の正本は application.properties（`app.counter.*`）のまま。ここは<b>覗き窓</b>で、
     * 書き換え口ではない。</p>
     */
    public int expiresMinutes() {
        return idleMinutes();
    }

    /** 刷る時機の写し（一覧の行ごとに読まない・数秒だけ持つ） */
    private volatile String cachedPrintTrigger;
    private volatile long cachedPrintTriggerAt;
    private static final long PRINT_TRIGGER_TTL_MS = 2_000;

    /**
     * 買取の伝票を刷る時機（{@link CounterPrintSettingsService#SIGNED} / {@link CounterPrintSettingsService#CONFIRMED}）。
     * 表が読めないときは従来の {@code CONFIRMED}（確認を待つ側）—— 読めないのに早く刷るほうが害が大きい。
     */
    String printTrigger() {
        long t = System.currentTimeMillis();
        String cached = cachedPrintTrigger;
        if (cached != null && t - cachedPrintTriggerAt < PRINT_TRIGGER_TTL_MS) return cached;
        String value = CounterPrintSettingsService.CONFIRMED;
        try {
            value = CounterPrintSettingsService.readTrigger(jdbc);
        } catch (org.springframework.dao.DataAccessException e) {
            log.warn("counter print trigger unreadable, falling back to CONFIRMED: {}", e.getMessage());
        }
        cachedPrintTrigger = value;
        cachedPrintTriggerAt = t;
        return value;
    }

    /** 管理者が档を変えた直後、次の読みで新しい値を取る */
    void forgetPrintTrigger() {
        cachedPrintTrigger = null;
    }

    /**
     * 受付の無操作タイムアウト（分）。<b>正本は {@code company_settings.counter_idle_minutes}</b>（V121・
     * 大王 2026-09-26「默认3分钟，后台可调节」）。表が読めないとき（行が無い等）だけ properties の既定。
     */
    int idleMinutes() {
        try {
            Integer configured = jdbc.query(
                    "SELECT counter_idle_minutes FROM company_settings ORDER BY id LIMIT 1",
                    rs -> rs.next() ? (Integer) rs.getObject(1) : null);
            return configured == null ? CounterIdleExpiry.minutes(fallbackIdleMinutes) : CounterIdleExpiry.minutes(configured);
        } catch (org.springframework.dao.DataAccessException e) {
            return CounterIdleExpiry.minutes(fallbackIdleMinutes);
        }
    }

    /** 受付端末の画面（ADMIN）から無操作タイムアウトを変える。1〜60 分以外は 400 */
    @Transactional
    public int updateIdleMinutes(Integer minutes) {
        int value = CounterIdleExpiry.validated(minutes);
        int changed = jdbc.update("UPDATE company_settings SET counter_idle_minutes = ?, updated_at = ?",
                value, LocalDateTime.now(JST));
        if (changed == 0) throw new IllegalStateException("会社設定がまだありません");
        return value;
    }

    /** 客の操作のたびの新しい期限（「いま＋無操作タイムアウト」） */
    LocalDateTime nextExpiry(LocalDateTime now) {
        return CounterIdleExpiry.next(now, idleMinutes());
    }

    /** 端末が何秒音沙汰無しなら「離線」と見なすか。{@link #expiresMinutes()} と同じ理由で公開する。 */
    public int offlineAfterSeconds() {
        return offlineAfterSeconds;
    }

    /** iPad へ配る 1 件。⚠️ 主档の既存 PII は入れない（{@code displayJson} は本次の証件由来だけ）。 */
    public record ClaimedSession(UUID id, String step, String displayJson,
                                 String consentVersion, LocalDateTime expiresAt, String receptionMode,UUID verificationId,
                                 Boolean testMode,
                                 /**
                                  * 🔴 この受付はもう伝票へ結ばれた（＝印刷済み・{@link CounterSignatureRevision#attached} と同じ口径）。
                                  * 平板はこれが真なら確認頁の「修正」を押させず、理由を出す（D 草稿 ③・2026-10-15）。NULL＝この経路では読んでいない
                                  */
                                 Boolean printed) {
        public ClaimedSession(UUID id,String step,String displayJson,String consentVersion,LocalDateTime expiresAt,String receptionMode,UUID verificationId,
                              Boolean testMode) {
            this(id,step,displayJson,consentVersion,expiresAt,receptionMode,verificationId,testMode,null);
        }
        public ClaimedSession(UUID id,String step,String displayJson,String consentVersion,LocalDateTime expiresAt,String receptionMode,UUID verificationId) {
            this(id,step,displayJson,consentVersion,expiresAt,receptionMode,verificationId,null);
        }
        public ClaimedSession(UUID id,String step,String displayJson,String consentVersion,LocalDateTime expiresAt,String receptionMode) {
            this(id,step,displayJson,consentVersion,expiresAt,receptionMode,null,null);
        }
        public ClaimedSession(UUID id,String step,String displayJson,String consentVersion,LocalDateTime expiresAt) {
            this(id,step,displayJson,consentVersion,expiresAt,CounterQuickVisitService.STANDARD,null,null);
        }
    }

    /**
     * iPad へ渡す証件の読み取り結果。氏名・証件住所のほか、一意照合時だけ
     * 今回の客が確かめる旧電話・車牌を持つ。証件番号・生年月日は含めない。
     *
     * <p>{@code status} は {@code NONE}（まだ読ませていない）/ {@code PENDING}（読み取り中）/
     * {@code DONE} / {@code FAILED} / {@code SKIPPED}。
     * iPad はこの語だけを見て段 3（読み取り中）と段 4（確かめる）と
     * 段 5（読めなかった）を切り替える。</p>
     */
    public record ReturningPrefill(String phone, String companyPhone, String plateRegion, String plateClass,
                                   String plateKana, String plateNo, String occupation,
                                   /** 主档の住所（個人・一意照合だけ・客が直せる。大王 2026-09-26 問答卡） */
                                   String address,
                                   /** 主档に住所がある（平板には出さない場合も「お店に登録があります」で頼まない・v3.2 T2b②） */
                                   boolean addressOnFile,
                                   /** 最新の申告で住所をとばし、今もどこにも無い → 今回は強く頼む（{@link CounterAddressReminder}） */
                                   boolean addressSkippedLastTime) {}

    public record IntakeReading(String status, String name, String address,
                                ReturningPrefill returning, Long intakeId, String intakeSha256) {
        public IntakeReading(String status, String name, String address) {
            this(status, name, address, null, null, null);
        }
        public IntakeReading(String status, String name, String address, ReturningPrefill returning, Long intakeId) {
            this(status, name, address, returning, intakeId, null);
        }
        static IntakeReading none() { return new IntakeReading("NONE", null, null); }
    }

    /** Photo-start context; only opaque versions and the displayed intake, never client identity claims. */
    public record DocumentSourceContext(Long intakeId,String sourceVersion,String accountSelectionVersion,
                                        String vehicleVersion,Boolean testMode) {}

    /** 接客中の受付のうち、写しを預かるのに要るものだけ。 */
    public record LiveContext(String plateNo, Long operatorId, String operatorName) {}

    /** 預かりを顧客の写しへ移すのに要るものだけ（便6）。 */
    /** {@code customerId} は<b>null になり得る</b> —— 預かりは在るのに顧客が付いていない受付（2026-09-19） */
    public record IdDocumentHandover(Long customerId, long intakeId,
                                     Long operatorId, String operatorName) {}

    /**
     * 証件で「この人」と確かめた受付を、<b>別の顧客の伝票</b>へ結ぼうとした（1.3 独審 HOLD・2026-09-25）。
     *
     * <p>409 と {@link #CODE} で返す（{@code GlobalExceptionHandler}）。前端はこの code を見て、
     * 既定の「預かりから手で登録できます」ではなく「伝票の顧客を直す」ほうの出口を出す ——
     * 手で登録すると、止めたはずの「A の写しを B へ」を人の手でやることになる。</p>
     */
    public static class CounterIdentityMismatchException extends IllegalStateException {
        public static final String CODE = "COUNTER_IDENTITY_MISMATCH";
        private final long verifiedCustomerId;
        private final Long slipCustomerId;

        public CounterIdentityMismatchException(long verifiedCustomerId, Long slipCustomerId) {
            this(verifiedCustomerId, slipCustomerId,
                    "署名と証明書の写しをこの伝票へ結び付けていません。伝票の顧客を確かめてから保存し直してください");
        }

        private CounterIdentityMismatchException(long verifiedCustomerId, Long slipCustomerId, String whatWasRefused) {
            super("証明書で確かめたお客様（顧客番号 " + verifiedCustomerId + "）と伝票の顧客（顧客番号 "
                    + slipCustomerId + "）が違うため、" + whatWasRefused);
            this.verifiedCustomerId = verifiedCustomerId;
            this.slipCustomerId = slipCustomerId;
        }

        /**
         * 「受け取る」の書き戻し（申告の連絡先・ナンバー）を断った（2026-09-25 本地 E2E ①）。
         * 伝票の結び付けと<b>同じ code・同じ項目</b>で返る —— 前端は同じ {@code isCounterIdentityMismatch} で読む。
         */
        public static CounterIdentityMismatchException collectedWrite(long verifiedCustomerId, Long slipCustomerId) {
            return new CounterIdentityMismatchException(verifiedCustomerId, slipCustomerId,
                    "お客様の申告（連絡先・ナンバー）を顧客番号 " + slipCustomerId + " のお客様情報へ書いていません。"
                            + "伝票の顧客を証明書の方に選び直してください");
        }

        /**
         * 伝票の保存そのものを断った（G6・BOARD #35）。伝票の結び付けと<b>同じ code・同じ項目</b>で返る。
         */
        public static CounterIdentityMismatchException slipSave(long verifiedCustomerId, Long slipCustomerId) {
            return new CounterIdentityMismatchException(verifiedCustomerId, slipCustomerId,
                    "伝票を保存していません。伝票の顧客を証明書の方に選び直してください");
        }

        public long getVerifiedCustomerId() { return verifiedCustomerId; }
        public Long getSlipCustomerId() { return slipCustomerId; }
    }

    /** 読み取り結果 JSON を項目へ落とすためだけの入口。 */
    private static final ObjectMapper OCR_JSON = new ObjectMapper();

    /** PC 側が受付条で読む 1 件。 */
    public record SessionRow(UUID id, UUID deviceId, String deviceName, Long operatorId,
                             String operatorName, String pcTabKey, String plateNo,
                             Long customerId, Long slipId, String step, String status,
                             String submittedJson, String cancelReason,
                             LocalDateTime identityConfirmedAt, LocalDateTime profileConfirmedAt,
                             // 🔴 便 3 まで<b>この 2 つを誰も読んでいなかった</b>。
                             //    列は在り、markStep が書いているのに応答に載らない形
                             //    （`last-hop-never-connected`）。受付条が「署名済み」を
                             //    知る唯一の手掛かりなので、載せないと署名が画面に出ない
                             LocalDateTime detailsConfirmedAt, LocalDateTime signedAt,
                             LocalDateTime submittedAt, LocalDateTime collectedAt,
                             LocalDateTime createdAt, LocalDateTime expiresAt,
                             /**
                              * 送り先 iPad の最終心跳（大王の裁定 2026-09-18・③）。
                              * 受付条が「最終応答 N 分前」を出す根拠。NULL = 一度も繋がっていない。
                              */
                             LocalDateTime deviceLastSeenAt,
                             /**
                              * 🔴 その iPad が<b>いま</b>繋がっているか。判定は<b>後端の 1 か所</b>
                              * （{@link #isOnline}）だけが持つ —— 前端に秒数を配って各自で
                              * 引き算させると、釦を灰色にする理由と後端が断る理由が
                              * ずれる日が来る（`fix-the-shape-not-the-callsite`）。
                              */
                             boolean deviceOnline,
                             /**
                              * 証件から控えを引き当てた結果の JSON（便1・V114）。
                              *
                              * <p>NULL = まだ引き当てていない（証件が読めていない・生年月日が欠けている）。
                              * 当たれば {@code customerId} に顧客が入っているので、受付条は名前を出せる。
                              * <b>当たらなかった・複数当たったときは、ここだけが理由を持っている</b> ——
                              * 載せ忘れると PC は「なぜ名前が出ないのか」を言えず、
                              * 黙って何も起きない画面になる。</p>
                              *
                              * <p>⚠️ 顧客の氏名は入っていない（id だけ・裁定 B-12）。</p>
                              */
                             String identityResolution,
                             /**
                              * 🔴 その iPad が<b>音を出せる状態か</b>（大王 2026-09-20 実機）。
                              *
                              * <p>iOS は人が一度画面に触れるまで音を鳴らせない。触れていない iPad は
                              * 客が来ても<b>一声も鳴らない</b>のに、客にも係員にも何も見えない ——
                              * 大王の柜台で実際にそうなり「没听到」となった。</p>
                              *
                              * <p>状態そのものは iPad が輪詢のたびに {@code agent_note} で名乗っている
                              * （{@code sound:armed} / {@code sound:NOT-ARMED}）。だが今まで
                              * <b>設定→受付平板の頁でしか読まれていなかった</b> ——
                              * 係員が商売中に見る画面ではない（`last-hop-never-connected`）。
                              * ここに載せて、開単頁の受付条が言えるようにする。</p>
                              *
                              * <p>⚠️ 判定は<b>後端だけが持つ</b>。前端へ生の文字列を配って各自で
                              * 前方一致させると、いつか片方だけ書式が変わる。</p>
                              */
                             boolean deviceSoundArmed,
                             /**
                              * この受付で客が iPad に読ませた証件（表）の預かり id（便6）。NULL = 読ませていない。
                              *
                              * <p>大王 2026-09-26 10:5x 承認（草稿 A「只看正面就行」）: PC の受付条に証件の小図を出し、
                              * 操作員が目の前の客と見比べてから「受け取る」を押す。画像は
                              * {@code GET /id-document-intake/{id}/image}（閲覧監査つき）から取る —— ここは id だけ。</p>
                              */
                             Long intakeId,
                             /**
                              * 明細の状態（最後に送った修訂・合計／客が確認した修訂・合計）。PC の「送信済み」を
                              * 再読込・別の PC でも失わないため（1.2 と 2026-09-27 に分担）と、門の判断の写し。
                              */
                             CounterDetails details,
                             /**
                              * 車牌の正本（{@link #updatePlate} の窓を一度でも使った受付だけ・それ以外は NULL）。
                              * PC は {@code by = CUSTOMER} で版が進んだときだけ開単頁の 3 枠へ取り込む
                              * （大王 2026-09-27 09:3x「两边录入」）。display の他の鍵（明細など）は渡さない。
                              */
                             CounterPlate plate, Long partyConfirmedCustomerId, boolean partyProfileConfirmed, String mode, String receptionMode,
                             /**
                              * 🔴 客が OCR で「法人」を選び、会社を待っている（PC が会社を指定すべき・2026-10-10 P0）。
                              * PC は display を受け取らないので、ここで明示する。指定の可否は {@code assignPcCompany} が決める。
                              */
                             boolean awaitingPcCompany,
                             /**
                              * 🔴 証件を出せない便の道（{@code CUSTOMER_INPUT} / {@code OPERATOR_INPUT}・裁定 09-18）。NULL＝選んでいない。
                              * PC は display を受け取らないので、ここで明示する —— 載せないと PC の「代理入力」の入口が永久に出ない
                              * （2026-10-10 実ブラウザで発見。単体試験は替え玉に display を足していて緑のままだった）。
                              */
                             String idExitRoute,
                             /** 操作員の転記の印（版・誰が・いつ）だけ。display の他の鍵（証件由来の個人情報）は渡さない。NULL＝未転記 */
                             OperatorTranscriptionMark operatorTranscription,
                             /**
                              * 🔴 OCR 平板の確認頁が本人資料をどこまで求めるか（{@code FULL} / {@code NAME_SIGN}・2026-10-11）。
                              * NULL＝PC がまだ明細を添えていない ＝ 厳しい側（{@code FULL} と同じ）。PC は display を受け取らないので、ここで明示する
                              */
                             String identityCheck,
                             /** 係員が PC で押した電話・住所の放行（誰が・いつ）。NULL＝どちらも押していない */
                             ContactWaiverMark contactWaiver,
                             /**
                              * 🔴 OCR 平板 v3.2 T3b ③: 客が平板で「証明書がない」を押した時刻（JST・server だけが書く）。NULL＝押していない。
                              * 道は選んでいない（選ぶのは操作員）。PC は display を受け取らないので、ここで明示する（#729 と同じ根）
                              */
                             String idExitRequestedAt,
                             /**
                              * 🔴 署名後に客が直して前の署名が無効になった印（{@code previousName}・{@code voidedAt}・server だけが書く）。NULL＝無効にしたことがない。
                              * PC は display を受け取らないので、ここで明示する —— 載せないと PC の「伝票名を新しい氏名へ換える」が永久に動かない
                              * （2026-10-15 #853 の作業中に発見。PC の描画試験は替え玉に display を足していて緑のままだった・#729 と同じ根）
                              */
                             SignatureRevisionMark signatureRevision,
                             /** 拆単: 客が同じ方の確認で「違います（別の方です）」を押した時刻（PC へ知らせるだけ・サーバだけが書く） */
                             String splitNotSameAt,
                             String splitResign,
                             /**
                              * 🔴 結んだ預かりが<b>読めた</b>か（平板と同じ口径: {@code DONE} かつ氏名か住所が取れた・{@link #intakeRead}）。
                              * 預かりが在っても読めていなければ偽 —— 客が一度置いて読めなかった受付で、PC は「証明書がない」の知らせを出す
                              * （本番 10-17: 読めなかった 1 枚を「もう証件がある」と数えて、客の知らせを 22 回落としていた）
                              */
                             boolean idDocumentRead,
                             /**
                              * 🔴 買取の伝票を刷る時機（全店で 1 つ・{@code SIGNED}＝署名＋明細送信済み／{@code CONFIRMED}＝客の確認後・V230 仮番）。
                              * 大王 2026-11-24 問答卡「两档」「签完名＋明细已送」「全店一个设置，管理员改」。受付ごとに載せるのは、
                              * 管理者が変えた次の巡回で全 PC に効かせるため（別の読み口を足すと、取りこぼした PC が旧い档で刷る）
                              */
                             String printTrigger) {}

    /** {@link SessionRow#signatureRevision}: {@link CounterSignatureRevision} が書いた印の写し（時刻の無い印は NULL） */
    public record SignatureRevisionMark(String previousName, String voidedAt) {
        static SignatureRevisionMark of(String displayJson) {
            JsonNode mark = displayObject(displayJson).path(CounterSignatureRevision.DISPLAY_KEY);
            return mark.path("voidedAt").isTextual() && !mark.path("voidedAt").asText().isBlank()
                    ? new SignatureRevisionMark(mark.path("previousName").asText(""), mark.path("voidedAt").asText()) : null;
        }
    }

    /** display の鍵（server だけが書く・PC／平板の送った値は捨てる） */
    public static final String ID_EXIT_REQUESTED_AT = "idExitRequestedAt";

    /** {@link SessionRow#idExitRequestedAt}: 文字の時刻だけ */
    static String idExitRequestedAtOf(String displayJson) {
        JsonNode at = displayObject(displayJson).path(ID_EXIT_REQUESTED_AT);
        return at.isTextual() && !at.asText().isBlank() ? at.asText() : null;
    }

    /** {@link SessionRow#contactWaiver}: server が書いた放行の写し（欄ごとに誰が・いつ。押していない欄は NULL） */
    public record ContactWaiverMark(Stamp phone, Stamp address, Stamp name) {
        /** {@code name}＝氏名の目視確認だけが持つ「証明書と同じと確かめた氏名」（電話・住所は NULL ＝ JSON に出ない） */
        public record Stamp(String by, String at, String name) {}
        static ContactWaiverMark of(String displayJson) {
            JsonNode waiver = displayObject(displayJson).path(CounterIdentityCheck.WAIVER);
            Stamp phone = stamp(waiver.path("phone")), address = stamp(waiver.path("address")), name = stamp(waiver.path("name"));
            return phone == null && address == null && name == null ? null : new ContactWaiverMark(phone, address, name);
        }
        private static Stamp stamp(JsonNode node) {
            return node.path("at").isTextual() && !node.path("at").asText().isBlank()
                    ? new Stamp(node.path("by").asText(null), node.path("at").asText(), node.path("name").isTextual() ? node.path("name").asText() : null) : null;
        }
    }

    /** {@link SessionRow#identityCheck}: 知っている値だけ（鍵が無い・知らない値は NULL ＝ 厳しい側） */
    static String identityCheckOf(String displayJson) {
        String value = displayObject(displayJson).path(CounterIdentityCheck.KEY).asText(null);
        return CounterIdentityCheck.FULL.equals(value) || CounterIdentityCheck.NAME_SIGN.equals(value) ? value : null;
    }

    /** {@link SessionRow#operatorTranscription}: server が書いた転記の印の写し（PC の窓が「転記済み」を言うため） */
    public record OperatorTranscriptionMark(String version, String operatorName, String at) {
        static OperatorTranscriptionMark of(String displayJson) {
            JsonNode marker = displayObject(displayJson).path("operatorTranscription");
            if (!marker.path("version").isTextual() || marker.path("version").asText().isBlank()) return null;
            return new OperatorTranscriptionMark(marker.path("version").asText(),
                    marker.path("operatorName").asText(null), marker.path("at").asText(null));
        }
    }

    /** {@link SessionRow#idExitRoute}: 証件を出せない便の道だけ（知らない値は NULL） */
    static String idExitRouteOf(String displayJson) {
        String route = displayObject(displayJson).path("idExitRoute").asText(null);
        return "CUSTOMER_INPUT".equals(route) || "OPERATOR_INPUT".equals(route) ? route : null;
    }

    /** 操作員が起こした時点の固定モード。旧受付の無指定は購入として扱う。 */
    public static boolean saleDisplay(String displayJson) {
        return "SALE".equals(displayObject(displayJson).path("mode").asText());
    }

    public boolean isSaleSession(UUID sessionId) {
        if (sessionId == null) return false;
        List<String> display = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, sessionId);
        return !display.isEmpty() && saleDisplay(display.getFirst());
    }

    /** 販売受付は見るだけ。設備の本人確認・申告・署名の書き口へ入れない。 */
    public static void requirePurchaseMode(JdbcTemplate jdbc, UUID sessionId, UUID deviceId) {
        // mode は作成後不変。読取専用の登録資料取得にも使うため、ここでは行ロックしない。
        // 更新口の存在・期限・行ロックは各処理が従来どおり担う。
        List<String> display = deviceId == null
                ? jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, sessionId)
                : jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id = ? AND device_id = ?", String.class, sessionId, deviceId);
        if (!display.isEmpty() && saleDisplay(display.getFirst()))
            throw new IllegalStateException("販売の受付は明細表示のみです");
        // 存在・端末・期限の門は各書き口が従来どおり検査する。
    }

    public void requirePurchaseSession(UUID sessionId, UUID deviceId) {
        requirePurchaseMode(jdbc, sessionId, deviceId);
    }

    private void requireMatchingSlipMode(UUID sessionId, Long slipId) {
        List<String> displays = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id = ? FOR UPDATE", String.class, sessionId);
        if (displays.isEmpty()) return;
        ObjectNode display = displayObject(displays.getFirst());
        if (!display.has("mode")) return; // 旧受付の既存結び付けは変えない。
        List<String> types = jdbc.queryForList("SELECT COALESCE(slip_type,'PURCHASE') FROM slips WHERE id = ?", String.class, slipId);
        if (types.isEmpty()) throw new ResourceNotFoundException("伝票が見つかりません");
        if (saleDisplay(displays.getFirst()) != "SALE".equals(types.getFirst()))
            throw new IllegalStateException("受付と伝票の売買区分が異なります。受付を送り直してください");
    }

    private LocalDateTime saleExpiry(String display, LocalDateTime now) {
        return saleDisplay(display) && !CounterIdleExpiry.displayHasItems(display)
                ? CounterIdleExpiry.awaitingPc(now) : nextExpiry(now);
    }

    /**
     * 明細の状態。送っていなければ中身は全部 null。
     * {@code withdrawnRev} = 係員が撤回して送り直していない版（撤回中だけ）・{@code printedRev} = 最後に刷った版
     */
    public record CounterDetails(String rev, Long total, String confirmedRev, Long confirmedTotal,
                                 String withdrawnRev, String printedRev) {
        public CounterDetails(String rev, Long total, String confirmedRev, Long confirmedTotal) {
            this(rev, total, confirmedRev, confirmedTotal, null, null);
        }
    }

    static CounterDetails detailsOf(String displayJson) {
        JsonNode sync = displayObject(displayJson).path(DETAILS_SYNC);
        return new CounterDetails(
                sync.hasNonNull("rev") ? sync.get("rev").asText() : null,
                sync.hasNonNull("total") ? sync.get("total").asLong() : null,
                sync.hasNonNull("confirmedRev") ? sync.get("confirmedRev").asText() : null,
                sync.hasNonNull("confirmedTotal") ? sync.get("confirmedTotal").asLong() : null,
                sync.hasNonNull(WITHDRAWN_REV) ? sync.get(WITHDRAWN_REV).asText() : null,
                sync.hasNonNull(PRINTED_REV) ? sync.get(PRINTED_REV).asText() : null);
    }

    /** 車牌の正本と、最後に書いた側（OPERATOR / CUSTOMER）と版 */
    public record CounterPlate(String region, String plateClass, String kana,
                               /** 職業（両側入力の正本・大王 2026-09-27・草稿 K）。無ければ null */
                               String occupation, int rev, String by,
                               /** 格（plateRegion / plateClass / plateKana）ごとに最後に書いた側 */
                               java.util.Map<String, String> who) {}

    static CounterPlate plateOf(String displayJson) {
        com.fasterxml.jackson.databind.node.ObjectNode d = displayObject(displayJson);
        if (!d.has("plateSync")) return null;
        return new CounterPlate(textOrNull(d, "plateRegion"), textOrNull(d, "plateClass"), textOrNull(d, "plateKana"),
                textOrNull(d, "occupation"),
                d.path("plateSync").path("rev").asInt(0), d.path("plateSync").path("by").asText(null), whoOf(d));
    }

    private static java.util.Map<String, String> whoOf(JsonNode display) {
        java.util.Map<String, String> who = new java.util.LinkedHashMap<>();
        display.path("plateSync").path("who").fields().forEachRemaining(e -> {
            if (SYNC_KEYS.contains(e.getKey())) who.put(e.getKey(), e.getValue().asText());
        });
        return who;
    }

    private static String textOrNull(JsonNode node, String key) {
        return node.hasNonNull(key) && !node.get(key).asText().isBlank() ? node.get(key).asText() : null;
    }

    // ================================================================
    // PC 側
    // ================================================================

    /**
     * 「このお客様を iPad へ」。セッションを 1 件作り、待っている iPad をその場で起こす。
     *
     * <p>🔴 同じ端末に生きたセッションが既に在れば<b>断る</b>（409）。
     * 黙って前のを畳むと、客が車のナンバーを見に出た隙に入力が消える ——
     * 畳むかどうかは操作員が「一時中断」で決める（裁定 62-5a）。
     * DB 側も部分ユニーク索引 {@code uk_counter_session_live_per_device} が同じ不変条件を持つ。</p>
     */
    @Transactional
    public UUID request(UUID deviceId, Long operatorId, String operatorName, String pcTabKey,
                        String plateNo, Long customerId, Long slipId, String displayJson,
                        String consentVersion) {
        return request(deviceId,operatorId,operatorName,pcTabKey,plateNo,customerId,slipId,displayJson,
                consentVersion,null,null,null,null);
    }

    @Transactional
    public UUID request(UUID deviceId, Long operatorId, String operatorName, String pcTabKey,
                        String plateNo, Long customerId, Long slipId, String displayJson, String consentVersion,
                        String receptionMode, UUID verificationId, List<CounterQuickVisitService.AssessmentLine> verificationItems,
                        UUID replaceUnsignedSessionId) {
        return requestNew(deviceId,operatorId,operatorName,pcTabKey,plateNo,customerId,slipId,displayJson,consentVersion,
                receptionMode,verificationId,verificationItems,replaceUnsignedSessionId,false);
    }

    private UUID requestNew(UUID deviceId, Long operatorId, String operatorName, String pcTabKey,
                            String plateNo, Long customerId, Long slipId, String displayJson, String consentVersion,
                            String receptionMode, UUID verificationId, List<CounterQuickVisitService.AssessmentLine> verificationItems,
                            UUID replaceUnsignedSessionId, boolean restartScanner) {
        String reception=CounterQuickVisitService.mode(receptionMode);
        boolean quick=CounterQuickVisitService.QUICK.equals(reception);
        CounterQuickVisitService visit=new CounterQuickVisitService(jdbc);
        if (quick && saleDisplay(displayJson))
            throw new IllegalArgumentException("販売の受付は明細表示のみです");
        if(quick) {
            visit.requireEligible(customerId,pcTabKey,plateNo,verificationId,visit.assess(verificationItems));
            displayJson=CounterQuickVisitService.sanitizeDisplay(displayJson,(String)visit.company(customerId).get("name")).toString();
            consentVersion="counter-quick-signature-v1";
        }
        ObjectNode requestedDisplay = displayObject(displayJson);
        requestedDisplay.remove("manualSourceSessionId");
        requestedDisplay.remove(CounterManualDeclarationService.TRANSCRIPTION);
        requestedDisplay.remove(CounterContactCorrectionService.KEY);
        requestedDisplay.remove(List.of(CounterStoredFrontDocumentService.PROOF, CounterStoredFrontDocumentService.SOURCE_CONTEXT_REQUIRED));
        requestedDisplay.remove("partySelection");
        requestedDisplay.remove(List.of(CounterDocumentCustomerChoiceService.VERSION,
                CounterDocumentCustomerChoiceService.CONFIRMED_VERSION,CounterSeparateVisitorService.VISITOR,CounterSeparateVisitorService.NAME_CHOICE,CounterSeparateVisitorService.SAVED_SLIPS));
        String mode = requestedDisplay.path("mode").asText("PURCHASE");
        if (!List.of("SALE", "PURCHASE").contains(mode)) throw new IllegalArgumentException("受付の売買区分が不正です");
        requestedDisplay.put("mode", mode);
        boolean sale = "SALE".equals(mode);
        if (slipId != null) {
            List<String> types = jdbc.queryForList("SELECT COALESCE(slip_type,'PURCHASE') FROM slips WHERE id = ?", String.class, slipId);
            if (types.isEmpty()) throw new ResourceNotFoundException("伝票が見つかりません");
            if (sale != "SALE".equals(types.getFirst())) throw new IllegalStateException("受付と伝票の売買区分が異なります");
        }
        requestedDisplay.remove("restartScanner");
        requestedDisplay.remove("restartSourceSessionId");
        // 🔴 「iPad が使えなかった」印はサーバだけが書く。PC の送った JSON に混ぜて門を開けさせない（A 審 P1）
        requestedDisplay.remove(IPAD_BYPASS);
        // 🔴 「司機で直接署名」の印も同じ（Q-21）。サーバだけが旧写しの採用に成功したときに書く
        requestedDisplay.remove(DRIVER_DIRECT_SIGN);
        // 🔴 熟練モード（声を黙る）の印もサーバだけが書く（V186・下の stamp）
        requestedDisplay.remove(CounterVoiceFamiliarService.KEY);
        // PC の「今回だけ黙る」の合図（認めない人・大王 2026-11-08）。読んで消し、印はサーバが書く（下の stamp）
        boolean voiceOnce = CounterVoiceFamiliarService.takeOnce(requestedDisplay);
        // 🔴 登録番号の号码块もサーバだけが決める（屋号 PR-B2・下の stamp）
        requestedDisplay.remove(CounterInvoiceConfirmService.KEY);
        /* 🔴 本人資料の求め方（identityCheck）と係員の電話・住所の放行（contactWaiver）もサーバだけが書く（2026-10-11）。
           普通の買取で PC が明細（verificationItems）を添えていれば、快速署名と同じ assess で決める。添えていなければ鍵を書かない ＝ 厳しい側 */
        requestedDisplay.remove(List.of(CounterIdentityCheck.KEY, CounterIdentityCheck.WAIVER, ID_EXIT_REQUESTED_AT));
        if (!quick && !sale && verificationItems != null) {
            requestedDisplay.put(CounterIdentityCheck.KEY, visit.identityCheck(verificationItems));
        }
        CounterContactGate.require(jdbc, requestedDisplay, quick ? null : customerId);
        if (restartScanner) {
            requestedDisplay.put("restartScanner",true);
            requestedDisplay.remove(List.of("idDoc","idExitRoute","declared",ID_EXIT_REQUESTED_AT));
        }
        // Server-owned original PC assignment; an OCR match later must not masquerade as it.
        if (!quick) {
            if (customerId == null) requestedDisplay.putNull("pcCustomerId");
            else requestedDisplay.put("pcCustomerId", customerId);
        }
        CounterTransactionProfileService.seed(jdbc,requestedDisplay,quick?null:customerId,plateNo);
        // 熟客なら案内の声を黙る（大王 2026-10-28 草稿 v10）。快速署名・販売は案内が署名と明細だけなので判定しない
        if (!quick && !sale) CounterVoiceFamiliarService.stamp(jdbc,requestedDisplay,customerId,voiceOnce);
        else if (!sale && voiceOnce) requestedDisplay.set(CounterVoiceFamiliarService.KEY, CounterVoiceFamiliarService.onceNode());
        // 個人事業主の登録番号を客に確かめるか（初めて・番号が変わったときだけ）。快速署名・販売は資料の確認を通らない
        if (!quick && !sale) CounterInvoiceConfirmService.stamp(jdbc,requestedDisplay,customerId);
        displayJson = requestedDisplay.toString();
        if (deviceId == null) throw new IllegalArgumentException("受付端末を選んでください");
        if (operatorId == null || operatorName == null || operatorName.isBlank()) {
            throw new IllegalArgumentException("発起した操作員が特定できません");
        }
        requireUsableDevice(deviceId);
        ShiftOfDevice shift = requireShiftFor(deviceId, operatorId);
        LocalDateTime now = LocalDateTime.now(JST);
        if(replaceUnsignedSessionId!=null) replaceUnsigned(replaceUnsignedSessionId,deviceId,customerId,pcTabKey,slipId,quick,sale,now);
        releaseCollectedOn(deviceId, now);
        /* 🔴 前のお客様が確認済みで iPad に出たまま（PC がまだ「iPad を閉じる」を押していない）なら、次を渡さない。
           自動で譲ると、客が見ている明細が操作員の知らないうちに消える（大王 2026-10-06「直到 PC 关闭」）。
           PC は「前のお客様の画面を閉じて渡しますか？」で確かめてから閉じ、そのあとここへ来る */
        /* 🔴 ただし印刷を出し終えて秒読み中（再表示中）の常駐は、次のお客様へ譲る（大王 2026-11-10・裁定 253〔仮番〕
           「再表示中に次の受付 → 次のお客様が優先」）。どうせ 30 秒で閉じる画面のために次の客を止めない */
        closeCountingResidentsOn(deviceId, now);
        CounterDetailConfirmations.residentOnDeviceId(jdbc, deviceId).ifPresent(resident -> {
            throw new CounterDetailConfirmations.IpadResidentException(resident);
        });
        liveSessionOn(deviceId).ifPresent(live -> {
            throw new IllegalStateException(
                    "この受付端末は " + describe(live) + " の接客中です。"
                            + "先に「一時中断」を押すか、完了させてください");
        });

        UUID id = UUID.randomUUID();
        if(quick) visit.claim(verificationId,id);
        jdbc.update("INSERT INTO counter_sessions "
                        + "(id, device_id, operator_id, operator_name, pc_tab_key, plate_no, "
                        + " customer_id, slip_id, step, status, display_json, consent_version, "
                        + " created_at, updated_at, expires_at, shift_id, test_mode, reception_mode, verification_id) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                id, deviceId, operatorId, clip(operatorName, NAME_MAX), clip(pcTabKey, TAB_MAX),
                plateNo, customerId, slipId, sale ? "DETAILS" : quick ? "SIGNATURE" : OPENING_STEP, displayJson, consentVersion,
                now, now, saleExpiry(displayJson, now), shift.id(), "TEST".equals(shift.mode()), reception, verificationId);
        // 旧写しは、PC の今回の明確な同人確認と源版を adopt で検証してから採用する。

        log.info("counter session requested id={} device={} operator={} customer={}",
                id, deviceId, operatorId, customerId);
        wakeWaitersAfterCommit();
        return id;
    }

    /** 店員が PC で客・区分・担当者を直し、署名の前に同じ iPad の受付をそのまま渡し替えた（大王 2026-12-21「换客人不用取消重来」） */
    public static final String REPLACED_BY_PC = "REPLACED_BY_PC";
    static final String REPLACED_BY_CORPORATE_QUICK = "REPLACED_BY_CORPORATE_QUICK";
    /** {@link #outcomeOf} が iPad へ返す「渡し替えで終わった」。古い iPad はこの語を知らず、黙って待機へ戻る（＝取消の面を出さない） */
    public static final String REPLACED = "REPLACED";

    /**
     * 署名前の受付を 1 件だけ畳み、同じ取引の中で次の受付へ場所を譲る。失敗すれば畳んだことも巻き戻る。
     *
     * <p>畳んでよいのは<b>同じ端末・同じ開単タブ</b>の、署名も受け取りもまだの買取だけ。署名はその人の物なので、
     * 署名が 1 筆でも届いていれば断る（取り消しは従来の「取消」で人が決める）。
     * 書きかけの申告は取消と同じく捨てる —— 前の人の氏名・住所を次の人の受付へ残さない。</p>
     *
     * <p>快速署名への切替は従来どおり同じ客・通常の受付からだけ。通常の受付どうしは客が替わってよい。</p>
     */
    private void replaceUnsigned(UUID oldId, UUID deviceId, Long customerId, String pcTabKey, Long slipId,
                                 boolean quick, boolean sale, LocalDateTime now) {
        if (sale) throw new IllegalArgumentException("販売の受付は置き換えられません");
        jdbc.queryForList("SELECT id FROM counter_devices WHERE id=? FOR UPDATE",deviceId);
        var previous=jdbc.queryForList("SELECT customer_id,pc_tab_key,device_id,reception_mode,signed_at,collected_at,slip_id,status,display_json "
                + "FROM counter_sessions WHERE id=? FOR UPDATE",oldId);
        if(previous.isEmpty()) throw new ResourceNotFoundException("切替前の受付がありません");
        var old=previous.getFirst();
        boolean sameSeat=Objects.equals(deviceId,old.get("device_id")) && pcTabKey!=null && pcTabKey.equals(old.get("pc_tab_key"));
        boolean unsigned=old.get("signed_at")==null && old.get("collected_at")==null
                && List.of("PENDING","IN_PROGRESS","SUSPENDED").contains(old.get("status")) && !hasSignature(oldId);
        boolean allowed=quick
                ? Objects.equals(customerId,old.get("customer_id")) && "STANDARD".equals(old.get("reception_mode")) && old.get("slip_id")==null
                : !saleDisplay((String)old.get("display_json"))
                    && (old.get("slip_id")==null || (slipId!=null && slipId.equals(((Number)old.get("slip_id")).longValue())));
        if(!sameSeat || !unsigned || !allowed)
            throw new IllegalStateException(quick ? "署名済み・別の受付は快速署名へ切り替えられません"
                    : "署名済み、または別の受付のため切り替えられません。iPad の今の受付を確認してください");
        int replaced=jdbc.update("UPDATE counter_sessions SET status='CANCELLED',cancel_reason=?,"
                + DISCARD_DECLARATION_UNLESS_SIGNED + ",updated_at=? WHERE id=? AND signed_at IS NULL "
                + "AND NOT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=?)",
                quick ? REPLACED_BY_CORPORATE_QUICK : REPLACED_BY_PC,now,oldId,oldId);
        if(replaced!=1) throw new IllegalStateException("署名が届いたため受付を切り替えられません");
    }

    /** 前回の写しを今回の預かりとして複製したことの印（{@code attached_by_name}）。台帳はこれで「本日の提示なし」と見る */
    public static final String REUSED_FRONT_MARK = "前回の写しを再利用（受付）";

    private record ShiftOfDevice(UUID id, String mode, Long openedByOperatorId) {}

    /**
     * 送り先の iPad が<b>開いている回</b>に属しているか（V123・大王 2026-09-21）。テストの回の iPad は
     * <b>その回を開いた人</b>の受付しか受けない —— 大王が自宅で試す受付が店の受付と混ざらない。
     */
    private ShiftOfDevice requireShiftFor(UUID deviceId, Long operatorId) {
        List<ShiftOfDevice> rows = jdbc.query(
                "SELECT sh.id, sh.mode, sh.opened_by_operator_id FROM counter_devices d "
                        + "JOIN counter_shifts sh ON sh.id = d.shift_id AND sh.closed_at IS NULL WHERE d.id = ?",
                (rs, n) -> new ShiftOfDevice(rs.getObject("id", UUID.class), rs.getString("mode"),
                        rs.getLong("opened_by_operator_id")),
                deviceId);
        if (rows.isEmpty()) {
            throw new IllegalStateException("今日の受付がまだ始まっていません。"
                    + "「今日の受付」で営業開始を押し、OCR の端末で受付の頁を開いてください");
        }
        ShiftOfDevice shift = rows.getFirst();
        if ("TEST".equals(shift.mode()) && !java.util.Objects.equals(shift.openedByOperatorId(), operatorId)) {
            throw new IllegalStateException("この iPad は別の方のテスト用です。営業の iPad を選んでください");
        }
        return shift;
    }

    /**
     * 送り先の iPad が<b>いま本当に使える端末か</b>。
     *
     * <p>🔴 これが無いと、送れない端末を指したままの PC が
     * <b>「iPad へ送りました」と言いながら永久に何も起こさない</b>。
     * 送れない理由は<b>2 度別々に現れた</b>:</p>
     * <ul>
     *   <li><b>2026-09-15（通し検収で実際に踏んだ）</b>: PC の既定が<b>無効化済みの旧 iPad</b> を
     *       指したまま残っていた。iPad は別 id で登録されていて、帯だけが進行中になった。
     *       ADMIN はいつでも 1 台ずつ無効化できる（裁定 63-4）ので珍しい状態ではない</li>
     *   <li><b>2026-09-18（大王が実際に踏んだ）</b>: 端末は登録簿の 3 つ（在る・ACTIVE・期限内）を
     *       全部通るのに、<b>その iPad の受付画面がどこにも開いていない</b>。
     *       大王の原話「根本就没有活着的可扫描的进程，为什么还可以点击交给ipad，交给谁呢？」。
     *       iPad が誰にも開かれていない時間のほうが長いので、これも<b>普通に起きる</b></li>
     * </ul>
     *
     * <p>⚠️ 期限と心跳は<b>後端の時計</b>で見る。前端 {@code isCounterDeviceUsable} も
     * 似た判定を持つが、あれは釦を灰色にするためのもので、最終判断はここ。</p>
     *
     * <p>断るときは<b>出口を示す</b>（`guard-must-offer-an-exit`）——
     * 「使えません」で終わると、操作員はどこへ行けば直るのか判らない。</p>
     *
     * <p>⚠️ <b>投げずに答える。</b> 同じ判断を「釦を灰色にする理由」としても使うので
     * （{@code GET /counter/device-state}）、例外ではなく値で返す。
     * 投げるのは {@link #requireUsableDevice} の役。</p>
     */
    @Transactional(readOnly = true)
    public DeviceState deviceState(UUID deviceId) {
        DeviceState core = deviceStateCore(deviceId);
        /* 🔴 署名が届いた受付は<b>端末の状態と無関係に</b>載せる（大王 2026-09-26）。
           客が「送信」を押した直後に iPad の電源が落ちても、PC 側で受け取る仕事は残っている。
           未登録（UNKNOWN）のときは端末が無いので探しようが無い。 */
        if (deviceId == null || core.readiness() == DeviceReadiness.UNKNOWN) return core;
        List<SignedArrival> arrivals = signedArrivalsOn(deviceId);
        DeviceState state = arrivals.isEmpty() ? core : core.withArrivals(arrivals);
        ResidentWait wait = residentWaitOn(deviceId);
        return wait == null ? state : state.withResidentWait(wait);
    }

    /** 客が確認してから PC が閉じないまま、この分を過ぎたら PC 右上に札を出す（裁定 181 ②・大王 11-02 問答卡） */
    public static final int RESIDENT_WAIT_REMIND_MINUTES = 5;

    /**
     * 🔴 「iPad がまだ前のお客様のままです（記入待ち）」の材料（裁定 181 ②）。
     *
     * <p>確認した明細は PC が閉じるまで iPad に出たまま（{@link CounterDetailConfirmations}・裁定 66）で、
     * <b>時間では戻らない</b>。閉じるのは PC の「印刷成功」（＝特意の閉じる・10-08）と「iPad を閉じる」と日終い。
     * 係員が印刷を忘れると、次の客の前に前の客の明細が残る。iPad は変えず、PC にだけ知らせる。</p>
     *
     * <p>⚠️ 経過は<b>後端の時計（JST）</b>で数える —— PC の時計がずれていても札の出る時刻が狂わない。
     * {@code confirmed_at} はアプリが JST で書いている（{@link CounterDetailConfirmations#recordPurchase}）。</p>
     */
    private ResidentWait residentWaitOn(UUID deviceId) {
        LocalDateTime now = LocalDateTime.now(JST);
        return jdbc.query(
                // 常駐の判定は CounterDetailConfirmations.activeExists 1 か所（書き写さない）。
                // 確認し直すと前の行は invalidated になって新しい行が入る（recordPurchase）ので、常駐中の最新の確認＝今の確認
                "SELECT s.id, s.pc_tab_key, s.plate_no, "
                        + "(SELECT MAX(dc.confirmed_at) FROM counter_detail_confirmations dc WHERE dc.session_id = s.id) AS confirmed_at "
                        + "FROM counter_sessions s "
                        + "WHERE s.device_id = ? AND s.status IN ('IN_PROGRESS','COMPLETED') AND "
                        + CounterDetailConfirmations.activeExists("s.id")
                        + " ORDER BY confirmed_at DESC LIMIT 1",
                (rs, n) -> residentWaitOf(rs.getObject("id", UUID.class), rs.getString("pc_tab_key"),
                        rs.getString("plate_no"), rs.getObject("confirmed_at", LocalDateTime.class), now),
                deviceId).stream().filter(java.util.Objects::nonNull).findFirst().orElse(null);
    }

    /** 札を出すか（5 分に満たない・確認時刻が読めないなら出さない）。判断はここ 1 か所 */
    static ResidentWait residentWaitOf(UUID sessionId, String pcTabKey, String plateNo,
                                       LocalDateTime confirmedAt, LocalDateTime now) {
        if (confirmedAt == null) return null;
        long minutes = java.time.Duration.between(confirmedAt, now).toMinutes();
        return minutes < RESIDENT_WAIT_REMIND_MINUTES ? null
                : new ResidentWait(sessionId, pcTabKey, plateNo, (int) minutes);
    }

    private DeviceState deviceStateCore(UUID deviceId) {
        if (deviceId == null) {
            return new DeviceState(DeviceReadiness.UNKNOWN, null, null,
                    "この PC はまだ受付端末を選んでいません。設定 → 受付端末 で選んでください");
        }
        List<Object[]> rows = jdbc.query(
                "SELECT device_name, status, expires_at, last_seen_at "
                        + "FROM counter_devices WHERE id = ?",
                (rs, n) -> new Object[]{rs.getString("device_name"), rs.getString("status"),
                        rs.getObject("expires_at", LocalDateTime.class),
                        rs.getObject("last_seen_at", LocalDateTime.class)},
                deviceId);
        if (rows.isEmpty()) {
            return new DeviceState(DeviceReadiness.UNKNOWN, null, null,
                    "この PC に設定されている受付端末は登録されていません。"
                            + "設定 → 受付端末 で選び直してください");
        }
        Object[] row = rows.getFirst();
        String name = (String) row[0];
        String status = (String) row[1];
        LocalDateTime expiresAt = (LocalDateTime) row[2];
        LocalDateTime lastSeenAt = (LocalDateTime) row[3];
        String who = (name == null || name.isBlank()) ? "" : "（" + name + "）";
        if (!"ACTIVE".equals(status)) {
            return new DeviceState(DeviceReadiness.REVOKED, name, lastSeenAt,
                    "この受付端末" + who + " は無効化されています。"
                            + "設定 → 受付端末 で使う端末を選び直してください");
        }
        if (expiresAt != null && LocalDateTime.now(JST).isAfter(expiresAt)) {
            return new DeviceState(DeviceReadiness.EXPIRED, name, lastSeenAt,
                    "この受付端末" + who + " は当日限りの資格で、期限が切れています。"
                            + "設定 → 受付端末 で発行し直してください");
        }
        if (!isOnline(lastSeenAt)) {
            return new DeviceState(DeviceReadiness.OFFLINE, name, lastSeenAt,
                    "この受付端末" + who + " は応答していません" + lastSeenPhrase(lastSeenAt)
                            + "。iPad で受付画面を開いてから、もう一度押してください");
        }
        /* 🔴 「いま誰が iPad を使っているか」を READY のときだけ添える（大王 2026-09-20）。
           大王の原話:「我打開一個新標籤點擊這個那个传给ipad 他就会有这个红色警报……
           里头是不是应该加一个这样的连接按钮一点就到那个正在利用这个摄像头 OCR 系统的页面去了」

           占めているのが<b>どの伝票タブか</b>は {@code pc_tab_key} として V93 の最初から
           入っていた —— 読む人が居なかっただけ（memory: {@code last-hop-never-connected}）。

           🔴 <b>READY 以外には載せない。</b> 離線・失効・未登録のとき断る理由は
           「人が使っている」ではないので、そこで人の名を出すと、電源を入れるべき人が
           他人を探しに行く（memory: {@code merging-two-judgments-drops-vocabulary}）。

           🔴 <b>{@link DeviceReadiness} は増やさない。</b> 釦が灰色になる基準
           （{@code resolveCounterEntry}）も、送る前の門（{@link #requireUsableDevice}）も
           一字も動かさない —— ここは「画面が誰と言えるようにする」だけで、
           塞がっているかの最終判断は今までどおり 409 が持つ。 */
        DeviceHolder holder = liveSessionOn(deviceId)
                .map(live -> new DeviceHolder(live.pcTabKey(), live.plateNo(),
                        live.operatorName(), live.createdAt(), live.step()))
                .orElse(null);
        return new DeviceState(DeviceReadiness.READY, name, lastSeenAt, null, holder);
    }

    /**
     * 🔴 <b>時刻の比較は Java 側・JST で行う。SQL の {@code now()} を使わないこと。</b>
     *
     * <p>{@code last_seen_at} は {@code CounterDeviceService.touch} が
     * {@code LocalDateTime.now(JST)} で<b>応用側から</b>書いている。一方
     * 本番 RDS の {@code now()} は UTC（`db-default-timestamp-server-tz-trap`）なので、
     * SQL 側で {@code now() - last_seen_at} を計算すると<b>9 時間ずれ、全端末が離線になる</b> ——
     * しかも本地 PostgreSQL は JST なので<b>手元では一度も再現しない</b>。
     * 書いた時計で読む。</p>
     *
     * <p>⚠️ 心跳は<b>長ポーリングの待ち始めに 1 回だけ</b>打たれる。繋がっている iPad でも
     * 最大で待ち時間ぶん古くなるので、{@link #offlineAfterSeconds} は
     * {@link #maxLongPollMillis()} と対で決まっている ——
     * <b>片方だけ動かすと、客を捌いている最中の iPad が離線扱いになる</b>。</p>
     */
    private boolean isOnline(LocalDateTime lastSeenAt) {
        return lastSeenAt != null
                && lastSeenAt.isAfter(LocalDateTime.now(JST).minusSeconds(offlineAfterSeconds));
    }

    /** 断り文に添える「いつまで繋がっていたか」。操作員が電源かネットかを見分ける手掛かり。 */
    private static String lastSeenPhrase(LocalDateTime lastSeenAt) {
        if (lastSeenAt == null) return "（まだ一度も繋がっていません）";
        long minutes = java.time.Duration.between(lastSeenAt, LocalDateTime.now(JST)).toMinutes();
        return minutes < 1 ? "（最終応答 1 分以内）" : "（最終応答 " + minutes + " 分前）";
    }

    /**
     * 送れない理由。<b>前端はこの語で分岐する</b>（日本語の文面を突き合わせない）。
     *
     * <p>🔴 {@code UNKNOWN} は「端末を選んでいない／登録簿に無い」の両方を指す ——
     * 操作員にとっては<b>同じ出口</b>（設定 → 受付端末）なので分けない。</p>
     */
    public enum DeviceReadiness { READY, UNKNOWN, REVOKED, EXPIRED, OFFLINE }

    /**
     * @param message 断る言葉（日本語・出口つき）。{@code READY} のときだけ null
     */
    public record DeviceState(DeviceReadiness readiness, String deviceName,
                              LocalDateTime lastSeenAt, String message, DeviceHolder live,
                              List<SignedArrival> arrivals, List<IdExitRequest> idExitRequests,
                              List<CounterCompanyCheckService.CompanyCheckCue> companyChecks,
                              List<CounterPerkChoiceService.PerkChoiceCue> perkChoices,
                              ResidentWait residentWait,
                              /** PC のタブの角標（OCR iPad 流程改版 第②便・{@link CounterTabletNoticeService}）。無ければ null */
                              CounterTabletNoticeService.TabBadge tabBadge) {
        /** 断る側（READY 以外）はここを通る —— 誰が使っているかは関係が無い。 */
        public DeviceState(DeviceReadiness readiness, String deviceName,
                           LocalDateTime lastSeenAt, String message) {
            this(readiness, deviceName, lastSeenAt, message, null, null, null, null, null, null, null);
        }

        public DeviceState(DeviceReadiness readiness, String deviceName,
                           LocalDateTime lastSeenAt, String message, DeviceHolder live) {
            this(readiness, deviceName, lastSeenAt, message, live, null, null, null, null, null, null);
        }

        DeviceState withArrivals(List<SignedArrival> list) {
            return new DeviceState(readiness, deviceName, lastSeenAt, message, live, list, idExitRequests, companyChecks, perkChoices, residentWait, tabBadge);
        }

        /** 確認後 PC がまだ閉じていない受付（裁定 181 ②）。5 分に満たなければ null（Jackson non_null で消える） */
        DeviceState withResidentWait(ResidentWait wait) {
            return new DeviceState(readiness, deviceName, lastSeenAt, message, live, arrivals, idExitRequests, companyChecks, perkChoices, wait, tabBadge);
        }

        /** 「証明書がない」の札（{@code CounterNoIdCueService}）。空なら載せない（Jackson non_null で消える） */
        public DeviceState withIdExitRequests(List<IdExitRequest> list) {
            return new DeviceState(readiness, deviceName, lastSeenAt, message, live, arrivals,
                    list == null || list.isEmpty() ? null : list, companyChecks, perkChoices, residentWait, tabBadge);
        }

        /** 「会社名の確認」の札（{@code CounterCompanyCheckService}・2026-10-18）。空なら載せない */
        public DeviceState withCompanyChecks(List<CounterCompanyCheckService.CompanyCheckCue> list) {
            return new DeviceState(readiness, deviceName, lastSeenAt, message, live, arrivals, idExitRequests,
                    list == null || list.isEmpty() ? null : list, perkChoices, residentWait, tabBadge);
        }

        /** 5 万以上の特典で客が選んだもの（{@code CounterPerkChoiceService}・2026-10-25）。空なら載せない */
        public DeviceState withPerkChoices(List<CounterPerkChoiceService.PerkChoiceCue> list) {
            return new DeviceState(readiness, deviceName, lastSeenAt, message, live, arrivals, idExitRequests, companyChecks,
                    list == null || list.isEmpty() ? null : list, residentWait, tabBadge);
        }

        /** PC のタブの角標（第②便）。無ければ載せない（Jackson non_null で消える） */
        public DeviceState withTabBadge(CounterTabletNoticeService.TabBadge badge) {
            return new DeviceState(readiness, deviceName, lastSeenAt, message, live, arrivals, idExitRequests, companyChecks,
                    perkChoices, residentWait, badge);
        }

        public boolean ready() { return readiness == DeviceReadiness.READY; }
    }

    /**
     * いまその iPad を占めている受付。<b>空いていれば null</b>。
     *
     * <p>PC はこれを見て「その客のタブへ跳ぶ」釦を出す。跳べるのは
     * {@code pcTabKey} が<b>この画面に開いている伝票タブ</b>のときだけ ——
     * 別の PC・別の窓から起こされた受付はこちらの手元に無いので、
     * 釦ではなく「誰が・どの車号で・いつから」を出す
     * （memory: {@code guard-must-offer-an-exit}）。</p>
     *
     * <p>⚠️ <b>顧客名は入れない</b>（裁定 B-5）。車号と操作員名まで ——
     * 断り文（{@link #describe}）が今そうしているのと同じ線を引く。</p>
     */
    public record DeviceHolder(String pcTabKey, String plateNo,
                               String operatorName, LocalDateTime since,
                               /** IDENTITY / PROFILE / DETAILS / SIGNATURE —— PC の状態条が
                                *  「証件を読み取り中／入力中／署名中」を言い分けるため */
                               String step) {}

    /**
     * 客が署名して「送信」を押し、<b>まだ誰も受け取っていない</b>受付（大王 2026-09-26）。
     *
     * <p>PC はこれを見て、どの画面に居ても「署名が届きました」の札を出し、
     * 「受け取りへ」でそのタブへ跳ぶ。受付が COMPLETED になると {@link DeviceHolder} からは
     * 消える（iPad が空く）ので、別に数えないと PC は署名が届いたことを知る術が無い。</p>
     *
     * <p>⚠️ 顧客名は入れない（裁定 B-5）。PC は手元のタブが持っている名前を使う。</p>
     */
    public record SignedArrival(UUID sessionId, String pcTabKey, String plateNo,
                                LocalDateTime submittedAt) {}

    /** 確認後 PC が閉じていない受付 1 件（裁定 181 ②）。⚠️ 顧客名は入れない（裁定 B-5）。{@code waitedMinutes} は後端の時計で数えた経過 */
    public record ResidentWait(UUID sessionId, String pcTabKey, String plateNo, int waitedMinutes) {}

    /**
     * 客が平板で「証明書がない」を押し、操作員がまだ道を選んでいない受付（大王 10-17「照草稿做」・草稿 v2）。
     *
     * @param recommended おすすめの道（{@code STORED_COPY}／{@code CUSTOMER_INPUT}／{@code OPERATOR_INPUT}）。
     *                    印を付けるだけで、どの道も押せる
     * @param storedCopy  「前回の写しを使う」を出すか（以前に読んだ表の写しが今使える個人客）
     * ⚠️ 顧客名は入れない（裁定 B-5）。名前は PC が自分のタブから引く（署名の札と同じ）
     */
    public record IdExitRequest(UUID sessionId, String pcTabKey, String plateNo, LocalDateTime requestedAt,
                                String recommended, boolean storedCopy) {}

    /** 札を出す窓。これより古い未受取は画面の札ではなく 7 日廃棄の側で扱う */
    static final long SIGNED_ARRIVAL_WINDOW_HOURS = 12;

    private List<SignedArrival> signedArrivalsOn(UUID deviceId) {
        return jdbc.query(
                "SELECT id, pc_tab_key, plate_no, submitted_at FROM counter_sessions "
                        + "WHERE device_id = ? AND status = 'COMPLETED' AND collected_at IS NULL "
                        + "AND submitted_at >= ? ORDER BY submitted_at",
                (rs, n) -> new SignedArrival(rs.getObject("id", UUID.class),
                        rs.getString("pc_tab_key"), rs.getString("plate_no"),
                        rs.getObject("submitted_at", LocalDateTime.class)),
                deviceId, LocalDateTime.now(JST).minusHours(SIGNED_ARRIVAL_WINDOW_HOURS));
    }

    /** {@link #deviceState} の答えを例外へ変える。送る前の門はここだけ。 */
    private void requireUsableDevice(UUID deviceId) {
        DeviceState state = deviceState(deviceId);
        switch (state.readiness()) {
            case READY -> { /* 通す */ }
            // 🔴 離線は 409（状態の競合）—— 直し方が操作員の手元にある（iPad を開く）。
            //    登録簿の不備（400）とは人のすべきことが違うので、写像も分ける
            case OFFLINE -> throw new IllegalStateException(state.message());
            default -> throw new IllegalArgumentException(state.message());
        }
    }

    /** 受付条が 1.5 秒おきに読む（V74 のスキャン帯と同じ間隔）。 */
    @Transactional(readOnly = true)
    public Optional<SessionRow> find(UUID sessionId) {
        return jdbc.query(SELECT_ROW + " WHERE s.id = ?", rowMapper, sessionId)
                .stream().findFirst();
    }

    /** 保存済み伝票の表示専用回执。受付の復元・収下・顧客の再関連付けには使わない。 */
    /**
     * 保存済み伝票の表示専用回执。{@code signedAt}・{@code printTrigger}（2026-11-24）は、受付を受け取って伝票に結んだ後に
     * PC を読み込み直したときも「署名後に刷る」档の判定（自動印刷・青い合図）ができるように返す（Codex #1854 P2）。
     */
    public record DetailsReceipt(Long slipId, UUID id, String status,
                                 LocalDateTime detailsConfirmedAt, CounterDetails details,
                                 LocalDateTime signedAt, String printTrigger) {}

    @Transactional(readOnly = true)
    public Optional<DetailsReceipt> findDetailsReceipt(Long slipId) {
        if (slipId == null || slipId <= 0) return Optional.empty();
        String trigger = printTrigger();
        return jdbc.query("SELECT s.id, s.status, s.details_confirmed_at, s.signed_at, s.display_json FROM counter_sessions s "
                        + "WHERE s.slip_id = ? OR EXISTS (SELECT 1 FROM counter_session_slips css "
                        + "WHERE css.session_id = s.id AND css.slip_id = ?) "
                        + "ORDER BY s.created_at DESC, s.id DESC LIMIT 1",
                (rs, n) -> new DetailsReceipt(slipId, rs.getObject("id", UUID.class), rs.getString("status"),
                        rs.getObject("details_confirmed_at", LocalDateTime.class), detailsOf(rs.getString("display_json")),
                        rs.getObject("signed_at", LocalDateTime.class), trigger),
                slipId, slipId).stream().findFirst();
    }

    /** 受け取った受付を「まだ伝票に結び付いていない」としてタブへ戻す期間。これより前のものは捨てられた受付とみなす */
    static final long COLLECTED_RESTORE_HOURS = 12;

    /**
     * その伝票タブにぶら下がっているもの（進行中・待機中）。PC が再読込したときの受付の復元に使う。
     *
     * <p>🔴 <b>受け取ったがまだ伝票に結び付いていない受付も返す</b>（0 の決定 2026-09-27）。#389 で客が確認し終えると
     * 自動で受け取るので、「受け取った・伝票はまだ保存していない」が普通の状態になった。ここで受け取り済みを落とすと、
     * その間に PC を再読込しただけで受付が画面から消え、保存しても結び付けが走らず、<b>署名・証件の写し・申告が
     * 伝票に付かない</b>（紙の署名欄が空）。{@value #COLLECTED_RESTORE_HOURS} 時間より前に受け取った物は戻さない。</p>
     *
     * <p>並びは「受け取っていない物」が先 —— PC は先頭の 1 件を帯に出す。</p>
     */
    @Transactional(readOnly = true)
    public List<SessionRow> findLiveByTab(String pcTabKey) {
        if (pcTabKey == null || pcTabKey.isBlank()) return List.of();
        return jdbc.query(SELECT_ROW
                        + " WHERE s.pc_tab_key = ? AND s.status IN "
                        + "('PENDING','IN_PROGRESS','SUSPENDED','COMPLETED') "
                        + " AND (s.collected_at IS NULL OR (s.collected_at >= ? AND s.slip_id IS NULL "
                        + "      AND NOT EXISTS (SELECT 1 FROM counter_session_slips css WHERE css.session_id = s.id))) "
                        + " ORDER BY (s.collected_at IS NOT NULL), s.collected_at DESC NULLS FIRST, s.created_at, s.id",
                rowMapper, clip(pcTabKey, TAB_MAX), LocalDateTime.now(JST).minusHours(COLLECTED_RESTORE_HOURS));
    }

    /**
     * 🔴 受け取ったが<b>まだ伝票に結び付いていない</b>受付を、伝票タブから放す（0 の決定 2026-09-27・A の査読 #416）。
     *
     * <p>PC で伝票を消した（「新規」・リセット）とき、前の客の受付がタブに残っていると、次に保存した伝票
     * （＝次の客）へ前の客の署名・証件・申告が結び付く。{@link #findLiveByTab} が受け取り済みも返すようになったので、
     * 再読込でも戻って来る。受付の記録そのもの（署名・写し・申告）は消さず、{@code pc_tab_key} だけを外す。</p>
     *
     * <p>まだ客が触っている受付（受け取っていない）と、既に伝票に結び付いた受付には触らない。</p>
     *
     * @return 放したら true
     */
    @Transactional
    public boolean releaseFromTab(UUID sessionId) {
        return jdbc.update("UPDATE counter_sessions SET pc_tab_key = NULL, updated_at = ? "
                        + "WHERE id = ? AND collected_at IS NOT NULL AND slip_id IS NULL "
                        + "  AND NOT EXISTS (SELECT 1 FROM counter_session_slips css WHERE css.session_id = counter_sessions.id)",
                LocalDateTime.now(JST), sessionId) == 1;
    }

    /**
     * 既存 PC 入口の中断／再開／取消。旧 URL・body・ロール政策を保ち、他人の受付の操作を拒む。
     * 身元は服務端で解決した active actor のみ。本人照合と状態変更は同じ行ロックの取引内で行う。
     * 版付き復旧は自身の device／版／本人照合後に内部 lifecycle を呼ぶため、ここを経由しない。
     */
    @Transactional
    public void operateFromPc(UUID sessionId, String action, String reason, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        if (!List.of("SUSPEND", "RESUME", "CANCEL").contains(action == null ? "" : action))
            throw new IllegalArgumentException("受付の操作を確認してください");
        if ("CANCEL".equals(action) && reason != null && reason.strip().startsWith("RST:"))
            throw new IllegalArgumentException("取消理由に予約された復旧記録は使用できません");
        var rows = jdbc.queryForList("SELECT operator_id FROM counter_sessions WHERE id=? FOR UPDATE", sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        Number owner = (Number) rows.getFirst().get("operator_id");
        requireSessionOwner(actor, owner);
        switch (action) {
            case "SUSPEND" -> suspend(sessionId);
            case "RESUME" -> resume(sessionId);
            case "CANCEL" -> cancel(sessionId, reason);
            default -> throw new IllegalArgumentException("受付の操作を確認してください");
        }
        log.info("counter PC lifecycle id={} action={} by={}", sessionId, action, actor.loginCode());
    }

    /** 客が「違います（別の方です）」を押した。PC へ知らせるだけで、iPad の流れは変えない（拆単 B2-3・大王 11-04 ⑨） */
    @Transactional
    public void markSplitNotSame(UUID sessionId, UUID deviceId) {
        List<String> rows = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id=? AND device_id=? AND status='IN_PROGRESS' FOR UPDATE",
                String.class, sessionId, deviceId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("接客中の受付が見つかりません");
        ObjectNode display = displayObject(rows.getFirst());
        if (!"same".equals(display.path(CounterSplitRelayService.RESIGN_KEY).asText())) return;
        LocalDateTime now = LocalDateTime.now(JST);
        display.put(CounterSplitRelayService.NOT_SAME_KEY, now.toString());
        jdbc.update("UPDATE counter_sessions SET display_json=?,updated_at=? WHERE id=?", display.toString(), now, sessionId);
        log.info("counter split customer says not the same person session={}", sessionId);
    }

    /**
     * 一時中断。<b>内容は残したまま</b> iPad を空ける（裁定 62-5a）。
     * 客が車のナンバーを見に出たとき用で、取消とは<b>別の動作</b>。
     */
    @Transactional
    public void suspend(UUID sessionId) {
        LocalDateTime now = LocalDateTime.now(JST);
        /* 🔴 期限は<b>当日の営業終了</b>まで（大王 2026-09-26 13:3x 問答卡・Q-20260924-05 ①）。
           それを過ぎたら掃除（expireStale）が EXPIRED にする —— 同意済みの申告は残る。
           以前は中断しても起こした時の期限（10 分）のままで、車を見に出た客が戻る前に切れていた。 */
        int changed = jdbc.update(
                "UPDATE counter_sessions SET status = 'SUSPENDED', updated_at = ?, expires_at = ? "
                        + "WHERE id = ? AND status IN ('PENDING','IN_PROGRESS')",
                now, CounterSuspendDeadline.until(now, suspendBusinessEnd), sessionId);
        if (changed == 0) throw new ResourceNotFoundException("中断できる受付が見つかりません");
        log.info("counter session suspended id={}", sessionId);
    }

    /** 元のタブが閉じていても、受付そのものを確認できる。顧客資料は返さない。 */
    public record RecoverySession(UUID sessionId, String pcTabKey, Long slipId, String plateNo,
                                  String operatorName, String step, String status,
                                  LocalDateTime updatedAt, boolean canManage) {}

    public record RecoveryResult(String status, UUID restartedSessionId, String restartedStatus, LocalDateTime updatedAt) {}

    /** Uncertain mutations are resolved without returning customer declarations or signatures. */
    @Transactional(readOnly=true)
    public RecoveryResult recoveryResult(UUID sessionId, UUID deviceId, String pcTabKey, CurrentActor actor) {
        requirePcActor(actor);
        var rows = jdbc.queryForList("SELECT operator_id,status,cancel_reason,updated_at FROM counter_sessions WHERE id=? AND device_id=?",sessionId,deviceId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("この端末の受付が見つかりません");
        var old = rows.getFirst();
        Number owner=(Number)old.get("operator_id");
        requireSessionOwner(actor, owner);
        String status = (String)old.get("status"), reason = (String)old.get("cancel_reason");
        LocalDateTime updatedAt=((java.sql.Timestamp)old.get("updated_at")).toLocalDateTime();
        if (pcTabKey == null || pcTabKey.isBlank() || !"CANCELLED".equals(status) || reason == null || !reason.startsWith("RST:"))
            return new RecoveryResult(status,null,null,updatedAt);
        UUID next;
        try { next = UUID.fromString(reason.substring("RST:".length())); }
        catch (IllegalArgumentException e) { return new RecoveryResult(status,null,null,updatedAt); }
        var fresh = jdbc.queryForList("SELECT id,operator_id,status,display_json FROM counter_sessions WHERE id=? AND device_id=? AND pc_tab_key=?",next,deviceId,pcTabKey);
        if (fresh.isEmpty() || !sessionId.toString().equals(displayObject((String)fresh.getFirst().get("display_json")).path("restartSourceSessionId").asText()))
            return new RecoveryResult(status,null,null,updatedAt);
        Number nextOwner=(Number)fresh.getFirst().get("operator_id");
        if (!actor.isAdmin() && (nextOwner == null || !actor.operatorId().equals(nextOwner.longValue())))
            return new RecoveryResult(status,null,null,updatedAt);
        return new RecoveryResult(status,next,(String)fresh.getFirst().get("status"),updatedAt);
    }

    @Transactional(readOnly = true)
    public List<RecoverySession> recoverySessions(UUID deviceId, CurrentActor actor) {
        requireRecoveryActor(actor);
        return jdbc.query("SELECT id,pc_tab_key,slip_id,plate_no,operator_id,operator_name,step,status,updated_at "
                        + "FROM counter_sessions WHERE device_id=? AND collected_at IS NULL "
                        + "AND status IN ('PENDING','IN_PROGRESS','SUSPENDED') "
                        + "ORDER BY CASE WHEN status='SUSPENDED' THEN 1 ELSE 0 END,updated_at DESC",
                (rs,n) -> new RecoverySession(rs.getObject("id", UUID.class),rs.getString("pc_tab_key"),
                        (Long)rs.getObject("slip_id"),rs.getString("plate_no"),rs.getString("operator_name"),
                        rs.getString("step"),rs.getString("status"),rs.getObject("updated_at", LocalDateTime.class),
                        actor.isAdmin() || actor.operatorId().equals(rs.getObject("operator_id", Long.class))),deviceId);
    }

    /**
     * 確認した一件だけを、既存の中断・再開・終了へ渡す。車号では選ばない・タブ/顧客/証件/署名は動かさない。
     * 行ロックと更新時刻で、確認中に別の接客へ替わった便を拒む。
     */
    @Transactional
    public void recoverSession(UUID sessionId, UUID deviceId, LocalDateTime expectedUpdatedAt,
                               String action, CurrentActor actor) {
        if ("END".equals(action)) requirePcActor(actor); else requireRecoveryActor(actor);
        if (deviceId == null || expectedUpdatedAt == null || !List.of("SUSPEND","RESUME","END").contains(action == null ? "" : action))
            throw new IllegalArgumentException("復旧する受付と操作を確認してください");
        var rows = jdbc.queryForList("SELECT operator_id,status,updated_at,collected_at FROM counter_sessions "
                + "WHERE id=? AND device_id=? FOR UPDATE",sessionId,deviceId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("この端末の受付が見つかりません。再読込してください");
        var row = rows.getFirst();
        requireSessionOwner(actor, (Number) row.get("operator_id"));
        LocalDateTime actual = ((java.sql.Timestamp)row.get("updated_at")).toLocalDateTime();
        if (!expectedUpdatedAt.equals(actual) || row.get("collected_at") != null)
            throw new IllegalStateException("受付の状態が変わりました。再読込して確認してください");
        String status = (String)row.get("status");
        if ("SUSPEND".equals(action)) {
            if (!List.of("PENDING","IN_PROGRESS").contains(status))
                throw new IllegalStateException("この受付は接客中ではありません。再読込してください");
            suspend(sessionId);
            wakeWaitersAfterCommit();
        } else if ("END".equals(action)) {
            if (!List.of("PENDING","IN_PROGRESS","SUSPENDED").contains(status))
                throw new IllegalStateException("この受付は終了できません。再読込してください");
            cancel(sessionId,"RECOVERY_END");
            wakeWaitersAfterCommit();
        } else {
            requireUsableDevice(deviceId);
            try { resume(sessionId); }
            catch (org.springframework.dao.DataIntegrityViolationException e) {
                throw new IllegalStateException("この端末に別の受付が入りました。再読込してください",e);
            }
        }
        log.info("counter session recovery id={} device={} action={} by={}",sessionId,deviceId,action,actor.loginCode());
    }

    /** 一件を終了し、現在の伝票へ新しいOCR受付を作る。失敗時は終了も巻き戻す。 */
    @Transactional
    public UUID restartSession(UUID sessionId, UUID deviceId, LocalDateTime expectedUpdatedAt, CurrentActor actor,
                               String pcTabKey, String plateNo, Long customerId, Long slipId,
                               String displayJson, String consentVersion,
                               List<CounterQuickVisitService.AssessmentLine> verificationItems) {
        requireRecoveryActor(actor);
        if (pcTabKey == null || pcTabKey.isBlank() || pcTabKey.length() > TAB_MAX)
            throw new IllegalArgumentException("新しく読み取る伝票タブを確認してください");
        // recoverSession acquires the exact old session row lock and validates owner/device/version.
        recoverSession(sessionId,deviceId,expectedUpdatedAt,"END",actor);
        /* 🔴 新規受付と同じく PC の今の明細（verificationItems）を添えて本人資料の求め方（identityCheck）を決め直す（2026-10-11）。
           添えなければ鍵が無い＝厳しい側 —— 銅なし 1 万円未満の便が「読み直し」だけで電話・住所必須へ変わっていた */
        UUID next = requestNew(deviceId,actor.operatorId(),actor.name(),pcTabKey,plateNo,customerId,slipId,
                displayJson,consentVersion,null,null,verificationItems,null,true);
        // Same transaction: an uncertain POST can be resolved by reading the old session and this exact ID.
        jdbc.update("UPDATE counter_sessions SET cancel_reason=? WHERE id=?", "RST:"+next,sessionId);
        ObjectNode nextDisplay = displayObject(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,next));
        nextDisplay.put("restartSourceSessionId",sessionId.toString());
        // 読み直しの新しい受付でも、渡した時に保存済みだった伝票の控えを引き継ぐ
        JsonNode savedSlips=displayObject(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?",String.class,sessionId))
                .path(CounterSeparateVisitorService.SAVED_SLIPS);
        if(savedSlips.isArray()) nextDisplay.set(CounterSeparateVisitorService.SAVED_SLIPS,savedSlips.deepCopy());
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",nextDisplay.toString(),next);
        return next;
    }

    private static void requireRecoveryActor(CurrentActor actor) {
        if (actor == null || actor.operatorId() == null || !List.of("ADMIN","OPERATOR").contains(actor.role() == null ? "" : actor.role()))
            throw new ForbiddenOperationException("受付を復旧できる操作員を確認できませんでした");
    }

    /**
     * 担当者照合: 受付を開いた操作員本人か管理者だけが触れる。担当者の記録が無い受付（operator_id が null）は管理者だけ。
     * 🔴 受付を操作する口はここを通す（2026-11-18 まで同じ 2 行が 6 か所に書き写されていた）。
     * {@code CounterSessionServiceOwnerCheckGuardTest} が「書き写しが戻っていないか」と「6 か所が呼んでいるか」を見る。
     */
    static void requireSessionOwner(CurrentActor actor, Number owner) {
        if (!actor.isAdmin() && (owner == null || actor.operatorId().longValue() != owner.longValue()))
            throw new ForbiddenOperationException("他の操作員の受付です。担当者または管理者に確認してください");
    }

    private static void requirePcActor(CurrentActor actor) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
    }

    /** 中断からの復帰。空いていなければ断る（iPad に 2 単は出さない）。 */
    @Transactional
    public void resume(UUID sessionId) {
        SessionRow row = find(sessionId)
                .orElseThrow(() -> new ResourceNotFoundException("受付が見つかりません"));
        if (!"SUSPENDED".equals(row.status())) {
            throw new IllegalStateException("中断中の受付ではありません");
        }
        LocalDateTime now = LocalDateTime.now(JST);
        releaseCollectedOn(row.deviceId(), now);
        liveSessionOn(row.deviceId()).ifPresent(live -> {
            throw new IllegalStateException(
                    "この受付端末は " + describe(live) + " の接客中です。先に「一時中断」を押してください");
        });
        jdbc.update("UPDATE counter_sessions SET status = 'PENDING', updated_at = ?, expires_at = ? "
                        + "WHERE id = ? AND status = 'SUSPENDED'",
                now, nextExpiry(now), sessionId);
        log.info("counter session resumed id={}", sessionId);
        wakeWaitersAfterCommit();
    }

    /**
     * 取消。<b>内容は捨てる</b>（裁定 4-3）—— ただし<b>署名した申告は残す</b>（{@link #DISCARD_DECLARATION_UNLESS_SIGNED}）。
     * 中断（{@link #suspend}）と混ぜないこと。
     * 完了済みのものは取り消せない（受け取っていない申告は {@link #discardUncollected} が掃除する）。
     */
    @Transactional
    public void cancel(UUID sessionId, String reason) {
        int changed = jdbc.update(
                "UPDATE counter_sessions SET status = 'CANCELLED', cancel_reason = ?, "
                        + DISCARD_DECLARATION_UNLESS_SIGNED + ", updated_at = ? "
                        + "WHERE id = ? AND status IN ('PENDING','IN_PROGRESS','SUSPENDED')",
                clip(reason, REASON_MAX), LocalDateTime.now(JST), sessionId);
        if (changed == 0) throw new ResourceNotFoundException("取り消せる受付が見つかりません");
        log.info("counter session cancelled id={} reason={}", sessionId, reason);
    }

    /**
     * 操作員が PC で受け取った。ここを通って初めて主档へ書く資格ができる。
     * 受け取った時刻を刻むので、{@code collected_at IS NULL} が「誰も受け取っていない申告」になる。
     *
     * <h2>🔴 門は「署名が在るか」（大王裁定 2026-09-20）</h2>
     *
     * <p>段を <b>署名 → 明細</b> の順に並べ替えた（§7.2d-2）ので、{@code COMPLETED} になるのは
     * <b>客が明細まで確かめたとき</b>だけになった。ところが明細を送るのは係員で、
     * 忙しい日には送られないまま客が帰る。{@code COMPLETED} だけを門にすると、
     * その単は<b>永久に受け取れない</b> —— 証件の写しは顧客へ移らず、署名は伝票に載らない。</p>
     *
     * <p>だから門を<b>署名の有無</b>へ移した。客が署名した時点でその単の<b>法定の部分</b>は
     * 揃っている（本人確認の申告＋署名）。明細の確認はそのあとの話で、
     * 受け取りを止める理由にはならない。</p>
     *
     * <p>⚠️ {@code COMPLETED} も引き続き通す —— 署名を取らない運用（第④種・代理）でも
     * 客が送信し終えていれば受け取れる。</p>
     */
    @Transactional
    public SessionRow collect(UUID sessionId) {
        requirePurchaseSession(sessionId, null);
        new CounterQuickVisitService(jdbc).requireSessionClaim(sessionId);
        SessionRow row = find(sessionId)
                .orElseThrow(() -> new ResourceNotFoundException("受付が見つかりません"));
        // 法人の初回担当者 INSERT も会社の FK 錠を要求する。顧客 → 受付で先に押さえる。
        Long lockedCustomer = row.customerId();
        lockCustomerRows(jdbc, lockedCustomer);
        jdbc.queryForList("SELECT id FROM counter_sessions WHERE id=? FOR UPDATE", sessionId);
        CounterSeparateVisitorService.requireSignedSource(jdbc,sessionId);
        row = find(sessionId).orElseThrow(() -> new ResourceNotFoundException("受付が見つかりません"));
        if (!java.util.Objects.equals(row.customerId(), lockedCustomer))
            throw new com.scrapmetalrecycling.exception.SlipConflictException("受付のお客様が変更されました。再読込してください");
        if (!"COMPLETED".equals(row.status()) && !hasSignature(sessionId)) {
            throw new IllegalStateException("お客様がまだ署名していません");
        }
        /* 🔴 <b>終わった受付は受け取らない</b>（1.3 分診 c・2026-09-26）。前端は期限切れに「受け取る」を
           出さないが、後端は断っていなかった —— API を直接叩けば、期限切れ・取消の受付の申告と署名が
           主档と伝票へ入った。門は<b>この UPDATE の WHERE</b>に置く（読んでから書く間に掃除が割り込んでも崩れない）。
           ⚠️ COMPLETED は期限を見ない —— 客は送信し終えており、掃除も COMPLETED は落とさない。
           ⚠️ ここで「生きているうちに受け取った」が保証されるので、attachSlip は
              {@code collected_at IS NOT NULL} のままでよい（受け取ってから保存までに期限が来た便も結べる）。 */
        LocalDateTime now = LocalDateTime.now(JST);
        int changed = jdbc.update("UPDATE counter_sessions SET collected_at = ?, updated_at = ? "
                        + "WHERE id = ? AND (status = 'COMPLETED' "
                        + "  OR (status IN ('PENDING','IN_PROGRESS','SUSPENDED') AND expires_at > ?))",
                now, now, sessionId, now);
        if (changed == 0) {
            throw new IllegalStateException("この受付は期限切れか取消済みのため受け取れません");
        }
        if (!CounterQuickVisitService.QUICK.equals(new CounterQuickVisitService(jdbc).modeOf(sessionId)))
            new CounterPartyRegistrationService(jdbc).persistCollected(sessionId);
        CounterTransactionProfileService.defaultAfterCollect(jdbc,sessionId);
        return find(sessionId).orElseThrow(() -> new ResourceNotFoundException("受付が見つかりません"));
    }

    /**
     * その受付に署名が届いているか。⚠️ <b>画像の中身は見ない</b> —— 行が在れば署名済み
     * （空の署名は {@code CounterSignatureService} が受け取る前に弾く）。
     */
    private boolean hasSignature(UUID sessionId) {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM counter_signatures WHERE session_id = ?", Integer.class, sessionId);
        return n != null && n > 0;
    }

    // ================================================================
    // iPad 側（設備通路）
    // ================================================================

    /**
     * 長ポーリングで待っている間の<b>引き取りだけ</b>。
     *
     * <p>🔴 {@code REQUIRES_NEW} —— {@link #request} の afterCommit から呼ばれるので、
     * 既定の伝播だと引き取りの UPDATE が commit 済みの取引へ相乗りして巻き戻る。
     * ⚠️ <b>このクラスの中から呼ばないこと</b>（自己呼び出しはプロキシを通らず伝播が効かない）。</p>
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Optional<ClaimedSession> claimPending(UUID deviceId) {
        LocalDateTime now = LocalDateTime.now(JST);
        closeDueResidents(deviceId, null, now);
        releasePrintedSalesOn(deviceId, now, false);
        releaseSettledPurchases(deviceId, now);
        List<String> pendingDisplay = jdbc.queryForList("SELECT display_json FROM counter_sessions "
                + "WHERE device_id = ? AND status IN ('PENDING','IN_PROGRESS') AND expires_at > ? "
                + "ORDER BY created_at LIMIT 1 FOR UPDATE", String.class, deviceId, now);
        LocalDateTime claimExpiry = pendingDisplay.isEmpty() ? nextExpiry(now) : saleExpiry(pendingDisplay.getFirst(), now);
        // ⚠️ 時刻は now() ではなくアプリが渡す（RDS は UTC）
        List<ClaimedSession> claimed = jdbc.query(
                // 🔴 画面が客の前に出た瞬間から数え直す（PENDING→IN_PROGRESS の 1 回だけ）。
                //    再読込で同じ受付を拾い直すときは延ばさない（置きっぱなしの iPad が受付を生かし続けない）
                "UPDATE counter_sessions SET expires_at = CASE WHEN status = 'PENDING' THEN ? ELSE expires_at END, "
                        + "status = 'IN_PROGRESS', updated_at = ? "
                        + "WHERE id = (SELECT id FROM counter_sessions "
                        // 🔴 `IN_PROGRESS` も拾う —— <b>同じ端末のものだけ</b>。
                        //    iPad が再読込された日（電池切れ・Safari の再起動・客の誤タッチ）に
                        //    PENDING しか見ないと、その受付は DB で IN_PROGRESS のまま
                        //    <b>画面のどこからも到達不能</b>になり、部分ユニーク索引が端末を
                        //    塞ぎ続けるので操作員が手で取り消すまで次の客を出せない。
                        //    2026-09-15 の実機検収で実際に踏んだ（画面は待機、DB は IN_PROGRESS）。
                        // ⚠️ `device_id = ?` が効いているので、他の端末の接客は絶対に拾わない。
                        //    拾えるのは「自分が担当している 1 件」だけ（裁定 B-12）
                        + "            WHERE device_id = ? AND status IN ('PENDING','IN_PROGRESS') "
                        + "              AND expires_at > ? "
                        // 進行中を先に返す（再接続はその 1 件の続きであって、新しい客ではない）
                        + "            ORDER BY (status = 'IN_PROGRESS') DESC, created_at "
                        + "            LIMIT 1 FOR UPDATE SKIP LOCKED) "
                        + "RETURNING id, step, display_json, consent_version, expires_at, reception_mode, verification_id, test_mode",
                (rs, n) -> new ClaimedSession(
                        rs.getObject("id", UUID.class), rs.getString("step"),
                        rs.getString("display_json"), rs.getString("consent_version"),
                        rs.getObject("expires_at", LocalDateTime.class), rs.getString("reception_mode"),rs.getObject("verification_id",UUID.class),rs.getObject("test_mode",Boolean.class)),
                claimExpiry, now, deviceId, now);
        if (claimed.isEmpty()) return confirmedResident(deviceId);
        return claimed.stream().findFirst();
    }

    /**
     * 🔴 確認済みで iPad に出ているはずの買取（COMPLETED）を、iPad が再読込・再接続したときに戻す
     * （大王 2026-10-06「直到 PC 关闭」・総司令: 刷新・重連しても常駐画面へ戻る）。
     * 行は更新しない（読むだけ）。段は「明細」で返す —— DB の step は DONE だが、iPad が明細の頁
     * （確認済み・待機中）を出すには DETAILS を名乗らせる。閉じられた確認・古くなった確認は戻さない。
     * 販売は IN_PROGRESS のままなので、上の通常の引き取りが同じ働きをする。
     */
    private Optional<ClaimedSession> confirmedResident(UUID deviceId) {
        List<ClaimedSession> rows = jdbc.query(
                "SELECT id, display_json, consent_version, expires_at, reception_mode, verification_id, test_mode "
                        + "FROM counter_sessions s WHERE s.device_id = ? AND s.status = 'COMPLETED' AND "
                        + CounterDetailConfirmations.activeExists("s.id") + " ORDER BY s.created_at DESC LIMIT 1",
                (rs, n) -> new ClaimedSession(
                        rs.getObject("id", UUID.class), CounterStep.DETAILS.name(),
                        rs.getString("display_json"), rs.getString("consent_version"),
                        rs.getObject("expires_at", LocalDateTime.class), rs.getString("reception_mode"),
                        rs.getObject("verification_id", UUID.class), rs.getObject("test_mode", Boolean.class)),
                deviceId);
        return rows.stream().findFirst();
    }

    /**
     * 受け取った受付に<b>伝票を結び付ける</b>（V94）。
     *
     * <p>署名は伝票を保存する<b>前</b>に済むので、伝票 id は後から入る。
     * これを通さないと {@code counter_signatures.slip_id} が永久に NULL のままで、
     * <b>三連票に署名が刷られない</b>（列は在るのに書き手が居ない形）。</p>
     *
     * <p>購入は<b>受け取り済み（collected）の受付だけ</b>。受け取る前に結ぶと、
     * 操作員がまだ中身を見ていない申告が伝票の事実になる。販売の表示専用受付は申告を持たず、
     * 固定モードと正式伝票の SALE が一致するときだけ、受け取りなしで結ぶ。</p>
     */
    @Transactional
    public void attachSlip(UUID sessionId, Long slipId) { attachSlip(sessionId,slipId,false); }

    public boolean isCorporateQuick(UUID sessionId) {
        return CounterQuickVisitService.QUICK.equals(new CounterQuickVisitService(jdbc).modeOf(sessionId));
    }

    @Transactional
    public void attachSlip(UUID sessionId,Long slipId,boolean replaceVisitVerification) {
        attachSlip(sessionId,slipId,replaceVisitVerification,null);
    }

    @Transactional
    public void attachSlip(UUID sessionId,Long slipId,boolean replaceVisitVerification, com.scrapmetalrecycling.dto.CurrentActor replacementActor) {
        if (slipId == null) throw new IllegalArgumentException("伝票が指定されていません");
        // 顧客統合／申告補完と同じ「顧客 → 伝票 → 受付」。先に受付を握ると主档補完と循環待ちになる。
        Long lockedCustomer = lockCustomersBeforeSlip(jdbc, slipId, null);
        // 保存と同じ順序で最初に伝票をロック。品目を検査してから金額/分類が替わる隙間を作らない。
        jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE",slipId);
        requireLockedSlipCustomer(jdbc, slipId, lockedCustomer);
        requireMatchingSlipMode(sessionId, slipId);
        boolean sale = isSaleSession(sessionId);
        boolean quick=isCorporateQuick(sessionId);
        if(quick) {
            CounterQuickVisitService visit=new CounterQuickVisitService(jdbc);
            var heads=jdbc.queryForList("SELECT customer_id,plate_no,slip_type,total_amount FROM slips WHERE id=?",slipId);
            if(heads.isEmpty()) throw new ResourceNotFoundException("伝票が見つかりません");
            var head=heads.getFirst();
            var lines=jdbc.queryForList("SELECT product_name,category,tax_material_classification,amount FROM slip_items WHERE slip_id=?",slipId);
            List<com.scrapmetalrecycling.entity.SlipItem> saved=lines.stream().map(row-> {
                var item=new com.scrapmetalrecycling.entity.SlipItem(); item.setProductName((String)row.get("product_name"));
                item.setCategory((String)row.get("category")); item.setTaxMaterialClassification((String)row.get("tax_material_classification")); return item;
            }).toList();
            visit.requireSaved(sessionId,((Number)head.get("customer_id")).longValue(),(String)head.get("plate_no"),
                    (String)head.get("slip_type"),saved,((Number)head.get("total_amount")).longValue());
        }
        // 🔴 P0 A（大王 2026-10-10）: 待認の受付は、PC が誰かを決めるまで伝票へ結ばない（決めた後は通常どおり）
        CounterPendingIdentityService.requireDecided(jdbc, sessionId);
        refuseSlipOfAnotherPerson(sessionId, slipId);
        CounterSeparateVisitorService.requireAttachedSlip(jdbc,sessionId,slipId);
        refuseSlipOfAnotherCustomerInGroup(sessionId, slipId);
        // 🔴 <b>顧客もここで確定させる</b>（便6）。伝票が決まった瞬間が、この接客で
        //    「誰と取引したか」が動かなくなる時点 —— 新しいお客様は受付を始めた時には
        //    まだ存在しておらず、{@code counter_sessions.customer_id} は NULL のままだから。
        //    伝票側を優先する（操作員が途中で別のお客様へ付け替えた場合、
        //    実際に金が動いたのは伝票のほう）。
        //    🔴 {@code slip_id} は<b>1 枚目のまま</b>（V124）。続きの 2 枚目で上書きすると 1 枚目が受付から外れ、
        //    1 枚目の再印刷で署名欄が空になる。何枚目でも引けるのは {@code counter_session_slips}（{@link #sessionForSlip}）
        LocalDateTime now = LocalDateTime.now(JST);
        int changed = jdbc.update(
                "UPDATE counter_sessions SET slip_id = COALESCE(slip_id, ?), "
                        + "customer_id = COALESCE("
                        + "  (SELECT s.customer_id FROM slips s WHERE s.id = ?), customer_id), "
                        + "updated_at = ? "
                        // 🔴 受け取った後で操作員が取り消した受付は結ばない（A の #301 審査）。
                        //    取消は IN_PROGRESS にも効くので、collected_at だけでは見分けられない。
                        //    ⚠️ EXPIRED は結ぶ —— 掃除は受け取り後の IN_PROGRESS も落とすので、断ると署名が伝票に載らない
                        + "WHERE id = ? AND ((? AND status IN ('PENDING','IN_PROGRESS') AND expires_at > ?) "
                        + "OR (NOT ? AND collected_at IS NOT NULL AND status <> 'CANCELLED'))",
                slipId, slipId, now, sessionId, sale, now, sale);
        if (changed == 0) {
            throw new ResourceNotFoundException("受け取り済みの受付が見つかりません");
        }
        if (!sale) new CounterQuickVisitService(jdbc).snapshot(sessionId,slipId,replaceVisitVerification,replacementActor);
        /* 束へ 1 行（V124）。同じ伝票をもう一度結んでも増えない（前端の再送・保存のたびの結び直し）。
           🔴 別の受付に結ばれていた伝票は<b>今の受付へ移す</b>（後勝ち）—— V124 以前の「最後の署名を刷る」と同じ答え。
           seq の採番が競らないのは、上の UPDATE がこの受付の行を押さえているから */
        jdbc.update(
                "INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                        + "VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM counter_session_slips "
                        + "               WHERE session_id = ?), ?) "
                        + "ON CONFLICT (slip_id) DO UPDATE SET session_id = EXCLUDED.session_id, "
                        + "  seq = EXCLUDED.seq, attached_at = EXCLUDED.attached_at "
                        + "WHERE counter_session_slips.session_id <> EXCLUDED.session_id",
                sessionId, slipId, sessionId, now);
        markTestSlip(sessionId, slipId);
        if (sale) return; // 販売は証件・署名・担当者の登録を行わない。
        recordSlipVisitor(sessionId, slipId);
        /*
         * 🔴 <b>法人なら「今日は誰が来たか」をここで名簿へ残す</b>（便5・2026-09-20）。
         *
         * <p>金属盗対策法（解釈運用基準 第7の8）は、法人と取引するとき<b>実際に取引の任に
         * 当たっている自然人</b>の記録を求めている。表も画面も 2026-08 から在ったのに、
         * カウンター導線から一度も書かれておらず、本番の名簿は <b>0 行</b>だった ——
         * 最も来る法人は直近 1 年で 312 回来ている。「作った層の隣へ渡す 1 ホップ」が
         * 落ちていた形で、例外もテスト失敗も出ないまま機能が一度も起きていなかった。</p>
         *
         * <p>掛ける場所がここなのは、<b>伝票が決まった瞬間＝誰と取引したかが動かなくなる時点</b>
         * だから。受付の開始時では顧客がまだ居らず、署名の時では伝票がまだ無い。</p>
         *
         * <p>⚠️ 失敗しても投げない（recorder の中で握る）。記録は取引の付帯物であり、
         * ここで止めると<b>合規のための記録が商売そのものを止める</b>。</p>
         */
        /* 🔴 <b>これもコミットの後</b>（2026-09-20・便1 のデッドロックと同じ根）。
           recorder は {@code REQUIRES_NEW} の別トランザクションなので、
           この UPDATE がまだコミットされていない間は<b>古い customer_id を読む</b> ——
           「伝票から顧客を確定させた」ばかりの、その確定が見えない。
           ⚠️ 幸い recorder は counter_sessions を<b>読むだけ</b>なので固まりはしないが、
           <b>黙って間違った答えを出す</b>ぶん、固まるより悪い。 */
        if(!quick) afterCommit(() -> corporateContactRecorder.recordIfCorporate(sessionId));
    }

    /**
     * 🔴 <b>伝票に「本次来た人」を残す</b>（多人多車 PR1・V160・裁定 2026-10-15/16）。名義（{@code slips.customer_id}）とは別の列。
     *
     * <ul>
     *   <li>個人: 証件で一意に確かめた人（identity_resolution が ONE）だけ {@code visitor_customer_id} へ。
     *       手選びだけ・証件なしは書かない（推測で人を確定しない）</li>
     *   <li>法人: 確かめた司机の担当者（{@link #resolveHandoverContact}）を {@code visitor_contact_id} へ。
     *       司机の個人档案は作らない</li>
     *   <li>別の方が来店（SEPARATE_VISITOR・10-03）の受付は<b>書かない</b>（A の車に数えない・B の档案も作らない）</li>
     * </ul>
     *
     * <p>結ぶたびに一度消して決め直す（後勝ち・別の受付へ移した伝票に前の来店者を残さない）。
     * 決まらなければ両方 NULL のまま通す —— 来店者の記録で保存・印刷を止めない（10-10「宁可错也不能挡営業」）。
     * 過去の伝票は回填しない。</p>
     */
    private void recordSlipVisitor(UUID sessionId, Long slipId) {
        // 後勝ち: 同じ伝票を別の受付へ結び直したら、前の受付が書いた来店者は消してから決め直す
        // （A の受付で書いた人が、別の方が来店した受付へ移した後も A の車に数えられないように）
        jdbc.update("UPDATE slips SET visitor_customer_id = NULL, visitor_contact_id = NULL WHERE id = ? "
                + "AND (visitor_customer_id IS NOT NULL OR visitor_contact_id IS NOT NULL)", slipId);
        if (CounterSeparateVisitorService.separate(jdbc, sessionId)) return;
        var heads = jdbc.queryForList("SELECT s.customer_id, c.name, c.customer_kind, c.invoice_registration "
                + "FROM slips s JOIN customers c ON c.id = s.customer_id WHERE s.id = ?", slipId);
        if (heads.isEmpty()) return;   // 顧客の無い伝票は来店者も決められない
        var head = heads.getFirst();
        long slipCustomer = ((Number) head.get("customer_id")).longValue();
        boolean corporate = com.scrapmetalrecycling.util.CustomerCategoryResolver.isCorporate((String) head.get("customer_kind"),
                (String) head.get("name"), (String) head.get("invoice_registration"));
        if (corporate) {
            Long contactId;
            try {
                contactId = resolveHandoverContact(sessionId, null);
            } catch (IllegalStateException e) {
                return;   // 司机をスキャンしていない法人単・担当者が決まらない: 両方 NULL（止めない）
            }
            if (contactId == null) return;
            jdbc.update("UPDATE slips SET visitor_contact_id = ?, visitor_customer_id = NULL WHERE id = ?", contactId, slipId);
            return;
        }
        var rows = jdbc.queryForList("SELECT identity_resolution FROM counter_sessions WHERE id = ?", sessionId);
        if (rows.isEmpty()) return;
        Long verified = CounterIdentityBinder.verifiedCustomerId((String) rows.getFirst().get("identity_resolution"));
        // refuseSlipOfAnotherPerson が別人の伝票を既に断っているので通常は一致する。万一ずれたら書かない
        if (verified == null || verified != slipCustomer) return;
        jdbc.update("UPDATE slips SET visitor_customer_id = ?, visitor_contact_id = NULL WHERE id = ?", verified, slipId);
    }

    /**
     * 🔴 <b>テストの回の受付なら、結んだ伝票と「この受付の後で作られた」顧客に印を付ける</b>
     * （V123・草稿 G Q1: 出納帳・税理士 CSV・統計から除く目印）。
     *
     * <p>顧客は<b>受付より後に作られた物だけ</b>。前から居た客（本物）へテストの受付を結んでも、
     * その客をテスト扱いにはしない —— 真の客の記録を消しかけた 2026-09-20 の逆向きの事故を作らない。</p>
     */
    private void markTestSlip(UUID sessionId, Long slipId) {
        int marked = jdbc.update("UPDATE slips SET is_test = TRUE WHERE id = ? AND EXISTS "
                + "(SELECT 1 FROM counter_sessions cs WHERE cs.id = ? AND cs.test_mode)", slipId, sessionId);
        if (marked == 0) return;
        jdbc.update("UPDATE customers c SET is_test = TRUE FROM slips s, counter_sessions cs "
                + "WHERE s.id = ? AND c.id = s.customer_id AND cs.id = ? AND c.created_at >= cs.created_at",
                slipId, sessionId);
        log.info("counter test mark slip={} session={}", slipId, sessionId);
    }

    /** テストの回の受付で iPad が預けた証件の写しに印を付ける（営業の回なら何もしない） */
    @Transactional
    public void markIntakeIfTest(UUID sessionId, long intakeId) {
        jdbc.update("UPDATE customer_id_document_intake SET is_test = TRUE WHERE id = ? AND EXISTS "
                + "(SELECT 1 FROM counter_sessions cs WHERE cs.id = ? AND cs.test_mode)", intakeId, sessionId);
    }

    /**
     * 🔴 <b>証件で確かめた人を、別の顧客の伝票へ結ばない</b>（1.3 独審 HOLD・2026-09-25）。
     *
     * <p>{@link #attachSlip} の UPDATE は「伝票側を優先」で受付の客を書き換える。付け替えた相手が
     * 操作員の選び直しなら正しいが、<b>証件の氏名＋証件住所で一意に確かめた客</b>（identity_resolution が ONE）
     * を別人の伝票で上書きすると、続く署名の結び付けと写しの引き渡しがその別人へ行き、写しは
     * <b>別人が持っていた本人の写しを上書きする</b>（{@code CustomerIdDocumentIntakeService.attach} の
     * {@code ON CONFLICT (customer_id, side)}）。同名なら画面の氏名の食い違い表示も鳴らない。
     * 認人は証件（裁定 71-1）。</p>
     *
     * <p>判断そのものは {@link #verifiedOtherPerson}（「受け取る」の書き戻しと同じ 1 本）。</p>
     */
    private void refuseSlipOfAnotherPerson(UUID sessionId, Long slipId) {
        Long slipCustomerId = jdbc.queryForList(
                "SELECT customer_id FROM slips WHERE id = ?", Long.class, slipId)
                .stream().filter(java.util.Objects::nonNull).findFirst().orElse(null);
        // 受付が無ければ下の UPDATE が 404 で名乗る。顧客の無い伝票は受付の客を書き換えない（下の COALESCE）
        Long verified = verifiedOtherPerson(jdbc, sessionId, slipCustomerId);
        if (verified != null) throw new CounterIdentityMismatchException(verified, slipCustomerId);
    }

    /** 実在する伝票だけに結ぶ。顧客 NULL は合法。存在確認から書込みまで削除を防ぐ。 */
    static void requireExistingSlip(JdbcTemplate jdbc, Long slipId) {
        if (slipId == null || jdbc.queryForList("SELECT id FROM slips WHERE id = ? FOR KEY SHARE",
                Long.class, slipId).isEmpty()) {
            throw new ResourceNotFoundException("伝票が見つかりません");
        }
    }

    /**
     * 🔴 <b>1 回の署名を別の客の伝票へ使い回さない</b>（V124・続き伝票）。
     *
     * <p>受付に既に別の伝票が結ばれていれば、その受付の客は 1 枚目で決まっている。2 枚目以降が
     * 別の客（または顧客の無い伝票）なら 409 —— 通すと、上の UPDATE が受付の客を書き換え、
     * 1 枚目の客の署名が別の客の伝票に刷られる。同じ伝票の結び直しは通す。</p>
     */
    private void refuseSlipOfAnotherCustomerInGroup(UUID sessionId, Long slipId) {
        Boolean othersAttached = jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM counter_session_slips WHERE session_id = ? AND slip_id <> ?)",
                Boolean.class, sessionId, slipId);
        if (!Boolean.TRUE.equals(othersAttached)) return;
        List<Long> sessionCustomer = jdbc.query(
                "SELECT customer_id FROM counter_sessions WHERE id = ? FOR UPDATE",
                (rs, n) -> rs.getObject("customer_id", Long.class), sessionId);
        Long slipCustomer = jdbc.queryForList(
                "SELECT customer_id FROM slips WHERE id = ?", Long.class, slipId)
                .stream().filter(java.util.Objects::nonNull).findFirst().orElse(null);
        if (sessionCustomer.isEmpty()) return;   // 受付が無ければ UPDATE が 404 で名乗る
        if (slipCustomer == null || !slipCustomer.equals(sessionCustomer.getFirst())) {
            throw new IllegalStateException("この受付の署名は別のお客様の伝票に結ばれています。続きの伝票は同じお客様でしか結べません");
        }
    }

    /**
     * その伝票のための受付（V124）—— <b>「伝票 → 受付」を引く唯一の入口</b>。
     *
     * <p>🔴 {@code counter_sessions.slip_id} で引かない。あの列は 1 枚目しか持たないので、
     * 続きの 2 枚目以降は<b>例外もなく</b>「受付なし」になる（署名欄が空・台帳に申告が無い）。</p>
     */
    public Optional<UUID> sessionForSlip(Long slipId) {
        return sessionForSlip(jdbc, slipId);
    }

    /**
     * {@link #sessionForSlip(Long)} の本体。{@code static} なのは、受付のサービスを注入しない読み手
     * （法定台帳・本人確認書）からも<b>同じ 1 本</b>を呼ぶため（{@link #verifiedOtherPerson} と同じ作法）。
     */
    public static Optional<UUID> sessionForSlip(JdbcTemplate jdbc, Long slipId) {
        if (slipId == null) return Optional.empty();
        return jdbc.query("SELECT session_id FROM counter_session_slips WHERE slip_id = ?",
                (rs, n) -> rs.getObject("session_id", UUID.class), slipId).stream().findFirst();
    }

    /** 法人の便で実際に取引に来た担当者（{@link #contactForSlip}）。生年月日は申告に在るときだけ */
    public record SlipContact(String name, String birthDate) {}

    /**
     * その伝票の取引に来た担当者 —— 伝票 PDF の「担当：○○ 様」と本人確認書の「法人来店者」が<b>同じ答え</b>を読む
     * ための唯一の入口（1.1 と 2026-09-26 に口径を揃えた）。
     *
     * <ul>
     *   <li>氏名: 客が iPad で確かめた {@code declared.contact.name} → 無ければ受付の預かり（証件）の OCR の {@code name}</li>
     *   <li>生年月日: {@code declared.contact.birthDate}（OCR からは取らない）</li>
     *   <li>受付は {@link #sessionForSlip}（続き伝票の 2 枚目以降も同じ担当者）。送信済み（COMPLETED）の受付だけ ——
     *       法定台帳の申告（{@code SlipLegalLedgerService}）と同じ条件</li>
     * </ul>
     *
     * @return 氏名が取れなければ空（個人の便・受付を使わなかった便も空）
     */
    public Optional<SlipContact> contactForSlip(Long slipId) {
        return contactForSlip(jdbc, slipId);
    }

    /** {@link #contactForSlip(Long)} の本体（本人確認書の「法人来店者」がこれを呼ぶ） */
    public static Optional<SlipContact> contactForSlip(JdbcTemplate jdbc, Long slipId) {
        Optional<UUID> session = sessionForSlip(jdbc, slipId);
        if (session.isEmpty()) return Optional.empty();
        List<String[]> rows = jdbc.query(
                "SELECT s.submitted_json, i.ocr_json::text AS ocr FROM counter_sessions s "
                        + "LEFT JOIN customer_id_document_intake i ON i.id = s.intake_id "
                        + "WHERE s.id = ? AND s.status = 'COMPLETED'",
                (rs, n) -> new String[]{rs.getString("submitted_json"), rs.getString("ocr")}, session.get());
        if (rows.isEmpty()) return Optional.empty();
        String name = null, birthDate = null;
        try {
            if (rows.getFirst()[0] != null) {
                com.fasterxml.jackson.databind.JsonNode contact =
                        OCR_JSON.readTree(rows.getFirst()[0]).path("declared").path("contact");
                name = textOrNull(contact.path("name"));
                birthDate = textOrNull(contact.path("birthDate"));
            }
            if (name == null && rows.getFirst()[1] != null) {
                name = textOrNull(OCR_JSON.readTree(rows.getFirst()[1]).path("name"));
            }
        } catch (Exception e) {
            // 壊れた JSON でも紙は出す（担当者の行が出ないだけ）
            log.warn("counter: could not read the contact for slip={} reason={}", slipId, e.getClass().getSimpleName());
        }
        return name == null ? Optional.empty() : Optional.of(new SlipContact(name, birthDate));
    }

    private static String textOrNull(com.fasterxml.jackson.databind.JsonNode n) {
        if (n == null || !n.isTextual()) return null;
        String s = n.asText().trim();
        return s.isEmpty() ? null : s;
    }

    /** 顧客行の錠は常に ID 昇順。受付や伝票の錠を取るより前に、同じ取引内で呼ぶ。 */
    static void lockCustomerRows(JdbcTemplate jdbc, Long... customerIds) {
        java.util.Arrays.stream(customerIds).filter(java.util.Objects::nonNull).distinct().sorted()
                .forEach(id -> jdbc.queryForList("SELECT id FROM customers WHERE id=? FOR UPDATE", id));
    }

    /**
     * 伝票の現在客と変更先を先に押さえる。ここでは伝票をロックしないため、呼び手は伝票の錠を取った後に
     * 顧客を再読する。待ち中に第三の客へ変わっていたら錠を追加せず 409 で再読を求める。
     */
    static Long lockCustomersBeforeSlip(JdbcTemplate jdbc, Long slipId, Long requestedCustomer) {
        Long current = slipCustomer(jdbc, slipId);
        lockCustomerRows(jdbc, current, requestedCustomer);
        return current;
    }

    private static Long slipCustomer(JdbcTemplate jdbc, Long slipId) {
        var customers = jdbc.queryForList("SELECT customer_id FROM slips WHERE id = ?", Long.class, slipId);
        if (customers.isEmpty()) throw new ResourceNotFoundException("伝票が見つかりません");
        return customers.getFirst();
    }

    static void requireLockedSlipCustomer(JdbcTemplate jdbc, Long slipId, Long expectedCustomer) {
        if (!java.util.Objects.equals(slipCustomer(jdbc, slipId), expectedCustomer))
            throw new com.scrapmetalrecycling.exception.SlipConflictException("伝票のお客様が変更されました。再読込してください");
    }

    /**
     * 🔴 <b>受付の中身（署名・写し・申告）を、証件で確かめた人とは別の顧客へ書かない</b> —— その<b>唯一の判断</b>。
     * 伝票への結び付け（{@link #attachSlip}）と、「受け取る」の書き戻し（{@code CustomerService} の
     * {@code fillDeclaredFields}・{@code updatePlateDetails}。2026-09-25 本地 E2E ①）が呼ぶ。
     *
     * <p>⚠️ 別人の証拠にするのは ONE だけ。操作員が先に選んで送った受付（引き当てを走らせない）・
     * NOT_FOUND・AMBIGUOUS・受付が見つからない は、書き先を操作員の選択に任せる。</p>
     *
     * <p>⚠️ 顧客統合は受付の customer_id を統合先へ移すが JSON の id は旧いまま —— どちらと同じでも通す
     * （前端 {@code counterVerifiedCustomerConflict} と同じ口径）。</p>
     *
     * <p>⚠️ {@code FOR UPDATE}: 収下済みでも段を進められる受付では、引き当て（binder）が同じ行を書く。
     * 読んでから書くまでの間に ONE が割り込まないよう、<b>呼び出し側の取引の間</b>は行を押さえる ——
     * だから必ず書き込みと同じ取引の中で呼ぶ。{@code static} なのは顧客のサービスからも同じ判断を呼ぶため
     * （受付のサービスごと注入すると、顧客の書き込みが受付の常駐処理まで抱え込む）。</p>
     *
     * @param writeTo これから受付の中身を書く顧客。null（顧客の無い伝票）は誰へも書かないので通す
     * @return 名乗る顧客番号（受付の今の客、無ければ証件の人）。書いてよければ null
     */
    static Long verifiedOtherPerson(JdbcTemplate jdbc, UUID sessionId, Long writeTo) {
        CounterIdentityBinder.requireCurrentOperatorChoice(jdbc,sessionId);
        if(CounterSeparateVisitorService.separate(jdbc,sessionId)) {
            long account=CounterSeparateVisitorService.requireCurrent(jdbc,sessionId).path("accountId").asLong();
            return writeTo!=null && writeTo==account ? null : account;
        }
        List<VerifiedVisit> visits = jdbc.query(
                "SELECT customer_id, identity_resolution, display_json FROM counter_sessions WHERE id = ? FOR UPDATE",
                (rs, n) -> new VerifiedVisit(rs.getObject("customer_id", Long.class),
                        CounterIdentityBinder.verifiedCustomerId(rs.getString("identity_resolution")),
                        confirmedPartyOf(rs.getString("display_json"))),
                sessionId);
        if (visits.isEmpty()) return null;
        VerifiedVisit visit = visits.getFirst();
        // A confirmed transaction company is not the scanned driver's personal customer account.
        if (visit.partyCustomerId() != null)
            return writeTo == null || writeTo.equals(visit.partyCustomerId()) ? null : visit.partyCustomerId();
        if (visit.verifiedCustomerId() == null) return null;
        if (writeTo == null
                || writeTo.equals(visit.verifiedCustomerId())
                || writeTo.equals(visit.sessionCustomerId())) return null;
        return visit.sessionCustomerId() != null ? visit.sessionCustomerId() : visit.verifiedCustomerId();
    }

    /** 受付の今の客と、証件で一意に確かめた客（無ければ null）。 */
    private record VerifiedVisit(Long sessionCustomerId, Long verifiedCustomerId, Long partyCustomerId) {}

    /**
     * 「この受付で預かった写しを、この顧客へ移す」ために要る材料（便6）。
     *
     * <p>🔴 <b>これが無いと、客が読ませた証件は預かりに置き去りになる。</b>
     * 列も {@code attach()} も V77 の時点で在ったのに、<b>呼ぶ人が居なかった</b> ——
     * 例外も出ず、テストも落ちず、機能だけが一度も起きない形。</p>
     *
     * @return 顧客と預かりが<b>両方</b>揃っているときだけ値が入る
     */
    @Transactional
    public void requireSeparateVisitorWriter(UUID sessionId,String tab) {
        CounterSeparateVisitorService.requireHttpWriter(jdbc,sessionId,tab);
    }
    /**
     * PC のタブが渡す時点で既に保存していた伝票を受付に控える（本番 No.102801・No.102310）。
     * 控えが無いと、本次の来店者になったときに署名を結べない。控えられなくても受付は止めない。
     */
    @Transactional
    public void noteHandoffSlips(UUID sessionId,List<Long> slipIds) {
        CounterSeparateVisitorService.recordHandoffSlips(jdbc,sessionId,slipIds);
    }
    public Optional<IdDocumentHandover> idDocumentHandover(UUID sessionId) {
        if (sessionId == null) return Optional.empty();
        if(CounterSeparateVisitorService.separate(jdbc,sessionId)) return Optional.empty();
        /*
         * 🔴 <b>「顧客が付いていない」を「移す物が無い」と一緒にしない</b>（2026-09-19）。
         *
         * <p>以前は WHERE に {@code customer_id IS NOT NULL} を混ぜていたので、
         * <b>預かりは在るのに顧客が付いていない</b>受付は 0 行になり、呼び出し側からは
         * 「移す写しが無かった＝正常」と見分けが付かなかった。画面は当然何も言わない。
         * 本番に預かりが 27 件たまっていたのに誰も気付かなかったのは、この 1 行が理由。</p>
         *
         * <p>だから<b>預かりが在るか</b>だけで引き、顧客の有無は呼び出し側が理由として名乗る。</p>
         */
        List<IdDocumentHandover> rows = jdbc.query(
                "SELECT customer_id, intake_id, operator_id, operator_name FROM counter_sessions "
                        + "WHERE id = ? AND intake_id IS NOT NULL",
                (rs, n) -> new IdDocumentHandover(
                        (Long) rs.getObject("customer_id"), rs.getLong("intake_id"),
                        (Long) rs.getObject("operator_id"), rs.getString("operator_name")),
                sessionId);
        return rows.stream().findFirst();
    }

    /**
     * 再読込で PC の担当者 ref が消えても、法人来店者の写しを会社枠へ落とさない。
     * この窓口受付の引き渡しだけに適用する。会社自体の証明を登録する一般の口は変えない。
     * 候補の所属と今回の申告を照合するだけで、人を推測したり新規作成したりしない。
     */
    @Transactional(readOnly = true)
    public Long resolveHandoverContact(UUID sessionId, Long requestedContactId) {
        var rows = jdbc.queryForList("SELECT customer_id, submitted_json, display_json FROM counter_sessions WHERE id = ?", sessionId);
        if (rows.isEmpty()) throw new IllegalStateException("COUNTER_SESSION_NOT_FOUND");
        var row = rows.getFirst();
        JsonNode submitted;
        JsonNode display;
        try {
            submitted = row.get("submitted_json") == null ? OCR_JSON.createObjectNode()
                    : OCR_JSON.readTree((String) row.get("submitted_json"));
            display = row.get("display_json") == null ? OCR_JSON.createObjectNode()
                    : OCR_JSON.readTree((String) row.get("display_json"));
        } catch (Exception e) {
            throw new IllegalStateException("COUNTER_CONTACT_UNREADABLE");
        }
        JsonNode declared = submitted.path("declared");
        boolean corporate = "CORPORATE".equals(declared.path("party").asText())
                || "CORPORATE".equals(display.path("partyKind").asText());
        if (!corporate) return requestedContactId;
        JsonNode contact = declared.path("contact");
        Long declaredId = contact.path("id").canConvertToLong() && contact.path("id").asLong() > 0
                ? contact.path("id").asLong() : null;
        Long displayId = display.path("contact").path("id").canConvertToLong()
                && display.path("contact").path("id").asLong() > 0 ? display.path("contact").path("id").asLong() : null;
        Long candidate = requestedContactId != null ? requestedContactId : declaredId != null ? declaredId : displayId;
        if (candidate == null || (declaredId != null && !candidate.equals(declaredId))
                || (displayId != null && !candidate.equals(displayId))) {
            throw new IllegalStateException("COUNTER_CONTACT_REQUIRED");
        }
        // 受付の途中で司機が合併されていたら、受付に残った吸収側の id ではなく残した方を返す（裁定 168〔仮番〕）。
        // 名と生年月日は吸収側の行のまま照らす（客が名乗ったのはその人）
        var contacts = jdbc.queryForList("SELECT name, birth_date, COALESCE(merged_into_contact_id, id) AS keeper "
                        + "FROM customer_contacts WHERE id = ? AND customer_id = ?",
                candidate, row.get("customer_id"));
        if (contacts.size() != 1) throw new IllegalStateException("COUNTER_CONTACT_WRONG_CUSTOMER");
        var stored = contacts.getFirst();
        String declaredName = textOrNull(contact.path("name"));
        String declaredBirth = textOrNull(contact.path("birthDate"));
        // 旧字体・異体字（髙/高・﨑/崎…）は同じ人。司機の直接署名・自動確認と同じ口径（CounterDocumentMatch.nameKey・Q-20261009-05 D）。
        // 鍵が空（数字・記号だけの名）は「名が無い」扱い —— 名の無い担当者と空同士で一致させない（A の指摘 P3）
        String declaredKey = declaredName == null ? "" : com.scrapmetalrecycling.util.CounterDocumentMatch.nameKey(declaredName);
        if (declaredKey.isEmpty() || !declaredKey.equals(com.scrapmetalrecycling.util.CounterDocumentMatch.nameKey((String) stored.get("name")))
                || (declaredBirth != null && stored.get("birth_date") != null
                    && !declaredBirth.equals(stored.get("birth_date").toString()))) {
            throw new IllegalStateException("COUNTER_CONTACT_DIFFERENT_PERSON");
        }
        return ((Number) stored.get("keeper")).longValue();
    }


    /**
     * その端末が<b>いま接客中の</b>受付の車号を返す（便6の写し取り込みの前置き）。
     *
     * <p>預かりは顧客が決まっていないので、手掛かりは車号だけ（V77 の設計そのもの）。
     * ここで端末と受付の対応を確かめておくことで、写しを保存してから
     * 「その受付は自分のものではなかった」と判る事態を避ける。</p>
     *
     * <p>操作員も一緒に返す。iPad 自身は誰でもないので、<b>写しを預かった責任者は
     * この受付を iPad へ送った操作員</b>とするのが素直（監査にその名前が残る）。</p>
     *
     * @throws ResourceNotFoundException その端末が接客中でない・別端末の受付
     */
    public LiveContext liveContext(UUID sessionId, UUID deviceId) {
        requirePurchaseSession(sessionId, deviceId);
        new CounterQuickVisitService(jdbc).refusePersonal(sessionId,deviceId);
        if (sessionId == null || deviceId == null) {
            throw new ResourceNotFoundException("接客中の受付が見つかりません");
        }
        List<LiveContext> rows = jdbc.query(
                "SELECT plate_no, operator_id, operator_name FROM counter_sessions "
                        + "WHERE id = ? AND device_id = ? AND status = 'IN_PROGRESS'",
                (rs, n) -> new LiveContext(
                        blankToNull(rs.getString("plate_no")),
                        (Long) rs.getObject("operator_id"),
                        rs.getString("operator_name")),
                sessionId, deviceId);
        if (rows.isEmpty()) {
            throw new ResourceNotFoundException("接客中の受付が見つかりません");
        }
        return rows.getFirst();
    }

    /**
     * The upload transaction locks customer -> session -> current intake BEFORE saving any new bytes.
     * Legacy first scans remain compatible; an existing adopted source requires exact capture-time context.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void requireDocumentSourceContext(UUID sessionId,UUID deviceId,DocumentSourceContext expected) {
        var initial=jdbc.queryForList("SELECT customer_id FROM counter_sessions WHERE id=? AND device_id=? AND status='IN_PROGRESS'",sessionId,deviceId);
        if(initial.isEmpty()) throw new ResourceNotFoundException("接客中の受付が見つかりません");
        Long customer=(Long)initial.getFirst().get("customer_id");
        lockCustomerRows(jdbc,customer);
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? AND device_id=? AND status='IN_PROGRESS' FOR UPDATE",sessionId,deviceId);
        if(rows.isEmpty()) throw new ResourceNotFoundException("接客中の受付が見つかりません");
        var row=rows.getFirst();
        if(!Objects.equals(customer,row.get("customer_id"))) throw documentSourceChanged();
        var display=displayObject((String)row.get("display_json"));
        boolean adopted=display.hasNonNull(CounterStoredFrontDocumentService.PROOF);
        boolean guarded=adopted || display.path(CounterStoredFrontDocumentService.SOURCE_CONTEXT_REQUIRED).asBoolean();
        if(guarded && (!(row.get("expires_at") instanceof java.sql.Timestamp expires)
                || !expires.toLocalDateTime().isAfter(LocalDateTime.now(JST))
                || !"PROFILE".equals(row.get("step")) || row.get("signed_at")!=null
                || row.get("consent_agreed_at")!=null || row.get("submitted_at")!=null || row.get("collected_at")!=null
                || row.get("slip_id")!=null
                || Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=?) OR EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,sessionId,sessionId))))
            throw documentSourceChanged();
        if(expected==null){
            if(guarded) throw documentSourceChanged();
            return;
        }
        Long current=(Long)row.get("intake_id");
        if(guarded && expected.testMode()==null) throw documentSourceChanged();
        if(expected.intakeId()==null || expected.intakeId()<0
                || !Objects.equals(expected.intakeId(),current==null?0L:current)
                || (expected.testMode()!=null && expected.testMode()!=Boolean.TRUE.equals(row.get("test_mode"))))
            throw documentSourceChanged();
        var seed=display.path(CounterTransactionProfileService.SEED);
        if(!Objects.equals(expected.accountSelectionVersion(),seed.path("accountSelectionVersion").asText(null))
                || !Objects.equals(expected.vehicleVersion(),seed.path("vehicleVersion").asText(null)))
            throw documentSourceChanged();
        if(current!=null){
            var intake=jdbc.queryForList("SELECT sha256 FROM customer_id_document_intake WHERE id=? FOR UPDATE",current);
            if(intake.isEmpty()) throw documentSourceChanged();
            String version=Objects.toString(intake.getFirst().get("sha256"),null);
            if(adopted){
                var proof=CounterStoredFrontDocumentService.validatedRescanSource(jdbc,row,expected);
                version=proof.path("newIntakeVersion").asText();
                if(expected.testMode()==null || expected.testMode()!=proof.path("testMode").asBoolean()
                        || !"PROFILE".equals(row.get("step")) || row.get("signed_at")!=null
                        || row.get("consent_agreed_at")!=null || row.get("submitted_at")!=null || row.get("collected_at")!=null
                        || row.get("slip_id")!=null
                        || Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=?) OR EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,sessionId,sessionId)))
                    throw documentSourceChanged();
            }
            if(expected.sourceVersion()==null || !expected.sourceVersion().equals(version)) throw documentSourceChanged();
        } else if(expected.sourceVersion()!=null) throw documentSourceChanged();
    }
    private static CustomerIdDocumentService.IdDocumentException documentSourceChanged() {
        return new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT,"COUNTER_SOURCE_CHANGED",
                "資料が更新されました。最新の資料を確認し、必要ならもう一度読み取ってください");
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v;
    }

    /**
     * 客が iPad で読ませた証件の預かりを、この受付に結ぶ（便6）。
     *
     * <p>顧客が決まっていなくても結べる —— 預かりはまさに<b>顧客未定の写し</b>のための
     * 置き場（V77）。顧客が決まったら {@code attach} が正式な写しへ移し、
     * 読み取り結果もそのまま引き継がれる。</p>
     *
     * <p>⚠️ <b>上書きしてよい。</b>客が撮り直すたびに新しい預かり行が積まれるので
     * （あちらは意図して上書きしない）、受付が指すのは<b>最後に読ませた 1 枚</b>。
     * 古い行は消さない —— 人が見て捨てる。</p>
     *
     * <p>⚠️ 端末を条件に入れる。設備資格で他人の受付に写しを結べてはいけない。</p>
     */
    @Transactional
    public void attachIntake(UUID sessionId, UUID deviceId, long intakeId) {
        attachIntake(sessionId,deviceId,intakeId,null);
    }

    @Transactional
    public void attachIntake(UUID sessionId,UUID deviceId,long intakeId,DocumentSourceContext expected) {
        requireDocumentSourceContext(sessionId,deviceId,expected);
        requirePurchaseSession(sessionId, deviceId);
        var currentVisit=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? AND device_id=? FOR UPDATE",sessionId,deviceId);
        if(!currentVisit.isEmpty() && CounterSeparateVisitorService.separate(currentVisit.getFirst()))
            CounterDocumentCustomerChoiceService.requireChoiceProfileEditable(jdbc,currentVisit.getFirst());
        new CounterQuickVisitService(jdbc).refusePersonal(sessionId,deviceId);
        Object previousIntake = currentVisit.isEmpty() ? null : currentVisit.getFirst().get("intake_id");
        boolean newDocument = !(previousIntake instanceof Number p && p.longValue() == intakeId);
        int changed = jdbc.update(
                // 客が証件を読ませた ＝ 操作。無操作タイムアウトを延ばす（大王 2026-09-26）
                "UPDATE counter_sessions SET intake_id = ?, updated_at = ?, expires_at = ? "
                        + "WHERE id = ? AND device_id = ? AND status = 'IN_PROGRESS'",
                intakeId, LocalDateTime.now(JST), nextExpiry(LocalDateTime.now(JST)), sessionId, deviceId);
        if (changed == 0) {
            throw new ResourceNotFoundException("接客中の受付が見つかりません");
        }
        ObjectNode display = displayObject(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id=?", String.class, sessionId));
        if (display.hasNonNull(CounterStoredFrontDocumentService.PROOF))
            display.put(CounterStoredFrontDocumentService.SOURCE_CONTEXT_REQUIRED, true);
        display.remove(CounterStoredFrontDocumentService.PROOF);
        /* 🔴 係員の放行（contactWaiver: 無電話・無住所・氏名の目視確認）は<b>その時の証件の人</b>に押した物（2026-10-11）。
           別の証件を読み直したら捨てる —— 甲に押した「無電話」が乙の申告へ「X が放行」と写っていた。
           同じ写しの再送（intake_id が同じ）では捨てない。消えたら PC に放行の口がまた出る（出口は残る） */
        boolean waiverDropped = newDocument && display.remove(CounterIdentityCheck.WAIVER) != null;
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",display.toString(),sessionId);
        if (waiverDropped) wakeWaitersAfterCommit();
        if (display.has("partySelection")) {
            display.remove(java.util.List.of("partySelection", "partyKind", "company", "contact",CounterSeparateVisitorService.VISITOR,CounterSeparateVisitorService.NAME_CHOICE));
            jdbc.update("UPDATE counter_sessions SET display_json=?,submitted_json=NULL,customer_id=NULL,identity_resolution=NULL WHERE id=?",
                    display.toString(), sessionId);
        }
    }

    /**
     * iPad が予填に使う「たったいま読ませた証件」の読み取り結果（便6）。
     *
     * <h2>🔴 旧電話・車牌は証件の氏名と住所が一意に合う場合だけ</h2>
     *
     * <p>裁定 23（客が iPad で見るのは 氏名・住所・電話・明細・合計 の 5 つ）と
     * 裁定 22（年齢は証件から静かに算出し、客には見せない）に従う。
     * <b>証件番号・生年月日・有効期限は載せない</b> —— 読めてはいるが、
     * 客の画面に出す理由が無い。期限切れの判定は PC 側が自分の口で読む。</p>
     *
     * <p>フリガナも返さない。OCR は読まないし（{@code OcrFields} に無い）、
     * こちらで自動生成する決まりだから（裁定 21-2）。</p>
     *
     * @return 写しがまだ無ければ {@code status="NONE"}。読み取り中は {@code "PENDING"}
     */
    public IntakeReading readingFor(UUID sessionId, UUID deviceId) {
        if (sessionId == null || deviceId == null) return IntakeReading.none();
        if (isSaleSession(sessionId)) return IntakeReading.none();
        List<IntakeReading> rows = jdbc.query(
                "SELECT i.id AS intake_id, i.sha256 AS intake_sha256, i.ocr_status, i.ocr_json, s.customer_id, s.display_json, s.submitted_json, s.plate_no "
                        + "FROM counter_sessions s "
                        + "JOIN customer_id_document_intake i ON i.id = s.intake_id "
                        + "WHERE s.id = ? AND s.device_id = ? AND s.status = 'IN_PROGRESS'",
                (rs, n) -> {
                    IntakeReading read = reading(rs.getString("ocr_status"), rs.getString("ocr_json"));
                    var profile = returningProfileOf(identityBinder, read.status(), rs.getString("ocr_json"),
                            rs.getString("submitted_json"), (Long) rs.getObject("customer_id"),
                            rs.getString("display_json"), rs.getString("plate_no"));
                    ReturningPrefill prefill = profile
                            .map(p -> {
                                // 住所の頼み方は個人だけ（法人の担当者の行の住所は会社の所在地）
                                var reminder = p.contactId() == null
                                        ? CounterAddressReminder.of(jdbc, p.customerId(), sessionId)
                                        : new CounterAddressReminder.State(false, false);
                                return new ReturningPrefill(p.phone(), p.companyPhone(), p.plateRegion(), p.plateClass(),
                                        p.plateKana(), p.plateNo(), p.occupation(), p.address(),
                                        reminder.onFile(), reminder.skippedLastTime());
                            }).orElse(null);
                    return new IntakeReading(read.status(), read.name(), read.address(), prefill,
                            rs.getLong("intake_id"), rs.getString("intake_sha256"));
                },
                sessionId, deviceId);
        return rows.isEmpty() ? IntakeReading.none() : rows.getFirst();
    }

    /**
     * 平板の回填の客（{@link #readingFor}）: 証件で一意 → PC が挂けた客 → 車号の補助、の順で 1 人。
     *
     * <p>🔴 平板の「お店に登録があります」（{@link ReturningPrefill#addressOnFile}）と、確認頁の門が住所の空を許すか
     * （{@link #returningAddressOnFile}・大王 2026-10-11）は<b>同じ客</b>を見なければならない —— 平板が「頼まない」と
     * 言った住所をサーバが断ると、PC にも放行の口が出ず客が行き止まる。だから 1 か所に置く。</p>
     */
    static java.util.Optional<CounterIdentityService.ReturningProfile> returningProfileOf(CounterIdentityBinder binder,
            String readStatus, String ocrJson, String submittedJson, Long customerId, String displayJson, String plateNo) {
        /* 🔴 回填の規則は CounterDocumentMatch（大王 2026-09-25 19:2x）: 証件の生年月日が一致し、
           番号・氏名の部分一致・住所＋姓か名のどれか。氏名は客が直した申告（無ければ OCR）を使う
           （本番 13:56 は OCR が「ムヒ」、19:13 は姓の 1 字だけ —— どちらも完全一致では外れた）。
           生年月日と番号は画面へは渡さない。 */
        com.scrapmetalrecycling.util.CounterDocumentMatch.Probe probe = "DONE".equals(readStatus)
                ? com.scrapmetalrecycling.util.IdDocumentOcrJson.probe(ocrJson, CounterIdentityBinder.readDeclared(submittedJson).name())
                : null;
        var profile = probe == null || !probe.hasMaterial()
                ? java.util.Optional.<CounterIdentityService.ReturningProfile>empty()
                : binder.returningProfile(probe, customerId, displayJson);
        /* 🔴 証件で一意に当たらなくても、PC が既に客を挂けていればその主档から電話・職業を出す
           （大王 2026-09-27 09:2x「第二次再也不需要了」・本番 09:18 は控えの無い客で空だった）。 */
        if (profile.isEmpty() && customerId != null) {
            profile = binder.attachedProfile(probe, customerId, displayJson);
        }
        /* 🔴 車号の補助（大王 2026-09-27 14:1x「智能的结合车号，加姓名…再加上地址的相似度」）: 生年月日が読めない・
           控えが無い老客でも、同じ車号の客に 氏名＋住所 で 1 人だけ当たれば電話・職業を出す。
           PC が客を挂けていない受付だけ（挂けていれば上の attachedProfile が正）。 */
        if (profile.isEmpty() && customerId == null && probe != null) {
            profile = binder.plateAssistProfile(probe, CounterVisitPlate.of(plateNo, displayJson), displayJson);
        }
        return profile;
    }

    /**
     * 🔴 平板が「お店に登録があります」と出して住所を頼まない受付か（{@link #readingFor} の {@code addressOnFile} と同じ判定）。
     * 本人確認が要る受付で住所の空を許す出口の 1 つ（大王 2026-10-11「主档に住所がある老客」）。読むだけ。
     * 証件の写しが無い受付は平板も回填しないので偽。
     */
    static boolean returningAddressOnFile(JdbcTemplate jdbc, UUID sessionId) {
        var rows = jdbc.queryForList("SELECT i.ocr_status, i.ocr_json, s.customer_id, s.display_json, s.submitted_json, s.plate_no "
                + "FROM counter_sessions s JOIN customer_id_document_intake i ON i.id = s.intake_id WHERE s.id = ?", sessionId);
        if (rows.isEmpty()) return false;
        var row = rows.getFirst();
        return returningProfileOf(new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)),
                reading((String) row.get("ocr_status"), (String) row.get("ocr_json")).status(), (String) row.get("ocr_json"),
                (String) row.get("submitted_json"), row.get("customer_id") instanceof Number id ? id.longValue() : null,
                (String) row.get("display_json"), (String) row.get("plate_no"))
                .filter(p -> p.contactId() == null)
                .map(p -> CounterAddressReminder.of(jdbc, p.customerId(), sessionId).onFile())
                .orElse(false);
    }

    /**
     * 預かりが<b>読めた</b>か。平板が確認頁へ進む条件（{@code DONE} かつ {@code readingIsEmpty} でない）と同じ口径で、
     * 予填と同じ {@link #reading} を通す（判定を 2 つ作らない）。読めなかった・空だった・まだ走っている・無い は偽
     */
    static boolean intakeRead(String ocrStatus, String ocrJson) {
        IntakeReading read = reading(ocrStatus, ocrJson);
        return "DONE".equals(read.status()) && (read.name() != null || read.address() != null);
    }

    /**
     * 預かりが<b>読み終わって、読めなかった</b>か（{@code FAILED}・{@code SKIPPED}・{@code DONE} だが氏名も住所も無い）。
     * 🔴 <b>読み取り中（{@code PENDING}）は偽</b> —— 数秒後に読めるかもしれない。読み取り中を「読めなかった」に数えると、
     * 道を選んだ瞬間に外れて、後から読めた証件が受付から消える（A 審査 #886）。止まった読み取りは
     * {@code IdDocumentOcrService.recoverStalled} が拾い直すので、読み取り中は必ずいつか終わる。
     */
    static boolean intakeFinishedUnread(String ocrStatus, String ocrJson) {
        if ("FAILED".equals(ocrStatus) || "SKIPPED".equals(ocrStatus)) return true;
        return "DONE".equals(ocrStatus) && !intakeRead(ocrStatus, ocrJson);
    }

    /** 結び付いた預かりがまだ読み取り中か（道を断るとき「待てば通る」と言い分けるため） */
    static boolean attachedIntakeReading(JdbcTemplate jdbc, Object intakeId) {
        if (!(intakeId instanceof Number id)) return false;
        return jdbc.query("SELECT ocr_status FROM customer_id_document_intake WHERE id = ?",
                (rs, n) -> "PENDING".equals(rs.getString("ocr_status")), id.longValue()).stream().findFirst().orElse(false);
    }

    /** 道を断る前に言う一言（読み取り中なら待てば通る） */
    static final String INTAKE_STILL_READING = "お客様の証明書を読み取り中です。読み取りが終わってからもう一度押してください";

    /**
     * 結び付いた預かり（{@code intake_id}）が<b>道を塞ぐ</b>か —— 読めた、または読み取り中。
     * 無い・読み終わって読めなかった は偽（手入力・代理入力・旧写しの道を通す）。外すかどうか（{@link #detachUnreadIntake}）と同じ口径
     */
    static boolean attachedIntakeHolds(JdbcTemplate jdbc, Object intakeId) {
        if (!(intakeId instanceof Number id)) return false;
        return jdbc.query("SELECT ocr_status, ocr_json FROM customer_id_document_intake WHERE id = ?",
                (rs, n) -> !intakeFinishedUnread(rs.getString("ocr_status"), rs.getString("ocr_json")), id.longValue())
                .stream().findFirst().orElse(false);
    }

    /**
     * 🔴 <b>読めなかった預かりを受付から外す</b>（2026-10-17「証明書がない」第二便）。
     *
     * <p>客が一度置いて読めなかった預かりは、その時点で受付に結び付く。そのまま操作員が
     * 「客が書く／代わりに打つ／前回の写し」を選ぶと、下流（手入力の判定・代理入力・旧写しの採用）は
     * どれも「この受付には今回の証件が在る」と見て道を断る —— 本番で「証明書がない」が通らなかったのと同じ形。
     * 読めなかった預かりは本人確認の材料ではないので、道を選んだその時に外す（預かりの行そのものは残す）。</p>
     *
     * <p>⚠️ <b>読めた</b>預かりは外さない —— 読み取れた事実が最優先（{@code resolveCounterIdFace}）。
     * <b>読み取り中</b>も外さない（{@link #intakeFinishedUnread}）。読み終わって読めなかったと判った後の次の送信で外れる。</p>
     *
     * @return 外したか
     */
    static boolean detachUnreadIntake(JdbcTemplate jdbc, UUID sessionId) {
        // ⚠️ findFirst() は null の要素で落ちる（預かりの無い受付が普通）—— 一覧の先頭を直接見る
        List<Object> found = jdbc.query("SELECT intake_id FROM counter_sessions WHERE id = ?",
                (rs, n) -> rs.getObject("intake_id"), sessionId);
        Object intakeId = found.isEmpty() ? null : found.getFirst();
        if (!(intakeId instanceof Number id) || attachedIntakeHolds(jdbc, id)) return false;
        return jdbc.update("UPDATE counter_sessions SET intake_id = NULL, updated_at = ? WHERE id = ? AND intake_id = ?",
                LocalDateTime.now(JST), sessionId, id.longValue()) > 0;
    }

    private static IntakeReading reading(String status, String ocrJson) {
        if (!"DONE".equals(status) || ocrJson == null) {
            return new IntakeReading(status == null ? "NONE" : status, null, null);
        }
        try {
            JsonNode node = OCR_JSON.readTree(ocrJson);
            // ⚠️ 欄を<b>名指しで</b> 2 つだけ取る。node をそのまま返すと、
            //    エンジンが項目を足した日に証件番号が黙って iPad へ流れる。
            return new IntakeReading("DONE", text(node, "name"), text(node, "address"));
        } catch (Exception e) {
            // 読み取りは成功しているのに JSON が壊れている。予填を諦めるだけで受付は止めない
            log.warn("counter: could not read the OCR result for prefill sessionId={}", "(hidden)");
            return new IntakeReading("DONE", null, null);
        }
    }

    private static String text(JsonNode node, String field) {
        JsonNode v = node.get(field);
        if (v == null || v.isNull()) return null;
        String s = v.asText();
        return s == null || s.isBlank() ? null : s;
    }

    /**
     * PC が iPad へ<b>見せる内容</b>を差し替える（明細を送る・氏名住所を送る）。
     *
     * <p>🔴 <b>客に見せてよいものだけ</b>を入れる（裁定 B-5）。主档の住所・電話を
     * 積むと、人違いのまま他人の情報が iPad に出る。入れてよいのは
     * 「本次の証件から読んだ値」と「いま打っている伝票の明細」だけ。</p>
     *
     * <p>⚠️ 生きている受付にだけ効く。終わった受付へ書けてしまうと、
     * 客がもう見ていない画面の内容を後から書き換えられることになる。</p>
     */
    @Transactional
    public void updateDisplay(UUID sessionId,String displayJson) { updateDisplay(sessionId,displayJson,null); }

    @Transactional
    public void updateDisplay(UUID sessionId,String displayJson,List<CounterQuickVisitService.AssessmentLine> verificationItems) {
        if(isCorporateQuick(sessionId)) {
            var rows=jdbc.queryForList("SELECT customer_id,pc_tab_key,plate_no,verification_id FROM counter_sessions WHERE id=?",sessionId);
            if(rows.isEmpty()) throw new ResourceNotFoundException("この受付はすでに終了しています");
            var row=rows.getFirst(); CounterQuickVisitService visit=new CounterQuickVisitService(jdbc);
            visit.requireForSession(((Number)row.get("customer_id")).longValue(),(String)row.get("pc_tab_key"),(String)row.get("plate_no"),
                    row.get("verification_id")==null?null:(UUID)row.get("verification_id"),visit.assess(verificationItems),sessionId);
        }
        LocalDateTime now = LocalDateTime.now(JST);
        List<String[]> rows = jdbc.query(
                "SELECT status, display_json FROM counter_sessions WHERE id = ? "
                        + "AND status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED') FOR UPDATE",
                (rs, n) -> new String[]{rs.getString("status"), rs.getString("display_json")}, sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("この受付はすでに終了しています");
        String status = rows.getFirst()[0];
        /* 🔴 車牌の窓（{@link #updatePlate}）を一度でも使った受付では、車牌の 3 鍵の正本はそちら。
           明細を送る PC はまだ客の直しを取り込む前の古い値を積んでいることがあるので、今の正本で差し替える
           （大王 2026-09-27 09:3x「两边录入」）。一度も使っていなければ今までどおり PC の値が通る。 */
        boolean quick=CounterQuickVisitService.QUICK.equals(new CounterQuickVisitService(jdbc).modeOf(sessionId));
        if(quick) displayJson=CounterQuickVisitService.sanitizeDisplay(displayJson,
                displayObject(rows.getFirst()[1]).path("company").path("name").asText()).toString();
        ObjectNode incoming = displayObject(keepPlateCanonical(rows.getFirst()[1], displayJson));
        // 客が OCR で直した会社名を、まだ旧名を積んでいる PC の送信で戻さない（2026-10-18 会社名の確認）
        CounterCompanyCheckService.keepCorrectedName(displayObject(rows.getFirst()[1]), incoming);
        // PC の再読込でローカルの担当者 ref は失われる。明細だけの更新で本受付の担当者を消さない。
        // 明示的な contact（null を含む）は従来どおり採用し、個人受付へは引き継がない。
        ObjectNode previous = displayObject(rows.getFirst()[1]);
        CounterStoredFrontDocumentService.preserveServerProof(jdbc,
                jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE",sessionId),incoming);
        if (!incoming.has("idExitRoute") && previous.has("idExitRoute")) incoming.set("idExitRoute",previous.get("idExitRoute"));
        keepWeighingItems(previous, incoming);
        // 「客が書く／代わりに打つ」を選んだ便: 読めなかった預かりが道を塞がないよう外す（読めた証件は残る）
        if (idExitRouteOf(incoming.toString()) != null) detachUnreadIntake(jdbc, sessionId);
        // T3b ③「証明書がない」の印は server だけが書く —— PC の送った値は捨て、今の値を残す
        incoming.remove(ID_EXIT_REQUESTED_AT);
        if (previous.has(ID_EXIT_REQUESTED_AT)) incoming.set(ID_EXIT_REQUESTED_AT, previous.get(ID_EXIT_REQUESTED_AT));
        String fixedMode = previous.path("mode").asText("PURCHASE");
        if (incoming.hasNonNull("mode") && !fixedMode.equals(incoming.path("mode").asText()))
            throw new IllegalStateException("受付の売買区分は変更できません。受付を送り直してください");
        if (previous.has("mode")) incoming.set("mode", previous.get("mode"));
        else incoming.remove("mode");
        for (String control : List.of("restartScanner","restartSourceSessionId","manualSourceSessionId",
                CounterManualDeclarationService.TRANSCRIPTION,CounterContactCorrectionService.KEY,
                CounterDocumentCustomerChoiceService.VERSION,CounterDocumentCustomerChoiceService.CONFIRMED_VERSION,
                CounterSeparateVisitorService.VISITOR,CounterSeparateVisitorService.NAME_CHOICE,CounterSeparateVisitorService.SAVED_SLIPS,
                CounterTransactionProfileService.SEED,CounterTransactionProfileService.CHOICE,"transactionProfileContext",
                IPAD_BYPASS,DRIVER_DIRECT_SIGN,CounterIdentityCheck.WAIVER,CounterSignatureRevision.DISPLAY_KEY,
                CounterSplitRelayService.RESIGN_KEY,CounterSplitRelayService.NOT_SAME_KEY,
                CounterCompanyCheckService.KEY,CounterPerkChoiceService.KEY,CounterVoiceFamiliarService.KEY,
                CounterVoiceFamiliarService.ONCE_KEY,CounterInvoiceConfirmService.KEY,IPAD_RESHOWN_AT)) {
            incoming.remove(control);
            if (previous.has(control)) incoming.set(control,previous.get(control));
        }
        /* 🔴 本人資料の求め方はサーバだけが決める（2026-10-11）。明細（verificationItems）を添えた送信だけが決め直し、
           添えない送信（車牌・担当者だけの更新など）は前の値を残す。快速署名・販売には無い */
        incoming.remove(CounterIdentityCheck.KEY);
        if (!quick && !"SALE".equals(fixedMode) && verificationItems != null) {
            incoming.put(CounterIdentityCheck.KEY, new CounterQuickVisitService(jdbc).identityCheck(verificationItems));
        } else if (previous.has(CounterIdentityCheck.KEY)) incoming.set(CounterIdentityCheck.KEY, previous.get(CounterIdentityCheck.KEY));
        if ("CORPORATE".equals(previous.path("partyKind").asText())
                && "CORPORATE".equals(incoming.path("partyKind").asText())
                && !incoming.has("contact") && previous.hasNonNull("contact")) {
            incoming.set("contact", previous.get("contact"));
        }
        /* 🔴 車号を打つ前に iPad へ送った受付は、列 plate_no が空のまま残っていた（2026-10-13 本田様 1559）。
           PC は「この受付はこのタブの車か」を列の車号で見るので、署名・明細確認・収下まで済んでも保存が
           「証件とお客様の照合が未確認」の下書きへ落ち、署名が伝票に結ばれなかった（5 日で 7 件）。
           最初に届いた車号で空の列だけを埋める。入っている車号は書き換えない（別の来場を混ぜない）。列は 8 字 —— 切り詰めた車号は書かない。
           「車号なし」の判定は {@link CounterVisitPlate} と同じ（空・"0" は無し）—— "0" を書くと本物の車号が後から入らない（A 審 P3） */
        String latePlate = CounterVisitPlate.of(null, incoming);
        if (latePlate != null && latePlate.length() <= 8)
            jdbc.update("UPDATE counter_sessions SET plate_no=? WHERE id=? AND COALESCE(NULLIF(TRIM(plate_no),'0'),'')=''", latePlate, sessionId);
        // 明細の送り手は PC だけ（直した車牌に旧写しの採用も追従させる）
        CounterStoredFrontDocumentService.operatorPlateChanged(incoming,jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?",String.class,sessionId),now);
        incoming.remove("partySelection");
        incoming.remove("pcCustomerId");
        if (previous.has("pcCustomerId")) incoming.set("pcCustomerId", previous.get("pcCustomerId"));
        // 「誰がいつ会社を指定したか」（assignPcCompany）はサーバーだけが書く。PC の明細送信で消させも偽らせもしない
        incoming.remove(CounterPartyRegistrationService.PC_COMPANY_ASSIGNMENT);
        if (previous.has(CounterPartyRegistrationService.PC_COMPANY_ASSIGNMENT))
            incoming.set(CounterPartyRegistrationService.PC_COMPANY_ASSIGNMENT, previous.get(CounterPartyRegistrationService.PC_COMPANY_ASSIGNMENT));
        // Customer-selected party is server-owned. A stale PC details payload cannot undo it.
        if (previous.hasNonNull("partySelection")) {
            incoming.set("partySelection", previous.get("partySelection"));
            for (String key : List.of("partyKind", "company", "contact")) {
                if (previous.has(key)) incoming.set(key, previous.get(key)); else incoming.remove(key);
            }
        }
        /* 🔴 明細の状態（detailsSync）はサーバだけが書く。PC が送った修訂（detailsRev）と合計（detailsTotalYen）を
           控え、客の確認は confirm が控える（大王 2026-09-27「客人确认的金额必须和最终金额一致」） */
        ObjectNode sync = detailsSyncOf(rows.getFirst()[1]);
        if (incoming.hasNonNull("detailsRev")) {
            sync.put("rev", incoming.get("detailsRev").asText());
            if (incoming.hasNonNull("detailsTotalYen")) sync.put("total", incoming.get("detailsTotalYen").asLong());
            else sync.remove("total");
            sync.remove(WITHDRAWN_REV); // 送り直した明細で撤回は終わる（撤回の記録 withdrawals は残す）
        } else if (sync.hasNonNull(WITHDRAWN_REV)) {
            /* 撤回中に明細を積まない送信（ナンバー等）が来ても、下ろした明細を iPad へ戻さない */
            incoming.putArray("items");
            WITHDRAWN_DISPLAY_KEYS.forEach(incoming::remove);
        }
        incoming.set(DETAILS_SYNC, sync);
        String next = incoming.toString();

        if (!"COMPLETED".equals(status)) {
            /* 🔴 確認済みで iPad に常駐している受付: 同じ版の再送は期限を縮めない（無操作 3 分で閉じない）。
               版が変わったら確認は古くなる —— 客が新しい合計で確認し直す（履歴は残る）。 */
            Optional<String> residentRev = CounterDetailConfirmations.activeRev(jdbc, sessionId);
            if (residentRev.isPresent()) {
                // 🔴 DB に在るのは版の指紋（revFingerprint）。生の rev と比べない
                if (residentRev.get().equals(CounterDetailConfirmations.revFingerprint(sync.path("rev").asText("")))) {
                    jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? "
                                    + "WHERE id = ? AND status IN ('PENDING', 'IN_PROGRESS')", next, now, sessionId);
                    wakeWaitersAfterCommit();
                    return;
                }
                CounterDetailConfirmations.invalidate(jdbc, sessionId, now);
            }
            /* 🔴 明細待ちの段（DETAILS）で PC が送ったら、球は客へ戻る —— そこから無操作の 3 分を数え直す
               （A の査読・0 の決定 2026-09-26: 方案 1）。それより前の段では客の数え方を変えない。 */
            int changed = jdbc.update(
                    "UPDATE counter_sessions SET display_json = ?, updated_at = ?, "
                            + " expires_at = CASE WHEN step = 'DETAILS' THEN ? ELSE expires_at END "
                            + "WHERE id = ? AND status IN ('PENDING', 'IN_PROGRESS')",
                    next, now, saleExpiry(next, now), sessionId);
            if (changed == 0) throw new ResourceNotFoundException("この受付はすでに終了しています");
            wakeWaitersAfterCommit();
            return;
        }

        /* 客が確認した後（COMPLETED）。出納帳へ記入（売りは印刷）した後は送らない —— 記帳した金額を客の前で動かさない */
        if (settled(sessionId)) {
            throw new IllegalStateException("この伝票はもう出納帳へ記入（売りは印刷）済みのため、明細を送り直せません");
        }
        boolean changedDetails = sync.hasNonNull("rev")
                && !sync.path("rev").asText().equals(sync.path("confirmedRev").asText(""));
        if (!changedDetails) {
            // 同じ明細を送り直しただけ —— 客を煩わせない（確認済みのまま）
            jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                    next, now, sessionId);
            wakeWaitersAfterCommit();
            return;
        }
        // 特典の新版: 前の版で選ばなかった印は持ち越さない（確認し直した後にもう一度選んでもらう）。選んだ物は残す
        if (CounterPerkChoiceService.dropUnanswered(incoming)) next = incoming.toString();
        /* 🔴 明細が変わった: 受付を開き直し、旧い確認を数えない（iPad の確認釦が青へ戻り、客が新しい合計で確認し直す）。
           申告・署名・送信の時刻は残す（確認し直してもらうのは明細だけ）。
           ⚠️ 同じ iPad が次のお客様を接客中なら、端末ごとに生きた受付は 1 つ（部分一意索引）なので開き直せない */
        try {
            jdbc.update("UPDATE counter_sessions SET display_json = ?, status = 'IN_PROGRESS', step = 'DETAILS', "
                            + "details_confirmed_at = NULL, expires_at = ?, updated_at = ? "
                            + "WHERE id = ? AND status = 'COMPLETED'",
                    next, nextExpiry(now), now, sessionId);
        } catch (org.springframework.dao.DataIntegrityViolationException e) {
            throw new IllegalStateException("iPad は次のお客様の受付中です。そちらが終わってから、もう一度「明細を送る」を押してください");
        }
        CounterDetailConfirmations.invalidate(jdbc, sessionId, now);
        log.info("counter session reopened for details reconfirm id={}", sessionId);
        wakeWaitersAfterCommit();
    }

    /** 車牌の窓で書ける鍵（これ以外は送っても書かない） */
    static final List<String> PLATE_KEYS = List.of("plateRegion", "plateClass", "plateKana");
    /**
     * 両側から書ける欄（車牌の 3 格＋職業）。職業も同じ窓・同じ「最後の一回が勝つ」（大王 2026-09-27「两边录入」・草稿 K）。
     * 職業は個人の客だけが答える欄だが、ここでは区別しない（法人の受付では画面が出さない）。
     */
    static final List<String> SYNC_KEYS = List.of("plateRegion", "plateClass", "plateKana", "occupation");
    /** 分類番号: 1 桁目は数字、2・3 桁目は数字か指定英字（約束事の「分類番号」） */
    private static final java.util.regex.Pattern PLATE_CLASS = java.util.regex.Pattern.compile("[0-9][0-9ACFHKLMPXY]{0,2}");

    /**
     * 車牌の 3 格だけを書く（大王 2026-09-27 09:3x「不给出口…让操作员 PC 这边帮着录入，要方便两边录入」）。
     *
     * <p>PC（{@code deviceId == null}・操作員）も iPad（{@code deviceId} 付き・客）も<b>自分が打った格だけ</b>を送る。
     * 🔴 2026-10-18 から客は OCR で車号を入れない（#929）。端末の口 {@code /counter-agent/plate} は外したので、
     * 本番で {@code deviceId} 付きで呼ぶ経路はもう無い（客側の版を数える仕組みは試験と過去の受付のために残す）。
     * サーバが受け取った順に上書きする＝最後の一回が勝つ。誰が最後に書いたかを {@code plateSync} に残し、
     * 相手側の画面は「係員が入力しました」「お客様が…にしました」と一行知らせる（黙って変えない）。</p>
     *
     * <p>値が変わらない送信では版を進めない —— 相手の値を取り込んだ側が同じ値を送り返しても揺れない。
     * 空は鍵ごと消す。明細・合計など車牌以外の鍵は、送られても書かない。</p>
     */
    @Transactional
    public void updatePlate(UUID sessionId, UUID deviceId, java.util.Map<String, String> fields) {
        if (deviceId != null) requirePurchaseSession(sessionId, deviceId);
        java.util.Map<String, String> clean = new java.util.LinkedHashMap<>();
        for (String key : SYNC_KEYS) {
            if (fields == null || !fields.containsKey(key)) continue;
            String v = fields.get(key) == null ? "" : fields.get(key).strip();
            if (key.equals("plateRegion") && v.length() > 10) throw new IllegalArgumentException("地名が長すぎます");
            if (key.equals("plateClass") && !v.isEmpty() && !PLATE_CLASS.matcher(v).matches()) {
                throw new IllegalArgumentException("分類番号の形が違います");
            }
            if (key.equals("plateKana") && v.codePointCount(0, v.length()) > 1) {
                throw new IllegalArgumentException("かなは 1 文字です");
            }
            // 職業は台帳の列（V118 customers.occupation / counterparty_occupation）と同じ 40 字まで
            if (key.equals("occupation") && v.codePointCount(0, v.length()) > 40) {
                throw new IllegalArgumentException("職業は 40 字までです");
            }
            clean.put(key, v);
        }
        if(deviceId==null) {
            var current=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE",sessionId);
            if(!current.isEmpty() && "COMPLETED".equals(current.getFirst().get("status"))) {
                if(!CounterTransactionProfileService.applies(current.getFirst()) || current.getFirst().get("collected_at")==null)
                    throw new ResourceNotFoundException("この受付はすでに終了しています");
                if(clean.containsKey("occupation")) throw new IllegalArgumentException("完了後の本人資料は変更できません");
                CounterSeparateVisitorService.requireHttpWriter(jdbc,sessionId,fields==null?null:fields.get("pcTabKey"));
            }
        }
        List<String> rows = jdbc.queryForList(
                "SELECT display_json FROM counter_sessions WHERE id = ? AND status IN ('PENDING', 'IN_PROGRESS'"+(deviceId==null?", 'COMPLETED'":"")+") "
                        + (deviceId == null ? "" : "AND device_id = ? ") + "FOR UPDATE",
                String.class, deviceId == null ? new Object[]{sessionId} : new Object[]{sessionId, deviceId});
        if (rows.isEmpty()) throw new ResourceNotFoundException("この受付はすでに終了しています");
        com.fasterxml.jackson.databind.node.ObjectNode display = displayObject(rows.getFirst());
        String actor = deviceId == null ? "OPERATOR" : "CUSTOMER";
        List<String> changed = new ArrayList<>();
        for (java.util.Map.Entry<String, String> e : clean.entrySet()) {
            String before = display.hasNonNull(e.getKey()) ? display.get(e.getKey()).asText() : "";
            if (before.equals(e.getValue())) continue;
            if (e.getValue().isEmpty()) display.remove(e.getKey());
            else display.put(e.getKey(), e.getValue());
            changed.add(e.getKey());
        }
        // 履歴の車の印（裁定 223〔仮番〕）は PC だけが書ける。印を積まない PC の送信は印を消す。iPad の送信では触らない
        boolean markChanged = deviceId == null && com.scrapmetalrecycling.util.CounterHistoryCarMark.applyFromPc(
                display, fields == null ? null : fields.get(com.scrapmetalrecycling.util.CounterHistoryCarMark.KEY));
        if (changed.isEmpty()) {
            if (markChanged) jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                    display.toString(), LocalDateTime.now(JST), sessionId);
            return;
        }
        /* 格ごとに最後に書いた側（who）を残す —— 相手は「自分でない側が書いた格」だけを取り込む。
           全体で 1 つの by だけだと、客が別の格を書いた瞬間に操作員の直しを見落とす */
        JsonNode prior = display.path("plateSync");
        com.fasterxml.jackson.databind.node.ObjectNode who = prior.path("who").isObject()
                ? ((com.fasterxml.jackson.databind.node.ObjectNode) prior.path("who")).deepCopy()
                : OCR_JSON.createObjectNode();
        for (String key : changed) who.put(key, actor);
        com.fasterxml.jackson.databind.node.ObjectNode sync = OCR_JSON.createObjectNode();
        sync.put("rev", prior.path("rev").asInt(0) + 1).put("by", actor).set("who", who);
        display.set("plateSync", sync);
        String tail=jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?",String.class,sessionId);
        LocalDateTime now = LocalDateTime.now(JST);
        if (deviceId == null) CounterStoredFrontDocumentService.operatorPlateChanged(display, tail, now);
        else CounterTransactionProfileService.plateChanged(display, tail);
        if (deviceId == null) {
            jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                    display.toString(), now, sessionId);
        } else {
            // 客が打った ＝ 操作。無操作の期限を延ばす（大王 2026-09-26「没人碰 3 分钟才过期」）
            jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ?, expires_at = ? WHERE id = ?",
                    display.toString(), now, nextExpiry(now), sessionId);
        }
        wakeWaitersAfterCommit();
    }

    /** iPad の display_json の鍵。明細を送ると display は列ごと差し替わるので、この鍵は自然に消える */
    static final String WEIGHING_ITEMS = "weighingItems";
    static final int WEIGHING_ITEMS_MAX = 99;

    /**
     * 計量中の品目数（G3・裁定 185 ②）。PC の操作員が品目の行を足す・消すたびに送る（件数が変わったときだけ）。
     *
     * <p>🔴 <b>件数だけ</b>。金額・品名・重量は受け取らない —— まだ決まっていない数字を客に見せない。
     * 0 は鍵ごと消す（「係員が計量しています」だけ）。明細を送った後・終わった受付には書かない（黙って捨てる・PC を止めない）。
     * 値が変わらなければ書かない・待っている輪詢も起こさない。</p>
     *
     * <p>🔴 受付の担当者か管理者だけ（権限監査 F1・2026-11-13）。以前は誰が叩いても書けた ——
     * 他の操作員の受付の iPad に件数を出せた。他人の受付は 403（前端は黙って捨てるので開単は止まらない）。</p>
     */
    @Transactional
    public void updateWeighingItems(UUID sessionId, Integer items, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        if (items == null || items < 0) throw new IllegalArgumentException("品目数が不正です");
        int n = Math.min(items, WEIGHING_ITEMS_MAX);
        var rows = jdbc.queryForList(
                "SELECT display_json, operator_id FROM counter_sessions WHERE id = ? AND status IN ('PENDING', 'IN_PROGRESS') FOR UPDATE",
                sessionId);
        if (rows.isEmpty()) return;
        Number owner = (Number) rows.getFirst().get("operator_id");
        requireSessionOwner(actor, owner);
        ObjectNode display = displayObject((String) rows.getFirst().get("display_json"));
        if (hasDetails(display)) return;
        int before = display.path(WEIGHING_ITEMS).asInt(0);
        if (before == n) return;
        if (n == 0) display.remove(WEIGHING_ITEMS); else display.put(WEIGHING_ITEMS, n);
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                display.toString(), LocalDateTime.now(JST), sessionId);
        wakeWaitersAfterCommit();
    }

    /** 明細を送った後か（display の {@code items} が 1 行以上）。iPad の頁は items で明細を出す */
    static boolean hasDetails(JsonNode display) {
        return display.path("items").isArray() && !display.path("items").isEmpty();
    }

    /**
     * 氏名・ナンバーだけを送り直す PC の差し替え（明細なし）で、計量中の品目数を消さない。
     * PC は件数が変わったときしか送らないので、ここで落とすと次の 1 行まで iPad から数が消える。明細を送ったら捨てる。
     */
    static void keepWeighingItems(JsonNode previous, ObjectNode incoming) {
        incoming.remove(WEIGHING_ITEMS);
        if (!hasDetails(incoming) && previous.path(WEIGHING_ITEMS).isInt()) incoming.set(WEIGHING_ITEMS, previous.get(WEIGHING_ITEMS));
    }

    /** 車牌の窓を使った受付なら、送られてきた全体の同期鍵（車牌 3 鍵・職業）と plateSync を今の正本（{@code currentJson}）で差し替える */
    static String keepPlateCanonical(String currentJson, String incoming) {
        ObjectNode current = displayObject(currentJson);
        if (!current.has("plateSync")) return incoming;
        ObjectNode next = displayObject(incoming);
        for (String key : SYNC_KEYS) {
            if (current.hasNonNull(key)) next.set(key, current.get(key));
            else next.remove(key);
        }
        next.set("plateSync", current.get("plateSync"));
        return next.toString();
    }

    static Long confirmedPartyOf(String displayJson) {
        JsonNode selection = displayObject(displayJson).path("partySelection");
        return selection.path("confirmed").asBoolean() && "CORPORATE".equals(selection.path("kind").asText())
                && selection.path("companyId").canConvertToLong() ? selection.path("companyId").asLong() : null;
    }

    /** Autosave/signing may carry an older client closure; server-confirmed ownership wins. */
    private String preserveConfirmedParty(UUID sessionId, String incoming) {
        if (incoming == null || incoming.isBlank()) return incoming;
        var rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE", sessionId);
        if (rows.isEmpty()) return incoming;
        incoming = CounterManualDeclarationService.stamp(jdbc,sessionId,incoming);
        var row = rows.getFirst();
        ObjectNode display = displayObject((String) row.get("display_json"));
        ObjectNode payload = displayObject(incoming);
        CounterStoredFrontDocumentService.preserveServerProof(jdbc,row,payload);
        if (!display.path("partySelection").path("confirmed").asBoolean())
            return new CounterPartyRegistrationService(jdbc).normalizeCorporateDeclaration(row, payload.toString());
        payload.set("declared", displayObject((String) row.get("submitted_json")).path("declared"));
        return payload.toString();
    }

    private static ObjectNode displayObject(String json) {
        try {
            JsonNode node = json == null || json.isBlank() ? null : OCR_JSON.readTree(json);
            return node instanceof ObjectNode o ? o : OCR_JSON.createObjectNode();
        } catch (Exception e) {
            return OCR_JSON.createObjectNode();
        }
    }

    /**
     * 🔴 門に止められた（客が確認した明細と伝票が合わない）。前端は {@link #CODE} を見て、
     * 「明細を送る」と「口頭で確認しました」の 2 つの出口を出す（0 の決定 2026-09-27・護栏には出口）。
     */
    public static class CounterDetailsUnconfirmedException extends IllegalStateException {
        public static final String CODE = "COUNTER_DETAILS_UNCONFIRMED";
        private final Long slipId;
        private final Long confirmedTotal;
        private final Long slipTotal;

        public CounterDetailsUnconfirmedException(Long slipId, com.scrapmetalrecycling.util.CounterDetailsConfirm.Block block) {
            super(block.message());
            this.slipId = slipId;
            this.confirmedTotal = block.confirmedTotal();
            this.slipTotal = block.slipTotal();
        }

        public Long getSlipId() { return slipId; }
        public Long getConfirmedTotal() { return confirmedTotal; }
        public Long getSlipTotal() { return slipTotal; }
    }

    /** 口頭で確認した理由（草稿 J）。その他は備考が要る */
    public static final List<String> VERBAL_REASONS = List.of("CUSTOMER_LEFT", "IPAD_UNAVAILABLE", "OTHER");

    /**
     * 🔴 門の出口「口頭で確認しました」（0 の決定 2026-09-27: 客が帰った・iPad が壊れたときに営業を止めない）。
     *
     * <p>理由（{@link #VERBAL_REASONS}）と備考（その他は必須）を、iPad の確認と<b>同じ記録</b>へ 1 行足す
     * （{@code kind=VERBAL}・操作員・時刻・修訂・金額）。確認した明細を「いまの明細・いまの伝票の金額」にするので、
     * 門は通る。開き直したまま客が居ない受付は送信済みへ戻し、iPad を次のお客様へ空ける。
     * 明細を撤回したままなら、その撤回もここで終える（受付が終わっていて送り直せないときの出口）。</p>
     *
     * @return 記録した金額（伝票 1 枚ならその金額、続き伝票なら最後に送った合計）
     */
    @Transactional
    public Long recordVerbalConfirmation(Long slipId, String reason, String note, String operatorName) {
        if (reason == null || !VERBAL_REASONS.contains(reason)) throw new IllegalArgumentException("理由を選んでください");
        String cleanNote = note == null ? "" : note.strip();
        if ("OTHER".equals(reason) && cleanNote.isEmpty()) throw new IllegalArgumentException("「その他」のときは備考を書いてください");
        if (cleanNote.length() > 200) throw new IllegalArgumentException("備考は 200 字までです");
        UUID sessionId = sessionForSlip(jdbc, slipId)
                .orElseThrow(() -> new ResourceNotFoundException("この伝票は iPad の受付に結び付いていません"));
        if (detailsConfirmBlock(jdbc, slipId).isEmpty()) throw new IllegalStateException("お客様の確認は済んでいます");
        List<String[]> rows = jdbc.query(
                "SELECT status, display_json, submitted_at IS NOT NULL AS submitted FROM counter_sessions WHERE id = ? FOR UPDATE",
                (rs, n) -> new String[]{rs.getString("status"), rs.getString("display_json"), rs.getString("submitted")},
                sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        ObjectNode display = displayObject(rows.getFirst()[1]);
        ObjectNode sync = detailsSyncOf(rows.getFirst()[1]);
        List<long[]> agg = jdbc.query(
                "SELECT COUNT(*) AS n, COALESCE(SUM(sl.total_amount), 0) AS total FROM slips sl "
                        + "JOIN counter_session_slips css ON css.slip_id = sl.id WHERE css.session_id = ? AND sl.status <> 'VOID'",
                (rs, n) -> new long[]{rs.getLong("n"), rs.getLong("total")}, sessionId);
        Long total = !agg.isEmpty() && agg.getFirst()[0] == 1 ? Long.valueOf(agg.getFirst()[1])
                : sync.hasNonNull("total") ? Long.valueOf(sync.get("total").asLong()) : null;
        LocalDateTime now = LocalDateTime.now(JST);
        sync.put("confirmedRev", sync.path("rev").asText(""));
        if (total != null) sync.put("confirmedTotal", total); else sync.remove("confirmedTotal");
        com.fasterxml.jackson.databind.node.ArrayNode entries = sync.path("log").isArray()
                ? (com.fasterxml.jackson.databind.node.ArrayNode) sync.get("log") : sync.putArray("log");
        ObjectNode entry = entries.addObject().put("kind", "VERBAL").put("rev", sync.path("rev").asText(""))
                .put("at", now.toString()).put("by", operatorName == null ? "" : operatorName)
                .put("reason", reason).put("note", cleanNote);
        if (total != null) entry.put("total", total);
        /* 🔴 撤回したままの受付（2026-11-25）: 口頭の確認で撤回を終える。受付が取消・期限切れなら送り直す口が無く、
           ここで終えないと門が開かないまま営業が止まる。どの版の撤回を終えたかは記録に残す（A 審 #1871 意見 1） */
        if (sync.hasNonNull(WITHDRAWN_REV)) {
            entry.put(WITHDRAWN_REV, sync.get(WITHDRAWN_REV).asText());
            sync.remove(WITHDRAWN_REV);
        }
        display.set(DETAILS_SYNC, sync);
        boolean reopened = "IN_PROGRESS".equals(rows.getFirst()[0]) && "t".equals(rows.getFirst()[2]);
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ?"
                        + (reopened ? ", status = 'COMPLETED', step = 'DONE'" : "") + " WHERE id = ?",
                display.toString(), now, sessionId);
        log.info("counter details confirmed verbally session={} slip={} reason={}", sessionId, slipId, reason);
        wakeWaitersAfterCommit();
        return total;
    }

    /**
     * 🔴 平板が送った申告を {@code submitted_json} へ残す前の門（大王 2026-10-11）。{@link #markStep} と {@link #confirm} が通る。
     *
     * <ul>
     *   <li>確認頁で登録を確定した受付（partySelection.confirmed）は {@link #preserveConfirmedParty} が確定済みの申告
     *       —— {@link CounterPartyRegistrationService#confirm} が書いた放行の写し（skipReleasedBy）を含む —— へ差し替え済み。
     *       <b>触らない</b>（以前はここで写しを落とし、署名へ入った瞬間に「誰が・いつ放行したか」が申告から消えていた）。</li>
     *   <li>それ以外（証件なしの申告の便）: サーバだけが書く鍵（放行の写し・{@code contactPending}）は平板のものを捨て、
     *       放行の写しは受付の印から書き直す（平板が段ごとに申告を送り直しても消えない）。</li>
     *   <li>そのうち署名へ入る便で本人確認が要る受付: 電話・住所を必須にする。空でよいのは係員の放行（{@link #recordContactWaiver}）と、
     *       平板が「お店に登録があります」と出した老客の住所だけ —— 客の「とばす」は効かない。
     *       氏名は比べる証件が無いので見ない。年齢の扱いは変えない。法人の申告（担当者）は今までどおり。</li>
     * </ul>
     */
    private String guardTabletDeclaration(UUID sessionId, String envelopeJson, boolean enteringSignature) {
        if (envelopeJson == null || envelopeJson.isBlank()) return envelopeJson;
        List<String> displays = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, sessionId);
        ObjectNode display = displayObject(displays.isEmpty() ? null : displays.getFirst());
        if (display.path("partySelection").path("confirmed").asBoolean()) return envelopeJson;
        ObjectNode envelope = displayObject(envelopeJson);
        if (!(envelope.get("declared") instanceof ObjectNode declared)) return envelopeJson;
        ObjectNode before = envelope.deepCopy();
        if (enteringSignature && !"CORPORATE".equals(declared.path("party").asText()) && CounterIdentityCheck.strict(display)) {
            declared.remove(CounterPartyRegistrationService.SERVER_DECLARATION_KEYS);
            CounterPartyRegistrationService.requireContactOrRelease(declared, display,
                    CounterPartyRegistrationService.addressOnFile(jdbc, display.path("partySelection"), sessionId), true);
        } else {
            CounterPartyRegistrationService.stampReleases(declared, display);
        }
        return envelope.equals(before) ? envelopeJson : envelope.toString();
    }

    /** 係員が放行できる欄（PC の「無電話」「無住所」・氏名の「証明書と目視で同じ」） */
    public static final List<String> CONTACT_WAIVER_FIELDS = List.of("PHONE", "ADDRESS", "NAME");
    /** 目視で確かめた氏名の長さの上限（申告の氏名と同じ） */
    private static final int WAIVER_NAME_MAX = 120;

    /** 電話・住所の放行（氏名は {@link #recordContactWaiver(UUID, String, String, CurrentActor)}） */
    @Transactional
    public ContactWaiverMark recordContactWaiver(UUID sessionId, String field, CurrentActor actor) {
        return recordContactWaiver(sessionId, field, null, actor);
    }

    /**
     * 🔴 客が本当に電話／住所を持たないとき、<b>係員が PC で</b>放行する（大王 2026-10-11）。客は平板では飛ばせない。
     *
     * <p>受付の {@code display_json.contactWaiver.phone|address} に誰が・いつを押す（サーバだけが書く）。平板は長輪詢で
     * これを読み、確認頁のその欄を空のまま進めてよくなる。確定（confirm）はこの印を申告の {@code skipped} と
     * {@code skipReleasedBy} へ写す。既に押してあれば最初の印のまま成功（応答が失われた再送）。</p>
     *
     * <p>受付の担当者か管理者だけ。生きている（PENDING / IN_PROGRESS・期限内）・署名前・買取・普通の受付だけ。</p>
     *
     * <p>🔴 {@code NAME}（2026-10-11）: OCR が証件の氏名を読み違えた（本番「ムヒ」）とき、客が正しく書いた氏名は
     * 証件の読みと合わず確定できない。係員が<b>証明書の実物を見て</b>「この氏名は証明書と同じ」と確かめた氏名
     * （{@code name}・PC に出ていた申告の氏名）を {@code contactWaiver.name} に誰が・いつと一緒に押す。
     * 確定は申告の氏名がこの氏名と同じとき（{@link com.scrapmetalrecycling.util.CounterDocumentMatch#sameFullName}）だけ
     * 証件の読みとの照合を飛ばし、{@code nameReleasedBy} に写す。違う氏名で押し直せば新しい印に替わる（同じ氏名なら最初の印）。</p>
     */
    @Transactional
    public ContactWaiverMark recordContactWaiver(UUID sessionId, String field, String name, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null || !(actor.isAdmin() || "OPERATOR".equals(actor.role())))
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        if (field == null || !CONTACT_WAIVER_FIELDS.contains(field))
            throw new IllegalArgumentException("放行する項目（PHONE / ADDRESS / NAME）を指定してください");
        String key = switch (field) { case "PHONE" -> "phone"; case "ADDRESS" -> "address"; default -> "name"; };
        String confirmedName = name == null ? "" : name.strip();
        if ("name".equals(key) && (confirmedName.isEmpty() || confirmedName.length() > WAIVER_NAME_MAX
                || confirmedName.codePoints().noneMatch(Character::isLetter)))
            throw new IllegalArgumentException("証明書と目視で確かめたお名前を指定してください");
        var rows = jdbc.queryForList("SELECT status, display_json, operator_id, signed_at, expires_at, reception_mode "
                + "FROM counter_sessions WHERE id = ? FOR UPDATE", sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        var row = rows.getFirst();
        Number owner = (Number) row.get("operator_id");
        requireSessionOwner(actor, owner);
        String displayJson = (String) row.get("display_json");
        ObjectNode display = displayObject(displayJson);
        JsonNode existing = display.path(CounterIdentityCheck.WAIVER).path(key);
        if (existing.path("at").isTextual() && (!"name".equals(key)
                || com.scrapmetalrecycling.util.CounterDocumentMatch.sameFullName(existing.path("name").asText(""), confirmedName)))
            return ContactWaiverMark.of(displayJson);
        LocalDateTime now = LocalDateTime.now(JST);
        Object expires = row.get("expires_at");
        LocalDateTime expiresAt = expires instanceof java.sql.Timestamp t ? t.toLocalDateTime()
                : expires instanceof LocalDateTime l ? l : null;
        if (!List.of("PENDING", "IN_PROGRESS").contains(String.valueOf(row.get("status")))
                || (expiresAt != null && !expiresAt.isAfter(now)))
            throw new IllegalStateException("この受付は既に終わっています");
        if (row.get("signed_at") != null) throw new IllegalStateException("署名済みの受付は放行できません");
        if (saleDisplay(displayJson)) throw new IllegalStateException("販売の受付は明細表示のみです");
        if (CounterQuickVisitService.QUICK.equals(row.get("reception_mode")))
            throw new IllegalStateException("法人の快速署名では個人情報を入力しません");
        ObjectNode waiver = display.get(CounterIdentityCheck.WAIVER) instanceof ObjectNode w ? w : display.putObject(CounterIdentityCheck.WAIVER);
        ObjectNode stamp = waiver.putObject(key).put("at", now.toString()).put("operatorId", actor.operatorId())
                .put("by", actor.name() == null ? "" : actor.name());
        if ("name".equals(key)) stamp.put("name", confirmedName);
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?", display.toString(), now, sessionId);
        log.info("counter contact waiver session={} field={} operator={}", sessionId, field, actor.operatorId());
        wakeWaitersAfterCommit();
        return ContactWaiverMark.of(display.toString());
    }

    /** 受付に押す「iPad が使えなかった」印の鍵（display_json 内・サーバだけが書く・移行なし） */
    public static final String IPAD_BYPASS = "ipadBypass";
    /** 候補行で司機を選んで旧写しを採用した受付（Q-21）。サーバだけが書き、PC・iPad の送った JSON からは必ず落とす */
    public static final String DRIVER_DIRECT_SIGN = "driverDirectSign";
    /** 伝票の監査ログ（slip_audit_log）へ書く動作名 */
    public static final String IPAD_BYPASS_AUDIT_ACTION = "COUNTER_IPAD_UNAVAILABLE";
    /** 理由は「iPad が使えない（故障・電池切れ）」か「その他（備考必須）」の 2 つだけ。客が帰ったは別の出口（口頭確認）の理由 */
    public static final List<String> IPAD_BYPASS_REASONS = List.of("IPAD_UNAVAILABLE", "OTHER");

    private static String cleanIpadBypassNote(String reason, String note) {
        if (reason == null || !IPAD_BYPASS_REASONS.contains(reason)) throw new IllegalArgumentException("理由を選んでください");
        String cleanNote = note == null ? "" : note.strip();
        if ("OTHER".equals(reason) && cleanNote.isEmpty()) throw new IllegalArgumentException("「その他」のときは備考を書いてください");
        if (cleanNote.length() > 200) throw new IllegalArgumentException("備考は 200 字までです");
        return cleanNote;
    }

    /**
     * 🔴 買取で iPad が使えない（故障・電池切れ）とき、署名なしで進める記録（総司令 2026-10-06・大王問答卡）。
     *
     * <p>受付に「iPad が使えなかった」印（誰が・いつ・何の理由で）を {@code display_json.ipadBypass} に押し、
     * 受付を取り消して iPad を空ける。以降その受付に結び付く伝票が出納帳へ記入・印刷される門
     * （{@link #detailsConfirmBlock}）は、この印があれば「確認済み」と同じに通す。<b>金額・税・署名の保存は変えない</b>。
     * 法定台帳（古物営業法・金属盗対策法）の判断列も変えない —— 署名・提示が無いので「要対応」のまま出る。</p>
     *
     * <p>伝票が既に保存されていれば（{@code slipId}）監査ログへ伝票番号つきで 1 行書く。保存前なら受付の印だけで、
     * 前端が保存後に {@link #recordIpadUnavailableForSlip} で伝票番号つきの行を足す。</p>
     */
    @Transactional
    public void recordIpadUnavailableFromPc(UUID sessionId, Long slipId, String reason, String note, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        String cleanNote = cleanIpadBypassNote(reason, note);
        List<String[]> rows = jdbc.query(
                "SELECT status, display_json, operator_id FROM counter_sessions WHERE id = ? FOR UPDATE",
                (rs, n) -> new String[]{rs.getString("status"), rs.getString("display_json"), rs.getString("operator_id")},
                sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        String owner = rows.getFirst()[2];
        requireSessionOwner(actor, owner == null ? null : Long.parseLong(owner));
        if (slipId != null) requireSlipOfThisSession(sessionId, slipId);
        if (!List.of("PENDING", "IN_PROGRESS", "SUSPENDED").contains(rows.getFirst()[0])) {
            // 応答が失われて再送されたとき: 既に同じ記録で畳んだ受付なら成功扱い（伝票が決まっていれば監査行だけ足す）
            if ("CANCELLED".equals(rows.getFirst()[0]) && displayObject(rows.getFirst()[1]).has(IPAD_BYPASS)) {
                if (slipId != null) auditIpadUnavailable(slipId, sessionId, reason, cleanNote, actor.name(), LocalDateTime.now(JST));
                return;
            }
            throw new IllegalStateException("この受付は既に終わっています");
        }
        if (saleDisplay(rows.getFirst()[1]))
            throw new IllegalStateException("販売の受付は明細表示のみです。署名なしの記録は買取の受付だけです");
        LocalDateTime now = LocalDateTime.now(JST);
        ObjectNode display = displayObject(rows.getFirst()[1]);
        ObjectNode stamp = display.putObject(IPAD_BYPASS);
        stamp.put("reason", reason).put("note", cleanNote).put("at", now.toString())
                .put("by", actor.name() == null ? "" : actor.name());
        if (slipId != null) stamp.put("slipId", slipId);
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                display.toString(), now, sessionId);
        cancel(sessionId, "IPAD_UNAVAILABLE");
        if (slipId != null) auditIpadUnavailable(slipId, sessionId, reason, cleanNote, actor.name(), now);
        log.info("counter ipad unavailable session={} slip={} reason={} by={}", sessionId, slipId, reason, actor.loginCode());
        wakeWaitersAfterCommit();
    }

    /**
     * PC が添えた伝票番号が<b>この受付の伝票</b>か（A 審 P2・2026-10-06）。監査行は古物営業法側の記録なので、
     * 別の伝票へ書くと台帳が合わなくなる。
     *
     * <p>受付に伝票が結び付いていれば（{@code counter_sessions.slip_id} か {@code counter_session_slips}）
     * その中に無い伝票は断る。まだ結び付いていない（署名前に iPad が使えなくなった＝この機能の主な場面）ときは
     * 伝票と受付の車号が両方あって食い違えば断る。車号が片方しか無ければ通す（Excel 由来の伝票は車号が空のことがある）。</p>
     */
    private void requireSlipOfThisSession(UUID sessionId, Long slipId) {
        List<Long> bound = jdbc.queryForList(
                "SELECT slip_id FROM counter_sessions WHERE id = ? AND slip_id IS NOT NULL "
                        + "UNION SELECT slip_id FROM counter_session_slips WHERE session_id = ?",
                Long.class, sessionId, sessionId);
        if (!bound.isEmpty()) {
            if (!bound.contains(slipId)) throw new IllegalArgumentException("この伝票はこの受付の伝票ではありません");
            return;
        }
        List<String> plates = jdbc.queryForList(
                "SELECT COALESCE(sl.plate_no,'') || '|' || COALESCE(cs.plate_no,'') FROM counter_sessions cs "
                        + "LEFT JOIN slips sl ON sl.id = ? WHERE cs.id = ?",
                String.class, slipId, sessionId);
        if (plates.isEmpty()) return;
        String[] pair = plates.getFirst().split("\\|", -1);
        String slipPlate = plateDigits(pair[0]), sessionPlate = plateDigits(pair.length > 1 ? pair[1] : "");
        if (!slipPlate.isEmpty() && !sessionPlate.isEmpty() && !slipPlate.equals(sessionPlate))
            throw new IllegalArgumentException("伝票の車号（" + pair[0] + "）が受付の車号（" + pair[1] + "）と違います");
    }

    /** 車号の比較用: 数字だけ・先頭の 0 を除く（"0123" と "123" は同じ車） */
    private static String plateDigits(String plate) {
        String digits = plate == null ? "" : plate.replaceAll("[^0-9]", "");
        return digits.replaceFirst("^0+(?=.)", "");
    }

    /**
     * 受付が無い（iPad へ渡さなかった・渡せなかった）伝票に「iPad が使えなかった」記録だけを残す。
     * 書けるのは<b>その伝票の操作員本人か管理者</b>（A 審 P2・2026-10-06）。伝票は操作員の名前しか持たない
     * （{@code slips.operator_name}）ので名前で見る。名前が空の伝票（Excel 由来など）は本人確認のしようが無いので通す。
     */
    @Transactional
    public boolean recordIpadUnavailableForSlip(Long slipId, String reason, String note, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("担当者を確認できませんでした");
        String cleanNote = cleanIpadBypassNote(reason, note);
        if (!actor.isAdmin()) {
            List<String> owners = jdbc.queryForList("SELECT COALESCE(operator_name,'') FROM slips WHERE id = ?", String.class, slipId);
            if (owners.isEmpty()) throw new ResourceNotFoundException("伝票が見つかりません");
            String owner = owners.getFirst().trim();
            if (!owner.isEmpty() && !owner.equals(actor.name() == null ? "" : actor.name().trim()))
                throw new ForbiddenOperationException("他の操作員の伝票です。担当者（" + owner + "）または管理者に確認してください");
        }
        return auditIpadUnavailable(slipId, null, reason, cleanNote, actor.name(), LocalDateTime.now(JST));
    }

    /** @return 書いたら true。同じ伝票に既に記録があれば書き足さない（二重押し・再送で行が増えない） */
    private boolean auditIpadUnavailable(Long slipId, UUID sessionId, String reason, String note,
                                         String operatorName, LocalDateTime at) {
        List<Object[]> slips = jdbc.query("SELECT slip_no, status, COALESCE(slip_type,'PURCHASE') AS slip_type FROM slips WHERE id = ?",
                (rs, n) -> new Object[]{rs.getInt("slip_no"), rs.getString("status"), rs.getString("slip_type")}, slipId);
        if (slips.isEmpty()) throw new ResourceNotFoundException("伝票が見つかりません");
        if ("VOID".equals(slips.getFirst()[1])) throw new IllegalStateException("作廃済みの伝票には記録できません");
        if ("SALE".equals(slips.getFirst()[2])) throw new IllegalStateException("販売の伝票には記録できません（署名なしの記録は買取だけです）");
        // 同じ伝票への同時の記録（二重押し・再送）で行が 2 本にならないよう、COUNT と INSERT を伝票ごとに直列にする
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(?)", Object.class, 7_400_000_000L + slipId);
        Integer existing = jdbc.queryForObject(
                "SELECT COUNT(*) FROM slip_audit_log WHERE slip_id = ? AND action = ?", Integer.class,
                slipId, IPAD_BYPASS_AUDIT_ACTION);
        if (existing != null && existing > 0) return false;
        ObjectNode data = OCR_JSON.createObjectNode();
        data.put("reason", reason).put("note", note).put("at", at.toString());
        if (sessionId != null) data.put("sessionId", sessionId.toString());
        jdbc.update("INSERT INTO slip_audit_log(slip_id, slip_no, action, new_data, operator_name, created_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?)",
                slipId, slips.getFirst()[0], IPAD_BYPASS_AUDIT_ACTION, data.toString(),
                operatorName == null ? "" : operatorName, at);
        return true;
    }

    /** 明細の状態を持つ鍵（サーバだけが書く・PC の全体差し替えでも失わない） */
    static final String DETAILS_SYNC = "detailsSync";

    private static ObjectNode detailsSyncOf(String displayJson) {
        JsonNode sync = displayObject(displayJson).path(DETAILS_SYNC);
        return sync instanceof ObjectNode o ? o.deepCopy() : OCR_JSON.createObjectNode();
    }

    /** 結び付いた伝票が決着済みか（買い＝出納帳へ記入・売りと後日払い＝印刷。{@link CounterAwaitRelease#releasedByPrinting} と同じ口径） */
    private boolean settled(UUID sessionId) {
        Integer n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM slips sl WHERE sl.id IN ("
                        + "  SELECT slip_id FROM counter_session_slips WHERE session_id = ? "
                        + "  UNION SELECT slip_id FROM counter_sessions WHERE id = ? AND slip_id IS NOT NULL) "
                        + "AND (((sl.slip_type = 'SALE' OR sl.payment_method = 'PAY_LATER') AND sl.printed_at IS NOT NULL) "
                        + "  OR (sl.slip_type <> 'SALE' AND sl.ledger_confirmed_at IS NOT NULL))",
                Integer.class, sessionId, sessionId);
        return n != null && n > 0;
    }

    /**
     * 🔴 出納帳へ記入・印刷の門（大王 2026-09-27「客人确认的金额必须和最终金额一致」）。判断は
     * {@link com.scrapmetalrecycling.util.CounterDetailsConfirm}。iPad を使っていない伝票は止めない。
     *
     * @return 止める理由（そのまま画面に出す）。止めないなら empty
     */
    public static Optional<com.scrapmetalrecycling.util.CounterDetailsConfirm.Block> detailsConfirmBlock(
            JdbcTemplate jdbc, Long slipId) {
        Optional<UUID> session = sessionForSlip(jdbc, slipId);
        if (session.isEmpty()) return Optional.empty();
        // 署名なしで強制印刷した伝票は客の確認を待たない（大王 2026-10-14「绝对强制」。台帳は「未確認・要補完」）
        if (CounterTransactionProfileService.isForcedPrint(jdbc, slipId)) return Optional.empty();
        List<String> display = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id = ?",
                String.class, session.get());
        if (display.isEmpty()) return Optional.empty();
        // 「iPad が使えなかった」印がある受付に結び付く伝票は、客の確認を待たずに通す（確認済みと同じ扱い）
        if (displayObject(display.getFirst()).has(IPAD_BYPASS)) return Optional.empty();
        JsonNode sync = displayObject(display.getFirst()).path(DETAILS_SYNC);
        // 🔴 撤回中は販売でも止める（2026-11-25）。販売は普段は客の確定を待たないが、撤回した版を刷らせない（Codex #1871）
        boolean withdrawn = sync.hasNonNull("withdrawnRev");
        if (!withdrawn && saleDisplay(display.getFirst()) && Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM slips WHERE id = ? AND slip_type = 'SALE')", Boolean.class, slipId)))
            return Optional.empty();
        List<long[]> slips = jdbc.query(
                "SELECT COUNT(*) AS n, COALESCE(SUM(sl.total_amount), 0) AS total FROM slips sl "
                        + "JOIN counter_session_slips css ON css.slip_id = sl.id "
                        + "WHERE css.session_id = ? AND sl.status <> 'VOID'",
                (rs, n) -> new long[]{rs.getLong("n"), rs.getLong("total")}, session.get());
        long[] agg = slips.isEmpty() ? new long[]{0, 0} : slips.getFirst();
        return com.scrapmetalrecycling.util.CounterDetailsConfirm.block(sync, (int) agg[0], agg[1]);
    }

    /**
     * その端末が<b>いま抱えている</b>受付を読むだけ（引き取らない）。
     *
     * <p>iPad は受付を引き取ると長ポーリングを止める（同じ受付を 2 回引き取らないため）。
     * だが接客中も PC は明細を送ってくるので、<b>見せる内容が変わったか</b>を
     * 軽く見に来る口がもう 1 つ要る。{@link #claimPending} と分けてあるのは、
     * こちらに引き取りの副作用を持たせないため —— 1 つにまとめると
     * 「見に来ただけ」が状態を進める。販売だけは、全枚の実際の印刷記録がそろえば
     * 終了行へ閉じ、端末の部分一意索引を解放する。</p>
     */
    public Optional<ClaimedSession> currentForDevice(UUID deviceId) {
        closeDueResidents(deviceId, null, LocalDateTime.now(JST));
        releasePrintedSalesOn(deviceId, LocalDateTime.now(JST), false);
        releaseSettledPurchases(deviceId, LocalDateTime.now(JST));
        // 客が人の決まる前に右上の札を押していたら、人が決まった今その人へ移す（大王 2026-11-24・失敗しても受付は止めない）
        CounterVoiceFamiliarService.adoptCustomerChoice(jdbc, deviceId);
        List<ClaimedSession> rows = jdbc.query(
                "SELECT id, step, display_json, customer_id, consent_version, expires_at, reception_mode, verification_id, test_mode, "
                        // 印刷済み: CounterSignatureRevision.attached と同じ 3 つ（受付・署名が伝票へ結ばれた／束に行がある）
                        + "(slip_id IS NOT NULL OR EXISTS(SELECT 1 FROM counter_signatures g WHERE g.session_id = s.id AND g.slip_id IS NOT NULL) "
                        + " OR EXISTS(SELECT 1 FROM counter_session_slips b WHERE b.session_id = s.id)) AS printed "
                        + "FROM counter_sessions s "
                        + "WHERE device_id = ? AND status = 'IN_PROGRESS' "
                        + "ORDER BY created_at DESC LIMIT 1",
                (rs, n) -> new ClaimedSession(
                        rs.getObject("id", UUID.class), rs.getString("step"),
                        // 熟練モードの印は「交接で判定した人」のもの。iPad で人が替わったら外して全部言う（替わった人の判定は持たない）。「今回だけ」の後に人が決まればその人の判定へ
                        CounterVoiceFamiliarService.forCurrentPerson(jdbc, rs.getString("display_json"), rs.getObject("customer_id", Long.class)),
                        rs.getString("consent_version"),
                        rs.getObject("expires_at", LocalDateTime.class), rs.getString("reception_mode"),rs.getObject("verification_id",UUID.class),rs.getObject("test_mode",Boolean.class),
                        rs.getBoolean("printed")),
                deviceId);
        return rows.stream().findFirst();
    }

    /** 3-10 の控え: 受付 id → (その時の客, 答え)。客が替われば数え直す。古い受付から捨てる（上限 512） */
    private record GreetMemo(long customerId, Boolean returning) { }
    private final Map<UUID, GreetMemo> greetMemo = Collections.synchronizedMap(new LinkedHashMap<>(64, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<UUID, GreetMemo> eldest) { return size() > 512; }
    });

    /**
     * 3-10（iPad 流程改版草稿 52HLVbtLd7ojozowwZKt12）: この受付の客が<b>以前にも来たことがあるか</b>。
     * 確認頁の挨拶「いつもありがとうございます」だけに使う。
     *
     * <p>来た＝この客に、この受付に結ばれていない作廃でない伝票が 1 枚以上ある、または終わった別の受付が 1 件以上ある。
     * 🔴 時刻では比べない —— {@code counter_sessions.created_at} と {@code slips.created_at} は書き手が違い、
     * UTC と JST が同居し得る（CLAUDE.md「時刻列」）。この受付自身の伝票は id で外す。</p>
     *
     * <p>客が付いていない受付は null（挨拶は「初めて」の句）。読めなかったら null —— 挨拶で営業を止めない。</p>
     */
    public Boolean greetReturningFor(UUID sessionId) {
        if (sessionId == null) return null;
        try {
            List<Long> owner = jdbc.query("SELECT customer_id FROM counter_sessions WHERE id = ?",
                    (rs, n) -> rs.getObject("customer_id", Long.class), sessionId);
            Long customerId = owner.isEmpty() ? null : owner.get(0);
            if (customerId == null) return null;
            GreetMemo memo = greetMemo.get(sessionId);
            if (memo != null && memo.customerId() == customerId) return memo.returning();
            Boolean returning = jdbc.queryForObject("""
                    SELECT EXISTS(
                             SELECT 1 FROM slips sl
                              WHERE sl.customer_id = ? AND COALESCE(sl.status, '') <> 'VOID'
                                AND sl.id IS DISTINCT FROM (SELECT s.slip_id FROM counter_sessions s WHERE s.id = ?)
                                AND NOT EXISTS (SELECT 1 FROM counter_session_slips b WHERE b.session_id = ? AND b.slip_id = sl.id))
                        OR EXISTS(
                             SELECT 1 FROM counter_sessions o
                              WHERE o.customer_id = ? AND o.id <> ? AND o.status = 'COMPLETED')
                    """, Boolean.class, customerId, sessionId, sessionId, customerId, sessionId);
            greetMemo.put(sessionId, new GreetMemo(customerId, returning));
            return returning;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * <b>その受付がどう終わったか</b>を、その端末に限って答える（裁定 4-3 / 62-5a・2026-09-16）。
     *
     * <h2>なぜ要るか</h2>
     *
     * <p>{@link #currentForDevice} は {@code status='IN_PROGRESS'} だけを返すので、
     * PC が取り消した瞬間から iPad には<b>「無い」としか見えない</b>。
     * 「無い」の理由が判らないと、iPad は取消（裁定 4-3: 「係員が取り消しました」と
     * 名乗って 3 秒で待機へ・内容は捨てる）と一時中断（裁定 62-5a: 黙って待機へ戻り
     * 次の客を迎える・内容は<b>残す</b>）を区別できない。
     * <b>1 つにまとめてはいけない</b> —— まとめると、客が席を外しただけなのに
     * 「取り消しました」と画面が嘘をつく。</p>
     *
     * <h2>🔴 端末を条件に入れる</h2>
     *
     * <p>{@code device_id} で絞るので、設備資格では<b>自分が担当した 1 件</b>しか見られない
     * （裁定 B-12: 顧客を引く・一覧する能力を持たせない）。返すのは状態の語だけで、
     * 氏名も住所も載せない。</p>
     *
     * <h2>🔴 客が明細を確認した後（COMPLETED）は、PC を待つ（Q-17・大王 2026-09-26）</h2>
     *
     * <p>「明细页面直到 pc 点击了记入出纳账就返回待机」。確認済みの受付は、戻ってよくなるまで
     * {@value #AWAITING_PC} と答える（iPad は明細を出したまま待つ）。戻ってよくなったら {@code COMPLETED}、
     * 次のお客様がこの iPad に来ていれば {@value #COMPLETED_NEXT}（「ありがとう」を出さずにすぐ譲る）。
     * 合図と兜底の判断は {@link CounterAwaitRelease}（買い＝出納帳へ記入・売り＝印刷・最後の動作から N 分）。</p>
     *
     * <p>⚠️ 古い iPad は確認した瞬間に自分で待機へ戻り、この問いを投げない —— 答えを変えても影響しない。</p>
     *
     * @return その受付の現在の状態。別端末の受付・存在しない id は {@code empty}
     */
    public Optional<String> outcomeOf(UUID sessionId, UUID deviceId) {
        if (sessionId == null || deviceId == null) return Optional.empty();
        closeDueResidents(deviceId, null, LocalDateTime.now(JST));
        releasePrintedSalesOn(deviceId, LocalDateTime.now(JST), false);
        releaseSettledPurchases(deviceId, LocalDateTime.now(JST));
        List<String> rows = jdbc.query(
                "SELECT status, cancel_reason FROM counter_sessions WHERE id = ? AND device_id = ?",
                (rs, n) -> {
                    String reason = rs.getString("cancel_reason");   // null あり（List.of(...).contains は NPE）
                    // 店員が PC で渡し替えただけ。客に「取り消されました」と言わず、そのまま次の受付へ移る
                    if ("CANCELLED".equals(rs.getString("status"))
                            && (REPLACED_BY_PC.equals(reason) || REPLACED_BY_CORPORATE_QUICK.equals(reason))) return REPLACED;
                    return "EXPIRED".equals(rs.getString("status"))
                            && ("SALE_PRINTED".equals(reason) || CounterDetailConfirmations.CLOSED_BY_PC.equals(reason)
                                || CounterDetailConfirmations.CLOSED_SHIFT_END.equals(reason)
                                || CounterIpadAutoClose.closedByPrinting(reason))
                            ? "COMPLETED" : rs.getString("status");
                }, sessionId, deviceId);
        Optional<String> status = rows.stream().findFirst();
        /* 🔴 確認済みで常駐中: 販売（IN_PROGRESS のまま）も買取（COMPLETED）も、PC が閉じるまで明細を出して待つ */
        if (status.isPresent() && List.of("IN_PROGRESS", "COMPLETED").contains(status.get())
                && CounterDetailConfirmations.active(jdbc, sessionId)) return Optional.of(AWAITING_PC);
        if (status.isEmpty() || !"COMPLETED".equals(status.get())) return status;
        if (isSaleSession(sessionId)) return status;
        return Optional.of(awaitOutcome(sessionId, deviceId));
    }

    /**
     * 確認済みで PC を待っている受付（{@value #AWAITING_PC}）の<b>明細の指紋</b>（Q-20261008-19）。
     *
     * <p>🔴 {@link #currentForDevice} は IN_PROGRESS しか返さないので、買取の確認後（COMPLETED）は iPad の応答に
     * 受付の中身が載らず、版が {@code ended} だけになる。すると PC が明細を直して送り直しても版が動かず、
     * iPad の長ポーリングが<b>叩き起こされないまま上限（約 25 秒）まで眠る</b>（実測 25.4 秒・確認前は約 10ms）。
     * 待っている間も PC の再送が iPad へ届くよう、この受付の {@code display_json} の指紋を版へ足す。</p>
     *
     * <p>⚠️ 中身そのものから作る（更新時刻ではない）ので、同じ明細の送り直し（中身が同じ）では指紋が動かず、
     * 起こしっぱなしにならない。常駐していない受付・別端末の受付は {@code null}。</p>
     */
    public String awaitingDisplayFingerprint(UUID sessionId, UUID deviceId) {
        if (sessionId == null || deviceId == null) return null;
        List<String> rows = jdbc.query("SELECT display_json FROM counter_sessions WHERE id = ? AND device_id = ?",
                (rs, n) -> rs.getString("display_json"), sessionId, deviceId);
        if (rows.isEmpty() || rows.getFirst() == null) return null;
        return com.scrapmetalrecycling.util.Sha256.hex(rows.getFirst().getBytes(java.nio.charset.StandardCharsets.UTF_8)).substring(0, 32);
    }

    /** 確認済みの受付の iPad が、まだ PC を待っている（明細を出したまま） */
    public static final String AWAITING_PC = "AWAITING_PC";
    /** 次のお客様がこの iPad に来たので、待たずに譲った（「ありがとう」を出さない） */
    public static final String COMPLETED_NEXT = "COMPLETED_NEXT";

    private String awaitOutcome(UUID sessionId, UUID deviceId) {
        // PC が閉じた確認（V134）は印刷・記入・時間を待たずに「終わった」。次の客が来ていても譲る形ではなく普通の完了
        if (CounterDetailConfirmations.closed(jdbc, sessionId)) return "COMPLETED";
        List<CounterAwaitRelease.Input> inputs = jdbc.query(
                "SELECT sl.slip_type, sl.status AS slip_status, sl.printed_at, sl.ledger_confirmed_at, sl.payment_method, "
                        + "GREATEST(s.details_confirmed_at, s.collected_at) AS last_action_at, "
                        + "EXISTS (SELECT 1 FROM counter_sessions n WHERE n.device_id = s.device_id AND n.id <> s.id "
                        + "        AND n.status IN ('PENDING','IN_PROGRESS')) AS next_waiting "
                        + "FROM counter_sessions s LEFT JOIN slips sl ON sl.id = s.slip_id "
                        + "WHERE s.id = ? AND s.device_id = ?",
                (rs, n) -> new CounterAwaitRelease.Input(
                        rs.getString("slip_type"), rs.getString("slip_status"),
                        rs.getObject("printed_at", LocalDateTime.class),
                        rs.getObject("ledger_confirmed_at", LocalDateTime.class),
                        rs.getObject("last_action_at", LocalDateTime.class),
                        idleMinutes(), rs.getBoolean("next_waiting"), rs.getString("payment_method")),
                sessionId, deviceId);
        if (inputs.isEmpty()) return "COMPLETED";   // 読めなければ待たせない（iPad を抱えたままにしない）
        return switch (CounterAwaitRelease.decide(inputs.get(0), LocalDateTime.now(JST))) {
            case AWAITING -> AWAITING_PC;
            case NEXT_CUSTOMER -> COMPLETED_NEXT;
            case SETTLED, TIMED_OUT -> "COMPLETED";
        };
    }

    /**
     * 客が送信した。<b>同意を押していない内容はここへ来ない</b>（裁定 67-2 —— 前端が送らない）。
     *
     * <p>🔴 {@code completedStep} は<b>たった今終わった段</b>（{@link #markStep} の
     * {@code enteringStep} とは意味が反対）。引数名を分けてあるのはそのため ——
     * 同じ {@code step} という名前だった頃は、取り違えても例外が出ず
     * 法定の時刻が静かに別の列へ入った（需求書 §7.2d-2）。</p>
     *
     * <p>⚠️ {@code deviceId} を条件に入れているのは、別の端末が他人のセッションへ
     * 書き込めないようにするため。設備資格は「この 1 回の接客」しか触れない（B-12）。</p>
     */
    @Transactional
    public void confirm(UUID sessionId, UUID deviceId, String submittedJson, String completedStep) {
        confirm(sessionId,deviceId,submittedJson,completedStep,null);
    }
    @Transactional
    public void confirm(UUID sessionId,UUID deviceId,String submittedJson,String completedStep,String operatorDocumentChoiceVersion) {
        confirm(sessionId,deviceId,submittedJson,completedStep,operatorDocumentChoiceVersion,null);
    }
    /**
     * @param seenDetailsRev 客が署名の前に見た明細の修訂（拆単だけが送る）。今の修訂と違えば断る ——
     *        拆単は署名の後に自動で確定するので、断らないと客の見ていない金額が「確認済み」になる
     */
    @Transactional
    public void confirm(UUID sessionId,UUID deviceId,String submittedJson,String completedStep,String operatorDocumentChoiceVersion,String seenDetailsRev) {
        confirm(sessionId,deviceId,submittedJson,completedStep,operatorDocumentChoiceVersion,seenDetailsRev,false);
    }
    /**
     * @param perkPending この確定のすぐ後に特典の新版の全面が出て、客はまだ選んでいない（iPad が言う）。
     *        確定と同じ事務で「まだ選んでいます」を控える —— 先に刷ってある便は、控える前の隙間で 30 秒が走り出すため
     */
    @Transactional
    public void confirm(UUID sessionId,UUID deviceId,String submittedJson,String completedStep,String operatorDocumentChoiceVersion,String seenDetailsRev,boolean perkPending) {
        completedStep=CounterStep.of(completedStep).name();
        CounterDocumentCustomerChoiceService.requireAgentSource(jdbc,sessionId,deviceId,operatorDocumentChoiceVersion,true);
        if(List.of("SIGNATURE","DETAILS","DONE").contains(completedStep)) CounterSeparateVisitorService.requireCapturedSource(jdbc,sessionId);
        requirePurchaseSession(sessionId, deviceId);
        boolean quick=CounterQuickVisitService.QUICK.equals(new CounterQuickVisitService(jdbc).modeOf(sessionId));
        if(quick) {
            if(!"DETAILS".equals(completedStep) || !hasSignature(sessionId))
                throw new IllegalStateException("快速署名は本次の署名と明細確認が必要です");
            ObjectNode clean=OCR_JSON.createObjectNode(); JsonNode input=CounterQuickVisitService.parse(submittedJson);
            if(!input.path("detailsConfirmed").asBoolean(false)) throw new IllegalStateException("お客様の明細確認が必要です");
            for(String key:List.of("detailsConfirmed","details")) if(input.has(key)) clean.set(key,input.get(key));
            submittedJson=clean.toString();
        } else submittedJson = preserveConfirmedParty(sessionId, submittedJson);
        /* 🔴 司機直接署名（Q-21）: 申告はサーバが印から作ったものだけ。ここで iPad の申告に差し替えられると、
           「申告なし・署名のみ」と読むべき受付が iPad の文面つきの申告に化ける。印があるのに受付が変わっていれば 409。 */
        if (!quick && CounterDriverDirect.requireCurrent(jdbc, sessionId)) {
            submittedJson = CounterDriverDirect.declaredJson(CounterDriverDirect.stamp(
                    jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, sessionId)));
        } else if (!quick) {
            // 署名は前の段で済んでいる。ここでは断らず、サーバだけが書く鍵と放行の写しだけを正す（2026-10-11）
            submittedJson = guardTabletDeclaration(sessionId, submittedJson, false);
        }
        if (submittedJson == null || submittedJson.isBlank()) {
            throw new IllegalArgumentException("送信された内容が空です");
        }
        // 🔴 知らない段は受け取らない（表の CHECK と同じ集合）。ここを通さないと、
        //    どの列にも当たらず「確認した時刻がどこにも残らない」で静かに終わる
        CounterStep confirmed = CounterStep.of(completedStep);
        LocalDateTime now = LocalDateTime.now(JST);
        /* 🔴 <b>刻む列は段が持っている</b>（{@link CounterStep#confirmedColumn}）。
           以前はここに 4 本の CASE を並べ、`markStep` 側にも手書きの対応表が在った ——
           同じ順序を 2 か所に書くと、段を並べ替える便で片方だけ直る。
           ⚠️ 列名は enum の定数で、外から来た文字列ではない（だから連結してよい）。
           ⚠️ COALESCE で<b>最初の 1 回だけ</b>残す。客が戻って確認し直しても、
              最初に確認した時刻が法定記録としての意味を持つ。 */
        String column = confirmed.confirmedColumn();
        if (confirmed == CounterStep.IDENTITY && CounterManualDeclarationService.isManualSession(jdbc,sessionId)) column=null;
        /* 🔴 明細の確認を控える（どの修訂・どの合計に客が同意したか・1 回 = 1 行）。
           ⚠️ 開き直した受付（送信済み）では申告を上書きしない —— 確認し直してもらうのは明細だけで、
              iPad が途中で再読込していると空の申告が来る（法定の申告を消さない） */
        List<String> current = jdbc.queryForList(
                "SELECT display_json FROM counter_sessions WHERE id = ? AND device_id = ? FOR UPDATE",
                String.class, sessionId, deviceId);
        String displayNext = null;
        String detailsRevConfirmed = null;
        ObjectNode confirmedSync = null;
        JsonNode perkChoice = null;
        Long detailsTotalConfirmed = null;
        if (confirmed == CounterStep.DETAILS && !current.isEmpty()) {
            ObjectNode display = displayObject(current.getFirst());
            ObjectNode sync = detailsSyncOf(current.getFirst());
            if(quick) {
                JsonNode client=CounterQuickVisitService.parse(submittedJson).path("details");
                if(!client.hasNonNull("rev") || !client.hasNonNull("total")
                        || !client.path("rev").asText().equals(sync.path("rev").asText())
                        || !sync.hasNonNull("total") || client.path("total").asLong()!=sync.path("total").asLong())
                    throw new IllegalStateException("明細が更新されています。新しい明細を見て確認してください");
            }
            if(seenDetailsRev!=null && !seenDetailsRev.equals(sync.path("rev").asText()))
                throw new IllegalStateException("明細が更新されています。新しい明細を見て確認してください");
            // 🔴 係員が撤回した明細は確認させない（裁定・明細の撤回 2026-11-25）。直した明細が届くまで待つ
            if(sync.hasNonNull(WITHDRAWN_REV))
                throw new IllegalStateException(DETAILS_WITHDRAWN_MESSAGE);
            // 撤回を口頭の確認で終えた後（送り直していない）に、古い画面の確定が遅れて届いた。通すと口頭で確かめた金額が消える（A 審 #1872 意見 1）
            if(!sync.hasNonNull("rev") && sync.path("withdrawals").size()>0)
                throw new IllegalStateException(DETAILS_WITHDRAWN_MESSAGE);
            // 拆単は署名の後に自動で確定する口。署名の無い確定はここで止める（iPad の判断だけに任せない・A 審 #1320）
            // 開き直しでは splitTurn が消えるので印の両方を見る（A 審 #1323 F1）
            if(!quick && (display.hasNonNull("splitTurn") || display.hasNonNull(CounterSplitRelayService.RESIGN_KEY)) && !Boolean.TRUE.equals(jdbc.queryForObject(
                    "SELECT signed_at IS NOT NULL FROM counter_sessions WHERE id = ?", Boolean.class, sessionId)))
                throw new IllegalStateException("署名が済んでいません");
            sync.put("confirmedRev", sync.path("rev").asText(""));
            detailsRevConfirmed = sync.path("rev").asText("");
            confirmedSync = sync;
            detailsTotalConfirmed = sync.hasNonNull("total") ? sync.get("total").asLong() : null;
            if (sync.hasNonNull("total")) sync.put("confirmedTotal", sync.get("total").asLong());
            else sync.remove("confirmedTotal");
            com.fasterxml.jackson.databind.node.ArrayNode log = sync.path("log").isArray()
                    ? (com.fasterxml.jackson.databind.node.ArrayNode) sync.get("log") : sync.putArray("log");
            ObjectNode entry = log.addObject().put("rev", sync.path("rev").asText("")).put("at", now.toString());
            if (sync.hasNonNull("total")) entry.put("total", sync.get("total").asLong());
            display.set(DETAILS_SYNC, sync);
            if (perkPending) CounterPerkChoiceService.markPending(display, now);
            perkChoice = display.path(CounterPerkChoiceService.KEY);
            displayNext = display.toString();
        }
        StringBuilder sql = new StringBuilder(
                "UPDATE counter_sessions SET status = 'COMPLETED', step = 'DONE', "
                        + "submitted_json = CASE WHEN submitted_at IS NULL THEN ? ELSE submitted_json END, "
                        + "submitted_at = COALESCE(submitted_at, ?), updated_at = ?");
        List<Object> args = new ArrayList<>(List.of(submittedJson, now, now));
        if (displayNext != null) {
            sql.append(", display_json = ?");
            args.add(displayNext);
        }
        if (column != null) {
            sql.append(", ").append(column).append(" = COALESCE(").append(column).append(", ?)");
            args.add(now);
        }
        // 🔴 期限を過ぎていれば掃除の前でも通さない（1.3 分診 c）。掃除は 1 分ごとなので、その隙間に送信が通っていた
        sql.append(" WHERE id = ? AND device_id = ? AND status = 'IN_PROGRESS' AND expires_at > ?");
        args.add(sessionId);
        args.add(deviceId);
        args.add(now);
        int changed = jdbc.update(sql.toString(), args.toArray());
        if (changed == 0) {
            // 取消・期限切れ・別端末。どれも「この端末がいま書ける状態ではない」で同じ扱い
            throw new ResourceNotFoundException("この受付はすでに終了しています");
        }
        /* 買取の明細確認も「PC が閉じるまで iPad に残す」印を控える（V134）。署名は前の段で済んでいる */
        if (detailsRevConfirmed != null) {
            CounterDetailConfirmations.recordPurchase(jdbc, sessionId, deviceId, detailsRevConfirmed,
                    detailsTotalConfirmed, now);
            if (confirmedSync != null) stampAutoCloseIfPrinted(sessionId, confirmedSync, detailsRevConfirmed, perkChoice, now);
        }
        log.info("counter session confirmed id={} device={} step={}", sessionId, deviceId, confirmed);
        /* 便3 後半: 内容が変わったので `/session` で待っている iPad を起こす。
           起こさないと画面は次の巡回まで古いまま —— 例外もテスト失敗も出ない。 */
        wakeWaitersAfterCommit();
    }

    /**
     * OCR 平板 v3.2 T3b ③（大王 10-10 草稿）: 証件が読めない／時間切れの頁で、客が「証明書がない」を押した。
     *
     * <p>🔴 <b>PC へ知らせるだけ</b>。道（客が書く・代わりに打つ・PC で読む・読み直す）は選ばない ——
     * 「控制权在操作员，不要客户自己」（09-18）はそのまま。客が押せるのは「お店の人に伝える」までで、
     * 何を選ぶかは PC の受付条の 4 つの道から操作員が決める。</p>
     *
     * <p>断るのは: 他の端末・終わった受付・販売・もう証件が<b>読めた</b>・もう道を選んだ・署名済み（押す意味が無い）。
     * 🔴 置いたが読めなかった 1 枚（{@link #intakeRead} が偽）は「証件がある」に数えない —— 平板は「もう一度置いてください」の頁で、
     * そこから押すのがこの釦の本来の場面（本番 10-17: 14 日で 22 回、ここで 409 を返して客の知らせを落としていた）。
     * 何度押しても最初の時刻を残す（PC の知らせが押すたびに跳ねない）。既に知らせてあれば、道・読めた・署名の断りより先に成功で返す（送り直しの冪等）。</p>
     */
    @Transactional
    public void requestIdExit(UUID sessionId, UUID deviceId) {
        requirePurchaseSession(sessionId, deviceId);
        var rows = jdbc.queryForList("SELECT s.display_json, s.intake_id, s.signed_at, s.status, i.ocr_status, i.ocr_json "
                + "FROM counter_sessions s LEFT JOIN customer_id_document_intake i ON i.id = s.intake_id "
                + "WHERE s.id = ? AND s.device_id = ? FOR UPDATE OF s", sessionId, deviceId);
        if (rows.isEmpty() || !List.of("PENDING", "IN_PROGRESS").contains(rows.getFirst().get("status")))
            throw new ResourceNotFoundException("この受付はすでに終了しています");
        var row = rows.getFirst();
        ObjectNode display = displayObject((String) row.get("display_json"));
        /* 🔴 既に記録した知らせは、その後に何が起きていても成功で返す（Codex 審査 #883）。1 回目は記録されたが
           応答が平板へ届かず送り直したとき、その間に PC が道を選んでいた（読めた・署名した）からといって 409 を返すと、
           送り直しが全部落ちて平板は「届かなかった」と客に言う —— 店員はもう応じているのに。
           ここより前の端末・状態の確かめ（本人の受付・受付中）は省かない */
        if (display.has(ID_EXIT_REQUESTED_AT)) return;
        boolean read = row.get("intake_id") != null && intakeRead((String) row.get("ocr_status"), (String) row.get("ocr_json"));
        if (read || row.get("signed_at") != null || idExitRouteOf(display.toString()) != null)
            throw new IllegalStateException("この受付では「証明書がない」を受けられません");
        display.put(ID_EXIT_REQUESTED_AT, LocalDateTime.now(JST).toString());
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                display.toString(), LocalDateTime.now(JST), sessionId);
        log.info("counter session id-exit requested by customer id={}", sessionId);
        wakeWaitersAfterCommit();
    }

    /** 客が「私ではありません」を押した（裁定 28-2: 本次は作廃、証件の読取結果は請求側に残す）。 */
    @Transactional
    public void reject(UUID sessionId, UUID deviceId) {
        requirePurchaseSession(sessionId, deviceId);
        int changed = jdbc.update(
                "UPDATE counter_sessions SET status = 'CANCELLED', cancel_reason = 'NOT_ME', "
                        + DISCARD_DECLARATION_UNLESS_SIGNED + ", updated_at = ? "
                        + "WHERE id = ? AND device_id = ? AND status = 'IN_PROGRESS'",
                LocalDateTime.now(JST), sessionId, deviceId);
        if (changed == 0) throw new ResourceNotFoundException("この受付はすでに終了しています");
        log.info("counter session rejected by customer id={}", sessionId);
    }

    /**
     * 便3: <b>段を動かさずに</b>、客がいま打っている申告だけを控える（停筆 1 秒ごと）。
     *
     * <h2>なぜ {@link #markStep} を使い回さないのか</h2>
     *
     * <p>あちらの引数 {@code enteringStep} は「<b>これから入る段</b>」という意味を持ち、
     * <b>一つ前の段の時刻列</b>へ刻む（{@link CounterStep#enteredColumn}）。
     * 同じ段を渡し続けても COALESCE のおかげで害は出ないが、
     * <b>「段を進める」関数を「段を進めない」目的で呼ぶ</b>ことになる。
     * この仓库は既に「{@code step} という同じ名前が 2 つの逆の意味を持つ」形で
     * 法定の時刻を違う列へ載せかけている —— そこへ 3 つ目の意味を足さない。</p>
     *
     * <h2>何を守るか</h2>
     *
     * <ul>
     *   <li><b>段も時刻列も 1 つも触らない。</b>触るのは {@code submitted_json} と {@code updated_at} だけ</li>
     *   <li><b>空は書かない。</b>打ちかけを消してから 1 秒止まった便で、控えを空へ戻さない</li>
     *   <li><b>引き当ては走らせない</b>（{@link #markStep} と違う点）。1 秒ごとに証件の照合を
     *       掛けると、客が 1 人打っている間に何十回も問い合わせが飛ぶ。
     *       身元が決まるのは<b>段を進めた瞬間</b>で十分（裁定 71-1 の口径は変わらない）</li>
     *   <li><b>終わった受付には書かない</b>（{@code status = 'IN_PROGRESS'} と端末の一致で門）</li>
     * </ul>
     *
     * <p>⚠️ 返り値を持たせない —— 送れたかどうかは HTTP の応答で足り、
     * iPad 側は失敗したら<b>次の停筆でもう一度送る</b>（`counterIdleSync` の `nextLastSent`）。</p>
     */
    @Transactional
    public void saveDeclared(UUID sessionId, UUID deviceId, String declaredJson) {
        requirePurchaseSession(sessionId, deviceId);
        new CounterQuickVisitService(jdbc).refusePersonal(sessionId,deviceId);
        declaredJson = preserveConfirmedParty(sessionId, dropTabletReleases(declaredJson));
        if (declaredJson == null || declaredJson.isBlank()) {
            return;   // 空で上書きしない（打ちかけを消した便で控えを空へ戻さない）
        }
        /* 🔴 署名後（印刷前）に客が確認頁へ戻って打っている途中の値で、署名した申告を上書きしない（2026-10-14）。
           以前はここで上書きされ、後の「進む」が「内容は同じ」と見て署名を無効にしなかった ——
           PC は新しい申告に古い署名を付けて刷れた。直した内容は「進む」（markStep）で比べ、違えば署名し直し */
        var current = jdbc.queryForList(
                "SELECT * FROM counter_sessions WHERE id=? AND device_id=? AND status='IN_PROGRESS'", sessionId, deviceId);
        // 終わった受付は従来どおり「終了しています」（署名済みでも黙って戻らない）
        if (current.isEmpty()) throw new ResourceNotFoundException("この受付はすでに終了しています");
        if (CounterSignatureRevision.touched(jdbc, current.getFirst())) return;
        int changed = jdbc.update(
                // 客が申告を書いた ＝ 操作。無操作タイムアウトを延ばす（大王 2026-09-26）
                "UPDATE counter_sessions SET submitted_json = ?, updated_at = ?, expires_at = ? "
                        + "WHERE id = ? AND device_id = ? AND status = 'IN_PROGRESS'",
                declaredJson, LocalDateTime.now(JST), nextExpiry(LocalDateTime.now(JST)), sessionId, deviceId);
        if (changed == 0) {
            throw new ResourceNotFoundException("この受付はすでに終了しています");
        }
        /* 便3 後半: 内容が変わったので `/session` で待っている iPad を起こす。
           起こさないと画面は次の巡回まで古いまま —— 例外もテスト失敗も出ない。 */
        wakeWaitersAfterCommit();
    }

    /**
     * 自動保存の写しから、<b>server だけが書く</b>放行の写し（{@code skipReleasedBy}・{@code nameReleasedBy}）を捨てる（A 審 #740 P3）。
     * 平板が送った同名の鍵は偽物 —— 残すと PC と台帳が「係員が放行した」と読む。本物は後の {@link #preserveConfirmedParty} が
     * 受付の {@code contactWaiver} から刻み直す。{@code contactPending}（平板の「止まっている」印）は残す。
     */
    static String dropTabletReleases(String envelopeJson) {
        if (envelopeJson == null || envelopeJson.isBlank()) return envelopeJson;
        ObjectNode envelope = displayObject(envelopeJson);
        if (!(envelope.get("declared") instanceof ObjectNode declared)) return envelopeJson;
        if (!declared.has(CounterPartyRegistrationService.SKIP_RELEASED_BY) && !declared.has(CounterPartyRegistrationService.NAME_RELEASED_BY))
            return envelopeJson;
        declared.remove(List.of(CounterPartyRegistrationService.SKIP_RELEASED_BY, CounterPartyRegistrationService.NAME_RELEASED_BY));
        return envelope.toString();
    }

    /**
     * 進んだ段（本人確認が済んだ等）。画面の「いまどこ」を PC へ見せる。
     *
     * <p>🔴 {@code enteringStep} は<b>これから入る段</b>で、刻むのは<b>その一つ前</b>の列
     * （{@link #confirm} の {@code completedStep} とは意味が反対）。</p>
     *
     * <p>🔴 {@code declaredJson} が付いていれば <b>{@code submitted_json} も一緒に残す</b>
     * （大王 2026-09-19 実機）。以前は客の申告が {@link #confirm} ——
     * <b>署名の瞬間</b>にしか上がらず、PC は顧客名を得られないまま「明細を送る」が押せず、
     * 客は明細を確認できず署名に辿り着けない、という<b>閉じた死鎖</b>になっていた。</p>
     *
     * <p>⚠️ {@link #confirm} は status を {@code COMPLETED} にするので<b>途中では呼べない</b>。
     * ここは status も {@code submitted_at} も動かさない —— <b>受付が終わったことにはしない</b>。
     * 主档へ書く資格は従来どおり「収下」({@code collected_at}) を通ってから。</p>
     *
     * <p>⚠️ 後から来た {@link #confirm} の全量が上書きする。途中の値は<b>途中まで</b>の写し。</p>
     */
    @Transactional
    public void markStep(UUID sessionId, UUID deviceId, String enteringStep, String declaredJson) {
        markStep(sessionId,deviceId,enteringStep,declaredJson,null);
    }
    @Transactional
    public void markStep(UUID sessionId,UUID deviceId,String enteringStep,String declaredJson,String operatorDocumentChoiceVersion) {
        enteringStep=CounterStep.of(enteringStep).name();
        CounterDocumentCustomerChoiceService.requireAgentSource(jdbc,sessionId,deviceId,operatorDocumentChoiceVersion,
                List.of("SIGNATURE","DETAILS","DONE").contains(enteringStep));
        if(List.of("DETAILS","DONE").contains(enteringStep)) CounterSeparateVisitorService.requireCapturedSource(jdbc,sessionId);
        requirePurchaseSession(sessionId, deviceId);
        boolean quick=CounterQuickVisitService.QUICK.equals(new CounterQuickVisitService(jdbc).modeOf(sessionId));
        CounterStep entering = CounterStep.of(enteringStep);
        if(quick && entering != CounterStep.SIGNATURE && entering != CounterStep.DETAILS)
            throw new IllegalStateException("快速署名では本人情報の段へ進めません");
        if(quick && entering == CounterStep.DETAILS && !hasSignature(sessionId))
            throw new IllegalStateException("本次の署名がまだ保存されていません");
        declaredJson = quick ? null : preserveConfirmedParty(sessionId, declaredJson);
        /* 🔴 <b>偏移はここで手書きしない</b>（{@link CounterStep#enteredColumn}）——
           「PROFILE へ入る ＝ 本人確認が済んだ」は段の並びから導く。
           ⚠️ DONE へ入る便でも signed_at が刻まれるようになった（従来は
              `confirm('SIGNATURE')` を通らないと永久に空だった）。 */
        String column = quick ? (entering == CounterStep.DETAILS ? "signed_at" : null) : entering.enteredColumn();
        // 手入力でPROFILEへ進むことは証件の本人確認ではない。
        if (!quick && entering.previous() == CounterStep.IDENTITY
                && CounterManualDeclarationService.isManualSession(jdbc,sessionId)) column=null;
        /* 🔴 司機直接署名（Q-21）: 採用が済んだ受付は確認頁を飛ばして SIGNATURE へ入る。
           profile / identity の確認時刻は<b>盖さない</b>（客は確認していない・台帳は「署名のみ」と読む）。
           申告の来歴 REUSED_FRONT_DIRECT はサーバが印から作る（iPad が送った declaredJson は使わない）。
           印があるのに受付が変わっていれば 409。 */
        if (!quick && entering == CounterStep.SIGNATURE && CounterDriverDirect.requireCurrent(jdbc, sessionId)) {
            column = null;
            declaredJson = CounterDriverDirect.declaredJson(CounterDriverDirect.stamp(
                    jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, sessionId)));
        } else if (!quick) {
            declaredJson = guardTabletDeclaration(sessionId, declaredJson, entering == CounterStep.SIGNATURE);
        }
        boolean carries = declaredJson != null && !declaredJson.isBlank();
        /* 🔴 署名後・印刷前に客が確認頁で直して「進む」（申告経路・PC 指定なし）。内容が違えば前の署名を控えへ移して
           無効にし、署名の頁へ（大王 2026-10-14 23:20・A 審査）。印刷済みは止める（#58）。
           明細の段（DETAILS / DONE）では無効にしない —— 署名した直後の便。中身が違えば署名した申告を残す（上書きしない） */
        if (!quick && carries) {
            var locked = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? AND device_id=? FOR UPDATE", sessionId, deviceId);
            if (!locked.isEmpty() && CounterSignatureRevision.touched(jdbc, locked.getFirst())) {
                var row = locked.getFirst();
                JsonNode signed = CounterSignatureRevision.signedDeclared(row);
                JsonNode incoming = displayObject(declaredJson).path("declared");
                if (!CounterSignatureRevision.sameContent(signed, incoming)) {
                    if (entering == CounterStep.PROFILE || entering == CounterStep.SIGNATURE) {
                        CounterSignatureRevision.voidForEdit(jdbc, row, CounterSignatureRevision.identityChanged(signed, incoming),
                                CounterSignatureRevision.EDITED_AFTER_SIGN);
                    } else {
                        CounterSignatureRevision.requireNotAttached(jdbc, row);
                        log.warn("counter declaration differs after signature; keeping signed declaration session={} step={}", sessionId, entering);
                        carries = false;
                    }
                }
            }
        }
        LocalDateTime now = LocalDateTime.now(JST);
        List<Object> args = new ArrayList<>();
        // 客が段を進めた ＝ 操作。無操作タイムアウトを延ばす（大王 2026-09-26「没人碰 3 分钟才过期」）
        // 🔴 ただし署名を終えて明細を待つ段（DETAILS）へ入り、PC がまだ明細を送っていなければ、球は PC 側 ——
        //    称重中は無操作と数えない（A の査読・0 の決定 2026-09-26: 方案 1）。PC が送れば updateDisplay が数え直す
        LocalDateTime expiry = nextExpiry(now);
        if (entering == CounterStep.DETAILS) {
            // ⚠️ findFirst() にしない —— display_json が NULL の行は null 要素になり Optional.of が落ちる
            List<String> displays = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id = ?",
                    String.class, sessionId);
            String display = displays.isEmpty() ? null : displays.get(0);
            if (!CounterIdleExpiry.displayHasItems(display)) expiry = CounterIdleExpiry.awaitingPc(now);
        }
        StringBuilder sql = new StringBuilder("UPDATE counter_sessions SET step = ?, updated_at = ?, expires_at = ?");
        args.add(entering.name());
        args.add(now);
        args.add(expiry);
        if (column != null) {
            sql.append(", ").append(column).append(" = COALESCE(").append(column).append(", ?)");
            args.add(now);
        }
        if (carries) {
            sql.append(", submitted_json = ?");
            args.add(declaredJson);
        }
        // 🔴 期限を過ぎていれば掃除の前でも通さない（1.3 分診 c）
        sql.append(" WHERE id = ? AND device_id = ? AND status = 'IN_PROGRESS' AND expires_at > ?");
        args.add(sessionId);
        args.add(deviceId);
        args.add(now);
        int changed = jdbc.update(sql.toString(), args.toArray());
        if (changed == 0) throw new ResourceNotFoundException("この受付はすでに終了しています");
        /*
         * 🔴 <b>便1 の最後の 1 ホップ</b>（2026-09-20）。
         *
         * <p>客が段を終えるたびに、証件の読みで控えを引く（生年月日の一致＋番号／氏名の部分一致／住所＋姓か名・大王 2026-09-25 19:2x）。
         * 当たれば {@code customer_id} が入り、PC の受付条に<b>名前が出る</b> ——
         * 操作員は「どちら様ですか」を訊かずに済む。これが便1 の目的そのもの。</p>
         *
         * <p>なぜ {@link #confirm} ではなくここか: あちらは status を COMPLETED にするので
         * <b>接客の最後に 1 度</b>しか通らない。名前は<b>客が身元を確かめたその瞬間</b>に
         * 出なければ、操作員は結局口で訊くことになる。</p>
         *
         * <h3>🔴 なぜ「コミットの後」なのか —— 実ブラウザで自己デッドロックを起こした</h3>
         *
         * <p>最初はここで直接呼んでいた。その形だと:</p>
         * <ol>
         *   <li>この {@code @Transactional} が上の UPDATE で<b>この行のロックを握る</b></li>
         *   <li>binder は {@code REQUIRES_NEW}（＝別トランザクション）で<b>同じ行</b>を UPDATE しようとする</li>
         *   <li>別トランザクションなので<b>自分自身のロック解放を待つ</b>。外側は binder の戻りを待つ</li>
         * </ol>
         * <p>結果、{@code /counter-agent/step} が<b>永久に返らない</b>。
         * PostgreSQL の {@code pg_blocking_pids} で連鎖を実測して確認した（2026-09-20）。</p>
         *
         * <p>⚠️ <b>集成テストでは絶対に出ない</b>: あちらはオブジェクトを手で {@code new} するので
         * Spring の代理が挟まらず、{@code @Transactional} も {@code REQUIRES_NEW} も効かない
         * —— 入れ子トランザクションが存在しないから、デッドロックも起きない。
         * 実ブラウザから叩いて初めて出た類の欠陥。</p>
         *
         * <p>コミット後に回せば、行のロックは既に解けている。
         * 引き当てが落ちても段の記録は<b>すでに確定している</b>ので、
         * 「記録の失敗が接客を止めない」も同時に本当になる。</p>
         */
        if(!quick) afterCommit(() -> identityBinder.bindIfPossible(sessionId));
        /* 便3 後半: 内容が変わったので `/session` で待っている iPad を起こす。
           起こさないと画面は次の巡回まで古いまま —— 例外もテスト失敗も出ない。 */
        wakeWaitersAfterCommit();
    }

    /**
     * トランザクションが<b>コミットされてから</b>走らせる。
     *
     * <p>同じ行を触る後続処理をトランザクションの中で呼ぶと、
     * それが別トランザクション（{@code REQUIRES_NEW}）なら<b>自分のロックを待って固まる</b>。
     * 呼び出し側が「この仕事は取引の付帯物で、失敗しても主処理を止めない」と言えるときは、
     * <b>コミットの後</b>へ回すのが唯一の安全な形。</p>
     *
     * <p>⚠️ トランザクションの外から呼ばれたときは<b>その場で走らせる</b> ——
     * 「同期が登録できないから何もしない」にすると、呼び出し経路が変わった日に
     * 機能だけが静かに消える（この仓库が何度も踏んでいる形）。</p>
     */
    private void afterCommit(Runnable task) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            task.run();
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                task.run();
            }
        });
    }

    // ================================================================
    // 長ポーリングの待ち手（V74 と同じ作法）
    // ================================================================

    /** 待ちに入る。起こされた側は<b>自分で</b>{@link #claimPending} を叩く。 */
    public void addWaiter(Runnable waiter) {
        waiters.add(waiter);
    }

    /** 待ちを降りる。応答が決着したら<b>必ず</b>呼ぶ（呼ばないと次の依頼で幽霊が起きる）。 */
    public void removeWaiter(Runnable waiter) {
        waiters.remove(waiter);
    }

    /**
     * 待ってよい上限。<b>心跳が切れない範囲に必ず収める。</b>
     * 心跳は poll に相乗りしているので待っている間 {@code last_seen_at} は進まない ——
     * オフライン判定を超えて待たせると、端末は生きているのに画面が「オフライン」になる。
     */
    public long maxLongPollMillis() {
        return Math.max(1_000L, offlineAfterSeconds * 1000L - HEARTBEAT_SAFETY_MS);
    }

    void wakeWaitersAfterCommit() {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            wakeWaiters();
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { wakeWaiters(); }
        });
    }

    private void wakeWaiters() {
        for (Runnable w : waiters) {
            try {
                w.run();
            } catch (RuntimeException e) {
                // 1 台の待ち手が転んでも他の端末を巻き込まない
                log.warn("counter waiter failed type={}", e.getClass().getSimpleName());
            }
        }
    }

    // ================================================================
    // 掃除
    // ================================================================

    // ================================================================
    // 明細の確認（V134）: 販売＝確認＋署名・PC が閉じるまで iPad に常駐
    // ================================================================

    /**
     * 販売の客が「確認しました」→署名した。買取は {@link #confirm} が同じ印を控える（署名は前の段で済み）。
     *
     * <p>🔴 金額は客が見た版（{@code rev}）と合計（{@code total}）が、いまの {@code detailsSync} と一致するときだけ受ける
     * —— PC が直した直後の古い確認が通ると「客が確認した金額」と印刷する金額がずれる（09-27 の裁定と同じ）。
     * 合計は SlipTaxCalculator が出して PC が送った値を控えたもので、ここでは計算し直さない。</p>
     * <p>🔴 {@code signed_at}・{@code details_confirmed_at}・{@code submitted_*} は書かない（本人確認の法定列ではない）。</p>
     * <p>同じ版の確認が既に有効なら何も変えない（iPad の重ね打ち・再送に強い）。</p>
     */
    @Transactional
    public void confirmSaleDetails(UUID sessionId, UUID deviceId, String rev, Long total,
                                   CounterDetailConfirmations.SaleSignature signature) {
        LocalDateTime now = LocalDateTime.now(JST).truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        List<String> rows = jdbc.queryForList(
                "SELECT display_json FROM counter_sessions WHERE id = ? AND device_id = ? "
                        + "AND status = 'IN_PROGRESS' AND expires_at > ? FOR UPDATE",
                String.class, sessionId, deviceId, now);
        if (rows.isEmpty()) throw new ResourceNotFoundException("この受付はすでに終了しています");
        if (!saleDisplay(rows.getFirst())) throw new IllegalStateException("販売の受付ではありません");
        ObjectNode sync = detailsSyncOf(rows.getFirst());
        if (!sync.hasNonNull("rev") || rev == null || !rev.equals(sync.path("rev").asText())
                || !sync.hasNonNull("total") || total == null || total != sync.path("total").asLong()) {
            throw new IllegalStateException("明細が更新されています。新しい明細を見て確認してください");
        }
        if (CounterDetailConfirmations.activeRevIs(jdbc, sessionId, rev)) return;
        CounterDetailConfirmations.invalidate(jdbc, sessionId, now);
        jdbc.update("INSERT INTO counter_detail_confirmations (id, session_id, device_id, kind, confirmed_at, "
                        + "confirmed_rev, confirmed_total, signature_png, signature_sha256, signature_width, "
                        + "signature_height, signature_points, signature_strokes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                UUID.randomUUID(), sessionId, deviceId, CounterDetailConfirmations.KIND_SALE, now,
                CounterDetailConfirmations.revFingerprint(rev), total,
                signature.png(), CounterDetailConfirmations.sha256(signature.png()), signature.width(),
                signature.height(), signature.points(), signature.strokes());
        // iPad が「確認済み」と読む印は買取と同じ（detailsSync.confirmedRev / confirmedTotal・log）
        ObjectNode display = displayObject(rows.getFirst());
        sync.put("confirmedRev", rev);
        sync.put("confirmedTotal", total);
        com.fasterxml.jackson.databind.node.ArrayNode log = sync.path("log").isArray()
                ? (com.fasterxml.jackson.databind.node.ArrayNode) sync.get("log") : sync.putArray("log");
        log.addObject().put("rev", rev).put("at", now.toString()).put("total", total);
        display.set(DETAILS_SYNC, sync);
        // 期限は営業日の終わりまで（無操作 3 分で閉じない）。日終いの掃除が最後の砦
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ?, expires_at = ? WHERE id = ?",
                display.toString(), now, CounterDetailConfirmations.endOfBusinessDay(now), sessionId);
        wakeWaitersAfterCommit();
    }

    /**
     * PC の「iPad を閉じる」。常駐中の確認を閉じ、受付を終える（販売＝EXPIRED/DONE・買取＝COMPLETED のまま）。
     * 操作員なら誰でも閉じられる（大王 2026-11-07 問答卡「所有操作员都能关」）: 客が確認し終えた画面を待機へ戻すだけで、
     * 署名・確認・伝票は動かさず {@code closed_by} に誰かを残す。担当者の不在で次の客を止めない。
     * 常駐が無い受付（接客中など）には何もしない。二度押しも何もしない（idempotent）。
     *
     * @return 閉じたら true（既に閉じていた・確認が無かったなら false）
     */
    @Transactional
    public boolean closeIpadFromPc(UUID sessionId, CurrentActor actor) { return closeIpadFromPc(sessionId, actor, false); }

    /**
     * @param printed 「印刷成功」に伴う閉じ（true）か、操作員が自分で「iPad を閉じる」を押したか（false）。
     *                印刷に伴う閉じは後から「再表示」できる。自分で閉じたものは再表示しない（裁定 253〔仮番〕）
     */
    @Transactional
    public boolean closeIpadFromPc(UUID sessionId, CurrentActor actor, boolean printed) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        var rows = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id=? FOR UPDATE", String.class, sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        LocalDateTime now = LocalDateTime.now(JST);
        /* 🔴 特典の新版で客がまだ選んでいない・選んだばかりなら、「印刷成功」では閉じない（大王 2026-12-09「没选完不自动关」）。
           閉じる時刻だけ刻んでおく —— 選べば 30 秒で閉じ、次のお客様は待たずに通る。店員が自分で閉じるのは止めない */
        LocalDateTime keepUntil = printed ? CounterPerkHold.keepOpenUntil(perkChoiceOf(rows.getFirst()), now) : null;
        if (keepUntil != null) {
            int kept = jdbc.update("UPDATE counter_detail_confirmations SET auto_close_at = GREATEST(COALESCE(auto_close_at, ?), ?) "
                    + "WHERE session_id = ? AND closed_at IS NULL AND invalidated_at IS NULL", keepUntil, keepUntil, sessionId);
            if (kept > 0) wakeWaitersAfterCommit();
            return false;
        }
        boolean closed = closeResident(sessionId,
                printed ? CounterIpadAutoClose.CLOSED_PRINTED : CounterDetailConfirmations.CLOSED_BY_PC,
                clip(actor.loginCode(), NAME_MAX), now);
        if (closed) log.info("counter iPad closed from PC id={} by={}", sessionId, actor.loginCode());
        return closed;
    }

    /** PC の受付条が読む「お客様確認：済／iPad 表示中」（確認が無ければ empty ＝「未」） */
    public Optional<CounterDetailConfirmations.View> detailConfirmationView(UUID sessionId) {
        // iPad が電波の外でも、PC が見に来た時に時刻どおり閉じる（PC の秒読みと表示を嘘にしない）
        closeDueResidents(null, sessionId, LocalDateTime.now(JST));
        return CounterDetailConfirmations.view(jdbc, sessionId).map(view -> withAutoClose(sessionId, view));
    }

    /** 確認の要約に「閉じるまでの残り・再表示できるか・iPad が次の接客で塞がっているか」を足す（裁定 253〔仮番〕） */
    private CounterDetailConfirmations.View withAutoClose(UUID sessionId, CounterDetailConfirmations.View view) {
        Long remaining = view.ipadShowing() ? autoCloseInMs(sessionId) : null;
        boolean reshowable = reshowTarget(sessionId).isPresent();
        return view.withAutoClose(remaining, reshowable, reshowable && deviceBusyFor(sessionId));
    }

    /** 有効な確認に刻まれた「閉じる時刻」（印刷を出していなければ empty） */
    public Optional<LocalDateTime> autoCloseAt(UUID sessionId) {
        if (sessionId == null) return Optional.empty();
        return jdbc.query("SELECT auto_close_at FROM counter_detail_confirmations "
                        + "WHERE session_id = ? AND closed_at IS NULL AND invalidated_at IS NULL AND auto_close_at IS NOT NULL",
                (rs, n) -> rs.getObject(1, LocalDateTime.class), sessionId).stream().findFirst();
    }

    /** iPad の秒読み用: 閉じるまでの残り（ミリ秒）。印刷を出していなければ null */
    public Long autoCloseInMs(UUID sessionId) {
        LocalDateTime at = autoCloseAt(sessionId).orElse(null);
        // 特典を選ぶのを待っている間の締切は後端の保険（10 分）。秒読みとして iPad にも PC にも見せない
        if (at == null || perkWaiting(sessionId)) return null;
        return CounterIpadAutoClose.remainingMs(at, LocalDateTime.now(JST));
    }

    private static JsonNode perkChoiceOf(String displayJson) {
        return displayObject(displayJson).path(CounterPerkChoiceService.KEY);
    }

    private boolean perkWaiting(UUID sessionId) {
        return jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, sessionId).stream()
                .anyMatch(json -> CounterPerkHold.waiting(perkChoiceOf(json)));
    }

    /**
     * 特典の新版で客の答えが動いたので、刻んである「閉じる時刻」を引き直す（刷っていなければ何もしない）。
     * まだ選んでいない＝上限まで待つ／選んだ＝ここから 30 秒（印刷は必ずこれより前なので、これが遅い方）／
     * 2 分の無操作で iPad が自分で閉じた＝もう見せていないので今閉じる。
     */
    void rescheduleForPerk(UUID sessionId, JsonNode perkChoice, LocalDateTime now) {
        LocalDateTime at = CounterPerkChoiceService.UNCHOSEN.equals(perkChoice.path("choice").asText())
                ? now : CounterPerkHold.deadline(perkChoice, now);
        jdbc.update("UPDATE counter_detail_confirmations SET auto_close_at = ? "
                + "WHERE session_id = ? AND closed_at IS NULL AND invalidated_at IS NULL AND auto_close_at IS NOT NULL", at, sessionId);
    }

    /**
     * PC が印刷を<b>出した</b>。確認済みで iPad に出ている明細へ「30 秒後に閉じる」を刻む（刷り直しは刻み直す）。
     * 確認が無い・既に閉じた受付には何もしない（印刷していない確認は閉じない＝従来どおり）。
     *
     * @return 刻んだら true
     */
    @Transactional
    public boolean markPrintSent(UUID sessionId, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        var rows = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id=? FOR UPDATE",
                String.class, sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        LocalDateTime now = LocalDateTime.now(JST);
        rememberPrintedRev(sessionId, rows.getFirst());
        int stamped = jdbc.update("UPDATE counter_detail_confirmations SET auto_close_at = ? "
                        + "WHERE session_id = ? AND closed_at IS NULL AND invalidated_at IS NULL",
                CounterPerkHold.deadline(perkChoiceOf(rows.getFirst()), now), sessionId);
        if (stamped > 0) wakeWaitersAfterCommit();
        return stamped > 0;
    }

    /** iPad の確定が撤回中の受付に届いたとき（古い画面が残っていた等）の文 */
    static final String DETAILS_WITHDRAWN_MESSAGE = "係員が明細を直しています。新しい明細が届くまでお待ちください";

    /** 撤回した明細の版（detailsSync の中・サーバだけが書く）。在る間は確認も印刷もできない。PC が明細を送り直すと消える */
    static final String WITHDRAWN_REV = "withdrawnRev";

    /** 撤回したとき iPad から下ろす明細の鍵（送り直すと PC が全部積み直す）。版の鍵 detailsRev も下ろす */
    private static final List<String> WITHDRAWN_DISPLAY_KEYS = List.of(
            "total", "remarks", "summary", "slips", "subtotal", "tax", "stampDuty", "actualPayment",
            "offSlipTotal", "offSlipDetail", "offSlipPay", "offSlipCollectNet", "offSlipInCash",
            "detailsRev", "detailsTotalYen");

    /** 撤回の結果。{@code printed} = この受付の紙をもう刷っていた（PC が「前の紙は破棄」を出す） */
    public record WithdrawResult(boolean printed) {}

    /**
     * 🔴 明細の撤回（大王 2026-11-25 問答卡「D 确认前随时撤回（推荐）」）。客が iPad で確定を押す前なら、
     * 係員は送った明細をいつでも下ろせる。iPad は明細を隠して待ちの画面へ戻り（「係員が明細を直しています」）、
     * PC が直して送り直すまで、その受付では客の確認も印刷・出納帳記入もできない（{@link #confirm}・
     * {@link com.scrapmetalrecycling.util.CounterDetailsConfirm#block}）。
     *
     * <p>撤回は detailsSync の {@code withdrawals} に 1 行ずつ残す（誰が・いつ・どの版・合計）。
     * 同じ版を 2 度撤回しても何もしない（2 度押し・2 台の PC）。客が確認済みなら撤回しない —— 直すなら改単して再印刷。</p>
     */
    @Transactional
    public WithdrawResult withdrawDetails(UUID sessionId, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        List<String[]> rows = jdbc.query("SELECT status, display_json FROM counter_sessions WHERE id = ? FOR UPDATE",
                (rs, n) -> new String[]{rs.getString("status"), rs.getString("display_json")}, sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        String status = rows.getFirst()[0];
        ObjectNode sync = detailsSyncOf(rows.getFirst()[1]);
        boolean printed = sync.hasNonNull(PRINTED_REV);
        if (!sync.hasNonNull("rev")) {
            if (sync.hasNonNull(WITHDRAWN_REV)) return new WithdrawResult(printed);
            throw new IllegalStateException("まだ明細を iPad へ送っていません");
        }
        String rev = sync.get("rev").asText();
        if ("COMPLETED".equals(status) || rev.equals(sync.path("confirmedRev").asText(null)))
            throw new IllegalStateException("お客様はもう明細を確認しました。直すときは伝票を直して印刷し直してください");
        if ("SUSPENDED".equals(status))
            throw new IllegalStateException("この受付は中断中です。再開してから撤回してください");
        if (!List.of("PENDING", "IN_PROGRESS").contains(status))
            throw new ResourceNotFoundException("この受付はすでに終了しています");
        Optional<String> resident = CounterDetailConfirmations.activeRev(jdbc, sessionId);
        if (resident.isPresent() && resident.get().equals(CounterDetailConfirmations.revFingerprint(rev)))
            throw new IllegalStateException("お客様はもう明細を確認しました。直すときは伝票を直して印刷し直してください");

        LocalDateTime now = LocalDateTime.now(JST);
        Long total = sync.hasNonNull("total") ? sync.get("total").asLong() : null;
        com.fasterxml.jackson.databind.node.ArrayNode trail = sync.path("withdrawals").isArray()
                ? (com.fasterxml.jackson.databind.node.ArrayNode) sync.get("withdrawals") : sync.putArray("withdrawals");
        ObjectNode entry = trail.addObject().put("rev", rev).put("at", now.toString())
                .put("by", actor.name() == null ? "" : actor.name()).put("operatorId", actor.operatorId());
        if (total != null) entry.put("total", total);
        sync.put(WITHDRAWN_REV, rev);
        sync.remove("rev");
        sync.remove("total");
        ObjectNode display = displayObject(rows.getFirst()[1]);
        display.putArray("items");
        WITHDRAWN_DISPLAY_KEYS.forEach(display::remove);
        display.set(DETAILS_SYNC, sync);
        // 球は PC へ戻る —— 明細待ちの段なら、送られる前と同じく PC 側の上限で待つ（客の無操作 3 分で切らない）
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ?, "
                        + " expires_at = CASE WHEN step = 'DETAILS' THEN ? ELSE expires_at END WHERE id = ?",
                display.toString(), now, CounterIdleExpiry.awaitingPc(now), sessionId);
        log.info("counter details withdrawn session={} rev={} total={} by={} printed={}",
                sessionId, rev, total, actor.operatorId(), printed);
        wakeWaitersAfterCommit();
        return new WithdrawResult(printed);
    }

    /** 刷った明細の版の鍵（detailsSync の中・サーバだけが書く）。客の確認より先に刷ったときの 30 秒の起点に使う */
    static final String PRINTED_REV = "printedRev";

    /**
     * 刷った時点で iPad へ送ってあった明細の版を控える（大王 2026-11-24 問答卡「以较晚的为准」）。
     * 署名後に刷る档では確認より先に紙が出るので、その時は秒読みを刻む確認がまだ無い ——
     * 客が後から同じ版を確認した瞬間に {@link #stampAutoCloseIfPrinted} が 30 秒を刻む。
     */
    private void rememberPrintedRev(UUID sessionId, String displayJson) {
        ObjectNode sync = detailsSyncOf(displayJson);
        if (!sync.hasNonNull("rev")) {
            /* 撤回を口頭の確認で終えた後の刷り直し: 送った版が無いので控える版も無い。前の紙の印だけを消す
               （消さないと「前の紙は破棄」が新しい紙を刷った後も残る）。撤回中は紙が新しくなっていないので触らない */
            if (!sync.hasNonNull(PRINTED_REV) || sync.hasNonNull(WITHDRAWN_REV)) return;
            sync.remove(PRINTED_REV);
        } else {
            String rev = sync.get("rev").asText();
            if (rev.equals(sync.path(PRINTED_REV).asText(null))) return;
            sync.put(PRINTED_REV, rev);
        }
        ObjectNode display = displayObject(displayJson);
        display.set(DETAILS_SYNC, sync);
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?", display.toString(), sessionId);
    }

    /**
     * 客が確認した版が既に刷った版なら、確認の時刻から 30 秒で iPad を閉じる（印刷と確認の遅いほうが起点）。
     * まだ刷っていなければ何もしない（従来どおり印刷が刻む）。既に刻んだ確認は刻み直さない。
     */
    private void stampAutoCloseIfPrinted(UUID sessionId, ObjectNode sync, String confirmedRev, JsonNode perkChoice, LocalDateTime now) {
        if (confirmedRev == null || confirmedRev.isBlank() || !confirmedRev.equals(sync.path(PRINTED_REV).asText(null))) return;
        jdbc.update("UPDATE counter_detail_confirmations SET auto_close_at = ? "
                        + "WHERE session_id = ? AND closed_at IS NULL AND invalidated_at IS NULL AND auto_close_at IS NULL",
                CounterPerkHold.deadline(perkChoice, now), sessionId);
    }

    /**
     * 取引履歴から刷った（裁定 253〔仮番〕・Codex P2 2026-11-11）。その伝票に結び付いた受付へ {@link #markPrintSent} を通す。
     * 開単頁と同じく「印刷を出した」で 30 秒の秒読みを始める —— 履歴から刷っても前の客の明細を iPad に残さない。
     * 伝票 → 受付は {@link #sessionForSlip} の 1 本（続きの 2 枚目も引ける）＋ 1 枚目だけを持つ {@code slip_id}。
     *
     * @return 秒読みを刻んだ受付の数（確認が無い・閉じた受付は数えない）
     */
    @Transactional
    public int markPrintSentForSlip(Long slipId, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        if (slipId == null) return 0;
        java.util.Set<UUID> ids = new java.util.LinkedHashSet<>(jdbc.queryForList(
                "SELECT session_id FROM counter_session_slips WHERE slip_id = ?", UUID.class, slipId));
        ids.addAll(jdbc.queryForList("SELECT id FROM counter_sessions WHERE slip_id = ?", UUID.class, slipId));
        int n = 0;
        for (UUID id : ids) if (markPrintSent(id, actor)) n++;
        return n;
    }

    /**
     * PC の「再表示」。印刷に伴って閉じた確認を開き直し、同じ明細を iPad へもう一度出す（30 秒で閉じる。特典の新版で未選択なら選ぶまで待つ）。
     * 客は確認し直さない・署名し直さない（確認済みの版をそのまま見せるだけ）。
     *
     * <p>断るとき（{@link IllegalStateException}）: PC が自分で閉じた・明細を確認の後で直した・古くなった確認・
     * iPad が次のお客様の接客中。まだ出ている最中なら秒読みを 30 秒へ戻すだけ。</p>
     */
    @Transactional
    public void reshowIpad(UUID sessionId, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        var rows = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id=? FOR UPDATE", String.class, sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        LocalDateTime now = LocalDateTime.now(JST);
        /* 特典の新版で選ばずに閉じた受付は、選ぶ画面がもう一度出る —— 「まだ選んでいます」へ戻し、30 秒では閉じない */
        ObjectNode display = displayObject(rows.getFirst());
        if (CounterPerkChoiceService.dropUnanswered(display)) CounterPerkChoiceService.markPending(display, now);
        display.put(IPAD_RESHOWN_AT, now.toString());
        LocalDateTime deadline = CounterPerkHold.deadline(display.path(CounterPerkChoiceService.KEY), now);
        if (CounterDetailConfirmations.active(jdbc, sessionId)) {
            markReshown(sessionId, display);
            jdbc.update("UPDATE counter_detail_confirmations SET auto_close_at = ? "
                            + "WHERE session_id = ? AND closed_at IS NULL AND invalidated_at IS NULL",
                    deadline, sessionId);
            wakeWaitersAfterCommit();
            return;
        }
        ReshowTarget target = reshowTarget(sessionId).orElseThrow(() ->
                new IllegalStateException("この明細は再表示できません（確認の後で明細が変わったか、画面を閉じています）"));
        if (deviceBusyFor(sessionId))
            throw new IllegalStateException("iPad は接客中です。空いたら「再表示」を押せます");
        if (target.sale()) {
            int reopened = jdbc.update("UPDATE counter_sessions SET status='IN_PROGRESS', step='DETAILS', cancel_reason=NULL, "
                            + "expires_at=?, updated_at=? WHERE id=? AND status='EXPIRED'",
                    CounterDetailConfirmations.endOfBusinessDay(now), now, sessionId);
            if (reopened == 0) throw new IllegalStateException("この明細は再表示できません");
        }
        jdbc.update("UPDATE counter_detail_confirmations SET closed_at = NULL, closed_by = NULL, closed_reason = NULL, "
                + "auto_close_at = ? WHERE id = ?", deadline, target.confirmationId());
        markReshown(sessionId, display);
        log.info("counter iPad re-shown from PC id={} by={}", sessionId, actor.loginCode());
        wakeWaitersAfterCommit();
    }

    /** 「再表示」を押した時刻（display_json・サーバだけが書く）。明細の版は同じなので、2 分の無操作で自分から閉じた iPad はこれで「もう一度出す」と分かる */
    static final String IPAD_RESHOWN_AT = "ipadReshownAt";

    private void markReshown(UUID sessionId, ObjectNode display) {
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?", display.toString(), sessionId);
    }

    private record ReshowTarget(UUID confirmationId, boolean sale) {}

    /** 再表示できる確認（最新の 1 件が印刷に伴って閉じ・古くなっておらず・明細が確認した版のまま・受付が開き直せる状態）。 */
    private Optional<ReshowTarget> reshowTarget(UUID sessionId) {
        return jdbc.query("SELECT c.id, c.kind, c.closed_reason, c.invalidated_at, c.confirmed_rev, "
                        + "s.status, s.cancel_reason, s.display_json "
                        + "FROM counter_detail_confirmations c JOIN counter_sessions s ON s.id = c.session_id "
                        + "WHERE c.session_id = ? ORDER BY c.confirmed_at DESC LIMIT 1",
                (rs, n) -> {
                    boolean sale = CounterDetailConfirmations.KIND_SALE.equals(rs.getString("kind"));
                    String rev = detailsSyncOf(rs.getString("display_json")).path("rev").asText("");
                    boolean unchanged = !rev.isEmpty()
                            && CounterDetailConfirmations.revFingerprint(rev).equals(rs.getString("confirmed_rev"));
                    String status = rs.getString("status");
                    boolean reopenable = sale
                            ? "EXPIRED".equals(status) && CounterIpadAutoClose.closedByPrinting(rs.getString("cancel_reason"))
                            : "COMPLETED".equals(status);
                    return CounterIpadAutoClose.reshowable(rs.getString("closed_reason"),
                            rs.getObject("invalidated_at") != null, unchanged) && reopenable
                            ? Optional.of(new ReshowTarget(rs.getObject("id", UUID.class), sale))
                            : Optional.<ReshowTarget>empty();
                }, sessionId).stream().findFirst().flatMap(found -> found);
    }

    /** この受付の端末が、別のお客様（接客中・確認済みで表示中）で塞がっているか */
    private boolean deviceBusyFor(UUID sessionId) {
        Boolean busy = jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM counter_sessions n "
                + "JOIN counter_sessions me ON me.id = ? AND n.device_id = me.device_id AND n.id <> me.id "
                + "WHERE n.status IN ('PENDING','IN_PROGRESS') OR (n.status = 'COMPLETED' AND "
                + CounterDetailConfirmations.activeExists("n.id") + "))", Boolean.class, sessionId);
        return Boolean.TRUE.equals(busy);
    }

    /**
     * 閉じる時刻が来た常駐を閉じる（端末ぶん・受付 1 件・全部）。iPad と PC が見に来るたび＋1 分ごとの {@link #sweep}。
     * 🔴 1 件ずつ閉じ、落ちた件は飛ばす（{@link #closeStaleResidents} と同じ）。
     */
    int closeDueResidents(UUID deviceId, UUID sessionId, LocalDateTime now) {
        return closeResidentsWhere("c.auto_close_at <= ?", now, deviceId, sessionId, now);
    }

    /** 秒読み中（印刷を出し終えた・再表示中）の常駐を、時刻を待たずに閉じる —— 次のお客様を渡すとき */
    private int closeCountingResidentsOn(UUID deviceId, LocalDateTime now) {
        return closeResidentsWhere("c.auto_close_at IS NOT NULL AND c.auto_close_at > ?",
                now.minusYears(100), deviceId, null, now);
    }

    private int closeResidentsWhere(String condition, LocalDateTime arg, UUID deviceId, UUID sessionId, LocalDateTime now) {
        List<Object> args = new ArrayList<>(List.of(arg));
        String sql = "SELECT c.session_id FROM counter_detail_confirmations c "
                + "WHERE c.closed_at IS NULL AND c.invalidated_at IS NULL AND " + condition;
        if (sessionId != null) { sql += " AND c.session_id = ?"; args.add(sessionId); }
        if (deviceId != null) {
            sql += " AND c.session_id IN (SELECT id FROM counter_sessions WHERE device_id = ?)";
            args.add(deviceId);
        }
        int n = 0;
        for (UUID id : jdbc.queryForList(sql, UUID.class, args.toArray())) {
            try {
                // 🔴 閉じる文の中で条件をもう一度確かめる —— 上の検索の後に刷り直し・再表示が秒読みを延ばしていたら閉じない
                if (closeResident(id, CounterIpadAutoClose.CLOSED_AUTO, null, now, " AND " + condition.replace("c.", ""), arg)) n++;
            } catch (org.springframework.dao.DataAccessException e) {
                log.warn("counter auto-close skipped id={} cause={}", id, e.getClass().getSimpleName());
            }
        }
        return n;
    }

    /** 販売の確認署名の画像（PC の「署名を見る」） */
    public Optional<byte[]> detailConfirmationSignature(UUID sessionId) {
        return CounterDetailConfirmations.signaturePng(jdbc, sessionId);
    }

    /**
     * 営業日が替わった: 前日までに確認した常駐を閉じる（PC が閉じ忘れても iPad を一晩抱えない）。
     * 🔴 1 件ずつ閉じ、落ちた件は id と原因を warn に残して飛ばす（{@link #sweep} の自己呼び出しで事務は効かない・2026-10-10 P0）
     */
    public int closeStaleResidents(LocalDateTime now) {
        List<UUID> ids = jdbc.queryForList(
                "SELECT session_id FROM counter_detail_confirmations WHERE closed_at IS NULL AND invalidated_at IS NULL "
                        + "AND confirmed_at < ?", UUID.class, now.toLocalDate().atStartOfDay());
        int n = 0;
        for (UUID id : ids) {
            try {
                if (closeResident(id, CounterDetailConfirmations.CLOSED_SHIFT_END, null, now)) n++;
            } catch (org.springframework.dao.DataAccessException e) {
                log.warn("counter sweep closeResident skipped id={} cause={}", id, rootMessage(e));
            }
        }
        return n;
    }

    /** 常駐の確認を閉じ、販売の受付は終端へ落とす。有効な確認が無ければ false */
    private boolean closeResident(UUID sessionId, String reason, String by, LocalDateTime now) {
        return closeResident(sessionId, reason, by, now, "", null);
    }

    /** @param extraCondition 閉じる UPDATE に足す条件（" AND auto_close_at <= ?"）。検索と閉じの間に延びた秒読みを閉じないため */
    private boolean closeResident(UUID sessionId, String reason, String by, LocalDateTime now,
                                  String extraCondition, LocalDateTime extraArg) {
        List<Object> args = new ArrayList<>(java.util.Arrays.asList(now, by, reason, sessionId));
        if (extraArg != null) args.add(extraArg);
        int closed = jdbc.update("UPDATE counter_detail_confirmations SET closed_at = ?, closed_by = ?, closed_reason = ? "
                        + "WHERE session_id = ? AND closed_at IS NULL AND invalidated_at IS NULL" + extraCondition,
                args.toArray());
        if (closed == 0) return false;
        // 販売は IN_PROGRESS のまま居座っているので終わらせる（買取は確認で既に COMPLETED）。端末の部分一意索引も空く
        jdbc.update("UPDATE counter_sessions SET status='EXPIRED', step='DONE', cancel_reason=?, updated_at=? "
                        + "WHERE id=? AND status='IN_PROGRESS' AND submitted_at IS NULL",
                reason, now, sessionId);
        wakeWaitersAfterCommit();
        return true;
    }

    /**
     * 期限切れを終端へ落とす。落とさないと iPad に「2 単目」が永久に出せなくなる
     * （部分ユニーク索引は PENDING / IN_PROGRESS を見るので）。
     *
     * <p>🔴 <b>1 行ずつ更新し、落ちた行は飛ばして残りを進める</b>（2026-10-10 P0）。以前は 1 文で 50 行をまとめて更新しており、
     * 1 行でも制約に当たると文ごと落ち、毎分<b>同じ批</b>（期限の古い順）で同じ行に当たり続けて、残りの受付が永久に
     * 終端へ落ちなかった（端末の一意索引が空かない＝新しい受付を出せない）。{@link #sweep} からの自己呼び出しで
     * 事務は効かない（各文が自動確定）ので、行ごとの隔離がそのまま効く。</p>
     */
    public int expireStale() {
        LocalDateTime now = LocalDateTime.now(JST);
        /* 🔴 明細の確認し直しで開き直した受付（送信済み）は取り消さない —— 送信済み・未確認へ戻す。
           申告と署名は残り、PC の門が「まだ確認していません」で記入・印刷を止め続ける。
           ⚠️ 完了へ戻せるのは<b>中身が在る</b>ものだけ（V93 ck_counter_session_completed_needs_payload）。開き直した後に
           中身が消えた受付（証件の読み直しで submitted_json が空になる経路が在る）は下の期限切れへ落とす */
        int reverted = updateEach("expire.revert",
                "SELECT id FROM counter_sessions WHERE status = 'IN_PROGRESS' AND submitted_at IS NOT NULL "
                        + "AND submitted_json IS NOT NULL AND expires_at < ? "
                        + "AND NOT " + CounterDetailConfirmations.activeExists("counter_sessions.id")
                        + " ORDER BY expires_at LIMIT " + SWEEP_BATCH,
                new Object[]{now},
                "UPDATE counter_sessions SET status = 'COMPLETED', step = 'DONE', updated_at = ? "
                        + "WHERE id = ? AND status = 'IN_PROGRESS' AND submitted_at IS NOT NULL AND submitted_json IS NOT NULL "
                        + "AND expires_at < ? AND NOT " + CounterDetailConfirmations.activeExists("counter_sessions.id"),
                id -> new Object[]{now, id, now});
        int expired = updateEach("expire",
                "SELECT id FROM counter_sessions WHERE status IN ('PENDING','IN_PROGRESS','SUSPENDED') AND expires_at < ? "
                        // 🔴 確認済みで iPad に常駐している受付は無操作では閉じない（閉じるのは PC か日終い）
                        + "AND NOT " + CounterDetailConfirmations.activeExists("counter_sessions.id")
                        + " ORDER BY expires_at LIMIT " + SWEEP_BATCH,
                new Object[]{now},
                "UPDATE counter_sessions SET status = 'EXPIRED', " + DISCARD_DECLARATION_UNLESS_SIGNED + ", updated_at = ? "
                        + "WHERE id = ? AND status IN ('PENDING','IN_PROGRESS','SUSPENDED') AND expires_at < ? "
                        + "AND NOT " + CounterDetailConfirmations.activeExists("counter_sessions.id"),
                id -> new Object[]{now, id, now});
        return reverted + expired;
    }

    /** 7 日廃棄で受付を落とす理由（cancel_reason）。完了のまま中身だけ消すことは制約が許さない */
    static final String UNCOLLECTED_DISCARDED = "UNCOLLECTED_DISCARDED";

    /** 伝票に結ばれていない受付（1 枚目は slip_id・続きは V124 counter_session_slips） */
    private static final String NOT_ATTACHED_TO_SLIP = "slip_id IS NULL AND NOT EXISTS (SELECT 1 FROM counter_session_slips css "
            + "WHERE css.session_id = counter_sessions.id)";

    /**
     * 誰も受け取らなかった申告を 7 日で捨てる（裁定 41-2）。
     * これは技術的な兜底で、現場は結算時に必ず操作員が居る。
     *
     * <p>🔴 以前は完了（COMPLETED）のまま submitted_json だけ NULL にしようとして、V93 の
     * ck_counter_session_completed_needs_payload（完了なら中身が要る）に当たり、2026-10-03 14:33 から毎分
     * 掃除ごと落ちていた（生産 1 件・09-26 送信）。中身を捨てた受付は<b>終端（EXPIRED・理由 {@value #UNCOLLECTED_DISCARDED}）</b>
     * へ落とす —— 7 日たった未収下の受付は、もう誰も受け取らない。</p>
     *
     * <p>🔴 <b>伝票に結ばれた受付は対象外</b>。販売の受付は収下なしで伝票に結べる（{@code attachSlip} の販売の枝）ので
     * collected_at が NULL のまま完了になる。法定台帳（{@code SlipLegalLedgerService.readCounterDeclaration}）は
     * 完了の受付からしか署名・証件の事実を読まず、伝票を保存し直すたびに台帳を書き直すので、ここで終端へ落とすと
     * その伝票の署名・証件の事実が台帳から消える。伝票に結ばれた時点で受け取られたのと同じ。</p>
     */
    public int discardUncollected() {
        LocalDateTime now = LocalDateTime.now(JST);
        return updateEach("discard",
                "SELECT id FROM counter_sessions WHERE status = 'COMPLETED' AND collected_at IS NULL "
                        + "AND submitted_json IS NOT NULL AND submitted_at < ? AND " + NOT_ATTACHED_TO_SLIP
                        + " ORDER BY submitted_at LIMIT " + SWEEP_BATCH,
                new Object[]{now.minusDays(7)},
                "UPDATE counter_sessions SET submitted_json = NULL, status = 'EXPIRED', step = 'DONE', cancel_reason = ?, "
                        + "updated_at = ? WHERE id = ? AND status = 'COMPLETED' AND collected_at IS NULL "
                        + "AND submitted_json IS NOT NULL AND submitted_at < ? AND " + NOT_ATTACHED_TO_SLIP,
                id -> new Object[]{UNCOLLECTED_DISCARDED, now, id, now.minusDays(7)});
    }

    /**
     * 候補を選び、1 行ずつ更新する。落ちた行は id と原因を warn に残して飛ばす（残りの行・後の段は進める）。
     * ⚠️ 落ちた行は次の回も同じ批に入る（除外はしない）。後ろの行が詰まるのは、落ちる行が批の上限（SWEEP_BATCH）まで
     * 連続して並んだときだけ。
     */
    private int updateEach(String step, String selectIds, Object[] selectArgs, String updateOne,
                           java.util.function.Function<UUID, Object[]> argsFor) {
        List<UUID> ids = jdbc.queryForList(selectIds, UUID.class, selectArgs);
        int done = 0;
        for (UUID id : ids) {
            try {
                done += jdbc.update(updateOne, argsFor.apply(id));
            } catch (org.springframework.dao.DataAccessException e) {
                log.warn("counter sweep {} skipped id={} cause={}", step, id, rootMessage(e));
            }
        }
        if (done > 0) wakeWaitersAfterCommit();
        return done;
    }

    private static String rootMessage(Throwable e) {
        Throwable t = e;
        while (t.getCause() != null && t.getCause() != t) t = t.getCause();
        String m = t.getMessage();
        return t.getClass().getSimpleName() + (m == null ? "" : ": " + (m.length() > 300 ? m.substring(0, 300) : m));
    }

    /**
     * 1 分ごと。時計から呼ばれるので外へ投げない（受け取る相手が居ない）。
     * 🔴 3 つの段は<b>互いに独立</b>: どれかが落ちても残りの段はこの回に走る（以前は 1 つの try で、前の段が落ちると後ろが走らなかった）。
     * 落ちたときは原因（例外の本文）まで warn に残す（以前は型だけで、どの制約か分からなかった）。
     */
    @Scheduled(fixedDelayString = "${app.counter.sweep-ms:60000}", initialDelayString = "60000")
    public void sweep() {
        try {
            closeDueResidents(null, null, LocalDateTime.now(JST));
        } catch (RuntimeException e) {
            log.warn("counter sweep closeDueResidents failed cause={}", e.getClass().getSimpleName());
        }
        try {
            int closed = closeStaleResidents(LocalDateTime.now(JST));
            if (closed > 0) log.info("counter sweep closed {} resident confirmations at end of business day", closed);
        } catch (RuntimeException e) {
            log.warn("counter sweep closeStaleResidents failed cause={}", rootMessage(e));
        }
        try {
            releaseSettledPurchases(null, LocalDateTime.now(JST));
        } catch (RuntimeException e) {
            log.warn("counter sweep releaseSettledPurchases failed cause={}", rootMessage(e));
        }
        int expired = 0, discarded = 0;
        try {
            expired = expireStale();
        } catch (RuntimeException e) {
            log.warn("counter sweep expireStale failed cause={}", rootMessage(e));
        }
        try {
            discarded = discardUncollected();
        } catch (RuntimeException e) {
            log.warn("counter sweep discardUncollected failed cause={}", rootMessage(e));
        }
        if (expired > 0 || discarded > 0) log.info("counter sweep expired={} discarded={}", expired, discarded);
    }

    // ================================================================

    private static final String SELECT_ROW =
            "SELECT s.id, s.device_id, d.device_name, s.operator_id, s.operator_name, s.pc_tab_key, "
                    + "s.plate_no, s.customer_id, s.slip_id, s.step, s.status, s.submitted_json, "
                    + "s.cancel_reason, s.identity_confirmed_at, s.profile_confirmed_at, "
                    // ⚠️ RowMapper が読む列は<b>全部ここに並べる</b>。片方だけ足すと
                    //    「column ... was not found in this ResultSet」で 500 になるが、
                    //    単体テストは JdbcTemplate を替え玉にするので<b>1 件も落ちない</b>
                    //    （2026-09-15 に実際に踏んだ。実ブラウザで初めて出た）
                    + "s.details_confirmed_at, s.signed_at, s.identity_resolution, "
                    + "s.submitted_at, s.collected_at, "
                    // ⚠️ <b>別名（AS）を付けない</b> —— `CounterSessionSqlContractTest` は
                    //    「RowMapper が読む列が "s.列" か "d.列" の形で並んでいるか」を
                    //    文字列で突き合わせる。別名にすると<b>守衛の目が届かなくなる</b>
                    //    （列の付け忘れで全経路 500 になる、あの欠陥をもう一度通す）
                    + "s.created_at, s.expires_at, d.last_seen_at, d.agent_note, s.intake_id, s.display_json, s.reception_mode, "
                    // 預かりが読めたか（{@link #intakeRead}）。預かりが無い受付は NULL のまま来る
                    + "i.ocr_status, i.ocr_json "
                    + "FROM counter_sessions s JOIN counter_devices d ON d.id = s.device_id "
                    + "LEFT JOIN customer_id_document_intake i ON i.id = s.intake_id";

    /**
     * ⚠️ <b>static ではなく実例</b>（2026-09-18）—— {@code deviceOnline} を組み立てるのに
     * {@link #offlineAfterSeconds} が要る。判定をここへ寄せることで、受付条が読む
     * 「繋がっているか」と {@link #requireUsableDevice} が断る基準が<b>同じ 1 つの式</b>になる。
     */
    private final org.springframework.jdbc.core.RowMapper<SessionRow> rowMapper =
            (rs, n) -> new SessionRow(
                    rs.getObject("id", UUID.class), rs.getObject("device_id", UUID.class),
                    rs.getString("device_name"), rs.getObject("operator_id", Long.class),
                    rs.getString("operator_name"), rs.getString("pc_tab_key"), rs.getString("plate_no"),
                    // ⚠️ getLong ではなく getObject —— getLong は SQL の NULL を 0 で返し
                    //    「顧客 0 番」になる（V77 で実際に踏んだ形）
                    rs.getObject("customer_id", Long.class), rs.getObject("slip_id", Long.class),
                    rs.getString("step"), rs.getString("status"), rs.getString("submitted_json"),
                    rs.getString("cancel_reason"),
                    rs.getObject("identity_confirmed_at", LocalDateTime.class),
                    rs.getObject("profile_confirmed_at", LocalDateTime.class),
                    rs.getObject("details_confirmed_at", LocalDateTime.class),
                    rs.getObject("signed_at", LocalDateTime.class),
                    rs.getObject("submitted_at", LocalDateTime.class),
                    rs.getObject("collected_at", LocalDateTime.class),
                    rs.getObject("created_at", LocalDateTime.class),
                    rs.getObject("expires_at", LocalDateTime.class),
                    rs.getObject("last_seen_at", LocalDateTime.class),
                    isOnline(rs.getObject("last_seen_at", LocalDateTime.class)),
                    rs.getString("identity_resolution"),
                    // 名乗っていない端末（NULL）は「まだ触られていない」側に倒す ——
                    // 鳴らないのに「鳴る」と言うほうが害が大きい
                    soundArmed(rs.getString("agent_note")),
                    rs.getObject("intake_id", Long.class),
                    detailsOf(rs.getString("display_json")),
                    plateOf(rs.getString("display_json")),
                    confirmedPartyOf(rs.getString("display_json")),
                    displayObject(rs.getString("display_json")).path("partySelection").path("confirmed").asBoolean()
                            && "CORPORATE".equals(displayObject(rs.getString("display_json")).path("partyKind").asText()),
                    saleDisplay(rs.getString("display_json")) ? "SALE" : "PURCHASE", rs.getString("reception_mode"),
                    CounterPartyRegistrationService.awaitingPcCompany(displayObject(rs.getString("display_json"))),
                    idExitRouteOf(rs.getString("display_json")),
                    OperatorTranscriptionMark.of(rs.getString("display_json")),
                    identityCheckOf(rs.getString("display_json")),
                    ContactWaiverMark.of(rs.getString("display_json")),
                    idExitRequestedAtOf(rs.getString("display_json")),
                    SignatureRevisionMark.of(rs.getString("display_json")),
                    displayObject(rs.getString("display_json")).path(CounterSplitRelayService.NOT_SAME_KEY).asText(null),
                    displayObject(rs.getString("display_json")).path(CounterSplitRelayService.RESIGN_KEY).asText(null),
                    intakeRead(rs.getString("ocr_status"), rs.getString("ocr_json")),
                    printTrigger());

    /**
     * その端末が音を出せる状態か。iPad が輪詢で名乗る {@code agent_note} から導く。
     *
     * <p>⚠️ <b>前方一致で見る</b> —— 名乗りには理由が続くことがある
     * （{@code sound:NOT-ARMED（iPad の画面に一度触れてください）}）。完全一致で書くと、
     * 理由を足した日に<b>静かに「鳴る」側へ倒れる</b>。</p>
     *
     * <p>⚠️ まだ一度も名乗っていない端末（NULL）は<b>鳴らない側</b>へ倒す ——
     * 鳴らないのに「鳴る」と言うほうが害が大きい。</p>
     *
     * <p>🔴 同じ判定が前端 {@code utils/counterDevices.ts} の {@code counterSoundNotArmed} にも在る
     * （あちらは設定画面が端末一覧を直接読むため）。<b>接頭辞の文字列は同じ物を指している</b>ので、
     * 片方だけ変えないこと。</p>
     */
    static boolean soundArmed(String agentNote) {
        return agentNote != null && !agentNote.startsWith("sound:NOT-ARMED");
    }

    /**
     * その iPad を<b>いま押さえている</b>受付。🔴 <b>受け取った受付は押さえない</b>（BOARD #38・前端
     * {@code counterSessionHoldsDevice} と同じ口径）—— 操作員が「受け取る」を押した＝その接客を引き取った。
     */
    private Optional<SessionRow> liveSessionOn(UUID deviceId) {
        return jdbc.query(SELECT_ROW + " WHERE s.device_id = ? AND s.status IN ('PENDING','IN_PROGRESS')"
                        + " AND s.collected_at IS NULL",
                rowMapper, deviceId).stream().findFirst();
    }

    /**
     * 設定→受付端末で「この端末をいま何が押さえているか」を出す（BOARD #41・Q-20260926-06）。
     * 押さえているのは {@link #liveSessionOn} と同じ判定（受け取り済みは押さえない）。
     * 一時中断の受付は押さえていないが、強制解放で一緒に片付くので数だけ添える。
     * 確認済みの画面が出たままの受付（常駐）も、次の客を止めるので添える（2026-11-07: 買取は COMPLETED なので
     * live に載らず、釦が出ないまま端末が塞がっていた）。
     */
    @Transactional(readOnly = true)
    public DeviceOccupancy occupancyOf(UUID deviceId) {
        SessionRow live = liveSessionOn(deviceId).orElse(null);
        Integer suspended = jdbc.queryForObject(
                "SELECT COUNT(*) FROM counter_sessions WHERE device_id = ? AND status = 'SUSPENDED'",
                Integer.class, deviceId);
        return new DeviceOccupancy(
                live == null ? null : new DeviceOccupant(live.id(), live.plateNo(), live.operatorName(),
                        live.step(), live.status(), live.createdAt()),
                suspended == null ? 0 : suspended,
                jdbc.query("SELECT s.id, s.plate_no, "
                                + "(SELECT MAX(dc.confirmed_at) FROM counter_detail_confirmations dc WHERE dc.session_id = s.id) AS confirmed_at "
                                + "FROM counter_sessions s WHERE s.device_id = ? AND s.status IN ('IN_PROGRESS','COMPLETED') AND "
                                + CounterDetailConfirmations.activeExists("s.id") + " ORDER BY confirmed_at DESC LIMIT 1",
                        (rs, n) -> new DeviceResident(rs.getObject("id", UUID.class), rs.getString("plate_no"),
                                rs.getObject("confirmed_at", LocalDateTime.class)),
                        deviceId).stream().findFirst().orElse(null));
    }

    /** ⚠️ 顧客名は入れない（裁定 B-5）。車号・操作員・段・いつから まで */
    public record DeviceOccupant(UUID sessionId, String plateNo, String operatorName,
                                 String step, String status, LocalDateTime since) {}

    public record DeviceOccupancy(DeviceOccupant live, int suspendedCount, DeviceResident resident) {}

    /** ⚠️ 顧客名は入れない（裁定 B-5） */
    public record DeviceResident(UUID sessionId, String plateNo, LocalDateTime confirmedAt) {}

    /**
     * 🔴 強制解放（BOARD #41・Q-20260926-06・大王「断電・再起動・どのタブが押さえているか分からない時に一押しで空に」）。
     * その端末の<b>終わっていない受付を全部</b>片付ける。ADMIN だけ（Controller の @RequireRole）・画面で二度確認。
     *
     * <ul>
     *   <li>受け取り済みの接客中 → {@link #releaseCollectedOn} と同じく COMPLETED（受け取った中身は伝票へ結べる）</li>
     *   <li>それ以外（PENDING / IN_PROGRESS / SUSPENDED）→ <b>既存の取消と同じ</b>。
     *       客が同意して送信した申告は残る（09-25 裁定・{@link #DISCARD_DECLARATION_UNLESS_SIGNED}）</li>
     * </ul>
     *
     * <p>監査: 片付けた受付の {@code cancel_reason} に {@code FORCE_RELEASE:<login_code>} を刻み（時刻は updated_at）、
     * ログに端末・件数・誰を残す。専用の監査表は持たない（端末の監査表は別便 #317 が持つ）。</p>
     *
     * @return 片付けた受付の数
     */
    @Transactional
    public int forceRelease(UUID deviceId, String actorLoginCode) {
        LocalDateTime now = LocalDateTime.now(JST);
        // 買取の常駐は既に COMPLETED で下の 2 つに数わらない。先に数えないと「0 件片付けました」と言ってしまう
        Integer completedResidents = jdbc.queryForObject(
                "SELECT COUNT(*) FROM counter_sessions s WHERE s.device_id = ? AND s.status = 'COMPLETED' AND "
                        + CounterDetailConfirmations.activeExists("s.id"), Integer.class, deviceId);
        int released = releaseCollectedOn(deviceId, now);
        int cancelled = jdbc.update(
                "UPDATE counter_sessions SET status = 'CANCELLED', cancel_reason = ?, "
                        + DISCARD_DECLARATION_UNLESS_SIGNED + ", updated_at = ? "
                        + "WHERE device_id = ? AND status IN ('PENDING','IN_PROGRESS','SUSPENDED')",
                clip("FORCE_RELEASE:" + (actorLoginCode == null ? "?" : actorLoginCode), REASON_MAX),
                now, deviceId);
        jdbc.update("UPDATE counter_detail_confirmations SET closed_at = ?, closed_by = ?, closed_reason = ? "
                        + "WHERE closed_at IS NULL AND invalidated_at IS NULL AND session_id IN "
                        + "(SELECT id FROM counter_sessions WHERE device_id = ?)",
                now, clip(actorLoginCode, NAME_MAX), CounterDetailConfirmations.CLOSED_FORCE, deviceId);
        log.warn("counter device force-released device={} cancelled={} completed={} by={}",
                deviceId, cancelled, released, actorLoginCode);
        wakeWaitersAfterCommit();
        return released + cancelled + (completedResidents == null ? 0 : completedResidents);
    }

    /**
     * 受け取り済みなのに接客中（明細を見ないまま客が帰った）の受付を<b>終わらせて</b> iPad を空ける（BOARD #38）。
     *
     * <p>🔴 判定を直すだけでは足りない: 部分ユニーク索引 {@code uk_counter_session_live_per_device} は
     * status だけを見るので、前の行が IN_PROGRESS のままだと次の INSERT が落ちる。</p>
     *
     * <p>終わらせ方は {@code COMPLETED}（取消ではない —— 受け取り済み。iPad は取消の名乗りを出さずに
     * 黙って待機へ戻り、次を拾う）。{@code details_confirmed_at} は刻まない（客は明細を確かめていない）。
     * 表の CHECK は COMPLETED に {@code submitted_at} を要求するので、空なら<b>受け取った時刻</b>を入れる
     * （法定台帳が読むのは submitted_json / signed_at / intake_id で、submitted_at は読まない）。
     * 中身（submitted_json）は受け取った時点のまま動かさない —— あとから伝票へ結ぶ（attachSlip は
     * {@code collected_at} だけを見る）。</p>
     */
    private int releaseCollectedOn(UUID deviceId, LocalDateTime now) {
        int printed = releasePrintedSalesOn(deviceId, now, true);
        int completed = jdbc.update("UPDATE counter_sessions SET status = 'COMPLETED', step = 'DONE', "
                        + "submitted_at = COALESCE(submitted_at, collected_at), updated_at = ? "
                        + "WHERE device_id = ? AND status IN ('PENDING','IN_PROGRESS') "
                        + "  AND collected_at IS NOT NULL AND submitted_json IS NOT NULL",
                now, deviceId);
        // 中身が 1 つも届いていない（申告を控える前に受け取った）受付は COMPLETED にできない（CHECK）。
        // 送られた物が無いので EXPIRED で閉じる —— iPad は同じく黙って待機へ戻る
        int emptied = jdbc.update("UPDATE counter_sessions SET status = 'EXPIRED', updated_at = ? "
                        + "WHERE device_id = ? AND status IN ('PENDING','IN_PROGRESS') "
                        + "  AND collected_at IS NOT NULL AND submitted_json IS NULL",
                now, deviceId);
        return printed + completed + emptied;
    }

    /** 受付に結ばれた伝票（1 枚目は slip_id・続きは V124 counter_session_slips）。{@code counter_sessions} の行の中で使う */
    private static final String SLIPS_OF_SESSION = "SELECT slip_id FROM counter_session_slips css WHERE css.session_id = counter_sessions.id "
            + "UNION SELECT counter_sessions.slip_id WHERE counter_sessions.slip_id IS NOT NULL";
    /** 買取伝票が決着した（{@link #settled} と同じ口径: 現金・月結など＝出納帳へ記入／後日払い＝印刷） */
    /** 明細を iPad へまだ送っていない（{@code detailsSync.rev} が無い）。{@code counter_sessions} の行の中で使う */
    private static final String DETAILS_NOT_SENT = "COALESCE(counter_sessions.display_json::jsonb -> '" + DETAILS_SYNC
            + "' ->> 'rev', '') = ''";
    private static final String SYNC_OF_ROW = "(counter_sessions.display_json::jsonb -> '" + DETAILS_SYNC + "')";
    /**
     * 明細の撤回が<b>まだ続いていない</b>（Codex #1872 P1・#1875 P2）。{@code counter_sessions} の行の中で使う。続いている＝
     * <ul>
     *   <li>撤回したまま（撤回は {@code rev} を外すので「未送信」と見分けが付かない）</li>
     *   <li>送り直したが、その版を刷り直してもいなければ客の確認（口頭を含む）も無い —— 伝票は前の版の印刷・記入で
     *       「決着」に見えるので、ここで閉じると送り直した明細を客が確定できない</li>
     * </ul>
     */
    private static final String DETAILS_NOT_BEING_REDONE = "(COALESCE(" + SYNC_OF_ROW + " ->> '" + WITHDRAWN_REV + "', '') = '' "
            + "AND (" + SYNC_OF_ROW + " -> 'withdrawals' IS NULL OR COALESCE(" + SYNC_OF_ROW + " ->> 'rev', '') = '' "
            + "  OR " + SYNC_OF_ROW + " ->> 'rev' = COALESCE(" + SYNC_OF_ROW + " ->> 'confirmedRev', '') "
            + "  OR " + SYNC_OF_ROW + " ->> 'rev' = COALESCE(" + SYNC_OF_ROW + " ->> '" + PRINTED_REV + "', '')))";
    private static final String PURCHASE_SLIP_SETTLED ="(sl.ledger_confirmed_at IS NOT NULL "
            + "OR (sl.payment_method = '" + com.scrapmetalrecycling.util.PayLaterRule.METHOD + "' AND sl.printed_at IS NOT NULL))";

    /**
     * 受け取り済みの買取の受付で、結ばれた伝票が全部決着したものを終わらせる（{@code deviceId} が null なら全端末）。
     *
     * <p>🔴 2026-10-29 本番（伝票 102256）: 客が署名して明細の頁（DETAILS）へ入った後、PC が明細を iPad へ送らないまま
     * 印刷・出納帳へ記入した。記入で iPad を放す合図（{@link CounterAwaitRelease}）は客が明細を確認した受付（COMPLETED）しか
     * 見ないので、この受付は IN_PROGRESS のまま明細待ちの上限（{@link CounterIdleExpiry#AWAITING_PC_HOURS} 時間）まで残り、
     * 配布の門（接客 0 件）と次のお客様を塞いだ（直近 30 日に同じ形が 6 件）。</p>
     *
     * <p>終わり方は次のお客様を渡したときと同じ（{@link #releaseCollectedOn}・BOARD #38）: COMPLETED・submitted_at は受け取った時刻・
     * details_confirmed_at は刻まない（客は明細を確かめていない）。申告が 1 つも無ければ COMPLETED にできない（CHECK）ので EXPIRED。
     * 確認済みで常駐している受付は触らない（閉じるのは PC の「iPad を閉じる」）。売りは {@link #releasePrintedSalesOn}。</p>
     *
     * <p>🔴 刷る時機が「署名後」（{@code SIGNED}・2026-11-24）のときは、<b>明細を iPad へ送ってある受付も触らない</b>。
     * この档では客の確認より先に刷る・記入するのが普通の流れで、ここで閉じると iPad が明細の頁から落ち、
     * 客の「確定」も IN_PROGRESS でないと断られ、確定から 30 秒の自動クローズが起きない（Codex #1854 P1）。
     * 送っていない受付（上の 102256 の形）は従来どおり閉じる。客が確定しなければ従来の無操作タイムアウトで閉じる。</p>
     *
     * <p>🔴 <b>撤回して直している最中の受付も閉じない</b>（刷る時機に依らない・Codex #1872 P1）。刷って記入した後でも客の確定前なら
     * 撤回でき、撤回は {@code rev} を外すので「未送信」に見える。ここで閉じると直した明細を送り直す先が無くなる。
     * 送り直した版も、客の確定・口頭の確認・刷り直しのどれかが済むまで閉じない（{@link #DETAILS_NOT_BEING_REDONE}）。
     * 次のお客様を渡せば従来どおり終わる。</p>
     */
    private int releaseSettledPurchases(UUID deviceId, LocalDateTime now) {
        String where = "WHERE status = 'IN_PROGRESS' AND collected_at IS NOT NULL "
                + (deviceId == null ? "" : "AND device_id = ? ")
                + "AND EXISTS (SELECT 1 FROM slips sl WHERE sl.id IN (" + SLIPS_OF_SESSION + ") "
                + "  AND sl.status <> 'VOID' AND COALESCE(sl.slip_type,'PURCHASE') <> 'SALE' AND " + PURCHASE_SLIP_SETTLED + ") "
                + "AND NOT EXISTS (SELECT 1 FROM slips sl WHERE sl.id IN (" + SLIPS_OF_SESSION + ") AND sl.status <> 'VOID' "
                + "  AND (COALESCE(sl.slip_type,'PURCHASE') = 'SALE' OR NOT " + PURCHASE_SLIP_SETTLED + ")) "
                + "AND NOT " + CounterDetailConfirmations.activeExists("counter_sessions.id")
                + "AND " + DETAILS_NOT_BEING_REDONE
                + (CounterPrintSettingsService.SIGNED.equals(printTrigger()) ? " AND " + DETAILS_NOT_SENT : "");
        Object[] completeArgs = deviceId == null ? new Object[]{now} : new Object[]{now, deviceId};
        int completed = jdbc.update("UPDATE counter_sessions SET status = 'COMPLETED', step = 'DONE', "
                + "submitted_at = COALESCE(submitted_at, collected_at), updated_at = ? "
                + where + " AND submitted_json IS NOT NULL", completeArgs);
        int emptied = jdbc.update("UPDATE counter_sessions SET status = 'EXPIRED', step = 'DONE', updated_at = ? "
                + where + " AND submitted_json IS NULL", completeArgs);
        if (completed + emptied > 0) {
            log.info("counter settled purchase sessions released completed={} expired={}", completed, emptied);
            wakeWaitersAfterCommit();
        }
        return completed + emptied;
    }

    /**
     * 実際の印刷記録だけで販売端末を解放。COMPLETED の申告 CHECK を偽の内容で満たさない。
     *
     * @param nextCustomer 次のお客様を渡す途中か。見に来ただけ（false）のときは、明細を撤回して直している受付を閉じない
     *                     —— 閉じると直した明細の送り先が無くなる（Codex #1875 P2）
     */
    private int releasePrintedSalesOn(UUID deviceId, LocalDateTime now, boolean nextCustomer) {
        List<java.util.Map<String,Object>> live = jdbc.queryForList("SELECT id,display_json FROM counter_sessions "
                + "WHERE device_id = ? AND status IN ('PENDING','IN_PROGRESS')", deviceId);
        int changed = 0;
        for (var row : live) {
            if (!saleDisplay((String) row.get("display_json"))) continue;
            UUID id = (UUID) row.get("id");
            changed += jdbc.update("UPDATE counter_sessions SET status='EXPIRED',step='DONE',cancel_reason='SALE_PRINTED',updated_at=? "
                    + "WHERE id=? AND status IN ('PENDING','IN_PROGRESS') AND EXISTS ("
                    + "SELECT 1 FROM slips sl WHERE sl.id IN (SELECT slip_id FROM counter_session_slips WHERE session_id=? "
                    + "UNION SELECT slip_id FROM counter_sessions WHERE id=? AND slip_id IS NOT NULL)) "
                    + "AND NOT EXISTS (SELECT 1 FROM slips sl WHERE sl.id IN (SELECT slip_id FROM counter_session_slips WHERE session_id=? "
                    + "UNION SELECT slip_id FROM counter_sessions WHERE id=? AND slip_id IS NOT NULL) "
                    + "AND (COALESCE(sl.slip_type,'PURCHASE') <> 'SALE' OR sl.printed_at IS NULL OR sl.status='VOID')) "
                    // 🔴 確認済みで iPad に常駐している販売は、印刷しても閉じない（閉じるのは PC の「iPad を閉じる」）
                    + "AND NOT " + CounterDetailConfirmations.activeExists("counter_sessions.id")
                    + (nextCustomer ? "" : " AND " + DETAILS_NOT_BEING_REDONE),
                    now,id,id,id,id,id);
        }
        return changed;
    }

    /** 断り文に出す相手。⚠️ 顧客名は出さない（受付条は PC 側で名前を持っている）。 */
    private static String describe(SessionRow row) {
        return row.plateNo() == null || row.plateNo().isBlank()
                ? "別のお客様" : "車号 " + row.plateNo() + " のお客様";
    }

    static String clip(String s, int max) {
        if (s == null) return null;
        String t = s.trim();
        return t.length() <= max ? t : t.substring(0, max);
    }
}
