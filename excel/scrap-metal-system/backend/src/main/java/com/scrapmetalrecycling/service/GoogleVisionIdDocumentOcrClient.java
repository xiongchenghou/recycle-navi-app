package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.IdCardOrientation;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.util.JapaneseIdTextParser;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/**
 * Google Cloud Vision で身分証を読む（V92）。
 *
 * <p>Vision の {@code DOCUMENT_TEXT_DETECTION} は<b>文字列しか返さない</b>ので、
 * 項目への振り分けは {@link JapaneseIdTextParser}（臨時）が担う。
 * {@code com.google.*} の SDK は入れない —— 呼ぶのは REST 1 本、JDK の
 * {@link HttpClient} で足りる（依存を増やさない）。</p>
 *
 * <h2>データ越境</h2>
 * <p>Vision は日本国内リージョンに置けない（US/EU）。個人情報保護法の域外第三者提供に当たる旨は
 * 大王へ告知済みで、2026-09-14 の裁定「能接受、這個隨我心意、沒有什麼數據能不能出國這個事情」により
 * 考慮しない（42-3 と同じ扱い）。</p>
 *
 * <p>ログに残すのは所要時間・HTTP 状態・文字数だけ。<b>氏名・住所・番号は 1 文字も書かない。</b></p>
 */
@Service
@Slf4j
public class GoogleVisionIdDocumentOcrClient implements IdDocumentOcrClient {

    public static final String ID = "google";

    private static final ObjectMapper JSON = new ObjectMapper();

    private final String apiKey;
    private final String endpoint;
    private final Duration timeout;
    private volatile HttpClient http;

    public GoogleVisionIdDocumentOcrClient(
            @Value("${app.id-document.ocr.google.api-key:}") String apiKey,
            @Value("${app.id-document.ocr.google.endpoint:https://vision.googleapis.com/v1/images:annotate}")
            String endpoint,
            @Value("${app.id-document.ocr.timeout-seconds:60}") int timeoutSeconds) {
        this.apiKey = apiKey;
        this.endpoint = endpoint;
        this.timeout = Duration.ofSeconds(timeoutSeconds);
    }

    @Override
    public boolean isConfigured() {
        return apiKey != null && !apiKey.isBlank();
    }

    @Override
    public String providerId() {
        return ID;
    }

    @Override
    public Optional<OcrFields> extract(byte[] imageBytes, String mime) {
        String body = annotate(imageBytes);
        return body == null ? Optional.empty() : parseResponse(body);
    }

    /**
     * 天地を<b>Vision の語の枠から</b>決める（大王 2026-09-27 朝「给我的是倒过来的…摆正」）。
     *
     * <p>1 枚目（保存してあるそのままの絵）を読み、{@link IdCardOrientation} が倒立と言えば
     * 2 枚目（180 度回した絵）を読み直して、その項目と「1 枚目は 180 度回すと正立」を返す。
     * 呼び出し側（{@code IdDocumentOcrService}）がそれを見て控えの画像を回して残す ——
     * 受付条の写し・拡大・本人確認書の PDF は同じ 1 枚を見るので全部そろう。
     * 正立なら 1 回で終わる（読み直しの費用は倒立のときだけ）。</p>
     */
    @Override
    public Optional<OcrFields> extractOriented(List<byte[]> candidates, String mime) {
        if (candidates == null || candidates.isEmpty()) return Optional.empty();
        String first = annotate(candidates.get(0));
        if (first == null) return Optional.empty();
        int rotation = orientationOf(first);
        if (rotation == 180 && candidates.size() > 1) {
            String turned = annotate(candidates.get(1));
            Optional<OcrFields> upright = turned == null ? Optional.empty() : parseResponse(turned);
            if (upright.isPresent() && upright.get().isReadable()) return upright.map(f -> withRotation(f, 180));
        }
        return parseResponse(first).map(f -> withRotation(f, rotation));
    }

    private static int orientationOf(String body) {
        try {
            return IdCardOrientation.uprightRotationCw(JSON.readTree(body).path("responses").path(0));
        } catch (Exception e) {
            return 0;   // 読めない応答で回さない
        }
    }

    private static OcrFields withRotation(OcrFields f, int rotation) {
        return new OcrFields(f.name(), f.address(), f.birthDate(), f.docNo(), f.expiresOn(), f.docType(),
                f.isReadable(), f.notes(), f.companyName(), f.contactName(), f.phone(), rotation);
    }

    /** 1 枚を Vision へ送り、応答の本文を返す。失敗は null（試験はここを差し替える） */
    String annotate(byte[] imageBytes) {
        return annotate(imageBytes, false);
    }

