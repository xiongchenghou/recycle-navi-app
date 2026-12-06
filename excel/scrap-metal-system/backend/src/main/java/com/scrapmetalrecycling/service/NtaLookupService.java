package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationHit;
import com.scrapmetalrecycling.dto.NtaLookupDTO.CorporationSearchResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationLookupResult;
import com.scrapmetalrecycling.dto.NtaLookupDTO.RegistrationStatus;
import com.scrapmetalrecycling.dto.NtaLookupDTO.SearchMode;
import com.scrapmetalrecycling.util.HoujinNameQuery;
import com.scrapmetalrecycling.exception.NtaLookupException;
import com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 国税庁の 2 つの公開 Web-API を後端で中継する。
 *
 * <ul>
 *   <li><b>法人番号システム Web-API v4</b> — 法人名 → 候補一覧（XML）</li>
 *   <li><b>適格請求書発行事業者公表システム Web-API v1</b> — 登録番号 → 登録状況（JSON）</li>
 * </ul>
 *
 * <h2>なぜ後端を通すのか</h2>
 * <p>アプリケーションIDは<b>1 つで両方の API に効く</b>共有の資格情報で、規約が
 * 「サーバ側にのみ置く」と定めている。前端から直接叩くと ID がブラウザに配られ、
 * 誰かに使われてもこちらが止められる（403/404）。中継する代わりに、
 * ここが規約の 3 つの義務を引き受ける ——
 * <b>ID を出さない・大量アクセスしない・誰が何を引いたかログに残す</b>。</p>
 *
 * <h2>ID がまだ無い状態で正しく振る舞うこと</h2>
 * <p>申請から発行まで 1〜1.5 か月かかる。だから<b>未設定が既定であり、故障ではない</b>。
 * 未設定なら {@code /nta/*} は<b>ソケットを開かずに</b> 503 と「未設定」の日本語を返す。
 * 形は {@link MetalsApiService}（{@code isConfigured()} で静かに眠る）、
 * 門の規律は {@link CatalogPublisher}（allowlist・{@code followRedirects(NEVER)}・
 * ログ脱敏・{@code readiness()}）から持ってきている。</p>
 *
 * <h2>ログに出してよいもの／絶対に出さないもの</h2>
 * <p>出してよい: 種別・操作者・検索語（制御文字を落とし150文字で切る）・件数・所要時間・
 * 上流の HTTP ステータス・上流のエラーコード番号・接続先の host。<br>
 * <b>絶対に出さない</b>: アプリケーションID・組み立てた URI・上流の応答本文・
 * {@code IOException.getMessage()}（宛先 URL がそのまま入る）。</p>
 */
@Service
@Slf4j
public class NtaLookupService {

    // ── 国税庁が定める固定パラメタ（推測で変えない。仕様書 2026-09-03 確認）──
    /** 応答形式: 12 = XML(Unicode)。<b>この API に JSON は存在しない</b> */
    private static final String HOUJIN_TYPE_XML_UNICODE = "12";
    /** 検索対象: 1 = あいまい検索（ひらがな→カタカナ等の吸収は国税庁側が行う） */
    private static final String HOUJIN_TARGET_FUZZY = "1";
    /** 英語表記（半角で送る） */
    private static final String HOUJIN_TARGET_ENGLISH = "3";
    /** 閉鎖を含めない */
    private static final String HOUJIN_CLOSE_EXCLUDE = "0";
    /** 閉鎖を含める */
    private static final String HOUJIN_CLOSE_INCLUDE = "1";
    /** 応答形式: 21 = JSON */
    private static final String INVOICE_TYPE_JSON = "21";
    /** 履歴なし（最新のみ） */
    private static final String INVOICE_HISTORY_LATEST_ONLY = "0";

    /** 国税庁の上限。1 リクエストに 10 件まで */
    private static final int MAX_NUMBERS_PER_REQUEST = 10;
    /** 法人名は日本語150文字以内 */
    private static final int MAX_NAME_LENGTH = 150;
    /** 画面に返す最大件数。国税庁は 1 応答 2,000 件まで返すが、選ばせるには多すぎる */
    private static final int MAX_HITS = 50;
    /** 登録番号しらべ（全画面）が 1 応答から読む上限 = 国税庁の 1 応答の上限 */
    static final int MAX_WIDE_ROWS = 2000;
    /** 本文の上限。これを超える応答は解析せず異常として扱う */
    private static final int MAX_BODY_BYTES = 10 * 1024 * 1024;

    /** 都道府県コード2桁（01〜47）、任意で市区町村3桁 */
    private static final Pattern PREFECTURE_CODE = Pattern.compile("^(0[1-9]|[1-3]\\d|4[0-7])(\\d{3})?$");
    /**
     * 法人番号システムの 400 本文。{@code "103,検索対象の指定に誤りがあります"} のように
     * <b>行頭の3桁</b>で始まり、カンマか行末が続く。行頭に錨を打たないと、本文中の
     * 年号や別の数字を先に拾ってしまう。
     */
    private static final Pattern HOUJIN_ERROR_LINE = Pattern.compile("^(\\d{3})(?:,.*)?$");
    /** 公表システムの 400 コードは 0001〜0005 の4桁。CSV 形式で返ったときの受け皿 */
    private static final Pattern INVOICE_ERROR_LINE = Pattern.compile("^(\\d{4})(?:,.*)?$");
    /** エラーコードの値そのもの（JSON の code 系キーから拾うとき） */
    private static final Pattern INVOICE_ERROR_CODE_VALUE = Pattern.compile("\\d{4}");
    /** 番号欄の区切り: カンマ・空白類・読点 */
    private static final Pattern NUMBER_SEPARATORS = Pattern.compile("[,\\s、]+");
    /** ログ・検索語から落とす制御文字（ログ注入と検索語の壊れ対策を兼ねる） */
    private static final Pattern CONTROL_CHARS = Pattern.compile("[\\p{Cntrl}\\p{Cf}]");

    /** 法人番号システムの法人種別コード */
    private static final Map<String, String> CORPORATION_KINDS = Map.ofEntries(
            Map.entry("101", "国の機関"),
            Map.entry("201", "地方公共団体"),
            Map.entry("301", "株式会社"),
            Map.entry("302", "有限会社"),
            Map.entry("303", "合名会社"),
            Map.entry("304", "合資会社"),
            Map.entry("305", "合同会社"),
            Map.entry("399", "その他の設立登記法人"),
            Map.entry("401", "外国会社等"),
            Map.entry("499", "その他"));

    /** 公表システムの区分コード。<b>法人番号システムの kind とは別の表</b>（1桁） */
    private static final Map<String, String> REGISTRATION_KINDS = Map.of("1", "個人", "2", "法人");

    private static final Map<String, String> REGISTRATION_PROCESSES = Map.of(
            "01", "新規",
            "02", "公表内容の変更",
            "03", "登録の失効",
            "04", "登録の取消");

    /** 未設定・設定不正のときに<b>利用者へ返す唯一の文言</b>。構成は 1 文字も混ぜない */
    private static final String NOT_CONFIGURED_MESSAGE =
            "国税庁 Web-API は現在利用できません（サーバ側の設定が未完了です）。";
    private static final String NOT_CONFIGURED_HINT =
            "アプリケーションIDの発行待ち、または接続設定の見直しが必要です。"
                    + "設定が終わると使えるようになります。管理者にお問い合わせください"
                    + "（原因の詳細はサーバのログに記録しています）。";

    /** 失効・取消。この 2 つは「載っているが使えない」 */
    private static final List<String> UNREGISTERED_PROCESSES = List.of("03", "04");

    // ── 車道（会社しらべ 2026-09-16）──
    /**
     * 出網する側の系統。
     * <ul>
     *   <li>{@code BUSINESS} — 注文システムの操作員（JWT）。伝票入力の途中で登録番号を確かめる</li>
     *   <li>{@code LOOKUP} — 会社しらべ（独立フロント）の登録端末。Excel から数十社を一括で投げ得る</li>
     *   <li>{@code BATCH} — 既存の法人客の社名を裏で点検する一覧（BOARD #55/#61 ④・草稿「每天最多 200 次」）。
     *       人が待っていないので一番後ろ。分と日の天井を LOOKUP とは別に持つ（片方を使い切っても他方は止まらない）</li>
     * </ul>
     * App ID は会社で 1 つなので、LOOKUP に独自の天井（分・日）を置き、
     * BUSINESS には「全社 − LOOKUP 天井」の余地を必ず残す。<b>業務が優先、一括は待つ。</b>
     */
    public enum Lane { BUSINESS, LOOKUP, BATCH }

    /** 誰が・どの車道で。{@code actor} は監査ログと個人枠の鍵（操作員の loginCode、または {@code device:…}） */
    public record Caller(String actor, Lane lane) {
        public static Caller business(String operator) {
            return new Caller(operator, Lane.BUSINESS);
        }
    }

    /** 車道の既定。負の値（書き忘れ・壊れた値）はここへ倒す。<b>0 は「閉じる」で、ここへは倒さない</b> */
    static final int DEFAULT_LANE_LOOKUP_PER_MINUTE = 8;
    static final int DEFAULT_LANE_LOOKUP_PER_DAY = 300;
    static final int DEFAULT_PER_DEVICE_PER_MINUTE = 8;
    /** 一覧の点検（BATCH）。8 秒に 1 社・1 日 200 回（大王 09-26 問答卡「清单每天 200 次」） */
    static final int DEFAULT_LANE_BATCH_PER_MINUTE = 8;
    static final int DEFAULT_LANE_BATCH_PER_DAY = 200;
    /** 日の天井は業務日（JST）で数える。RDS/EC2 は UTC なので既定ゾーンに頼らない */
    private static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Tokyo");

    // ── 小さなキャッシュ（規約の「短時間の大量アクセス」を避けるためだけのもの）──
    private static final long CACHE_TTL_MILLIS = Duration.ofMinutes(10).toMillis();
    private static final int CACHE_MAX_ENTRIES = 100;

    private final String appId;
    private final String houjinBaseUrl;
    private final String invoiceBaseUrl;
    private final int timeoutSeconds;
    private final List<String> allowedHosts;
    private final ObjectMapper objectMapper;
    private final HttpClient http;
    private final ConcurrentHashMap<String, CacheEntry> cache = new ConcurrentHashMap<>();
    private final int perOperatorPerMinute;
    private final int globalPerMinute;
    private final int laneLookupPerMinute;
    private final int laneLookupPerDay;
    private final int perDevicePerMinute;
    private final int laneBatchPerMinute;
    private final int laneBatchPerDay;
    /** 出網した時刻だけを持つ固定窓のカウンタ。鍵は操作者ID / device:…、{@link #GLOBAL_KEY} は全社ぶん、{@link #LANE_LOOKUP_KEY} は会社しらべ車道ぶん。 */
    private final ConcurrentHashMap<String, Window> rateWindows = new ConcurrentHashMap<>();
    /** LOOKUP 車道の日カウンタ（業務日 JST）。{@code synchronized} で守る */
    private LocalDate laneLookupDay;
    private int laneLookupDayCount;
    /** BATCH 車道の日カウンタ（業務日 JST）。{@code synchronized} で守る */
    private LocalDate laneBatchDay;
    private int laneBatchDayCount;

    /**
     * 旧来の 8 引数。車道の上限は既定（LOOKUP 8/分・300/日・端末 8/分）。
     * 既存の呼び出しとテスト（20 か所超）を 1 行も変えずに通すために残す。
     */
    public NtaLookupService(String appId, String houjinBaseUrl, String invoiceBaseUrl, int timeoutSeconds,
                            String allowedHosts, int perOperatorPerMinute, int globalPerMinute,
                            ObjectMapper objectMapper) {
        this(appId, houjinBaseUrl, invoiceBaseUrl, timeoutSeconds, allowedHosts, perOperatorPerMinute,
                globalPerMinute, DEFAULT_LANE_LOOKUP_PER_MINUTE, DEFAULT_LANE_LOOKUP_PER_DAY,
                DEFAULT_PER_DEVICE_PER_MINUTE, objectMapper);
    }

    /** 車道 BATCH の上限を既定（8/分・200/日）にした 11 引数。既存のテストをそのまま通す */
    public NtaLookupService(String appId, String houjinBaseUrl, String invoiceBaseUrl, int timeoutSeconds,
                            String allowedHosts, int perOperatorPerMinute, int globalPerMinute,
                            int laneLookupPerMinute, int laneLookupPerDay, int perDevicePerMinute,
                            ObjectMapper objectMapper) {
        this(appId, houjinBaseUrl, invoiceBaseUrl, timeoutSeconds, allowedHosts, perOperatorPerMinute,
                globalPerMinute, laneLookupPerMinute, laneLookupPerDay, perDevicePerMinute,
                DEFAULT_LANE_BATCH_PER_MINUTE, DEFAULT_LANE_BATCH_PER_DAY, objectMapper);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public NtaLookupService(
            @Value("${app.nta.app-id:}") String appId,
            @Value("${app.nta.houjin-base-url:https://api.houjin-bangou.nta.go.jp/4}") String houjinBaseUrl,
            @Value("${app.nta.invoice-base-url:https://web-api.invoice-kohyo.nta.go.jp/1}") String invoiceBaseUrl,
            @Value("${app.nta.timeout-seconds:10}") int timeoutSeconds,
            @Value("${app.nta.allowed-hosts:api.houjin-bangou.nta.go.jp,web-api.invoice-kohyo.nta.go.jp,"
                    + "kensyo.invoice-kohyo.nta.go.jp,127.0.0.1,localhost}") String allowedHosts,
            @Value("${app.nta.rate-limit-per-operator-per-minute:10}") int perOperatorPerMinute,
            @Value("${app.nta.rate-limit-global-per-minute:30}") int globalPerMinute,
            @Value("${app.nta.rate-limit-lane-lookup-per-minute:8}") int laneLookupPerMinute,
            @Value("${app.nta.rate-limit-lane-lookup-per-day:300}") int laneLookupPerDay,
            @Value("${app.nta.rate-limit-per-device-per-minute:8}") int perDevicePerMinute,
            @Value("${app.nta.rate-limit-lane-batch-per-minute:8}") int laneBatchPerMinute,
            @Value("${app.nta.rate-limit-lane-batch-per-day:200}") int laneBatchPerDay,
            ObjectMapper objectMapper) {
        this.appId = appId == null ? "" : appId.trim();
        this.houjinBaseUrl = houjinBaseUrl == null ? "" : houjinBaseUrl.trim();
        this.invoiceBaseUrl = invoiceBaseUrl == null ? "" : invoiceBaseUrl.trim();
        this.timeoutSeconds = timeoutSeconds > 0 ? timeoutSeconds : 10;
        this.allowedHosts = Arrays.stream((allowedHosts == null ? "" : allowedHosts).split(","))
                .map(String::trim).map(s -> s.toLowerCase(Locale.ROOT))
                .filter(s -> !s.isEmpty()).toList();
        this.perOperatorPerMinute = perOperatorPerMinute > 0 ? perOperatorPerMinute : 10;
        this.globalPerMinute = globalPerMinute > 0 ? globalPerMinute : 30;
        // ⚠️ 車道の鍵だけは <b>0 を「閉じる」</b> と読む（負の値・書き忘れは既定へ）。
        //    既存の per-operator/global のように 0 を既定へ倒すと、国税庁に脅された日に
        //    「止血のつもりで緩める」ことになる。0 = 1 バイトも出さない。
        this.laneLookupPerMinute = laneLookupPerMinute < 0 ? DEFAULT_LANE_LOOKUP_PER_MINUTE : laneLookupPerMinute;
        this.laneLookupPerDay = laneLookupPerDay < 0 ? DEFAULT_LANE_LOOKUP_PER_DAY : laneLookupPerDay;
        this.perDevicePerMinute = perDevicePerMinute < 0 ? DEFAULT_PER_DEVICE_PER_MINUTE : perDevicePerMinute;
        // BATCH も LOOKUP と同じく 0 =「閉じる」
        this.laneBatchPerMinute = laneBatchPerMinute < 0 ? DEFAULT_LANE_BATCH_PER_MINUTE : laneBatchPerMinute;
        this.laneBatchPerDay = laneBatchPerDay < 0 ? DEFAULT_LANE_BATCH_PER_DAY : laneBatchPerDay;
        this.objectMapper = objectMapper;
        // クライアントは 1 回だけ組む。転送先で allowlist を抜けさせないため NEVER
        this.http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(this.timeoutSeconds))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        // ID の有無だけを言う。値も URL 全体も出さない
        log.info("国税庁 Web-API プロキシ: {}", readiness());
    }

    /** アプリケーションIDが設定されているか。未設定は既定の状態であって故障ではない */
    public boolean isConfigured() {
        return !appId.isEmpty();
    }

    /**
     * 画面と運用報告にそのまま出せる状態。<b>ID の値は絶対に出さない</b> ——
     * 出すのは scheme://host だけ。
     */
    public String readiness() {
        if (!isConfigured()) {
            return "NOT_CONFIGURED: app.nta.app-id が未設定（国税庁へ申請中）。/nta/* は 503 を返します";
        }
        try {
            assertBaseUrl(houjinBaseUrl);
            assertBaseUrl(invoiceBaseUrl);
        } catch (NtaLookupException e) {
            // 何が悪いかは misconfigured() が WARN に落としている。
            // ここ（＝ /nta/status の応答）には宛先も白名単も出さない
            return "NOT_CONFIGURED: 接続先の設定が不正です（詳細はサーバのログ）";
        }
        return "READY: " + sanitizedBaseUrl(houjinBaseUrl) + " / " + sanitizedBaseUrl(invoiceBaseUrl);
    }

    /**
     * 画面から来る文字列を {@link SearchMode} にする。
     * 空・null は部分一致（利用者が期待する既定）。知らない語は 400。
     */
    public static SearchMode parseMode(String raw) {
        if (raw == null || raw.isBlank()) return SearchMode.PARTIAL;
        String value = raw.trim().toUpperCase(Locale.ROOT);
        if ("PARTIAL".equals(value)) return SearchMode.PARTIAL;
        if ("PREFIX".equals(value)) return SearchMode.PREFIX;
        throw new IllegalArgumentException(
                "mode は partial（部分一致）か prefix（前方一致）で指定してください: 「" + raw + "」");
    }

    // ────────────────────────────────────────────────────────────
    // 法人名 → 候補一覧
    // ────────────────────────────────────────────────────────────

    /**
     * 法人名で法人番号システムを引く。
     *
     * @param prefectureCode 都道府県2桁、または都道府県2桁+市区町村3桁。空なら全国
     * @param operator       監査ログに残す操作者。null なら {@code "-"}
     */
    public CorporationSearchResult searchCorporations(String name, String prefectureCode,
                                                      SearchMode mode, String operator) {
        return searchCorporationsAs(Caller.business(operator), name, prefectureCode, mode);
    }

    /**
     * 車道つき。会社しらべの端末は {@code new Caller("device:…", Lane.LOOKUP)} で入る。
     * ⚠️ 同名の重載にしない —— 既存テストが {@code Mockito.any()} で 4 番目の引数を渡しており、
     * String と Caller の重載が並ぶと呼び出しが曖昧になって<b>コンパイルが止まる</b>。
     */
    public CorporationSearchResult searchCorporationsAs(Caller caller, String name, String prefectureCode,
                                                        SearchMode mode) {
        // 全角へ寄せてから控え・送信に使う —— 国税庁は全角で持ち、半角→全角の補正をしない（HoujinNameQuery）
        return searchCorporationsInternal(caller, HoujinNameQuery.toFullWidth(requireName(name)), prefectureCode, mode,
                HOUJIN_TARGET_FUZZY);
    }

    /**
     * 英語表記での名称検索（商号又は名称検索対象 = 3）。仕様書 第二編 4.6.2: 対象 3 は<b>半角文字</b>で送る。
     * 英語表記を登記している会社だけが当たる。社名に英字があるのに日本語名で当たらなかったときの次の一手
     * （{@code CompanyCandidateService}）。
     */
    public CorporationSearchResult searchCorporationsEnglishAs(Caller caller, String latinName, String prefectureCode) {
        return searchCorporationsInternal(caller, requireName(latinName), prefectureCode, SearchMode.PARTIAL,
                HOUJIN_TARGET_ENGLISH);
    }

    private CorporationSearchResult searchCorporationsInternal(Caller caller, String cleanName, String prefectureCode,
                                                               SearchMode mode, String target) {
        // 検証が先。設定の有無に関わらず、壊れた入力でソケットを開かない
        String address = requirePrefecture(prefectureCode);
        SearchMode effectiveMode = mode == null ? SearchMode.PARTIAL : mode;
        Caller who = callerFor(caller);
        String actor = who.actor();

        long startedAt = System.currentTimeMillis();
        String cacheKey = "CORP|" + target + "|" + cleanName + "|" + (address == null ? "" : address) + "|" + effectiveMode;
        boolean[] fromCache = {true};

        CorporationSearchResult result = cached(cacheKey, () -> {
            fromCache[0] = false;
            requireConfigured();
            String query = "id=" + encode(appId)
                    + "&name=" + encode(cleanName)
                    + "&type=" + HOUJIN_TYPE_XML_UNICODE
                    + "&mode=" + (effectiveMode == SearchMode.PREFIX ? "1" : "2")
                    + "&target=" + target
                    + "&close=" + HOUJIN_CLOSE_EXCLUDE
                    + (address == null ? "" : "&address=" + encode(address));
            byte[] body = fetch(houjinBaseUrl, "/name", query, "CORPORATION_NAME", who);
            return parseCorporationsXml(body);
        });

        log.info("NTA照会 type=CORPORATION_NAME lane={} operator={} query=\"{}\" prefecture={} mode={} "
                        + "hits={} total={} truncated={} elapsedMs={}{}",
                who.lane(), actor, forLog(cleanName), address == null ? "-" : address, effectiveMode,
                result.hits().size(), result.totalCount(), result.truncated(),
                System.currentTimeMillis() - startedAt, fromCache[0] ? " cached=true" : "");
        return result;
    }

    /** 名称検索の 1 行。{@code latest=false} は変更履歴の行（旧い名前・旧い所在地） */
    public record WideRow(CorporationHit hit, boolean latest, String changeDate) {}

    /** @param truncated 国税庁がまだ持っている（1 応答に収まらなかった）—— 画面は地区で絞らせる */
    public record WideResult(List<WideRow> rows, int totalCount, boolean truncated) {}

    /**
     * 登録番号しらべ（全画面）用の名称検索。部分一致・あいまい、閉鎖と変更履歴は呼び出し側が選ぶ。
     * 1 回の操作で国税庁へは 1 回だけ（結果の絞り込み・並べ替え・頁送りは画面の側で行う）。
     */
    public WideResult searchCorporationsWideAs(Caller caller, String name, String prefectureCode,
                                               boolean includeClosed, boolean includeHistory) {
        String cleanName = HoujinNameQuery.toFullWidth(requireName(name));
        String address = requirePrefecture(prefectureCode);
        Caller who = callerFor(caller);
        long startedAt = System.currentTimeMillis();
        String cacheKey = "WIDE|" + cleanName + "|" + (address == null ? "" : address) + "|" + includeClosed + "|" + includeHistory;
        boolean[] fromCache = {true};
        WideResult result = cached(cacheKey, () -> {
            fromCache[0] = false;
            requireConfigured();
            String query = "id=" + encode(appId)
                    + "&name=" + encode(cleanName)
                    + "&type=" + HOUJIN_TYPE_XML_UNICODE
                    + "&mode=2"
                    + "&target=" + HOUJIN_TARGET_FUZZY
                    + "&close=" + (includeClosed ? HOUJIN_CLOSE_INCLUDE : HOUJIN_CLOSE_EXCLUDE)
                    + "&change=" + (includeHistory ? "1" : "0")
                    + (address == null ? "" : "&address=" + encode(address));
            byte[] body = fetch(houjinBaseUrl, "/name", query, "CORPORATION_NAME", who);
            return parseCorporationsWide(body);
        });
        log.info("NTA照会 type=CORPORATION_NAME_WIDE lane={} operator={} query=\"{}\" prefecture={} closed={} history={} "
                        + "rows={} total={} truncated={} elapsedMs={}{}",
                who.lane(), who.actor(), forLog(cleanName), address == null ? "-" : address, includeClosed, includeHistory,
                result.rows().size(), result.totalCount(), result.truncated(),
                System.currentTimeMillis() - startedAt, fromCache[0] ? " cached=true" : "");
        return result;
    }

    // ────────────────────────────────────────────────────────────
    // 登録番号 → 登録状況
    // ────────────────────────────────────────────────────────────

    /**
     * 登録番号の登録状況を引く。<b>この API に名称検索は存在しない</b> ——
     * 名前から辿るときは先に {@link #searchCorporations} で法人番号を得る。
     *
     * @param rawNumbers 画面の入力そのまま。1 要素にカンマ・空白・読点区切りで
     *                   複数入っていてよい（正規化・重複除去はここで行う）
     */
    public RegistrationLookupResult lookupRegistrations(List<String> rawNumbers, String operator) {
        return lookupRegistrationsAs(Caller.business(operator), rawNumbers);
    }

    /** 車道つき（重載にしない理由は {@link #searchCorporationsAs}） */
    public RegistrationLookupResult lookupRegistrationsAs(Caller caller, List<String> rawNumbers) {
        List<String> numbers = requireNumbers(rawNumbers);
        Caller who = callerFor(caller);
        String actor = who.actor();

        long startedAt = System.currentTimeMillis();
        String joined = String.join(",", numbers);
        boolean[] fromCache = {true};

        RegistrationLookupResult result = cached("REG|" + joined, () -> {
            fromCache[0] = false;
            requireConfigured();
            String query = "id=" + encode(appId)
                    + "&number=" + encode(joined)
                    + "&type=" + INVOICE_TYPE_JSON
                    + "&history=" + INVOICE_HISTORY_LATEST_ONLY;
            byte[] body = fetch(invoiceBaseUrl, "/num", query, "REGISTRATION", who);
            return parseRegistrationsJson(readJson(body), numbers);
        });

        long registered = result.results().stream().filter(RegistrationStatus::registered).count();
        log.info("NTA照会 type=REGISTRATION lane={} operator={} query=\"{}\" hits={} total={} elapsedMs={}{}",
                who.lane(), actor, forLog(joined), registered, result.results().size(),
                System.currentTimeMillis() - startedAt, fromCache[0] ? " cached=true" : "");
        return result;
    }

    // ────────────────────────────────────────────────────────────
    // 入力検証（IllegalArgumentException → 既存ハンドラが 400）
    // ────────────────────────────────────────────────────────────

    private static String requireName(String name) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("法人名を入力してください");
        }
        String cleaned = CONTROL_CHARS.matcher(name).replaceAll("").trim();
        if (cleaned.isEmpty()) {
            throw new IllegalArgumentException("法人名を入力してください");
        }
        if (cleaned.length() > MAX_NAME_LENGTH) {
            throw new IllegalArgumentException(
                    "法人名は" + MAX_NAME_LENGTH + "文字以内で入力してください（現在 " + cleaned.length() + " 文字）");
        }
        return cleaned;
    }

    private static String requirePrefecture(String prefectureCode) {
        if (prefectureCode == null || prefectureCode.isBlank()) return null;
        String value = prefectureCode.trim();
        if (!PREFECTURE_CODE.matcher(value).matches()) {
            throw new IllegalArgumentException(
                    "都道府県コードは 01〜47 の2桁（市区町村まで指定するなら5桁）で指定してください: 「"
                            + prefectureCode + "」");
        }
        return value;
    }

    /**
     * 表記ゆれを {@link InvoiceRegistrationNormalizer} で吸収し、形式・件数を確かめる。
     * 正規化は T1 で作った唯一の出どころを使う（ここで別実装を持たない）。
     */
    private static List<String> requireNumbers(List<String> rawNumbers) {
        if (rawNumbers == null || rawNumbers.isEmpty()) {
            throw new IllegalArgumentException("登録番号を入力してください（例: T1234567890123）");
        }
        List<String> invalid = new ArrayList<>();
        // 入力順を保つ（画面が入力欄と 1 対 1 で並べる）
        LinkedHashSet<String> normalized = new LinkedHashSet<>();
        for (String raw : rawNumbers) {
            if (raw == null) continue;
            for (String piece : NUMBER_SEPARATORS.split(raw)) {
                if (piece.isEmpty()) continue;
                String value = InvoiceRegistrationNormalizer.normalize(piece);
                if (InvoiceRegistrationNormalizer.isValid(value)) {
                    normalized.add(value);
                } else {
                    invalid.add(piece);
                }
            }
        }
        if (!invalid.isEmpty()) {
            throw new IllegalArgumentException(
                    "登録番号は「T」＋13桁の数字で入力してください: " + String.join("、", invalid));
        }
        if (normalized.isEmpty()) {
            throw new IllegalArgumentException("登録番号を入力してください（例: T1234567890123）");
        }
        if (normalized.size() > MAX_NUMBERS_PER_REQUEST) {
            throw new IllegalArgumentException(
                    "一度に照会できる登録番号は" + MAX_NUMBERS_PER_REQUEST + "件までです（指定 "
                            + normalized.size() + " 件）");
        }
        return List.copyOf(normalized);
    }

    // ────────────────────────────────────────────────────────────
    // 通信
    // ────────────────────────────────────────────────────────────

    private void requireConfigured() {
        if (!isConfigured()) {
            throw notConfigured();
        }
    }

    /**
     * 1 回の GET。<b>ここから外へ出る前に allowlist を必ず通す。</b>
     *
     * @param query 組み立て済みのクエリ文字列（<b>ID を含む</b>。例外文にもログにも出さない）
     */
    // ────────────────────────────────────────────────────────────
    //  流量の関所（大王裁定 2026-09-03）
    // ────────────────────────────────────────────────────────────

    /** 全社ぶんの窓の鍵。操作者IDと衝突しない形にしてある。 */
    private static final String GLOBAL_KEY = "\u0000ALL";
    /** 会社しらべ車道（分）の窓の鍵。同じく衝突しない形 */
    private static final String LANE_LOOKUP_KEY = "\u0000LANE_LOOKUP";
    /** 一覧の点検車道（分）の窓の鍵 */
    private static final String LANE_BATCH_KEY = "\u0000LANE_BATCH";

    private static final long RATE_WINDOW_MILLIS = Duration.ofMinutes(1).toMillis();

    /** 固定窓のカウンタ。{@code start} から1分間の {@code count} を持つ。 */
    private static final class Window {
        long start;
        int count;
        Window(long start) { this.start = start; this.count = 0; }
    }

    /**
     * 出網して良いかを判定する。<b>超えたら国税庁へは1バイトも送らない。</b>
     *
     * <h2>なぜ要るか</h2>
     * <p>利用規約は短時間の大量アクセスを禁じており、破ったときの処罰は
     * <b>アプリケーションIDの停止</b> —— つまり<b>会社全体が使えなくなる</b>。
     * 想定利用は1日数件なので、上限は「普通に使う人には一生当たらないが、
     * 誰かが一括処理を書いた日には必ず当たる」高さに置く。</p>
     *
     * <p>10分のキャッシュは<b>同じ</b>照会しか吸収しない。顧客リストを回して
     * 別々の社名を投げる形は1件ずつ出網するので、キャッシュでは止まらない。</p>
     *
     * <h2>固定窓で十分な理由</h2>
     * <p>窓の境目で最大2倍まで通り得るが、上限が「1日数件」に対して
     * 桁で大きいので、その揺れは規約上の危険域から遠い。ここで
     * スライディングウィンドウを持ち込むと、状態と検証の手間だけが増える。</p>
     */
    private void assertWithinRateLimit(Caller caller, String type) {
        long now = System.currentTimeMillis();
        String actor = caller.actor();
        String actorKey = (actor == null || actor.isBlank()) ? "-" : actor;
        boolean lookupLane = caller.lane() == Lane.LOOKUP;
        boolean batchLane = caller.lane() == Lane.BATCH;
        // 個人枠: 操作員は 10/分、会社しらべの端末は 8/分（鍵は device:… なので操作員と混ざらない）、一覧の点検は車道の分の枠
        int actorLimit = lookupLane ? perDevicePerMinute : batchLane ? laneBatchPerMinute : perOperatorPerMinute;
        LocalDate today = LocalDate.now(BUSINESS_ZONE);

        // ⚠️ **先に全部見てから、まとめて数える。**（自己査読 2026-09-03。車道を足しても同じ形）
        //    順に acquire すると、片方が満杯のときに<b>もう片方の枠だけを食う</b>。
        //    特に「全社を先に数える」形は最悪で、1人（1台）が自分の上限に当たり続けるだけで
        //    全社の枠が空になり、<b>他の全員が巻き添えで止まる</b>。
        //    出網していない照会は、どの枠も消費してはいけない。
        if (!canTake(GLOBAL_KEY, globalPerMinute, now)) {
            log.warn("NTA照会を流量で止めた type={} lane={} operator={} 理由=全社/分 上限={}",
                    type, caller.lane(), actorKey, globalPerMinute);
            throw rateLimited();
        }
        if (lookupLane && !canTake(LANE_LOOKUP_KEY, laneLookupPerMinute, now)) {
            log.warn("NTA照会を流量で止めた type={} lane={} operator={} 理由=車道/分 上限={}",
                    type, caller.lane(), actorKey, laneLookupPerMinute);
            throw rateLimited();
        }
        if (lookupLane && !canTakeToday(today, laneLookupPerDay)) {
            log.warn("NTA照会を流量で止めた type={} lane={} operator={} 理由=車道/日 上限={}",
                    type, caller.lane(), actorKey, laneLookupPerDay);
            throw rateLimited();
        }
        if (batchLane && !canTake(LANE_BATCH_KEY, laneBatchPerMinute, now)) {
            log.warn("NTA照会を流量で止めた type={} lane={} operator={} 理由=車道/分 上限={}",
                    type, caller.lane(), actorKey, laneBatchPerMinute);
            throw rateLimited();
        }
        if (batchLane && !canTakeBatchToday(today, laneBatchPerDay)) {
            log.info("NTA照会を流量で止めた type={} lane={} operator={} 理由=車道/日 上限={}",
                    type, caller.lane(), actorKey, laneBatchPerDay);
            throw rateLimited();
        }
        if (!canTake(actorKey, actorLimit, now)) {
            log.warn("NTA照会を流量で止めた type={} lane={} operator={} 理由={}/分 上限={}",
                    type, caller.lane(), actorKey, lookupLane ? "端末" : "個人", actorLimit);
            throw rateLimited();
        }
        take(GLOBAL_KEY, now);
        if (lookupLane) {
            take(LANE_LOOKUP_KEY, now);
            takeToday(today);
        }
        if (batchLane) {
            take(LANE_BATCH_KEY, now);
            takeBatchToday(today);
        }
        take(actorKey, now);
    }

    /** LOOKUP 車道の日カウンタ。0 = 閉じる（{@link #canTake} と同じ読み方） */
    private synchronized boolean canTakeToday(LocalDate today, int limit) {
        if (limit <= 0) return false;
        if (!today.equals(laneLookupDay)) return true;
        return laneLookupDayCount < limit;
    }

    private synchronized void takeToday(LocalDate today) {
        if (!today.equals(laneLookupDay)) {
            laneLookupDay = today;
            laneLookupDayCount = 0;
        }
        laneLookupDayCount++;
    }

    /** BATCH 車道の日カウンタ。0 = 閉じる */
    private synchronized boolean canTakeBatchToday(LocalDate today, int limit) {
        if (limit <= 0) return false;
        if (!today.equals(laneBatchDay)) return true;
        return laneBatchDayCount < limit;
    }

    private synchronized void takeBatchToday(LocalDate today) {
        if (!today.equals(laneBatchDay)) {
            laneBatchDay = today;
            laneBatchDayCount = 0;
        }
        laneBatchDayCount++;
    }

    /** 一覧の点検車道で今日まだ出網できる回数（画面の「本日 N / 200 回」用）。出網は数えない */
    public synchronized int batchRemainingToday() {
        LocalDate today = LocalDate.now(BUSINESS_ZONE);
        int used = today.equals(laneBatchDay) ? laneBatchDayCount : 0;
        return Math.max(0, laneBatchPerDay - used);
    }

    public int batchDailyLimit() {
        return laneBatchPerDay;
    }

    /** 数えずに「まだ空きがあるか」だけを見る。窓が切れていれば新しい窓として扱う。 */
    private boolean canTake(String key, int limit, long now) {
        Window w = rateWindows.get(key);
        if (w == null) return limit > 0;
        // compute の外で読むので、切り替え判定はここでも同じ式を使う
        if (now - w.start >= RATE_WINDOW_MILLIS) return limit > 0;
        return w.count < limit;
    }

    /** 1つ数える。窓の切り替えと加算を compute で直列化する。 */
    private void take(String key, long now) {
        rateWindows.compute(key, (k, w) -> {
            Window win = (w == null || now - w.start >= RATE_WINDOW_MILLIS) ? new Window(now) : w;
            win.count++;
            return win;
        });
        // 窓が増え続けないように、たまに古いものを掃く（操作者の数は高々数十）
        if (rateWindows.size() > 256) {
            rateWindows.entrySet().removeIf(e -> now - e.getValue().start >= RATE_WINDOW_MILLIS);
        }
    }

    private static NtaLookupException rateLimited() {
        return new NtaLookupException(HttpStatus.TOO_MANY_REQUESTS, "NTA_LOCAL_RATE_LIMITED",
                "短時間に照会しすぎています。",
                "1分ほど待ってからもう一度お試しください（国税庁の利用規約で"
                        + "短時間の大量アクセスが禁じられているため、こちらで止めています）。");
    }

    private byte[] fetch(String baseUrl, String path, String query, String type, Caller caller) {
        // ⚠️ ここが唯一の出網点なので、流量の関所もここに置く。
        //    キャッシュに当たった照会は fetch を通らない＝数えない（正しい: 国税庁へは飛んでいない）。
        assertWithinRateLimit(caller, type);
        String actor = caller.actor();
        URI base = assertBaseUrl(baseUrl);
        URI uri = buildUri(baseUrl, path, query);
        assertAllowed(uri);
        String host = base.getHost();

        HttpResponse<byte[]> response;
        try {
            // 素の GET。応答の文字コードは type パラメタ（12=XML Unicode / 21=JSON）が決めるので、
            // 効果を実測できないヘッダを国税庁へ足さない
            HttpRequest request = HttpRequest.newBuilder(uri)
                    .timeout(Duration.ofSeconds(timeoutSeconds))
                    .GET()
                    .build();
            response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        } catch (HttpTimeoutException e) {
            // getMessage() は出さない（宛先 URL が入る）。型名と host だけ
            log.warn("NTA照会失敗 type={} operator={} code=NTA_TIMEOUT host={} cause={}",
                    type, actor, host, e.getClass().getSimpleName());
            throw new NtaLookupException(HttpStatus.GATEWAY_TIMEOUT, "NTA_TIMEOUT",
                    "国税庁 Web-API が時間内に応答しませんでした。",
                    "混雑している可能性があります。少し待ってからもう一度お試しください。");
        } catch (IOException e) {
            log.warn("NTA照会失敗 type={} operator={} code=NTA_UPSTREAM_ERROR host={} cause={}",
                    type, actor, host, e.getClass().getSimpleName());
            throw upstreamError();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.warn("NTA照会中断 type={} operator={} host={}", type, actor, host);
            throw upstreamError();
        }

        // 上限は「読んだ後の健全性検査」であって流量制限ではない（ofByteArray は
        // 本文を全部メモリへ載せてから返す）。宛先は allowlist で国税庁に限られており、
        // ここが守っているのは「異常に大きい応答を解析器へ渡さない」こと
        byte[] body = response.body() == null ? new byte[0] : response.body();
        if (body.length > MAX_BODY_BYTES) {
            log.warn("NTA照会失敗 type={} operator={} code=NTA_BAD_RESPONSE host={} bytes={}",
                    type, actor, host, body.length);
            throw badResponse();
        }
        int status = response.statusCode();
        if (status == 200) {
            return body;
        }
        throw mapUpstreamStatus(status, body, type, actor, host);
    }

    /**
     * 上流のステータスを自分のステータスへ写す。
     * <b>上流の本文は写さない</b> —— 抜き出してよいのは 3〜4 桁のエラーコード番号だけで、
     * それもログに出すだけ（画面へ返す文言は固定）。
     */
    private NtaLookupException mapUpstreamStatus(int status, byte[] body,
                                                 String type, String actor, String host) {
        String upstreamCode = extractUpstreamErrorCode(body);
        NtaLookupException mapped = switch (status) {
            // 180 =「検索結果件数が多いため結果をお返しできません」。入力の誤りではないので
            // 400 ではなく 422 にして、画面が「条件を絞ってください」と言えるようにする
            case 400 -> "180".equals(upstreamCode)
                    ? new NtaLookupException(HttpStatus.UNPROCESSABLE_ENTITY, "NTA_TOO_MANY_RESULTS",
                            "該当する法人が多すぎて国税庁が結果を返せませんでした。",
                            "法人名をもう少し詳しく入力するか、都道府県で絞り込んでください。")
                    : new NtaLookupException(HttpStatus.BAD_REQUEST, "NTA_BAD_QUERY",
                            "国税庁 Web-API が検索条件を受け付けませんでした。",
                            "「株式会社」だけのような組織名称だけの検索はできません。屋号や商号を入力してください。");
            case 403 -> new NtaLookupException(HttpStatus.TOO_MANY_REQUESTS, "NTA_RATE_LIMITED",
                    "国税庁 Web-API のアクセス制限中です。",
                    "短時間に多く照会するとしばらく止められます。時間をおいてからお試しください。");
            case 404 -> new NtaLookupException(HttpStatus.SERVICE_UNAVAILABLE, "NTA_APP_ID_REJECTED",
                    "国税庁 Web-API がアプリケーションIDを受け付けませんでした。",
                    "IDが未登録か無効になっています。管理者に確認を依頼してください。");
            default -> upstreamError();
        };
        log.warn("NTA照会失敗 type={} operator={} code={} upstreamStatus={} upstreamCode={} host={}",
                type, actor, mapped.code(), status, upstreamCode == null ? "-" : upstreamCode, host);
        return mapped;
    }

    /**
     * 上流の 400 本文からエラーコードだけを取り出す。
     *
     * <h2>なぜ「最初に見つかった3〜4桁」ではいけないか</h2>
     * <p>間に挟まった proxy や WAF が HTML のエラーページを返すと、その中の年号
     * （2026）や別の HTTP ステータス（504）が本物のコードより先に現れる。
     * それを掴むと <b>本物の 180 が負けて 422 が 400 に落ちる</b> ——
     * 画面は「条件を絞ってください」ではなく「入力が悪い」と言い、利用者は直しようがない。
     * だから<b>2つの API が実際に返す形にだけ錨を打ち</b>、当てはまらなければ
     * 推測せず {@code null}（＝汎用の 400）に倒す。</p>
     *
     * <p>形は3通り: ①公表システムの JSON（code 系のキーに 0001〜0005）
     * ②法人番号システムの {@code "code,message"}（行頭3桁）
     * ③公表システムが CSV で返った場合（行頭4桁）。</p>
     *
     * <p>なお<b>振る舞いを変えるのは 180 だけ</b>（それ以外の 400 はコードに関わらず
     * {@code NTA_BAD_QUERY}）。他のコードは WARN ログの1項目としてしか使われない。</p>
     */
    String extractUpstreamErrorCode(byte[] body) {
        if (body == null || body.length == 0) return null;
        int limit = Math.min(body.length, 512);
        String head = new String(body, 0, limit, StandardCharsets.UTF_8);

        String fromJson = jsonErrorCode(head);
        if (fromJson != null) return fromJson;

        String firstLine = head.lines().map(String::trim)
                .filter(line -> !line.isEmpty()).findFirst().orElse("");
        Matcher houjin = HOUJIN_ERROR_LINE.matcher(firstLine);
        if (houjin.matches()) return houjin.group(1);
        Matcher invoice = INVOICE_ERROR_LINE.matcher(firstLine);
        if (invoice.matches()) return invoice.group(1);
        return null;   // 見覚えのない本文。推測しない
    }

    /**
     * JSON の中から「キー名に code を含み、値が4桁」のものを探す。
     * 公表システムの 400 応答の封筒の形は仕様書に無いので、入れ子も3階層まで見る。
     * 見つからなければ {@code null}（当てずっぽうで数字を拾わない）。
     */
    private String jsonErrorCode(String head) {
        try {
            return findErrorCode(objectMapper.readTree(head), 0);
        } catch (Exception e) {
            return null;   // JSON でない（XML・HTML・CSV）なら次の手へ
        }
    }

    private static String findErrorCode(JsonNode node, int depth) {
        if (node == null || depth > 3) return null;
        if (node.isObject()) {
            var fields = node.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                JsonNode value = field.getValue();
                if (field.getKey().toLowerCase(Locale.ROOT).contains("code")
                        && value.isValueNode()
                        && INVOICE_ERROR_CODE_VALUE.matcher(value.asText()).matches()) {
                    return value.asText();
                }
                String nested = findErrorCode(value, depth + 1);
                if (nested != null) return nested;
            }
            return null;
        }
        if (node.isArray()) {
            for (JsonNode child : node) {
                String nested = findErrorCode(child, depth + 1);
                if (nested != null) return nested;
            }
        }
        return null;
    }

    // ────────────────────────────────────────────────────────────
    // URI 組み立てと宛先の門
    // ────────────────────────────────────────────────────────────

    /**
     * 組み立ては必ず try の中で。{@code URI.create} の
     * {@link IllegalArgumentException} は<b>入力文字列（＝IDつき URL 全体）を
     * message に埋め込む</b>ので、そのまま外へ出すと ID が漏れる
     * （{@code MetalsApiService} が実際にこの穴を持っている。真似しない）。
     */
    private URI buildUri(String baseUrl, String path, String query) {
        try {
            return URI.create(baseUrl + path + "?" + query);
        } catch (IllegalArgumentException e) {
            throw misconfigured("接続先URLとして組み立てられない（base-url を確認）");
        }
    }

    /** クエリ値のエンコード。ここで落ちても入力文字列を例外文に載せない */
    private static String encode(String value) {
        try {
            return URLEncoder.encode(value, StandardCharsets.UTF_8);
        } catch (RuntimeException e) {
            throw misconfigured("検索条件を URL エンコードできない");
        }
    }

    /**
     * base-url そのものの検査。query / fragment / userinfo は宛先の特定に不要なうえ、
     * {@code readiness()} や例外文に出れば秘密が漏れる面が増えるだけなので拒否する。
     */
    private URI assertBaseUrl(String baseUrl) {
        if (baseUrl == null || baseUrl.isEmpty()) {
            throw misconfigured("base-url が未設定");
        }
        URI uri;
        try {
            uri = URI.create(baseUrl);
        } catch (IllegalArgumentException e) {
            throw misconfigured("base-url が URI として読めない");
        }
        if (uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw misconfigured("base-url に query／fragment が付いている（宛先: "
                    + sanitized(uri) + "）");
        }
        assertAllowed(uri);
        return uri;
    }

    /**
     * allowlist の判定。<b>ホスト名の完全一致のみ</b>（前方・後方一致にすると
     * {@code evil-nta.go.jp.example.com} のような宛先が通る）。
     * scheme は https のみ、loopback（テストのスタブ）に限り http も許す。
     *
     * <p>例外文には {@code scheme://host:port} しか載せない —— 引数の URI には
     * クエリにアプリケーションIDが入っているため、URI 全体は書けない。</p>
     */
    void assertAllowed(URI uri) {
        if (uri.getRawUserInfo() != null || uri.getRawFragment() != null) {
            throw misconfigured("接続先に userinfo／fragment が付いている（宛先: "
                    + sanitized(uri) + "）");
        }
        String host = uri.getHost();
        if (host == null) {
            throw misconfigured("接続先ホストが読めない（宛先: " + sanitized(uri) + "）");
        }
        String lower = host.toLowerCase(Locale.ROOT);
        if (!allowedHosts.contains(lower)) {
            throw misconfigured("接続先 " + host + " は白名単にない（許可: " + allowedHosts + "）");
        }
        boolean loopback = lower.equals("127.0.0.1") || lower.equals("localhost")
                || lower.equals("::1") || lower.equals("[::1]");
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!("https".equals(scheme) || (loopback && "http".equals(scheme)))) {
            throw misconfigured("許可されない scheme（" + (scheme.isEmpty() ? "無し" : scheme)
                    + "）。https のみ、loopback に限り http も可（宛先: " + sanitized(uri) + "）");
        }
    }

    private String sanitizedBaseUrl(String baseUrl) {
        if (baseUrl == null || baseUrl.isEmpty()) return "(未設定)";
        try {
            return sanitized(URI.create(baseUrl));
        } catch (IllegalArgumentException e) {
            return "(不正な URL)";
        }
    }

    /** ログ・例外文に出してよい形。scheme://host:port だけ */
    private static String sanitized(URI uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost();
        int port = uri.getPort();
        return scheme + "://" + host + (port >= 0 ? ":" + port : "");
    }

    // ────────────────────────────────────────────────────────────
    // 解析（純粋関数。サーバ不要でテストできる形にしてある）
    // ────────────────────────────────────────────────────────────

    /**
     * 法人番号システムの XML を読む。
     *
     * <p><b>XXE 対策を全部入れる。</b>相手は国税庁だが、経路上の改竄・障害時の
     * 代理応答・将来の検証環境の差し替えで、こちらが読む XML は自分の管理下にない。
     * 外部実体を 1 つでも展開できると、サーバ上のファイルが応答に載って外へ出る。</p>
     */
    static CorporationSearchResult parseCorporationsXml(byte[] body) {
        Element root = corporationsRoot(body);
        String lastUpdateDate = childText(root, "lastUpdateDate");
        int totalCount = parseIntOrZero(childText(root, "count"));
        int divideSize = parseIntOrZero(childText(root, "divideSize"));

        List<CorporationHit> hits = new ArrayList<>();
        boolean cappedByLimit = false;
        for (Element corporation : childElements(root, "corporation")) {
            // hihyoji=1 は国税庁が「検索対象除外」と印を付けた法人。画面に出さない
            if ("1".equals(childText(corporation, "hihyoji"))) continue;
            if (hits.size() >= MAX_HITS) {
                cappedByLimit = true;
                break;
            }
            String corporateNumber = childText(corporation, "corporateNumber");
            String closeDate = childText(corporation, "closeDate");
            String kind = childText(corporation, "kind");
            hits.add(new CorporationHit(
                    corporateNumber,
                    // 「T+法人番号」は登録番号の<b>形</b>であって、登録済みという意味ではない
                    corporateNumber == null || corporateNumber.isEmpty() ? null : "T" + corporateNumber,
                    childText(corporation, "name"),
                    childText(corporation, "furigana"),
                    kind,
                    labelOrRaw(CORPORATION_KINDS, kind),
                    childText(corporation, "prefectureName"),
                    childText(corporation, "cityName"),
                    childText(corporation, "streetNumber"),
                    childText(corporation, "postCode"),
                    closeDate != null && !closeDate.isEmpty(),
                    closeDate,
                    childText(corporation, "updateDate")));
        }

        // 分割応答（divideSize>1）の続きは<b>取りに行かない</b> —— 規約の大量アクセス回避と、
        // 2,000 件を画面に並べても選べないため。取りこぼしがあることだけを伝える。
        // 注: hihyoji で 1 件でも落とすと totalCount > hits.size() が成立するので、
        //     50 件に届いていなくても truncated が立つ。これは意図した安全側の倒し方
        //     （「これで全部です」と嘘をつくより「まだあるかも」と言うほうが安い）。
        boolean truncated = cappedByLimit || totalCount > hits.size() || divideSize > 1;
        return new CorporationSearchResult(List.copyOf(hits), totalCount, truncated, lastUpdateDate);
    }

    /** 法人番号システムの XML を安全に読み、根の {@code <corporations>} を返す（外部実体・DTD は読まない） */
    private static Element corporationsRoot(byte[] body) {
        Document document;
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
            factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
            factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
            factory.setXIncludeAware(false);
            factory.setExpandEntityReferences(false);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            DocumentBuilder builder = factory.newDocumentBuilder();
            // 既定の ErrorHandler は<b>警告・エラーを標準エラーへ書く</b>（本文の断片が混ざる）。
            // なお {@code setErrorHandler(null)} は「黙らせる」ではなく「既定に戻す」意味なので
            // 効かない —— 明示的な実装を渡す。
            //
            // ⚠️ 正直な但し書き: 非検証・非名前空間の DOM 解析では XML の不備はほぼ全て
            // fatalError（= parse が投げる）になるため、この既定の出力経路は現状ほぼ到達しない。
            // テストで「外すと落ちる」ことを示せていないので、これは<b>守衛ではなく予防</b>。
            // 将来 validating や名前空間対応へ変えた途端に警告が出始めるので、その時のために置く。
            builder.setErrorHandler(new org.xml.sax.helpers.DefaultHandler() {
                @Override
                public void warning(org.xml.sax.SAXParseException e) {
                    // 警告は握り潰す（本文の断片を外へ出さない）
                }

                @Override
                public void error(org.xml.sax.SAXParseException e) throws org.xml.sax.SAXException {
                    // 回復可能なエラーでも半端な DOM は読まない（fail-closed で NTA_BAD_RESPONSE へ）
                    throw e;
                }

                @Override
                public void fatalError(org.xml.sax.SAXParseException e) throws org.xml.sax.SAXException {
                    throw e;
                }
            });
            document = builder.parse(new ByteArrayInputStream(body));
        } catch (Exception e) {
            // 解析器の例外文には本文の断片が入り得る。型名すら外へ出さない
            throw badResponse();
        }


        Element root = document.getDocumentElement();
        if (root == null || !"corporations".equals(root.getNodeName())) {
            throw badResponse();
        }
        return root;
    }

    /**
     * 登録番号しらべ（全画面・草稿 v3）用。1 応答（最大 2,000 件）を<b>全部</b>読み、変更履歴の行も
     * {@code latest} 付きで返す。分割応答の続き（divideSize&gt;1）は取りに行かない —— 規約の大量アクセス回避。
     * 足りないときは {@code truncated} で「地区で絞って」と言わせる。
     */
    static WideResult parseCorporationsWide(byte[] body) {
        Element root = corporationsRoot(body);
        int totalCount = parseIntOrZero(childText(root, "count"));
        int divideSize = parseIntOrZero(childText(root, "divideSize"));
        List<WideRow> rows = new ArrayList<>();
        for (Element corporation : childElements(root, "corporation")) {
            if ("1".equals(childText(corporation, "hihyoji"))) continue;
            if (rows.size() >= MAX_WIDE_ROWS) break;
            String corporateNumber = childText(corporation, "corporateNumber");
            String closeDate = childText(corporation, "closeDate");
            String kind = childText(corporation, "kind");
            CorporationHit hit = new CorporationHit(
                    corporateNumber,
                    corporateNumber == null || corporateNumber.isEmpty() ? null : "T" + corporateNumber,
                    childText(corporation, "name"),
                    childText(corporation, "furigana"),
                    kind,
                    labelOrRaw(CORPORATION_KINDS, kind),
                    childText(corporation, "prefectureName"),
                    childText(corporation, "cityName"),
                    childText(corporation, "streetNumber"),
                    childText(corporation, "postCode"),
                    closeDate != null && !closeDate.isEmpty(),
                    closeDate,
                    childText(corporation, "updateDate"));
            rows.add(new WideRow(hit, "1".equals(childText(corporation, "latest")), childText(corporation, "changeDate")));
        }
        boolean truncated = divideSize > 1 || (rows.size() >= MAX_WIDE_ROWS && totalCount > rows.size());
        return new WideResult(List.copyOf(rows), totalCount, truncated);
    }

    /**
     * 公表システムの JSON を読む。
     *
     * <p><b>キーは国税庁の綴りどおり {@code registratedNumber}</b>（{@code registered} ではない）。
     * 数値項目もすべて文字列で来る。</p>
     *
     * @param requested 問い合わせた番号。<b>この順序で返す</b>。応答に現れない番号は
     *                  未登録（エラーではない）として {@code registered=false} で埋める
     */
    static RegistrationLookupResult parseRegistrationsJson(JsonNode root, List<String> requested) {
        if (root == null || !root.isObject()) {
            throw badResponse();
        }
        Map<String, JsonNode> byNumber = new LinkedHashMap<>();
        JsonNode announcements = root.path("announcement");
        if (announcements.isArray()) {
            for (JsonNode announcement : announcements) {
                String number = text(announcement, "registratedNumber");
                if (number == null || number.isEmpty()) continue;
                JsonNode existing = byNumber.get(number);
                // history=0 でも念のため: latest=1 の行を優先する
                if (existing == null || "1".equals(text(announcement, "latest"))) {
                    byNumber.put(number, announcement);
                }
            }
        }

        List<RegistrationStatus> results = new ArrayList<>();
        for (String number : requested) {
            JsonNode announcement = byNumber.get(number);
            if (announcement == null) {
                results.add(new RegistrationStatus(number, false, null, null, null, null,
                        null, null, null, null, null, false));
                continue;
            }
            String process = text(announcement, "process");
            String kind = text(announcement, "kind");
            results.add(new RegistrationStatus(
                    number,
                    !UNREGISTERED_PROCESSES.contains(process),
                    text(announcement, "name"),
                    text(announcement, "address"),
                    kind,
                    labelOrRaw(REGISTRATION_KINDS, kind),
                    text(announcement, "registrationDate"),
                    text(announcement, "disposalDate"),
                    text(announcement, "expireDate"),
                    process,
                    labelOrRaw(REGISTRATION_PROCESSES, process),
                    "1".equals(text(announcement, "latest"))));
        }
        return new RegistrationLookupResult(List.copyOf(results), text(root, "lastUpdateDate"));
    }

    private JsonNode readJson(byte[] body) {
        try {
            return objectMapper.readTree(body);
        } catch (IOException e) {
            // Jackson のメッセージには本文の断片が入る。外へ出さない
            throw badResponse();
        }
    }

    // ────────────────────────────────────────────────────────────
    // キャッシュ
    // ────────────────────────────────────────────────────────────

    private record CacheEntry(Object value, long expiresAtMillis) {
    }

    /**
     * 10 分・最大100件の素朴なキャッシュ。性能のためではなく、規約の
     * 「短時間の大量アクセス禁止」を守るため（連打・画面の再オープンを吸収する）。
     * 上限を超えたら期限切れを掃き、それでも入らなければ丸ごと捨てる —— 精緻な追い出しは要らない。
     */
    @SuppressWarnings("unchecked")
    private <T> T cached(String key, Supplier<T> loader) {
        long now = System.currentTimeMillis();
        CacheEntry entry = cache.get(key);
        if (entry != null && entry.expiresAtMillis() > now) {
            return (T) entry.value();
        }
        T value = loader.get();
        if (cache.size() >= CACHE_MAX_ENTRIES) {
            cache.entrySet().removeIf(e -> e.getValue().expiresAtMillis() <= now);
            if (cache.size() >= CACHE_MAX_ENTRIES) {
                cache.clear();
            }
        }
        cache.put(key, new CacheEntry(value, now + CACHE_TTL_MILLIS));
        return value;
    }

    // ────────────────────────────────────────────────────────────
    // 小道具
    // ────────────────────────────────────────────────────────────

    /**
     * 未設定・設定不正のときの<b>唯一の応答</b>。文言は固定で、宛先ホストも白名単も
     * 混ぜない —— この 503 の本文は認証済みの利用者全員に届き、{@code /nta/status}
     * 経由でも読めるため、そこに接続先の構成を書くと社内向けの設定情報が配られてしまう。
     * <b>「何が悪いか」はサーバのログにだけ書く</b>（{@link #misconfigured}）。
     */
    private static NtaLookupException notConfigured() {
        return new NtaLookupException(HttpStatus.SERVICE_UNAVAILABLE, "NTA_NOT_CONFIGURED",
                NOT_CONFIGURED_MESSAGE, NOT_CONFIGURED_HINT);
    }

    /**
     * 設定そのものが誤っているとき。利用者へは {@link #notConfigured()} と<b>同じ固定文</b>を返し、
     * 宛先・白名単・scheme といった診断情報は WARN ログにだけ残す。
     *
     * <p>ID 未設定（＝発行待ちの通常運転）はこちらを通さない —— 申請中の1〜1.5か月、
     * 照会のたびに WARN が出ると本物の設定事故がその中に埋もれる。</p>
     */
    private static NtaLookupException misconfigured(String logDetail) {
        log.warn("国税庁 Web-API の接続先設定が使えない: {}", logDetail);
        return notConfigured();
    }

    private static NtaLookupException upstreamError() {
        return new NtaLookupException(HttpStatus.BAD_GATEWAY, "NTA_UPSTREAM_ERROR",
                "国税庁 Web-API に接続できませんでした。",
                "国税庁側の停止・保守の可能性があります。時間をおいてからお試しください。");
    }

    private static NtaLookupException badResponse() {
        return new NtaLookupException(HttpStatus.BAD_GATEWAY, "NTA_BAD_RESPONSE",
                "国税庁 Web-API の応答を読み取れませんでした。",
                "応答の形式が想定と違います。時間をおいてからお試しください。");
    }

    /** 認証が無効なローカル（AUTH_ENABLED=false）では操作者が居ない */
    private static String actorFor(String operator) {
        if (operator == null || operator.isBlank()) return "-";
        return forLog(operator);
    }

    /** null の呼び手は業務車道の名無しとして扱う。actor はログ用に消毒する */
    private static Caller callerFor(Caller caller) {
        if (caller == null) return new Caller("-", Lane.BUSINESS);
        return new Caller(actorFor(caller.actor()), caller.lane() == null ? Lane.BUSINESS : caller.lane());
    }

    /** ログ注入対策: 制御文字（改行を含む）を空白へ置換し、150文字で切る */
    private static String forLog(String value) {
        if (value == null) return "";
        String cleaned = CONTROL_CHARS.matcher(value).replaceAll(" ");
        return cleaned.length() <= MAX_NAME_LENGTH ? cleaned : cleaned.substring(0, MAX_NAME_LENGTH);
    }

    /** ヘッダの数値項目は文字列なので、読めなければ 0（推測しない） */
    private static int parseIntOrZero(String value) {
        if (value == null || value.isEmpty()) return 0;
        try {
            return Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    /** 未知のコードは生の値のまま返す（画面が空欄にならないように） */
    private static String labelOrRaw(Map<String, String> table, String code) {
        if (code == null || code.isEmpty()) return null;
        return table.getOrDefault(code, code);
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isMissingNode() || value.isNull() ? null : value.asText();
    }

    /** 直下の子要素だけを見る（子孫の同名要素を巻き込まない） */
    private static String childText(Element parent, String name) {
        List<Element> children = childElements(parent, name);
        return children.isEmpty() ? null : children.get(0).getTextContent();
    }

    private static List<Element> childElements(Element parent, String name) {
        List<Element> found = new ArrayList<>();
        NodeList children = parent.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node child = children.item(i);
            if (child.getNodeType() == Node.ELEMENT_NODE && name.equals(child.getNodeName())) {
                found.add((Element) child);
            }
        }
        return found;
    }
}
