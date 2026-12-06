package com.scrapmetalrecycling.util;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * インボイス登録番号（適格請求書発行事業者登録番号、{@code T}+13桁）の
 * 正規化・検証の<b>唯一の出どころ</b>。
 *
 * <p>国税庁 API へ番号を渡す前の表記ゆれ吸収（全角/空白/括弧）と、
 * DB（{@code customers.invoice_registration}）へ保存してよい形かの検証を1箇所に集める。
 * 国税庁 API 連携そのものは別タスクで、ここは書き込み経路の正本を先に固定するだけ。</p>
 *
 * <h2>⚠️ 正規表現中の空白・ハイフン類は見た目だけで区別できない</h2>
 * <p>全角空白（{@code 　} U+3000）と半角空白、半角ハイフン（U+002D）・全角ハイフン
 * （U+FF0D）・HYPHEN（U+2010）・MINUS SIGN（U+2212）・長音記号「ー」（U+30FC）は
 * どれも似た形で表示され得る。このリポジトリは過去に文字コード起因の読み違いで
 * 設計判断を誤ったことがある（{@code excel/vba/} の cp932/cp936 混在の教訓）。
 * ここで除去するのは前者3つ（半角空白・全角空白・半角/全角ハイフン・U+2010）のみで、
 * MINUS SIGN と長音記号は<b>意図的に除去しない</b>（「ー」はカナの名前にも出る文字）。
 * この正規表現を直すときは、コピー元の文字が本当に意図した符号位置かを
 * コードポイント単位で確認すること。</p>
 */
public final class InvoiceRegistrationNormalizer {

    private InvoiceRegistrationNormalizer() {}

    /**
     * {@link #normalize} で除去する文字だけを集めた文字クラス。
     * 半角空白・タブ等（{@code \s}）、全角空白、括弧類（全角/半角の丸括弧・鉤括弧・角括弧）、
     * ハイフン類のうち半角ハイフン・全角ハイフン・HYPHEN(U+2010) の3つ。
     * それ以外のハイフン風文字（MINUS SIGN, 長音記号ー）は対象に含めない
     * —— 長音「ー」はカナの名前に出る文字であり、ここで拾うと巻き添えで壊す経路になりうるため。
     */
    /**
     * ECMAScript の {@code \s} と<b>1文字も違わない</b>空白の集合。
     *
     * <p>⚠️ Java の {@code \s} をそのまま使ってはいけない —— あちらは ASCII の
     * {@code [ \t\n\x0B\f\r]} だけだが、前端（{@code invoiceRegistration.ts}）の
     * {@code \s} は Unicode 空白まで拾う。差は 13 文字（NBSP U+00A0・U+2000〜200A・
     * U+202F・U+205F・U+FEFF 等）あり、そのどれか1つが混ざった入力で
     * <b>前端は通し後端は 400 を返す</b>（貼り付けで NBSP が入るのは珍しくない）。
     * さらに {@link #stripLegacyChunk} が前後端で違う「掃除後の名前」を返すので、
     * VBA 照合の3手目が当たらなくなる。</p>
     *
     * <p>U+FEFF は Unicode の White_Space ではないが ECMAScript の {@code \s} には
     * 含まれるので、{@code \p{IsWhite_Space}} では揃わない。だから明示列挙する。</p>
     */
    private static final String JS_WHITESPACE =
            "\\t\\n\\x0B\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff";

    private static final Pattern STRIP_CHARS = Pattern.compile(
            "[" + JS_WHITESPACE + "　（）()「」\\[\\]［］\\-－‐]");

    /** 保存可能な形かどうかの唯一の判定式。 */
    private static final Pattern VALID_FORMAT = Pattern.compile("^T\\d{13}$");

    /**
     * 名前に混ざった旧登録番号のかたまり。{@code JapaneseNameNormalizer.INVOICE_REG_CHUNK}
     * （V35 の錨・半角13桁ちょうどのみ）より広く、全角数字・13〜19桁の連なりを拾う。
     * 括弧の有無を問わない。V35 の正規表現そのものは1文字も変更しない —— こちらは
     * VBA 照合の3手目でだけ使う別の道具（{@link #stripLegacyChunk} の Javadoc 参照）。
     */
    private static final Pattern LEGACY_CHUNK = Pattern.compile(
            "[（(「]?[" + JS_WHITESPACE + "　]*[TtＴｔ]?[" + JS_WHITESPACE + "　]*"
                    + "[0-9０-９][0-9０-９" + JS_WHITESPACE + "　]{11,17}[0-9０-９]"
                    + "[" + JS_WHITESPACE + "　]*[）)」]?");

