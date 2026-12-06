package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.service.IdDocumentOcrClient.OcrFields;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 身分証の<b>文字列</b>から項目を切り出す（V92・Google Cloud Vision 経路用）。
 *
 * <p>🔴 <b>臨時の解析器。</b> Vision は「文字と座標」しか返さないので、項目へ落とす層が要る。
 * ここはラベルの正規表現だけで組んである。座標からの行再構成・証件種別の特徴スコア・
 * マイナンバー裏面の遮断は持たない —— それらは jinwa-ocr（Codex 製）の {@code parser.cjs} に
 * 完成品があり、移植するか置き換えるかは材料を見てから決める（実施計画 2026-09-14）。</p>
 *
 * <h2>約束（{@link com.scrapmetalrecycling.service.IdDocumentOcrClient} の契約と同じ）</h2>
 * <ul>
 *   <li>読めない項目は <b>null</b>。推測で埋めない。</li>
 *   <li>氏名も番号も取れなければ {@code isReadable=false}（呼び出し側は FAILED にする）。</li>
 *   <li>和暦（明治・大正・昭和・平成・令和、元年を含む）は西暦 ISO 8601 へ直す。</li>
 * </ul>
 *
 * <p>入力の文字列はログに書かない（PII）。</p>
 */
public final class JapaneseIdTextParser {

    private JapaneseIdTextParser() {}

    /**
     * 元号の区間。<b>改元日は新元号側に属する</b>（1989-01-08 は平成元年であって昭和64年ではない）。
     *
     * @param baseYear 「元年の西暦 − 1」。西暦 = baseYear + 和暦年
     */
    record Era(String name, int baseYear, LocalDate start, LocalDate end) {}

    /**
     * 区間つきの元号表。出どころは {@code docs/REF-wareki-date-parsing-2026-09-16.md}
     * （Codex 製 JinwaOCR の実装を別窓が読み解き、改元日の帰属まで裏取りした参考実装）。
     *
     * <p>足し算だけでは足りない —— 「昭和64年1月8日」「平成31年5月1日」は<b>存在しない</b>。
     * 換算した西暦が区間の外なら読めなかった扱いにする（1年ずれた有効期限が黙って通るのは、
     * 読めなかったより悪い）。</p>
     */
    static final List<Era> ERAS = List.of(
            new Era("明治", 1867, LocalDate.of(1868, 1, 25), LocalDate.of(1912, 7, 29)),
            new Era("大正", 1911, LocalDate.of(1912, 7, 30), LocalDate.of(1926, 12, 24)),
            new Era("昭和", 1925, LocalDate.of(1926, 12, 25), LocalDate.of(1989, 1, 7)),
            new Era("平成", 1988, LocalDate.of(1989, 1, 8), LocalDate.of(2019, 4, 30)),
            new Era("令和", 2018, LocalDate.of(2019, 5, 1), LocalDate.of(2200, 12, 31)));

    /** 免許証の交付欄などに出る 1 文字の元号。 */
    static final Map<String, String> ERA_LETTERS = Map.of(
            "M", "明治", "T", "大正", "S", "昭和", "H", "平成", "R", "令和");

    /**
     * 和暦または西暦の年月日。「元年」「令和 3 年」「2030年3月31日」「R5.4.1」の形を受ける。
     * 英字 1 文字の元号は<b>英単語の一部を拾わない</b>（在留カードの「DATE OF BIRTH 1990年…」の
     * H を平成と読み、1988+1990 年にした実績がある）。
     */
    private static final Pattern DATE = Pattern.compile(
            "(明治|大正|昭和|平成|令和|(?<![A-Za-z])[MTSHR])?\\s*(元|\\d{1,4})\\s*[年.]\\s*(\\d{1,2})\\s*[月.]\\s*(\\d{1,2})\\s*日?");

