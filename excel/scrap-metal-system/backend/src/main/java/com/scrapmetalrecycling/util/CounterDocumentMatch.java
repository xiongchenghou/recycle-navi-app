package com.scrapmetalrecycling.util;

import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * 老客の認人: 今回読んだ証件が、以前の控え（{@code customer_id_documents} の 1 行）と同じ人か（純関数）。
 *
 * <h2>規則（大王 2026-09-25 19:2x 問答卡）</h2>
 * <p><b>必要条件: 生年月日が完全に一致</b>（呼び出し側の SQL が {@code d.id_birth_date = ?} で絞る）。
 * そのうえで次のどれか 1 つが成り立てば同じ人:</p>
 * <ol>
 *   <li>(A) <b>証件番号</b>が一致（免許証は前 11 桁・在留カード・旅券は全桁。形の崩れた番号とマイナンバーは使わない）。
 *       <b>同じ種類の証件で番号が食い違えば、そこで別人</b>（下の B・C へは進まない）。
 *       種類が違えば（前回は免許証・今回は旅券）番号では決めず B・C へ</li>
 *   <li>(B) <b>氏名の部分一致</b>: 正規化（空白・全角半角・旧字体）した後、一方が他方を含む</li>
 *   <li>(C) <b>住所が半分以上似ていて</b>（文字 2-gram の Dice ≥ 0.5）、<b>姓か名が一致</b></li>
 * </ol>
 * <p>大王の原話: 「生日＋证件号码，读不出号码再看姓名」「能不能考虑多一点的手段，比如地址50%一样，
 * 再加上姓也是一样的或名也一样，就可以认定这就是之前的那个客户」「能不能用一种模糊的匹配方式来认定
 * 这个人的证件就是一致的」。</p>
 *
 * <h2>なぜ緩めたか（本番 2026-09-25 実測）</h2>
 * <p>同じ免許証を Google OCR が 8 回読み、生年月日は 8 回とも正しかったが、氏名は全名／姓だけ／名だけ／
 * 名の 1 字／カナの屑／生年月日の行、住所は毎回違った。「氏名の完全一致」ではその度に新しい顧客が作られた。</p>
 *
 * <h2>🔴 緩めすぎない手当て（仕様からの改良・理由つき）</h2>
 * <ul>
 *   <li><b>1 字だけの氏名</b>は、控えの姓か名<b>そのもの</b>のときだけ単独で当てる。名の 1 字（「正道」の「正」）は
 *       同じ生年月日の「正木」「正子」にも含まれるので、(C) と同じく住所が半分以上似ていることを要る</li>
 *   <li>氏名のキーからは<b>数字と記号を落とす</b>（「55」「)」は空になって使われない。生年月日の行が
 *       氏名に繋がって読まれた「栗 正道 昭和55年…」は、氏名の部分で当たる）</li>
 *   <li>複数の顧客に当たったら呼び出し側が AMBIGUOUS にする（機械は 1 人を選ばない・従来どおり）</li>
 * </ul>
 */
public final class CounterDocumentMatch {

    private CounterDocumentMatch() {
    }

    /** 何で当たったか（理由の文言と試験のため） */
    public enum Basis { DOC_NO, NAME, ADDRESS_AND_NAME_PART }

    /**
     * 今回読んだ証件。
     *
     * @param names 照合に使う氏名（本番は {@link #fromReads} が「直した方があればそれだけ」で組む・null や重複は捨てる）
     * @param birthDate 証件の生年月日（必要条件。null なら何もしない）
     */
    public record Probe(List<String> names, LocalDate birthDate, String address, String docNo, String docType) {
        public Probe {
            List<String> clean = new ArrayList<>();
            if (names != null) {
                for (String n : names) {
                    if (n != null && !n.isBlank() && !clean.contains(n)) clean.add(n);
                }
            }
            names = List.copyOf(clean);
        }

        /**
         * 客が iPad で直した氏名があれば<b>それだけ</b>、無ければ OCR の読みを使う。
         *
         * <p>🔴 両方で照合すると、客が「佐藤 花子」と直しても OCR の欠けた読み「佐藤」が
         * 同じ生年月日の「佐藤 一郎」に当たる（A の #293 審査）。直した＝客が確かめた氏名なので、そちらが正。</p>
         */
        public static Probe fromReads(String declaredName, String ocrName, LocalDate birthDate,
                                      String address, String docNo, String docType) {
            String name = declaredName != null && !declaredName.isBlank() ? declaredName : ocrName;
            java.util.List<String> names = new ArrayList<>();
            names.add(name);
            return new Probe(names, birthDate, address, docNo, docType);
        }