    /** 氏名の手書きだけを読む。証件解析・保存・自動再試行は行わない。 */
    public Optional<String> extractHandwrittenName(byte[] imageBytes) {
        return parseHandwrittenName(annotate(imageBytes, true));
    }

    private String annotate(byte[] imageBytes, boolean handwriting) {
        if (!isConfigured() || imageBytes == null || imageBytes.length == 0) {
            return null;
        }
        long startedAt = System.currentTimeMillis();
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(endpoint))
                    .timeout(timeout)
                    .header("Content-Type", "application/json; charset=utf-8")
                    .header("X-Goog-Api-Key", apiKey)
                    .POST(HttpRequest.BodyPublishers.ofString(
                            handwriting ? handwritingRequestBody(imageBytes) : requestBody(imageBytes), StandardCharsets.UTF_8))
                    .build();
            HttpResponse<String> response = client().send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                // 本文は残さない —— エラー本文にも画像由来の断片が混ざりうる
                log.warn("id-document OCR (google) http={} elapsedMs={}",
                        response.statusCode(), System.currentTimeMillis() - startedAt);
                return null;
            }
            log.info("id-document OCR (google) elapsedMs={}", System.currentTimeMillis() - startedAt);
            return response.body();
        } catch (Exception e) {
            // InterruptedException も含めて握る —— 呼び出し側は結末を FAILED に落とすだけでよい
            if (e instanceof InterruptedException) Thread.currentThread().interrupt();
            log.error("id-document OCR (google) failed type={} elapsedMs={}",
                    e.getClass().getSimpleName(), System.currentTimeMillis() - startedAt);
            return null;
        }
    }

    /** {@code images:annotate} の本文。日本語を明示しないと縦書き・混在で拾い損ねる。 */
    static String requestBody(byte[] imageBytes) {
        return requestBody(imageBytes, false);
    }

    static String handwritingRequestBody(byte[] imageBytes) {
        return requestBody(imageBytes, true);
    }

    private static String requestBody(byte[] imageBytes, boolean handwriting) {
        ObjectNode root = JSON.createObjectNode();
        ObjectNode req = root.putArray("requests").addObject();
        req.putObject("image").put("content", Base64.getEncoder().encodeToString(imageBytes));
        req.putArray("features").addObject().put("type", "DOCUMENT_TEXT_DETECTION");
        var hints = req.putObject("imageContext").putArray("languageHints").add("ja");
        if (handwriting) hints.add("en");
        return root.toString();
    }

    static Optional<String> parseHandwrittenName(String body) {
        if (body == null) return Optional.empty();
        try {
            JsonNode response = JSON.readTree(body).path("responses").path(0);
            if (response.has("error")) return Optional.empty();
            String text = response.path("fullTextAnnotation").path("text").asText("")
                    .replaceAll("[\\p{Cc}\\p{Z}\\s]+", " ").strip();
            return text.isEmpty() || text.length() > 100 ? Optional.empty() : Optional.of(text);
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    /**
     * 応答から文字列を取り出し、解析器へ渡す。
     *
     * @return 応答に {@code error} が在る／文字が無い → empty。
     *         文字はあるが項目が取れない → {@code isReadable=false} の値（解析器の契約）。
     */
    static Optional<OcrFields> parseResponse(String body) {
        try {
            JsonNode root = JSON.readTree(body);
            JsonNode first = root.path("responses").path(0);
            if (first.isMissingNode() || first.has("error")) {
                log.warn("id-document OCR (google) response carried an error code={}",
                        first.path("error").path("code").asText("?"));
                return Optional.empty();
            }
            String text = layoutText(first);
            if (text == null || text.isBlank()) {
                return Optional.empty();
            }
            log.info("id-document OCR (google) text chars={}", text.length());
            AddressLayout address = addressLayout(first);
            return JapaneseIdTextParser.parse(text).map(f -> address.hasLabel()
                    ? new OcrFields(f.name(), address.value(), f.birthDate(), f.docNo(), f.expiresOn(),
                            f.docType(), f.isReadable(), f.notes(), f.companyName(), f.contactName(), f.phone(),
                            f.uprightRotationCw()) : f);
        } catch (Exception e) {
            log.warn("id-document OCR (google) response could not be parsed type={}",
                    e.getClass().getSimpleName());
            return Optional.empty();
        }
    }

    // ================================================================
    // 版面から空白を復元する
    // ================================================================

    /**
     * 隣り合う語の<b>すき間が字送りの {@value #WIDE_GAP_RATIO} 倍を超えたら空白</b>とみなす。
     *
     * <p>0.6〜1.0 のどこでも本番の実カード 9 枚は同じ答えになる（2026-09-18 実測）。
     * 0.5 まで下げると名が 1 字ずつ割れ、1.2 まで上げると姓と名がくっつく。</p>
     */
    static final double WIDE_GAP_RATIO = 0.8;

    /** 1 語（Vision の word）。x は画素。 */
    private record Word(String text, int x0, int x1, int y0, int y1,
                        boolean breakSpace, boolean endsLine) {}

    /**
     * 応答の文字を取り出す。<b>{@code fullTextAnnotation.text} をそのまま使わない。</b>
     *
     * <p>Vision の空白は Latin 向けに調整されていて、免許証のような字送りの広い和文では
     * 当てにならない —— 実カード 9 枚で、姓と名の間（版面では字送りの 2 倍以上あく）を空白にしない一方、
     * 町名と番地の間（ほとんどあいていない）には空白を入れていた。
     * どちらも<b>すき間の幅を測れば分かる</b>ので、行ごとに字送りを出して測り直す。</p>
     *
     * <p>ラテン文字を含む行だけは Vision の判定に従う（英単語の区切りは向こうが正しい）。
     * 座標が無い・字送りが出せない応答は {@code fullTextAnnotation.text} へ落とす。</p>
     */
    static String layoutText(JsonNode first) {
        JsonNode annotation = first.path("fullTextAnnotation");
        String plain = annotation.path("text").asText(null);
        List<Word> words = new ArrayList<>();
        for (JsonNode page : annotation.path("pages")) {
            for (JsonNode block : page.path("blocks")) {
                for (JsonNode paragraph : block.path("paragraphs")) {
                    for (JsonNode word : paragraph.path("words")) {
                        Word w = toWord(word);
                        if (w == null) return plain;   // 座標が読めない応答は触らない
                        words.add(w);
                    }
                }
            }
        }
        if (words.isEmpty()) return plain;

        StringBuilder out = new StringBuilder();
        List<Word> line = new ArrayList<>();
        for (Word w : words) {
            line.add(w);
            if (!w.endsLine()) continue;
            appendLine(out, line);
            line.clear();
        }
        if (!line.isEmpty()) appendLine(out, line);
        return out.toString();
    }

    private static Word toWord(JsonNode word) {
        StringBuilder text = new StringBuilder();
        for (JsonNode symbol : word.path("symbols")) {
            text.append(symbol.path("text").asText(""));
        }
        if (text.isEmpty()) return null;
        JsonNode symbols = word.path("symbols");
        String brk = symbols.path(symbols.size() - 1)
                .path("property").path("detectedBreak").path("type").asText("");
        JsonNode vertices = word.path("boundingBox").path("vertices");
        if (!vertices.isArray() || vertices.isEmpty()) return null;
        int x0 = Integer.MAX_VALUE;
        int x1 = Integer.MIN_VALUE;
        int y0 = Integer.MAX_VALUE;
        int y1 = Integer.MIN_VALUE;
        for (JsonNode v : vertices) {
            int x = v.path("x").asInt(0);
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x);
            y0 = Math.min(y0, v.path("y").asInt(0));
            y1 = Math.max(y1, v.path("y").asInt(0));
        }
        boolean endsLine = "LINE_BREAK".equals(brk) || "EOL_SURE_SPACE".equals(brk);
        boolean breakSpace = "SPACE".equals(brk) || "SURE_SPACE".equals(brk) || "EOL_SURE_SPACE".equals(brk);
        return new Word(text.toString(), x0, x1, y0, y1, breakSpace, endsLine);
    }

    private record AddressLayout(boolean hasLabel, String value) {}
    private record AddressLabel(Word box, List<Word> inline, List<Word> source) {}

    /**
     * Vision は左の「住所」「交付」を先に、右の値を別ブロックで返すことがある。
     * 住所だけを同じ紙面の行へ結び直す。姓名・番号などの既存の読み順は変更しない。
     * 折り返しは同じ値の列で連続する行だけ、次の項目ラベル／日付で必ず止める。
     */
    private static AddressLayout addressLayout(JsonNode first) {
        AddressLayout absent = new AddressLayout(false, null);
        if (IdCardOrientation.uprightRotationCw(first) == 180) return absent;
        AddressLabel label = null;
        List<List<Word>> addressPage = null;
        for (JsonNode page : first.path("fullTextAnnotation").path("pages")) {
            List<List<Word>> lines = new ArrayList<>();
            for (JsonNode block : page.path("blocks")) {
                for (JsonNode paragraph : block.path("paragraphs")) {
                    List<Word> line = new ArrayList<>();
                    for (JsonNode node : paragraph.path("words")) {
                        Word word = toWord(node);
                        if (word == null || word.y1() <= word.y0()) return absent;
                        if (!line.isEmpty() && !sameRow(bounds(line), word)) {
                            lines.add(List.copyOf(line));
                            line.clear();
                        }
                        line.add(word);
                        if (word.endsLine()) {
                            lines.add(List.copyOf(line));
                            line.clear();
                        }
                    }
                    if (!line.isEmpty()) lines.add(List.copyOf(line));
                }
            }
            for (List<Word> line : lines) {
                AddressLabel found = addressLabel(line);
                if (found == null) continue;
                // 複数の住所欄を勝手に選ばない（裏面や複数カード等）。
                if (label != null) return new AddressLayout(true, null);
                for (int i = 1; i < line.size(); i++) {
                    if (addressLabel(line.subList(i, line.size())) != null)
                        return new AddressLayout(true, null);
                }
                label = found;
                addressPage = lines;
            }
        }
        if (label == null) return absent;

        Word box = label.box();
        int boundary = Integer.MAX_VALUE;
        List<Word> firstLine = new ArrayList<>(label.inline());
        for (List<Word> line : addressPage) {
            if (line == label.source()) continue;
            Word region = bounds(line);
            if (JapaneseIdTextParser.isAddressFieldBoundary(lineText(line)) && !sameRow(box, region)) {
                // 左の項目列だけを硬い下端にする。値列で「有効」「ハイツ」と割れた建物名は
                // 同じ行をつなぎ直した後に判定する（ラベル語だけを削らない）。
                if (region.y0() >= box.y1() && region.x0() <= box.x1())
                    boundary = Math.min(boundary, region.y0());
                continue;
            }
            if (region.x0() >= box.x1() && sameRow(box, region)) firstLine.addAll(line);
        }
        // ラベルと値が上下に刷られているカードも、直近の一行だけを候補にする。
        if (firstLine.isEmpty()) {
            int firstY = Integer.MAX_VALUE;
            for (List<Word> line : addressPage) {
                Word region = bounds(line);
                if (line == label.source() || region.x0() < box.x0() || region.y0() < box.y1()
                        || region.y1() > boundary || region.y0() - box.y1() > 1.5 * height(box)
                        || JapaneseIdTextParser.isAddressFieldBoundary(lineText(line))) continue;
                if (region.y0() < firstY) {
                    firstY = region.y0();
                    firstLine.clear();
                    firstLine.addAll(line);
                } else if (sameRow(bounds(firstLine), region)) firstLine.addAll(line);
            }
        }
        if (firstLine.isEmpty()) return new AddressLayout(true, null);
        firstLine = connectedAddressWords(firstLine);
        String value = JapaneseIdTextParser.addressValue(lineText(firstLine));
        if (value == null) return new AddressLayout(true, null);

        Word previous = bounds(firstLine);
        int valueX = previous.x0();
        List<List<Word>> continuations = new ArrayList<>(addressPage);
        continuations.sort(Comparator.comparingInt(line -> bounds(line).y0()));
        List<List<Word>> rows = new ArrayList<>();
        for (List<Word> line : continuations) {
            Word region = bounds(line);
            if (line == label.source() || sameRow(previous, region) || region.y0() < previous.y0()
                    || region.x0() < valueX - height(previous) / 2) continue;
            if (!rows.isEmpty() && sameRow(bounds(rows.getLast()), region)) rows.getLast().addAll(line);
            else rows.add(new ArrayList<>(line));
        }
        for (List<Word> line : rows) {
            line = connectedAddressWords(line);
            Word region = bounds(line);
            if (line == label.source() || sameRow(previous, region) || region.y0() < previous.y0()
                    || region.x0() < valueX - height(previous) / 2) continue;
            if (region.y1() > boundary || region.y0() - previous.y1() > 0.75 * height(previous)) break;
            String continuation = JapaneseIdTextParser.addressValue(lineText(line));
            if (continuation == null) break;
            value += " " + continuation;
            previous = region;
        }
        return new AddressLayout(true, value);
    }

    private static AddressLabel addressLabel(List<Word> line) {
        for (String label : List.of("住居地", "住所")) {
            String prefix = "";
            for (int i = 0; i < line.size(); i++) {
                Word word = line.get(i);
                String part = word.text().replaceAll("\\s+", "");
                String before = prefix;
                prefix += part;
                if (prefix.length() < label.length()) continue;
                if (!prefix.startsWith(label)) break;
                int consumed = label.length() - before.length();
                int edge = word.x0() + (word.x1() - word.x0()) * consumed / part.length();
                Word first = line.get(0);
                Word box = new Word(label, first.x0(), edge, first.y0(), word.y1(), false, true);
                List<Word> inline = new ArrayList<>();
                if (consumed < part.length()) {
                    // 通常は label と value は別語。単一語なら既存の空白を失わせない。
                    int cut = 0, characters = 0;
                    while (cut < word.text().length() && characters < consumed) {
                        if (!Character.isWhitespace(word.text().charAt(cut))) characters++;
                        cut++;
                    }
                    String tail = word.text().substring(cut).strip();
                    inline.add(new Word(tail, edge, word.x1(), word.y0(), word.y1(),
                            word.breakSpace(), word.endsLine()));
                }
                inline.addAll(line.subList(i + 1, line.size()));
                return new AddressLabel(box, inline, line);
            }
        }
        return null;
    }

    /**
     * 同じ高さでも別の列まで連結しない。文字幅に比べて三字以上空く境目は別欄として止める。
     * ピクセル固定値や住所の長さによる上限は設けない（大きさ・長い建物名に依存しない）。
     */
    private static List<Word> connectedAddressWords(List<Word> words) {
        List<Word> sorted = new ArrayList<>(words);
        sorted.sort(Comparator.comparingInt(Word::x0));
        List<Word> connected = new ArrayList<>();
        for (int i = 0; i < sorted.size(); i++) {
            Word word = sorted.get(i);
            if (!connected.isEmpty()) {
                // 「交付町」「有効ハイツ」の分割語は連結した尾部で判定し、ラベルだけを見て切らない。
                if (JapaneseIdTextParser.isAddressFieldBoundary(lineText(sorted.subList(i, sorted.size())))) break;
                Word previous = connected.getLast();
                double advance = Math.max(characterAdvance(previous), characterAdvance(word));
                if (word.x0() - previous.x1() > 3 * advance) break;
            }
            connected.add(word);
        }
        return connected;
    }

    private static double characterAdvance(Word word) {
        int characters = word.text().replaceAll("\\s+", "").length();
        return (double) (word.x1() - word.x0()) / Math.max(1, characters);
    }

    private static int height(Word word) { return word.y1() - word.y0(); }

    private static boolean sameRow(Word left, Word right) {
        int overlap = Math.min(left.y1(), right.y1()) - Math.max(left.y0(), right.y0());
        return overlap >= 0.5 * Math.min(height(left), height(right));
    }

    private static Word bounds(List<Word> line) {
        return new Word("", line.stream().mapToInt(Word::x0).min().orElseThrow(),
                line.stream().mapToInt(Word::x1).max().orElseThrow(),
                line.stream().mapToInt(Word::y0).min().orElseThrow(),
                line.stream().mapToInt(Word::y1).max().orElseThrow(), false, true);
    }

    private static String lineText(List<Word> line) {
        StringBuilder text = new StringBuilder();
        appendLine(text, line);
        return text.toString().strip();
    }

    /** 1 行分を書き出す。行末の改行も付ける。 */
    private static void appendLine(StringBuilder out, List<Word> line) {
        int chars = 0;
        for (Word w : line) chars += w.text().length();
        int span = line.get(line.size() - 1).x1() - line.get(0).x0();
        double pitch = chars > 0 ? (double) span / chars : 0;
        boolean latin = false;
        for (Word w : line) {
            for (int i = 0; i < w.text().length(); i++) {
                char c = w.text().charAt(i);
                if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')) latin = true;
            }
        }
        boolean measurable = pitch > 0 && !latin;
        for (int i = 0; i < line.size(); i++) {
            Word w = line.get(i);
            out.append(w.text());
            if (i + 1 >= line.size()) continue;
            int gap = line.get(i + 1).x0() - w.x1();
            boolean space = measurable ? gap > WIDE_GAP_RATIO * pitch : w.breakSpace();
            if (space) out.append(' ');
        }
        out.append('\n');
    }

    /** 初回呼び出しまで作らない（鍵が無い環境で無駄に接続を持たない） */
    private HttpClient client() {
        HttpClient local = http;
        if (local == null) {
            synchronized (this) {
                local = http;
                if (local == null) {
                    local = HttpClient.newBuilder().connectTimeout(timeout).build();
                    http = local;
                }
            }
        }
        return local;
    }
}