    /**
     * <b>併記</b>。運転免許証の有効期限はこの書き方をする: {@code 2026年(令和08年)02月01日}。
     * 生の {@link #DATE} は「年」の直後に「(」が来る形を 1 文字も拾えない
     * （2026-09-18 の本番実測: 実カード 9 枚すべてで有効期限が空だった）。
     */
    private static final Pattern DUAL = Pattern.compile(
            "((?:18|19|20|21)\\d{2})\\s*年\\s*\\(\\s*(明治|大正|昭和|平成|令和)\\s*(元|\\d{1,2})\\s*年\\s*\\)"
                    + "\\s*(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*日");

    /**
     * 生年月日の印。免許証は「生年月日」というラベルを<b>持たない</b> ——
     * 氏名の下に {@code 昭和50年01月01日生} と刷ってあるだけ。
     * {@code 生年月日} を探すだけの実装はこれを取り逃していた。
     */
    private static final Pattern BIRTH_MARK = Pattern.compile("日\\s*生(?!年)");

    /** 免許証番号（12 桁）。空白・ハイフン区切りも受ける。 */
    private static final Pattern TWELVE_DIGITS = Pattern.compile(
            "(?<!\\d)(\\d{4})[ \\-‐]?(\\d{4})[ \\-‐]?(\\d{4})(?!\\d)");

    private static final List<String> NAME_LABELS = List.of("氏名", "氏 名", "名前");
    private static final List<String> ADDRESS_LABELS = List.of("住居地", "住所", "住 所");
    private static final List<String> BIRTH_LABELS = List.of("生年月日", "生 年 月 日", "DATE OF BIRTH");
    private static final List<String> EXPIRY_LABELS = List.of("有効期限", "有効期間", "まで有効", "DATE OF EXPIRY", "PERIOD OF VALIDITY");
    private static final List<String> DOC_NO_LABELS = List.of("番号", "第");

    /**
     * @param text Vision の {@code fullTextAnnotation.text}（行区切りは改行）
     * @return 空文字・null は {@link Optional#empty()}。項目が取れない画像は
     *         {@code isReadable=false} の値で返す（呼び出し側が FAILED にする）。
     */
    public static Optional<OcrFields> parse(String text) {
        if (text == null || text.isBlank()) {
            return Optional.empty();
        }
        List<String> lines = new ArrayList<>();
        for (String raw : normalize(text).split("\\r?\\n")) {
            String line = raw.strip();
            if (!line.isEmpty()) lines.add(line);
        }
        String joined = String.join("\n", lines);

        String docType = docTypeOf(joined);
        String name = valueAfterLabel(lines, NAME_LABELS);
        String address = addressValue(valueAfterLabel(lines, ADDRESS_LABELS));
        String birthDate = birthDateOf(lines);
        String expiresOn = dateAfterLabel(lines, EXPIRY_LABELS);
        String docNo = docNoOf(lines);

        // 旅券は票面が英語ラベルで、上の日本語ラベルでは何も拾えない（2026-09-25 考卷で 2/2 FAILED）。
        // 機械読取帯が読めたら、そちらを正とする（検査数字の合わない項目は null）。
        Mrz mrz = mrzOf(lines);
        if (mrz != null) {
            name = mrz.name();
            docNo = mrz.docNo();
            birthDate = mrz.birthDate();
            expiresOn = mrz.expiresOn();
            docType = "パスポート";
        }

        boolean readable = name != null || docNo != null;
        String notes = readable ? null : "氏名も番号も読み取れませんでした";
        // 正準の 11 引数で作る（8 引数の互換コンストラクタは service パッケージ内専用）。
        // 名刺の 3 項目（companyName / contactName / phone）は身分証には無いので null
        return Optional.of(new OcrFields(name, address, birthDate, docNo, expiresOn, docType,
                readable, notes, null, null, null));
    }

    // ================================================================
    // 項目ごと
    // ================================================================