        /** 引きに行く材料があるか: 生年月日＋（氏名か番号） */
        public boolean hasMaterial() {
            return birthDate != null && (!names.isEmpty() || docKey(docNo, docType) != null);
        }
    }

    /** 以前の控え（同じ生年月日のもの） */
    public record Stored(String name, String address, String docNo, String docType) {
    }

    private static final double ADDRESS_THRESHOLD = 0.5;

    public static Optional<Basis> match(Probe probe, Stored stored) {
        if (probe == null || stored == null || probe.birthDate() == null) return Optional.empty();

        // (A) 証件番号 —— <b>同じ種類の証件どうしのときだけ</b>比べる（前回は免許証・今回は旅券、は番号で決めない）
        DocKey a = docKey(probe.docNo(), probe.docType());
        DocKey b = docKey(stored.docNo(), stored.docType());
        if (a != null && b != null && a.kind() == b.kind()) {
            if (a.key().equals(b.key())) return Optional.of(Basis.DOC_NO);
            // 🔴 同じ種類で番号が食い違えば別人。「读不出号码再看姓名」—— 読めているなら氏名・住所では救わない
            //    （A の #293 審査: OCR の姓だけ「佐藤」が同じ生年月日の「佐藤 一郎」に当たっていた）
            return Optional.empty();
        }

        String storedKey = nameKey(stored.name());
        if (storedKey.isEmpty()) return Optional.empty();
        List<String> storedTokens = tokens(stored.name());
        boolean addressSimilar = addressSimilarity(probe.address(), stored.address()) >= ADDRESS_THRESHOLD;

        boolean weakNameHit = false;
        boolean namePartHit = false;
        for (String name : probe.names()) {
            if (!usableName(name)) continue;
            String key = nameKey(name);
            // (B) 氏名の部分一致
            if (key.contains(storedKey) || storedKey.contains(key)) {
                String shorter = key.length() <= storedKey.length() ? key : storedKey;
                if (shorter.length() >= 2 || storedTokens.contains(shorter)) return Optional.of(Basis.NAME);
                weakNameHit = true;   // 名の 1 字だけ —— 住所を足して (C) 扱い
            }
            // (C) の「姓か名が一致」
            if (sharesSurnameOrGivenName(name, key, storedTokens)) namePartHit = true;
        }
        if ((weakNameHit || namePartHit) && addressSimilar) return Optional.of(Basis.ADDRESS_AND_NAME_PART);
        return Optional.empty();
    }

    /** Historical phone disclosure requires a stronger match than the general identity suggestion. */
    public static boolean sameDocumentForPhoneHistory(Probe current, Probe history) {
        if (current == null || history == null || current.birthDate() == null
                || !current.birthDate().equals(history.birthDate())) return false;
        DocKey a = docKey(current.docNo(), current.docType());
        DocKey b = docKey(history.docNo(), history.docType());
        if (a != null && b != null) return a.equals(b);
        String address = addressKey(current.address());
        if (address.isEmpty() || !address.equals(addressKey(history.address()))) return false;
        for (String name : history.names()) {
            Stored stored = new Stored(name, history.address(), history.docNo(), history.docType());
            if (match(current, stored).isEmpty()) continue;
            String key = nameKey(name);
            if (!key.isEmpty() && current.names().stream().anyMatch(n -> key.equals(nameKey(n)))) return true;
        }
        return false;
    }

    /**
     * 車号の補助で比べる相手（同じ車号の客 1 人）。
     *
     * @param names      主档の氏名と控えの氏名
     * @param addresses  主档の住所と控えの住所（どれか 1 つが似ていればよい）
     * @param birthDates 控えの生年月日（控えが無ければ空）
     * @param documents  控え（番号の食い違いを見る）
     */
    public record PlateCandidate(List<String> names, List<String> addresses, List<LocalDate> birthDates,
                                 List<Stored> documents) {
        public PlateCandidate {
            names = names == null ? List.of() : names.stream().filter(n -> n != null && !n.isBlank()).toList();
            addresses = addresses == null ? List.of() : addresses.stream().filter(a -> a != null && !a.isBlank()).toList();
            birthDates = birthDates == null ? List.of() : birthDates.stream().filter(b -> b != null).toList();
            documents = documents == null ? List.of() : List.copyOf(documents);
        }
    }

