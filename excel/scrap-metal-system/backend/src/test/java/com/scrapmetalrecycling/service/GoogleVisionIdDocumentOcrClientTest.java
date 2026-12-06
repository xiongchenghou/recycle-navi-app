package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Vision を叩かずに確かめられる部分だけ。HTTP の往復は本番実測（真カード各 3 枚）で見る。
 */
@DisplayName("Google Cloud Vision クライアント（V92）")
class GoogleVisionIdDocumentOcrClientTest {

    private static GoogleVisionIdDocumentOcrClient client(String key) {
        return new GoogleVisionIdDocumentOcrClient(key, "https://vision.invalid/annotate", 5);
    }

    @Test
    @DisplayName("鍵が空なら isConfigured=false、extract は通信せずに empty")
    void blankKeyIsNotConfigured() {
        GoogleVisionIdDocumentOcrClient c = client("  ");
        assertThat(c.isConfigured()).isFalse();
        assertThat(c.extract(new byte[]{1, 2, 3}, "image/jpeg")).isEmpty();
        assertThat(c.providerId()).isEqualTo("google");
    }

    @Test
    @DisplayName("鍵が在れば isConfigured=true（通信はしない）")
    void keyPresentIsConfigured() {
        assertThat(client("AIza-test").isConfigured()).isTrue();
    }

    @Test
    @DisplayName("本文: DOCUMENT_TEXT_DETECTION と languageHints=ja を必ず付ける")
    void requestBodyShape() {
        String body = GoogleVisionIdDocumentOcrClient.requestBody(new byte[]{9, 9});
        assertThat(body).contains("\"type\":\"DOCUMENT_TEXT_DETECTION\"");
        assertThat(body).contains("\"languageHints\":[\"ja\"]");
        assertThat(body).contains("\"content\":\"CQk=\"");
    }

    @Test
    @DisplayName("応答の fullTextAnnotation.text を解析器へ渡し、項目が返る")
    void parsesFullTextAnnotation() {
        String json = """
                {"responses":[{"fullTextAnnotation":{"text":"運転免許証\\n氏名 架空 太郎\\n生年月日 昭和45年3月1日\\n第 1234 5678 9012 号\\n"}}]}
                """;
        Optional<IdDocumentOcrClient.OcrFields> f = GoogleVisionIdDocumentOcrClient.parseResponse(json);
        assertThat(f).isPresent();
        assertThat(f.get().name()).isEqualTo("架空 太郎");
        assertThat(f.get().birthDate()).isEqualTo("1970-03-01");
        assertThat(f.get().docNo()).isEqualTo("123456789012");
    }