    static String docTypeOf(String text) {
        if (text.contains("免許証")) return "運転免許証";
        if (text.contains("在留カード") || text.contains("RESIDENCE CARD")) return "在留カード";
        // 「個人番号」だけで足りる —— <b>裏面には「個人番号カード」とも「マイナンバー」とも
        // 書いていない</b>（票題が無く、番号のラベルと注意書きだけ）。2026-09-18 に実機の裏面で
        // 確かめたところ、旧実装はこれを「その他」と判定していた —— つまり docType を見る
        // 番号法の門が裏面では素通りだった。
        if (text.contains("個人番号") || text.contains("マイナンバー")) return "マイナンバーカード";
        if (text.contains("旅券") || text.contains("PASSPORT")) return "パスポート";
        return "その他";
    }

    /**
     * ラベルと同じ行の残り、無ければ次の行。ラベルの直後の区切り（: ： 全角空白）は落とす。
     * 何も無ければ null（空文字にしない —— 「読めなかった」を「空」と混同させない）。
     */
    static String valueAfterLabel(List<String> lines, List<String> labels) {
        for (int i = 0; i < lines.size(); i++) {
            String line = lines.get(i);
            for (String label : labels) {
                int at = line.indexOf(label);
                if (at < 0) continue;
                String rest = stripSeparators(line.substring(at + label.length()));
                if (!rest.isEmpty()) return rest;
                if (i + 1 < lines.size()) {
                    String next = stripSeparators(lines.get(i + 1));
                    return next.isEmpty() ? null : next;
                }
                return null;
            }
        }
        return null;
    }

    /** 別項目のラベル・日付を住所にしない。町名・建物名に含まれる同じ語は残す。 */
    public static String addressValue(String value) {
        if (value == null || value.isBlank()) return null;
        return isAddressFieldBoundary(value) ? null : value.strip();
    }

    /** 住所欄が終わった印。座標を持つ Vision 側の折り返し判定でも同じ境界を使う。 */
    public static boolean isAddressFieldBoundary(String value) {
        String text = stripSeparators(normalize(value)).strip();
        if (text.isEmpty()) return true;
        String compact = text.replaceAll("\\s+", "");
        for (String label : List.of("住居地", "住所", "氏名", "名前", "生年月日", "交付", "有効",
                "有効期限", "有効期間", "番号", "免許証", "運転免許証", "免許の条件", "免許の条件等",
                "条件", "条件等", "性別", "国籍", "国籍・地域", "在留資格", "在留期間", "公安委員会")) {
            if (compact.equals(label)) return true;
            // 字送りの広いラベルを Vision が「交 付」「有 効」と分けた場合も同じ項目。
            StringBuilder spaced = new StringBuilder("^");
            for (int i = 0; i < label.length(); i++) {
                if (i > 0) spaced.append("\\s*");
                spaced.append(Pattern.quote(String.valueOf(label.charAt(i))));
            }
            Matcher prefix = Pattern.compile(spaced + "(.*)$").matcher(text);
            if (!prefix.matches()) continue;
            String rest = prefix.group(1);
            if (!rest.isEmpty() && (Character.isWhitespace(rest.charAt(0))
                    || rest.charAt(0) == ':' || rest.charAt(0) == '：')) return true;
            // 「交付令和…」「有効期限2030年…」のように空白を落とした読み。
            if (startsWithDate(rest) || (label.equals("番号") && rest.startsWith("第"))) return true;
        }
        String number = text.replaceFirst("^第\\s*", "").replaceFirst("\\s*号$", "");
        return startsWithDate(text) || TWELVE_DIGITS.matcher(number).matches();
    }

    private static boolean startsWithDate(String text) {
        Matcher date = DATE.matcher(text.strip());
        if (date.find() && date.start() == 0) return true;
        Matcher dual = DUAL.matcher(text.strip());
        return dual.find() && dual.start() == 0;
    }