    /**
     * 🔴 <b>車号の補助</b>（大王 2026-09-27 14:1x「智能的结合车号，加姓名、或姓、或名，再加上地址的相似度，
     * 来判断就是同一个人，然后把电话和职业等老客户信息带出来」）。
     *
     * <p>生年月日が読めない・控えが無い老客（Excel 以来の客の多く）は {@link #match} に届かない。そこで
     * <b>同じ車号の客</b>（候補の絞り込みは呼び出し側）のうち、次を<b>両方</b>満たす人を同じ人とみなす:</p>
     * <ol>
     *   <li>氏名の部分一致（短い方が 2 字以上か、姓・名そのもの）<b>または</b>姓か名が一致</li>
     *   <li>住所（主档か控えのどれか）が半分以上似ている（Dice ≥ 0.5）</li>
     * </ol>
     * <p>ただし<b>証件がはっきり別人を指す</b>ときは当てない: 生年月日が読めてその人の控えのどれとも違う／
     * 同じ種類の証件で番号が読めて食い違う。使い道は<b>電話・職業の回填だけ</b>（住所・車牌は証件の一意照合だけ・
     * 裁定 09-25/26）。複数の候補に当たったら呼び出し側が何も出さない。</p>
     */
    public static boolean samePersonByPlate(Probe probe, PlateCandidate candidate) {
        if (probe == null || candidate == null) return false;
        if (probe.birthDate() != null && !candidate.birthDates().isEmpty()
                && !candidate.birthDates().contains(probe.birthDate())) return false;
        DocKey read = docKey(probe.docNo(), probe.docType());
        if (read != null) {
            for (Stored doc : candidate.documents()) {
                DocKey stored = docKey(doc.docNo(), doc.docType());
                if (stored != null && stored.kind() == read.kind() && !stored.key().equals(read.key())) return false;
            }
        }
        boolean addressSimilar = candidate.addresses().stream()
                .anyMatch(a -> addressSimilarity(probe.address(), a) >= ADDRESS_THRESHOLD);
        if (!addressSimilar) return false;
        for (String storedName : candidate.names()) {
            String storedKey = nameKey(storedName);
            if (storedKey.isEmpty()) continue;
            List<String> storedTokens = tokens(storedName);
            for (String name : probe.names()) {
                if (!usableName(name)) continue;
                String key = nameKey(name);
                if (key.contains(storedKey) || storedKey.contains(key)) {
                    String shorter = key.length() <= storedKey.length() ? key : storedKey;
                    if (shorter.length() >= 2 || storedTokens.contains(shorter)) return true;
                }
                if (sharesSurnameOrGivenName(name, key, storedTokens)) return true;
            }
        }
        return false;
    }

    /**
     * 住所の似かた。文字 2-gram の Dice 係数（0〜1）。正規化（NFKC・空白を落とす・ダッシュ類を揃える）してから比べる。
     * どちらかが空・1 字なら 0。
     */
    public static double addressSimilarity(String a, String b) {
        String x = addressKey(a);
        String y = addressKey(b);
        if (x.length() < 2 || y.length() < 2) return 0;
        Map<String, Integer> grams = new HashMap<>();
        for (int i = 0; i + 1 < x.length(); i++) grams.merge(x.substring(i, i + 2), 1, Integer::sum);
        int common = 0;
        for (int i = 0; i + 1 < y.length(); i++) {
            String g = y.substring(i, i + 2);
            Integer left = grams.get(g);
            if (left != null && left > 0) {
                common++;
                grams.put(g, left - 1);
            }
        }
        return 2.0 * common / ((x.length() - 1) + (y.length() - 1));
    }

    // ================================================================

    private static final String MY_NUMBER = "マイナンバーカード";
    private static final Pattern LICENSE = Pattern.compile("\\d{12}");
    private static final Pattern RESIDENCE_CARD = Pattern.compile("[A-Z]{2}\\d{8}[A-Z]{2}");
    private static final Pattern PASSPORT = Pattern.compile("[A-Z]{1,2}\\d{7}");

