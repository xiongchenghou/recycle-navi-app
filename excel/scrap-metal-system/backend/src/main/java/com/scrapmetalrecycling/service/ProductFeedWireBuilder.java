package com.scrapmetalrecycling.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Map;

/**
 * 订单系统 → 官网「product feed」の生バイトを組み立てる唯一の場所。
 *
 * <h2>なぜこのクラスに危険が全部集まっているのか</h2>
 * <p>官网側の受信パーサ（{@code order-feed-schema.ts}、Task 5 で先に確定済み）は
 * <b>厳格</b>にしか読まない: {@code z.boolean()} は文字列を型として拒否し、
 * {@code z.enum(["kg","t","item"])} は 3 値以外を拒否し、{@code price} は整数のみ、
 * {@code updatedAt} は明示的オフセット付き文字列だけを受け付ける——名指しされた
 * エラーコードで、部分受理はしない。こちら側の DB は逆に緩い（{@code products.unit} は
 * 検証ゼロの VARCHAR(10)、{@code unit_price} は 2 桁小数、{@code category} は NULL・空文字列・
 * 空白のみの文字列も可、{@code is_active} は NULL 可、{@code updated_at} はタイムゾーン無し）。緩い側から厳格な側へ渡す変換をこの 1 クラスに
 * 集約し、ここで型と丸めを決め切らないと、意味が黙って逆転する
 * （文字列 "false" が真偽値 true と読まれる、49 円が 50.47 円のまま届く、等）。</p>
 *
 * <h2>なぜ ObjectMapper で書かないのか</h2>
 * <p>{@link com.scrapmetalrecycling.util.CatalogWireBuilder} と同じ理由。送るバイトは
 * そのまま HMAC 署名の対象になる（次段 {@code ProductFeedSender} → {@code CatalogSigner.sign}）。
 * Jackson は「同じ値なら同じバイト」を約束しない（アノテーションや設定で出力が変わり得る）ので、
 * 手で組む。同じ入力を 2 回渡せば 1 バイトも違わず同じ結果になることをテストで固定している。</p>
 *
 * <h2>Pure</h2>
 * <p>Spring 依存もDB接続も時計読み取りも無い。呼び出し側（次段の {@code ProductFeedSender}）が
 * クエリ結果を {@link ProductRow} に詰め、時計から取った {@code generatedAtEpochSeconds} を渡す。</p>
 */
public final class ProductFeedWireBuilder {

    /**
     * 単位マッピング表（穷尽・固定）。
     *
     * <p>{@code products.unit} は VARCHAR(10) で、REST 作成/更新経路
     * （{@code ProductController} 経由の {@code ProductCreateRequest.unit}）に検証が
     * 一切無い——画面のドロップダウンは kg / 個 / 台 / 本 の 4 択だが、API を直接叩けば
     * 10 文字以内の任意の文字列がそのまま列に入り得る。官网側の CHECK は
     * kg / t / item の 3 値だけを許し、このうち t と item はこちら側の画面の選択肢に
     * 存在しないので絶対に出てこない。</p>
     *
     * <p>マップに無い値が来ても<b>デフォルトを当てない</b>。単位を推測することは、
     * 公開買取価格を最大 1000 倍間違える可能性がある事故（kg のつもりが t、
     * または逆）なので、黙って通すより {@link UnknownUnitException} で組み立てそのものを
     * 止める方が安全——静かに間違った値を送るより、送れないと分かる方がまし。</p>
     */
    private static final Map<String, String> UNIT_MAP = Map.of(
            "kg", "kg",
            "本", "item",
            "個", "item",
            "台", "item"
    );

    /** {@code products.updated_at} はタイムゾーン無し TIMESTAMP だが、業務上は常に JST */
    private static final ZoneOffset JST = ZoneOffset.ofHours(9);

    /** ISO-8601・秒精度・明示オフセット固定（例: 2026-08-22T10:00:00+09:00）。秒未満は切り捨てる */
    private static final DateTimeFormatter UPDATED_AT_FORMAT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssxxx");

    private ProductFeedWireBuilder() {
    }