    /** ラベルの後ろ（同じ行、無ければ次の行）に現れる最初の日付を ISO 8601 へ。 */
    static String dateAfterLabel(List<String> lines, List<String> labels) {
        for (int i = 0; i < lines.size(); i++) {
            String line = lines.get(i).toUpperCase(Locale.ROOT);
            for (String label : labels) {
                int at = line.indexOf(label.toUpperCase(Locale.ROOT));
                if (at < 0) continue;
                String iso = firstDate(lines.get(i).substring(at + label.length()));
                if (iso == null) iso = firstDate(lines.get(i));          // 「令和8年3月31日まで有効」は日付が前
                if (iso == null && i + 1 < lines.size()) iso = firstDate(lines.get(i + 1));
                if (iso != null) return iso;
            }
        }
        return null;
    }

    /**
     * 生年月日。まずラベル（在留カード等）、無ければ<b>「…日生」の印</b>（運転免許証）。
     *
     * <p>免許証には「生年月日」の文字が無い。ラベルだけを探していたので本番の実カード 9 枚で
     * 0/9 だった（2026-09-18 実測）。</p>
     */
    static String birthDateOf(List<String> lines) {
        String byLabel = dateAfterLabel(lines, BIRTH_LABELS);
        if (byLabel != null) return byLabel;
        for (String line : lines) {
            if (!BIRTH_MARK.matcher(line).find()) continue;
            String iso = firstDate(line);
            if (iso != null) return iso;
        }
        return null;
    }

    /** 「第 123456789012 号」「番号 1234 5678 9012」、無ければ本文中の最初の 12 桁。 */
    static String docNoOf(List<String> lines) {
        for (String line : lines) {
            if (carriesMyNumber(line)) continue;
            for (String label : DOC_NO_LABELS) {
                int at = line.indexOf(label);
                if (at < 0) continue;
                String hit = firstTwelveDigits(line.substring(at + label.length()));
                if (hit != null) return hit;
            }
        }
        for (String line : lines) {
            if (carriesMyNumber(line)) continue;
            String hit = firstTwelveDigits(line);
            if (hit != null) return hit;
        }
        return null;
    }

    /**
     * その行に個人番号が載っているか（番号法・2026-09-18 大王裁定「三層とも塞ぐ」の第2層）。
     *
     * <p>🔴 塞がないと<b>二重に</b>拾ってしまう:</p>
     * <ul>
     *   <li>ラベル照合 —— {@code DOC_NO_LABELS} の「番号」は<b>「個人番号」の中に含まれる</b></li>
     *   <li>後ろの総当たり —— 「どの行でも 12 桁なら採る」。個人番号はちょうど 12 桁</li>
     * </ul>
     *
     * <p>注意書き（「…個人番号をコピーすることは、法律で禁止されています」）にも語が出るが、
     * その行に 12 桁は無いので、読み飛ばして困ることはない。</p>
     */
    private static boolean carriesMyNumber(String line) {
        return line.contains("個人番号");
    }

    // ================================================================
    // 旅券の機械読取帯（MRZ・ICAO 9303 TD3: 44 字 × 2 行）
    // ================================================================

    /** 帯から読めた項目。検査数字が合わなかった項目は null */
    record Mrz(String name, String docNo, String birthDate, String expiresOn) {}

    private static final Pattern MRZ_LINE1 = Pattern.compile("^P[A-Z<][A-Z<]{3}([A-Z<]*<<[A-Z<]*)$");
    private static final Pattern MRZ_LINE2 = Pattern.compile(
            "^([A-Z0-9<]{9})([0-9<])([A-Z<]{3})(\\d{6})(\\d)([MFX<])(\\d{6})(\\d)([A-Z0-9<]{14})([0-9<])(\\d)$");

