package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.util.ImageDecodeBudget;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageOutputStream;
import java.awt.Image;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 取引履歴の行に出す<b>顧客の顔写真のサムネ</b>を疎らに返す。
 *
 * <h3>なぜ一覧の DTO に混ぜないのか</h3>
 * <p>{@code customers.photo} は最長辺 800px の JPEG を data URL（base64）で持つ列で、
 * 1 枚 120〜200KB ある。1 ページは最大 100 行なので、素直に DTO へ載せると
 * <b>1 回の一覧表示で十数 MB</b>。廃品置き場の手機で開く画面なので現実的ではない。
 * だから V73 の {@code GET /slips/photo-thumbs} と同じ作法にする —— 一覧は
 * 「写真が在るか」の真偽だけを受け取り、<b>在る顧客の分だけ</b>ここへ問い合わせる。</p>
 *
 * <h3>縮小は後端でやる</h3>
 * <p>伝票の写真（V73）はサムネを前端で作って DB に 2 列で持っているが、顧客写真の
 * 既存データ（本番で十数人ぶん）にはサムネが無い。列を足すには Flyway の番号が要り、
 * 番号は全窓で 1 本の資源なので、<b>まず移行なしで成立する形</b>を選んだ。
 * 復号は {@link ImageDecodeBudget}（{@code IdDocumentOcrService.decodeWithinBudget} と同じ考え方）で
 * <b>ヘッダの寸法を先に読んでから</b>展開する（{@code ImageIO.read} は全部展開してから
 * 寸法が分かるので、解凍爆弾に対しては手遅れになる）。</p>
 *
 * <p>入力は高々 800px ＝ 0.5 メガ画素で、{@code -Xmx512m} でも 1 枚 2MB 程度。
 * さらに<b>1 枚につき一度しか復号しない</b>（下のキャッシュ）。それでも本番で重ければ、
 * 端点の契約を変えずに「サムネ列を足して読むだけ」へ差し替えられる。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CustomerPhotoThumbService {

    /** 1 回の問い合わせで受ける id の上限。V73 の {@code SlipPhotoService} と同値 */
    static final int MAX_LOOKUP_IDS = 100;

    /** サムネの長辺。一覧の枠は 40px（手機 48px）なので、2 倍密度の画面でも足りる */
    static final int THUMB_EDGE_PIXELS = 128;

    /** JPEG 品質。40px 枠で見る絵なので 0.7 で十分小さく、目視で劣化が分からない */
    static final float THUMB_QUALITY = 0.7f;

    /**
     * 展開したら予算を超える画像は触らない。既定 2,000 万画素は
     * {@code IdDocumentOcrService} と揃えてある（A4 300dpi を包む線）。
     */
    @Value("${app.customer-photo.max-decoded-pixels:20000000}")
    private long maxDecodedPixels;

    /** キャッシュの上限。1 件 ≈ 6KB なので 2,000 件でも 12MB 程度 */
    @Value("${app.customer-photo.thumb-cache-size:2000}")
    private int cacheSize;

    private final CustomerMapper customerMapper;

    /**
     * 復号したサムネの控え。鍵は「顧客 id ＋ 元データの指紋」なので、
     * 写真を差し替えれば鍵が変わり<b>古い絵は自然に外れる</b>
     * （明示的な無効化の呼び出しを要らなくする）。
     */
    private final Map<String, String> cache = Collections.synchronizedMap(
            new LinkedHashMap<>(256, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, String> eldest) {
                    return size() > Math.max(1, cacheSize);
                }
            });

    /** 1 顧客ぶんの返り値。{@code thumbBase64} が null = 写真は在るが縮小できなかった */
    public record ThumbRow(Long customerId, int count, String thumbMime, String thumbBase64) {}

    public List<ThumbRow> thumbs(List<Long> customerIds) {
        if (customerIds == null || customerIds.isEmpty()) return List.of();
        if (customerIds.size() > MAX_LOOKUP_IDS) {
            throw new IllegalArgumentException(
                    "顧客写真サムネの一括取得は " + MAX_LOOKUP_IDS + " 件までです");
        }
        List<ThumbRow> out = new ArrayList<>();
        for (Map<String, Object> row : customerMapper.findPhotosForThumbs(customerIds)) {
            Object rawId = row.get("id");
            if (!(rawId instanceof Number n)) continue;
            long id = n.longValue();
            List<String> photos = parsePhotos(asText(row.get("photo")));
            if (photos.isEmpty()) continue;
            String first = photos.get(0);
            String key = id + ":" + first.length() + ":" + first.hashCode();
            String cached = cache.get(key);
            if (cached == null) {
                // 縮小できなかった結果も空文字で控える（毎ページ同じ壊れた絵を復号し直さない）。
                // ⚠️ shrink の返り値をそのまま使い回さないこと —— null のまま
                // isEmpty() を呼んで NPE になる（2026-09-16 にテストが実際に捕まえた）。
                String made = shrink(first);
                cached = made == null ? "" : made;
                cache.put(key, cached);
            }
            String thumb = cached.isEmpty() ? null : cached;
            out.add(new ThumbRow(id, photos.size(), thumb == null ? null : "image/jpeg", thumb));
        }
        return out;
    }

    /**
     * {@code customers.photo} の中身を配列へ。
     *
     * <p>前端 {@code utils/imageCompress.ts} の {@code parsePhotos} と<b>同じ寛容さ</b>で読む
     * —— JSON 配列・単体の文字列・空のいずれも在りうる（V1 の頃は単体で入れていた）。
     * 片方だけ厳しくすると、古い行だけ写真が消えたように見える。</p>
     */
    static List<String> parsePhotos(String raw) {
        if (raw == null) return List.of();
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return List.of();
        if (!trimmed.startsWith("[")) return List.of(trimmed);
        try {
            com.fasterxml.jackson.databind.JsonNode node =
                    new com.fasterxml.jackson.databind.ObjectMapper().readTree(trimmed);
            if (!node.isArray()) return List.of();
            List<String> list = new ArrayList<>();
            node.forEach(el -> {
                String s = el.asText(null);
                if (s != null && !s.isBlank()) list.add(s);
            });
            return list;
        } catch (Exception e) {
            return List.of();
        }
    }

    /** data URL でも裸の base64 でも受ける。返すのは<b>裸の base64</b>（前端が mime を添える） */
    private String shrink(String dataUrl) {
        try {
            String base64 = dataUrl.startsWith("data:")
                    ? dataUrl.substring(dataUrl.indexOf(',') + 1)
                    : dataUrl;
            byte[] original = Base64.getDecoder().decode(base64.replaceAll("\\s", ""));
            BufferedImage source = decodeWithinBudget(original);
            if (source == null) return null;

            int longest = Math.max(source.getWidth(), source.getHeight());
            double scale = longest <= THUMB_EDGE_PIXELS ? 1.0 : (double) THUMB_EDGE_PIXELS / longest;
            int width = Math.max(1, (int) Math.round(source.getWidth() * scale));
            int height = Math.max(1, (int) Math.round(source.getHeight() * scale));

            Image scaled = source.getScaledInstance(width, height, Image.SCALE_SMOOTH);
            BufferedImage target = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
            target.getGraphics().drawImage(scaled, 0, 0, null);

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
            try (ImageOutputStream ios = ImageIO.createImageOutputStream(out)) {
                writer.setOutput(ios);
                ImageWriteParam param = writer.getDefaultWriteParam();
                if (param.canWriteCompressed()) {
                    param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                    param.setCompressionQuality(THUMB_QUALITY);
                }
                writer.write(null, new IIOImage(target, null, null), param);
            } finally {
                writer.dispose();
            }
            if (out.size() == 0) return null;
            return Base64.getEncoder().encodeToString(out.toByteArray());
        } catch (Exception e) {
            // 1 人の写真が壊れていても一覧は出す（写真は参考情報で、これが理由で履歴が見られなくなる方が困る）
            log.debug("顧客写真のサムネ作成をとばした: {}", e.getClass().getSimpleName());
            return null;
        }
    }

    /**
     * ヘッダの寸法を先に読み、画素数の予算を超えるものは展開せずに諦める。
     * 中身は {@link ImageDecodeBudget}（証件の小図と共用・2026-10-10 に抜き出した）。ここは記録を残すだけ
     */
    private BufferedImage decodeWithinBudget(byte[] original) throws java.io.IOException {
        BufferedImage image = ImageDecodeBudget.decode(original, maxDecodedPixels);
        if (image == null) log.debug("顧客写真を展開しなかった（読めない形式か予算 {} 画素超え）", maxDecodedPixels);
        return image;
    }

    private static String asText(Object v) {
        return v == null ? null : String.valueOf(v);
    }
}
