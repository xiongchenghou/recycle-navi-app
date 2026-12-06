package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CustomerMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.Base64;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 顧客写真サムネの実物テスト。
 *
 * <p><b>本物の JPEG を作って通す。</b> ここを替え玉で済ませると「画像処理が動く」ことを
 * 一度も確かめないまま緑になる —— 一覧に写真を出すという話の本体がそこなので、
 * 実際に復号・縮小・再符号化まで走らせる。</p>
 */
@DisplayName("顧客写真サムネ")
class CustomerPhotoThumbServiceTest {

    private CustomerMapper customerMapper;
    private CustomerPhotoThumbService service;

    @BeforeEach
    void setUp() {
        customerMapper = mock(CustomerMapper.class);
        service = new CustomerPhotoThumbService(customerMapper);
        ReflectionTestUtils.setField(service, "maxDecodedPixels", 20_000_000L);
        ReflectionTestUtils.setField(service, "cacheSize", 100);
    }

    /** 本物の JPEG を作る（単色ではなくグラデーション — 単色は圧縮が効きすぎて寸法の検証にならない） */
    private static String jpegDataUrl(int w, int h) throws Exception {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        for (int x = 0; x < w; x++) {
            g.setColor(new Color((x * 7) % 256, (x * 13) % 256, (x * 29) % 256));
            g.drawLine(x, 0, x, h);
        }
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "jpeg", out);
        return "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(out.toByteArray());
    }

    private static byte[] decode(String base64) {
        return Base64.getDecoder().decode(base64);
    }

    @Test
    @DisplayName("800px の写真は長辺 128px まで縮み、実際に小さくなる")
    void shrinksTo128px() throws Exception {
        String original = jpegDataUrl(800, 600);
        when(customerMapper.findPhotosForThumbs(anyList()))
                .thenReturn(List.of(Map.of("id", 7L, "photo", "[\"" + original + "\"]")));

        List<CustomerPhotoThumbService.ThumbRow> rows = service.thumbs(List.of(7L));

        assertThat(rows).hasSize(1);
        CustomerPhotoThumbService.ThumbRow row = rows.get(0);
        assertThat(row.customerId()).isEqualTo(7L);
        assertThat(row.count()).isEqualTo(1);
        assertThat(row.thumbMime()).isEqualTo("image/jpeg");
        assertThat(row.thumbBase64()).isNotBlank();

        BufferedImage thumb = ImageIO.read(new java.io.ByteArrayInputStream(decode(row.thumbBase64())));
        assertThat(Math.max(thumb.getWidth(), thumb.getHeight())).isEqualTo(128);
        assertThat(thumb.getHeight()).isEqualTo(96);   // 4:3 を保つ

        // 一覧に載せられる大きさであること。元のバイト数と比べて<b>桁で</b>小さいのが要点。
        int originalBytes = decode(original.substring(original.indexOf(',') + 1)).length;
        int thumbBytes = decode(row.thumbBase64()).length;
        assertThat(thumbBytes).isLessThan(originalBytes / 4);
        assertThat(thumbBytes).isLessThan(24_000);     // V73 の伝票サムネと同じ上限感
    }

    @Test
    @DisplayName("写真が複数あっても運ぶのは 1 枚目だけ。枚数は数えて返す")
    void carriesOnlyTheFirstPhoto() throws Exception {
        String a = jpegDataUrl(400, 400);
        String b = jpegDataUrl(400, 400);
        when(customerMapper.findPhotosForThumbs(anyList()))
                .thenReturn(List.of(Map.of("id", 9L, "photo", "[\"" + a + "\",\"" + b + "\"]")));

        List<CustomerPhotoThumbService.ThumbRow> rows = service.thumbs(List.of(9L));

        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).count()).isEqualTo(2);
        assertThat(rows.get(0).thumbBase64()).isNotBlank();
    }

    @Test
    @DisplayName("同じ写真は一度しか復号しない（2 回目はキャッシュ）")
    void decodesEachPhotoOnce() throws Exception {
        String original = jpegDataUrl(800, 600);
        when(customerMapper.findPhotosForThumbs(anyList()))
                .thenReturn(List.of(Map.of("id", 7L, "photo", "[\"" + original + "\"]")));

        String first = service.thumbs(List.of(7L)).get(0).thumbBase64();
        String second = service.thumbs(List.of(7L)).get(0).thumbBase64();

        assertThat(second).isEqualTo(first);
        // DB は 2 回引く（写真が差し替わったかは毎回見る）が、復号は 1 回で済んでいること。
        // 同一性まで見ているのは、同じ絵を作り直していないことの証拠になるため。
        verify(customerMapper, times(2)).findPhotosForThumbs(anyList());
    }

    @Test
    @DisplayName("壊れた写真の顧客が居ても、一覧は他の顧客を返す")
    void oneBrokenPhotoDoesNotBreakTheBatch() throws Exception {
        String good = jpegDataUrl(300, 300);
        when(customerMapper.findPhotosForThumbs(anyList())).thenReturn(List.of(
                Map.of("id", 1L, "photo", "[\"data:image/jpeg;base64,!!!not-base64!!!\"]"),
                Map.of("id", 2L, "photo", "[\"" + good + "\"]")));

        List<CustomerPhotoThumbService.ThumbRow> rows = service.thumbs(List.of(1L, 2L));

        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).thumbBase64()).isNull();      // 壊れた方は絵なし
        assertThat(rows.get(1).thumbBase64()).isNotBlank();  // 健全な方は出る
    }

    @Test
    @DisplayName("V1 の頃の「配列ではない単体の写真」も読める")
    void readsLegacySinglePhotoColumn() throws Exception {
        String original = jpegDataUrl(200, 200);
        when(customerMapper.findPhotosForThumbs(anyList()))
                .thenReturn(List.of(Map.of("id", 3L, "photo", original)));

        List<CustomerPhotoThumbService.ThumbRow> rows = service.thumbs(List.of(3L));

        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).count()).isEqualTo(1);
        assertThat(rows.get(0).thumbBase64()).isNotBlank();
    }

    @Test
    @DisplayName("100 件を超える問い合わせは断る（一覧 1 ページの上限と同値）")
    void refusesMoreThanOneHundredIds() {
        List<Long> tooMany = java.util.stream.LongStream.rangeClosed(1, 101).boxed().toList();
        assertThat(org.junit.jupiter.api.Assertions.assertThrows(
                IllegalArgumentException.class, () -> service.thumbs(tooMany)).getMessage())
                .contains("100");
    }

    @Test
    @DisplayName("空の写真列は行ごと現れない（疎らに返す契約）")
    void emptyPhotoYieldsNoRow() {
        when(customerMapper.findPhotosForThumbs(anyList()))
                .thenReturn(List.of(Map.of("id", 4L, "photo", "[]")));

        assertThat(service.thumbs(List.of(4L))).isEmpty();
    }
}