    /**
     * 旅券の下 2 行を読む。1 行目＝種別・発行国・氏名、2 行目＝番号・国籍・生年月日・性別・期限（各々に検査数字）。
     *
     * <p>🔴 <b>検査数字が合わない項目は捨てる</b>（推測で直さない）。氏名には検査数字が無いので、
     * <b>2 行目の総合検査が合ったときだけ</b>採る —— 帯全体がきれいに読めた証拠が無い氏名は信用しない。</p>
     *
     * <p>OCR は帯の中に空白を挟むことがあるので、行の空白を全部落としてから照合する。
     * 外国の旅券も同じ規格なので、国を問わず読める（名が複数語でも {@code <} 区切り）。</p>
     *
     * @return 帯が見つからなければ null（旅券以外、または帯が読めていない）
     */
    static Mrz mrzOf(List<String> lines) {
        String line1 = null;
        Matcher l2 = null;
        for (String raw : lines) {
            String c = raw.replaceAll("\\s", "").replace('＜', '<').toUpperCase(Locale.ROOT);
            if (line1 == null) {
                Matcher m1 = MRZ_LINE1.matcher(c);
                if (m1.matches() && c.length() >= 30 && c.length() <= 44) line1 = m1.group(1);
                continue;
            }
            Matcher m2 = MRZ_LINE2.matcher(c);
            if (m2.matches()) {
                l2 = m2;
                break;
            }
        }
        if (line1 == null || l2 == null) return null;

        String docNoRaw = l2.group(1);
        String docNo = checks(docNoRaw, l2.group(2)) ? docNoRaw.replace("<", "") : null;
        String birth = checks(l2.group(4), l2.group(5)) ? mrzDate(l2.group(4), true) : null;
        String expiry = checks(l2.group(7), l2.group(8)) ? mrzDate(l2.group(7), false) : null;
        String composite = l2.group(1) + l2.group(2) + l2.group(4) + l2.group(5)
                + l2.group(7) + l2.group(8) + l2.group(9) + l2.group(10);
        String name = checks(composite, l2.group(11)) ? mrzName(line1) : null;
        return new Mrz(name, docNo == null || docNo.isEmpty() ? null : docNo, birth, expiry);
    }

    /** ICAO 9303 の検査数字（重み 7・3・1。数字はそのまま、A=10…Z=35、{@code <}=0） */
    static boolean checks(String field, String digit) {
        if (digit == null || digit.length() != 1) return false;
        int total = 0;
        int[] weights = {7, 3, 1};
        for (int i = 0; i < field.length(); i++) {
            char ch = field.charAt(i);
            int v;
            if (ch == '<') v = 0;
            else if (ch >= '0' && ch <= '9') v = ch - '0';
            else if (ch >= 'A' && ch <= 'Z') v = ch - 'A' + 10;
            else return false;
            total += v * weights[i % 3];
        }
        char expected = (char) ('0' + total % 10);
        // 空欄の欄（全部 <）は検査数字も < のことがある
        return digit.charAt(0) == expected || (digit.charAt(0) == '<' && total == 0);
    }

    /** 氏名欄 {@code SURNAME<<GIVEN<NAMES<<<} → {@code "SURNAME GIVEN NAMES"} */
    private static String mrzName(String field) {
        int split = field.indexOf("<<");
        String surname = field.substring(0, split).replace('<', ' ').strip();
        String given = field.substring(split + 2).replace('<', ' ').strip().replaceAll("\\s+", " ");
        String name = (surname + " " + given).strip();
        return name.isEmpty() ? null : name;
    }

    /**
     * YYMMDD → ISO。生年月日は<b>未来にならない方の世紀</b>、期限は 2000 年代（旅券は最長 10 年）。
     */
    private static String mrzDate(String yymmdd, boolean birth) {
        int yy = Integer.parseInt(yymmdd.substring(0, 2));
        int mm = Integer.parseInt(yymmdd.substring(2, 4));
        int dd = Integer.parseInt(yymmdd.substring(4, 6));
        int year;
        if (birth) {
            int nowYy = LocalDate.now(java.time.ZoneId.of("Asia/Tokyo")).getYear() % 100;
            year = (yy > nowYy ? 1900 : 2000) + yy;
        } else {
            year = 2000 + yy;
        }
        try {
            return LocalDate.of(year, mm, dd).toString();
        } catch (java.time.DateTimeException e) {
            return null;
        }
    }