    /**
     * product feed の生バイトを組み立てる。
     *
     * <p>{@code rows} は渡された順のまま出力する（並べ替えない・フィルタしない）。
     * 同じ引数を 2 回渡せば、必ず 1 バイトも違わない同じ結果になる
     * ——後段の HMAC 署名がこの前提に乗っている。</p>
     *
     * @throws UnknownUnitException     いずれかの行の {@code unit} がマップに無い値のとき
     * @throws IllegalArgumentException いずれかの行の {@code unitPrice} が負のとき
     */
    public static byte[] build(List<ProductRow> rows, String eventId, long generatedAtEpochSeconds) {
        StringBuilder sb = new StringBuilder(256 + rows.size() * 160);
        sb.append('{');
        str(sb, "eventId", eventId, true);
        num(sb, "generatedAt", generatedAtEpochSeconds, false);
        sb.append(",\"items\":[");
        for (int i = 0; i < rows.size(); i++) {
            if (i > 0) {
                sb.append(',');
            }
            appendItem(sb, rows.get(i));
        }
        sb.append("]}");
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    /**
     * 官网公开制御を含む新しい完全快照。旧 overload は上で独立して残し、既存 bytes を変えない。
     */
    public static byte[] build(List<ProductRow> rows, List<PublicItemControl> publicItems,
                               String eventId, long generatedAtEpochSeconds) {
        Map<String, PublicItemControl> byId = new java.util.LinkedHashMap<>();
        for (PublicItemControl item : publicItems) {
            if (item == null || item.publicItemId() == null || byId.put(item.publicItemId(), item) != null) {
                throw new IllegalArgumentException("publicItems に NULL または重複があります");
            }
        }
        if (byId.size() != 18 || !byId.keySet().equals(PriceCenterCatalog.publicItemIds())) {
            throw new IllegalArgumentException("publicItems は固定 18 項を過不足なく含む必要があります");
        }

        StringBuilder sb = new StringBuilder(1024 + rows.size() * 160);
        sb.append('{');
        str(sb, "eventId", eventId, true);
        num(sb, "generatedAt", generatedAtEpochSeconds, false);
        sb.append(",\"items\":[");
        for (int i = 0; i < rows.size(); i++) {
            if (i > 0) sb.append(',');
            appendItem(sb, rows.get(i));
        }
        sb.append("],\"publicItems\":[");
        for (int i = 0; i < PriceCenterCatalog.items().size(); i++) {
            if (i > 0) sb.append(',');
            PublicItemControl control = byId.get(PriceCenterCatalog.items().get(i).publicItemId());
            sb.append('{');
            str(sb, "publicItemId", control.publicItemId(), true);
            raw(sb, "active", control.active() ? "true" : "false", false);
            sb.append('}');
        }
        sb.append("]}");
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    /**
     * 商品级公开控制的完整快照。它和旧的固定 18 项 overload 不能同名：Java
     * 泛型在运行时会擦除，两个 {@code List<...>} 参数会变成同一个签名。
     *
     * <p>只输出当前公开候选。官网把这当作完整快照：上一次出现、本次未出现的
     * 商品会安全下架。因此内部 {@code website_public_active=false} 不会改变
     * {@code products.is_active}，也不会要求维护第二份“18 项映射表”。</p>
     */
    public static byte[] buildProductPublicSnapshot(List<ProductRow> rows,
                                                    List<PublicProductControl> publicProducts,
                                                    String eventId, long generatedAtEpochSeconds) {
        Map<String, ProductRow> rowsByCode = new java.util.LinkedHashMap<>();
        for (ProductRow row : rows) {
            if (row == null || row.canonicalCode() == null || row.canonicalCode().isBlank()
                    || rowsByCode.put(row.canonicalCode(), row) != null) {
                throw new IllegalArgumentException("items に NULL または重複 canonicalCode があります");
            }
        }
        Map<String, PublicProductControl> controlsByCode = new java.util.LinkedHashMap<>();
        for (PublicProductControl control : publicProducts) {
            if (control == null || control.sourceProductId() == null || control.sourceProductId().isBlank()
                    || !rowsByCode.containsKey(control.sourceProductId())
                    || controlsByCode.put(control.sourceProductId(), control) != null) {
                throw new IllegalArgumentException("publicProducts に NULL、重複または未知の商品があります");
            }
            // wire v1.1 の契約検査（fail-closed）。V67 の DB CHECK が実運用では既に
            // 保証しているが、SELECT やコードの変更でここへ壊れた組が届いたとき、
            // 官网に整包 422 で拒否させるのではなく送信前に止める。
            String mode = control.displayMode();
            boolean knownMode = mode.equals("reference") || mode.equals("highest")
                    || mode.equals("range") || mode.equals("quote");
            boolean rangeShape = "range".equals(mode)
                    ? control.priceLow() != null && control.priceHigh() != null
                        && control.priceLow() >= 1 && control.priceLow() <= control.priceHigh()
                    : control.priceLow() == null && control.priceHigh() == null;
            if (!knownMode || !rangeShape) {
                throw new IllegalArgumentException(
                        "publicProducts の displayMode/区間が契約に反しています: " + control.sourceProductId());
            }
        }

        StringBuilder sb = new StringBuilder(1024 + rows.size() * 160 + publicProducts.size() * 140);
        sb.append('{');
        str(sb, "eventId", eventId, true);
        num(sb, "generatedAt", generatedAtEpochSeconds, false);
        sb.append(",\"items\":[");
        for (int i = 0; i < rows.size(); i++) {
            if (i > 0) sb.append(',');
            appendItem(sb, rows.get(i));
        }
        sb.append("],\"publicProducts\":[");
        for (int i = 0; i < publicProducts.size(); i++) {
            if (i > 0) sb.append(',');
            appendPublicProduct(sb, publicProducts.get(i));
        }
        sb.append("]}");
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    /** キー順は消费端 hard contract の宣言順に合わせてある（バイト同値には不要だが、逐字段レビューを楽にする） */
    private static void appendItem(StringBuilder sb, ProductRow row) {
        sb.append('{');
        str(sb, "sourceProductId", row.canonicalCode(), true);
        str(sb, "nameJa", row.nameJa(), false);
        num(sb, "price", priceFor(row.unitPrice()), false);
        str(sb, "unit", unitFor(row.unit(), row.id()), false);
        str(sb, "category", (row.category() == null || row.category().isBlank()) ? "未分類" : row.category(), false);
        num(sb, "sortOrder", row.sortOrder(), false);
        raw(sb, "active", row.isActive() != null && row.isActive() ? "true" : "false", false);
        raw(sb, "autoCreated", row.autoCreated() ? "true" : "false", false);
        num(sb, "rowVersion", row.rowVersion(), false);
        str(sb, "updatedAt", row.updatedAt().atOffset(JST).format(UPDATED_AT_FORMAT), false);
        sb.append('}');
    }

    private static void appendPublicProduct(StringBuilder sb, PublicProductControl control) {
        sb.append('{');
        str(sb, "sourceProductId", control.sourceProductId(), true);
        raw(sb, "active", control.active() ? "true" : "false", false);
        num(sb, "sortOrder", control.sortOrder(), false);
        if (control.displayNameJa() != null && !control.displayNameJa().isBlank()) {
            str(sb, "displayNameJa", control.displayNameJa(), false);
        }
        if (control.category() != null && !control.category().isBlank()) {
            str(sb, "category", control.category(), false);
        }
        // reference はキーごと省く: 既定値を wire に出さないことで、V67 以前の
        // 快照とバイト同値が保たれる（既存の金様テストが 1 文字も変わらない事が
        // 「意図しないバイト漂移が無い」ことの証明になる）。range のときだけ両値。
        if (!"reference".equals(control.displayMode())) {
            str(sb, "displayMode", control.displayMode(), false);
        }
        if ("range".equals(control.displayMode())) {
            num(sb, "priceLow", control.priceLow(), false);
            num(sb, "priceHigh", control.priceHigh(), false);
        }
        sb.append('}');
    }

    /**
     * {@code products.unit} → 官网 {@code unit} enum（kg/t/item）。
     * マップに無ければ {@link UnknownUnitException}（デフォルトを当てない理由はクラス javadoc）。
     */
    static String unitFor(String rawUnit, long productId) {
        String mapped = UNIT_MAP.get(rawUnit);
        if (mapped == null) {
            throw new UnknownUnitException(rawUnit, productId);
        }
        return mapped;
    }

    /**
     * {@code unit_price}（DECIMAL(10,2)）を整数円へ丸める（HALF_UP）。
     *
     * <p>官网は整数円しか受け付けない。丸めをここでやり切ることで、官网側に
     * 「49 円 +3% の 50.47 円をどう解釈するか」を考えさせない（大王裁定 D9）。
     * 負数は {@code SlipService} が運賃・ダスト控除で許容しているが、官网の
     * {@code CHECK (price >= 0)} を通らないので、<b>0 へ钳零せず</b>ここで止める
     * ——静かに 0 円へ丸めると「無料」という別の意味になってしまう。</p>
     */
    static long priceFor(BigDecimal unitPrice) {
        if (unitPrice.signum() < 0) {
            throw new IllegalArgumentException(
                    "公開価格は負であってはならない（钳零もしない）: " + unitPrice.toPlainString());
        }
        return unitPrice.setScale(0, RoundingMode.HALF_UP).longValueExact();
    }

    // ========== 手組み JSON ヘルパー（CatalogWireBuilder と同じ流儀。ここでも順序と空白を固定する） ==========

    private static void str(StringBuilder sb, String key, String value, boolean first) {
        if (!first) {
            sb.append(',');
        }
        sb.append('"').append(key).append("\":\"");
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        sb.append('"');
    }

    private static void num(StringBuilder sb, String key, long value, boolean first) {
        if (!first) {
            sb.append(',');
        }
        sb.append('"').append(key).append("\":").append(value);
    }

    /**
     * 真偽値・null など、クォートを付けてはいけないリテラルを書くためのヘルパー。
     *
     * <p>{@code active}/{@code autoCreated} は<b>必ずこれで書く</b>。{@link #str} で書くと
     * {@code "false"} という<b>文字列</b>になり、消费端の厳格な {@code z.boolean()} には
     * 型違反として拒否される——そしてもし相手が緩い coercion（{@code Boolean(x)} 相当）
     * だったなら、空でない文字列 {@code "false"} は<b>true</b> と読まれてしまう。
     * {@code CatalogWireBuilder} にはこの用途の boolean 専用 helper が無く、
     * 反射的に {@code str()} へ手が伸びるのが自然な流れなので、事故を防ぐために
     * ここでは明示的に {@code raw()} を使う。</p>
     */
    private static void raw(StringBuilder sb, String key, String literal, boolean first) {
        if (!first) {
            sb.append(',');
        }
        sb.append('"').append(key).append("\":").append(literal);
    }

    /** 未知の単位。デフォルトを当てず、どの商品のどの単位かを名指しして止める。 */
    public static final class UnknownUnitException extends RuntimeException {
        private final String unit;
        private final long productId;

        public UnknownUnitException(String unit, long productId) {
            super("未知の単位のため product feed を組み立てられない: productId=" + productId
                    + " unit=" + unit + "（kg/本/個/台 以外はマップに無い。デフォルトは当てない——"
                    + "単位の推測は公開買取価格を最大 1000 倍間違える可能性がある）");
            this.unit = unit;
            this.productId = productId;
        }

        public String unit() {
            return unit;
        }

        public long productId() {
            return productId;
        }
    }

    /**
     * product feed 1 行分の入力。{@code products} 1 行に対応する。
     *
     * @param id            内部 PK。{@link UnknownUnitException} を名指しするためだけに使う——
     *                      wire には絶対に載せない（載せるのは {@link #canonicalCode()}）
     * @param canonicalCode 官网へ渡す不変な身元（wire の {@code sourceProductId}）。V44 の
     *                      BEFORE INSERT トリガーが非null・一意・不変を保証する（伝票入力の
     *                      自動登録経路も含めた全ての作成経路で）。{@code id} や商品名を
     *                      使ってはいけない——V32/V38 が重複品目を物理削除しており、
     *                      商品名は改名され得る（不変な身元ではない）
     * @param nameJa        商品名
     * @param unitPrice     {@code products.unit_price}（DECIMAL(10,2)）。整数円へ丸めて送る
     * @param unit          {@code products.unit}（検証ゼロの自由記述）。マップして送る
     * @param category      カテゴリ。列に NOT NULL も CHECK も無く、NULL も空文字列・空白のみの
     *                      文字列も入り得る（REST 作成/更新経路 {@code ProductCreateRequest}/
     *                      {@code ProductDTO} に検証が一切無く、{@code ProductService.applyCategory()}
     *                      は {@code categoryName == null} のときだけ早期リターンする——空文字列・
     *                      空白のみの文字列は早期リターンされず、trim もされないまま
     *                      そのまま {@code setCategory()} に渡って列へ書かれる）。
     *                      未知の単位とは違い、これは自分の側のデータモデルが許容している
     *                      通常状態なので、組み立てを止めはしない——null・空文字列・空白のみの
     *                      文字列はすべて「未分類」扱い（COALESCE 意味論。isActive と同じ流儀）
     * @param sortOrder     表示順（負数もあり得る）
     * @param isActive      {@code products.is_active}。列に NOT NULL が無く NULL があり得る。
     *                      null は false 扱い（COALESCE 意味論）
     * @param autoCreated   伝票入力の自動登録フラグ
     * @param rowVersion    楽観ロック版本
     * @param updatedAt     {@code products.updated_at}（タイムゾーン無し TIMESTAMP。業務上は JST）
     */
    public record ProductRow(
            long id,
            String canonicalCode,
            String nameJa,
            BigDecimal unitPrice,
            String unit,
            String category,
            int sortOrder,
            Boolean isActive,
            boolean autoCreated,
            long rowVersion,
            LocalDateTime updatedAt) {
    }

    public record PublicItemControl(String publicItemId, boolean active) {
    }

    /** 订单系统在官网价格中心中维护的商品级公开属性。 */
    public record PublicProductControl(String sourceProductId, boolean active, int sortOrder,
                                       String displayNameJa, String category,
                                       String displayMode, Long priceLow, Long priceHigh) {
        public PublicProductControl {
            // wire v1.1: 欠損は reference と同義（官网側も同じ規約）。record の中で
            // 正規化しておくと、以後の比較が null を意識しなくて済む。
            if (displayMode == null || displayMode.isBlank()) displayMode = "reference";
        }

        /** 旧 5 引数形（displayMode=reference・区間なし）。V67 以前の呼び出しとテストの互換用。 */
        public PublicProductControl(String sourceProductId, boolean active, int sortOrder,
                                    String displayNameJa, String category) {
            this(sourceProductId, active, sortOrder, displayNameJa, category, "reference", null, null);
        }
    }
}