    @Test
    @DisplayName("ログに氏名・住所・番号を 1 文字も書かない（陽性対照: 文字数は書く）")
    void logsCarryCountsButNeverPii() {
        var logger = (ch.qos.logback.classic.Logger)
                org.slf4j.LoggerFactory.getLogger(GoogleVisionIdDocumentOcrClient.class);
        var appender = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        appender.start();
        logger.addAppender(appender);
        try {
            String json = """
                    {"responses":[{"fullTextAnnotation":{"text":"運転免許証\\n氏名 架空 太郎\\n住所 架空県架空市1-22-3\\n第 1234 5678 9012 号\\n"}}]}
                    """;
            assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(json)).isPresent();

            String allLogs = appender.list.stream()
                    .map(ch.qos.logback.classic.spi.ILoggingEvent::getFormattedMessage)
                    .reduce("", (a, b) -> a + "\n" + b);
            assertThat(allLogs).as("陽性対照: 何かは書いている").contains("chars=");
            assertThat(allLogs).doesNotContain("架空", "太郎", "架空県", "1234", "9012");
        } finally {
            logger.detachAppender(appender);
        }
    }

    @Nested
    @DisplayName("版面から空白を復元する（Vision の空白は和文で当てにならない）")
    class LayoutSpaces {

        private static final ObjectMapper OM = new ObjectMapper();

        /**
         * 1 語を組み立てる。{@code brk} は最後の字に付く break の型（空文字なら付けない）。
         * 座標は実カードの実測値と同じ縮尺で書く。
         */
        private static String word(String text, int x0, int x1, String brk) {
            StringBuilder symbols = new StringBuilder();
            for (int i = 0; i < text.length(); i++) {
                if (i > 0) symbols.append(',');
                symbols.append("{\"text\":\"").append(text.charAt(i)).append('"');
                if (i == text.length() - 1 && !brk.isEmpty()) {
                    symbols.append(",\"property\":{\"detectedBreak\":{\"type\":\"").append(brk).append("\"}}");
                }
                symbols.append('}');
            }
            return "{\"symbols\":[" + symbols + "],\"boundingBox\":{\"vertices\":["
                    + "{\"x\":" + x0 + ",\"y\":0},{\"x\":" + x1 + ",\"y\":0},"
                    + "{\"x\":" + x1 + ",\"y\":99},{\"x\":" + x0 + ",\"y\":99}]}}";
        }

        private static String response(String plainText, String... words) {
            return "{\"responses\":[{\"fullTextAnnotation\":{\"text\":\"" + plainText
                    + "\",\"pages\":[{\"blocks\":[{\"paragraphs\":[{\"words\":["
                    + String.join(",", words) + "]}]}]}]}}]}";
        }

        private static String layout(String json) throws Exception {
            return GoogleVisionIdDocumentOcrClient.layoutText(OM.readTree(json).path("responses").path(0));
        }

        @Test
        @DisplayName("姓と名の間: Vision が空白を落としても、すき間が広ければ空白を入れる")
        void wideGapBecomesSpace() throws Exception {
            // 実カードの実測値。姓→名 のすき間 180px、名の中は 91px（字幅は約 78px）
            String json = response("氏名 架空太郎",
                    word("氏名", 915, 1019, "SPACE"),
                    word("架", 1247, 1319, ""),
                    word("空", 1499, 1578, ""),
                    word("太郎", 1669, 1825, "LINE_BREAK"));
            assertThat(layout(json)).isEqualTo("氏名 架 空太郎\n");
        }

        @Test
        @DisplayName("番地の前: Vision が空白を入れても、すき間が狭ければ入れない")
        void narrowGapLosesTheSpace() throws Exception {
            // 実カードの実測値。町名→番地 のすき間 20px、番地→建物名 は 99px
            String json = response("住所 架空県架空市架空町 1-22-3 架空ガーデン",
                    word("住所", 888, 1004, "SPACE"),
                    word("架空県架空市架空", 1063, 1592, ""),
                    word("町", 1608, 1659, "SPACE"),
                    word("1-22-3", 1679, 2043, "SPACE"),
                    word("架空ガーデン", 2142, 2520, "LINE_BREAK"));
            assertThat(layout(json))
                    .as("番地はくっつけ、建物名の前だけ空ける")
                    .isEqualTo("住所 架空県架空市架空町1-22-3 架空ガーデン\n");
        }

        @Test
        @DisplayName("ラテン文字を含む行は Vision の判定に従う（英単語の区切りは向こうが正しい）")
        void latinLinesKeepVisionSpacing() throws Exception {
            String json = response("NAME KAKU TARO",
                    word("NAME", 100, 300, "SPACE"),
                    word("KAKU", 340, 540, "SPACE"),
                    word("TARO", 580, 780, "LINE_BREAK"));
            assertThat(layout(json)).isEqualTo("NAME KAKU TARO\n");
        }

        @Test
        @DisplayName("座標が無い応答は fullTextAnnotation.text へ落とす（勝手に組み直さない）")
        void fallsBackWhenGeometryIsMissing() throws Exception {
            String json = "{\"responses\":[{\"fullTextAnnotation\":{\"text\":\"氏名 架空 太郎\"}}]}";
            assertThat(layout(json)).isEqualTo("氏名 架空 太郎");
        }

        @Test
        @DisplayName("復元した空白は解析器まで届く（姓名の空白つきで name が返る）")
        void restoredSpaceReachesTheParser() {
            String json = response("運転免許証 氏名 架空太郎",
                    word("運転免許証", 100, 500, "LINE_BREAK"),
                    word("氏名", 915, 1019, "SPACE"),
                    word("架", 1247, 1319, ""),
                    word("空", 1499, 1578, ""),
                    word("太郎", 1669, 1825, "LINE_BREAK"));
            Optional<IdDocumentOcrClient.OcrFields> f =
                    GoogleVisionIdDocumentOcrClient.parseResponse(json);
            assertThat(f).isPresent();
            assertThat(f.get().name()).isEqualTo("架 空太郎");
        }
    }

    @Nested
    @DisplayName("住所: Vision のブロック順と紙面の項目順が違う場合")
    class AddressLayout {
        private final ObjectMapper mapper = new ObjectMapper();

        /** 架空資料。ブロック順は住所ラベル→交付ラベル→右側本文、座標は横書き。 */
        private String response(boolean valuePresent, boolean wraps) {
            var annotation = mapper.createObjectNode();
            annotation.put("text", "氏名 架空 太郎\n住所\n交付\n"
                    + (valuePresent ? "架空県架空市交付町1-2-3\n" : "")
                    + "令和3年4月5日\n番号 第123456789012号");
            var blocks = annotation.putArray("pages").addObject().putArray("blocks");
            line(blocks, 100, 20, "氏名 架空 太郎");
            line(blocks, 100, 100, "住所");
            line(blocks, 100, wraps ? 200 : 150, "交付");
            if (valuePresent) {
                line(blocks, 200, 100, "架空県架空市交付町1-2-3");
                if (wraps) line(blocks, 200, 140, "有効ハイツ301");
            }
            line(blocks, 200, wraps ? 200 : 150, "令和3年4月5日");
            line(blocks, 100, 300, "番号 第123456789012号");
            // 発行者の所在地は下部の別欄。住所が無いときの代用にしない。
            line(blocks, 100, 700, "架空県公安委員会架空市9-9-9");
            var root = mapper.createObjectNode();
            root.putArray("responses").addObject().set("fullTextAnnotation", annotation);
            return root.toString();
        }

        private void line(com.fasterxml.jackson.databind.node.ArrayNode blocks,
                          int x, int y, String text) {
            var word = blocks.addObject().putArray("paragraphs").addObject().putArray("words").addObject();
            var symbols = word.putArray("symbols");
            for (int i = 0; i < text.length(); i++) {
                var symbol = symbols.addObject().put("text", String.valueOf(text.charAt(i)));
                if (i == text.length() - 1)
                    symbol.putObject("property").putObject("detectedBreak").put("type", "LINE_BREAK");
            }
            var vertices = word.putObject("boundingBox").putArray("vertices");
            int right = x + text.length() * 20;
            vertices.addObject().put("x", x).put("y", y);
            vertices.addObject().put("x", right).put("y", y);
            vertices.addObject().put("x", right).put("y", y + 30);
            vertices.addObject().put("x", x).put("y", y + 30);
        }

        @Test
        void addressIsToTheRightOfItsLabelNotTheNextReturnedBlock() {
            var fields = GoogleVisionIdDocumentOcrClient.parseResponse(response(true, false)).orElseThrow();
            assertThat(fields.address()).isEqualTo("架空県架空市交付町1-2-3");
            assertThat(fields.name()).isEqualTo("架空 太郎");
            assertThat(fields.docNo()).isEqualTo("123456789012");
        }

        @Test
        void continuationLineBelongsToAddressUntilTheNextField() {
            assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(response(true, true))
                    .orElseThrow().address()).isEqualTo("架空県架空市交付町1-2-3 有効ハイツ301");
        }

        @Test
        void wrappingAddressFragmentsOnTheSameRowAreJoined() throws Exception {
            var root = mapper.readTree(response(true, true));
            var blocks = (com.fasterxml.jackson.databind.node.ArrayNode) root.path("responses").path(0)
                    .path("fullTextAnnotation").path("pages").path(0).path("blocks");
            // 続きの一行も別々のブロックで返された形。
            blocks.remove(4);
            line(blocks, 200, 140, "有効ハイツ");
            line(blocks, 300, 140, "301");
            assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(root.toString())
                    .orElseThrow().address()).isEqualTo("架空県架空市交付町1-2-3 有効ハイツ301");
        }

        @Test
        void separateCharactersOfTheAddressLabelAreRecognized() throws Exception {
            var root = mapper.readTree(response(true, false));
            var blocks = (com.fasterxml.jackson.databind.node.ArrayNode) root.path("responses").path(0)
                    .path("fullTextAnnotation").path("pages").path(0).path("blocks");
            var words = (com.fasterxml.jackson.databind.node.ArrayNode) blocks.path(1)
                    .path("paragraphs").path(0).path("words");
            var first = words.path(0).deepCopy();
            ((com.fasterxml.jackson.databind.node.ArrayNode) first.path("symbols")).remove(1);
            var second = first.deepCopy();
            ((com.fasterxml.jackson.databind.node.ObjectNode) second.path("symbols").path(0)).put("text", "所");
            ((com.fasterxml.jackson.databind.node.ObjectNode) second.path("symbols").path(0))
                    .putObject("property").putObject("detectedBreak").put("type", "LINE_BREAK");
            var vertices = first.path("boundingBox").path("vertices");
            ((com.fasterxml.jackson.databind.node.ObjectNode) vertices.path(1)).put("x", 120);
            ((com.fasterxml.jackson.databind.node.ObjectNode) vertices.path(2)).put("x", 120);
            vertices = second.path("boundingBox").path("vertices");
            ((com.fasterxml.jackson.databind.node.ObjectNode) vertices.path(0)).put("x", 120);
            ((com.fasterxml.jackson.databind.node.ObjectNode) vertices.path(3)).put("x", 120);
            words.removeAll().add(first).add(second);
            assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(root.toString())
                    .orElseThrow().address()).isEqualTo("架空県架空市交付町1-2-3");
        }

        @Test
        void unrelatedFarRightColumnIsNotPartOfTheAddress() throws Exception {
            var root = mapper.readTree(response(true, false));
            var blocks = (com.fasterxml.jackson.databind.node.ArrayNode) root.path("responses").path(0)
                    .path("fullTextAnnotation").path("pages").path(0).path("blocks");
            line(blocks, 1100, 100, "別人 太郎");
            assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(root.toString())
                    .orElseThrow().address()).isEqualTo("架空県架空市交付町1-2-3");
        }

        @Test
        void twoAddressFieldsInOneParagraphAreNotSilentlyJoined() throws Exception {
            var root = mapper.readTree(response(true, false));
            var blocks = (com.fasterxml.jackson.databind.node.ArrayNode) root.path("responses").path(0)
                    .path("fullTextAnnotation").path("pages").path(0).path("blocks");
            var words = (com.fasterxml.jackson.databind.node.ArrayNode) blocks.path(1)
                    .path("paragraphs").path(0).path("words");
            var label = words.path(0).deepCopy();
            var value = blocks.path(3).path("paragraphs").path(0).path("words").path(0).deepCopy();
            // 住所 A と住所 B を同じ paragraph の同じ行で返した場合。
            var labelB = label.deepCopy();
            var valueB = value.deepCopy();
            var vertices = labelB.path("boundingBox").path("vertices");
            for (var vertex : vertices)
                ((com.fasterxml.jackson.databind.node.ObjectNode) vertex).put("x", vertex.path("x").asInt() + 500);
            vertices = valueB.path("boundingBox").path("vertices");
            for (var vertex : vertices)
                ((com.fasterxml.jackson.databind.node.ObjectNode) vertex).put("x", vertex.path("x").asInt() + 500);
            words.removeAll().add(label).add(value).add(labelB).add(valueB);
            for (int i = 0; i < words.size() - 1; i++)
                ((com.fasterxml.jackson.databind.node.ObjectNode) words.path(i).path("symbols")
                        .path(words.path(i).path("symbols").size() - 1)).remove("property");
            blocks.remove(3);
            assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(root.toString())
                    .orElseThrow().address()).isNull();
        }

        @Test
        void inlineDifferentFieldLabelEndsTheAddressColumn() throws Exception {
            var root = mapper.readTree(response(true, false));
            var blocks = (com.fasterxml.jackson.databind.node.ArrayNode) root.path("responses").path(0)
                    .path("fullTextAnnotation").path("pages").path(0).path("blocks");
            var words = (com.fasterxml.jackson.databind.node.ArrayNode) blocks.path(1)
                    .path("paragraphs").path(0).path("words");
            var label = words.path(0).deepCopy();
            var value = blocks.path(3).path("paragraphs").path(0).path("words").path(0).deepCopy();
            int valueRight = value.path("boundingBox").path("vertices").path(1).path("x").asInt();
            var nameLabel = label.deepCopy();
            ((com.fasterxml.jackson.databind.node.ObjectNode) nameLabel.path("symbols").path(0)).put("text", "氏");
            ((com.fasterxml.jackson.databind.node.ObjectNode) nameLabel.path("symbols").path(1)).put("text", "名");
            for (var vertex : nameLabel.path("boundingBox").path("vertices"))
                ((com.fasterxml.jackson.databind.node.ObjectNode) vertex)
                        .put("x", vertex.path("x").asInt() + valueRight - 90);
            line(blocks, valueRight + 90, 100, "別人太郎");
            var otherName = blocks.get(blocks.size() - 1).path("paragraphs").path(0).path("words").path(0).deepCopy();
            blocks.remove(blocks.size() - 1);
            words.removeAll().add(label).add(value).add(nameLabel).add(otherName);
            for (int i = 0; i < words.size() - 1; i++)
                ((com.fasterxml.jackson.databind.node.ObjectNode) words.path(i).path("symbols")
                        .path(words.path(i).path("symbols").size() - 1)).remove("property");
            blocks.remove(3);
            assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(root.toString())
                    .orElseThrow().address()).isEqualTo("架空県架空市交付町1-2-3");
        }

        @Test
        void labelWordInsideAnAddressFragmentIsNotDropped() throws Exception {
            var root = mapper.readTree(response(true, false));
            var blocks = (com.fasterxml.jackson.databind.node.ArrayNode) root.path("responses").path(0)
                    .path("fullTextAnnotation").path("pages").path(0).path("blocks");
            blocks.remove(3);
            line(blocks, 200, 100, "架空県架空市");
            line(blocks, 320, 100, "交付");
            line(blocks, 360, 100, "町1-2-3");
            assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(root.toString())
                    .orElseThrow().address()).isEqualTo("架空県架空市交付町1-2-3");
        }

        @Test
        void missingGeometryStillRejectsANextFieldLabel() {
            var root = mapper.createObjectNode();
            root.putArray("responses").addObject().putObject("fullTextAnnotation")
                    .put("text", "氏名 架空 太郎\n住所\n交付\n第123456789012号");
            var fields = GoogleVisionIdDocumentOcrClient.parseResponse(root.toString()).orElseThrow();
            assertThat(fields.address()).isNull();
            assertThat(fields.name()).isEqualTo("架空 太郎");
            assertThat(fields.docNo()).isEqualTo("123456789012");
        }

        @Test
        void unreadAddressDoesNotTakeAnIssueDateOrIssuerLocation() {
            assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(response(false, false))
                    .orElseThrow().address()).isNull();
        }
    }

    @Test
    @DisplayName("応答に error が在る／文字が無い／壊れた JSON はすべて empty（推測で埋めない）")
    void errorsAreEmpty() {
        assertThat(GoogleVisionIdDocumentOcrClient.parseResponse(
                "{\"responses\":[{\"error\":{\"code\":7,\"message\":\"denied\"}}]}")).isEmpty();
        assertThat(GoogleVisionIdDocumentOcrClient.parseResponse("{\"responses\":[{}]}")).isEmpty();
        assertThat(GoogleVisionIdDocumentOcrClient.parseResponse("{\"responses\":[]}")).isEmpty();
        assertThat(GoogleVisionIdDocumentOcrClient.parseResponse("not json")).isEmpty();
    }

    /** 🔴 天地（大王 2026-09-27 朝）: 逆さまに読めたら正立した方を読み直し、「1 枚目は 180 度回すと正立」と返す */
    @org.junit.jupiter.api.Nested
    @DisplayName("extractOriented: 天地を Vision の枠から決める")
    class Orientation {

        private static String cardText(String name) {
            return "氏名 " + name + "\\n昭和55年 1月 2日生\\n住所 架空県架空市1-2-3\\n2030年(令和12年) 3月 4日まで有効\\n番号 第 123456789012 号\\n運転免許証";
        }

        /** 倒立の絵を読んだときの氏名はわざと別にする —— 結果がどちらの読みから来たかを見分けるため（A の査読 #371） */
        private String body(boolean upright) {
            return body(upright, upright ? "架空 太郎" : "架空 次郎");
        }

        /**
         * 券面の各行を語へ割って並べる（語の間は字送りより十分広く空け、版面の空白復元で元の空白に戻る）。
         * 倒立なら各語の 4 隅を読み順で右下から返す —— 位置は同じ、向きだけが逆。
         */
        private String body(boolean upright, String name) {
            StringBuilder words = new StringBuilder();
            String[] lines = cardText(name).split("\\\\n");
            for (int ln = 0; ln < lines.length; ln++) {
                String[] parts = lines[ln].split(" ");
                int y0 = 20 + ln * 60, y1 = y0 + 40;
                for (int i = 0; i < parts.length; i++) {
                    int x0 = 10 + i * 400, x1 = x0 + 100;
                    String tl = "{\"x\":" + x0 + ",\"y\":" + y0 + "}", tr = "{\"x\":" + x1 + ",\"y\":" + y0 + "}";
                    String br = "{\"x\":" + x1 + ",\"y\":" + y1 + "}", bl = "{\"x\":" + x0 + ",\"y\":" + y1 + "}";
                    String v = upright ? tl + "," + tr + "," + br + "," + bl : br + "," + bl + "," + tl + "," + tr;
                    StringBuilder sym = new StringBuilder();
                    for (int c = 0; c < parts[i].length(); c++) {
                        if (c > 0) sym.append(',');
                        sym.append("{\"text\":\"").append(parts[i].charAt(c)).append('"');
                        if (c == parts[i].length() - 1 && i == parts.length - 1) {
                            sym.append(",\"property\":{\"detectedBreak\":{\"type\":\"LINE_BREAK\"}}");
                        }
                        sym.append('}');
                    }
                    if (words.length() > 0) words.append(',');
                    words.append("{\"symbols\":[").append(sym).append("],\"boundingBox\":{\"vertices\":[").append(v).append("]}}");
                }
            }
            return "{\"responses\":[{\"fullTextAnnotation\":{\"text\":\"" + cardText(name)
                    + "\",\"pages\":[{\"blocks\":[{\"paragraphs\":[{\"words\":[" + words + "]}]}]}]}}]}";
        }

        /** 通信の代わりに、送られた絵ごとに決まった応答を返す */
        private GoogleVisionIdDocumentOcrClient canned(java.util.Map<Byte, String> byFirstByte, java.util.List<Byte> calls) {
            return new GoogleVisionIdDocumentOcrClient("k", "https://vision.invalid/annotate", 5) {
                @Override
                String annotate(byte[] imageBytes) {
                    calls.add(imageBytes[0]);
                    return byFirstByte.get(imageBytes[0]);
                }
            };
        }

        @Test
        @DisplayName("🔴 逆さまに置いた証明書: 回した方を読み直し、uprightRotationCw=180")
        void upsideDownIsReadFromTheTurnedCopy() {
            var calls = new java.util.ArrayList<Byte>();
            var client = canned(java.util.Map.of((byte) 1, body(false), (byte) 2, body(true)), calls);
            var f = client.extractOriented(java.util.List.of(new byte[]{1}, new byte[]{2}), "image/jpeg").orElseThrow();
            assertThat(f.uprightRotationCw()).isEqualTo(180);
            assertThat(f.name()).as("項目は正立させて読み直した方から").isEqualTo("架空 太郎");
            assertThat(calls).containsExactly((byte) 1, (byte) 2);
        }

        @Test
        @DisplayName("逆さまで回した方が読めなければ、1 枚目の読みを使い、それでも 180 を返す（控えは回す・A の査読 #371）")
        void turnedCopyUnreadableStillReports180() {
            var calls = new java.util.ArrayList<Byte>();
            var client = canned(java.util.Map.of((byte) 1, body(false)), calls);   // 2 枚目は応答なし
            var f = client.extractOriented(java.util.List.of(new byte[]{1}, new byte[]{2}), "image/jpeg").orElseThrow();
            assertThat(f.uprightRotationCw()).isEqualTo(180);
            assertThat(f.name()).as("読めた 1 枚目から").isEqualTo("架空 次郎");
            assertThat(calls).containsExactly((byte) 1, (byte) 2);
        }

        @Test
        @DisplayName("正しく置いた証明書: 1 回だけ読み、uprightRotationCw=0（回さない）")
        void uprightIsReadOnce() {
            var calls = new java.util.ArrayList<Byte>();
            var client = canned(java.util.Map.of((byte) 1, body(true), (byte) 2, body(false)), calls);
            var f = client.extractOriented(java.util.List.of(new byte[]{1}, new byte[]{2}), "image/jpeg").orElseThrow();
            assertThat(f.uprightRotationCw()).isZero();
            assertThat(calls).containsExactly((byte) 1);
        }
    }
}