    /** 番号の形から分かる証件の種類。OCR の種類名と控えの種類名の書き方に頼らない（形は必ず一致する） */
    enum DocKind { LICENSE, RESIDENCE_CARD, PASSPORT }

    /** 比べる鍵。免許証は<b>前 11 桁</b>（12 桁目は再交付の回数で、再交付すると変わる。更新では変わらない） */
    record DocKey(DocKind kind, String key) {}

    /**
     * 照合に使える番号の鍵。形が合わない番号（読み崩れ）とマイナンバー（番号法・保存しない約束）は null。
     *
     * <p>検査数字は見ない —— 免許証番号の検査数字の算法は公開資料で確かめられていない。代わりに
     * <b>形</b>で読み崩れを落とし、<b>一致</b>と<b>生年月日の一致</b>を重ねる（読み違えた番号が、
     * 同じ生年月日の別人の控えの番号と偶然一致する確率は無視できる）。旅券は解析器が MRZ の検査数字で
     * 既に落としている。</p>
     */
    static DocKey docKey(String docNo, String docType) {
        if (docNo == null || MY_NUMBER.equals(docType)) return null;
        String n = Normalizer.normalize(docNo, Normalizer.Form.NFKC)
                .toUpperCase(Locale.ROOT).replaceAll("[^0-9A-Z]", "");
        if (LICENSE.matcher(n).matches()) return new DocKey(DocKind.LICENSE, n.substring(0, 11));
        if (RESIDENCE_CARD.matcher(n).matches()) return new DocKey(DocKind.RESIDENCE_CARD, n);
        if (PASSPORT.matcher(n).matches()) return new DocKey(DocKind.PASSPORT, n);
        return null;
    }

    /**
     * 本次の証件と、ある客の控えが<b>硬く食い違う</b>（＝明らかな別人）か。生年月日が両方に在って違う、
     * または同じ種類の証件で番号が両方読めて違う（{@link #match} の「同種で番号が違えば別人」と同じ口径・マイナンバーは比べない）。
     * どちらかが欠けているだけなら食い違いではない（決められない）。P0 A の「同じ方」で虚偽記載を作らないための門（A 審 P1-①）。
     */
    public static boolean hardConflict(Probe probe, LocalDate storedBirth, String storedDocNo, String storedDocType) {
        if (probe == null) return false;
        if (probe.birthDate() != null && storedBirth != null && !probe.birthDate().equals(storedBirth)) return true;
        DocKey a = docKey(probe.docNo(), probe.docType());
        DocKey b = docKey(storedDocNo, storedDocType);
        return a != null && b != null && a.kind() == b.kind() && !a.key().equals(b.key());
    }

    /**
     * 証件番号だけから作る照合の鍵（{@link #docKey} と同じ規則・マイナンバーと読み崩れは null）。
     * 口コミのお願いで「同じ人に前に頼んだか」を見るのに使う。応答へは出さない。
     */
    public static String documentKey(String docNo, String docType) {
        DocKey key = docKey(docNo, docType);
        return key == null ? null : key.kind() + ":" + key.key();
    }

    /** Internal lookup/transaction key; shares the same number rules as matching, never a response field. */
    public static String stableDocumentNumber(Probe probe) {
        DocKey key=probe==null ? null : docKey(probe.docNo(),probe.docType());
        return key==null ? null : key.key();
    }

    /** 氏名として使える読みか: 数字と記号を落とした後に文字が残る（「55」「)」のような屑を落とす） */
    private static boolean usableName(String name) {
        return !nameKey(name).isEmpty();
    }

    private static boolean sharesSurnameOrGivenName(String rawName, String key, List<String> storedTokens) {
        if (storedTokens.size() < 2) return false;
        String surname = storedTokens.getFirst();
        String given = storedTokens.getLast();
        List<String> own = tokens(rawName);
        if (own.size() >= 2) {
            return own.getFirst().equals(surname) || own.getLast().equals(given);
        }
        // 空白の無い読み（「栗正通」）は前後で見る
        return key.startsWith(surname) || key.endsWith(given);
    }

    private static final Pattern SPACES = Pattern.compile("[\\s　]+");
    private static final Pattern DASHES = Pattern.compile("[\\-‐‑‒–—―−ーｰ－]");