    // ================================================================
    // 日付
    // ================================================================

    static String firstDate(String s) {
        if (s == null) return null;
        // 全角数字は normalize が落とす。丸括弧は氏名・住所では触らないので、ここでだけ直す。
        String t = normalize(s).replace('（', '(').replace('）', ')');

        // 併記を先に見る。西暦と和暦が両方あるなら一致を確かめてから採る。
        // 食い違うのは読み取り事故なので、どちらかを選ばずに捨てる（REF 2-3）。
        Matcher dual = DUAL.matcher(t);
        if (dual.find()) {
            Era era = eraOf(dual.group(2));
            if (era == null) return null;
            int eraYear = eraYearOf(dual.group(3));
            if (eraYear < 1 || era.baseYear() + eraYear != Integer.parseInt(dual.group(1))) {
                return null;   // 1年ずれた日付が静かに通るのを止める
            }
            return toIso(dual.group(2), dual.group(3), dual.group(4), dual.group(5));
        }

        Matcher m = DATE.matcher(t);
        while (m.find()) {
            String iso = toIso(m.group(1), m.group(2), m.group(3), m.group(4));
            if (iso != null) return iso;
        }
        return null;
    }

    /** 元号名または 1 文字の元号から区間つきの定義を引く。 */
    static Era eraOf(String token) {
        if (token == null) return null;
        String name = ERA_LETTERS.getOrDefault(token, token);
        for (Era era : ERAS) {
            if (era.name().equals(name)) return era;
        }
        return null;
    }

    /** 「元」は 1 年。 */
    private static int eraYearOf(String token) {
        return "元".equals(token) ? 1 : Integer.parseInt(token);
    }

    /**
     * 和暦→西暦。元号が無く 4 桁なら西暦、元号が無く 1〜2 桁なら<b>推測しない</b>で null。
     * 月日が暦として不正なら null。
     */
    static String toIso(String era, String year, String month, String day) {
        int y;
        int yy;
        if ("元".equals(year)) {
            if (era == null) return null;
            yy = 1;
        } else {
            yy = Integer.parseInt(year);
        }
        Era found = eraOf(era);
        if (era != null) {
            if (found == null || yy > 99 || yy < 1) return null;   // 元号つきで 3 桁以上の年は誤読（推測しない）
            y = found.baseYear() + yy;
        } else {
            if (year.length() != 4) return null;   // 「45年3月1日」だけでは元号が分からない
            y = yy;
        }
        int mo = Integer.parseInt(month);
        int d = Integer.parseInt(day);
        if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1800 || y > 2200) return null;
        LocalDate date;
        try {
            date = LocalDate.of(y, mo, d);
        } catch (java.time.DateTimeException e) {
            return null;
        }
        // 元号をまたぐ日付は存在しない（昭和64年1月8日・平成31年5月1日・昭和65年…）。
        // 足し算だけで通すと、実在しない日付が顧客主档へ静かに入る。
        if (found != null && (date.isBefore(found.start()) || date.isAfter(found.end()))) {
            return null;
        }
        return String.format("%04d-%02d-%02d", y, mo, d);
    }

    // ================================================================
    // 小物
    // ================================================================

    private static String firstTwelveDigits(String s) {
        Matcher m = TWELVE_DIGITS.matcher(s);
        return m.find() ? m.group(1) + m.group(2) + m.group(3) : null;
    }

    private static String stripSeparators(String s) {
        return s.replaceFirst("^[\\s:：\\-‐]+", "").strip();
    }

    /** 全角数字・全角空白・全角記号を半角へ。それ以外（氏名・住所の文字）は触らない。 */
    static String normalize(String s) {
        StringBuilder out = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= '０' && c <= '９') out.append((char) (c - '０' + '0'));
            else if (c == '　') out.append(' ');
            else if (c == '：') out.append(':');
            else if (c == '－') out.append('-');   // 長音「ー」は氏名・住所の一部なので触らない
            else out.append(c);
        }
        return out.toString();
    }
}