    /**
     * 表記ゆれを吸収するだけの純粋関数。例外を投げない。
     *
     * <ul>
     *   <li>{@code null} → {@code null}</li>
     *   <li>全角 {@code Ｔ}/{@code ｔ} → {@code T}、全角数字 → 半角、半角 {@code t} → {@code T}</li>
     *   <li>空白・括弧・一部ハイフン類（{@link #STRIP_CHARS}）を除去</li>
     *   <li>結果が裸の13桁なら先頭に {@code T} を補う</li>
     * </ul>
     */
    public static String normalize(String raw) {
        if (raw == null) return null;
        String s = raw.replace('Ｔ', 'T').replace('ｔ', 'T'); // Ｔ/ｔ → T

        StringBuilder halfWidthDigits = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= '０' && c <= '９') {
                halfWidthDigits.append((char) (c - 0xFEE0)); // 全角数字 → 半角
            } else {
                halfWidthDigits.append(c);
            }
        }
        // 残る半角小文字 t を大文字化。日本語の文字は大文字/小文字の区別が無いため影響しない。
        s = halfWidthDigits.toString().toUpperCase(Locale.ROOT);
        s = STRIP_CHARS.matcher(s).replaceAll("");

        if (s.matches("\\d{13}")) {
            s = "T" + s;
        }
        return s;
    }

    /** 保存してよい形（{@code T}+半角13桁）かどうか。 */
    public static boolean isValid(String normalized) {
        return normalized != null && VALID_FORMAT.matcher(normalized).matches();
    }

    /** 国税庁で「この番号の登録は無い（未登録・失効・取消）」と確かめた状態（V86 {@code invoice_registration_status}）。 */
    public static final String STATUS_VERIFIED_NOT_FOUND = "VERIFIED_NOT_FOUND";

    /**
     * 紙（伝票の宛名・支払明細書・法定台帳・出納帳）へ刷ってよい顧客の登録番号。刷らないなら {@code null}。
     *
     * <p>🔴 <b>国税庁に無いと確かめた番号（{@link #STATUS_VERIFIED_NOT_FOUND}）は刷らない</b>
     * （大王 2026-10-23「写清楚＋不印假号」）。法人番号はあってもインボイス未登録の会社
     * （本番の株式会社ＶＡＸＡＬ T2020001162686 など）の番号が税の書類に載っていた。
     * 番号そのものは Q-07（客が言い張れば記録する）のとおり顧客マスタと税理士 CSV に残す —— 刷らないだけ。</p>
     *
     * <p>{@code UNVERIFIED}（Excel 時代の未確認が大半）と {@code VERIFIED_REGISTERED} は従来どおり刷る。
     * 形が {@code T}+13 桁でなければ刷らないのも従来どおり（検証前の文字列を刷らない）。</p>
     */
    public static String printableOrNull(String raw, String status) {
        return printableOrNull(raw, status, null);
    }

    /** 顧客区分の「個人事業主」（V96 {@code customers.customer_kind}）。 */
    public static final String KIND_SOLE_PROPRIETOR = "SOLE_PROPRIETOR";

    /**
     * 個人事業主の番号は国税庁の照会結果に関わらず刷る（裁定 158〔仮番〕・大王 2026-10-30 問答卡
     * 「写下就印，不管国税厅」）。国税庁は個人事業主を屋号ではなく本人の氏名で公表し、番号も客しか知らない。
     * <b>操作員が明示した区分（customer_kind）だけ</b>を見る —— 名前からの推定では外さない
     * （法人格の無い会社名を個人事業主と推して、10-23 に止めた未登録の会社番号を再び刷らないため）。
     */
    public static String printableOrNull(String raw, String status, String customerKind) {
        if (STATUS_VERIFIED_NOT_FOUND.equals(status) && !KIND_SOLE_PROPRIETOR.equals(customerKind)) return null;
        String n = normalize(raw);
        return isValid(n) ? n : null;
    }

    /** 伝票の番号を刷らない理由（V192〔仮番〕 {@code slips.invoice_number_suppressed}）: 開単で個人名義に切り替えた */
    public static final String SUPPRESSED_PERSONAL = "PERSONAL";
    /** 同: 客が iPad の「資料の確認」で「番号が違います」を押した */
    public static final String SUPPRESSED_CUSTOMER_DENIED = "CUSTOMER_DENIED";

    /**
     * 1 枚の伝票に刷ってよい登録番号（伝票の宛名・出納帳・税理士 CSV の T が同じ答えを使う）。
     * 伝票に刷らない理由（個人名義／客が番号違いと言った）が立っていれば顧客に番号があっても刷らない
     * （D 草稿 v2・大王 2026-10-31 点頭）。それ以外は {@link #printableOrNull(String, String, String)}。
     */
    public static String printableForSlip(String raw, String status, String customerKind, String suppressed) {
        return isSuppressed(suppressed) ? null : printableOrNull(raw, status, customerKind);
    }

    /** この伝票は番号を刷らないと決まっているか（{@code slips.invoice_number_suppressed} が空でない） */
    public static boolean isSuppressed(String suppressed) {
        return suppressed != null && !suppressed.isBlank();
    }

    /** 刷る・T を付ける判断で「国税庁に無い」を効かせるか（個人事業主は効かせない・{@link #printableOrNull(String, String, String)}）。 */
    public static boolean notFoundApplies(String status, String customerKind) {
        return STATUS_VERIFIED_NOT_FOUND.equals(status) && !KIND_SOLE_PROPRIETOR.equals(customerKind);
    }

    /**
     * 検査用数字（先頭 1 桁）が合うか。法人番号も個人事業主の番号も同じ式（国税庁: 9 −（下 12 桁を右から
     * 奇数桁×1・偶数桁×2 の和 mod 9））。本番の照会済み 109 件は全部合う（2026-10-30 只読実測）。
     * 2 桁の入れ替え（T2810… を T2801… と打つ・10-30 伝票 102283）を入口で止める。
     */
    public static boolean hasValidCheckDigit(String normalized) {
        if (!isValid(normalized)) return false;
        String d = normalized.substring(1);
        int sum = 0;
        for (int i = 0; i < 12; i++) {
            int digit = d.charAt(12 - i) - '0';
            sum += digit * (i % 2 == 0 ? 1 : 2);
        }
        return 9 - sum % 9 == d.charAt(0) - '0';
    }

    /** 新しく書く番号の検査。形は {@link #normalizeForStorage} が見る。合わなければ 400 になる例外。 */
    public static void requireCheckDigit(String normalized) {
        if (normalized == null || normalized.isEmpty()) return;
        if (!hasValidCheckDigit(normalized)) {
            throw new IllegalArgumentException("インボイス登録番号の検査用数字が合いません。打ち間違いがないか、"
                    + "お客様にもう一度ご確認ください: 「" + normalized + "」");
        }
    }

    /**
     * DB へ書き込む値を決める。三態:
     * <ul>
     *   <li>{@code raw == null} → {@code null}（指定なし・既存値に触らない）</li>
     *   <li>正規化した結果が空 → {@code ""}（クリア。空文字で消す既存の慣習を変えない）</li>
     *   <li>それ以外: 正しい形式なら正規化後の値、そうでなければ
     *       {@link IllegalArgumentException}（呼び出し側で 400 に変換される。
     *       {@code raw} は利用者の入力そのものなのでメッセージに含めてよい）</li>
     * </ul>
     */
    public static String normalizeForStorage(String raw) {
        if (raw == null) return null;
        String normalized = normalize(raw);
        if (normalized.isEmpty()) return "";
        if (isValid(normalized)) return normalized;
        throw new IllegalArgumentException(
                "インボイス登録番号は「T」＋13桁の数字で入力してください（例: T1234567890123）: 「" + raw + "」");
    }

    /**
     * 名前から登録番号の旧いかたまりを外した「掃除後の名前」を返す。
     *
     * <p>{@code JapaneseNameNormalizer.stripInvoiceRegistration}（V35 の錨）は
     * 半角13桁ちょうどしか見ないため、14桁の打ち間違いや全角数字で書かれた号は
     * 素通りしてマスタの顧客名に残り続ける。画面から「名前に残った旧番号を外す」を
     * 実行した後でも、Excel は翌日も同じ旧名を VBA 同期で送ってくるため、
     * VBA 照合はこの広い掃除も試す必要がある（{@code SlipService.findExistingVbaCustomer}
     * の3手目）。V35 の正本である {@code INVOICE_REG_CHUNK} 自体は変更しない。</p>
     *
     * <p>見つからなければ原文をそのまま返す。外した結果が空文字（前後空白を落として）に
     * なる場合も原文を返す（名前を消さない）。外したあとは前後の空白を落とす。</p>
     */
    public static String stripLegacyChunk(String name) {
        if (name == null) return null;
        Matcher m = LEGACY_CHUNK.matcher(name);
        if (!m.find()) return name;
        String cleaned = (name.substring(0, m.start()) + name.substring(m.end()))
                .replaceAll("^[\\s　]+|[\\s　]+$", "");
        return cleaned.isEmpty() ? name : cleaned;
    }
}