    /**
     * 氏名の照合キー: NFKC → 既存の identityKey（記号・登録番号の屑・空白）→ 旧字体を新字体へ →
     * <b>文字以外（数字・括弧など）を落とす</b>。OCR は氏名の行に生年月日の行を繋げて返すことがある
     * （「栗 正道 昭和50年01月01日生」）—— 数字ごと捨てると当たるはずの読みまで捨ててしまうので、落とすのは数字の方。
     */
    public static String nameKey(String name) {
        if (name == null) return "";
        String n = Normalizer.normalize(name, Normalizer.Form.NFKC);
        String k = toNewForm(JapaneseNameNormalizer.identityKey(n));
        StringBuilder out = new StringBuilder(k.length());
        for (int i = 0; i < k.length(); i++) {
            char c = k.charAt(i);
            if (Character.isLetter(c)) out.append(c);
        }
        return out.toString();
    }

    /**
     * 🔴 客が平板に書いた氏名が、証件の氏名と<b>同じ全名</b>か（大王 2026-10-11「姓名必须和证件相同」）。
     *
     * <p>両方を NFKC にしてから、OCR が氏名の行に繋げて返す生年月日（「栗 正道 昭和50年01月01日生」）を落とし、
     * そのあと {@link #nameKey} で比べる: 空白の有無・全角半角・旧字体（邉/邊→辺、髙→高 など）は同じと見る。
     * ローマ字は大文字小文字を問わない。姓だけ・名だけ（「渡辺」）は別人扱い —— 部分一致にしない。
     * どちらかが空なら偽（呼ぶ側が「証件に氏名が読めていない」ときは比べない）。</p>
     *
     * <p>⚠️ 生年月日を落とすのは<b>ここだけ</b>。{@link #nameKey} 自体は変えない（照合の他の道でも使っている）。
     * 規則は平板の前端と同じ 2 つ（和暦・西暦）。</p>
     */
    public static boolean sameFullName(String a, String b) {
        String x = nameKey(withoutBirthDate(a)).toUpperCase(Locale.ROOT);
        String y = nameKey(withoutBirthDate(b)).toUpperCase(Locale.ROOT);
        return !x.isEmpty() && x.equals(y);
    }

    /**
     * 証件OCRの氏名を「保存する名前」に整える: 氏名の行に混ざった生年月日を落とし、空白を 1 つの半角空白にする。
     * 文字そのもの（全半角の記号・旧字体）は変えない（証件に書かれたとおりを統一名にするため）。
     */
    public static String cleanedDocumentName(String raw) {
        if (raw == null) return "";
        String nk = Normalizer.normalize(raw, Normalizer.Form.NFKC);
        String base = BIRTH_DATE_IN_NAME.matcher(nk).find() ? BIRTH_DATE_IN_NAME.matcher(nk).replaceAll("") : raw;
        return SPACES.matcher(base).replaceAll(" ").strip();
    }

    /** 氏名の行に混ざった生年月日（和暦／西暦）。前端（平板の確認頁）と同じ規則 */
    private static final Pattern BIRTH_DATE_IN_NAME = Pattern.compile(
            "(明治|大正|昭和|平成|令和|[MTSHR])\\s*\\d{1,2}\\s*年\\s*\\d{1,2}\\s*月\\s*\\d{1,2}\\s*日\\s*生?"
                    + "|\\d{4}\\s*年\\s*\\d{1,2}\\s*月\\s*\\d{1,2}\\s*日\\s*生?");

    private static String withoutBirthDate(String name) {
        if (name == null) return null;
        return BIRTH_DATE_IN_NAME.matcher(Normalizer.normalize(name, Normalizer.Form.NFKC)).replaceAll("");
    }

    private static List<String> tokens(String name) {
        if (name == null) return List.of();
        String n = Normalizer.normalize(name, Normalizer.Form.NFKC).strip();
        List<String> out = new ArrayList<>();
        for (String t : SPACES.split(n)) {
            String k = toNewForm(JapaneseNameNormalizer.identityKey(t));
            if (!k.isEmpty()) out.add(k);
        }
        return out;
    }

    private static String addressKey(String address) {
        if (address == null) return "";
        String a = Normalizer.normalize(address, Normalizer.Form.NFKC);
        a = SPACES.matcher(a).replaceAll("");
        return DASHES.matcher(a).replaceAll("-");
    }

