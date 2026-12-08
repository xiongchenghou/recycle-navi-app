package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.scrapmetalrecycling.dto.CompetitorPriceDTO;
import com.scrapmetalrecycling.entity.CompetitorPrice;
import com.scrapmetalrecycling.entity.CompetitorProductMapping;
import com.scrapmetalrecycling.entity.PriceAlert;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.mapper.CompetitorPriceMapper;
import com.scrapmetalrecycling.mapper.CompetitorProductMappingMapper;
import com.scrapmetalrecycling.mapper.PriceAlertMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import lombok.RequiredArgsConstructor;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.select.Elements;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class CompetitorPriceScraperService {

    private static final Logger log = LoggerFactory.getLogger(CompetitorPriceScraperService.class);
    private static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    private static final String SHINEI_URL = "https://shineitsusho.co.jp/products/";
    private static final String OHATA_URL = "https://www.ohata.org/";
    private static final String SUNBEAM_URL = "https://ironscrap-kaitori.com/kakaku/";

    private final CompetitorPriceMapper competitorPriceMapper;
    private final ProductMapper productMapper;
    private final PriceAlertMapper alertMapper;
    private final CompetitorProductMappingMapper competitorProductMappingMapper;
    private final CompetitorDailyReportService competitorDailyReportService;
    /** 比較する／しない（V233）。オフの社は取得・画面・日報に出さない（大王 2026-12-03） */
    private final CompetitorSettingService competitorSettings;

    // ========================================================================
    // 品目名マッピング: 競合他社 → 自社品目名
    //
    // 🔴 <b>実行時にはもう誰も読まない（2026-08-29 の最終査読で退役）。</b>
    //    対照の唯一の権威は DB の {@code competitor_product_mappings}（V64 で移送・
    //    V65 でオーナーの確認結果を反映）。この定数を残してあるのは
    //    <b>V64 の移送がどこから来たかの記録</b>としてだけ。
    //
    //    退役の理由: この表には<b>サンビームの行が 1 つも無い</b>。
    //    新栄は全品 LOWER_BOUND（PRICE_FORM ゲートを通れない）、大畑は大阪府
    //    （REGION ゲートを通れない）なので、<b>実際にアラートになり得るのは
    //    サンビームだけ</b>。その唯一の相手が画面では「対応品目なし」と表示され、
    //    ズレ検知（checkMappingDrift）の対象からも外れていた。
    //
    //    ⚠️ ここを直しても本番の挙動は 1 ミリも変わらない。直す先は DB。
    // ========================================================================
    private static final Map<String, Map<String, String>> PRODUCT_MAPPING = new LinkedHashMap<>();

    static {
        // --- 新栄通商 → 自社 ---
        Map<String, String> shinei = new LinkedHashMap<>();
        shinei.put("鉄くず", "鉄くず");
        shinei.put("特号銅", "ピカ銅");
        shinei.put("1号銅", "銅A");
        shinei.put("込銅", "銅B");
        // 自社品目名は<b>主档の表記そのまま（記号は全角）</b>で書く。
        // 2026-08-05 の V32 が主档を全角化したとき、この表は半角のまま取り残され、
        // 括弧を含む 6 品目（真鍮A / 一本線 / F線 / アルミガラ / ステンレスA / ステンレスB）が
        // <b>「対応品目のバッジは出るのに自社価格が空欄」</b>になっていた。
        // いまは照合側で記号差を吸収する（下の findOurPrice）が、
        // ここを見た人が主档の表記を誤解しないよう表記も揃える。
        shinei.put("真鍮A", "真鍮A（付物無）");
        shinei.put("1本線", "一本線（銅率：80%以上）");
        shinei.put("Fケーブル", "F線（VA線）");
        shinei.put("家電線", "家電線");
        shinei.put("アルミサッシ", "アルミサッシ");
        shinei.put("アルミホイール", "アルミホイール");
        shinei.put("アルミガラ", "アルミガラ（付物無）");
        shinei.put("ステンレス", "ステンレスA（付物無）");
        shinei.put("ステンレスガラ", "ステンレスB（付物有）");
        shinei.put("工業雑品", "工業雑品A");
        shinei.put("パソコン本体", null);   // 自社の該当品目は要判断（上雑品 / プラスチック雑品）
        shinei.put("給湯器", "給湯器");
        shinei.put("クーラーパイプ", "エアコンパイプ");
        shinei.put("基盤A", null);          // 自社に基板の品目が無い
        shinei.put("基盤B", null);
        // 2026-08-08 追加: 自社に「銅ジエーター」が在るのに対照が無く、ずっと空欄だった
        shinei.put("クーラーラジエーター", "銅ジエーター");
        shinei.put("車バッテリー", "バッテリーA");
        shinei.put("モーター", "モーターA");
        PRODUCT_MAPPING.put("SHINEI", shinei);

        // --- 大畑商事 → 自社 ---
        Map<String, String> ohata = new LinkedHashMap<>();
        ohata.put("ピカ線", "ピカ銅");
        ohata.put("並銅", "銅A");
        // 「込砲金（バルブ砲金）」は「砲金」を含むので、曖昧一致だと付物無しの砲金に吸われる。
        // 込＝付物ありなので明示する（キーの長い方が勝つ規則に頼らず確実に）
        ohata.put("込砲金", "砲金（付物アリ）");
        ohata.put("込銅", "銅B");
        ohata.put("真鍮", "真鍮A（付物無）");
        ohata.put("砲金", "砲金");
        ohata.put("VA線", "F線（VA線）");
        ohata.put("家電線", "家電線");
        // キーはスクレイプ品名の原文に合わせる — 「雑電線 80%」表記は OHATA の実品名
        // 「雑電線(銅率80%)」に一度も一致せず、この 2 行だけ恒久空欄だった(査読で発見)
        ohata.put("雑電線(銅率80%)", "一本線（銅率：80%以上）");
        ohata.put("雑電線(銅率65%)", "三本線（銅率：60%以上）");
        ohata.put("アルミサッシA", "アルミサッシ");
        ohata.put("アルミホイール", "アルミホイール");
        ohata.put("アルミ缶", "アルミ缶");
        ohata.put("鉛バッテリー", "バッテリーA");
        // 2026-08-08 追加（オーナー指摘「相手にも同じ商品が在るのに空欄が多い」）:
        // 自社にも同じ品目が在るのに対照表へ入っていなかったもの
        ohata.put("空調ラジエーター", "銅ジエーター");
        ohata.put("空調銅配管", "エアコンパイプ");
        ohata.put("ガス給湯器", "給湯器");
        ohata.put("給湯器 赤釜", "赤釜");
        ohata.put("給湯器 白釜", null);     // 自社に白釜の品目が無い
        ohata.put("ハーネス", null);         // 自動車線。自社の該当品目は要判断
        ohata.put("リン青銅", null);         // 自社に該当なし
        ohata.put("タングステン", null);
        ohata.put("S基板", null);
        ohata.put("A基板", null);
        ohata.put("B基板", null);
        ohata.put("C基板", null);
        PRODUCT_MAPPING.put("OHATA", ohata);
    }

    private static final Map<String, String> COMPETITOR_NAMES = Map.of(
            "SHINEI", "新栄通商",
            "OHATA", "大畑商事",
            "SUNBEAM", "サンビーム"
    );

    /**
     * 取得元ごとの固定属性。所在地と税基はサイトの表記そのまま（2026-08-29 実測）。
     *
     * <p>3 列目（{@code priceForm}）は<b>行に下限の印が無かったときの既定</b>であって、
     * 「この店は必ずこう」という宣言ではない。以前は新栄だけ {@code LOWER_BOUND} を
     * 既定にしていたが、それだと {@link #extractShinei} が行ごとに「〜」を見ても
     * 結果が変わらず、<b>新栄は永久に PRICE_FORM ゲートを通れない</b>という
     * 思い込みがコードに固定されていた（実測 2026-08-29: 新栄 22 行すべてが
     * 「45～」形式なので、行ごとに見ても今日の結論は同じ。違うのは
     * <b>相手が確定価格へ変えた日に追随できるかどうか</b>）。</p>
     */
    private static final Map<String, String[]> SOURCE_ATTRS = Map.of(
            // code       prefecture  taxBasis      priceForm（下限の印が無い行の既定）
            "SHINEI",  new String[]{"神奈川県", "INCLUSIVE", "EXACT"},
            "SUNBEAM", new String[]{"神奈川県", "EXCLUSIVE", "EXACT"},
            "OHATA",   new String[]{"大阪府",   "INCLUSIVE", "EXACT"});

    // ========================================================================
    // 定時スクレイピング: 毎日 1 回 (Task 6)
    // ========================================================================
    /**
     * 毎日 1 回だけ取りに行く（オーナー方針 2026-08-29）。
     *
     * <p>以前は平日 9:30 と 13:00 の 2 回。13:00 の回では「今日より前の最新」を探す
     * 既存の制約が無ければ、朝に書いた<b>今日の行</b>が前回価格として書き戻され、
     * 昨日との差が永久に失われる。1 日 1 回にしてもその制約は<b>外さない</b> —
     * 「今すぐ取得」ボタンが同じ日に二度押される経路が残っているため。</p>
     *
     * <p>週末も走らせる。サンビームは週 1 回しか更新しないので、
     * 平日だけだと更新を捉える機会がさらに減る。</p>
     */
    @Scheduled(cron = "0 30 9 * * *", zone = "Asia/Tokyo")
    public void scheduledFetchDaily() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("他社価格の定時取得")) return;
        scheduledFetch();
    }

    /**
     * 日報を出してよい取得便かどうかを決める 3 社。
     *
     * <p>1 社でも 0 件なら日報を出さない。{@link #collectDailyReportGaps()} が読む
     * {@code findLatestAll()} は<b>日付の下限を持たない</b>（品目ごとの「いちばん新しい行」を
     * 返すだけ）ので、今日の取得が空振りした競合の行はそのまま<b>先週の値</b>で残り、
     * 見た目には今日の日報として出てしまう。</p>
     */
    static final List<String> REQUIRED_COMPETITORS = List.of("SHINEI", "SUNBEAM", "OHATA");

    private void scheduledFetch() {
        log.info("定時競合価格取得開始...");
        try {
            Set<String> enabled = competitorSettings.enabledCodes();
            if (enabled.isEmpty()) {
                log.info("比較する競合が 0 社のため取得・日報ともに行いません");
                return;
            }
            Map<String, List<CompetitorPriceDTO>> fetched = fetchAll();

            // 揃っているべきなのは「比較する」社だけ（オフの社は取りに行っていない）
            List<String> silent = competitorsWithoutRows(fetched, enabled);
            if (!silent.isEmpty()) {
                // 「取れなかった」を「差が無い」に化けさせない。
                // 例外を投げないのは、3 社のうち取れた分の保存は<b>済んでいて有効</b>だから
                // ——巻き戻す理由は無く、止めたいのは<b>通知だけ</b>。
                log.error("競合価格日報: 今日 1 件も取れなかった競合があるため送信しません（{}）。"
                                + "セレクタが外れた可能性がある。日報を出すと、その競合の行だけ"
                                + "先週の価格で「今日の判断」を作ることになる。",
                        silent.stream()
                                .map(c -> COMPETITOR_NAMES.getOrDefault(c, c))
                                .collect(Collectors.joining("・")));
                return;
            }

            sendDailyReport();
        } catch (Exception e) {
            log.error("定時競合価格取得失敗: {}", e.getMessage(), e);
        }
    }

    /**
     * その取得便で <b>1 件も取れなかった</b> 競合の一覧（{@link #REQUIRED_COMPETITORS} の順）。
     *
     * <p>{@code fetchXxx()} は「セレクタが外れて 0 件」でも例外を投げず空リストを返す
     * （{@link #warnIfEmpty} は {@code log.warn} するだけ）。だから
     * {@code fetchAll()} が正常に戻ったことは<b>今日のデータが揃った証明にならない</b>。
     * 揃ったかどうかは、戻ってきた中身をこうして数えるほかない。</p>
     *
     * <p>2 社ぶんだけ新しくても送らないのは、その 1 社しか扱っていない品目
     * （サンビームは実測 87 品目で、他 2 社に無いものを多く持つ）が
     * <b>先週の値のまま今日の候補に混ざる</b>ため。「一部は新しい」報は、
     * どの行が新しいのか読む側から見分けられない。</p>
     */
    static List<String> competitorsWithoutRows(Map<String, List<CompetitorPriceDTO>> fetched) {
        return competitorsWithoutRows(fetched, REQUIRED_COMPETITORS);
    }

    /** {@code required} のうち 0 件・鍵なしの社（並びは {@link #REQUIRED_COMPETITORS} の順） */
    static List<String> competitorsWithoutRows(Map<String, List<CompetitorPriceDTO>> fetched,
                                               Collection<String> required) {
        return REQUIRED_COMPETITORS.stream()
                .filter(required::contains)
                .filter(code -> fetched == null
                        || fetched.get(code) == null
                        || fetched.get(code).isEmpty())
                .toList();
    }

    /**
     * その日の「見直し候補」を集めて {@link CompetitorDailyReportService} へ渡す。
     *
     * <p><b>呼んでよいのは、3 社すべてが今日 1 件以上返したときだけ</b>
     * （{@link #competitorsWithoutRows} が空）。{@link #fetchAll()} が例外を投げずに
     * 戻ったことは条件として足りない —— セレクタが外れた社は 0 件で<b>正常終了</b>する。
     * 取得が半端なまま「異常なし／異常あり」を判定すると、取れなかった行を
     * 「差が無い」と誤読した報、あるいは先週の値を根拠にした報が出る。</p>
     */
    private void sendDailyReport() {
        List<CompetitorPriceComparison.Gap> gaps = collectDailyReportGaps();
        Map<Long, String> productNames = productMapper.selectList(null).stream()
                .collect(Collectors.toMap(Product::getId, Product::getName, (a, b) -> a));
        competitorDailyReportService.sendDailyReport(gaps, productNames, LocalDate.now());
    }

    /**
     * 今日の日報に載せてよい行だけを集める。
     *
     * <p>「載せてよい」の判定は {@link CompetitorComparabilityGate}（Task 4）が既に持っている
     * ——ここで再判定はしない。自社品目ごとに、ゲートを通った競合行を集め
     * {@link CompetitorPriceComparison#gapsOf} に渡して基準（県内最高値）との差を出し、
     * さらに ±8% を超えた行だけへ絞る（{@link CompetitorPriceComparison#exceedsThreshold}）。</p>
     *
     * <p>対照の確認状態（{@code confirmation_status}）は V65 でオーナーの裁定が入り、
     * 45 対照行が {@code CONFIRMED}・42 行が {@code NOT_APPLICABLE} になった。
     * ここに載っていない対照は {@code UNCONFIRMED} のままで、日報には出ない ——
     * 対照を確認していないのに鳴らすのは、6 ゲートのうち MAPPING を無視することになる。</p>
     *
     * <p><b>画面（{@code getLatestAll}）と同じ {@link #resolve} を通す。</b>
     * 「比較してよいか・なぜ駄目か」を 2 通り計算すると、いつか答えが割れる。</p>
     */
    List<CompetitorPriceComparison.Gap> collectDailyReportGaps() {
        LocalDate today = LocalDate.now();
        MappingIndex index = loadMappingIndex();

        Map<Long, List<CompetitorPriceComparison.ComparableRow>> rowsByProduct = new LinkedHashMap<>();
        Map<Long, BigDecimal> ourPriceByProduct = new LinkedHashMap<>();
        Set<String> enabled = competitorSettings.enabledCodes();
        for (CompetitorPrice price : competitorPriceMapper.findLatestAll()) {
            if (!enabled.contains(price.getCompetitorCode())) continue;
            ResolvedRow resolved = resolve(price, index, today);
            if (!resolved.comparable()) continue;
            // comparable() が真なら自社品目は必ず引けている（resolve の Javadoc を参照）が、
            // 単価が無い品目では割り算ができないのでここで落とす。
            if (resolved.ourPrice() == null) continue;

            ourPriceByProduct.put(resolved.ourProductId(), resolved.ourPrice());
            rowsByProduct.computeIfAbsent(resolved.ourProductId(), id -> new ArrayList<>())
                    .add(new CompetitorPriceComparison.ComparableRow(
                            price.getCompetitorCode(), price.getNormalizedPrice()));
        }

        Map<Long, CompetitorPriceComparison.ProductRows> byProduct = new LinkedHashMap<>();
        for (Map.Entry<Long, List<CompetitorPriceComparison.ComparableRow>> e : rowsByProduct.entrySet()) {
            byProduct.put(e.getKey(), new CompetitorPriceComparison.ProductRows(
                    ourPriceByProduct.get(e.getKey()), e.getValue()));
        }

        return CompetitorPriceComparison.gapsOf(byProduct).stream()
                .filter(g -> CompetitorPriceComparison.exceedsThreshold(g.diffPercent()))
                .toList();
    }

    // ========================================================================
    // 対照の解決 — 画面・日報・保存の<b>唯一の経路</b>
    // ========================================================================
    /**
     * 対照表（{@code competitor_product_mappings}）と自社品目の索引。
     *
     * <p>1 回の取得便・1 回の画面表示につき <b>1 度だけ</b>作って行ごとに使い回す。
     * 行ごとに引き直すと 40〜140 行 × 2 クエリになる。</p>
     */
    record MappingIndex(Map<String, CompetitorProductMapping> byKey, Map<Long, Product> productsById) {}

    /**
     * 競合 1 行に対する「対照は何か・比較してよいか・なぜ駄目か」の答え。
     *
     * <p><b>画面も日報も保存もこの 1 つの答えを見る。</b> 2026-08-29 の最終査読までは
     * 画面（{@code getLatestAll}）と日報（{@code collectDailyReportGaps}）が別々の材料で
     * 別々に判断していた —— 日報は DB の対照表を、画面は Java の静的定数と
     * {@code competitor_prices.mapped_product_name} 列を見ていたので、
     * <b>「画面では対応品目なし、日報ではアラート」</b>のような食い違いが原理的に起こり得た。</p>
     */
    record ResolvedRow(Product ourProduct, CompetitorComparabilityGate.Verdict verdict) {

        String ourProductName() { return ourProduct != null ? ourProduct.getName() : null; }
        Long ourProductId() { return ourProduct != null ? ourProduct.getId() : null; }
        BigDecimal ourPrice() { return ourProduct != null ? ourProduct.getUnitPrice() : null; }
        boolean comparable() { return verdict.comparable(); }
        List<String> failedGates() { return verdict.failedGates(); }
    }

    MappingIndex loadMappingIndex() {
        Map<String, CompetitorProductMapping> byKey = new LinkedHashMap<>();
        for (CompetitorProductMapping m : competitorProductMappingMapper.selectList(null)) {
            byKey.put(mappingKey(m.getCompetitorCode(), m.getCompetitorProductName()), m);
        }
        Map<Long, Product> productsById = new LinkedHashMap<>();
        for (Product p : productMapper.selectList(null)) {
            productsById.put(p.getId(), p);
        }
        return new MappingIndex(byKey, productsById);
    }

    /**
     * 競合 1 行を対照表と突き合わせ、{@link CompetitorComparabilityGate} の判定まで出す。
     *
     * <p><b>自社品目が引けない対照は「未確認」として扱う。</b> 対照表の
     * {@code our_product_id} は NULL を許す（{@code NOT_APPLICABLE} の行や、
     * 対応先を確定できなかった行）。そこを {@code confirmation_status} だけで見ると
     * <b>「CONFIRMED だが指す先が無い」行が comparable=true になり</b>、画面に
     * 「比較できます」と出るのに自社価格も差も空欄という嘘になる。
     * ゲート自体は純関数のまま触らず、<b>渡す確認状態の側</b>で吸収する。</p>
     */
    ResolvedRow resolve(CompetitorPrice price, MappingIndex index, LocalDate today) {
        CompetitorProductMapping mapping = index.byKey()
                .get(mappingKey(price.getCompetitorCode(), price.getProductName()));

        Product ours = (mapping != null && mapping.getOurProductId() != null)
                ? index.productsById().get(mapping.getOurProductId())
                : null;

        String confirmationStatus = ours != null ? mapping.getConfirmationStatus() : null;
        CompetitorComparabilityGate.Verdict verdict = CompetitorComparabilityGate.evaluate(
                price, confirmationStatus, ours != null ? ours.getUnit() : null, today);

        return new ResolvedRow(ours, verdict);
    }

    private String mappingKey(String competitorCode, String competitorProductName) {
        return competitorCode + "::" + competitorProductName;
    }

    // ========================================================================
    // 全競合他社の価格を一括取得
    // ========================================================================
    @Transactional
    public Map<String, List<CompetitorPriceDTO>> fetchAll() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("他社価格の取得")) return new LinkedHashMap<>();
        // 「比較しない」社は取りに行かない（大王 2026-12-03：オフ＝取得も止める）
        Set<String> enabled = competitorSettings.enabledCodes();
        Map<String, List<CompetitorPriceDTO>> result = new LinkedHashMap<>();
        if (enabled.contains("SHINEI")) result.put("SHINEI", fetchShinei());
        if (enabled.contains("SUNBEAM")) result.put("SUNBEAM", fetchSunbeam());
        if (enabled.contains("OHATA")) result.put("OHATA", fetchOhata());
        return result;
    }

    // ========================================================================
    // 新栄通商 スクレイピング
    // ========================================================================
    @Transactional
    public List<CompetitorPriceDTO> fetchShinei() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("他社価格の取得（新栄）")) return new ArrayList<>();
        log.info("新栄通商の価格を取得中: {}", SHINEI_URL);
        List<CompetitorPriceDTO> results = new ArrayList<>();

        try {
            Document doc = Jsoup.connect(SHINEI_URL)
                    .userAgent(USER_AGENT)
                    .timeout(15_000)
                    .get();

            MappingIndex index = loadMappingIndex();
            LocalDate declared = extractShineiUpdatedAt(doc);
            for (RawRow row : extractShinei(doc)) {
                CompetitorPriceDTO dto = savePrice("SHINEI", row.name(), row.price(), declared,
                        row.lowerBound(), index);
                if (dto != null) results.add(dto);
            }

            warnIfEmpty("新栄通商", results, "table tr.cssHINMOKU / td.cssKAKAKU_yen");
            log.info("新栄通商: {}件の価格を取得（相手自称の更新日: {}）", results.size(), declared);
            checkMappingDrift("SHINEI", results, index);

        } catch (Exception e) {
            log.error("新栄通商の価格取得失敗: {}", e.getMessage(), e);
            throw new RuntimeException("新栄通商の価格取得に失敗しました: " + e.getMessage());
        }

        return results;
    }

    // ========================================================================
    // 大畑商事 スクレイピング
    // ========================================================================
    @Transactional
    public List<CompetitorPriceDTO> fetchOhata() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("他社価格の取得（大畑）")) return new ArrayList<>();
        log.info("大畑商事の価格を取得中: {}", OHATA_URL);
        List<CompetitorPriceDTO> results = new ArrayList<>();

        try {
            Document doc = Jsoup.connect(OHATA_URL)
                    .userAgent(USER_AGENT)
                    .timeout(15_000)
                    .get();

            MappingIndex index = loadMappingIndex();
            LocalDate declared = extractOhataUpdatedAt(doc);
            for (RawRow row : extractOhata(doc)) {
                CompetitorPriceDTO dto = savePrice("OHATA", row.name(), row.price(), declared,
                        row.lowerBound(), index);
                if (dto != null) results.add(dto);
            }

            warnIfEmpty("大畑商事", results, "#item li .item_name / .up_price");
            log.info("大畑商事: {}件の価格を取得（相手自称の更新日: {}）", results.size(), declared);
            checkMappingDrift("OHATA", results, index);

        } catch (Exception e) {
            log.error("大畑商事の価格取得失敗: {}", e.getMessage(), e);
            throw new RuntimeException("大畑商事の価格取得に失敗しました: " + e.getMessage());
        }

        return results;
    }

    // ========================================================================
    // サンビーム スクレイピング
    // ========================================================================
    @Transactional
    public List<CompetitorPriceDTO> fetchSunbeam() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("他社価格の取得（サンビーム）")) return new ArrayList<>();
        log.info("サンビームの価格を取得中: {}", SUNBEAM_URL);
        List<CompetitorPriceDTO> results = new ArrayList<>();
        try {
            Document doc = Jsoup.connect(SUNBEAM_URL)
                    .userAgent(USER_AGENT)
                    .timeout(15_000)
                    .get();

            MappingIndex index = loadMappingIndex();
            LocalDate declared = extractSunbeamUpdatedAt(doc);
            for (RawRow row : extractSunbeam(doc)) {
                CompetitorPriceDTO dto = savePrice("SUNBEAM", row.name(), row.price(), declared,
                        row.lowerBound(), index);
                if (dto != null) results.add(dto);
            }

            warnIfEmpty("サンビーム", results, "dl.cat-children table tr");
            log.info("サンビーム: {}件の価格を取得（相手自称の更新日: {}）", results.size(), declared);
            checkMappingDrift("SUNBEAM", results, index);

        } catch (Exception e) {
            log.error("サンビームの価格取得失敗: {}", e.getMessage(), e);
            throw new RuntimeException("サンビームの価格取得に失敗しました: " + e.getMessage());
        }
        return results;
    }

    // ========================================================================
    // 価格保存 (Upsert) + 変動検知
    // ========================================================================
    /**
     * @param declaredUpdatedAt 相手サイトが自称する更新日（{@link #extractSunbeamUpdatedAt} 等）。
     *                          読めない/未実装の競合は {@code null} を渡す — 取得日で埋め替えると、
     *                          週1更新のサンビームの7日前の価格が今日の価格として扱われる嘘になる。
     * @param rowLowerBound     この行が「45〜」のような下限表示かどうか（{@link RawRow#lowerBound()}）。
     *                          {@code true} なら {@link #SOURCE_ATTRS} の站点既定値より優先して
     *                          {@code price_form} を {@code LOWER_BOUND} にする。
     * @param index             対照表と自社品目の索引（{@link #loadMappingIndex()}）。
     *                          <b>行ごとに引き直さない</b>ため呼び出し側から渡す。
     */
    private CompetitorPriceDTO savePrice(String competitorCode, String rawName, BigDecimal price,
                                         LocalDate declaredUpdatedAt, boolean rowLowerBound,
                                         MappingIndex index) {
        // 品名を正規化
        String productName = normalizeProductName(rawName);
        if (productName.isEmpty()) return null;

        String[] attrs = SOURCE_ATTRS.get(competitorCode);
        String prefecture = attrs != null ? attrs[0] : null;
        String taxBasis = attrs != null ? attrs[1] : null;
        // 行レベルの下限表示は站点既定の price_form を上書きする（サンビームの「〜」行など）。
        String priceForm = rowLowerBound ? "LOWER_BOUND" : (attrs != null ? attrs[2] : null);
        BigDecimal normalizedPrice = CompetitorPriceNormalizer.toTaxInclusive(price, taxBasis);

        LocalDate today = LocalDate.now();

        // 前回価格を取得。<b>今日より前</b>の最新を見る。
        //
        // ここで今日を除いていなかったために、「前回比」が毎日午後になると全部 ±0 になっていた。
        // 以前は定時取得が平日 9:30 と 13:00 の 2 回あり、13:00 の回では「最新の 1 件」＝
        // 今朝 9:30 に書いた今日の行になっていた。その価格が previous_price として書き戻され、
        // <b>昨日との差が上書きで永久に失われる</b>（オーナーが「前回比が全部 ±0」と
        // 気づく所以）。取得は 1 日 1 回になった（{@link #scheduledFetchDaily()}）が、
        // <b>この「今日より前」の制約は外さない</b> —— 「今すぐ取得」ボタンで
        // 同じ日に二度走る経路が残っており、そのとき同じことが起きるため。
        LambdaQueryWrapper<CompetitorPrice> qw = new LambdaQueryWrapper<>();
        qw.eq(CompetitorPrice::getCompetitorCode, competitorCode)
          .eq(CompetitorPrice::getProductName, productName)
          .lt(CompetitorPrice::getPriceDate, today)
          .orderByDesc(CompetitorPrice::getPriceDate)
          .last("LIMIT 1");
        CompetitorPrice existing = competitorPriceMapper.selectOne(qw);

        BigDecimal previousPrice = existing != null ? existing.getPrice() : null;

        // 今日のデータがあればupdate、なければinsert
        LambdaQueryWrapper<CompetitorPrice> todayQw = new LambdaQueryWrapper<>();
        todayQw.eq(CompetitorPrice::getCompetitorCode, competitorCode)
               .eq(CompetitorPrice::getProductName, productName)
               .eq(CompetitorPrice::getPriceDate, today);
        CompetitorPrice todayRecord = competitorPriceMapper.selectOne(todayQw);
        String staleMappedName = todayRecord != null ? todayRecord.getMappedProductName() : null;

        CompetitorPrice record = todayRecord != null ? todayRecord : CompetitorPrice.builder()
                .competitorCode(competitorCode)
                .productName(productName)
                .priceDate(today)
                .sourceUrl(sourceUrlFor(competitorCode))
                .build();
        record.setPrice(price);
        record.setPreviousPrice(previousPrice);
        record.setSourceUpdatedAt(declaredUpdatedAt);
        record.setPrefecture(prefecture);
        record.setTaxBasis(taxBasis);
        record.setPriceForm(priceForm);
        record.setNormalizedPrice(normalizedPrice);

        // 自社品目は<b>対照表（DB）だけ</b>から引く。Java の PRODUCT_MAPPING は退役済み。
        ResolvedRow resolved = resolve(record, index, today);
        String mappedName = resolved.ourProductName();
        record.setMappedProductName(mappedName);

        if (todayRecord != null) {
            competitorPriceMapper.updateById(record);
            // ⚠️ MyBatis Plus の既定は NOT_NULL 更新 —— null は SET 句に出ない。
            // 対照が外れた行（NOT_APPLICABLE 化・対照表からの削除）で、
            // 旧い自社品目名が列に残り続けるのを明示的に消す。
            if (mappedName == null && staleMappedName != null) {
                competitorPriceMapper.update(null, new LambdaUpdateWrapper<CompetitorPrice>()
                        .eq(CompetitorPrice::getId, record.getId())
                        .set(CompetitorPrice::getMappedProductName, null));
            }
        } else {
            competitorPriceMapper.insert(record);
        }

        // 価格変動を検知してアラート
        if (previousPrice != null && previousPrice.compareTo(price) != 0) {
            checkCompetitorPriceAlert(competitorCode, productName, mappedName, previousPrice, price);
        }

        return buildDTO(record, resolved);
    }

    /**
     * 競合コードから取得元URLを引く。
     *
     * <p>以前は {@code competitorCode.equals("SHINEI") ? SHINEI_URL : OHATA_URL} という
     * 二択の三項演算子だった。サンビームを足すとこれが無条件で {@code OHATA_URL} に落ち、
     * サンビームの行が「大畑商事から取得した」という嘘の出どころを持つところだった。</p>
     */
    private String sourceUrlFor(String competitorCode) {
        return switch (competitorCode) {
            case "SHINEI" -> SHINEI_URL;
            case "OHATA" -> OHATA_URL;
            case "SUNBEAM" -> SUNBEAM_URL;
            default -> null;
        };
    }

    // ========================================================================
    // 価格変動アラート
    // ========================================================================
    /**
     * 競合が<b>自分の値段を動かした</b>ことを記録する（画面 {@code price_alerts} 用）。
     *
     * <p><b>通知は送らない（spec §9 で降格）。</b> ここが鳴らすのは「相手が動いた」で、
     * 「自社が動くべきか」は {@link CompetitorDailyReportService} の日報が別に判定する
     * ——別の質問なので同じ通知に混ぜると信号が薄まる。テーブルへの記録（監査上の価値）
     * だけは続ける。</p>
     */
    void checkCompetitorPriceAlert(String competitorCode, String productName,
                                           String mappedName, BigDecimal oldPrice, BigDecimal newPrice) {
        BigDecimal change = newPrice.subtract(oldPrice);
        BigDecimal pct = change.multiply(new BigDecimal("100"))
                .divide(oldPrice, 2, RoundingMode.HALF_UP);

        String competitorName = COMPETITOR_NAMES.getOrDefault(competitorCode, competitorCode);
        String direction = change.compareTo(BigDecimal.ZERO) > 0 ? "↑" : "↓";

        // 5%以上の変動または¥20/kg以上の変動でアラート
        if (pct.abs().compareTo(new BigDecimal("5")) >= 0
                || change.abs().compareTo(new BigDecimal("20")) >= 0) {

            String alertProduct = mappedName != null ? mappedName : productName;
            LocalDate alertDate = LocalDate.now();
            PriceAlert alert = PriceAlert.builder()
                    .metalType("COMPETITOR")
                    // V24: 品目名と店名を行に残す。以前はここで捨てており（ログと通知にだけ出していた）、
                    // 画面には「COMPETITOR ¥1,750 → ¥1,260」としか出せなかった。
                    // 何の値段がどこで動いたか分からなければ、仕入値を変える判断に使えない。
                    .productName(alertProduct)
                    .sourceName(competitorName)
                    .oldPrice(oldPrice)
                    .newPrice(newPrice)
                    .changeAmount(change)
                    .changePercent(pct)
                    .alertDate(alertDate)
                    .build();
            // uk_price_alert_daily（同じ日・店・品目・値動き）の二重記録は、INSERT して
            // DuplicateKeyException を catch する形では防げない —— PostgreSQL は失敗した文で
            // トランザクションごと abort し、以後の SQL が全部 25P02 で落ちる。
            // 本番 2026-11-20: 09:30 の定時取得がアラートを記録した後、画面の「今すぐ取得」が
            // 同じアラートで abort → 新栄の次の行で 25P02 → 500「サーバーエラー」、3 社とも保存されず。
            // 金属相場（CopperPriceScraperService）と同じく、署名でロックしてから存在を確かめ、
            // 既にあれば INSERT しない。
            String signature = String.join("|",
                    alertDate.toString(),
                    "COMPETITOR",
                    competitorName,
                    alertProduct,
                    oldPrice.stripTrailingZeros().toPlainString(),
                    newPrice.stripTrailingZeros().toPlainString());
            alertMapper.lockSignature(signature);
            if (alertMapper.countMatching(alertDate, "COMPETITOR", competitorName,
                    alertProduct, oldPrice, newPrice) > 0) {
                log.debug("競合価格アラート重複のためスキップ: {} {} ¥{}→¥{}",
                        competitorName, alertProduct, oldPrice, newPrice);
                return;
            }
            alertMapper.insert(alert);

            log.warn("競合価格アラート: {}「{}」 ¥{} → ¥{} ({}{}%)",
                    competitorName, alertProduct, oldPrice, newPrice, direction, pct.abs());
        }
    }

    // ========================================================================
    // 最新の競合価格を取得（フロント表示用）
    // ========================================================================
    public List<CompetitorPriceDTO> getLatestAll() {
        Set<String> enabled = competitorSettings.enabledCodes();
        return toDTOs(competitorPriceMapper.findLatestAll().stream()
                .filter(p -> enabled.contains(p.getCompetitorCode()))
                .toList());
    }

    public List<CompetitorPriceDTO> getLatestByCompetitor(String code) {
        // 「比較しない」社は一覧（getLatestAll）と同じく返さない（大王 2026-12-03「不抓也不显示」）
        if (!competitorSettings.isEnabled(code)) return List.of();
        return toDTOs(competitorPriceMapper.findLatestByCompetitor(code));
    }

    /**
     * 画面へ返す形へ。<b>対照も判定も {@link #resolve} 1 本から取る</b>。
     *
     * <p>以前はここだけが別経路だった —— 自社品目を
     * {@code competitor_prices.mapped_product_name}（Java の静的定数が書いた列）から
     * <b>名前で</b>引き直しており、比較可能性の 6 ゲートは<b>一度も評価していなかった</b>。
     * その結果、画面の 7 項目（comparable / failedGates / normalizedPrice / prefecture /
     * taxBasis / priceForm / sourceUpdatedAt）が全部 null のまま返り、
     * 前端は全行を「C 区（比較不可）」に落とし、C 区を開くと
     * {@code failedGates.length} で例外になっていた。</p>
     */
    private List<CompetitorPriceDTO> toDTOs(List<CompetitorPrice> prices) {
        MappingIndex index = loadMappingIndex();
        LocalDate today = LocalDate.now();
        return prices.stream()
                .map(p -> buildDTO(p, resolve(p, index, today)))
                .collect(Collectors.toList());
    }

    // ========================================================================
    // ヘルパーメソッド
    // ========================================================================

    /**
     * 競合 1 行 ＋ その解決結果 → 画面の 1 行。
     *
     * <p>自社品目は<b>名前ではなく対照表の {@code our_product_id}</b> から引く。
     * 名前で引き直していた頃は、2026-08-05 に主档を全角化した V32 の直後から
     * 括弧を含む 6 品目（真鍮A / 一本線 / F線 / アルミガラ / ステンレスA / ステンレスB）が
     * <b>「対応品目のバッジは出ているのに自社価格も価格差も空欄」</b>という状態で
     * 3 日間ずっと表示されていた（{@link JapaneseNameNormalizer} を噛ませて凌いでいた）。
     * ID で持てば品目を改名しても切れないので、その一族の欠陥ごと無くなる。</p>
     *
     * <p><b>{@code ourProductId} を返すのは画面から単価を直せるようにするため。</b>
     * 引き当て規則を後端に一本化するのが目的で、前端で同じ照合をもう一度書くと
     * 「価格は出るのに更新先が見つからない」が起きる。</p>
     */
    private CompetitorPriceDTO buildDTO(CompetitorPrice p, ResolvedRow resolved) {
        String code = p.getCompetitorCode();
        BigDecimal change = p.getPreviousPrice() != null
                ? p.getPrice().subtract(p.getPreviousPrice()) : null;

        CompetitorPriceDTO dto = CompetitorPriceDTO.builder()
                .id(p.getId())
                .competitorCode(code)
                .competitorName(COMPETITOR_NAMES.getOrDefault(code, code))
                .productName(p.getProductName())
                .mappedProductName(resolved.ourProductName())
                .price(p.getPrice())
                .previousPrice(p.getPreviousPrice())
                .priceChange(change)
                .priceDate(p.getPriceDate())
                .prefecture(p.getPrefecture())
                .taxBasis(p.getTaxBasis())
                .priceForm(p.getPriceForm())
                .sourceUpdatedAt(p.getSourceUpdatedAt())
                .normalizedPrice(p.getNormalizedPrice())
                .comparable(resolved.comparable())
                .failedGates(resolved.failedGates())
                .build();

        if (resolved.ourPrice() != null) {
            dto.setOurPrice(resolved.ourPrice());
            dto.setOurProductId(resolved.ourProductId());
            dto.setPriceDiff(p.getPrice().subtract(resolved.ourPrice()));
        }
        return dto;
    }

    /**
     * 取得した 1 行。{@code lowerBound} は「45〜」のような下限表示かどうか。
     *
     * <p>站点单位では表せない — サンビームは全体として確定値だが
     * 「家電雑品（下雑品） ¥5.0〜/kg」の 1 行だけ下限。行ごとに持つ。</p>
     */
    record RawRow(String name, BigDecimal price, boolean lowerBound) {}

    /**
     * 新栄通商: 1 品目 = 1 テーブル。品名と価格が別の行にある。
     * <pre>
     * &lt;tr class="cssHINMOKU"&gt;&lt;td colspan="2"&gt;&lt;strong&gt;ステンレス&lt;/strong&gt;&lt;/td&gt;&lt;/tr&gt;
     * &lt;tr class="cssKAKAKU"&gt;&lt;td class="cssKAKAKU_yen"&gt;200～&lt;/td&gt;
     *                       &lt;td class="cssKAKAKU_label"&gt;円/kg(税込)&lt;/td&gt;&lt;/tr&gt;
     * </pre>
     * <p>旧実装は「1 行の中に品名と価格が並んでいる」前提で {@code cells.first()} と
     * {@code cells.last()} を見ていた。品名行は td が 1 つなので飛ばされ、価格行は
     * first が「200～」last が「円/kg(税込)」— 価格として読めず、<b>全表で 0 件</b>。
     * そこから本文正規表現の拾い直しに落ち、欠片が量産されていた。</p>
     */
    List<RawRow> extractShinei(Document doc) {
        List<RawRow> rows = new ArrayList<>();
        for (Element table : doc.select("table")) {
            Element name = table.selectFirst("tr.cssHINMOKU");
            Element yen = table.selectFirst("td.cssKAKAKU_yen");
            if (name == null || yen == null) continue;
            BigDecimal price = extractPrice(yen.text());
            // 「45〜」の下限表示かどうかは<b>行ごとに実測する</b>。
            // 以前はここに true を直書きしていた —— 2026-08-29 時点で新栄は確かに全品
            // 下限表示だが、それは<b>相手のサイトの今日の都合</b>であって不変の事実ではない。
            // 直書きだと、相手が確定価格に変えても永久に PRICE_FORM ゲートで落ち続け、
            // 「新栄は構造的にアラートにならない」が<b>コードの側の思い込み</b>として固定される。
            // 判定規則はサンビーム（extractSunbeam）と同じにする。
            if (price != null) rows.add(new RawRow(name.text(), price, isLowerBound(yen.text())));
        }
        return rows;
    }

    /**
     * 「45～」「¥5.0〜/kg」のような下限表示か。
     *
     * <p>波ダッシュ U+301C「〜」と全角チルダ U+FF5E「～」、半角 U+007E「~」を全部見る ——
     * 見た目がほぼ同じで、サイトごと（同じサイトでもページごと）に違う文字が使われる。
     * 実測 2026-08-29: 新栄は 22 行すべて U+FF5E、サンビームの「¥5.0〜/kg」は U+301C。
     * 1 つしか見ていないと、<b>下限表示を確定価格として比較する</b>方向に外れる。</p>
     */
    private boolean isLowerBound(String priceText) {
        if (priceText == null) return false;
        return priceText.indexOf('〜') >= 0       // U+301C 波ダッシュ
                || priceText.indexOf('～') >= 0   // U+FF5E 全角チルダ
                || priceText.indexOf('~') >= 0;   // U+007E 半角チルダ
    }

    /**
     * 大畑商事: 「新着買取」カルーセルの 1 枚 = 1 品目。
     * <pre>
     * &lt;li&gt;&lt;a&gt;&lt;div class="item_name"&gt;ピカ線(特一号銅線・ピカ銅・1号銅)&lt;/div&gt;
     *          &lt;div class="up_price"&gt;2,200&lt;small&gt;円/kg(税込)&lt;/small&gt;&lt;/div&gt;&lt;/a&gt;&lt;/li&gt;
     * </pre>
     * <p><b>li が品目の境界</b>。これを見ずに本文へ正規表現をかけると、前の品目の
     * 「円/kg(税込)」と次の品目名がつながって {@code kg(税込) 家電線} になる。</p>
     */
    List<RawRow> extractOhata(Document doc) {
        List<RawRow> rows = new ArrayList<>();
        for (Element card : doc.select("#item li")) {
            Element name = card.selectFirst(".item_name");
            Element yen = card.selectFirst(".up_price");
            if (name == null || yen == null) continue;
            BigDecimal price = extractPrice(yen.text());
            // 大畑は確定値（下限表示なし）
            if (price != null) rows.add(new RawRow(name.text(), price, false));
        }
        return rows;
    }

    /**
     * サンビーム（相模原）: 品目は {@code dl.cat-children} の表の中。
     * <pre>
     * &lt;div class="cat-price"&gt;31.0円〜41.0円&lt;small&gt;（税抜）&lt;/small&gt;&lt;/div&gt;  ← 分類の範囲。品目ではない
     * &lt;dl class="cat-children"&gt;&lt;dd&gt;&lt;table&gt;
     *   &lt;tr&gt;&lt;th&gt;&lt;a&gt;ガス切り材&lt;/a&gt;&lt;/th&gt;&lt;td&gt;&amp;yen;33.0/kg&lt;/td&gt;&lt;/tr&gt;
     * </pre>
     * <p><b>{@code .cat-price} を拾ってはいけない</b> — あれは分類全体の範囲で、
     * 「鉄類 ¥31〜41」を 1 品目として保存すると存在しない品目が生まれる。</p>
     *
     * <p>価格欄が数字でない行がある: {@code 【要相談】}（コンプレッサー・ダイナモ・自動車触媒）と
     * {@code 【預かり検収】}（半田・銀ろう・触媒・キャプタイヤ被覆付き）。
     * <b>0 円として保存すると「自社より安い」という嘘の価格差になる</b>ので行ごと落とす。</p>
     *
     * <p>実測 2026-08-29 で 87 品目。新栄 22・大畑 18 に対し圧倒的に多く、
     * 雑線A/B/C・アルミガラ（付き物アリ）・バルブ砲金・ブレーカー など
     * 他 2 社に無い品目をここが埋める。</p>
     */
    List<RawRow> extractSunbeam(Document doc) {
        List<RawRow> rows = new ArrayList<>();
        for (Element tr : doc.select("dl.cat-children table tr")) {
            Element name = tr.selectFirst("th");
            Element yen = tr.selectFirst("td");
            if (name == null || yen == null) continue;

            BigDecimal price = extractPrice(yen.text());
            if (price == null) continue;   // 【要相談】【預かり検収】はここで落ちる

            // このサイトは基本が確定値だが「家電雑品（下雑品） ¥5.0〜/kg」だけ下限表示。
            // 行ごとに見ないと、下限を確定価格として比較することになる。
            rows.add(new RawRow(name.text(), price, isLowerBound(yen.text())));
        }
        return rows;
    }

    /**
     * サンビームが自称する更新日（「2026年08月22日 更新」）。
     *
     * <p>この会社の価格表は<b>毎日は更新されない</b>（2026-08-29 時点で 8/22 付）。
     * 取得日で記帳すると 7 日前の価格が今日の価格になる。読めなければ null を返し、
     * ゲート 4 が「不明＝アラート対象外」として扱う。</p>
     */
    LocalDate extractSunbeamUpdatedAt(Document doc) {
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("(\\d{4})年\\s*(\\d{1,2})月\\s*(\\d{1,2})日\\s*更新")
                .matcher(doc.text());
        if (!m.find()) return null;
        return LocalDate.of(
                Integer.parseInt(m.group(1)),
                Integer.parseInt(m.group(2)),
                Integer.parseInt(m.group(3)));
    }

    /**
     * 新栄通商が自称する更新日（「最終更新日：2026/8/29」）。
     * 理由はサンビームと同じ — 読めなければ null。取得日で埋め替えない。
     */
    LocalDate extractShineiUpdatedAt(Document doc) {
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("最終更新日[：:]\\s*(\\d{4})/(\\d{1,2})/(\\d{1,2})")
                .matcher(doc.text());
        if (!m.find()) return null;
        return LocalDate.of(Integer.parseInt(m.group(1)),
                Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)));
    }

    /**
     * 大畑商事が自称する更新日（「新着買取 (税込み価格) (2026年08月29日 午前8時)」）。
     * 時刻は使わない（日で足りる）。
     *
     * <p><b>錨を 2 つ掛ける。</b> 以前は本文全体（{@code doc.text()}）に対して
     * 錨の無い日付正規表現を掛けており、<b>「最初に見つかった日付らしい文字列」</b>を
     * 更新日として記帳していた。2026-08-29 に実ページを取得して数えたところ、
     * このページには日付が<b>15 箇所</b>あり、価格表の更新日以外に</p>
     * <ul>
     *   <li>相場建値の時刻（{@code 2026年8月25日(火) 09:24 現在}）— 4 日ずれる</li>
     *   <li>お知らせ（{@code 2024年12月01日より、中古車の売買を始めました}）— 2 年近くずれる</li>
     *   <li>沿革（{@code 2019年3月22日 新たにユンボを導入いたしました}）</li>
     * </ul>
     * <p>が並んでいる。今たまたま正しく読めているのは、価格表の見出しが
     * <b>文書順で最初に来ているから</b>にすぎない。相手がブロックを並べ替えれば、
     * 2024 年の日付を「相手の自称更新日」として静かに記帳する。</p>
     *
     * <p>錨は ①<b>価格を読むのと同じ {@code #item} 節に限る</b>（更新日と価格が
     * 同じブロックから来ることを構造で保証する）②<b>「午前 / 午後」を要求する</b>
     * （価格表の見出しだけが時刻を持つ。お知らせや沿革の日付は持たない）。
     * 姉妹メソッド（{@code 最終更新日：} / {@code …日 更新}）と同じ考え方。</p>
     *
     * <p>読めなければ {@code null}。取得日で埋め替えない —— ゲート 4（FRESHNESS）が
     * 「不明＝アラート対象外」として扱う、安全側の倒れ方になる。</p>
     */
    LocalDate extractOhataUpdatedAt(Document doc) {
        Element priceSection = doc.selectFirst("#item");
        String scope = priceSection != null ? priceSection.text() : doc.text();

        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("(\\d{4})年\\s*(\\d{1,2})月\\s*(\\d{1,2})日[\\s　]*午[前後]")
                .matcher(scope);
        if (!m.find()) return null;
        return LocalDate.of(Integer.parseInt(m.group(1)),
                Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)));
    }

    /**
     * <b>1 件も取れなかったら黙って諦めず、鳴らす。</b>
     *
     * <p>以前はセレクタが外れると本文全体に「品名 + 数字 + 円」の正規表現をかけて
     * 拾い直していた。本文には品目の区切りが無いので、正規表現は品目の境界を跨いで
     * 前へ貪り、次のような欠片を大量に保存していた:</p>
     * <ul>
     *   <li>{@code kg(税込) 家電線} — 前の品目の単位表記 ＋ 次の品目名</li>
     *   <li>{@code )}・{@code 号銅)} — 品名が閉じ括弧で終わると、そこだけ残る</li>
     *   <li>{@code 〒583-0847 大阪府羽曳野市…} — フッタの住所の後ろに数字があると品名扱い</li>
     * </ul>
     * <p>実測（本番相当 283 行）で、この経路が作った品名は 39 種すべてが欠片だった。
     * さらに悪いのは、別々の品目が同じ欠片キーに潰れること。1 日 2 回の取得のたびに
     * 違う品目の価格が同じ行を上書きし、<b>上下逆の変動アラートが対で量産される</b>
     * （欠片「{@code )}」は 7/23 に ¥2,700、7/31 に ¥1,260 — 別品目同士の差）。</p>
     *
     * <p>取れないなら 0 件でよい。<b>失敗を成功に化けさせるくらいなら鳴らす。</b>
     * サイト改装でセレクタが外れたことに、雑音ではなくログで気づけるようにする。</p>
     *
     * <p><b>ここは例外を投げない。</b>「今すぐ取得」ボタン（{@code POST /competitor-prices/fetch}
     * および 1 社ぶんの端点）は、1 社が空振りしても<b>残り 2 社の結果を画面に出せるほうがよい</b>
     * ——空振りは相手サイトの改装で起き、こちらの操作では直せないので、
     * 500 を返して全部を捨てても人ができることは増えない。</p>
     *
     * <p>代わりに、<b>0 件を失敗として扱うのは定時便の側</b>
     * （{@link #competitorsWithoutRows}）。日報だけが「今日のデータが揃っている」ことを
     * 必要とするので、判定もそこに置く。</p>
     */
    private void warnIfEmpty(String siteName, List<CompetitorPriceDTO> results, String selector) {
        if (!results.isEmpty()) return;
        log.warn("{}: 価格を1件も取得できませんでした。サイト改装でセレクタ（{}）が外れた可能性があります。"
                + "本文からの正規表現による拾い直しは、品名が欠片になり誤アラートを量産するため行いません。",
                siteName, selector);
    }

    /**
     * 対照表と実際に取れた品名のズレを検知して鳴らす（{@link CompetitorMappingDrift}）。
     *
     * <p>実際の判定は {@link #detectMappingDrift} に委ねる（DTO 抜きで単体テストできるよう
     * 分離してある）。ここは「その競合の対照表を引いて渡し、鳴ったら log.warn する」だけ。</p>
     */
    private void checkMappingDrift(String competitorCode, List<CompetitorPriceDTO> results,
                                   MappingIndex index) {
        List<String> scrapedNames = results.stream().map(CompetitorPriceDTO::getProductName).toList();
        CompetitorMappingDrift.Drift drift = driftFor(competitorCode, scrapedNames, index);
        if (drift.hasDrift()) {
            String competitorName = COMPETITOR_NAMES.getOrDefault(competitorCode, competitorCode);
            log.warn("{}: 対照表のズレを検知 — 取れたのに対照表に無い: {} / 対照表にあるのに今日は取れなかった: {}",
                    competitorName, drift.scrapedButUnmapped(), drift.mappedButNotScraped());
        }
    }

    /**
     * 1 社分の対照表（DB）と今日の品名からズレを求める。
     *
     * <p><b>3 社すべてが対象。</b> 以前は Java の静的定数 {@code PRODUCT_MAPPING} を引いており、
     * サンビームの行が 1 つも無いので {@code mapping.isEmpty()} で黙って戻っていた ——
     * 品目数が最多（実測 75〜87 品目）で、かつ<b>唯一アラートになり得る相手</b>の改名を
     * 一度も見張っていなかった。対照表を DB から引けば、その穴は構造的に無くなる。</p>
     */
    CompetitorMappingDrift.Drift driftFor(String competitorCode, List<String> scrapedNames,
                                          MappingIndex index) {
        Map<String, String> mapping = mappingTableFor(competitorCode, index);
        if (mapping.isEmpty()) return new CompetitorMappingDrift.Drift(List.of(), List.of());
        return detectMappingDrift(mapping, scrapedNames);
    }

    /**
     * 対照表 1 社分を「相手の品名 → 自社品目名（対応なしは null）」の形へ。
     *
     * <p>{@code null} は旧 {@code PRODUCT_MAPPING} の {@code null} 値と同じ意味 ——
     * 「対応する自社品目が無いと分かっている」。対照表では {@code our_product_id IS NULL}
     * （{@code NOT_APPLICABLE} で対応先を確定できなかった行や、基板類のように
     * そもそも自社に品目が無い行）がそれに当たる。</p>
     */
    Map<String, String> mappingTableFor(String competitorCode, MappingIndex index) {
        Map<String, String> table = new LinkedHashMap<>();
        for (CompetitorProductMapping row : index.byKey().values()) {
            if (!competitorCode.equals(row.getCompetitorCode())) continue;
            Product ours = row.getOurProductId() == null
                    ? null : index.productsById().get(row.getOurProductId());
            table.put(row.getCompetitorProductName(), ours != null ? ours.getName() : null);
        }
        return table;
    }

    /**
     * 対照表 1 社分と、今日実際に取れた品名の一覧から {@link CompetitorMappingDrift} を求める。
     *
     * <p>{@code compare} 自体は文字列の完全一致で比べる。対照表のキーは短い見出し
     * （「アルミガラ」）だが、実際に取れる品名は「アルミガラ（鍋・脚立等）」のように
     * 装飾が付くことが多い。{@link #resolveToKnownKey} の「含む・含まれる」規則で
     * 寄せてから比べないと、<b>毎日正しく対応が取れている品目まで「ズレ」として鳴る</b>
     * ——「毎日『異常なし』を鳴らさない」という compare 自身の設計意図に反する。</p>
     *
     * <p><b>解決（{@link #resolveToKnownKey}）は値が {@code null} のキーも含めた
     * 全キーに対して行う。</b> ここを非 null のキーだけに絞ると、相手が今日も出している
     * のに自社に該当品目が無いと明示済みの品目（例:「パソコン本体」）が
     * 一致するキーを持てず、<b>毎回「対照表に無い」と誤検知して鳴り続ける</b> ——
     * 「含む・含まれる」規則を足した目的そのものに反する（レビューで発見・修正）。
     * 値が {@code null} のキーへ解決されたものだけを、{@code scrapedButUnmapped} 側へ
     * 渡す直前に除外する。「対応が無いと分かっているものが相手の都合で消えても実害は無い」
     * という理由は {@code mappedButNotScraped} 側では従来どおり trackedKeys（非 null の
     * キーだけ）を比較対象にすることで担保する。</p>
     *
     * <p>連続日数のしきい値（spec §6.2「3日連続」）はここでは扱わない。
     * 単発の {@code log.warn} に留め、しきい値判定と画面表示は後続タスクに委ねる
     * （{@code competitor_prices} を日ごとに引き直せば新しい表は要らない）。</p>
     */
    CompetitorMappingDrift.Drift detectMappingDrift(Map<String, String> mapping, List<String> scrapedNames) {
        Set<String> trackedKeys = mapping.entrySet().stream()
                .filter(e -> e.getValue() != null)
                .map(Map.Entry::getKey)
                .collect(Collectors.toSet());
        if (trackedKeys.isEmpty()) return new CompetitorMappingDrift.Drift(List.of(), List.of());

        List<String> resolved = scrapedNames.stream()
                .map(name -> resolveToKnownKey(name, mapping.keySet()))
                // 値が null（対応なし明示）のキーへ解決されたものは、鳴らしても雑音にしかならない
                .filter(key -> !(mapping.containsKey(key) && mapping.get(key) == null))
                .toList();

        return CompetitorMappingDrift.compare(resolved, trackedKeys);
    }

    /**
     * 「完全一致 → 最も長く一致した見出し」規則で、取れた品名を対照表のキー表記へ寄せる。
     * 一致するキーが無ければそのまま返す
     * （{@link CompetitorMappingDrift#compare} 側で「対照表に無い」として拾われる）。
     *
     * <p>「最も長く」を採るのは、先に見つかったものを返していたとき
     * 「ステンレスガラ（鍋）」が見出し「ステンレス」に先に当たり、付物有なのに
     * ステンレスA（付物無）側として扱われていたため（実測 150円/kg の行が
     * 200円/kg の品目に付いていた）。</p>
     *
     * <p>⚠️ <b>この曖昧一致はズレ検知の中だけの規則</b>。「その行の自社品目は何か」は
     * 対照表（{@code competitor_product_mappings}）の<b>完全一致</b>だけで決める
     * （{@link #resolve}）—— 曖昧一致で自社品目を決めると、人が確認していない対応が
     * 勝手に生まれる。</p>
     */
    private String resolveToKnownKey(String scrapedName, Set<String> keys) {
        if (keys.contains(scrapedName)) return scrapedName;
        String bestKey = null;
        for (String key : keys) {
            if (!scrapedName.contains(key) && !key.contains(scrapedName)) continue;
            if (bestKey == null || key.length() > bestKey.length()) bestKey = key;
        }
        return bestKey != null ? bestKey : scrapedName;
    }

    /**
     * 価格文字列から数値を抽出 (例: "1,850円～/kg" → 1850、"&yen;33.0/kg" → 33.0)。
     *
     * <p><b>小数部まで読む。</b> 以前は {@code ([\d,，]+)} で整数部だけを掴んでおり、
     * 小数点で止まっていた。新栄・大畑は円単位なので実害が出ていなかったが、
     * <b>サンビームは {@code ¥33.0/kg} のように小数を出す</b>（今は末尾が全部 {@code .0} でも、
     * そうであり続ける保証は無い）。さらに悪いのは {@code ¥0.5} の形で、
     * 旧実装は「0」を掴んで範囲外で捨て、次の一致「5」を価格として採る ——
     * <b>0.5 円の品目を 5 円として記帳する</b>。10 倍の嘘が静かに入る。</p>
     *
     * <p>範囲（1〜99,999 円/kg）はそのまま。¥1 未満は捨てる ——
     * 捨てれば行が消えるだけだが、誤読すれば嘘の価格差が出る。</p>
     */
    private BigDecimal extractPrice(String text) {
        if (text == null || text.isEmpty()) return null;

        // 数字・桁区切り・小数点を 1 かたまりとして抽出（全角の「，」「．」も受ける）
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("([\\d,，]+(?:[.．]\\d+)?)")
                .matcher(text.replaceAll("\\s", ""));

        BigDecimal lastValidPrice = null;
        while (m.find()) {
            String numStr = m.group(1).replaceAll("[,，]", "").replace('．', '.');
            try {
                BigDecimal val = new BigDecimal(numStr);
                // 円/kgの範囲: 1～99999
                if (val.compareTo(BigDecimal.ONE) >= 0 && val.compareTo(new BigDecimal("99999")) <= 0) {
                    lastValidPrice = val;
                    break; // 最初に見つかった有効価格を使う
                }
            } catch (NumberFormatException ignored) {}
        }

        return lastValidPrice;
    }

    /**
     * 品名を正規化（余分な空白・記号を除去）。
     *
     * <p>本文抽出の正規表現が括弧と空白を品名の一部として拾うため、そのままだと
     * 「{@code )}」「{@code 号銅)}」「{@code kg(税込) 家電線}」のような欠片が品名として
     * 保存され、建値変動アラートにそのまま並んでいた。さらに悪いのは、複数の別品目が
     * 同じ欠片（例「{@code )}」）に潰れることで、1 日 2 回の取得のたびに違う品目の価格が
     * 同じキーへ書き込まれ、<b>上下逆の変動アラートが対で量産される</b>点。
     * 実測: 「{@code )}」は 7/23 に ¥2,700、7/31 に ¥1,260 — 別品目が同居していた。</p>
     *
     * <p>ここで落とすのは「読めない欠片」だけ。正しい品名は一切削らない。</p>
     */
    private String normalizeProductName(String name) {
        if (name == null) return "";
        String s = name.replaceAll("[\\s　]+", " ")
                       .replaceAll("^[・●▶▪■□◆◇★☆]+", "")
                       .trim();

        // 単位の書き出しが頭に混ざる（「kg(税込) 家電線」「円/kg 銅」）。品名はその後ろ。
        // 「円/kg 銅」のように単位が 2 段重なるので、変化しなくなるまで剥がす
        for (int i = 0; i < 4; i++) {
            String before = s;
            s = s.replaceAll("^(?:[0-9]+\\s*)?(?:円|kg|Kg|KG|㎏)\\s*[（(][^）)]*[）)]\\s*", "")
                 .replaceAll("^(?:[0-9]+\\s*)?(?:円|kg|Kg|KG|㎏)\\s*[/／]?\\s*", "")
                 .trim();
            if (s.equals(before)) break;
        }

        // 対応の取れていない括弧を落とす（「号銅)」「(1号銅」）
        if (!s.contains("(") && !s.contains("（")) s = s.replaceAll("[)）]", "");
        if (!s.contains(")") && !s.contains("）")) s = s.replaceAll("[(（]", "");
        s = s.replaceAll("^[\\s・:：/／-]+", "").replaceAll("[\\s・:：/／-]+$", "").trim();

        return isReadableProductName(s) ? s : "";
    }

    /**
     * 品名として保存してよいか。
     * 日本語（漢字・かな）か英字を 1 文字も含まないものは、記号の欠片なので捨てる。
     */
    private boolean isReadableProductName(String s) {
        if (s == null || s.isEmpty() || s.length() > 40) return false;
        return s.codePoints().anyMatch(cp ->
                Character.UnicodeScript.of(cp) == Character.UnicodeScript.HAN
                        || Character.UnicodeScript.of(cp) == Character.UnicodeScript.HIRAGANA
                        || Character.UnicodeScript.of(cp) == Character.UnicodeScript.KATAKANA
                        || Character.isLetter(cp));
    }

}