    /** 氏名に出る旧字体・異体字 → 新字体（照合のためだけ。保存する値は変えない） */
    static final Map<Character, Character> OLD_TO_NEW = Map.ofEntries(
            Map.entry('髙', '高'), Map.entry('﨑', '崎'), Map.entry('嵜', '崎'), Map.entry('邊', '辺'),
            Map.entry('邉', '辺'), Map.entry('齋', '斎'), Map.entry('齊', '斉'), Map.entry('澤', '沢'),
            Map.entry('濱', '浜'), Map.entry('廣', '広'), Map.entry('櫻', '桜'), Map.entry('國', '国'),
            Map.entry('德', '徳'), Map.entry('瀨', '瀬'), Map.entry('藏', '蔵'), Map.entry('惠', '恵'),
            Map.entry('條', '条'), Map.entry('壽', '寿'), Map.entry('眞', '真'), Map.entry('嶋', '島'),
            Map.entry('冨', '富'), Map.entry('淺', '浅'), Map.entry('實', '実'), Map.entry('黑', '黒'),
            Map.entry('關', '関'), Map.entry('榮', '栄'), Map.entry('靜', '静'), Map.entry('豐', '豊'),
            Map.entry('龜', '亀'), Map.entry('學', '学'), Map.entry('圓', '円'), Map.entry('會', '会'));

    private static String toNewForm(String s) {
        StringBuilder out = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            out.append(OLD_TO_NEW.getOrDefault(c, c));
        }
        return out.toString();
    }

    /**
     * 🔴 <b>以前のお客様（Excel 時代・姓だけ）と今回の証件の氏名が同じ人を指し得るか</b>（大王 2026-09-29）。
     * 本番の老客の多くは主档に「車号＋姓」しか無く（例: 3456・佐藤）、証件の全名（佐藤 祥泰）と完全一致しない。
     *
     * <p>正規化した主档の氏名が、今回の氏名の<b>先頭</b>と一致するときだけ真（姓が先に来る）。
     * 部分一致にしない —— 「林」と「小林 太郎」を同じ人にしない。主档のほうが長い（今回の読みが欠けた）ときも偽 ——
     * 転記で全名を姓へ縮めてしまうため。</p>
     *
     * <p>🔴 今回の氏名が空白で姓と名に分かれているときは、主档が<b>姓の 1 語まるごと</b>か全名に等しいときだけ真（A 審 2026-10-12）。
     * 先頭一致だけだと「林」と「林田 太郎」を同じ人にしてしまう。区切りの無い読み（「林田太郎」）は姓の境目が判らないので先頭一致で残す。</p>
     */
    public static boolean legacyNameCompatible(String stored, String scanned) {
        String a = foldedIdentityKey(stored);
        String b = foldedIdentityKey(scanned);
        if (a.isEmpty() || b.isEmpty() || !b.startsWith(a)) return false;
        String surname = CounterSurname.firstWord(scanned);
        if (surname == null || a.equals(b) || a.equals(foldedIdentityKey(surname))) return true;
        // 主档も姓と名に分かれているときは、姓（最初の語）が同じで、証件の名が主档の名で始まれば同じ人
        // （「佐藤 祥」と「佐藤 祥泰」・A 審 #798 CI）。姓が違えば偽のまま（「林 太」と「林田 太郎」）
        String storedSurname = CounterSurname.firstWord(stored);
        if (storedSurname == null || !foldedIdentityKey(storedSurname).equals(foldedIdentityKey(surname))) return false;
        String storedGiven = foldedIdentityKey(stored.strip().substring(storedSurname.length()));
        String scannedGiven = foldedIdentityKey(scanned.strip().substring(surname.length()));
        return !storedGiven.isEmpty() && scannedGiven.startsWith(storedGiven);
    }

    /**
     * 🔴 識別キー（空白・全半角は {@link JapaneseNameNormalizer#identityKey} の口径）に<b>異体字の折り畳み</b>を足したもの
     * （大王 2026-10-11「异体字＝同一人」: 渡辺／渡邉／渡邊・高／髙・崎／﨑）。対照表は {@link #nameKey} と同じ 1 つ（{@code toNewForm}）。
     * NFKC は掛けない（全半角の口径を変えない）。老客（姓だけ）と「車号＋姓」の比較が使う。
     */
    public static String foldedIdentityKey(String name) {
        return toNewForm(JapaneseNameNormalizer.identityKey(name));
    }
}
